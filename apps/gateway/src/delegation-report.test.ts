import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { liveDelegationsSchema, readReportTag } from '@fauve/shared';
import { afterEach, assert, describe, expect, it, vi } from 'vitest';
import { AcpModelProvider } from './acp-provider.js';
import { BotTurns } from './bot-turns.js';
import { createBotsMcp, type BotsMcp } from './bots-mcp.js';
import { runChatTurn, type ChatTurnDeps } from './chat-turn.js';
import { isRecord } from './claude-provider.js';
import {
  completionReport,
  delegatedInstruction,
  ReportLedger,
  reportContent,
  reportTurnInstruction,
} from './delegation-report.js';
import { withoutOriginLine, type ModelProvider, type ModelTurn } from './echo-provider.js';
import { liveCalls } from './live-voice.js';
import { GolemQueue } from './golem-queue.js';
import { takeTaskStatus, takeTurnActions } from './model-context.js';
import type { PushNote } from './push.js';
import { openBotStore, type BotStore } from './store.js';

const createdAt = '2026-12-09T10:00:00.000Z';
const teams = { id: '1f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6', name: 'Teams Assistant', createdAt };
const pilot = { id: '2a2d2f4b-8c3e-4d9f-8b21-22c3d4e5f607', name: 'Tab Pilot', createdAt };

const dirs: string[] = [];
const stores: BotStore[] = [];
afterEach(async () => {
  stores.splice(0).forEach((store) => store.close());
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

type Ask = (bot: string, message: string, wait?: boolean) => Promise<string>;
type Script = (turn: ModelTurn, ask: Ask) => Promise<string>;

function scripted(botsMcp: BotsMcp, scripts: Record<string, Script>, seen: ModelTurn[]) {
  const provider: ModelProvider = {
    id: 'acp',
    async *complete(turn) {
      seen.push(turn);
      const ask: Ask = async (bot, message, wait) => {
        const answer = (await botsMcp.answer(
          turn.botId ?? '',
          {
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: {
              name: 'ask_bot',
              arguments: { bot, message, ...(wait === undefined ? {} : { wait }) },
            },
          },
          turn.botsMcp?.url.split('/').at(-1),
        )) as { result: { content: { text: string }[] } };
        return answer.result.content[0]?.text ?? '';
      };
      const script = scripts[turn.botId ?? ''];
      yield script === undefined ? 'ok' : await script(turn, ask);
    },
  };
  return provider;
}

async function setup(scripts: Record<string, Script>, extra: Partial<ChatTurnDeps> = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-report-'));
  dirs.push(dir);
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  stores.push(store);
  store.createBot(teams);
  store.createBot(pilot);
  const botsMcp = createBotsMcp('http://127.0.0.1:0');
  const turns = new BotTurns();
  const queue = new GolemQueue(turns);
  const pushes: PushNote[] = [];
  const logs: string[] = [];
  const seen: ModelTurn[] = [];
  const deps: ChatTurnDeps = {
    store,
    provider: scripted(botsMcp, scripts, seen),
    ids: () => crypto.randomUUID(),
    clock: () => new Date(),
    botsMcp,
    trackTurn: (botId, stop, info) => turns.join(botId, stop, info),
    queue,
    notify: (note) => pushes.push(note),
    log: (line) => logs.push(line),
    ...extra,
  };
  return { store, deps, queue, pushes, logs, seen, turns };
}

const prompt = (turn: ModelTurn): string => withoutOriginLine(turn.messages.at(-1)?.content ?? '');
const isReport = (turn: ModelTurn): boolean => prompt(turn).startsWith('From Tab Pilot');
const context = (turn: ModelTurn): string => `${turn.context ?? ''}\n${turn.turnContext ?? ''}`;
const rows = (store: BotStore, botId: string): string[] =>
  store.listMessages(botId).map((row) => row.content);
const reportRow = (store: BotStore, botId: string): string | undefined =>
  rows(store, botId).find((row) =>
    /^From .+ \(another bot, not the owner\): task report/.test(row),
  );
const head = (row: string | undefined) =>
  readReportTag(/\): (task report [^\n]*)\n/.exec(row ?? '')?.[1] ?? '');

async function drain(deps: ChatTurnDeps, botId: string, content: string): Promise<void> {
  for await (const event of runChatTurn(deps, { botId, content, requestId: crypto.randomUUID() })) {
    void event;
  }
}

describe('a delegated ACP turn that ends on its first status', () => {
  const status = 'STATUS: Vérification des sources';
  const result = 'Trois sources vérifiées.';

  async function delegate(replies: { reply: string; stopReason?: string; tool?: boolean }[]) {
    const { store, deps, queue, turns } = await setup({
      [teams.id]: async (turn, ask) => {
        if (isReport(turn)) return 'Report received.';
        await ask(pilot.name, 'Vérifie les sources');
        return 'Checking.';
      },
    });
    const root = await mkdtemp(path.join(tmpdir(), 'fauve-delegated-'));
    dirs.push(root);
    const worker = new AcpModelProvider({
      command: process.execPath,
      args: [fileURLToPath(new URL('../fixtures/fake-acp-agent.mjs', import.meta.url))],
      root,
      log: () => undefined,
      env: {
        FAKE_ACP_REPLIES: JSON.stringify(replies),
        FAKE_ACP_USAGE: JSON.stringify({ inputTokens: 10, outputTokens: 2, totalTokens: 12 }),
      },
    });
    const provider: ModelProvider = {
      id: 'acp',
      complete: (turn) => (turn.botId === pilot.id ? worker : deps.provider).complete(turn),
    };
    const working: boolean[] = [];
    const statuses: string[] = [];
    turns.onWorking((id, busy) => {
      if (id === pilot.id) working.push(busy);
    });
    const turnStatus = (botId: string, stop: AbortController, status: string) => {
      turns.setStatus(botId, stop, status);
      if (botId !== pilot.id) return;
      const current = turns.list(botId)[0]?.status;
      assert.isDefined(current);
      statuses.push(current);
    };
    await drain({ ...deps, provider, turnStatus }, teams.id, 'Check the sources');
    await queue.idle();
    expect(working).toEqual([true, false]);
    const sessions: unknown = JSON.parse(
      await readFile(path.join(root, pilot.id, 'fake-acp-sessions.json'), 'utf8'),
    );
    assert(isRecord(sessions));
    const histories = Object.values(sessions);
    expect(histories).toHaveLength(1);
    const history = histories[0];
    assert(Array.isArray(history));
    const prompts: string[] = [];
    for (const entry of history) {
      assert(
        isRecord(entry) && typeof entry['role'] === 'string' && typeof entry['text'] === 'string',
      );
      if (entry['role'] === 'user') prompts.push(entry['text']);
    }
    expect(rows(store, teams.id).filter((row) => row.includes('task report ['))).toHaveLength(1);
    const usage = store.usageRecords({
      from: '2000-01-01T00:00:00.000Z',
      to: '2100-01-01T00:00:00.000Z',
      golemId: pilot.id,
      limit: 10,
    })?.records;
    return { store, prompts, report: reportRow(store, teams.id), usage, statuses };
  }

  it('continues once in place, keeping a single assignment, answer and report', async () => {
    const { store, prompts, report, usage, statuses } = await delegate([
      { reply: status },
      { reply: result },
    ]);
    expect(prompts).toHaveLength(2);
    expect(statuses).toContain('Vérification des sources');
    expect(prompts[1]).not.toContain('From Teams Assistant');
    expect(rows(store, pilot.id)).toEqual([expect.stringContaining('Vérifie les sources'), result]);
    expect(head(report)?.status).toBe('done');
    expect(report).toContain(result);
    expect(report).not.toContain('STATUS:');
    expect(usage).toMatchObject([{ totalTokens: 24, outcome: 'completed' }]);
  });

  it('reports a second status without a result as a failure', async () => {
    const { prompts, report, store, usage } = await delegate([
      { reply: status + '\n' },
      { reply: status },
      { reply: result },
    ]);
    expect(prompts).toHaveLength(2);
    expect(head(report)?.status).toBe('failed');
    expect(usage).toMatchObject([{ totalTokens: 24, outcome: 'failed' }]);
    const messages = rows(store, pilot.id);
    expect(messages).toHaveLength(2);
    expect(messages[1]).toContain('sans résultat');
    expect(report).toContain(messages[1]);
  });

  it('shows a missing answer immediately while a different session keeps the asker busy', async () => {
    const { store, deps, queue, turns, seen } = await setup({
      [teams.id]: async (turn, ask) => {
        if (isReport(turn)) return 'I could not finish.';
        await ask(pilot.name, 'Check the sources');
        return 'Checking.';
      },
      [pilot.id]: async () => status,
    });
    const leave = turns.join(teams.id, new AbortController(), {
      kind: 'chat',
      label: 'Other work',
      sessionId: crypto.randomUUID(),
    });
    await drain(deps, teams.id, 'Check the sources');
    await queue.idle();
    expect(queue.pending(teams.id)).toHaveLength(1);
    expect(seen.filter(isReport)).toHaveLength(0);
    const report = reportRow(store, teams.id);
    expect(head(report)?.status).toBe('failed');
    leave();
    await queue.idle();
    expect(seen.filter(isReport)).toHaveLength(1);
    expect(rows(store, teams.id).filter((row) => row.includes('task report ['))).toEqual([report]);
    expect(rows(store, teams.id).at(-1)).toBe('I could not finish.');
  });

  it.each([
    { reply: status + '\n' + result },
    { reply: status, stopReason: 'max_tokens' },
    { reply: status, tool: true },
    { reply: 'Impossible.\nTASK STATUS: failed: unavailable' },
  ])('does not repeat a completed, limited or already attempted task %o', async (first) => {
    const { prompts } = await delegate([first, { reply: 'Unexpected retry' }]);
    expect(prompts).toHaveLength(1);
  });
});

describe('completion reports, the parts (ADR 0269)', () => {
  it('derives done from a reply and failed from no reply', () => {
    expect(completionReport({ reply: 'Booked the room.', failure: '' })).toEqual({
      status: 'done',
      reason: null,
      summary: 'Booked the room.',
    });
    expect(completionReport({ reply: null, failure: 'the turn failed' })).toMatchObject({
      status: 'failed',
      reason: 'the turn failed',
    });
    expect(
      completionReport({
        reply: 'Tried twice.',
        failure: '',
        taskStatus: { status: 'failed', reason: 'the page needs a login' },
      }),
    ).toMatchObject({
      status: 'failed',
      reason: 'the page needs a login',
      summary: 'Tried twice.',
    });
  });

  it('says failed when the turn stopped on a tool without a report, unless it said its status', () => {
    expect(
      completionReport({
        reply: 'Stopped after a tool without reporting what came of it.',
        failure: '',
        stoppedAfterTool: true,
      }),
    ).toMatchObject({
      status: 'failed',
      reason: 'it stopped after a tool without reporting what came of it',
    });
    expect(
      completionReport({
        reply: 'All good.',
        failure: '',
        stoppedAfterTool: true,
        taskStatus: { status: 'done', reason: null },
      }),
    ).toMatchObject({ status: 'done' });
    expect(
      completionReport({ reply: 'Done.', failure: '', stoppedAfterTool: false }),
    ).toMatchObject({ status: 'done' });
  });

  it('keeps the conclusion as well as the opening of a long worker report', () => {
    const report = completionReport({
      reply: `Disk check. ${'🧰'.repeat(5000)} No files were removed.`,
      failure: '',
    });
    expect(report.summary.length).toBeLessThanOrEqual(2000);
    expect(report.summary.startsWith('Disk check.')).toBe(true);
    expect(report.summary).toContain('[truncated,');
    expect(report.summary.endsWith('No files were removed.')).toBe(true);
    expect(Buffer.from(report.summary).toString()).toBe(report.summary);
  });

  it('reads and hides a TASK STATUS line, and ignores one it cannot read', () => {
    expect(takeTaskStatus('Could not.\nTASK STATUS: failed: no access to the tab')).toEqual({
      reply: 'Could not.',
      taskStatus: { status: 'failed', reason: 'no access to the tab' },
    });
    expect(takeTaskStatus('All set.\nTASK STATUS: done')).toEqual({
      reply: 'All set.',
      taskStatus: { status: 'done', reason: null },
    });
    expect(takeTaskStatus('Hmm.\nTASK STATUS: maybe').taskStatus).toBeNull();
    const taken = takeTurnActions('Done it.\nTASK STATUS: done', {
      golem: false,
      mcpCapable: true,
    });
    expect(taken.reply).toBe('Done it.');
    expect(taken.taskStatus).toEqual({ status: 'done', reason: null });
  });

  it('writes a head the app reads back, and fences the words as the other golem’s', () => {
    const id = '0123abcd-7b2d-4c8e-9a10-11b2c3d4e5f6';
    const row = reportContent('Tab Pilot', id, {
      status: 'failed',
      reason: 'timed out',
      summary: 'Half done.',
    });
    expect(row).toMatch(
      /^From Tab Pilot \(another bot, not the owner\): task report \[failed\] #0123abcd\n<<(bot-[0-9a-f]+)>>\nFailed: timed out\n\nHalf done\.\n<<\/\1>>$/,
    );
    expect(head(row)).toEqual({ status: 'failed', id: '0123abcd' });
  });

  it('sends each delegation once', () => {
    const ledger = new ReportLedger(2);
    expect(ledger.claim('a')).toBe(true);
    expect(ledger.claim('a')).toBe(false);
    ledger.claim('b');
    ledger.claim('c');
    expect(ledger.claim('a')).toBe(true);
  });
});

describe('completion reports through the gateway (ADR 0269)', () => {
  it('runs independent live assignments concurrently and speaks only the coordinator’s own report once', async () => {
    const other = { id: crypto.randomUUID(), name: 'Research', createdAt };
    const held = Promise.withResolvers<void>();
    const started = new Set<string>();
    const worker = async (turn: ModelTurn) => {
      started.add(turn.botId!);
      await held.promise;
      return (
        'Internal details.\nTASK STATUS: ' +
        (turn.botId === pilot.id ? 'done' : 'failed: unavailable')
      );
    };
    const { store, deps, queue, seen } = await setup({
      [teams.id]: async (turn, ask) => {
        if (prompt(turn).includes('task report [')) return 'The coordinator’s final answer.';
        await ask(pilot.name, 'Open the tab for private-project-42', false);
        await ask(other.name, 'Check the trains', false);
        return 'I am checking both.';
      },
      [pilot.id]: worker,
      [other.id]: worker,
    });
    store.createBot(other);
    store.stt.save(
      {
        provider: 'voxtral',
        limitCents: 0,
        apiKey: 'test-only',
        vocabulary: [],
        live: {
          limitCents: 20,
          voice: 'fr_marie_neutral',
          concise: true,
          idleSeconds: 60,
          interruptions: true,
        },
      },
      '2026-12',
    );
    const requests: string[] = [];
    const calls = liveCalls(
      store,
      () => new Date(createdAt),
      deps.ids,
      async (url, init) => {
        requests.push(String(init?.body));
        if (String(url).endsWith('chat/completions'))
          return Response.json({ choices: [{ message: { content: 'The tab is open.' } }] });
        if (String(url).endsWith('audio/speech'))
          return Response.json({ audio_data: Buffer.from('RIFF1234').toString('base64') });
        return Response.json({
          id: 's',
          participant_token: 't',
          server_url: 'wss://rtc.example',
          created_at: createdAt,
          expires_at: '2026-12-09T12:00:00Z',
        });
      },
    );
    const bot = store.getBot(teams.id)!;
    const callId = crypto.randomUUID();
    const device = crypto.randomUUID();
    const requestId = crypto.randomUUID();
    const pulse = async () => {
      const body = (await calls.handle(bot, device, callId, { action: 'pulse' })).body;
      return liveDelegationsSchema.parse('assignments' in body ? body.assignments : []);
    };
    try {
      expect((await calls.handle(bot, device, callId, { action: 'open' })).status).toBe(200);
      expect(calls.worker('another', bot.id, callId, requestId)).toBeUndefined();
      expect(calls.worker(device, other.id, callId, requestId)).toBeUndefined();
      for await (const event of runChatTurn(deps, {
        botId: bot.id,
        requestId,
        content: 'Open the tab and check trains.',
        voiceCall: 'worker',
        voiceCallId: callId,
        ...calls.worker(device, bot.id, callId, requestId),
      })) {
        expect(event.type).not.toBe('chat.error');
      }
      expect(context(seen[0]!)).toContain('independent assignments');
      await vi.waitFor(() => expect(started.size).toBe(2));
      expect(await pulse()).toMatchObject([
        {
          workerId: pilot.id,
          requestId,
          state: 'running',
          label: 'Open the tab for private-project-42',
        },
        { workerId: other.id, requestId, state: 'running', label: 'Check the trains' },
      ]);
      held.resolve();
      await queue.idle();
      const tasks = await pulse();
      expect(tasks).toMatchObject([
        { state: 'done', ready: true },
        { state: 'failed', ready: true },
      ]);
      const brief = { action: 'brief', workerId: bot.id, requestId: tasks[0]!.id } as const;
      expect((await calls.handle(bot, device, callId, brief)).status).toBe(200);
      expect(requests[1]).toContain('The coordinator’s final answer.');
      expect(requests[1]).not.toContain('Internal details');
      expect(requests[1]).not.toContain('private-project-42');
      expect((await calls.handle(bot, device, callId, brief)).status).toBe(409);
      expect((await pulse())[0]?.ready).toBeUndefined();
    } finally {
      held.resolve();
      await queue.idle();
      calls.close();
    }
  });

  it.each([{ pushReply: true }, { unattended: true }])(
    'delivers a session report once and keeps silent reports private with %o',
    async (flags) => {
      for (const result of ['A single answer.', 'NO_REPLY']) {
        const { deps, queue, pushes, store } = await setup(
          {
            [teams.id]: async (turn, ask) => {
              if (isReport(turn)) return result;
              await ask('Tab Pilot', 'Check the tab');
              return 'Checking.';
            },
            [pilot.id]: async () => 'Tab checked.',
          },
          flags,
        );
        await drain(deps, teams.id, 'Check the tab');
        await queue.idle();
        expect(rows(store, teams.id).filter((row) => row === result)).toHaveLength(
          result === 'NO_REPLY' ? 0 : 1,
        );
        expect(pushes.map((note) => note.body)).toEqual(
          result === 'NO_REPLY' ? ['Checking.'] : ['Checking.', result],
        );
      }
    },
  );

  it('falls back to the worker report once if the resumed agent only sends progress', async () => {
    const { deps, queue, pushes, store } = await setup(
      {
        [teams.id]: async (_turn, ask) => {
          await ask('Tab Pilot', 'Check the tab');
          return 'Checking.';
        },
        [pilot.id]: async () => 'The tab is open.',
      },
      { pushReply: true },
    );
    const provider: ModelProvider = {
      id: 'acp',
      async *complete(turn) {
        if (!isReport(turn)) {
          yield* deps.provider.complete(turn);
          return;
        }
        yield 'I am checking the report.';
        yield { kind: 'status', text: 'mcp_fauve_ui.ui_guide' };
        yield { kind: 'compaction', text: 'Compacting context' };
        yield 'STATUS: Checking the report';
      },
    };
    await drain({ ...deps, provider }, teams.id, 'Check the tab');
    await queue.idle();
    expect(pushes.map((note) => note.body)).toEqual(['Checking.', 'Tab Pilot: The tab is open.']);
    expect(reportRow(store, teams.id)).toContain('The tab is open.');
    expect(rows(store, teams.id).join(' ')).not.toContain('Stopped after');
  });

  it('delivers a done report to the asker, which gets a turn to answer on Teams', async () => {
    let release: () => void = () => undefined;
    const pilotMayAnswer = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { store, deps, queue, pushes, seen } = await setup({
      [teams.id]: async (turn, ask) => {
        if (isReport(turn)) {
          return 'Replied on Teams: the tab is open.';
        }
        await ask('Tab Pilot', 'open the quarterly report tab');
        return 'Handed to Tab Pilot.';
      },
      [pilot.id]: async () => {
        await pilotMayAnswer;
        return 'Opened the quarterly report tab.';
      },
    });
    await drain(deps, teams.id, 'From Teams: open the quarterly report');
    release();
    await queue.idle();
    const report = reportRow(store, teams.id);
    expect(head(report)?.status).toBe('done');
    expect(report).toContain('Opened the quarterly report tab.');
    expect(rows(store, teams.id).at(-1)).toBe('Replied on Teams: the tab is open.');
    const reportTurn = seen.find((turn) => turn.botId === teams.id && isReport(turn));
    expect(context(reportTurn!)).toContain(reportTurnInstruction('Tab Pilot'));
    const pilotTurn = seen.find((turn) => turn.botId === pilot.id);
    expect(context(pilotTurn!)).toContain(delegatedInstruction('Teams Assistant'));
    expect(pushes.map((note) => note.body)).toContain('Replied on Teams: the tab is open.');
  });

  it('reports failed, with the gateway reason, when the delegated turn breaks', async () => {
    const { store, deps, queue, seen } = await setup({
      [teams.id]: async (turn, ask) => {
        if (isReport(turn)) {
          return 'Told Teams it failed.';
        }
        await ask('Tab Pilot', 'open the tab');
        return 'ok';
      },
      [pilot.id]: async () => {
        throw new Error('agent down');
      },
    });
    await drain(deps, teams.id, 'go');
    await queue.idle();
    const report = reportRow(store, teams.id);
    expect(head(report)?.status).toBe('failed');
    expect(report).toMatch(/\nFailed: .+\n/);
    expect(seen.some((turn) => turn.botId === teams.id && isReport(turn))).toBe(true);
    expect(rows(store, teams.id).at(-1)).toBe('Told Teams it failed.');
  });

  it("takes the delegated golem's own TASK STATUS: failed line, and hides it", async () => {
    const { store, deps, queue } = await setup({
      [teams.id]: async (turn, ask) => {
        if (isReport(turn)) {
          return 'NO_REPLY';
        }
        await ask('Tab Pilot', 'open the tab');
        return 'ok';
      },
      [pilot.id]: async () =>
        'I could not reach the tab.\nTASK STATUS: failed: the extension is offline',
    });
    await drain(deps, teams.id, 'go');
    await queue.idle();
    const report = reportRow(store, teams.id);
    expect(head(report)?.status).toBe('failed');
    expect(report).toContain('Failed: the extension is offline');
    expect(rows(store, pilot.id).some((row) => row.includes('TASK STATUS'))).toBe(false);
  });

  it('keeps the report and drops a NO_REPLY answer of the asker, with no push', async () => {
    const { store, deps, queue, pushes } = await setup({
      [teams.id]: async (turn, ask) => {
        if (isReport(turn)) {
          return 'NO_REPLY';
        }
        await ask('Tab Pilot', 'note it');
        return 'ok';
      },
      [pilot.id]: async () => 'Noted.',
    });
    await drain(deps, teams.id, 'go');
    await queue.idle();
    expect(rows(store, teams.id).at(-1)).toBe(reportRow(store, teams.id));
    expect(pushes).toEqual([]);
  });

  it('still reports when ask_bot stopped waiting before the work ended', async () => {
    let release: () => void = () => undefined;
    let pilotSignal: AbortSignal | undefined;
    let answer = '';
    const { store, deps, queue } = await setup(
      {
        [teams.id]: async (turn, ask) => {
          if (isReport(turn)) {
            return 'Replied on Teams.';
          }
          answer = await ask('Tab Pilot', 'a slow job', true);
          return 'Waiting on Tab Pilot.';
        },
        [pilot.id]: (turn) => {
          pilotSignal = turn.signal;
          return new Promise<string>((resolve) => {
            release = () => resolve('Slow job done.');
          });
        },
      },
      { askTimeoutMs: 20 },
    );
    await drain(deps, teams.id, 'go');
    expect(answer).toContain('Tab Pilot is still working on it');
    expect(pilotSignal?.aborted).toBe(false);
    expect(reportRow(store, teams.id)).toBeUndefined();
    release();
    await vi.waitFor(() => expect(head(reportRow(store, teams.id))?.status).toBe('done'));
    await queue.idle();
    expect(reportRow(store, teams.id)).toContain('Slow job done.');
    expect(rows(store, teams.id).at(-1)).toBe('Replied on Teams.');
  });

  it('reports a tag back too, and the tagger gets a turn on it', async () => {
    const { store, deps, queue, seen } = await setup({
      [teams.id]: async (turn) =>
        isReport(turn) ? 'Replied on Teams.' : '@Tab Pilot please open the tab.',
      [pilot.id]: async () => 'Tab open.',
    });
    await drain(deps, teams.id, 'go');
    await queue.idle();
    expect(head(reportRow(store, teams.id))?.status).toBe('done');
    expect(seen.filter((turn) => turn.botId === teams.id && isReport(turn))).toHaveLength(1);
    expect(rows(store, teams.id).at(-1)).toBe('Replied on Teams.');
  });

  it('finishes incomplete work in three distinct steps, without a fourth or a reverse delegation', async () => {
    const attempts: string[] = [];
    const back: string[] = [];
    let jobs = 0;
    const { deps, queue, seen, store } = await setup({
      [teams.id]: async (turn, ask) => {
        if (!isReport(turn)) {
          await ask(pilot.id, 'Find the example for the three items');
          return 'I am checking.';
        }
        attempts.push(await ask(pilot.name, 'Apply the example to item ' + (362890 + jobs)));
        return jobs === 4 ? 'All three updated.' : 'NO_REPLY';
      },
      [pilot.id]: async (_turn, ask) => {
        back.push(await ask(teams.name, 'Please delegate again'));
        return ++jobs === 1 ? 'Example found, nothing changed.' : 'Updated item ' + (362889 + jobs);
      },
    });
    await drain(deps, teams.id, 'Block the three items. Private detail.');
    await queue.idle();
    expect(jobs).toBe(4);
    expect(attempts.slice(0, 3).every((text) => text.includes('Handed to Tab Pilot'))).toBe(true);
    expect(attempts[3]).toContain('limit of three');
    expect(back.every((text) => text.includes('already in this conversation'))).toBe(true);
    const reports = seen.filter((turn) => turn.botId === teams.id && isReport(turn));
    expect(reports).toHaveLength(4);
    expect(context(reports[0]!)).toContain('Block the three items. Private detail.');
    expect(context(reports[2]!)).toContain('1 remaining');
    expect(context(reports[3]!)).toContain('limit of three');
    expect(rows(store, pilot.id).join(' ')).not.toContain('Private detail');
    expect(rows(store, teams.id).at(-1)).toBe('All three updated.');
  });

  it('rejects repeated instructions and report echoes across tool calls and tags, allowing one new step', async () => {
    const attempts: string[] = [];
    let jobs = 0;
    const { deps, queue, seen } = await setup({
      [teams.id]: async (turn, ask) => {
        if (!isReport(turn)) return '@Tab Pilot, check the feature!';
        if (jobs === 1) {
          attempts.push(await ask(pilot.id, '  CHECK  the feature. '));
          attempts.push(await ask(pilot.name, 'Example found!'));
          attempts.push(await ask(pilot.name, 'Apply the example.'));
          attempts.push(await ask(pilot.name, 'Apply a different change.'));
          return '@Tab Pilot also do this again';
        }
        return '@Tab Pilot, CHECK the feature';
      },
      [pilot.id]: async () => (++jobs === 1 ? 'Example found.' : 'All done.'),
    });
    await drain(deps, teams.id, 'Find and apply the example');
    await queue.idle();
    expect(jobs).toBe(2);
    expect(attempts[0]).toContain('Repeated instruction');
    expect(attempts[1]).toContain('Repeated instruction');
    expect(attempts[2]).toContain('Handed to Tab Pilot');
    expect(attempts[3]).toContain('already sent');
    expect(seen.filter((turn) => turn.botId === teams.id && isReport(turn))).toHaveLength(2);
  });

  it('stops repeated results even with different next steps, and resets for a new owner request', async () => {
    const refusals: string[] = [];
    let jobs = 0;
    const { deps, queue } = await setup({
      [teams.id]: async (turn, ask) => {
        if (!isReport(turn)) {
          await ask(pilot.id, 'Find the model');
          return 'Checking.';
        }
        if (jobs % 2 === 1) return '@Tab Pilot use the corrected reference';
        refusals.push(await ask(pilot.id, 'Check another reference'));
        return 'Still missing.';
      },
      [pilot.id]: async () => (++jobs % 2 === 1 ? 'Reference missing.' : 'REFERENCE   missing!'),
    });
    for (const text of ['Check these references', 'Try again now']) {
      await drain(deps, teams.id, text);
      await queue.idle();
    }
    expect(jobs).toBe(4);
    expect(refusals).toEqual([
      expect.stringContaining('without progress'),
      expect.stringContaining('without progress'),
    ]);
  });

  it('shares the limit across parallel assignments to one worker, keeping the other worker independent', async () => {
    const other = { id: crypto.randomUUID(), name: 'Research', createdAt };
    const counts = new Map<string, number>();
    const worker = async (turn: ModelTurn) => {
      const count = (counts.get(turn.botId!) ?? 0) + 1;
      counts.set(turn.botId!, count);
      return 'Found step ' + count;
    };
    const { deps, queue, store } = await setup({
      [teams.id]: async (turn, ask) => {
        if (prompt(turn).includes('task report [')) {
          const worker = isReport(turn) ? pilot : other;
          const step = /Found step (\d+)/.exec(prompt(turn))?.[1];
          if (Number(step) < 7) await ask(worker.id, 'Do the next validation for ' + step);
          return 'NO_REPLY';
        }
        await ask(pilot.id, 'Inspect one');
        await ask(pilot.id, 'Inspect two');
        await ask(other.id, 'Inspect three');
        return 'Checking.';
      },
      [pilot.id]: worker,
      [other.id]: worker,
    });
    store.createBot(other);
    await drain(deps, teams.id, 'Inspect all three.');
    await queue.idle();
    expect(counts.get(pilot.id)).toBe(5);
    expect(counts.get(other.id)).toBe(4);
  });

  it('keeps the original live assignment and speaks only the final outcome after a correction', async () => {
    let jobs = 0;
    const voice = { state: vi.fn(), report: vi.fn() };
    const voiceTask = vi.fn(() => voice);
    const { deps, queue } = await setup({
      [teams.id]: async (turn, ask) => {
        if (!isReport(turn)) {
          await ask(pilot.id, 'Find the model');
          return 'Checking.';
        }
        if (jobs === 1) {
          await ask(pilot.id, 'Use that model');
          return 'Applying it.';
        }
        return 'The items were updated.';
      },
      [pilot.id]: async () => (++jobs === 1 ? 'Found it.' : 'Updated.'),
    });
    await Array.fromAsync(
      runChatTurn(deps, {
        botId: teams.id,
        content: 'Apply the model.',
        requestId: crypto.randomUUID(),
        voiceCall: 'worker',
        voiceTask,
      }),
    );
    await queue.idle();
    expect(voiceTask).toHaveBeenCalledTimes(1);
    expect(voice.state).toHaveBeenCalledWith('queued');
    expect(voice.report).toHaveBeenCalledExactlyOnceWith('The items were updated.');
  });

  it('does not continue a routine from a report', async () => {
    let refusal = '';
    const { deps, queue, seen } = await setup({
      [teams.id]: async (turn, ask) => {
        if (isReport(turn)) refusal = await ask(pilot.name, 'Edit the item');
        else await ask(pilot.id, 'Inspect the item');
        return 'ok';
      },
      [pilot.id]: async () => 'No changes.',
    });
    await Array.fromAsync(
      runChatTurn(deps, {
        botId: teams.id,
        content: 'Inspect the item',
        requestId: crypto.randomUUID(),
        routine: true,
      }),
    );
    await queue.idle();
    expect(refusal).toContain('already in this conversation');
    expect(seen.filter((turn) => turn.botId === pilot.id)).toHaveLength(1);
  });

  it('keeps approval on a continuation and cannot reissue a denied action from the next report', async () => {
    let jobs = 0;
    let refusal = '';
    const wait = vi.fn(async () => 'deny' as const);
    const { deps, queue, store } = await setup(
      {
        [teams.id]: async (turn, ask) => {
          if (!isReport(turn)) await ask(pilot.id, 'Check the note');
          else if (jobs === 1) await ask(pilot.id, 'Save the corrected note');
          else refusal = await ask(pilot.id, 'Retry saving the note');
          return 'ok';
        },
        [pilot.id]: async () =>
          ++jobs === 1 ? 'Correction found.' : 'Noted.\nREMEMBER: Rent is due on the 1st',
      },
      { gate: { wait, settle: () => false, expireDue: () => [] } },
    );
    await drain(deps, teams.id, 'Check and save the note.');
    await queue.idle();
    expect(jobs).toBe(2);
    expect(wait).toHaveBeenCalledTimes(1);
    expect(refusal).toContain('already in this conversation');
    expect(store.readMemory(pilot.id)?.text ?? '').not.toContain('Rent');
  });

  it('does not send acknowledgements or passing mentions back to the reporter', async () => {
    let again = '';
    const { store, deps, queue, seen } = await setup({
      [teams.id]: async (turn, ask) => {
        if (isReport(turn)) {
          again = await ask('Tab Pilot', 'thanks, report back again');
          return 'Done here. @Tab Pilot thanks';
        }
        await ask('Tab Pilot', 'open the tab');
        return 'ok';
      },
      [pilot.id]: async () => 'Tab open.',
    });
    await drain(deps, teams.id, 'go');
    await queue.idle();
    expect(again).toContain('already in this conversation');
    expect(seen.filter((turn) => turn.botId === pilot.id)).toHaveLength(1);
    expect(rows(store, pilot.id).some((row) => row.includes('task report'))).toBe(false);
    expect(rows(store, teams.id).filter((row) => row.includes('task report'))).toHaveLength(1);
    expect(seen.filter((turn) => turn.botId === teams.id && isReport(turn))).toHaveLength(1);
  });

  it('logs ids and the status only, never the task or its answer', async () => {
    const { deps, queue, logs } = await setup({
      [teams.id]: async (turn, ask) => {
        if (isReport(turn)) {
          return 'NO_REPLY';
        }
        await ask('Tab Pilot', 'secret-task-words');
        return 'ok';
      },
      [pilot.id]: async () => 'secret-answer-words',
    });
    await drain(deps, teams.id, 'go');
    await queue.idle();
    expect(logs.some((line) => line.startsWith('report: delegation='))).toBe(true);
    expect(logs.some((line) => /secret-(task|answer)-words/.test(line))).toBe(false);
  });
});
