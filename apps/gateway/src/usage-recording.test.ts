import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { UsageRecord } from '@fauve/shared/usage';
import { afterEach, describe, expect, it } from 'vitest';
import { promptUsage, turnCostOf, usageUpdateCost } from './acp-provider.js';
import { createBotsMcp } from './bots-mcp.js';
import { runBearerTurn } from './channel-run.js';
import { runChatTurn, type ChatTurnDeps, type ChatTurnInput } from './chat-turn.js';
import {
  EchoModelProvider,
  type ModelProvider,
  type ModelTurn,
  type TurnUsage,
} from './echo-provider.js';
import { parseOllamaNdjson } from './ollama-provider.js';
import { openBotStore, type BotStore } from './store.js';

const chief = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';
const doctor = '7f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';
const at = '2026-12-08T10:00:00.000Z';

const dirs: string[] = [];
const stores: BotStore[] = [];
afterEach(async () => {
  stores.splice(0).forEach((store) => store.close());
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function freshStore(): Promise<BotStore> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-usage-'));
  dirs.push(dir);
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  store.createBot({ id: chief, name: 'Chef des Golems', createdAt: at });
  store.createBot({ id: doctor, name: 'Docteur Golem', createdAt: at });
  stores.push(store);
  return store;
}

const counts = (input: number, output: number): TurnUsage => ({
  inputTokens: input,
  outputTokens: output,
  cacheReadTokens: 10,
  cacheWriteTokens: null,
  totalTokens: input + output + 10,
  cost: 0.25,
  costCurrency: 'USD',
});

function scripted(
  replies: Record<string, string>,
  usage: Record<string, TurnUsage> = {},
): ModelProvider {
  return {
    id: 'openai-compatible',
    async *complete(turn: ModelTurn) {
      const used = usage[turn.botId ?? ''];
      if (used !== undefined) {
        turn.usage?.(used);
      }
      yield replies[turn.botId ?? ''] ?? 'ok';
    },
  };
}

function deps(store: BotStore, provider: ModelProvider): ChatTurnDeps {
  return {
    store,
    provider,
    ids: () => crypto.randomUUID(),
    clock: () => new Date(at),
    now: () => new Date(at),
    log: () => undefined,
    providerRetryDelayMs: 0,
  };
}

async function turn(
  chat: ChatTurnDeps,
  input: Partial<ChatTurnInput> & { content: string },
): Promise<void> {
  for await (const _event of runChatTurn(chat, {
    botId: chief,
    requestId: crypto.randomUUID(),
    ...input,
  })) {
    // Drained.
  }
}

function records(store: BotStore): UsageRecord[] {
  return (
    store.usageRecords({
      from: '2000-01-01T00:00:00.000Z',
      to: '2100-01-01T00:00:00.000Z',
      limit: 100,
    })?.records ?? []
  );
}

describe('a turn usage record', () => {
  it("stores what the agent reported for the owner's message, and the task without a secret", async () => {
    const store = await freshStore();
    await turn(deps(store, scripted({ [chief]: 'Done.' }, { [chief]: counts(1200, 300) })), {
      content: 'Log in with {{secrets.SITE_PASSWORD}} and check the  invoices\nfor December',
    });
    const [record] = records(store);
    expect(record).toMatchObject({
      at,
      provider: 'openai-compatible',
      model: null,
      golemId: chief,
      golemName: 'Chef des Golems',
      sessionId: null,
      roomId: null,
      trigger: 'owner',
      cardId: null,
      routineId: null,
      task: 'Log in with and check the invoices for December',
      outcome: 'completed',
      inputTokens: 1200,
      outputTokens: 300,
      cacheReadTokens: 10,
      cacheWriteTokens: null,
      totalTokens: 1510,
      cost: 0.25,
      costCurrency: 'USD',
    });
    expect(record?.durationMs).toBeGreaterThanOrEqual(0);
    expect(JSON.stringify(record)).not.toContain('secrets.');
  });

  it('replaces a secret value the owner pasted before it becomes the task label', async () => {
    const store = await freshStore();
    store.saveSecret('API_TOKEN', { value: 'tok-9f8e7d6c5b4a', allGolems: true }, at);
    const chat = deps(store, new EchoModelProvider());
    await turn(chat, { content: 'Use tok-9f8e7d6c5b4a for the API' });
    expect(records(store)[0]?.task).toBe('Use for the API');
  });

  it('stores null counts, never a guess, when the provider reports none', async () => {
    const store = await freshStore();
    await turn(deps(store, new EchoModelProvider()), { content: 'hello' });
    expect(records(store)).toEqual([
      expect.objectContaining({
        provider: 'echo',
        task: 'hello',
        outcome: 'completed',
        inputTokens: null,
        outputTokens: null,
        cacheReadTokens: null,
        cacheWriteTokens: null,
        totalTokens: null,
        cost: null,
        costCurrency: null,
      }),
    ]);
  });

  it('records a failed turn, with what the agent reported before it failed', async () => {
    const store = await freshStore();
    const failing: ModelProvider = {
      id: 'openai-compatible',
      // eslint-disable-next-line require-yield
      async *complete(turn) {
        turn.usage?.(counts(50, 0));
        throw new Error('boom');
      },
    };
    await turn(deps(store, failing), { content: 'try this' });
    const [record] = records(store);
    expect(record).toMatchObject({ outcome: 'failed', trigger: 'owner' });
    expect(record?.inputTokens).toBe(100);
  });

  it('records a turn the owner stopped as cancelled', async () => {
    const store = await freshStore();
    const stop = new AbortController();
    const slow: ModelProvider = {
      id: 'openai-compatible',
      async *complete(turn) {
        turn.usage?.(counts(7, 3));
        yield 'Starting';
        stop.abort('owner-stopped');
        throw new Error('aborted');
      },
    };
    await turn(deps(store, slow), { content: 'long job', signal: stop.signal });
    expect(records(store)[0]).toMatchObject({ outcome: 'cancelled', inputTokens: 7 });
  });

  it('records a turn whose client left mid-stream as cancelled', async () => {
    const store = await freshStore();
    const endless: ModelProvider = {
      id: 'openai-compatible',
      async *complete() {
        for (;;) {
          yield 'more ';
          await new Promise((resolve) => setTimeout(resolve, 1));
        }
      },
    };
    const stream = runChatTurn(deps(store, endless), {
      botId: chief,
      content: 'stream forever',
      requestId: 'req-left',
    });
    for await (const event of stream) {
      if (event.type === 'chat.delta') {
        break;
      }
    }
    expect(records(store)).toEqual([expect.objectContaining({ outcome: 'cancelled' })]);
  });

  it('records the asked golem of an ask as ask_bot, with the question as its task', async () => {
    const store = await freshStore();
    await turn(
      deps(
        store,
        scripted(
          { [chief]: 'On it. @Docteur Golem, please check the routines.', [doctor]: 'All green.' },
          { [chief]: counts(100, 20), [doctor]: counts(40, 5) },
        ),
      ),
      { content: 'are the routines fine?' },
    );
    const byGolem = new Map(records(store).map((record) => [record.golemId, record]));
    expect(byGolem.get(chief)).toMatchObject({ trigger: 'owner', inputTokens: 100 });
    expect(byGolem.get(doctor)).toMatchObject({
      trigger: 'ask_bot',
      golemName: 'Docteur Golem',
      inputTokens: 40,
      task: 'On it. @Docteur Golem, please check the routines.',
    });
    const summary = store.usageSummary({
      from: '2026-12-01T00:00:00.000Z',
      to: '2026-12-31T00:00:00.000Z',
      groupBy: 'trigger',
    });
    expect(summary.groups.map((group) => [group.key, group.turns, group.inputTokens])).toEqual([
      ['owner', 1, 100],
      ['ask_bot', 1, 40],
    ]);
  });

  it('names the routine, the card, and the trigger a caller gives', async () => {
    const store = await freshStore();
    const chat = deps(store, new EchoModelProvider());
    await turn(chat, {
      content: 'A long routine prompt the gateway wrote',
      routine: true,
      quiet: true,
      usage: { routineId: 'r-1', task: 'Morning digest' },
    });
    await turn(chat, {
      content: 'A card prompt',
      routine: true,
      cardRun: true,
      usage: { cardId: 'card-1', task: 'Ship the usage store' },
    });
    await turn(chat, { content: 'woke', quiet: true, wake: true, usage: { task: 'PR #12' } });
    await turn(chat, { content: 'run', routine: true, usage: { trigger: 'command', task: 'ls' } });
    expect(
      records(store)
        .map((record) => [record.trigger, record.routineId, record.cardId, record.task])
        .sort(),
    ).toEqual(
      [
        ['routine', 'r-1', null, 'Morning digest'],
        ['card', null, 'card-1', 'Ship the usage store'],
        ['watcher', null, null, 'PR #12'],
        ['command', null, null, 'ls'],
      ].sort(),
    );
  });

  it("records each golem of a shared channel's turn under that room", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-usage-room-'));
    dirs.push(dir);
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    stores.push(store);
    store.createBot({ id: chief, name: 'Alice', createdAt: at });
    store.createBot({ id: doctor, name: 'Bob', createdAt: at });
    const botsMcp = createBotsMcp('http://127.0.0.1:0');
    const provider: ModelProvider = {
      id: 'acp',
      async *complete(turn) {
        turn.usage?.(counts(turn.botId === chief ? 500 : 60, 10));
        if (turn.botId === chief) {
          const route = turn.botsMcp?.url.split('/').at(-1);
          await botsMcp.answer(
            chief,
            {
              jsonrpc: '2.0',
              id: 1,
              method: 'tools/call',
              params: {
                name: 'delegate_channel',
                arguments: { bot: 'bob', message: 'Check the notes' },
              },
            },
            route,
          );
          yield 'We can ship.';
          return;
        }
        yield 'Notes look right.';
      },
    };
    store.createChannel(
      {
        id: 'room-1',
        title: 'Launch',
        bearerId: chief,
        participants: [doctor],
        boardId: null,
        cardId: null,
      },
      at,
    );
    const ownerId = crypto.randomUUID();
    const rowId = crypto.randomUUID();
    store.openChannelTurn(
      'room-1',
      {
        id: ownerId,
        authorKind: 'owner',
        botId: null,
        authorName: 'Owner',
        role: 'owner',
        text: 'Can we ship?',
        status: 'done',
      },
      rowId,
      at,
    );
    await runBearerTurn({ ...deps(store, provider), botsMcp }, 'room-1', rowId, ownerId);
    const byGolem = new Map(records(store).map((record) => [record.golemId, record]));
    expect(byGolem.get(chief)).toMatchObject({
      roomId: 'room-1',
      trigger: 'channel',
      provider: 'acp',
      task: 'Can we ship?',
      inputTokens: 500,
    });
    expect(byGolem.get(doctor)).toMatchObject({
      roomId: 'room-1',
      trigger: 'ask_bot',
      task: 'Check the notes',
      inputTokens: 60,
    });
    const golems = store.usageSummary({
      from: '2026-12-01T00:00:00.000Z',
      to: '2026-12-31T00:00:00.000Z',
      groupBy: 'golem',
    });
    expect(golems.groups.map((group) => [group.label, group.inputTokens])).toEqual([
      ['Alice', 500],
      ['Bob', 60],
    ]);
    expect(golems.totals).toMatchObject({ turns: 2, inputTokens: 560, cost: 0.5 });
  });
});

describe("an ACP agent's usage", () => {
  it('reads each count as the agent named it, and derives none', () => {
    expect(
      promptUsage(
        {
          stopReason: 'end_turn',
          usage: {
            inputTokens: 55,
            outputTokens: 12,
            cachedReadTokens: 17_536,
            totalTokens: 17_603,
          },
        },
        null,
      ),
    ).toEqual({
      inputTokens: 55,
      outputTokens: 12,
      cacheReadTokens: 17_536,
      cacheWriteTokens: null,
      totalTokens: 17_603,
      cost: null,
      costCurrency: null,
    });
    expect(
      promptUsage({ _meta: { usage: { input_tokens: 9, output_tokens: 1 } } }, null),
    ).toMatchObject({ inputTokens: 9, outputTokens: 1, totalTokens: null });
    expect(promptUsage({ stopReason: 'end_turn' }, null)).toBeNull();
  });

  it("takes a turn's cost as the rise of the session's cost, and none it cannot know", () => {
    const update = (amount: number) => ({
      sessionId: 's',
      update: {
        sessionUpdate: 'usage_update',
        used: 1,
        size: 2,
        cost: { amount, currency: 'usd' },
      },
    });
    expect(usageUpdateCost(update(0.4))).toEqual({ amount: 0.4, currency: 'USD' });
    expect(turnCostOf('fresh', false, { amount: 0.4, currency: 'USD' })).toEqual({
      amount: 0.4,
      currency: 'USD',
    });
    expect(turnCostOf('fresh', true, { amount: 0.5, currency: 'USD' })?.amount).toBeCloseTo(0.1);
    expect(turnCostOf('older', true, { amount: 3, currency: 'USD' })).toBeNull();
  });
});

describe("Ollama's usage", () => {
  it('reads the counts of the final line', () => {
    const parsed = parseOllamaNdjson(
      '{"message":{"content":"Hi"},"done":false}\n{"done":true,"prompt_eval_count":26,"eval_count":4}\n',
    );
    expect(parsed.usage).toMatchObject({ inputTokens: 26, outputTokens: 4, totalTokens: 30 });
  });
});
