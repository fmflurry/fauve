import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ChatMessage, ServerEvent } from '@fauve/shared';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, describe, expect, it } from 'vitest';
import { AcpModelProvider, newestRows, summarizedTranscript } from './acp-provider.js';
import { compactBotContext, runChatTurn } from './chat-turn.js';
import {
  afterFailure,
  afterTurn,
  compactionDue,
  compactionHeadroom,
  compactionTriggerTokens,
  holdCompaction,
  sessionCeilingTokens,
  stoppedReason,
  summarySplit,
  summaryInputMaxChars,
  withoutStatusLine,
} from './context-compaction.js';
import { emptyGolemContext, type GolemContextState } from './context-store.js';
import type { ModelChunk, ModelProvider, ModelTurn } from './echo-provider.js';
import { openBotStore, type BotStore } from './store.js';

const fixture = fileURLToPath(new URL('../fixtures/fake-acp-agent.mjs', import.meta.url));
const scratch = mkdtempSync(path.join(tmpdir(), 'fauve-context-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const bot = {
  id: '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6',
  name: 'Chef des Golems',
  createdAt: '2026-11-03T21:00:00.000Z',
};

const state = (patch: Partial<GolemContextState> = {}): GolemContextState => ({
  ...emptyGolemContext,
  ...patch,
});

describe('compactionDue', () => {
  const due = (
    usedTokens: number | null,
    patch: Partial<Parameters<typeof compactionDue>[0]> = {},
  ) =>
    compactionDue({
      usedTokens,
      windowTokens: null,
      threshold: null,
      autoCompact: true,
      state: state(),
      ...patch,
    });

  it('compacts at 80% of the 50k budget by default, and at the golem own threshold', () => {
    expect(due(39_999)).toBe(false);
    expect(due(40_000)).toBe(true);
    expect(due(48_000)).toBe(true);
    expect(due(29_000, { threshold: 60 })).toBe(false);
    expect(due(30_000, { threshold: 60 })).toBe(true);
  });

  it('measures against a smaller window the agent reported', () => {
    expect(due(20_000, { windowTokens: 32_000 })).toBe(false);
    expect(due(25_600, { windowTokens: 32_000 })).toBe(true);
  });

  it('never compacts on its own when switched off or when the size is unknown', () => {
    expect(due(48_000, { autoCompact: false })).toBe(false);
    expect(due(null)).toBe(false);
  });

  it('keeps the 80% line for a normal small base, measured above that base', () => {
    const small = state({ baseTokens: 10_000 });
    expect(due(41_999, { state: small })).toBe(false);
    expect(due(42_000, { state: small })).toBe(true);
    expect(compactionTriggerTokens(50_000, null, 10_000)).toBe(42_000);
    expect(compactionTriggerTokens(50_000, 60, 10_000)).toBe(34_000);
    expect(compactionTriggerTokens(50_000, null, null)).toBe(40_000);
    expect(sessionCeilingTokens(50_000, 10_000)).toBe(50_000);
  });

  it('gives a base above the trigger the minimum room instead of compacting every turn', () => {
    const large = state({ baseTokens: 45_265 });
    expect(compactionHeadroom(50_000, 45_265)).toBe(10_000);
    expect(due(46_000, { state: large })).toBe(false);
    expect(due(53_264, { state: large })).toBe(false);
    expect(due(53_265, { state: large })).toBe(true);
    expect(sessionCeilingTokens(50_000, 45_265)).toBe(55_265);
    expect(compactionTriggerTokens(50_000, null, 60_000)).toBe(68_000);
  });

  it('stops after two failed or two ineffective compactions', () => {
    expect(due(48_000, { state: state({ failures: 1 }) })).toBe(true);
    expect(due(48_000, { state: state({ failures: 2 }) })).toBe(false);
    expect(due(48_000, { state: state({ ineffective: 2 }) })).toBe(false);
  });
});

describe('the guards', () => {
  it('measures the base from the first turn after a compaction', () => {
    const compacted = state({ awaitingAfter: true, beforeTokens: 40_500 });
    const worked = afterTurn(compacted, {
      usedTokens: 9_000,
      windowTokens: null,
      threshold: null,
    });
    expect(worked).toMatchObject({ awaitingAfter: false, baseTokens: 9_000, ineffective: 0 });
    expect(
      afterTurn(worked, { usedTokens: 20_000, windowTokens: null, threshold: null }).baseTokens,
    ).toBe(9_000);
  });

  it('never switches compaction off for a base above the trigger', () => {
    let current = state();
    for (const [before, base] of [
      [46_000, 45_265],
      [53_400, 45_300],
      [53_500, 45_280],
    ] as const) {
      current = afterTurn(
        { ...current, awaitingAfter: true, beforeTokens: before },
        { usedTokens: base, windowTokens: null, threshold: null },
      );
      expect(current).toMatchObject({ baseTokens: base, ineffective: 0 });
      expect(stoppedReason(current)).toBeNull();
    }
    const check = { windowTokens: null, threshold: null, autoCompact: true, state: current };
    expect(compactionDue({ ...check, usedTokens: 53_279 })).toBe(false);
    expect(compactionDue({ ...check, usedTokens: 53_280 })).toBe(true);
  });

  it('counts a compaction that freed no room, and stops after two', () => {
    const once = afterTurn(state({ awaitingAfter: true, beforeTokens: 41_000 }), {
      usedTokens: 41_000,
      windowTokens: null,
      threshold: null,
    });
    expect(once).toMatchObject({ ineffective: 1, baseTokens: 41_000 });
    const twice = afterTurn(
      { ...once, awaitingAfter: true, beforeTokens: 50_000 },
      { usedTokens: 52_000, windowTokens: null, threshold: null },
    );
    expect(twice.ineffective).toBe(2);
    expect(stoppedReason(twice)).toBe(
      'Automatic compaction stopped: twice it freed no room in the context.',
    );
  });

  it('keeps the window the agent last reported', () => {
    const next = afterTurn(state(), { usedTokens: 1_000, windowTokens: 200_000, threshold: null });
    expect(next.windowTokens).toBe(200_000);
    expect(
      afterTurn(next, { usedTokens: 2_000, windowTokens: null, threshold: null }).windowTokens,
    ).toBe(200_000);
  });

  it('counts failures and says why it stopped', () => {
    const once = afterFailure(state(), 'agent crashed');
    expect(once).toMatchObject({ failures: 1, lastError: 'agent crashed' });
    expect(stoppedReason(once)).toBeNull();
    expect(stoppedReason(afterFailure(once, 'agent crashed again'))).toBe(
      'Automatic compaction stopped after 2 failed tries. Last error: agent crashed again',
    );
  });

  it('runs one compaction of a golem at a time', () => {
    const release = holdCompaction('golem-a', new AbortController());
    expect(release).not.toBeNull();
    expect(holdCompaction('golem-a', new AbortController())).toBeNull();
    expect(holdCompaction('golem-b', new AbortController())).not.toBeNull();
    release?.();
    expect(holdCompaction('golem-a', new AbortController())).not.toBeNull();
  });
});

describe('summarySplit', () => {
  const rows = (count: number, size = 10): (ChatMessage & { seq: number })[] =>
    Array.from({ length: count }, (_, index) => ({
      id: `m-${index}`,
      botId: bot.id,
      role: index % 2 === 0 ? 'user' : 'assistant',
      content: `${index}`.padEnd(size, '.'),
      createdAt: bot.createdAt,
      seq: index + 1,
    }));

  it('keeps the newest 20 rows and folds every older one', () => {
    const split = summarySplit(rows(1_500), null);
    expect(split.kept).toHaveLength(20);
    expect(split.kept[0]?.seq).toBe(1_481);
    expect(split.older).toHaveLength(1_480);
    expect(split.dropped).toBe(0);
  });

  it('keeps fewer rows when 20 would pass 24k characters', () => {
    const split = summarySplit(rows(30, 5_000), null);
    expect(split.kept).toHaveLength(4);
  });

  it('cuts the oldest rows past 150k characters with the previous notes', () => {
    const split = summarySplit(rows(400, 1_000), 'x'.repeat(10_000));
    const chars = split.older.reduce((total, row) => total + row.content.length, 0);
    expect(chars).toBeLessThanOrEqual(summaryInputMaxChars - 10_000);
    expect(split.dropped + split.older.length + split.kept.length).toBe(400);
    expect(split.dropped).toBeGreaterThan(0);
  });
});

describe('the notes', () => {
  it('drops a STATUS first line', () => {
    expect(withoutStatusLine('STATUS: Summarising\n## Goals\nShip it')).toBe('## Goals\nShip it');
    expect(withoutStatusLine('## Goals')).toBe('## Goals');
  });

  it('opens a new session with the notes and the newest rows', () => {
    const recent = Array.from({ length: 25 }, (_, index) => ({
      role: 'user' as const,
      content: `row ${index}`,
    }));
    const text = summarizedTranscript('## Goals\nShip the gauge', recent);
    expect(text).toContain(
      '<conversation-summary>\n## Goals\nShip the gauge\n</conversation-summary>',
    );
    expect(text).toContain('row 24');
    expect(text).toContain('row 5');
    expect(text).not.toContain('row 4\n');
    expect(text).toContain('5 later messages are also left out');
    expect(newestRows(recent).kept).toHaveLength(20);
  });
});

describe('compaction between turns', () => {
  function chefStore(usedTokens = 48_000): BotStore {
    const store = openBotStore(path.join(scratch, `fauve-${crypto.randomUUID()}.sqlite`));
    store.createBot(bot);
    for (let index = 0; index < 1_500; index += 1) {
      store.appendMessage({
        id: crypto.randomUUID(),
        botId: bot.id,
        role: index % 2 === 0 ? 'user' : 'assistant',
        content: `${index % 2 === 0 ? 'Owner note' : 'Chef answer'} ${index}`,
        createdAt: new Date(Date.UTC(2026, 10, 1) + index * 1_000).toISOString(),
        sourceDeviceId: null,
        screenshotId: null,
        replyToId: null,
      });
    }
    const last = store.listMessages(bot.id)?.at(-1);
    const seq = last === undefined ? null : store.messageSeq(last.id);
    store.saveAgentSession(bot.id, null, 0, {
      id: 'sess-chef',
      seenSeq: seq,
      replySeq: seq,
      startedSeq: seq,
      usedTokens,
      lastTurnAt: '2026-11-27T09:00:00.000Z',
    });
    return store;
  }

  function spy(summary: () => AsyncIterable<ModelChunk>): {
    provider: ModelProvider;
    summarizer: ModelTurn[];
    chat: ModelTurn[];
  } {
    const acp = new AcpModelProvider({
      command: process.execPath,
      args: [fixture],
      root: path.join(scratch, 'acp'),
      log: () => undefined,
    });
    const summarizer: ModelTurn[] = [];
    const chat: ModelTurn[] = [];
    return {
      summarizer,
      chat,
      provider: {
        id: 'acp',
        complete(turn) {
          if (turn.instructions !== undefined) {
            summarizer.push(turn);
            return summary();
          }
          chat.push(turn);
          return acp.complete(turn);
        },
      },
    };
  }

  async function say(
    store: BotStore,
    provider: ModelProvider,
    logs: string[] = [],
  ): Promise<{ events: ServerEvent[]; shown: { prompt: string; loaded: string | null } }> {
    const events: ServerEvent[] = [];
    for await (const event of runChatTurn(
      {
        store,
        provider,
        ids: () => crypto.randomUUID(),
        clock: () => new Date('2026-11-27T10:00:00.000Z'),
        sandboxRoot: path.join(scratch, 'sandbox'),
        log: (line) => logs.push(line),
      },
      { botId: bot.id, content: 'SHOW what is next', requestId: 'req-1' },
    )) {
      events.push(event);
    }
    const done = events.find((event) => event.type === 'chat.done');
    const content = done?.type === 'chat.done' ? done.assistantMessage.content : '{}';
    return { events, shown: JSON.parse(content) as never };
  }

  function compact(store: BotStore, provider: ModelProvider, logs: string[] = []) {
    return compactBotContext(
      {
        store,
        provider,
        ids: () => crypto.randomUUID(),
        clock: () => new Date('2026-11-27T09:30:00.000Z'),
        log: (line) => logs.push(line),
      },
      bot.id,
    );
  }

  it('resumes an already due session immediately without asking for notes first', async () => {
    const store = chefStore();
    const { provider, summarizer, chat } = spy(async function* () {
      yield 'unexpected';
    });
    const { events, shown } = await say(store, provider);
    expect(events.at(-1)?.type).toBe('chat.done');
    expect(events).not.toContainEqual(expect.objectContaining({ status: 'Compacting context' }));
    expect(chat[0]?.agentSession?.id).toBe('sess-chef');
    expect(shown.prompt).toContain('SHOW what is next');
    expect(summarizer).toHaveLength(0);
    store.close();
  });

  it('folds the older rows into notes and starts the next session from them and 20 rows', async () => {
    const store = chefStore();
    const told: string[] = [];
    store.onContextChange((botId) => told.push(botId));
    const { provider, summarizer, chat } = spy(async function* () {
      yield 'STATUS: Writing notes\n## Goals\nShip the context gauge.';
    });
    const before = store.listMessages(bot.id)?.length ?? 0;
    await compact(store, provider);
    const context = store.readContext(bot.id);
    const { events, shown } = await say(store, provider);

    expect(summarizer).toHaveLength(1);
    const asked = summarizer[0];
    expect(asked?.warmKey).toBe(`${bot.id}:compact`);
    expect(asked?.agentSession).toBeUndefined();
    expect(asked?.mcpServers).toBeUndefined();
    expect(asked?.images).toBeUndefined();
    expect(asked?.messages[0]?.content).toContain('Owner note 0');
    expect(asked?.messages[0]?.content).toContain('Chef answer 1479');
    expect(asked?.messages[0]?.content).not.toContain('Owner note 1480');
    expect(events.at(-1)?.type).toBe('chat.done');
    expect(context.summary).toBe('## Goals\nShip the context gauge.');
    const rows = store.listMessages(bot.id) ?? [];
    expect(context.summarySeq).toBe(store.messageSeq(rows[1_479]?.id ?? ''));
    expect(context.awaitingAfter).toBe(true);

    expect(chat[0]?.agentSession?.id).toBeNull();
    expect(shown.loaded).toBeNull();
    expect(shown.prompt).toContain('<conversation-summary>\n## Goals\nShip the context gauge.');
    expect(shown.prompt).toContain('Chef answer 1481');
    expect(shown.prompt).toContain('Chef answer 1499');
    expect(shown.prompt).not.toContain('Chef answer 1479');
    expect(shown.prompt).not.toContain('messages before these are omitted');
    expect(store.getAgentSession(bot.id, null)?.id).not.toBe('sess-chef');

    expect(rows).toHaveLength(before + 2);
    expect(rows[0]?.content).toBe('Owner note 0');
    expect(told).toContain(bot.id);
    store.close();
  });

  it('keeps the usable session and still answers when the notes fail', async () => {
    const store = chefStore();
    const logs: string[] = [];
    const { provider, summarizer, chat } = spy(async function* () {
      yield* [];
      throw new Error('agent crashed');
    });

    await compact(store, provider, logs);
    const { events, shown } = await say(store, provider, logs);

    expect(summarizer).toHaveLength(1);
    expect(events.at(-1)?.type).toBe('chat.done');
    expect(chat[0]?.agentSession?.id).toBe('sess-chef');
    expect(shown.prompt).toContain('SHOW what is next');
    expect(store.readContext(bot.id)).toMatchObject({
      summary: null,
      failures: 1,
      lastError: 'agent crashed',
    });
    expect(logs).toContain(`context compaction failed: bot=${bot.id} error=agent crashed`);
    store.close();
  });

  it('keeps the 50k rotation when automatic compaction is off', async () => {
    const store = chefStore(52_000);
    store.updateBot(bot.id, { contextAutoCompact: false });
    const { provider, summarizer } = spy(async function* () {
      yield 'notes';
    });

    const { shown } = await say(store, provider);

    expect(summarizer).toHaveLength(0);
    expect(shown.loaded).toBeNull();
    expect(shown.prompt).toContain('messages before these are omitted');
    store.close();
  });

  it('keeps the notes across an idle rotation and folds them into the next compaction', async () => {
    const store = chefStore(10_000);
    store.writeContext(bot.id, {
      ...store.readContext(bot.id),
      summary: '## Goals\nEarlier notes.',
      summarySeq: 1_000,
    });
    const { provider, summarizer } = spy(async function* () {
      yield 'notes';
    });

    const { shown } = await say(store, provider);

    expect(summarizer).toHaveLength(0);
    expect(shown.loaded).toBeNull();
    expect(shown.prompt).toContain('<conversation-summary>\n## Goals\nEarlier notes.');
    expect(shown.prompt).toContain('Chef answer 1499');
    expect(store.readContext(bot.id).summary).toBe('## Goals\nEarlier notes.');
    store.close();
  });

  it('ignores a late result when a new answer reused the same session id', async () => {
    const store = chefStore();
    const newer = { ...store.getAgentSession(bot.id, null)!, seenSeq: 1501, replySeq: 1502 };
    const { provider } = spy(async function* () {
      store.saveAgentSession(bot.id, null, 0, newer);
      yield 'obsolete';
    });
    expect(await compact(store, provider)).toEqual({ kind: 'stale' });
    expect(store.getAgentSession(bot.id, null)?.replySeq).toBe(1502);
    expect(store.readContext(bot.id).summary).toBeNull();
    store.close();
  });

  it('keeps routed messages out of the notes and the recent main conversation', async () => {
    const store = chefStore();
    const session = store.openSession(
      {
        id: crypto.randomUUID(),
        botId: bot.id,
        kind: 'worker',
        title: 'Private',
        intent: 'Private',
      },
      bot.createdAt,
    );
    for (let i = 0; i < 24; i++) {
      store.appendMessage({
        id: crypto.randomUUID(),
        botId: bot.id,
        role: 'user',
        content: 'Private row',
        sessionId: session.id,
        createdAt: bot.createdAt,
        sourceDeviceId: null,
        screenshotId: null,
      });
    }
    const { provider, summarizer } = spy(async function* () {
      yield 'Notes';
    });
    await compact(store, provider);
    const prompt = summarizer[0]?.messages[0]?.content;
    expect(prompt).not.toContain('Private row');
    expect(prompt).toContain('Chef answer 1479');
    expect(prompt).not.toContain('Owner note 1480');
    expect(store.listContextRows(bot.id, 0, 1)[0]?.content).toBe('Chef answer 1499');
    store.close();
  });

  it('drops a compaction whose golem changed agent while it ran', async () => {
    const store = chefStore();
    const { provider, summarizer } = spy(async function* () {
      store.updateBot(bot.id, { model: 'sonnet' });
      yield 'notes';
    });

    await compact(store, provider);

    expect(summarizer).toHaveLength(1);
    expect(store.readContext(bot.id).summary).toBeNull();
    store.close();
  });
});

describe('the base migration', () => {
  it('copies the last measured size into the base and resets the ineffective count', () => {
    const file = path.join(scratch, `fauve-${crypto.randomUUID()}.sqlite`);
    const fresh = openBotStore(file);
    fresh.createBot(bot);
    fresh.close();
    const db = new DatabaseSync(file);
    db.exec(`
      ALTER TABLE golem_context DROP COLUMN base_tokens;
      ALTER TABLE golem_context DROP COLUMN before_tokens;
    `);
    db.prepare(
      `INSERT INTO golem_context (bot_id, summary, after_tokens, failures, ineffective)
       VALUES (?, 'notes', 45265, 1, 2)`,
    ).run(bot.id);
    db.close();

    const store = openBotStore(file);
    const context = store.readContext(bot.id);
    expect(context).toMatchObject({
      summary: 'notes',
      baseTokens: 45_265,
      beforeTokens: null,
      ineffective: 0,
      failures: 1,
    });
    expect(stoppedReason(context)).toBeNull();
    store.writeContext(bot.id, { ...context, ineffective: 1 });
    store.close();
    const again = openBotStore(file);
    expect(again.readContext(bot.id).ineffective).toBe(1);
    again.close();
  });
});
