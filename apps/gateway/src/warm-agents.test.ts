import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ServerEvent } from '@fauve/shared';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { AcpConnection } from './acp-connection.js';
import { AcpModelProvider, conversationModel } from './acp-provider.js';
import type { ModelChunk, ModelPermission, ModelTurn } from './echo-provider.js';
import { createBotsMcp } from './bots-mcp.js';
import { turnRoutes } from './browser-mcp.js';
import { runChatTurn, type ChatTurnDeps, type ChatTurnInput } from './chat-turn.js';
import { openBotStore, type BotStore } from './store.js';
import {
  WarmAgents,
  questionWarmKey,
  routerWarmKey,
  sessionWarmKey,
  warmAgentsOptions,
  type WarmAgent,
} from './warm-agents.js';
import { spawn } from 'node:child_process';

const fixture = fileURLToPath(new URL('../fixtures/fake-acp-agent.mjs', import.meta.url));
const scratch = mkdtempSync(path.join(tmpdir(), 'fauve-warm-'));
const root = path.join(scratch, 'acp');
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const bot = {
  id: '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6',
  name: 'Nimbus',
  createdAt: '2026-11-03T21:00:00.000Z',
};

type Shown = {
  prompt: string;
  loaded: string | null;
  sessionId: string;
  pid: number;
  mode: string | null;
  model: string;
};

it('uses a prepared worker once without transferring a session or crossing golems', async () => {
  const warm = pool();
  const options = { command: process.execPath, args: [fixture], root, warm, prewarm: true };
  const provider = new AcpModelProvider(options);
  await Promise.all([provider.prepareWorker(bot.id), provider.prepareWorker(bot.id)]);
  const pid = warm.workerPid;
  expect(pid).toBeTruthy();
  expect(warm.size).toBe(0);
  const store = freshStore();
  try {
    const first = shownOf(await say(store, warm, 'SHOW first', options));
    expect(first.pid).toBe(pid);
    expect(first.loaded).toBeNull();
    expect(warm.workerPid).toBeUndefined();
    await provider.prepareWorker('another');
    const other = warm.workerPid;
    expect(other).toBeTruthy();
    expect(shownOf(await say(store, warm, 'SHOW second', options)).pid).toBe(pid);
    warm.clear('another');
    expect(warm.workerPid).toBeUndefined();
  } finally {
    store.close();
  }
});

it('uses a blank session once for a definition without replacing the task or sharing tools', async () => {
  const warm = pool();
  const options = {
    command: process.execPath,
    args: [fixture],
    root,
    warm,
    definitionMeta: { disableBuiltInTools: true },
    env: { FAKE_ACP_HTTP_MCP: '1' },
  };
  const provider = new AcpModelProvider(options);
  const store = freshStore();
  try {
    const original = shownOf(await say(store, warm, 'SHOW the task', options));
    await provider.prepareWorker(bot.id);
    const pid = warm.workerPid;
    expect(pid).toBeTruthy();
    const answer = shownOf(await say(store, warm, 'What is a SHOWCASE?', options)) as Shown & {
      mcpServers: unknown[];
      sessionMeta: unknown;
    };
    expect(answer.pid).toBe(pid);
    expect(answer.loaded).toBeNull();
    expect(answer.mcpServers).toEqual([]);
    expect(answer.sessionMeta).toEqual(options.definitionMeta);
    expect(answer.prompt).not.toContain('SHOW the task');
    expect(warm.workerPid).toBeUndefined();
    expect(store.getAgentSession(bot.id, null)?.id).toBe(original.sessionId);
    const next = shownOf(await say(store, warm, 'SHOW the next task', options));
    expect(next.pid).toBe(original.pid);
    expect(next.prompt).toContain('What is a SHOWCASE?');
  } finally {
    store.close();
  }
});

it('can take a starting worker, but drops a spare with a stale environment', async () => {
  const warm = pool();
  const options = { command: process.execPath, args: [fixture], root, warm, prewarm: true };
  const provider = new AcpModelProvider(options);
  const store = freshStore();
  try {
    const ready = provider.prepareWorker(bot.id);
    const pid = warm.workerPid;
    expect(pid).toBeTruthy();
    const [first] = await Promise.all([say(store, warm, 'SHOW first', options), ready]);
    expect(shownOf(first).pid).toBe(pid);
    warm.clear();
    await provider.prepareWorker(bot.id);
    const stale = warm.workerPid;
    const second = shownOf(
      await say(store, warm, 'SHOW next', { ...options, env: { FAKE_ACP_HTTP_MCP: '1' } }),
    );
    expect(second.pid).not.toBe(stale);
    expect(warm.workerPid).toBeUndefined();
  } finally {
    store.close();
  }
});

function running(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

const pools: WarmAgents[] = [];
afterEach(() => {
  for (const pool of pools.splice(0)) {
    pool.clear();
  }
});

function pool(max = 3, idleMs = 60_000): WarmAgents {
  const made = new WarmAgents({ max, idleMs });
  pools.push(made);
  return made;
}

function freshStore(): BotStore {
  const store = openBotStore(path.join(scratch, `fauve-${crypto.randomUUID()}.sqlite`));
  store.createBot(bot);
  return store;
}

function shownOf(events: ServerEvent[]): Shown {
  const last = events.at(-1);
  if (last?.type !== 'chat.done') {
    throw new Error(`not done: ${last?.type}`);
  }
  return JSON.parse(last.assistantMessage.content) as Shown;
}

let tick = 0;
async function say(
  store: BotStore,
  warm: WarmAgents | undefined,
  content: string,
  extra: Partial<ConstructorParameters<typeof AcpModelProvider>[0]> = {},
  input: Partial<ChatTurnInput> = {},
  deps: Partial<ChatTurnDeps> = {},
): Promise<ServerEvent[]> {
  const events: ServerEvent[] = [];
  const provider = new AcpModelProvider({
    command: process.execPath,
    args: [fixture],
    root,
    log: () => undefined,
    ...(warm === undefined ? {} : { warm }),
    ...extra,
  });
  for await (const event of runChatTurn(
    {
      store,
      provider,
      ids: () => crypto.randomUUID(),
      clock: () => new Date(Date.UTC(2026, 10, 19) + tick++),
      sandboxRoot: path.join(scratch, 'sandbox'),
      ...deps,
    },
    { botId: bot.id, content, requestId: crypto.randomUUID(), ...input },
  )) {
    events.push(event);
  }
  return events;
}

describe('warm agent between turns', () => {
  it("answers the golem's next turn from the same process, with no start and no session load", async () => {
    const store = freshStore();
    const warm = pool();
    const logs: string[] = [];
    const first = shownOf(await say(store, warm, 'SHOW one', { log: (line) => logs.push(line) }));
    expect(warm.size).toBe(1);

    const second = shownOf(await say(store, warm, 'SHOW two', { log: (line) => logs.push(line) }));
    expect(second.pid).toBe(first.pid);
    expect(second.sessionId).toBe(first.sessionId);
    expect(second.loaded).toBeNull();
    expect(second.prompt).toBe('Message sent from: unknown origin\n\nSHOW two');
    expect(store.getAgentSession(bot.id, null)?.id).toBe(first.sessionId);
    const timing = logs.filter((line) => line.startsWith('agent turn:'));
    expect(timing[0]).toContain('session=new');
    expect(timing[1]).toContain('session=warm');
    expect(warm.size).toBe(1);
  });

  it('starts anew when the golem may look back since, because an agent lists its tools once', async () => {
    const store = freshStore();
    const warm = pool();
    const extra = { env: { FAKE_ACP_HTTP_MCP: '1' } };
    const looking = { botsMcp: createBotsMcp('http://127.0.0.1:1') };
    const pid = async (input: Partial<ChatTurnInput>) =>
      shownOf(await say(store, warm, 'SHOW', extra, { grant: ['bots'], ...input }, looking)).pid;
    const woken = await pid({ wake: true });
    expect(await pid({ wake: true })).toBe(woken);
    const asked = await pid({});
    expect(asked).not.toBe(woken);
    expect(await pid({})).toBe(asked);
  });

  it('sets the model again on a warm session, so a model picked since still counts', async () => {
    const warm = pool();
    const route = crypto.randomUUID();
    let saved: string | null = null;
    const session = (id: string | null) => ({
      id,
      save: (next: string) => {
        saved = next;
      },
      clear: () => undefined,
    });
    const provider = new AcpModelProvider({
      command: process.execPath,
      args: [fixture],
      root,
      log: () => undefined,
      sessionMode: 'default',
      warm,
    });
    const text = async (stream: AsyncIterable<unknown>): Promise<Shown> => {
      let out = '';
      for await (const chunk of stream) {
        out += typeof chunk === 'string' ? chunk : '';
      }
      return JSON.parse(out) as Shown;
    };
    const first = await text(
      provider.complete({
        botName: 'Nimbus',
        botId: 'warm-model',
        route,
        messages: [{ role: 'user', content: 'SHOW one' }],
        agentSession: session(null),
      }),
    );
    expect(provider.warmRoute('warm-model')).toBe(route);
    const second = await text(
      provider.complete({
        botName: 'Nimbus',
        botId: 'warm-model',
        route,
        model: 'opus',
        messages: [{ role: 'user', content: 'SHOW two' }],
        agentSession: session(saved),
      }),
    );
    expect(second.pid).toBe(first.pid);
    expect(first.model).toBe('default');
    expect(second.model).toBe('opus');
    expect(second.mode).toBe('default');
  });

  it('starts a fresh process and loads the session when the MCP servers changed', async () => {
    const store = freshStore();
    const warm = pool();
    const first = shownOf(await say(store, warm, 'SHOW one'));
    const fetch = { name: 'fetch', command: 'uvx', args: ['mcp-server-fetch'] };
    expect(store.saveMcpServer(bot.id, fetch)).toBe(true);
    const second = shownOf(await say(store, warm, 'SHOW two'));
    expect(second.pid).not.toBe(first.pid);
    expect(second.loaded).toBe(first.sessionId);
    expect(warm.size).toBe(1);
    await expect.poll(() => running(first.pid), { timeout: 2_000 }).toBe(false);
  });

  it('opens a new session in a fresh process once the stored session rotated', async () => {
    const store = freshStore();
    const warm = pool();
    const first = shownOf(await say(store, warm, 'SHOW one'));
    store.clearAgentSession(bot.id, store.agentGeneration(bot.id) ?? 0);
    const second = shownOf(await say(store, warm, 'SHOW two'));
    expect(second.pid).not.toBe(first.pid);
    expect(second.sessionId).not.toBe(first.sessionId);
    expect(second.loaded).toBeNull();
    expect(second.prompt).toContain('You are Nimbus');
    await expect.poll(() => running(first.pid), { timeout: 2_000 }).toBe(false);
  });

  it('keeps no process for a routine run, which has a session of its own', async () => {
    const store = freshStore();
    const warm = pool();
    const chat = shownOf(await say(store, warm, 'SHOW one'));
    const routine = shownOf(await say(store, warm, 'SHOW inbox', {}, { routine: true }));
    expect(routine.pid).not.toBe(chat.pid);
    const next = shownOf(await say(store, warm, 'SHOW two'));
    expect(next.pid).toBe(chat.pid);
    expect(next.prompt).toContain('SHOW inbox');
  });

  it('keeps no process for a turn that failed, and the next one starts fresh', async () => {
    const store = freshStore();
    const warm = pool();
    shownOf(await say(store, warm, 'SHOW one'));
    const failed = await say(store, warm, 'SHOW two', { sessionMode: 'refused' });
    expect(failed.at(-1)?.type).toBe('chat.error');
    expect(warm.size).toBe(0);
  });

  it('stops the process of an aborted turn instead of keeping it', async () => {
    const warm = pool();
    const stop = new AbortController();
    const provider = direct(warm);
    const turn = provider.complete({
      ...chatTurn('HANG', null),
      signal: stop.signal,
    });
    const iterator = turn[Symbol.asyncIterator]();
    const next = iterator.next();
    setTimeout(() => stop.abort(), 100);
    await expect(next).rejects.toThrow();
    expect(warm.size).toBe(0);
  });

  it('stops every process when the pool is off', async () => {
    const store = freshStore();
    const warm = pool(0);
    const first = shownOf(await say(store, warm, 'SHOW one'));
    const second = shownOf(await say(store, warm, 'SHOW two'));
    expect(warm.size).toBe(0);
    expect(second.pid).not.toBe(first.pid);
    expect(second.loaded).toBe(first.sessionId);
  });
});

function direct(
  warm: WarmAgents,
  extra: Partial<ConstructorParameters<typeof AcpModelProvider>[0]> = {},
): AcpModelProvider {
  return new AcpModelProvider({
    command: process.execPath,
    args: [fixture],
    root,
    log: () => undefined,
    warm,
    ...extra,
  });
}

const directRoute = crypto.randomUUID();
let directSaved: string | null = null;
function chatTurn(content: string, id: string | null, extra: Partial<ModelTurn> = {}): ModelTurn {
  return {
    botName: 'Nimbus',
    botId: 'warm-direct',
    route: directRoute,
    messages: [{ role: 'user', content }],
    agentSession: {
      id,
      save: (next: string) => {
        directSaved = next;
      },
      clear: () => undefined,
    },
    ...extra,
  };
}

async function shownBy(stream: AsyncIterable<ModelChunk>): Promise<Shown> {
  let out = '';
  for await (const chunk of stream) {
    out += typeof chunk === 'string' ? chunk : '';
  }
  return JSON.parse(out) as Shown;
}

describe('warm agent settings', () => {
  it('starts the classifier and a separate unused answer session together', async () => {
    const warm = new WarmAgents({ max: 3, routerMax: 2, idleMs: 30000 });
    const provider = direct(warm, { briefQuestions: true, prewarm: true });
    const id = 'warm-direct';
    try {
      await Promise.all([provider.prepareRouter(id, null), provider.prepareWorker(id, true)]);
      const router = warm.peek(routerWarmKey(id));
      const answer = warm.peek(questionWarmKey(id));
      expect(router?.preparedFor).toBeNull();
      expect(answer?.preparedFor).toBeNull();
      expect(answer?.connection).not.toBe(router?.connection);
      expect(warm.blankKey(id)).toBe(questionWarmKey(id));
    } finally {
      warm.clear();
    }
  });

  it.each([1, 2])(
    'never repurposes a used router for a fresh question (limit %i)',
    async (routerMax) => {
      const warm = new WarmAgents({ max: 3, routerMax, idleMs: 30000 });
      const logs: string[] = [];
      const provider = direct(warm, {
        briefQuestions: true,
        prewarm: true,
        log: (line) => logs.push(line),
        routerEnv: { FAKE_ACP_REPLIES: JSON.stringify([{ reply: 'A short answer.' }]) },
      });
      const id = 'warm-direct';
      const key = routerWarmKey(id);
      try {
        await provider.prepareRouter(id, null);
        await Array.fromAsync(
          provider.complete(
            chatTurn('Route a task', null, {
              trigger: 'router',
              warmKey: key,
              route: provider.warmRoute(key),
            }),
          ),
        );
        const used = warm.peek(key);
        expect(used?.sessionId).toBeTruthy();
        expect(used?.preparedFor).toBeUndefined();
        await provider.prepareWorker(id);
        expect(warm.size).toBe(1);
        await Promise.all([provider.prepareWorker(id, true), provider.prepareWorker(id, true)]);
        expect(warm.size).toBe(routerMax);
        expect(warm.peek(key)).toBe(used);
        const reply = await Array.fromAsync(
          provider.complete(
            chatTurn('Who wrote Hamlet?', null, {
              trigger: 'owner',
              effort: 'low',
              question: { query: 'Who wrote Hamlet?', context: '', live: false },
            }),
          ),
        );
        expect(reply).toContain('A short answer.');
        expect(logs.at(-1)).toContain(routerMax === 2 ? 'session=warm' : 'session=new');
        expect(warm.peek(key)).toBe(used);
        expect(warm.size).toBe(1);
        await provider.prepareWorker(id, true);
        warm.clear(id);
        expect(warm.size).toBe(0);
      } finally {
        warm.clear();
      }
    },
  );

  it.each([
    ['FAKE_ACP_IGNORE_EFFORT', 'low effort'],
    ['FAKE_ACP_RESET_MODEL', 'model'],
    ['FAKE_ACP_IGNORE_MODEL', 'model'],
  ] as const)('discards an unconfirmed brief session (%s)', async (flag, setting) => {
    const logs: string[] = [];
    const provider = direct(pool(), {
      briefQuestions: true,
      env: { FAKE_ACP_MODE: 'default', FAKE_ACP_EFFORT_ID: 'thinking' },
      routerEnv: {
        [flag]: '1',
        FAKE_ACP_REPLIES: JSON.stringify([{ reply: 'This answer used the wrong effort.' }]),
      },
      log: (line) => logs.push(line),
    });
    const turn = chatTurn('SHOW', null, {
      trigger: 'owner',
      effort: 'low',
      model: 'opus',
      question: { query: 'Tell me about Mars', context: '', live: false },
    });
    const chunks = await Array.fromAsync(provider.complete(turn));
    expect(chunks).not.toContain('This answer used the wrong effort.');
    expect(JSON.parse(chunks.filter((part) => typeof part === 'string').join(''))).toMatchObject({
      effort: 'low',
      model: 'opus',
    });
    expect(logs).toContain(`question: ${setting} unconfirmed, using the full session`);
  });

  it('uses a blank session once, hides intermediate URLs and leaves the worker available', async () => {
    const warm = pool();
    const provider = direct(warm, {
      briefQuestions: true,
      prewarm: true,
      routerEnv: {
        FAKE_ACP_REPLIES: JSON.stringify([
          { reply: 'READ https://roster.example.org/' },
          { reply: 'Le capitaine est Alex [1].' },
        ]),
      },
    });
    const key = routerWarmKey('warm-direct');
    await Promise.all([
      provider.prepareRouter('warm-direct', null),
      provider.prepareWorker('warm-direct'),
    ]);
    const pid = warm.workerPid;
    expect(warm.peek(key)?.preparedFor).toBeNull();
    const seen: string[] = [];
    const turn = chatTurn('Qui est le capitaine ?', null, {
      warmKey: sessionWarmKey('warm-direct', 'chat'),
      trigger: 'owner',
      autoEffort: 'low',
      question: {
        query: 'Qui est le capitaine ?',
        context: 'Reply in French',
        live: true,
        read: async (url) => {
          seen.push(url.href);
          return 'Captain Alex';
        },
      },
    });
    let text = '';
    for await (const part of provider.complete(turn)) if (typeof part === 'string') text += part;
    expect(seen).toEqual(['https://roster.example.org/']);
    expect(text).toBe(
      'Le capitaine est Alex. [roster.example.org](https://roster.example.org/)\nSESSION: {"done":true}',
    );
    expect(warm.peek(key)).toBeNull();
    expect(
      (await shownBy(provider.complete(chatTurn('SHOW', null, { trigger: 'owner' })))).pid,
    ).toBe(pid);
  });
  it('limits low effort to the brief attempt and restores the normal estimate on DEFER', async () => {
    const store = freshStore();
    const logs: string[] = [];
    const provider = direct(pool(), {
      briefQuestions: true,
      env: { FAKE_ACP_MODE: 'default' },
      routerEnv: { FAKE_ACP_REPLIES: JSON.stringify([{ reply: 'DEFER' }]) },
      log: (line) => logs.push(line),
    });
    try {
      store.updateBot(bot.id, { agent: 'vibe', effort: 'fauve-auto', model: 'opus' });
      const result = await say(
        store,
        undefined,
        'Quelle est la capitale du SHOW ?',
        {},
        {},
        {
          classifyQuestion: async () => 'fact',
          provider,
          agents: {
            has: () => true,
            list: () => [],
            resolve: () => ({ kind: 'ready', provider }),
          },
        },
      );
      expect(logs.filter((line) => line.startsWith('auto effort:'))).toEqual([
        'auto effort: goal=low selected=low',
        'auto effort: goal=high selected=high',
      ]);
      expect(shownOf(result)).toMatchObject({ effort: 'high' });
    } finally {
      store.close();
    }
  });

  it('keeps provider fallback possible when a request for sources has no usable URL', async () => {
    const provider = direct(pool(), {
      briefQuestions: true,
      routerEnv: { FAKE_ACP_REPLIES: JSON.stringify([{ reply: 'READ invalid' }]) },
    });
    const chunks = await Array.fromAsync(
      provider.complete(
        chatTurn('SHOW', null, {
          trigger: 'owner',
          question: {
            query: 'Who is the current mayor?',
            live: true,
            context: '',
            read: async () => null,
          },
        }),
      ),
    );
    expect(chunks).not.toContainEqual({ kind: 'status', text: 'Reading sources' });
    expect(chunks.some((chunk) => typeof chunk === 'string' && chunk.includes('SHOW'))).toBe(true);
  });

  it('falls back to the full provider once if a current answer lacks evidence', async () => {
    const warm = pool();
    const provider = direct(warm, {
      briefQuestions: true,
      routerEnv: { FAKE_ACP_REPLIES: JSON.stringify([{ reply: 'A guess.' }]) },
    });
    const shown = await shownBy(
      provider.complete(
        chatTurn('SHOW', null, {
          trigger: 'owner',
          autoEffort: 'low',
          question: {
            query: 'Who is the current mayor?',
            live: true,
            context: '',
            read: async () => null,
          },
        }),
      ),
    );
    expect(shown.prompt).toContain('SHOW');
    expect(shown.prompt).not.toContain('A guess.');
  });
  it('opens a cold router without loading the old ACP transcript and reuses the live router', async () => {
    const warm = pool();
    const provider = direct(warm);
    const id = 'warm-direct';
    const warmKey = routerWarmKey(id);
    const route = (stored: string) =>
      shownBy(
        provider.complete(
          chatTurn('SHOW', stored, {
            trigger: 'router',
            warmKey,
            route: provider.warmRoute(warmKey),
            instructions: 'Route with current history',
          }),
        ),
      );
    await provider.prepareRouter(id, 'previous-router');
    const first = await route('previous-router');
    expect(first.loaded).toBeNull();
    expect(first.prompt).toContain('Route with current history');
    expect((await route(first.sessionId)).pid).toBe(first.pid);
  });

  it('uses an initialized Claude process for regular work without inheriting the definition session', async () => {
    const warm = pool();
    const provider = direct(warm, {
      prewarm: true,
      definitionMeta: { disableBuiltInTools: true },
      sessionMeta: { regular: true },
    });
    await provider.prepareWorker('warm-direct');
    const pid = warm.workerPid;
    const shown = await shownBy(provider.complete(chatTurn('SHOW', null, { trigger: 'owner' })));
    expect(shown).toMatchObject({ pid, sessionMeta: { regular: true }, loaded: null });
  });

  it('prepares one empty router, keeps it after identical settings, and isolates the next worker', async () => {
    const warm = pool();
    const provider = direct(warm, {
      reuseConfig: true,
      sessionMode: 'ask',
      env: { FAKE_ACP_MODE: 'ask', FAKE_ACP_EFFORT_ID: 'thinking' },
    });
    const id = 'warm-direct';
    const warmKey = routerWarmKey(id);
    await Promise.all([provider.prepareRouter(id, null), provider.prepareRouter(id, null)]);
    const prepared = warm.peek(warmKey);
    expect(prepared?.preparedFor).toBeNull();
    const route = (sessionId: string | null, content: string) =>
      shownBy(
        provider.complete(
          chatTurn(content, sessionId, {
            trigger: 'router',
            warmKey,
            route: provider.warmRoute(warmKey),
            instructions: 'Route only',
            model: 'opus',
          }),
        ),
      );
    const first = await route(null, 'SHOW REPEAT_CONFIG');
    expect(first).toMatchObject({
      pid: prepared?.connection.child.pid,
      effort: 'low',
      prompt: 'Route only\n\nSHOW REPEAT_CONFIG',
    });
    expect(warm.peek(warmKey)?.sessionId).toBe(first.sessionId);
    expect(await route(first.sessionId, 'SHOW RESET_CONFIG')).toMatchObject({
      pid: first.pid,
      changes: ['mode'],
    });
    expect(warm.peek(warmKey)).toBeNull();
    const worker = await shownBy(
      provider.complete(chatTurn('SHOW', null, { model: 'opus', effort: 'high' })),
    );
    expect(worker.pid).not.toBe(first.pid);
    expect(worker).toMatchObject({ effort: 'high' });
  });

  it('bounds, shares and cancels in-flight router starts on invalidation', async () => {
    const warm = new WarmAgents({ max: 1, routerMax: 1, idleMs: 5000 });
    const open = vi.fn(
      (signal: AbortSignal) =>
        new Promise<void>((resolve) =>
          signal.addEventListener('abort', () => resolve(), { once: true }),
        ),
    );
    const a = warm.prepareRouter('a:router', open);
    const b = warm.prepareRouter('a:router', open);
    await warm.prepareRouter('b:router', open);
    expect(open).toHaveBeenCalledTimes(1);
    warm.clear('a');
    await Promise.all([a, b]);
    expect(open.mock.calls[0]?.[0].aborted).toBe(true);
  });

  it('joins a slow preparation without launching another process and lets the owner cancel', async () => {
    vi.useFakeTimers();
    try {
      const warm = pool();
      let finish!: () => void;
      const ready = warm.prepareRouter(
        'a:router',
        () =>
          new Promise<void>((resolve) => {
            finish = resolve;
          }),
      );
      const done = vi.fn();
      const join = warm.waitForRouter('a:router').then(done);
      await vi.advanceTimersByTimeAsync(3000);
      expect(done).not.toHaveBeenCalled();
      const abort = new AbortController();
      const cancelled = warm.waitForRouter('a:router', abort.signal);
      abort.abort();
      await cancelled;
      expect(done).not.toHaveBeenCalled();
      finish();
      await Promise.all([ready, join]);
      expect(done).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('adapts effort in a reused Vibe session and honors a subsequent manual override', async () => {
    const provider = direct(pool(), {
      reuseConfig: true,
      sessionMode: 'ask',
      env: { FAKE_ACP_MODE: 'ask', FAKE_ACP_EFFORT_ID: 'thinking' },
    });
    const run = (id: string | null, extra: Partial<ModelTurn>) =>
      shownBy(provider.complete(chatTurn('SHOW', id, { model: 'opus', ...extra })));
    const first = await run(null, { autoEffort: 'low' });
    expect(first).toMatchObject({ effort: 'low' });
    expect(await run(first.sessionId, { autoEffort: 'max' })).toMatchObject({
      pid: first.pid,
      effort: 'max',
    });
    expect(await run(first.sessionId, { autoEffort: 'low' })).toMatchObject({
      pid: first.pid,
      effort: 'low',
    });
    expect(await run(first.sessionId, { effort: 'high' })).toMatchObject({
      pid: first.pid,
      effort: 'high',
    });
  });

  it('skips confirmed Vibe settings, reasserts ask mode and honors changed choices', async () => {
    const warm = pool();
    const provider = direct(warm, {
      reuseConfig: true,
      sessionMode: 'ask',
      env: { FAKE_ACP_MODE: 'ask', FAKE_ACP_EFFORT_ID: 'thinking' },
    });
    const run = (id: string | null, effort: string, model = 'opus', content = 'SHOW') =>
      shownBy(provider.complete(chatTurn(content, id, { model, effort })));
    const first = await run(null, 'high');
    expect(first).toMatchObject({ changes: ['mode', 'model', 'thinking'], effort: 'high' });
    expect(await run(directSaved, 'high')).toMatchObject({
      pid: first.pid,
      changes: ['mode'],
      mode: 'ask',
      model: 'opus',
      effort: 'high',
    });
    expect(await run(directSaved, 'low')).toMatchObject({
      changes: ['mode', 'model', 'thinking'],
      effort: 'low',
    });
    expect(await run(directSaved, 'low', 'haiku')).toMatchObject({
      changes: ['mode', 'model'],
      model: 'haiku',
    });
    await run(directSaved, 'low', 'opus', 'SHOW RESET_CONFIG');
    expect(warm.size).toBe(0);
  });

  it('reapplies Vibe settings after a mode switch and leaves other agents unchanged', async () => {
    for (const reuseConfig of [true, false]) {
      const provider = direct(pool(), {
        reuseConfig,
        sessionMode: 'ask',
        env: { FAKE_ACP_MODE: reuseConfig ? 'auto' : 'ask' },
      });
      const result = await shownBy(
        provider.complete(chatTurn('SHOW', null, { model: 'default', effort: 'default' })),
      );
      expect(result).toMatchObject({ changes: ['mode', 'model', 'effort'], mode: 'ask' });
    }
  });

  it('keeps the effort option the session named, as Codex calls it reasoning_effort', async () => {
    const warm = pool();
    const provider = direct(warm, { env: { FAKE_ACP_EFFORT_ID: 'reasoning_effort' } });
    const first = await shownBy(provider.complete(chatTurn('SHOW one', null, { effort: 'high' })));
    const second = await shownBy(
      provider.complete(chatTurn('SHOW two', directSaved, { effort: 'high' })),
    );
    expect(second.pid).toBe(first.pid);
  });

  it('starts fresh once the owner cleared a model an earlier turn set, to get the default back', async () => {
    const warm = pool();
    const provider = direct(warm);
    const first = await shownBy(provider.complete(chatTurn('SHOW one', null, { model: 'opus' })));
    expect(first.model).toBe('opus');
    const second = await shownBy(provider.complete(chatTurn('SHOW two', directSaved)));
    expect(second.pid).not.toBe(first.pid);
    expect(second.model).toBe('default');
  });

  it('never sends the agent a card answered after its turn ended', async () => {
    const warm = pool();
    const provider = direct(warm);
    let late: ModelPermission | null = null;
    for await (const chunk of provider.complete(chatTurn('LATE_ASK', null))) {
      if (typeof chunk !== 'string' && chunk.kind === 'permission') {
        late = chunk;
      }
    }
    expect(late).not.toBeNull();
    const parked = warm.peek('warm-direct');
    expect(parked).not.toBeNull();
    const written: string[] = [];
    const stdin = parked!.connection.child.stdin;
    const write = stdin.write.bind(stdin);
    stdin.write = ((chunk: string) => {
      written.push(chunk);
      return write(chunk);
    }) as typeof stdin.write;
    late!.answer('allow_once');
    expect(written).toEqual([]);
  });
});

describe('WarmAgents', () => {
  function connection(): AcpConnection {
    return new AcpConnection(spawn, process.execPath, [fixture], { cwd: scratch, env: {} }, 100);
  }
  function agent(conn: AcpConnection, sessionId = 'sess'): WarmAgent {
    return {
      connection: conn,
      key: 'k',
      sessionId,
      route: crypto.randomUUID(),
      init: null,
      options: null,
      modelSet: false,
      effortSet: false,
    };
  }

  it('keeps at most max golems and stops the one parked longest ago', () => {
    const warm = pool(2);
    const a = connection();
    const b = connection();
    const c = connection();
    warm.park('a', agent(a));
    warm.park('b', agent(b));
    warm.park('c', agent(c));
    expect(warm.size).toBe(2);
    expect(warm.peek('a')).toBeNull();
    expect(a.child.killed).toBe(true);
    expect(warm.peek('c')?.connection).toBe(c);
  });

  it.each([
    [60_000, 50_000],
    [40_000, 30_000],
    [25_000, 25_000],
  ])(
    'refreshes the unused question session on typing within its %i ms lifetime',
    async (maxAgeMs, expiry) => {
      vi.useFakeTimers();
      try {
        const warm = new WarmAgents({ max: 3, idleMs: 60_000, maxAgeMs });
        pools.push(warm);
        const key = questionWarmKey('a');
        const conn = connection();
        warm.park(key, { ...agent(conn), preparedFor: null });
        vi.advanceTimersByTime(20_000);
        await warm.prepareRouter(key, () => Promise.reject(new Error('duplicate start')));
        vi.advanceTimersByTime(expiry - 20_001);
        expect(warm.peek(key)?.connection).toBe(conn);
        vi.advanceTimersByTime(1);
        expect(warm.peek(key)).toBeNull();
        expect(conn.child.killed).toBe(true);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it('stops a process past its age limit instead of parking it', () => {
    const warm = new WarmAgents({ max: 3, idleMs: 60_000, maxAgeMs: -1 });
    pools.push(warm);
    const conn = connection();
    warm.park('a', agent(conn));
    expect(warm.size).toBe(0);
    expect(conn.child.killed).toBe(true);
  });

  it("stops a golem's older process when a newer one is parked", () => {
    const warm = pool();
    const old = connection();
    const next = connection();
    warm.park('a', agent(old));
    warm.park('a', agent(next));
    expect(old.child.killed).toBe(true);
    expect(warm.take('a')?.connection).toBe(next);
    expect(warm.size).toBe(0);
    next.stop();
  });

  it('stops a process left idle past the idle time', () => {
    vi.useFakeTimers();
    try {
      const warm = pool(3, 1_000);
      const conn = connection();
      warm.park('a', agent(conn));
      vi.advanceTimersByTime(999);
      expect(warm.size).toBe(1);
      vi.advanceTimersByTime(1);
      expect(warm.size).toBe(0);
      expect(conn.child.killed).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('drops a process that exited while parked', async () => {
    const warm = pool();
    const conn = connection();
    warm.park('a', agent(conn));
    const closed = new Promise<void>((resolve) => conn.child.once('close', () => resolve()));
    conn.child.kill('SIGKILL');
    await closed;
    expect(warm.size).toBe(0);
    expect(warm.route('a')).toBeUndefined();
  });

  it('refuses a request an idle agent sends, since no turn can answer it', async () => {
    const conn = connection();
    const written: string[] = [];
    const write = conn.child.stdin.write.bind(conn.child.stdin);
    conn.child.stdin.write = ((chunk: string) => {
      written.push(chunk);
      return write(chunk);
    }) as typeof conn.child.stdin.write;
    conn.child.stdout.emit(
      'data',
      Buffer.from(`${JSON.stringify({ id: 7, method: 'session/request_permission' })}\n`),
    );
    expect(written.join('')).toContain('"id":7');
    expect(written.join('')).toContain('No turn is running');
    conn.stop();
  });

  it('reads its limits from the environment, with 0 turning it off', () => {
    expect(warmAgentsOptions({})).toEqual({ max: 3, idleMs: 900_000 });
    expect(
      warmAgentsOptions({ FAUVE_AGENT_WARM_MAX: '5', FAUVE_AGENT_WARM_IDLE_SECONDS: '60' }),
    ).toEqual({ max: 5, idleMs: 60_000 });
    expect(warmAgentsOptions({ FAUVE_AGENT_WARM_MAX: '0' }).max).toBe(0);
    expect(warmAgentsOptions({ FAUVE_AGENT_WARM_MAX: 'lots' }).max).toBe(3);
    expect(warmAgentsOptions({ FAUVE_AGENT_WARM_MAX: '999' }).max).toBe(8);
    expect(warmAgentsOptions({ FAUVE_AGENT_WARM_IDLE_SECONDS: '999999' }).idleMs).toBe(86_400_000);
    expect(new WarmAgents({ max: 3, idleMs: 0 }).enabled).toBe(false);
  });
});

describe('built-in MCP routes of a warm agent', () => {
  it('attaches the next turn at the route the warm agent holds, never at one a running turn holds', () => {
    const routes = turnRoutes<() => void>('fauve-test', 'test-mcp', 'http://x', Buffer.alloc(32));
    const wanted = crypto.randomUUID();
    const first = routes.attach('bot', () => undefined, wanted);
    expect(first.turn).toBe(wanted);
    const clash = routes.attach('bot', () => undefined, wanted);
    expect(clash.turn).not.toBe(wanted);
    first.leave();
    const next = routes.attach('bot', () => undefined, wanted);
    expect(next.turn).toBe(wanted);
    expect(next.server.headers).toEqual(first.server.headers);
    first.leave();
    expect(routes.asker('bot', wanted)).toBeDefined();
    expect(routes.attach('bot', () => undefined, 'not-a-uuid').turn).not.toBe('not-a-uuid');
  });
});

describe('warm agents of a golem that orchestrates', () => {
  type Saved = { id: string | null; hash: string | null };
  const session = (saved: Saved) => ({
    id: saved.id,
    instructionsHash: saved.hash,
    save: (next: string, state?: { instructionsHash?: string | null }) => {
      saved.id = next;
      saved.hash = state?.instructionsHash ?? null;
    },
    clear: () => undefined,
  });
  const text = async (stream: AsyncIterable<unknown>): Promise<Shown> => {
    let out = '';
    for await (const chunk of stream) {
      out += typeof chunk === 'string' ? chunk : '';
    }
    return JSON.parse(out) as Shown;
  };

  it('keeps one per session, a router in a place of its own, and drops them all with the golem', async () => {
    const warm = pool(1);
    const provider = new AcpModelProvider({
      command: process.execPath,
      args: [fixture],
      root,
      log: () => undefined,
      warm,
    });
    const botId = 'warm-sessions';
    const keys = {
      first: sessionWarmKey(botId, 's1'),
      second: sessionWarmKey(botId, 's2'),
      router: routerWarmKey(botId),
    };
    const routes = {
      first: crypto.randomUUID(),
      second: crypto.randomUUID(),
      router: crypto.randomUUID(),
    };
    const saved = {
      first: { id: null, hash: null } as Saved,
      second: { id: null, hash: null } as Saved,
      router: { id: null, hash: null } as Saved,
    };
    const work = (name: 'first' | 'second', content: string): Promise<Shown> =>
      text(
        provider.complete({
          botName: 'Nimbus',
          botId,
          warmKey: keys[name],
          route: routes[name],
          messages: [{ role: 'user', content }],
          agentSession: session(saved[name]),
        }),
      );
    const route = (content: string): Promise<Shown> =>
      text(
        provider.complete({
          botName: 'Nimbus',
          botId,
          warmKey: keys.router,
          route: routes.router,
          instructions: 'You are the router. Answer with one ROUTE line.',
          messages: [{ role: 'user', content }],
          agentSession: session(saved.router),
        }),
      );

    const first = await work('first', 'SHOW one');
    const routed = await route('SHOW route');
    expect(routed.prompt).toBe('You are the router. Answer with one ROUTE line.\n\nSHOW route');
    expect(first.prompt).toContain('You are Nimbus');
    expect(warm.size).toBe(2);
    expect(provider.warmRoute(keys.first)).toBe(routes.first);
    expect(provider.warmRoute(keys.router)).toBe(routes.router);
    expect(provider.warmRoute(botId)).toBeUndefined();

    const second = await work('second', 'SHOW two');
    expect(second.pid).not.toBe(first.pid);
    expect(warm.size).toBe(2);
    expect(provider.warmRoute(keys.first)).toBeUndefined();
    expect(provider.warmRoute(keys.router)).toBe(routes.router);
    await expect.poll(() => running(first.pid), { timeout: 2_000 }).toBe(false);

    const again = await route('SHOW again');
    expect(again.pid).toBe(routed.pid);
    expect(again.prompt).toBe('SHOW again');

    warm.clear(botId);
    expect(warm.size).toBe(0);
    await expect
      .poll(() => running(second.pid) || running(routed.pid), { timeout: 2_000 })
      .toBe(false);
  });

  it('stops only the agent under the exact key it is asked to drop', async () => {
    const warm = pool(3);
    const provider = new AcpModelProvider({
      command: process.execPath,
      args: [fixture],
      root,
      log: () => undefined,
      warm,
    });
    const run = (botId: string, warmKey: string): Promise<Shown> =>
      text(
        provider.complete({
          botName: 'Nimbus',
          botId,
          warmKey,
          route: crypto.randomUUID(),
          messages: [{ role: 'user', content: 'SHOW one' }],
          agentSession: session({ id: null, hash: null }),
        }),
      );
    await run('golem-a', sessionWarmKey('golem-a', 's1'));
    await run('golem-a', sessionWarmKey('golem-a', 's2'));
    await run('golem-ab', sessionWarmKey('golem-ab', 's1'));
    expect(warm.size).toBe(3);
    warm.drop(sessionWarmKey('golem-a', 's1'));
    expect(warm.size).toBe(2);
    warm.clear('golem-a');
    expect(warm.size).toBe(1);
    expect(warm.route(sessionWarmKey('golem-ab', 's1'))).toBeDefined();
  });
});

describe('call prewarming', () => {
  it('opens an empty session without issuing a turn and reuses it with a faster offered model', async () => {
    const warm = pool();
    const log = vi.fn();
    const provider = new AcpModelProvider({
      command: process.execPath,
      args: [fixture],
      root,
      warm,
      log,
    });
    const key = bot.id + ':call:1';
    const common = {
      botName: bot.name,
      botId: bot.id,
      warmKey: key,
      route: key,
      voiceCall: true,
      instructions: 'Only conversation',
    };
    const open = provider.complete({ ...common, companion: 'prepare', messages: [] });
    for await (const _ of open) throw new Error('unexpected warm-up output');
    expect(log).not.toHaveBeenCalledWith(expect.stringContaining('agent turn:'));
    const parked = warm.peek(key);
    expect(parked).toBeTruthy();
    let answer = '';
    for await (const chunk of provider.complete({
      ...common,
      companion: 'reply',
      messages: [{ role: 'user', content: 'SHOW one' }],
    }))
      if (typeof chunk === 'string') answer += chunk;
    const shown = JSON.parse(answer) as Shown;
    expect(shown.sessionId).toBe(parked?.sessionId);
    expect(shown.model).toBe('haiku');
    expect(shown.prompt).toContain('Only conversation');
    expect(warm.peek(bot.id)).toBeNull();
    warm.clear(key);
    expect(warm.size).toBe(0);
  });
  it('respects a configured, available model and never invents model ids', () => {
    const models = { models: { availableModels: [{ modelId: 'full' }, { modelId: 'test-mini' }] } };
    expect(conversationModel(models, 'full')).toBe('full');
    expect(conversationModel(models, 'gone')).toBe('test-mini');
    expect(conversationModel(null, 'gone')).toBeUndefined();
  });
});
