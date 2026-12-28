import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseMessageList, parseServerEvent, type ServerEvent } from '@fauve/shared';
import { readAttachmentBytes, readAttachmentMeta } from './attachments.js';
import { reasoningStatus } from './activity-status.js';
import { describe, expect, it } from 'vitest';
import {
  agentSessionRotation,
  endsStoppedAfterTool,
  runChatTurn,
  stoppedAfterTool,
  type ChatTurnDeps,
} from './chat-turn.js';
import {
  EchoModelProvider,
  type ModelChunk,
  type ModelProvider,
  type ModelTurn,
} from './echo-provider.js';
import { openBotStore, type BotStore } from './store.js';

const bot = {
  id: '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6',
  name: 'Nimbus',
  createdAt: '2026-11-03T21:00:00.000Z',
};

const userId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const assistantId = 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff';
const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);

function ids(): () => string {
  const values = [userId, assistantId];
  let index = 0;
  return () => {
    const next = values[index];
    index += 1;
    return next ?? `00000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}`;
  };
}

function clock(): () => Date {
  const values = [new Date('2026-11-03T21:06:00.000Z'), new Date('2026-11-03T21:06:01.000Z')];
  let index = 0;
  return () => {
    const next = values[index];
    index += 1;
    return next ?? new Date(Date.UTC(2026, 10, 3, 21, 6, index));
  };
}

async function collect(
  store: BotStore,
  provider: ModelProvider,
  content: string,
  botId = bot.id,
  extra: Partial<ChatTurnDeps> = {},
) {
  const events = [];
  for await (const event of runChatTurn(
    { store, provider, ids: ids(), clock: clock(), ...extra },
    { botId, content, requestId: 'req-1' },
  )) {
    events.push(event);
  }
  return events;
}

class AttachProvider implements ModelProvider {
  readonly id = 'claude-code' as const;
  constructor(
    private readonly line: string,
    private readonly words = 'Voici le rapport.',
  ) {}
  async *complete(_turn: ModelTurn): AsyncIterable<ModelChunk> {
    yield `${this.words}\n${this.line}`;
  }
}

class ReasoningProvider implements ModelProvider {
  readonly id = 'claude-code' as const;
  async *complete(turn: ModelTurn): AsyncIterable<ModelChunk> {
    yield { kind: 'status', text: 'Working through it' };
    yield `${turn.botDescription ?? 'none'}`;
  }
}

class StatusLineProvider implements ModelProvider {
  readonly id = 'claude-code' as const;
  async *complete(_turn: ModelTurn): AsyncIterable<ModelChunk> {
    yield { kind: 'status', text: 'Working through it' };
    yield 'STA';
    yield "TUS: Vérification du statut de l'entreprise\nJe regarde.";
    yield { kind: 'status', text: 'Searching the web' };
    yield { kind: 'status', text: 'Working through it' };
    yield { kind: 'status', text: 'Working through it' };
    yield ' La SAS est active.';
  }
}

class TextThenReasoningProvider implements ModelProvider {
  readonly id = 'claude-code' as const;
  async *complete(_turn: ModelTurn): AsyncIterable<ModelChunk> {
    yield 'STATUS: Checking the company\nFirst part.';
    yield { kind: 'status', text: 'Working through it' };
    yield ' Second part.';
  }
}

class TwoMessagesProvider implements ModelProvider {
  readonly id = 'acp' as const;
  async *complete(_turn: ModelTurn): AsyncIterable<ModelChunk> {
    yield 'STATUS: Reading the config\nReading it now.';
    yield { kind: 'status', text: 'fauve-executor_read' };
    yield 'STATUS: Writing the patch\nPatch written.';
  }
}

class LeakingProvider implements ModelProvider {
  readonly id = 'echo' as const;
  async *complete(_turn: ModelTurn): AsyncIterable<string> {
    yield 'partial';
    throw new Error('sk-secret-should-not-leak');
  }
}

describe('chat turn', () => {
  it('reports a status-only turn without storing an empty assistant message', async () => {
    const store = openBotStore(':memory:');
    store.createBot(bot);
    const events = await collect(store, new AttachProvider('STATUS: Checking', ''), 'hello');
    expect(events.at(-1)).toMatchObject({
      type: 'chat.error',
      message: 'This message got no reply',
    });
    expect(store.listMessages(bot.id)?.map((row) => row.content)).toEqual(['hello']);
    store.close();
  });

  it('persists the user text and the echoed reply', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-chat-'));
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    store.createBot(bot);
    const events = await collect(store, new EchoModelProvider(), '  hello fauve  ');
    expect(events).toEqual([
      {
        type: 'chat.ack',
        requestId: 'req-1',
        userMessage: {
          id: userId,
          botId: bot.id,
          role: 'user',
          content: 'hello fauve',
          createdAt: '2026-11-03T21:06:00.000Z',
          sourceDeviceId: null,
          screenshotId: null,
        },
      },
      { type: 'chat.delta', requestId: 'req-1', delta: 'Echo: he' },
      { type: 'chat.delta', requestId: 'req-1', delta: 'llo fauv' },
      { type: 'chat.delta', requestId: 'req-1', delta: 'e' },
      {
        type: 'chat.done',
        requestId: 'req-1',
        assistantMessage: {
          id: assistantId,
          botId: bot.id,
          role: 'assistant',
          content: 'Echo: hello fauve',
          createdAt: '2026-11-03T21:06:01.000Z',
          sourceDeviceId: null,
          screenshotId: null,
        },
        notify: true,
      },
    ]);
    expect(store.listMessages(bot.id)?.map((message) => message.content)).toEqual([
      'hello fauve',
      'Echo: hello fauve',
    ]);
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('streams a provider status as chat.status and passes the bot description', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-chat-'));
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    store.createBot({ ...bot, description: 'A weather nerd' });
    const events = await collect(store, new ReasoningProvider(), 'hello');
    expect(events.map((event) => event.type)).toEqual([
      'chat.ack',
      'chat.status',
      'chat.delta',
      'chat.done',
    ]);
    expect(events[1]).toEqual({
      type: 'chat.status',
      requestId: 'req-1',
      status: 'Working through it',
      kind: 'reasoning',
    });
    expect(store.listMessages(bot.id)?.at(-1)?.content).toBe('A weather nerd');
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('keeps the intent through generic reasoning and streams only the answer', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-chat-'));
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    store.createBot(bot);
    const events = await collect(store, new StatusLineProvider(), 'Ma SAS est-elle active ?');
    const intent = "Vérification du statut de l'entreprise";
    expect(
      events
        .filter((event) => event.type === 'chat.status')
        .map((event) => (event.type === 'chat.status' ? event.status : '')),
    ).toEqual(['Réflexion', intent]);
    expect(events.flatMap((event) => (event.type === 'chat.status' ? [event.kind] : []))).toEqual([
      'reasoning',
      'intent',
    ]);
    const shown = events.map((event) => (event.type === 'chat.delta' ? event.delta : '')).join('');
    expect(shown).toBe('La SAS est active.');
    expect(store.listMessages(bot.id)?.map((message) => message.content)).toEqual([
      'Ma SAS est-elle active ?',
      'La SAS est active.',
    ]);
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('puts progress in activity and saves only the final answer', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-chat-'));
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    store.createBot(bot);
    let index = 0;
    const nextId = (): string => {
      index += 1;
      return `00000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}`;
    };
    let tick = 0;
    const events = [];
    for await (const event of runChatTurn(
      {
        store,
        provider: new TwoMessagesProvider(),
        ids: nextId,
        clock: () => new Date(Date.UTC(2026, 10, 3, 21, 6, tick++)),
      },
      { botId: bot.id, content: 'add the provider', requestId: 'req-1' },
    )) {
      events.push(event);
    }
    expect(
      events.map((event) =>
        event.type === 'chat.delta'
          ? `delta:${event.delta}`
          : event.type === 'chat.status'
            ? `status:${event.status}`
            : event.type === 'chat.message'
              ? `message:${event.message.content}`
              : event.type === 'chat.done'
                ? `done:${event.assistantMessage.content}`
                : event.type,
      ),
    ).toEqual([
      'chat.ack',
      'status:Reading the config',
      'status:Writing the patch',
      'delta:Patch written.',
      'done:Patch written.',
    ]);
    expect(store.listMessages(bot.id)?.map((message) => message.content)).toEqual([
      'add the provider',
      'Patch written.',
    ]);
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('uses plain progress when a tool has no new status and keeps technical lines private', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-chat-'));
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    store.createBot(bot);
    try {
      const events = await collect(
        store,
        {
          id: 'acp',
          async *complete(): AsyncIterable<ModelChunk> {
            yield 'STA';
            yield 'TUS: Recherche du PNJ';
            yield { kind: 'status', text: 'Searching the web' };
            yield 'Je vérifie la ';
            yield 'fiche de **Buzzek**.';
            yield { kind: 'status', text: 'Browsing the web' };
            yield 'browser_screenshot({selector: "#map"})';
            yield { kind: 'status', text: 'Browsing the web' };
            yield 'Il est à Gadgetzan.';
          },
        },
        'Où est-il ?',
      );
      expect(
        events.flatMap((event) => (event.type === 'chat.status' ? [event.status] : [])),
      ).toEqual(['Recherche du PNJ', 'Je vérifie la fiche de Buzzek.']);
      expect(events.flatMap((event) => (event.type === 'chat.delta' ? [event.delta] : []))).toEqual(
        ['Il est à Gadgetzan.'],
      );
      expect(store.listMessages(bot.id)?.map((row) => row.content)).toEqual([
        'Où est-il ?',
        'Il est à Gadgetzan.',
      ]);
    } finally {
      store.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('keeps an action line that ends an earlier message out of the chat', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-chat-'));
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    store.createBot(bot);
    let index = 0;
    const nextId = (): string => {
      index += 1;
      return `00000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}`;
    };
    const events = [];
    for await (const event of runChatTurn(
      {
        store,
        provider: {
          id: 'acp' as const,
          async *complete(): AsyncIterable<ModelChunk> {
            yield 'STATUS: Reading\nRead it.\nREMEMBER: the owner likes tea.';
            yield { kind: 'status', text: 'fauve-executor_write' };
            yield 'STATUS: Saving\nSaved.';
          },
        },
        ids: nextId,
        clock: () => new Date('2026-11-03T21:06:00.000Z'),
      },
      { botId: bot.id, content: 'hello', requestId: 'req-1' },
    )) {
      events.push(event);
    }
    const stored = store.listMessages(bot.id)?.map((message) => message.content) ?? [];
    expect(stored).toEqual(['hello', 'Saved.']);
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('takes a CARD WAITING line off a turn no card runs, and ignores it (ADR 0254)', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-chat-'));
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    store.createBot(bot);
    let index = 0;
    const nextId = (): string => {
      index += 1;
      return `00000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}`;
    };
    const events: ServerEvent[] = [];
    for await (const event of runChatTurn(
      {
        store,
        provider: {
          id: 'acp' as const,
          async *complete(): AsyncIterable<ModelChunk> {
            yield 'PR #364 est ouverte.\nCARD WAITING: #364 attend le merge de Shipper';
            yield { kind: 'status', text: 'fauve-executor_write' };
            yield 'Je surveille la CI.\nCARD WAITING: la CI de #364\nNOTIFY: la PR attend';
          },
        },
        ids: nextId,
        clock: () => new Date('2026-11-03T21:06:00.000Z'),
      },
      { botId: bot.id, content: 'Où en est la PR ?', requestId: 'req-1' },
    )) {
      events.push(event);
    }
    const stored = store.listMessages(bot.id)?.map((message) => message.content) ?? [];
    expect(stored).toEqual(['Où en est la PR ?', 'Je surveille la CI.']);
    expect(stored.some((content) => content.includes('CARD WAITING'))).toBe(false);
    const shown = events.flatMap((event) =>
      event.type === 'chat.message'
        ? [event.message.content]
        : event.type === 'chat.done'
          ? [event.assistantMessage.content]
          : [],
    );
    expect(shown.some((content) => content.includes('CARD WAITING'))).toBe(false);
    const done = events.find((event) => event.type === 'chat.done');
    expect(done !== undefined && 'waitingFor' in done).toBe(false);
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('keeps a quiet run in one message: its report, without the narration before its tool', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-chat-'));
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    store.createBot(bot);
    let index = 0;
    const nextId = (): string => {
      index += 1;
      return `00000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}`;
    };
    const events = [];
    for await (const event of runChatTurn(
      {
        store,
        provider: new TwoMessagesProvider(),
        ids: nextId,
        clock: () => new Date('2026-11-03T21:06:00.000Z'),
      },
      { botId: bot.id, content: 'check the inbox', requestId: 'req-1', quiet: true },
    )) {
      events.push(event);
    }
    expect(events.some((event) => event.type === 'chat.message')).toBe(false);
    expect(store.listMessages(bot.id)?.map((message) => message.content)).toEqual([
      'check the inbox',
      'Patch written.',
    ]);
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('keeps every tool update out of the chat even past the old message limit', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-chat-'));
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    store.createBot(bot);
    let index = 0;
    const nextId = (): string => {
      index += 1;
      return `00000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}`;
    };
    const events = [];
    for await (const event of runChatTurn(
      {
        store,
        provider: {
          id: 'acp' as const,
          async *complete(): AsyncIterable<ModelChunk> {
            for (let turn = 1; turn <= 20; turn += 1) {
              yield `STATUS: Step ${turn}\nMessage ${turn}.`;
              yield { kind: 'status', text: `tool ${turn}` };
            }
            yield 'STATUS: Done\nDone.';
          },
        },
        ids: nextId,
        clock: () => new Date('2026-11-03T21:06:00.000Z'),
      },
      { botId: bot.id, content: 'go', requestId: 'req-1' },
    )) {
      events.push(event);
    }
    const stored = store.listMessages(bot.id)?.map((message) => message.content) ?? [];
    expect(stored).toEqual(['go', 'Done.']);
    expect(events.filter((event) => event.type === 'chat.message')).toHaveLength(0);
    expect(events.flatMap((event) => (event.type === 'chat.delta' ? [event.delta] : []))).toEqual([
      'Done.',
    ]);
    expect(events.flatMap((event) => (event.type === 'chat.status' ? [event.status] : []))).toEqual(
      [...Array.from({ length: 20 }, (_, i) => 'Step ' + (i + 1)), 'Done'],
    );
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('pushes the last message when a turn ends on a tool call', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-chat-'));
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    store.createBot(bot);
    const pushed: { title: string; body: string }[] = [];
    let index = 0;
    const nextId = (): string => {
      index += 1;
      return `00000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}`;
    };
    for await (const _event of runChatTurn(
      {
        store,
        provider: {
          id: 'acp' as const,
          async *complete(): AsyncIterable<ModelChunk> {
            yield 'STATUS: Reading\nReading it now.';
            yield { kind: 'status', text: 'tool done' };
          },
        },
        ids: nextId,
        clock: () => new Date('2026-11-03T21:06:00.000Z'),
        unattended: true,
        notify: (note: { title: string; body: string }) => pushed.push(note),
      },
      { botId: bot.id, content: 'hello', requestId: 'req-1' },
    )) {
      // Nobody watches an unattended turn; its reply is pushed.
    }
    expect(pushed).toEqual([
      {
        title: bot.name,
        body: stoppedAfterTool('tool done', true),
        botId: bot.id,
        direct: true,
        event: { kind: 'reply', asked: false },
      },
    ]);
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('names the stopped tool without its arguments, code, quotes, or markdown', () => {
    expect(stoppedAfterTool('Run the tests', true)).toBe(
      'Stopped after “Run the tests” without reporting what came of it. Ask for a report to see where it is.',
    );
    expect(stoppedAfterTool('Used gmail search: "token ghp_x"', true)).toContain(
      '“Used gmail search”',
    );
    expect(stoppedAfterTool('const a = await b()', true)).toContain(
      'Stopped after a tool call without',
    );
    expect(stoppedAfterTool('x" and passed. **ok** [a](b)', true)).toContain(
      '“x and passed. ok a (b)”',
    );
    expect(stoppedAfterTool('`curl -H "Authorization: Bearer x"`', true)).toContain(
      'Stopped after a command without',
    );
    expect(stoppedAfterTool('x&#8221 done', true)).toContain('“x 8221 done”');
    expect(stoppedAfterTool('Run the tests', false)).not.toContain('Ask for a report');
  });

  it('recognizes the stopped-after-tool closing line, and only it', () => {
    expect(endsStoppedAfterTool(stoppedAfterTool('Run the tests', true))).toBe(true);
    expect(endsStoppedAfterTool(stoppedAfterTool('Run the tests', false))).toBe(true);
    expect(
      endsStoppedAfterTool(`All 12 tests pass.\n\n${stoppedAfterTool('Run the tests', false)}`),
    ).toBe(true);
    expect(endsStoppedAfterTool('All 12 tests pass.')).toBe(false);
    expect(endsStoppedAfterTool('Stopped after a tool, still working on it.')).toBe(false);
  });

  it('says a turn stopped on a tool with no report, and only then', async () => {
    const run = async (
      chunks: readonly ModelChunk[],
      quiet = false,
    ): Promise<{ events: ServerEvent[]; rows: string[] }> => {
      const dir = await mkdtemp(path.join(tmpdir(), 'fauve-chat-'));
      const store = openBotStore(path.join(dir, 'fauve.sqlite'));
      store.createBot(bot);
      let index = 0;
      const events: ServerEvent[] = [];
      for await (const event of runChatTurn(
        {
          store,
          provider: {
            id: 'acp' as const,
            async *complete(): AsyncIterable<ModelChunk> {
              yield* chunks;
            },
          },
          ids: () => {
            index += 1;
            return `00000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}`;
          },
          clock: () => new Date('2026-11-03T21:06:00.000Z'),
        },
        { botId: bot.id, content: 'run the tests', requestId: 'req-1', quiet },
      )) {
        events.push(event);
      }
      const rows = store
        .listMessages(bot.id)!
        .filter((row) => row.role === 'assistant')
        .map((row) => row.content);
      store.close();
      await rm(dir, { recursive: true, force: true });
      return { events, rows };
    };
    const stopped = await run([
      'STATUS: Tests\nI run the gateway tests.',
      { kind: 'status', text: 'Run the gateway tests' },
    ]);
    expect(stopped.rows).toEqual([stoppedAfterTool('Run the gateway tests', true)]);
    const last = stopped.events.at(-1);
    expect(last?.type === 'chat.done' && last.assistantMessage.content).toBe(
      stoppedAfterTool('Run the gateway tests', true),
    );
    const reported = await run([
      'STATUS: Tests\nI run the gateway tests.',
      { kind: 'status', text: 'Run the gateway tests' },
      'STATUS: Done\nAll 12 tests pass.',
    ]);
    expect(reported.rows).toEqual(['All 12 tests pass.']);
    const thought = await run([
      { kind: 'status', text: 'Run the gateway tests' },
      'STATUS: Done\nAll 12 tests pass.',
      { kind: 'status', text: reasoningStatus },
    ]);
    expect(thought.rows).toEqual(['All 12 tests pass.']);
    const noted = await run([
      { kind: 'status', text: 'Run the gateway tests' },
      'REMEMBER: the tests are slow',
    ]);
    expect(noted.rows.at(-1)).toContain(stoppedAfterTool('Run the gateway tests', true));
    const quiet = await run(
      ['STATUS: Tests\nNothing new.', { kind: 'status', text: 'Run the gateway tests' }],
      true,
    );
    expect(quiet.rows.join('\n')).not.toContain('Stopped after');
  });

  it('does not hand a resumed session the rows its own last turn wrote', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-chat-'));
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    store.createBot(bot);
    const seen: ModelTurn[] = [];
    const provider: ModelProvider = {
      id: 'acp',
      async *complete(turn: ModelTurn): AsyncIterable<ModelChunk> {
        seen.push(turn);
        turn.agentSession?.save(`session-${seen.length}`);
        if (seen.length === 1) {
          yield 'STATUS: First\nOne.';
          yield { kind: 'status', text: 'tool' };
          yield 'STATUS: Second\nTwo.';
          return;
        }
        yield 'STATUS: Third\nThree.';
      },
    };
    let index = 0;
    const nextId = (): string => {
      index += 1;
      return `00000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}`;
    };
    const deps = {
      store,
      provider,
      ids: nextId,
      clock: () => new Date('2026-11-03T21:06:00.000Z'),
    };
    for await (const _event of runChatTurn(deps, {
      botId: bot.id,
      content: 'first question',
      requestId: 'req-1',
    })) {
      // The first turn's own rows are stored.
    }
    for await (const _event of runChatTurn(deps, {
      botId: bot.id,
      content: 'second question',
      requestId: 'req-2',
    })) {
      // The second turn resumes the session saved by the first.
    }
    expect(seen).toHaveLength(2);
    expect(seen[1]?.agentSession?.id).toBe('session-1');
    expect(seen[1]?.agentSession?.missed).toEqual([]);
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('keeps both parts of an answer split by reasoning in a single reply', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-chat-'));
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    store.createBot(bot);
    const events = await collect(store, new TextThenReasoningProvider(), 'hello');
    expect(
      events
        .filter((event) => event.type === 'chat.status' || event.type === 'chat.delta')
        .map((event) =>
          event.type === 'chat.status'
            ? `status:${event.status}`
            : `delta:${event.type === 'chat.delta' ? event.delta : ''}`,
        ),
    ).toEqual(['status:Checking the company', 'delta:First part. Second part.']);
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('reports an unknown bot and does not create messages', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-chat-'));
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    const events = await collect(store, new EchoModelProvider(), 'hello');
    expect(events).toEqual([
      { type: 'chat.error', requestId: 'req-1', message: 'Golem not found' },
    ]);
    expect(store.listMessages(bot.id)).toBeNull();
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('rejects an empty or oversized message before writing', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-chat-'));
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    store.createBot(bot);
    expect(await collect(store, new EchoModelProvider(), '   ')).toEqual([
      { type: 'chat.error', requestId: 'req-1', message: 'Message is empty' },
    ]);
    expect(await collect(store, new EchoModelProvider(), 'x'.repeat(8001))).toEqual([
      { type: 'chat.error', requestId: 'req-1', message: 'Message is too long' },
    ]);
    expect(store.listMessages(bot.id)).toEqual([]);
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('hides a provider failure and keeps only the user message', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-chat-'));
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    store.createBot(bot);
    const events = await collect(store, new LeakingProvider(), 'hello fauve');
    expect(events.map((event) => event.type)).toEqual(['chat.ack', 'chat.delta', 'chat.error']);
    expect(events[2]).toEqual({
      type: 'chat.error',
      requestId: 'req-1',
      message: 'The model provider failed',
    });
    expect(JSON.stringify(events)).not.toContain('sk-secret');
    expect(store.listMessages(bot.id)?.map((message) => message.role)).toEqual(['user']);
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('stores no reply made only of spaces and hidden characters', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-chat-'));
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    store.createBot(bot);
    const silent: ModelProvider = {
      id: 'acp',
      async *complete() {
        yield { kind: 'status', text: 'Working through it' };
        yield `  \n${String.fromCodePoint(0x200b)} `;
      },
    };
    const events = await collect(store, silent, 'hello fauve');
    expect(events.at(-1)).toEqual({
      type: 'chat.error',
      requestId: 'req-1',
      message: 'This message got no reply',
    });
    expect(store.listMessages(bot.id)?.map((message) => message.role)).toEqual(['user']);
    expect(parseMessageList({ messages: store.listMessages(bot.id) }).success).toBe(true);
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('asks a provider that failed before writing once more and keeps its reply', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-chat-'));
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    store.createBot(bot);
    let calls = 0;
    const flaky: ModelProvider = {
      id: 'claude-code',
      async *complete() {
        calls += 1;
        if (calls === 1) {
          yield { kind: 'status', text: reasoningStatus };
          throw new Error('connection reset');
        }
        yield 'Back on my feet.';
      },
    };
    const lines: string[] = [];
    const events = await collect(store, flaky, 'hello fauve', bot.id, {
      providerRetryDelayMs: 0,
      log: (line) => lines.push(line),
    });
    expect(calls).toBe(2);
    expect(events.some((event) => event.type === 'chat.error')).toBe(false);
    expect(events.at(-1)?.type).toBe('chat.done');
    expect(store.listMessages(bot.id)?.map((message) => message.content)).toEqual([
      'hello fauve',
      'Back on my feet.',
    ]);
    expect(lines.some((line) => line.includes('provider failed on try 1'))).toBe(true);
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('keeps the user row and refuses in local without a command or a device', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-chat-'));
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    store.createBot(bot);
    let index = 0;
    const nextId = (): string => {
      index += 1;
      return `00000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}`;
    };
    const seen: string[] = [];
    for (const content of ['in local', 'in local ping']) {
      for await (const event of runChatTurn(
        {
          store,
          provider: new EchoModelProvider(),
          ids: nextId,
          clock: () => new Date('2026-11-03T21:06:00.000Z'),
        },
        { botId: bot.id, content, requestId: 'req-1' },
      )) {
        if (event.type === 'chat.error') {
          seen.push(event.message);
        }
      }
    }
    expect(seen).toEqual(['Say what to run in local', 'This device is not registered']);
    expect(store.listMessages(bot.id)?.map((message) => message.content)).toEqual([
      'in local',
      'in local ping',
    ]);
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('copies the file a trailing ATTACH line names out of the bot workspace', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-chat-'));
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    store.createBot(bot);
    const workspace = path.join(dir, 'workspace');
    await mkdir(path.join(workspace, bot.id, 'reports'), { recursive: true });
    await writeFile(path.join(workspace, bot.id, 'reports', 'compare.html'), '<h1>Fauve</h1>');
    const events = await collect(
      store,
      new AttachProvider('ATTACH: {"path":"reports/compare.html","name":"Fauve vs OpenBot"}'),
      'Montre le rapport',
      bot.id,
      {
        workspaceRoot: workspace,
        sharedRoot: path.join(dir, 'shared'),
        attachmentsRoot: path.join(dir, 'attachments'),
      },
    );
    const done = events.at(-1);
    expect(done).toMatchObject({
      type: 'chat.done',
      assistantMessage: {
        content: 'Voici le rapport.',
        attachments: [{ name: 'Fauve vs OpenBot', kind: 'html', size: 14 }],
      },
    });
    const attachment =
      done?.type === 'chat.done' ? done.assistantMessage.attachments?.[0] : undefined;
    expect(attachment).toBeDefined();
    expect(
      existsSync(
        path.join(dir, 'attachments', `${attachment?.id ?? 'missing'}.${attachment?.token ?? ''}`),
      ),
    ).toBe(true);
    const stored = store.listMessages(bot.id)?.at(-1);
    expect(stored?.content).toBe('Voici le rapport.');
    expect(stored?.attachments).toEqual(done?.type === 'chat.done' ? [attachment] : []);
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('copies a file a full workspace path names, as the attach instruction shows it', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-chat-'));
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    store.createBot(bot);
    const workspace = path.join(dir, 'workspace');
    const report = path.join(workspace, bot.id, 'reports', 'compare.html');
    await mkdir(path.dirname(report), { recursive: true });
    await writeFile(report, '<h1>Fauve</h1>');
    const events = await collect(
      store,
      new AttachProvider(`ATTACH: ${JSON.stringify({ path: report, name: 'Full path report' })}`),
      'Montre le rapport',
      bot.id,
      {
        workspaceRoot: workspace,
        sharedRoot: path.join(dir, 'shared'),
        attachmentsRoot: path.join(dir, 'attachments'),
      },
    );
    expect(events.at(-1)).toMatchObject({
      type: 'chat.done',
      assistantMessage: {
        content: 'Voici le rapport.',
        attachments: [{ name: 'Full path report', kind: 'html', size: 14 }],
      },
    });
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('says a named file is missing instead of leaving a silent hole', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-chat-'));
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    store.createBot(bot);
    const events = await collect(
      store,
      new AttachProvider('ATTACH: {"path":"nope.png"}', 'Voici.'),
      'Montre',
      bot.id,
      {
        workspaceRoot: path.join(dir, 'workspace'),
        sharedRoot: path.join(dir, 'shared'),
        attachmentsRoot: path.join(dir, 'attachments'),
      },
    );
    expect(events.map((event) => event.type)).toEqual(['chat.ack', 'chat.delta', 'chat.done']);
    const done = events.at(-1);
    expect(done?.type === 'chat.done' ? done.assistantMessage.content : '').toContain(
      '"nope.png" is missing or over 50 MB; it was not attached.',
    );
    expect(store.listMessages(bot.id)?.map((message) => message.content)).toEqual([
      'Montre',
      'Voici.\n\n"nope.png" is missing or over 50 MB; it was not attached.',
    ]);
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('recovers a unique shared audio filename without a learned skill, keeping its bytes and type', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-briefing-'));
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    try {
      store.createBot(bot);
      const sharedRoot = path.join(dir, 'shared');
      const attachmentsRoot = path.join(dir, 'attachments');
      const folder = path.join(sharedRoot, 'briefing-audio', 'archive');
      const audio = Buffer.from('ID3-briefing');
      const file = 'briefing-2026-12-16.mp3';
      await mkdir(folder, { recursive: true });
      await writeFile(path.join(folder, file), audio);
      const events = await collect(
        store,
        new AttachProvider(
          `ATTACH: ${JSON.stringify({ path: file, shared: true, name: 'Briefing' })}`,
        ),
        'Envoie le briefing',
        bot.id,
        { sharedRoot, attachmentsRoot },
      );
      const done = events.at(-1);
      expect(done).toMatchObject({
        type: 'chat.done',
        assistantMessage: {
          content: 'Voici le rapport.',
          attachments: [{ name: 'Briefing', kind: 'file', size: audio.length }],
        },
      });
      const saved = store.listMessages(bot.id)?.at(-1)?.attachments?.[0];
      if (!saved) throw Error('Missing audio attachment');
      expect(readAttachmentBytes(attachmentsRoot, saved.id, saved.token)).toEqual(audio);
      expect(readAttachmentMeta(attachmentsRoot, saved.id, saved.token)?.mime).toBe('audio/mpeg');
      expect(store.listLearnedSkills(bot.id)).toEqual([]);
    } finally {
      store.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('rejects ambiguous shared names while keeping an explicit attachment in the same reply', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-shared-'));
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    try {
      store.createBot(bot);
      const sharedRoot = path.join(dir, 'shared');
      for (const folder of ['today', 'archive']) {
        await mkdir(path.join(sharedRoot, folder), { recursive: true });
        await writeFile(path.join(sharedRoot, folder, 'notes.txt'), folder);
      }
      const events = await collect(
        store,
        new AttachProvider(
          [
            'ATTACH: {"path":"notes.txt","shared":true}',
            'ATTACH: {"path":"today/notes.txt","shared":true}',
          ].join('\n'),
        ),
        'Montre',
        bot.id,
        { sharedRoot, attachmentsRoot: path.join(dir, 'attachments') },
      );
      expect(events.at(-1)).toMatchObject({
        type: 'chat.done',
        assistantMessage: {
          content: expect.stringContaining('Several shared files are named "notes.txt"'),
          attachments: [{ name: 'notes.txt', size: 5 }],
        },
      });
    } finally {
      store.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('never redirects a private request, a wrong subfolder or an absolute path to a shared namesake', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-shared-'));
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    try {
      store.createBot(bot);
      const sharedRoot = path.join(dir, 'shared');
      await mkdir(path.join(sharedRoot, 'private'), { recursive: true });
      await writeFile(path.join(sharedRoot, 'private', 'notes.txt'), 'hidden');
      await collect(
        store,
        new AttachProvider(
          [
            'ATTACH: {"path":"notes.txt"}',
            'ATTACH: {"path":"wrong/notes.txt","shared":true}',
            `ATTACH: ${JSON.stringify({ path: path.join(sharedRoot, 'notes.txt'), shared: true })}`,
          ].join('\n'),
        ),
        'Montre',
        bot.id,
        {
          sharedRoot,
          workspaceRoot: path.join(dir, 'workspace'),
          attachmentsRoot: path.join(dir, 'attachments'),
        },
      );
      const message = store.listMessages(bot.id)?.at(-1);
      expect(message?.attachments ?? []).toEqual([]);
      expect(message?.content.match(/was not attached/g)).toHaveLength(3);
    } finally {
      store.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('reads an attachment from shared files', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-chat-'));
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    store.createBot(bot);
    const shared = path.join(dir, 'shared');
    await mkdir(shared, { recursive: true });
    await writeFile(path.join(shared, 'notes.html'), '<p>shared</p>');
    const events = await collect(
      store,
      new AttachProvider('ATTACH: {"path":"notes.html","shared":true}'),
      'Montre',
      bot.id,
      {
        workspaceRoot: path.join(dir, 'workspace'),
        sharedRoot: shared,
        attachmentsRoot: path.join(dir, 'attachments'),
      },
    );
    expect(events.at(-1)).toMatchObject({
      type: 'chat.done',
      assistantMessage: { attachments: [{ name: 'notes.html', kind: 'html' }] },
    });
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('reads an attachment from a full path in shared files', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-chat-'));
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    store.createBot(bot);
    const shared = path.join(dir, 'shared');
    await mkdir(shared, { recursive: true });
    const notes = path.join(shared, 'notes.html');
    await writeFile(notes, '<p>shared</p>');
    const events = await collect(
      store,
      new AttachProvider(`ATTACH: ${JSON.stringify({ path: notes, shared: true })}`),
      'Montre',
      bot.id,
      {
        workspaceRoot: path.join(dir, 'workspace'),
        sharedRoot: shared,
        attachmentsRoot: path.join(dir, 'attachments'),
      },
    );
    expect(events.at(-1)).toMatchObject({
      type: 'chat.done',
      assistantMessage: { attachments: [{ name: 'notes.html', kind: 'html' }] },
    });
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('refuses more than three files in one reply, and says so', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-chat-'));
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    store.createBot(bot);
    const events = await collect(
      store,
      new AttachProvider(
        'ATTACH: {"path":"a.png"}\nATTACH: {"path":"b.png"}\nATTACH: {"path":"c.png"}\nATTACH: {"path":"d.png"}',
        'Voici.',
      ),
      'Montre',
      bot.id,
      {
        workspaceRoot: path.join(dir, 'workspace'),
        sharedRoot: path.join(dir, 'shared'),
        attachmentsRoot: path.join(dir, 'attachments'),
      },
    );
    const done = events.at(-1);
    expect(
      done?.type === 'chat.done' ? done.assistantMessage.attachments : ['sent'],
    ).toBeUndefined();
    expect(done?.type === 'chat.done' ? done.assistantMessage.content : '').toContain(
      'At most 3 files per reply; none were attached.',
    );
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('carries attachments across tools and enforces the final reply file limit', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-chat-'));
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    store.createBot(bot);
    const workspace = path.join(dir, 'workspace', bot.id);
    await mkdir(workspace, { recursive: true });
    for (const name of ['a.png', 'b.png', 'c.png', 'd.png']) {
      await writeFile(path.join(workspace, name), pngBytes);
    }
    class ManyMessagesProvider implements ModelProvider {
      readonly id = 'claude-code' as const;
      async *complete(_turn: ModelTurn): AsyncIterable<ModelChunk> {
        for (let index = 1; index <= 14; index += 1) {
          const late =
            index === 13
              ? '\nATTACH: {"path":"a.png"}\nATTACH: {"path":"b.png"}\nATTACH: {"path":"c.png"}'
              : index === 14
                ? '\nATTACH: {"path":"d.png"}'
                : '';
          yield `Message ${index}${late}`;
          if (index < 14) {
            yield { kind: 'status', text: `tool-${index}` };
          }
        }
      }
    }
    const events = await collect(store, new ManyMessagesProvider(), 'Long one', bot.id, {
      workspaceRoot: path.join(dir, 'workspace'),
      sharedRoot: path.join(dir, 'shared'),
      attachmentsRoot: path.join(dir, 'attachments'),
    });
    const done = events.at(-1);
    const files = done?.type === 'chat.done' ? done.assistantMessage.attachments : undefined;
    expect(files).toHaveLength(3);
    expect(done === undefined ? false : parseServerEvent(done).success).toBe(true);
    expect(done?.type === 'chat.done' ? done.assistantMessage.content : '').toContain(
      'At most 3 files fit in one reply; 1 was not attached.',
    );
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('drops a quiet run attachments, which no one could see', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-chat-'));
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    store.createBot(bot);
    const workspace = path.join(dir, 'workspace');
    await mkdir(path.join(workspace, bot.id), { recursive: true });
    await writeFile(path.join(workspace, bot.id, 'shot.png'), Buffer.from([0x89, 0x50]));
    const events: unknown[] = [];
    for await (const event of runChatTurn(
      {
        store,
        provider: new AttachProvider('ATTACH: {"path":"shot.png"}', 'NO_REPLY'),
        ids: ids(),
        clock: clock(),
        workspaceRoot: workspace,
        sharedRoot: path.join(dir, 'shared'),
        attachmentsRoot: path.join(dir, 'attachments'),
      },
      { botId: bot.id, content: 'routine', requestId: 'req-1', quiet: true },
    )) {
      events.push(event);
    }
    expect(existsSync(path.join(dir, 'attachments'))).toBe(false);
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('rotates an oversized session before the next turn and keeps the chat', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-chat-'));
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    store.createBot(bot);
    const seen: ModelTurn[] = [];
    const provider: ModelProvider = {
      id: 'acp',
      async *complete(turn: ModelTurn): AsyncIterable<ModelChunk> {
        seen.push(turn);
        turn.agentSession?.save(`session-${seen.length}`, {
          inputTokens: seen.length === 1 ? 200_000 : 1_000,
        });
        yield `STATUS: Turn\nAnswer ${seen.length}.`;
      },
    };
    const nextId = ids();
    const now = new Date('2026-11-03T21:06:00.000Z');
    const deps = { store, provider, ids: nextId, clock: () => now };
    for (const turn of [1, 2]) {
      for await (const _event of runChatTurn(deps, {
        botId: bot.id,
        content: `message ${turn}`,
        requestId: `req-${turn}`,
      })) {
        // Drain the stream.
      }
    }
    expect(seen[0]?.agentSession?.id).toBeNull();
    expect(seen[1]?.agentSession?.id).toBeNull();
    expect(store.getAgentSession(bot.id, null)?.id).toBe('session-2');
    expect(store.listMessages(bot.id)?.map((message) => message.content)).toEqual([
      'message 1',
      'Answer 1.',
      'message 2',
      'Answer 2.',
    ]);
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('keeps the hash of the instructions a session was sent and hands it to the next turn', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-chat-'));
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    store.createBot(bot);
    const seen: ModelTurn[] = [];
    const provider: ModelProvider = {
      id: 'acp',
      async *complete(turn: ModelTurn): AsyncIterable<ModelChunk> {
        seen.push(turn);
        turn.agentSession?.save('session-1', {
          inputTokens: 1_000,
          instructionsHash: `hash-${seen.length}`,
        });
        yield `STATUS: Turn\nAnswer ${seen.length}.`;
      },
    };
    const now = new Date('2026-11-03T21:06:00.000Z');
    const deps = { store, provider, ids: ids(), clock: () => now };
    for (const turn of [1, 2]) {
      for await (const _event of runChatTurn(deps, {
        botId: bot.id,
        content: `message ${turn}`,
        requestId: `req-${turn}`,
      })) {
        // Drain the stream.
      }
    }
    expect(seen[0]?.agentSession?.instructionsHash).toBeNull();
    expect(seen[1]?.agentSession?.instructionsHash).toBe('hash-1');
    expect(store.getAgentSession(bot.id, null)?.instructionsHash).toBe('hash-2');
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('starts a new session after six idle hours without touching the chat', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-chat-'));
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    store.createBot(bot);
    const seen: ModelTurn[] = [];
    const provider: ModelProvider = {
      id: 'acp',
      async *complete(turn: ModelTurn): AsyncIterable<ModelChunk> {
        seen.push(turn);
        turn.agentSession?.save(`session-${seen.length}`, { inputTokens: 1_000 });
        yield `STATUS: Turn\nAnswer ${seen.length}.`;
      },
    };
    const nextId = ids();
    let now = new Date('2026-11-03T21:06:00.000Z');
    const deps = { store, provider, ids: nextId, clock: () => now };
    for (const turn of [1, 2]) {
      if (turn === 2) {
        now = new Date(now.getTime() + 7 * 60 * 60 * 1000);
      }
      for await (const _event of runChatTurn(deps, {
        botId: bot.id,
        content: `message ${turn}`,
        requestId: `req-${turn}`,
      })) {
        // Drain the stream.
      }
    }
    expect(seen[0]?.agentSession?.id).toBeNull();
    expect(seen[1]?.agentSession?.id).toBeNull();
    expect(store.listMessages(bot.id)).toHaveLength(4);
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('picks the reason a session should rotate', () => {
    const now = new Date('2026-11-16T12:00:00.000Z');
    const fresh = {
      id: 's',
      seenSeq: 10,
      replySeq: 11,
      startedSeq: 1,
      usedTokens: 1_000,
      lastTurnAt: '2026-11-16T11:00:00.000Z',
    };
    expect(agentSessionRotation(null, now)).toBeNull();
    expect(agentSessionRotation(fresh, now)).toBeNull();
    expect(agentSessionRotation({ ...fresh, usedTokens: 49_999 }, now)).toBeNull();
    expect(agentSessionRotation({ ...fresh, usedTokens: 50_000 }, now)).toEqual({
      reason: 'tokens',
      usedTokens: 50_000,
    });
    expect(agentSessionRotation({ ...fresh, lastTurnAt: '2026-11-16T05:59:59.000Z' }, now)).toEqual(
      { reason: 'idle', usedTokens: 1_000 },
    );
    expect(agentSessionRotation({ ...fresh, seenSeq: 161 }, now)).toEqual({
      reason: 'messages',
      usedTokens: 1_000,
    });
    expect(agentSessionRotation({ id: 'old', seenSeq: 249, replySeq: 249 }, now)).toEqual({
      reason: 'legacy',
      usedTokens: null,
    });
  });
});
