import { keepUpdateFeedback } from './update-feedback.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { withoutOriginLine } from './echo-provider.js';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ChatMessage, Place, ServerEvent } from '@fauve/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { BotTurns } from './bot-turns.js';
import {
  runChatTurn,
  resumeUnfinishedTurns,
  steerPreamble,
  type ChatTurnDeps,
} from './chat-turn.js';
import type { ModelChunk, ModelProvider, ModelTurn } from './echo-provider.js';
import { SessionDispatcher, withSession, type DispatcherOptions } from './session-dispatch.js';
import { doneCloseMs, idleCloseMs } from './session-prune.js';
import type { RouterAnswer } from './session-router.js';
import type { SessionRow } from './session-store.js';
import { createStage } from './stage.js';
import { openBotStore, type BotStore } from './store.js';

const botId = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';
const start = Date.parse('2026-11-25T10:00:00.000Z');

let dirs: string[] = [];
let stores: BotStore[] = [];

afterEach(async () => {
  for (const store of stores) {
    store.close();
  }
  stores = [];
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
  dirs = [];
});

async function until(check: () => boolean, what = 'the condition'): Promise<void> {
  for (let tries = 0; tries < 400; tries += 1) {
    if (check()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`timed out waiting for ${what}`);
}

function agent() {
  const turns: ModelTurn[] = [];
  const heard: string[] = [];
  const gates = new Map<string, () => void>();
  const open = new Set<string>();
  let sessions = 0;
  const provider: ModelProvider = {
    id: 'acp',
    async *complete(turn): AsyncIterable<ModelChunk> {
      turns.push(turn);
      const said = withoutOriginLine(turn.messages.at(-1)?.content ?? '');
      const hold = /hold:(\w+)/.exec(said)?.[1];
      const steered: string[] = [];
      let wake = (): void => undefined;
      if (turn.steering !== undefined && !said.includes('deaf')) {
        turn.steering.send = (text) => {
          const words = withoutOriginLine(
            text.startsWith(steerPreamble) ? text.slice(steerPreamble.length) : text,
          );
          heard.push(words);
          steered.push(words);
          wake();
          return Promise.resolve(true);
        };
      }
      try {
        if (said.includes('fail')) {
          throw new Error('agent broke');
        }
        yield { kind: 'status', text: `Working on ${said.slice(0, 20)}` };
        if (hold !== undefined) {
          open.add(hold);
          let released = false;
          const gate = (): void => {
            released = true;
            wake();
          };
          gates.set(hold, gate);
          const stopped = new Promise<void>((resolve) =>
            turn.signal?.addEventListener('abort', () => resolve(), { once: true }),
          );
          while (!released && turn.signal?.aborted !== true) {
            const text = steered.shift();
            if (text !== undefined) {
              yield `Noted: ${text}`;
              yield { kind: 'status', text: 'Back to work' };
              continue;
            }
            await Promise.race([new Promise<void>((resolve) => (wake = resolve)), stopped]);
          }
          if (gates.get(hold) === gate) {
            open.delete(hold);
          }
          if (turn.signal?.aborted === true) {
            throw new Error('stopped');
          }
        }
        sessions += 1;
        turn.agentSession?.save(turn.agentSession.id ?? `acp-${sessions}`, { inputTokens: 100 });
        const question = said.includes('ask?') ? '"Which branch?"' : 'null';
        yield `Done: ${said}\nSESSION: {"progress":"did ${said.slice(0, 30)}","question":${question},"notes":["note for ${said.slice(0, 20)}"],"done":${question === 'null'}}`;
      } finally {
        if (turn.steering !== undefined) {
          turn.steering.send = null;
        }
      }
    },
  };
  return {
    provider,
    turns,
    heard,
    holding: (name: string) => open.has(name),
    release: (name: string) => gates.get(name)?.(),
  };
}

type Setup = {
  store: BotStore;
  turns: BotTurns;
  dispatcher: SessionDispatcher;
  model: ReturnType<typeof agent>;
  deps: () => ChatTurnDeps;
  routes: ((sessions: readonly SessionRow[]) => RouterAnswer | null)[];
  asked: ChatMessage[];
  advance: (ms: number) => void;
  send: (
    content: string,
    extra?: {
      replyToId?: string;
      explicit?: string;
      requestId?: string;
      voiceCallId?: string;
      sourceDeviceId?: string;
      viewing?: Place;
    },
  ) => Promise<ServerEvent[]>;
  session: (title: string) => SessionRow;
  rows: (sessionId?: string) => string[];
};

async function setup(options: Partial<DispatcherOptions> = {}): Promise<Setup> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-dispatch-'));
  dirs.push(dir);
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  stores.push(store);
  store.createBot({ id: botId, name: 'Forge', createdAt: new Date(start).toISOString() });
  const model = agent();
  const turns = new BotTurns();
  let offset = 0;
  const clock = (): Date => new Date(start + (offset += 1));
  const stage = createStage();
  const deps = (): ChatTurnDeps => ({
    store,
    provider: model.provider,
    agents: {
      has: () => true,
      list: () => [],
      resolve: () => ({ kind: 'ready', provider: model.provider }),
    },
    ids: () => crypto.randomUUID(),
    clock,
    autonomous: () => true,
    stage,
  });
  const routes: Setup['routes'] = [];
  const asked: ChatMessage[] = [];
  const dispatcher = new SessionDispatcher({
    store,
    turns,
    deps,
    route: (_bot, input) => {
      asked.push(input.message);
      return Promise.resolve(routes.shift()?.(input.sessions) ?? null);
    },
    steerTimeoutMs: 100,
    log: () => undefined,
    ...options,
  });
  let request = 0;
  return {
    store,
    turns,
    dispatcher,
    model,
    deps,
    routes,
    asked,
    advance: (ms) => {
      offset += ms;
    },
    send: async (content, extra = {}) => {
      const events: ServerEvent[] = [];
      for await (const event of dispatcher.dispatch({
        botId,
        content,
        replyToId: extra.replyToId ?? null,
        screenshotId: null,
        requestId: extra.requestId ?? `req-${(request += 1)}`,
        explicit: extra.explicit ?? null,
        voiceCallId: extra.voiceCallId,
        sourceDeviceId: extra.sourceDeviceId,
        viewing: extra.viewing,
      })) {
        events.push(event);
      }
      return events;
    },
    session: (title) => {
      const found = store.listSessions(botId).find((row) => row.title === title);
      if (found === undefined) {
        throw new Error(`no session titled ${title}`);
      }
      return found;
    },
    rows: (sessionId) =>
      (store.listMessages(botId) ?? [])
        .filter((row) => sessionId === undefined || row.sessionId === sessionId)
        .map((row) => `${row.role}: ${row.content}`),
  };
}

const routed = (events: ServerEvent[]) =>
  events.find((event) => event.type === 'chat.routed') as
    Extract<ServerEvent, { type: 'chat.routed' }> | undefined;

const idle = (s: Setup, title: string): boolean => {
  const state = s.store.listSessions(botId).find((row) => row.title === title)?.state;
  return state === 'idle' || state === 'waiting';
};

function ambiguous(s: Setup, first: SessionRow): SessionRow {
  const other = s.store.openSession(
    { id: crypto.randomUUID(), botId, kind: 'worker', title: 'Review CI', intent: '' },
    s.deps().clock().toISOString(),
  );
  s.routes.push(() => ({ kind: 'ask', sessionIds: [first.id, other.id], ack: '' }));
  return other;
}

describe('routing an orchestrating golem', () => {
  it('keeps a companion receipt for each accepted message until its own task finishes', async () => {
    const s = await setup();
    s.store.writeSettings({ companionId: botId });
    const send = async (text: string, extra?: Parameters<typeof s.send>[1]) => {
      const events = await s.send(text, extra);
      return events.find((e) => e.type === 'chat.ack')!.userMessage.id;
    };
    const first = await send('Check trains hold:train');
    await until(() => s.model.holding('train'));
    const second = await send('Check releases hold:version', { explicit: 'new' });
    await until(() => s.model.holding('version'));
    const more = await send('Oui', { replyToId: first });
    const receipts = () =>
      s.turns.list(botId).map((turn) => turn.receipts?.map((r) => r.messageId));
    try {
      await until(() => s.model.heard.length === 1);
      expect(receipts()).toEqual([[first, more], [second]]);
      s.model.release('version');
      await until(() => s.turns.list(botId).length === 1);
      expect(receipts()).toEqual([[first, more]]);
    } finally {
      s.model.release('train');
      s.model.release('version');
      await until(() => !s.turns.has(botId));
    }
    expect(s.rows().filter((row) => row.startsWith('assistant:'))).toHaveLength(2);
  });

  it('keeps the first specific intent out of history and independent of later activity', async () => {
    const s = await setup();
    s.store.writeSettings({ companionId: botId });
    Object.assign(s.model.provider, {
      async *complete() {
        yield 'STATUS: Je vérifie les horaires\n';
        yield { kind: 'status', text: 'Reading' };
        yield 'STATUS: Je compare les tarifs\n';
        yield { kind: 'status', text: 'Searching' };
        yield 'Départ à 18 h.\nSESSION: {"done":true}';
      },
    });
    const shown: string[] = [];
    const leave = s.turns.onTurns((_id, turns) => {
      const receipt = turns[0]?.receipts?.[0];
      if (receipt?.intent) shown.push(receipt.intent);
    });
    await s.send('Quel train prendre ce soir ?');
    await until(() => !s.turns.has(botId));
    leave();
    expect([...new Set(shown)]).toEqual(['Je vérifie les horaires']);
    expect(s.rows()).toEqual(['user: Quel train prendre ce soir ?', 'assistant: Départ à 18 h.']);
  });

  it.each([
    ['low', 'max', true],
    [null, 'low', true],
    ['high', 'low', false],
    [null, 'max', false],
  ] as const)('respects %s on a Vibe server set to %s', async (effort, defaultEffort, brief) => {
    const s = await setup();
    s.store.updateBot(botId, { agent: 'vibe', effort });
    await Array.fromAsync(
      runChatTurn(
        {
          ...s.deps(),
          classifyQuestion: async () => 'overview',
          defaultAgent: 'vibe',
          defaultEffort,
          defaultModel: 'mistral-5-0-flash',
        },
        {
          botId,
          requestId: crypto.randomUUID(),
          content: 'Parle-moi du mont Fuji',
        },
      ),
    );
    const turn = s.model.turns.at(-1)!;
    expect(turn.effort).toBe(effort ?? defaultEffort);
    expect(turn.model).toBe('mistral-5-0-flash');
    expect(Boolean(turn.question)).toBe(brief);
  });

  it.each([
    'Parle-moi du troisième',
    'Parle-moi du dernier itinéraire',
    'Dis moi en plus sur eux',
    'Peux-tu me dire quel est le plus court ?',
    'Dis-moi en plus sur les deux',
    'Tell me more about the latter',
    '¿Cuánto cuesta eso?',
    '最後のルートについて教えて',
    'كم سعر هذا؟',
  ])('keeps the existing conversation when the router resolves %s', async (content) => {
    const s = await setup();
    s.store.updateBot(botId, { agent: 'vibe', effort: 'low' });
    const original = routed(await s.send('Propose trois itinéraires de randonnée'))!;
    await until(() => !s.turns.has(botId));
    s.routes.push(() => ({
      kind: 'session',
      sessionId: original.sessionId,
      evidence: 'topic',
      entity: null,
      ack: '',
    }));
    expect(routed(await s.send(content))).toMatchObject({
      mode: 'resumed',
      sessionId: original.sessionId,
    });
    await until(() => !s.turns.has(botId));
    const turn = s.model.turns.at(-1)!;
    expect(turn.question).toBeUndefined();
    expect(turn.messages.some((m) => m.role === 'assistant')).toBe(true);
  });

  it('does not trust a short-answer classification when another task is unfinished', async () => {
    const classify: (boolean | undefined)[] = [];
    const s = await setup({
      route: async (_bot, input) => {
        classify.push(input.classify);
        return { kind: 'new', classification: 'fact', title: null, intent: null, ack: '' };
      },
    });
    s.store.updateBot(botId, { agent: 'vibe', effort: 'low' });
    await s.send('ask?');
    await until(() => !s.turns.has(botId));
    expect(s.session('ask?').state).toBe('waiting');
    await s.send('別の質問です。'.repeat(14));
    await until(() => !s.turns.has(botId));
    expect(classify).toEqual([true, false]);
    expect(s.model.turns.at(-1)?.question).toBeUndefined();
  });

  it('uses a blank session for explicit low without changing the effort on ordinary tasks', async () => {
    const s = await setup();
    s.store.updateBot(botId, { agent: 'vibe', effort: 'low' });
    await s.send('Calendar');
    await until(() => !s.turns.has(botId));
    const content = 'Parle-moi du mont Fuji';
    s.routes.push(() => ({
      kind: 'new',
      classification: 'overview',
      title: null,
      intent: null,
      ack: '',
    }));
    await s.send(content);
    await until(() => !s.turns.has(botId));
    expect(s.asked.filter((m) => m.content === content)).toHaveLength(1);
    expect(s.model.turns.at(-1)).toMatchObject({ effort: 'low', question: { query: content } });
    const task = 'Dis moi en plus sur mon dossier';
    s.routes.push(() => ({ kind: 'new', title: null, intent: null, ack: '' }));
    await s.send(task);
    await until(() => !s.turns.has(botId));
    expect(s.asked.at(-1)?.content).toBe(task);
    const turn = s.model.turns.at(-1)!;
    expect(turn.question).toBeUndefined();
    expect(turn.effort).toBe('low');
    expect(turn.autoEffort).toBeUndefined();
    expect(turn.agentSession).toBeDefined();
  });

  it.each([
    ['Quelle architecture choisir pour une migration sans interruption ?', 'max'],
    ['Explique-moi les probabilités pas à pas', 'high'],
  ])('preserves full routing, tools, context and effort for %s', async (content, effort) => {
    const s = await setup();
    s.store.updateBot(botId, { agent: 'vibe', effort: 'fauve-auto' });
    s.store.writeSettings({ companionId: botId, companionManner: 'Use plain French' });
    await s.send('Calendar');
    await until(() => !s.turns.has(botId));
    s.routes.push(() => ({
      kind: 'new',
      classification: effort === 'max' ? 'deep' : 'full',
      title: null,
      intent: null,
      ack: '',
    }));
    await s.send(content);
    await until(() => !s.turns.has(botId));
    const turn = s.model.turns.at(-1)!;
    expect(s.asked.at(-1)?.content).toBe(content);
    expect(turn.question).toBeUndefined();
    expect(turn.autoEffort).toBe(effort);
    expect(turn.context).toContain('Use plain French');
    expect(turn.agentSession).toBeDefined();
  });

  it.each([
    ['claude', 'fauve-auto', 'full'],
    ['vibe', 'high', 'full'],
    ['vibe', 'fauve-auto', 'sparse'],
  ] as const)(
    'leaves %s %s %s settings on the usual route',
    async (agent, effort, notificationLevel) => {
      const s = await setup();
      s.store.updateBot(botId, { agent, effort, notificationLevel });
      await s.send('Calendar');
      await until(() => !s.turns.has(botId));
      const content = 'Quelle est la capitale du Japon ?';
      await s.send(content);
      await until(() => !s.turns.has(botId));
      expect(s.asked.at(-1)?.content).toBe(content);
      expect(s.model.turns.at(-1)?.question).toBeUndefined();
    },
  );

  it('keeps companion style on a fresh Vibe question and all prior replies on a repeated prompt', async () => {
    const s = await setup();
    s.store.updateBot(botId, { agent: 'vibe', effort: 'fauve-auto' });
    s.store.writeSettings({ companionId: botId, companionManner: 'Use plain French' });
    const content = 'Quelle est la capitale du Japon ?';
    s.routes.push(() => ({
      kind: 'new',
      classification: 'fact',
      title: null,
      intent: null,
      ack: '',
    }));
    const original = routed(await s.send(content))!.sessionId;
    await until(() => !s.turns.has(botId));
    const first = s.model.turns.at(-1)!;
    expect(first.question?.context).toContain('Use plain French');
    expect(first.autoEffort).toBe('high');
    first.agentSession!.clear();
    await s.send(content, { explicit: original });
    await until(() => !s.turns.has(botId));
    const repeated = s.model.turns.at(-1)!;
    expect(repeated.question).toBeUndefined();
    expect(repeated.messages.some((m) => m.role === 'assistant')).toBe(true);
  });

  it('keeps follow-ups with the preceding answer, including with another agent', async () => {
    for (const agent of ['vibe', 'claude']) {
      const s = await setup();
      s.store.updateBot(botId, { agent, effort: agent === 'vibe' ? 'fauve-auto' : 'high' });
      const first = routed(await s.send('Organise un trajet entre Brest et Paris'))!;
      await until(() => !s.turns.has(botId));
      if (agent === 'vibe')
        s.routes.push(() => ({
          kind: 'session',
          sessionId: first.sessionId,
          evidence: 'topic',
          entity: null,
          ack: '',
        }));
      expect(routed(await s.send('Combien cela coûte ?'))).toMatchObject({
        sessionId: first.sessionId,
        mode: 'resumed',
      });
      await until(() => !s.turns.has(botId));
      expect(s.model.turns.at(-1)?.question).toBeUndefined();
    }
  });

  it.each([undefined, 'new'])(
    'keeps maximum Auto effort on demanding unclassified work (explicit = %s)',
    async (explicit) => {
      const s = await setup();
      s.store.updateBot(botId, { agent: 'vibe', effort: 'fauve-auto' });
      await s.send('Démontre le théorème de Pythagore', { explicit });
      await until(() => !s.turns.has(botId));
      expect(s.asked).toHaveLength(explicit ? 0 : 1);
      expect(s.model.turns.at(-1)?.question).toBeUndefined();
      expect(s.model.turns.at(-1)?.autoEffort).toBe('max');
    },
  );

  it.each(['continue', 'Combien cela coûte ?', '最後のルートについて教えて', '¿Cuánto cuesta?'])(
    'offers the recent thread on a missing decision for %s',
    async (content) => {
      const s = await setup();
      s.store.updateBot(botId, { agent: 'vibe', effort: 'low' });
      const original = routed(await s.send('Propose trois itinéraires', { explicit: 'new' }))!;
      await until(() => !s.turns.has(botId));
      const choice = (await s.send(content)).find((event) => event.type === 'chat.route_choice');
      expect(choice?.choices.map((row) => row.to)).toEqual([original.sessionId, 'new']);
      expect(s.model.turns).toHaveLength(1);
      expect(await s.dispatcher.pick(botId, choice!.messageId, original.sessionId)).toBe('ok');
      await until(() => !s.turns.has(botId));
      const turn = s.model.turns.at(-1)!;
      expect(turn.question).toBeUndefined();
      expect(turn.effort).toBe('low');
      expect(turn.messages.some((m) => m.role === 'assistant')).toBe(true);
    },
  );

  it.each(['Bonjour', 'What is a comet?', '日本の首都は？', 'D'])(
    'does not guess or retry on a missing decision for %s',
    async (content) => {
      const s = await setup();
      s.store.updateBot(botId, { agent: 'vibe', effort: 'fauve-auto' });
      await s.send(content);
      await until(() => !s.turns.has(botId));
      expect(s.asked).toHaveLength(1);
      const turn = s.model.turns.at(-1)!;
      expect(turn.question).toBeUndefined();
      expect(turn.definitionContext).toBeUndefined();
      expect(turn.autoEffort).toBe('high');
    },
  );

  it('delivers pending update feedback on the full turn before attempting another shortcut', async () => {
    const s = await setup();
    s.store.updateBot(botId, { agent: 'vibe', effort: 'fauve-auto' });
    keepUpdateFeedback(s.store, botId, ['Change needs approval']);
    await Array.fromAsync(
      runChatTurn(
        { ...s.deps(), classifyQuestion: async () => 'fact' },
        {
          botId,
          requestId: crypto.randomUUID(),
          content: 'Quelle est la capitale du Japon ?',
        },
      ),
    );
    const turn = s.model.turns.at(-1)!;
    expect(turn.messages.at(-1)?.content).toContain('Change needs approval');
    expect(turn.question).toBeUndefined();
  });

  it('streams a greeting before the session card finishes and stores just the final reply', async () => {
    const s = await setup();
    const seen: string[] = [];
    const leave = s.turns.onTurns((_id, turns) => {
      const preview = turns[0]?.preview;
      if (preview) seen.push(preview);
    });
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    Object.assign(s.model.provider, {
      async *complete() {
        yield 'Ça fonctionne, Sam';
        yield ' !\nSES';
        await pending;
        yield 'SION: {"progress":"finished","question":null,"notes":[],"done":true}';
      },
    });
    try {
      await s.send('test');
      await until(() => seen.length >= 2, 'two preview frames');
      expect(seen).toEqual(['Ça fonctionne, Sam', 'Ça fonctionne, Sam !']);
      expect(s.rows()).toEqual(['user: test']);
    } finally {
      finish();
      await until(() => !s.turns.has(botId));
      leave();
    }
    expect(s.rows()).toEqual(['user: test', 'assistant: Ça fonctionne, Sam !']);
    expect(s.session('test').done).toBe(true);
  });

  it('previews a definition in a reopened session before completion and keeps a single final answer', async () => {
    const s = await setup();
    const question = "c'est quoi un jeu triple A ?";
    s.store.saveSecret(
      'DEMO',
      { value: 'SecretNumber42', allGolems: true },
      new Date(start).toISOString(),
    );
    s.store.updateBot(botId, { effort: 'fauve-auto' });
    const original = routed(await s.send(question))!.sessionId;
    await until(() => idle(s, question));
    s.advance(doneCloseMs + 1);
    const seen: string[] = [];
    const leave = s.turns.onTurns((_id, turns) => {
      const text = turns[0]?.preview;
      // A late status notice of the first turn repeats the current preview.
      if (text && text !== seen.at(-1)) seen.push(text);
    });
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    Object.assign(s.model.provider, {
      async *complete(turn: ModelTurn) {
        expect(turn.autoEffort).toBe('low');
        expect(turn.definitionContext).toContain('Session:');
        yield 'Un jeu **triple A**';
        await pending;
        yield ' est un jeu à gros budget.\nSESSION: {"done":true}';
      },
    });
    try {
      expect(routed(await s.send(question))).toMatchObject({ sessionId: original, by: 'rule' });
      await until(() => seen.length > 0);
      expect(seen).toEqual(['Un jeu triple A']);
      expect(s.rows(original).at(-1)).toBe('user: ' + question);
    } finally {
      finish();
      await until(() => !s.turns.has(botId));
      leave();
    }
    expect(s.rows(original).slice(2)).toEqual([
      'user: ' + question,
      'assistant: Un jeu **triple A** est un jeu à gros budget.',
    ]);
    expect(seen.join('')).not.toContain('SESSION');
  });

  it('withdraws a greeting preview if a tool starts and keeps progress out of history', async () => {
    const s = await setup();
    const seen: (string | undefined)[] = [];
    const leave = s.turns.onTurns((_id, turns) => {
      if (turns.length) seen.push(turns[0]?.preview);
    });
    Object.assign(s.model.provider, {
      async *complete() {
        yield 'Salut Sam';
        yield { kind: 'status', text: 'Checking a file' };
        yield 'Bonjour encore.\nSESSION: {"done":true}';
      },
    });
    await s.send('salut');
    await until(() => !s.turns.has(botId));
    leave();
    expect(seen).toContain('Salut Sam');
    expect(seen.at(-1)).toBeUndefined();
    expect(seen).not.toContain('Bonjour encore.');
    expect(s.rows()).toEqual(['user: salut', 'assistant: Bonjour encore.']);
  });

  it('routes standalone greetings locally without diverting replies or short tasks', async () => {
    const s = await setup();
    await s.send('Monthly budget');
    await until(() => idle(s, 'Monthly budget'));
    const original = s.session('Monthly budget');
    const replyToId = s.store.listMessages(botId)!.at(-1)!.id;
    expect(routed(await s.send('test'))).toMatchObject({ mode: 'new', by: 'rule' });
    await until(() => idle(s, 'test'));
    expect(s.rows(s.session('test').id)).toEqual(['user: test', 'assistant: Done: test']);
    expect(routed(await s.send('ping', { replyToId }))?.sessionId).toBe(original.id);
    await until(() => idle(s, 'Monthly budget'));
    expect(s.asked).toHaveLength(0);
    await s.send('lance les tests');
    await until(() => idle(s, 'lance les tests'));
    expect(s.asked.map((m) => m.content)).toEqual(['lance les tests']);
    await s.send('ask?', { explicit: 'new' });
    await until(() => idle(s, 'ask?'));
    expect(routed(await s.send('test'))?.sessionId).toBe(s.session('ask?').id);
    await until(() => !s.turns.has(botId));
  });

  it('sends a clear correction into the current turn without waiting for the router', async () => {
    const s = await setup();
    const id = routed(await s.send('fix CI hold:ci'))?.sessionId;
    await until(() => s.model.holding('ci'));
    expect(routed(await s.send('Corrige ça !'))).toMatchObject({
      sessionId: id,
      by: 'rule',
      mode: 'steered',
    });
    expect(s.asked).toEqual([]);
    expect(s.model.heard).toEqual(['Corrige ça !']);
    s.model.release('ci');
    await until(() => s.model.turns.length === 1 && idle(s, 'fix CI hold:ci'));
    expect(s.rows(id)).toContain('user: Corrige ça !');
  });

  it('labels written work from the prompt when the router names the session Voice call', async () => {
    const s = await setup();
    await s.send('Review the changelog');
    await until(() => !s.turns.has(botId));
    s.routes.push(() => ({ kind: 'new', title: 'Voice call', intent: '', ack: '' }));
    const events = await s.send('Ask Medic hold:medic');
    await until(() => s.model.holding('medic'));
    const turns = s.turns.list(botId);
    s.model.release('medic');
    await until(() => !s.turns.has(botId));
    expect(routed(events)).toMatchObject({ title: 'Voice call', by: 'orchestrator' });
    expect(turns).toMatchObject([{ label: 'Ask Medic hold:medic' }]);
  });

  it('keeps speech private and labels a later written turn in the same session', async () => {
    const s = await setup();
    const labels: string[] = [];
    s.turns.onWorking((_id, working, turns) => {
      if (working) labels.push(...turns.map((turn) => turn.label));
    });
    await s.send('Private details', {
      voiceCallId: crypto.randomUUID(),
      sourceDeviceId: crypto.randomUUID(),
    });
    await until(() => !s.turns.has(botId));
    const session = s.session('Voice call');
    await s.send('Check the results', { explicit: session.id });
    await until(() => !s.turns.has(botId));
    expect(labels).toEqual(['Voice call', 'Check the results']);
    expect(s.store.getSession(session.id)?.title).toBe('Voice call');
  });

  it('acknowledges a typed correction inside a spoken task without echoing the call', async () => {
    const s = await setup();
    s.store.writeSettings({ companionId: botId });
    const voice = await s.send('Check trains hold:train', { voiceCallId: crypto.randomUUID() });
    await until(() => s.model.holding('train'));
    try {
      expect(s.turns.list(botId)[0]?.receipts).toBeUndefined();
      const correction = await s.send('Only direct trains', { explicit: routed(voice)!.sessionId });
      expect(routed(correction)?.mode).toBe('steered');
      const id = correction.find((event) => event.type === 'chat.ack')!.userMessage.id;
      await until(() => s.model.heard.length === 1);
      expect(s.turns.list(botId)[0]?.receipts).toEqual([{ messageId: id }]);
    } finally {
      s.model.release('train');
      await until(() => !s.turns.has(botId));
    }
  });

  it('pins overlapping phrases per call and device, respecting a deliberate session change', async () => {
    const s = await setup();
    const voice = { voiceCallId: crypto.randomUUID(), sourceDeviceId: crypto.randomUUID() };
    const [one, two] = await Promise.all([
      s.send('Trier les mails hold:ci', voice),
      s.send('Donc une précision', voice),
    ]);
    const id = routed(one)?.sessionId;
    expect(id).toBeTruthy();
    expect(routed(two)?.sessionId).toBe(id);
    await until(() => s.model.holding('ci'));
    try {
      const follow = await s.send('Une fois trouvés', voice);
      expect(routed(follow)).toMatchObject({ mode: 'steered', sessionId: id });
      expect(s.model.heard).toContain('Une fois trouvés');
      expect(s.asked).toHaveLength(0);
      const other = await s.send('Autre appareil', {
        ...voice,
        sourceDeviceId: crypto.randomUUID(),
      });
      expect(routed(other)?.mode).toBe('new');
      const another = await s.send('Autre appel', { ...voice, voiceCallId: crypto.randomUUID() });
      expect(routed(another)?.mode).toBe('new');
      expect(s.asked).toHaveLength(0);
      const target = routed(other)!.sessionId!;
      expect(
        routed(await s.send('Changer de fil', { ...voice, explicit: target }))?.sessionId,
      ).toBe(target);
      expect(routed(await s.send('La suite', voice))?.sessionId).toBe(target);
      expect(s.dispatcher.list(botId).choices).toEqual([]);
    } finally {
      s.model.release('ci');
    }
    await until(() => s.dispatcher.working(botId) === 0);
  });

  it('keeps the list and correction alongside the conversation when a live request waits', async () => {
    const s = await setup();
    const voice = { voiceCallId: crypto.randomUUID(), sourceDeviceId: crypto.randomUUID() };
    await s.send('Ajoute chouette et slip à ma liste de courses.', voice);
    await until(() => s.dispatcher.working(botId) === 0);
    await s.send('Je voulais dire chaussettes. deaf hold:socks', voice);
    await until(() => s.model.holding('socks'));
    try {
      const events: ServerEvent[] = [];
      for await (const event of s.dispatcher.dispatch({
        ...voice,
        botId,
        content: 'Classe les articles.',
        requestId: 'sort',
        explicit: null,
        replyToId: null,
        screenshotId: null,
        voiceCall: 'worker',
        voiceRemarks: ['Ah', 'Attends', 'Dans cette liste'],
        voiceUpdate: { question: 'Corrige le nom', summary: 'Chaussettes a remplacé chouette.' },
      }))
        events.push(event);
      expect(routed(events)?.mode).toBe('queued');
    } finally {
      s.model.release('socks');
    }
    await until(() => s.dispatcher.working(botId) === 0);
    const context = s.model.turns.at(-1)?.turnContext;
    expect(context).toContain('Ajoute chouette et slip');
    expect(context).toContain('Je voulais dire chaussettes');
    expect(context).toContain('Dans cette liste');
    expect(context).toContain('Chaussettes a remplacé chouette.');
    expect(context).not.toContain('Classe les articles.');
  });

  it('streams the selected worker to a voice caller, keeping voice instructions out of chat', async () => {
    const { dispatcher, model } = await setup();
    const events: ServerEvent[] = [];
    for await (const event of dispatcher.dispatch({
      botId,
      content: 'Bonjour',
      requestId: 'call',
      explicit: 'new',
      replyToId: null,
      screenshotId: null,
      voiceCall: true,
    }))
      events.push(event);
    expect(events.filter((e) => e.type === 'chat.ack')).toHaveLength(1);
    expect(events.some((e) => e.type === 'chat.delta')).toBe(true);
    expect(events.at(-1)).toMatchObject({
      type: 'chat.done',
      assistantMessage: { content: 'Done: Bonjour' },
    });
    expect(model.turns[0]?.turnContext).toContain('voice call');
  });
  it('acknowledges, starts a session for the first message, and answers in it', async () => {
    const s = await setup();
    const events = await s.send('fix CI on #229');
    expect(events.map((event) => event.type)).toEqual(['chat.ack', 'chat.routed']);
    expect(routed(events)).toMatchObject({ mode: 'new', by: 'rule', title: 'fix CI on #229' });
    await until(() => idle(s, 'fix CI on #229'), 'the turn to end');
    const session = s.session('fix CI on #229');
    expect(session).toMatchObject({
      state: 'idle',
      done: true,
      progress: 'did fix CI on #229',
      entities: ['#229'],
      notes: 1,
      lastOwner: 'fix CI on #229',
    });
    expect(s.rows(session.id)).toEqual(['user: fix CI on #229', 'assistant: Done: fix CI on #229']);
    expect(s.store.getChatRequest(botId, 'req-1')).toMatchObject({ finished: true });
    expect(s.store.sessionAgent(session.id, null, 0)?.id).toBe('acp-1');
    expect(s.asked).toEqual([]);
    expect(s.model.turns[0]?.context).toContain('You are working in one of your sessions');
    expect(s.model.turns[0]?.warmKey).toBe(`${botId}:${session.id}`);
  });

  it.each([
    ['full', 'Check CI', true],
    ['sparse', 'Check CI', false],
    ['sparse', 'Check CI ask?', true],
    ['none', 'Check CI ask?', false],
  ] as const)(
    'reports a session verdict at %s for %s even without a NOTIFY line',
    async (level, content, notify) => {
      const s = await setup();
      s.store.updateBot(botId, { notificationLevel: level });
      const verdicts: boolean[] = [];
      s.turns.onTurns((_id, _turns, notice) => {
        if (notice?.reply) verdicts.push(notice.reply.notify);
      });
      await s.send(content);
      await until(() => !s.turns.has(botId));
      expect(verdicts).toEqual([notify]);
    },
  );

  it('finishes the old model turn and applies the new model to the same session', async () => {
    const s = await setup();
    s.store.updateBot(botId, { agent: 'claude', model: 'opus' });
    await s.send('fix CI hold:ci');
    await until(() => s.model.holding('ci'));
    const session = s.session('fix CI hold:ci');
    s.store.updateBot(botId, { model: 'haiku' });
    s.model.release('ci');
    await until(() => idle(s, session.title));
    expect(s.rows(session.id)).toContain('assistant: Done: fix CI hold:ci');
    await s.send('continue', { explicit: session.id });
    await until(() => s.model.turns.length === 2 && idle(s, session.title));
    expect(s.model.turns.map((turn) => turn.model)).toEqual(['opus', 'haiku']);
    expect(s.model.turns[1]?.agentSession?.id).toBe('acp-1');
  });
  it('runs two jobs side by side, each hearing only its own rows', async () => {
    const s = await setup();
    await s.send('fix CI hold:ci');
    await until(() => s.model.holding('ci'));
    s.routes.push(() => ({
      kind: 'new',
      title: 'Board dropdowns',
      intent: 'fix them',
      ack: 'On it.',
    }));
    const second = await s.send('the dropdowns are broken hold:board');
    expect(routed(second)).toMatchObject({
      mode: 'new',
      by: 'orchestrator',
      title: 'Board dropdowns',
      ack: 'On it.',
    });
    await until(() => s.model.holding('board'));
    expect(s.dispatcher.working(botId)).toBe(2);
    expect(s.turns.list(botId).map((turn) => turn.label)).toEqual([
      'fix CI hold:ci',
      'Board dropdowns',
    ]);
    expect(s.turns.list(botId).every((turn) => turn.sessionId !== undefined)).toBe(true);
    const board = s.model.turns[1];
    expect(board?.context).toContain('Other sessions of yours are working right now');
    expect(board?.messages.map((message) => message.content)).toEqual([
      'Message sent from: unknown origin\n\nthe dropdowns are broken hold:board',
    ]);
    s.model.release('ci');
    s.model.release('board');
    await until(() => idle(s, 'fix CI hold:ci') && idle(s, 'Board dropdowns'));
    expect(s.dispatcher.working(botId)).toBe(0);
    expect(s.turns.list(botId)).toEqual([]);
  });

  it('steers a reply into the working session it replies to, not the other one', async () => {
    const s = await setup();
    await s.send('fix CI hold:ci');
    await until(() => s.model.holding('ci'));
    s.routes.push(() => ({ kind: 'new', title: 'Board', intent: '', ack: '' }));
    await s.send('the dropdowns hold:board');
    await until(() => s.model.holding('board'));
    const ci = s.session('fix CI hold:ci');
    const first = (s.store.listMessages(botId) ?? []).find((row) => row.sessionId === ci.id);
    const events = await s.send('use pnpm, not npm', { replyToId: first?.id ?? '' });
    expect(routed(events)).toMatchObject({ mode: 'steered', by: 'rule', sessionId: ci.id });
    expect(s.model.heard).toHaveLength(1);
    expect(s.model.heard[0]).toContain('use pnpm, not npm');
    expect(s.rows().filter((row) => row === 'user: use pnpm, not npm')).toHaveLength(1);
    await until(() =>
      s.turns
        .list(botId)
        .some((turn) => turn.sessionId === ci.id && turn.status === 'Back to work'),
    );
    expect(s.rows(ci.id).some((row) => row.startsWith('assistant:'))).toBe(false);
    s.model.release('ci');
    s.model.release('board');
    await until(() => idle(s, 'fix CI hold:ci') && idle(s, 'Board'));
    expect(s.store.getChatRequest(botId, 'req-3')).toMatchObject({ finished: true });
    expect(s.store.getChatRequest(botId, 'req-3')?.replyId).not.toBeNull();
    expect(s.store.routeOf(first?.id ?? '')).toMatchObject({ mode: 'new', evidence: 'empty' });
  });

  it('keeps the original and every follow-up together through successive interruptions', async () => {
    const s = await setup();
    s.store.writeSettings({ companionId: botId });
    await s.send('fix CI deaf hold:ci');
    await until(() => s.model.holding('ci'));
    const ci = s.session('fix CI deaf hold:ci');
    try {
      const events = await s.send('also bump the cache deaf hold:cache', { explicit: ci.id });
      expect(routed(events)).toMatchObject({ mode: 'steered', sessionId: ci.id });
      await until(() => s.model.holding('cache'));
      expect(s.turns.list(botId)[0]?.receipts?.map((row) => row.messageId)).toEqual(
        s.store.listMessages(botId)?.map((row) => row.id),
      );
      expect(s.model.holding('ci')).toBe(false);
      const more = await s.send('and the docs', { explicit: ci.id });
      expect(routed(more)).toMatchObject({ mode: 'steered', sessionId: ci.id });
      await until(() => !s.turns.has(botId));
      expect(s.model.turns).toHaveLength(3);
      expect(s.model.turns[2]?.messages.map((row) => withoutOriginLine(row.content))).toEqual([
        'fix CI deaf hold:ci',
        'also bump the cache deaf hold:cache',
        'and the docs',
      ]);
      const replyId = s.store.getChatRequest(botId, 'req-3')?.replyId;
      expect(replyId).toBeTruthy();
      for (const id of ['req-1', 'req-2']) {
        expect(s.store.getChatRequest(botId, id)).toMatchObject({ finished: true, replyId });
      }
      expect(s.dispatcher.list(botId).queued).toBeUndefined();
    } finally {
      s.model.release('ci');
      s.model.release('cache');
    }
  });

  it.each([1, 3])(
    'steers ordinary text with no quote, cue or session selection into the current worker with %i slots',
    async (maxRunning) => {
      const s = await setup({ maxRunning });
      const id = routed(await s.send('fix CI hold:ci'))?.sessionId;
      await until(() => s.model.holding('ci'));
      try {
        for (const text of [
          'Include the latest log',
          'Aussi configurer cet ordinateur',
          'How far along are you?',
        ]) {
          expect(routed(await s.send(text))).toMatchObject({ mode: 'steered', sessionId: id });
          expect(s.model.heard.at(-1)).toBe(text);
          expect(s.dispatcher.list(botId).queued).toBeUndefined();
        }
      } finally {
        s.model.release('ci');
        await until(() => !s.turns.has(botId));
      }
    },
  );

  it('holds a session that finds every working place taken, and starts it when one frees', async () => {
    const s = await setup({ maxRunning: 1 });
    await s.send('fix CI hold:ci');
    await until(() => s.model.holding('ci'));
    const events = await s.send('write the report', { explicit: 'new' });
    expect(routed(events)).toMatchObject({ mode: 'queued', by: 'rule' });
    expect(s.model.turns).toHaveLength(1);
    expect(s.session('write the report').state).toBe('idle');
    s.model.release('ci');
    await until(() => s.model.turns.length === 2 && idle(s, 'write the report'));
    expect(s.rows(s.session('write the report').id)).toEqual([
      'user: write the report',
      'assistant: Done: write the report',
    ]);
  });

  it('cancels a waiting pick without running or recovering the prompt', async () => {
    const s = await setup();
    await s.send('fix CI');
    await until(() => idle(s, 'fix CI'));
    ambiguous(s, s.session('fix CI'));
    await s.send('can you look at the flaky test again');
    const id = s.dispatcher.list(botId).choices[0]!.messageId;
    const requestId = s.store.requestOfMessage(botId, id)!;
    expect(await s.dispatcher.pick(botId, id, null)).toBe('ok');
    expect(s.store.getChatRequest(botId, requestId)?.finished).toBe(true);
    expect(s.store.getMessage(botId, id)).toBeNull();
    expect(s.dispatcher.list(botId).choices).toEqual([]);
    expect(await s.dispatcher.pick(botId, id, 'new')).toBe('not_found');
    expect(s.model.turns).toHaveLength(1);
  });

  it('asks the owner when two strong candidates remain, and the pick starts the turn', async () => {
    const s = await setup();
    await s.send('fix CI');
    await until(() => idle(s, 'fix CI'));
    const ci = s.session('fix CI');
    const other = ambiguous(s, ci);
    const events = await s.send('can you look at the flaky test again');
    expect(events.map((event) => event.type)).toEqual(['chat.ack', 'chat.route_choice']);
    const choice = events[1] as Extract<ServerEvent, { type: 'chat.route_choice' }>;
    expect(choice.choices).toEqual([
      { to: ci.id, title: 'fix CI' },
      { to: other.id, title: other.title },
      { to: 'new', title: 'New session' },
    ]);
    expect(s.dispatcher.list(botId).choices).toEqual([
      { messageId: choice.messageId, choices: choice.choices },
    ]);
    expect(s.model.turns).toHaveLength(1);
    expect(await s.dispatcher.pick(botId, choice.messageId, ci.id)).toBe('ok');
    await until(() => s.model.turns.length === 2 && idle(s, 'fix CI'));
    expect(s.dispatcher.list(botId).choices).toEqual([]);
    expect(s.store.routeOf(choice.messageId)).toMatchObject({
      sessionId: ci.id,
      mode: 'resumed',
      by: 'owner',
      evidence: 'picked',
    });
    expect(s.model.turns[1]?.agentSession?.id).toBe('acp-1');
    expect(await s.dispatcher.pick(botId, crypto.randomUUID(), ci.id)).toBe('not_found');
    const command = s.store.appendMessage({
      id: crypto.randomUUID(),
      botId,
      role: 'user',
      content: '/do write_file notes.txt hello',
      createdAt: s.deps().clock().toISOString(),
      sourceDeviceId: null,
      screenshotId: null,
    });
    expect(await s.dispatcher.pick(botId, command.id, 'new')).toBe('not_found');
    expect(await s.dispatcher.pick(botId, choice.messageId, crypto.randomUUID())).toBe(
      'unknown_session',
    );
  });

  it('passes timing instructions to the worker immediately and resumes it when idle', async () => {
    const s = await setup();
    await s.send('fix CI hold:ci');
    await until(() => s.model.holding('ci'));
    const ci = s.session('fix CI hold:ci');
    const topic = (sessions: readonly SessionRow[]): RouterAnswer => ({
      kind: 'session',
      sessionId: sessions[0]?.id ?? '',
      evidence: 'topic',
      entity: null,
      ack: 'Adding that.',
    });
    s.routes.push(topic);
    const working = await s.send('maybe look at the cache too, whenever you can');
    expect(routed(working)).toMatchObject({ mode: 'steered', sessionId: ci.id });
    expect(s.model.heard).toEqual(['maybe look at the cache too, whenever you can']);
    s.model.release('ci');
    await until(() => s.model.turns.length === 1 && idle(s, 'fix CI hold:ci'));
    s.routes.push(topic);
    const resting = await s.send('maybe look at the cache again, whenever you can');
    expect(routed(resting)).toMatchObject({
      mode: 'resumed',
      by: 'orchestrator',
      sessionId: ci.id,
      ack: 'Adding that.',
    });
    await until(() => s.model.turns.length === 2 && idle(s, 'fix CI hold:ci'));
  });

  it('answers a side question from live status at capacity and still accepts a correction', async () => {
    const s = await setup({ maxRunning: 1 });
    await s.send('Check the build hold:build');
    await until(() => s.model.holding('build'));
    const sessionId = s.session('Check the build hold:build').id;
    const topic = (): RouterAnswer => ({
      kind: 'session',
      sessionId,
      evidence: 'topic',
      entity: null,
      ack: '',
    });
    try {
      s.routes.push(topic);
      const answer = await s.send('/btw Can you access the build now?');
      expect(routed(answer)).toMatchObject({ mode: 'answered', sessionId: null });
      const turn = s.model.turns.at(-1)!;
      expect(turn.trigger).toBe('router');
      expect(turn.agentSession).toBeUndefined();
      expect(turn.messages.at(-1)?.content).toContain('Can you access');
      expect(turn.context).toContain('Working on');
      expect(s.dispatcher.working(botId)).toBe(1);
      expect(s.dispatcher.list(botId).queued).toBeUndefined();
      expect(s.model.holding('build')).toBe(true);
      const again = await s.send('/btw Can you access the build now?', { requestId: 'req-2' });
      expect(again.at(-1)).toEqual(answer.at(-1));
      expect(s.model.turns).toHaveLength(2);
      s.routes.push(topic);
      expect(routed(await s.send('Actually, use pnpm instead'))).toMatchObject({
        mode: 'steered',
        sessionId,
      });
      expect(s.model.heard[0]).toContain('use pnpm');
    } finally {
      s.model.release('build');
      await until(() => idle(s, 'Check the build hold:build'));
    }
  });

  it('keeps independent work separate even when it names the same issue', async () => {
    const s = await setup();
    await s.send('Review #229 hold:review');
    await until(() => s.model.holding('review'));
    try {
      const other = await s.send('Also draft release notes for #229 hold:notes');
      expect(routed(other)?.mode).toBe('new');
      await until(() => s.model.holding('notes'));
      expect(s.dispatcher.working(botId)).toBe(2);
      expect(s.model.heard).toEqual([]);
    } finally {
      s.model.release('notes');
      s.model.release('review');
      await until(() => s.dispatcher.working(botId) === 0);
    }
  });

  it('runs independent work separately and sends dependencies to the right worker immediately', async () => {
    const s = await setup();
    await s.send('Check CI hold:build');
    await until(() => s.model.holding('build'));
    const sessionId = s.session('Check CI hold:build').id;
    const topic = (): RouterAnswer => ({
      kind: 'session',
      sessionId,
      evidence: 'topic',
      entity: null,
      ack: '',
    });
    try {
      s.routes.push(() => ({
        kind: 'session',
        sessionId,
        evidence: 'parallel',
        entity: null,
        ack: '',
      }));
      const next = await s.send('Also draft release notes hold:notes');
      expect(routed(next)?.mode).toBe('new');
      expect(routed(next)?.sessionId).not.toBe(sessionId);
      await until(() => s.model.holding('notes'));
      s.routes.push(topic);
      const later = await s.send('Once you finish, deploy it');
      expect(routed(later)).toMatchObject({ mode: 'steered', sessionId });
      expect(s.model.heard).toEqual(['Once you finish, deploy it']);
      expect(s.dispatcher.working(botId)).toBe(2);
    } finally {
      s.model.release('notes');
      s.model.release('build');
      await until(() => s.dispatcher.working(botId) === 0);
    }
    expect(s.model.turns).toHaveLength(2);
  });

  it('does not hold the dispatch lock while answering /btw or duplicate an in-flight question', async () => {
    const s = await setup();
    await s.send('Run tests hold:ci');
    await until(() => s.model.holding('ci'));
    const question = s.send('/btw explain hold:aside');
    await until(() => s.model.holding('aside'));
    try {
      const duplicate = s.send('/btw explain hold:aside', { requestId: 'req-2' });
      const change = s.send('En fait, utilise pnpm');
      await until(() => s.model.heard.length === 1);
      expect(routed(await change)?.mode).toBe('steered');
      expect(s.model.turns).toHaveLength(2);
      s.model.release('aside');
      expect(routed(await question)?.mode).toBe('answered');
      expect(await duplicate).toEqual(await question);
      expect(s.dispatcher.list(botId).queued).toBeUndefined();
    } finally {
      s.model.release('aside');
      s.model.release('ci');
      await until(() => s.dispatcher.working(botId) === 0);
    }
  });

  it('keeps a quick question tool-free on failure instead of retrying it as a task', async () => {
    const s = await setup();
    const events = await s.send('/btw fail');
    expect(routed(events)?.mode).toBe('answered');
    expect(s.model.turns[0]?.trigger).toBe('router');
    expect(s.model.turns[0]?.mcpServers).toBeUndefined();
    expect(s.rows().at(-1)).toContain('Quick Ask');
    expect(s.store.listOpenSessions(botId)).toHaveLength(0);
  });

  it('answers a question about its own work itself, with no session', async () => {
    const s = await setup();
    await s.send('fix CI');
    await until(() => idle(s, 'fix CI'));
    s.routes.push(() => ({ kind: 'self', ack: 'One thing ran: fix CI, and it is done.' }));
    const events = await s.send('what are you working on these days, anything left');
    expect(events.map((event) => event.type)).toEqual(['chat.ack', 'chat.routed', 'chat.done']);
    expect(routed(events)).toMatchObject({ mode: 'answered', sessionId: null });
    expect(s.rows().at(-1)).toBe('assistant: One thing ran: fix CI, and it is done.');
    expect(s.store.getChatRequest(botId, 'req-2')).toMatchObject({ finished: true });
    expect(s.model.turns).toHaveLength(1);
  });

  it('starts a session on "/new" without asking anyone, and stores the message without it', async () => {
    const s = await setup();
    await s.send('fix CI');
    await until(() => idle(s, 'fix CI'));
    const events = await s.send('/new write the changelog');
    expect(routed(events)).toMatchObject({ mode: 'new', by: 'rule', title: 'write the changelog' });
    expect(s.asked).toEqual([]);
    await until(() => idle(s, 'write the changelog'));
    expect(s.rows(s.session('write the changelog').id)[0]).toBe('user: write the changelog');
  });

  it('answers the same request again with where it went, and stores nothing twice', async () => {
    const s = await setup();
    const first = await s.send('fix CI', { requestId: 'same' });
    await until(() => idle(s, 'fix CI'));
    const again = await s.send('fix CI', { requestId: 'same' });
    expect(again.map((event) => event.type)).toEqual(['chat.ack', 'chat.routed', 'chat.done']);
    expect(routed(again)).toMatchObject({ mode: 'new', sessionId: routed(first)?.sessionId });
    expect(s.rows()).toHaveLength(2);
    expect(s.model.turns).toHaveLength(1);
    const other = await s.send('something else', { requestId: 'same' });
    expect(other).toEqual([
      {
        type: 'chat.error',
        requestId: 'same',
        message: 'This requestId belongs to another message',
      },
    ]);
  });

  it('refuses an empty or oversized message and an unknown golem before storing anything', async () => {
    const s = await setup();
    expect(await s.send('   ')).toMatchObject([
      { type: 'chat.error', message: 'Message is empty' },
    ]);
    expect(await s.send('x'.repeat(9000))).toMatchObject([
      { type: 'chat.error', message: 'Message is too long' },
    ]);
    const events: ServerEvent[] = [];
    for await (const event of s.dispatcher.dispatch({
      botId: crypto.randomUUID(),
      content: 'hi',
      replyToId: null,
      screenshotId: null,
      requestId: 'r',
      explicit: null,
    })) {
      events.push(event);
    }
    expect(events).toMatchObject([{ type: 'chat.error', message: 'Agent not found' }]);
    expect(s.rows()).toEqual([]);
  });

  it('writes why a turn failed into the chat, since no stream shows it', async () => {
    const s = await setup();
    await s.send('fail now');
    await until(() => s.rows().length === 2 && idle(s, 'fail now'));
    const session = s.session('fail now');
    expect(s.rows(session.id)).toEqual(['user: fail now', 'assistant: The model provider failed']);
    expect(session.state).toBe('idle');
  });

  it('offers the recent questions instead of sending a short answer to unrelated work on timeout', async () => {
    const s = await setup();
    for (const title of ['Old ask?', 'Release ask?', 'Deploy ask?', 'Weather']) {
      await s.send(title, { explicit: 'new' });
      await until(() => idle(s, title));
      if (title === 'Old ask?') s.advance(31 * 60_000);
    }
    const result = await s.send('oui');
    expect(result[1]).toMatchObject({
      type: 'chat.route_choice',
      choices: [{ title: 'Deploy ask?' }, { title: 'Release ask?' }, { to: 'new' }],
    });
    expect(s.model.turns).toHaveLength(4);
  });

  it('answers a quoted follow-up while the unrelated task that asked first is still running', async () => {
    const s = await setup();
    s.store.updateBot(botId, { agent: 'vibe', effort: 'fauve-auto' });
    const audit = 'Git audit ask?';
    const definition = 'définition de la gravité';
    await s.send(audit, { explicit: 'new' });
    await until(() => idle(s, audit));
    const question = s.store.getChatRequest(botId, 'req-1')!.replyId!;

    // Even when the router times out, the new topic must leave the question open.
    const first = routed(await s.send(definition));
    await until(() => !s.turns.has(botId));
    expect(first).toMatchObject({ mode: 'new', by: 'orchestrator' });
    expect(s.session(audit).state).toBe('waiting');
    const answer = s.store.getChatRequest(botId, 'req-2')!.replyId!;

    await s.send('OK audit deaf hold:audit', { replyToId: question });
    await until(() => s.model.holding('audit'));
    try {
      const followUp = await s.send('Donne un exemple avec la Lune.', { replyToId: answer });
      expect(routed(followUp)).toMatchObject({ mode: 'resumed', sessionId: first!.sessionId });
      await until(() => s.store.getChatRequest(botId, 'req-4')?.finished === true);
      expect(s.store.getChatRequest(botId, 'req-4')?.replyId).toBeTruthy();
      expect(s.model.holding('audit')).toBe(true);
      expect(s.rows(s.session(audit).id)).toHaveLength(3);
    } finally {
      s.model.release('audit');
      await until(() => !s.turns.has(botId));
    }
  });

  it('marks a session that asked something as waiting, and takes a short reply as its answer', async () => {
    const s = await setup();
    await s.send('pick a branch ask?');
    await until(() => idle(s, 'pick a branch ask?'));
    const session = s.session('pick a branch ask?');
    expect(session).toMatchObject({ state: 'waiting', openQuestion: 'Which branch?', done: false });
    s.routes.push(() => ({ kind: 'new', title: 'Other', intent: '', ack: '' }));
    await s.send(`write the changelog for the release please, ${'the long one '.repeat(6)}`);
    await until(() => idle(s, 'Other'));
    const events = await s.send('main');
    expect(routed(events)).toMatchObject({ mode: 'resumed', by: 'rule', sessionId: session.id });
    expect(s.store.routeOf((s.store.listMessages(botId) ?? []).at(-1)?.id ?? '')?.evidence).toBe(
      `answer:${session.id}`,
    );
    await until(() => s.model.turns.length === 3 && idle(s, 'pick a branch ask?'));
  });
});

describe('moving a message', () => {
  it('takes a waiting spoken message out of one session and into another', async () => {
    const s = await setup();
    await s.send('fix CI deaf hold:ci');
    await until(() => s.model.holding('ci'));
    const ci = s.session('fix CI deaf hold:ci');
    await s.send('write the report', { explicit: 'new' });
    await until(() => idle(s, 'write the report'));
    const report = s.session('write the report');
    await s.send('make it shorter', { explicit: ci.id, voiceCallId: crypto.randomUUID() });
    const moved = (s.store.listMessages(botId) ?? []).find(
      (row) => row.content === 'make it shorter',
    );
    expect(await s.dispatcher.pick(botId, moved?.id ?? '', report.id)).toBe('ok');
    await until(() => s.model.turns.length === 3 && idle(s, 'write the report'));
    expect(s.model.turns[2]?.messages.at(-1)?.content).toBe(
      'Message sent from: unknown origin\n\nmake it shorter',
    );
    expect(s.store.getMessage(botId, moved?.id ?? '')?.sessionId).toBe(report.id);
    expect(s.store.routeOf(moved?.id ?? '')).toMatchObject({
      sessionId: ci.id,
      by: 'rule',
      evidence: 'explicit',
      correctedTo: report.id,
    });
    s.model.release('ci');
    await until(() => idle(s, 'fix CI deaf hold:ci'));
    expect(s.model.turns).toHaveLength(3);
  });

  it('tells a working session to drop a message it already read', async () => {
    const s = await setup();
    await s.send('fix CI hold:ci');
    await until(() => s.model.holding('ci'));
    const ci = s.session('fix CI hold:ci');
    await s.send('make it shorter', { explicit: ci.id });
    expect(s.model.heard).toHaveLength(1);
    const moved = (s.store.listMessages(botId) ?? []).find(
      (row) => row.content === 'make it shorter',
    );
    expect(await s.dispatcher.pick(botId, moved?.id ?? '', 'new')).toBe('ok');
    expect(s.model.heard[1]).toContain('Ignore my message "make it shorter"');
    expect(s.rows().some((row) => row.includes('Ignore my message'))).toBe(false);
    await until(() => idle(s, 'make it shorter'));
    s.model.release('ci');
    await until(() => idle(s, 'fix CI hold:ci'));
  });

  it('stops the turn a moved message started and closes the session opened for it', async () => {
    const s = await setup();
    await s.send('fix CI');
    await until(() => idle(s, 'fix CI'));
    const ci = s.session('fix CI');
    s.routes.push(() => ({ kind: 'new', title: 'Wrong', intent: '', ack: '' }));
    await s.send('and rerun the red job please hold:wrong');
    await until(() => s.model.holding('wrong'));
    const wrong = s.session('Wrong');
    const moved = (s.store.listMessages(botId) ?? []).find((row) => row.sessionId === wrong.id);
    expect(await s.dispatcher.pick(botId, moved?.id ?? '', ci.id)).toBe('ok');
    await until(() => s.model.turns.length === 3 && s.model.holding('wrong'));
    expect(s.store.getSession(ci.id)?.state).toBe('running');
    s.model.release('wrong');
    await until(() => idle(s, 'fix CI'));
    expect(s.store.getSession(wrong.id)?.state).toBe('closed');
    expect(s.model.turns[2]?.messages.at(-1)?.content).toContain('rerun the red job');
    expect(await s.dispatcher.pick(botId, moved?.id ?? '', ci.id)).toBe('ok');
    expect(s.model.turns).toHaveLength(3);
  });
});

describe('messages that cross', () => {
  it('still answers a spoken message that waited while other sessions wrote many rows', async () => {
    const s = await setup();
    await s.send('fix CI deaf hold:ci');
    await until(() => s.model.holding('ci'));
    const ci = s.session('fix CI deaf hold:ci');
    await s.send('also bump the cache', { explicit: ci.id, voiceCallId: crypto.randomUUID() });
    await s.send('and the docs', { explicit: ci.id, voiceCallId: crypto.randomUUID() });
    const noisy = s.store.openSession(
      { id: crypto.randomUUID(), botId, kind: 'worker', title: 'Noise', intent: '' },
      s.deps().clock().toISOString(),
    );
    const tagged = withSession(s.store, botId, noisy.id);
    for (let index = 0; index < 30; index += 1) {
      tagged.appendMessage({
        id: crypto.randomUUID(),
        botId,
        role: 'assistant',
        content: `noise ${index}`,
        createdAt: s.deps().clock().toISOString(),
        sourceDeviceId: null,
        screenshotId: null,
      });
    }
    s.model.release('ci');
    await until(() => s.model.turns.length === 2 && idle(s, 'fix CI deaf hold:ci'));
    expect(s.model.turns[1]?.messages.at(-1)?.content).toBe(
      'Message sent from: unknown origin\n\nand the docs',
    );
    expect(s.model.turns[1]?.agentSession?.missed?.map((row) => row.content)).toEqual([
      'also bump the cache',
    ]);
  });

  it('never tells a session again a message it already answered, after an older one is steered in', async () => {
    const s = await setup();
    await s.send('fix CI');
    await until(() => idle(s, 'fix CI'));
    const ci = s.session('fix CI');
    ambiguous(s, s.session('fix CI'));
    const vague = await s.send('can you take another look at it sometime');
    const choice = vague[1] as Extract<ServerEvent, { type: 'chat.route_choice' }>;
    await s.send('second ask hold:second', { explicit: ci.id });
    await until(() => s.model.holding('second'));
    expect(await s.dispatcher.pick(botId, choice.messageId, ci.id)).toBe('ok');
    expect(s.model.heard).toHaveLength(1);
    s.model.release('second');
    await until(() => idle(s, 'fix CI'));
    await s.send('third ask', { explicit: ci.id });
    await until(() => s.model.turns.length === 3 && idle(s, 'fix CI'));
    expect(s.model.turns[2]?.agentSession?.missed).toEqual([]);
  });

  it('starts one turn when the same pick arrives twice', async () => {
    const s = await setup();
    await s.send('fix CI');
    await until(() => idle(s, 'fix CI'));
    ambiguous(s, s.session('fix CI'));
    const vague = await s.send('can you take another look at it sometime');
    const choice = vague[1] as Extract<ServerEvent, { type: 'chat.route_choice' }>;
    const picks = await Promise.all([
      s.dispatcher.pick(botId, choice.messageId, 'new'),
      s.dispatcher.pick(botId, choice.messageId, 'new'),
    ]);
    expect(picks).toEqual(['ok', 'ok']);
    await until(() => s.store.listOpenSessions(botId).every((row) => row.state !== 'running'));
    expect(s.store.listSessions(botId)).toHaveLength(3);
    const message = s.store.getMessage(botId, choice.messageId);
    const answers = s
      .rows()
      .filter((row) => row === 'assistant: Done: can you take another look at it sometime');
    expect(answers).toHaveLength(1);
    expect(s.store.listSessions(botId).filter((row) => row.id === message?.sessionId)).toHaveLength(
      1,
    );
  });

  it('keeps a session a moved message opened when other messages wait for it', async () => {
    const s = await setup();
    await s.send('fix CI');
    await until(() => idle(s, 'fix CI'));
    const ci = s.session('fix CI');
    s.routes.push(() => ({ kind: 'new', title: 'Wrong', intent: '', ack: '' }));
    await s.send('and rerun the red job please deaf hold:wrong');
    await until(() => s.model.holding('wrong'));
    const wrong = s.session('Wrong');
    await s.send('and tell me when it is done', { explicit: wrong.id });
    const moved = (s.store.listMessages(botId) ?? []).find((row) => row.sessionId === wrong.id);
    expect(await s.dispatcher.pick(botId, moved?.id ?? '', ci.id)).toBe('ok');
    await until(
      () => s.rows(wrong.id).includes('assistant: Done: and tell me when it is done'),
      'the follow-up to be answered',
    );
    expect(s.store.getSession(wrong.id)?.state).not.toBe('closed');
    expect(s.store.getChatRequest(botId, 'req-3')).toMatchObject({ finished: true });
    await until(() => s.model.holding('wrong'));
    s.model.release('wrong');
    await until(() => idle(s, 'fix CI'));
  });
});

describe('one message, one turn', () => {
  it('routes a request once when it is sent again while its routing turn thinks', async () => {
    let answer = (): void => undefined;
    const thinking = new Promise<void>((resolve) => (answer = resolve));
    const s = await setup({
      route: async () => {
        await thinking;
        return { kind: 'new', title: 'Docs', intent: '', ack: '' };
      },
    });
    await s.send('fix CI');
    await until(() => idle(s, 'fix CI'));
    const first = s.send('write the docs for it', { requestId: 'same' });
    const second = s.send('write the docs for it', { requestId: 'same' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    answer();
    const [one, two] = await Promise.all([first, second]);
    await until(() => idle(s, 'Docs'));
    expect(routed(one)).toMatchObject({ mode: 'new', title: 'Docs' });
    expect(routed(two)?.sessionId).toBe(routed(one)?.sessionId);
    expect(s.store.listSessions(botId)).toHaveLength(2);
    expect(s.rows().filter((row) => row === 'user: write the docs for it')).toHaveLength(1);
    expect(s.rows().filter((row) => row === 'assistant: Done: write the docs for it')).toHaveLength(
      1,
    );
    expect(s.model.turns).toHaveLength(2);
  });

  it('answers a follow-up a turn had taken, when the message that opened its session is moved', async () => {
    const s = await setup();
    await s.send('fix CI');
    await until(() => idle(s, 'fix CI'));
    const ci = s.session('fix CI');
    s.routes.push(() => ({ kind: 'new', title: 'Wrong', intent: '', ack: '' }));
    await s.send('and rerun the red job please hold:wrong');
    await until(() => s.model.holding('wrong'));
    const wrong = s.session('Wrong');
    const follow = await s.send('and tell me when it is done', { explicit: wrong.id });
    expect(routed(follow)?.mode).toBe('steered');
    const moved = (s.store.listMessages(botId) ?? []).find((row) => row.sessionId === wrong.id);
    expect(await s.dispatcher.pick(botId, moved?.id ?? '', ci.id)).toBe('ok');
    await until(
      () => s.rows(wrong.id).includes('assistant: Done: and tell me when it is done'),
      'the follow-up to be answered',
    );
    expect(s.store.getSession(wrong.id)?.state).not.toBe('closed');
    const request = s.store.getChatRequest(botId, 'req-3');
    expect(request?.finished).toBe(true);
    expect(request?.replyId).not.toBeNull();
    await until(() => s.model.holding('wrong'));
    s.model.release('wrong');
    await until(() => idle(s, 'fix CI'));
  });

  it('opens a session the last move opened only once more, and closes it when moved again', async () => {
    const s = await setup();
    await s.send('fix CI');
    await until(() => idle(s, 'fix CI'));
    const ci = s.session('fix CI');
    const sent = await s.send('make it shorter hold:short', { explicit: ci.id });
    const messageId = sent[0]?.type === 'chat.ack' ? sent[0].userMessage.id : '';
    await until(() => s.model.holding('short'));
    expect(await s.dispatcher.pick(botId, messageId, 'new')).toBe('ok');
    await until(() => s.model.holding('short') && s.model.turns.length === 3);
    expect(await s.dispatcher.pick(botId, messageId, 'new')).toBe('ok');
    expect(s.store.listSessions(botId)).toHaveLength(2);
    expect(s.model.turns).toHaveLength(3);
    s.model.release('short');
    await until(() => s.store.listOpenSessions(botId).every((row) => row.state !== 'running'));
  });

  it('refuses a move to a new session, and a reopen, while the golem is full', async () => {
    const s = await setup();
    await s.send('fix CI');
    await until(() => idle(s, 'fix CI'));
    const old = s.session('fix CI');
    expect(s.dispatcher.closeByOwner(botId, old.id)).toBe(true);
    for (let index = 0; index < 12; index += 1) {
      await s.send(`job ${index} hold:j${index}`, { explicit: 'new' });
    }
    await until(() => s.dispatcher.working(botId) === 3);
    const job = s.session('job 0 hold:j0');
    const sent = await s.send('one more thing', { explicit: job.id });
    const extra = sent[0]?.type === 'chat.ack' ? sent[0].userMessage.id : '';
    expect(routed(sent)?.mode).toBe('steered');
    expect(await s.dispatcher.pick(botId, extra, 'new')).toBe('full');
    expect(await s.dispatcher.pick(botId, extra, old.id)).toBe('full');
    expect(s.dispatcher.reopenByOwner(botId, old.id)).toBe(false);
    expect(s.store.getMessage(botId, extra)?.sessionId).toBe(job.id);
    expect(s.model.heard).toEqual(['one more thing']);
    expect(s.model.holding('j0')).toBe(true);
    const events = await s.send('and the cache', { explicit: old.id });
    expect(events.map((event) => event.type)).toEqual(['chat.ack', 'chat.route_choice']);
    expect(s.store.listOpenSessions(botId)).toHaveLength(12);
    for (let index = 0; index < 12; index += 1) {
      await until(() => s.model.holding(`j${index}`), `job ${index} to start`);
      s.model.release(`j${index}`);
    }
    await until(() => s.dispatcher.working(botId) === 0);
  });
});

describe('closing and reopening sessions', () => {
  it('closes a done session after its wait, archives it, and reopens it on a reply', async () => {
    const s = await setup();
    await s.send('fix CI on #229');
    await until(() => idle(s, 'fix CI on #229'));
    const session = s.session('fix CI on #229');
    s.advance(doneCloseMs - 60_000);
    expect(s.dispatcher.prune()).toBe(0);
    s.advance(120_000);
    expect(s.dispatcher.prune()).toBe(1);
    expect(s.store.getSession(session.id)).toMatchObject({
      state: 'closed',
      digest: 'did fix CI on #229\n- note for fix CI on #229',
    });
    const reply = (s.store.listMessages(botId) ?? []).find((row) => row.role === 'assistant');
    const events = await s.send('and the nightly job?', { replyToId: reply?.id ?? '' });
    expect(routed(events)).toMatchObject({ mode: 'resumed', by: 'rule', sessionId: session.id });
    await until(() => s.model.turns.length === 2 && idle(s, 'fix CI on #229'));
    expect(s.model.turns[1]?.agentSession?.id).toBe('acp-1');
  });

  it('pushes the close back when the owner writes, and never closes a working session', async () => {
    const s = await setup();
    await s.send('fix CI');
    await until(() => idle(s, 'fix CI'));
    const session = s.session('fix CI');
    s.advance(doneCloseMs - 60_000);
    await s.send('one more thing hold:more', { explicit: session.id });
    await until(() => s.model.holding('more'));
    expect(s.store.getSession(session.id)).toMatchObject({ state: 'running', done: false });
    s.advance(10 * idleCloseMs);
    expect(s.dispatcher.prune()).toBe(0);
    s.model.release('more');
    await until(() => idle(s, 'fix CI'));
    s.advance(doneCloseMs - 60_000);
    expect(s.dispatcher.prune()).toBe(0);
    s.advance(120_000);
    expect(s.dispatcher.prune()).toBe(1);
  });

  it('makes room for a 13th session by closing the idle one that moved least recently', async () => {
    const s = await setup();
    for (let index = 0; index < 12; index += 1) {
      await s.send(`job ${index}`, { explicit: 'new' });
      await until(() => idle(s, `job ${index}`));
    }
    expect(s.store.listOpenSessions(botId)).toHaveLength(12);
    await s.send('job 12', { explicit: 'new' });
    await until(() => idle(s, 'job 12'));
    expect(s.store.listOpenSessions(botId)).toHaveLength(12);
    expect(s.session('job 0').state).toBe('closed');
    expect(s.session('job 1').state).toBe('idle');
  });

  it('opens no thirteenth session while none of the twelve can make room, and asks instead', async () => {
    const s = await setup();
    for (let index = 0; index < 12; index += 1) {
      await s.send(`job ${index} hold:j${index}`, { explicit: 'new' });
    }
    await until(() => s.dispatcher.working(botId) === 3);
    expect(s.store.listOpenSessions(botId)).toHaveLength(12);
    const events = await s.send('one more job', { explicit: 'new' });
    expect(events.map((event) => event.type)).toEqual(['chat.ack', 'chat.route_choice']);
    const choice = events[1] as Extract<ServerEvent, { type: 'chat.route_choice' }>;
    expect(choice.choices).toHaveLength(12);
    expect(choice.choices.some((option) => option.to === 'new')).toBe(false);
    expect(s.store.listOpenSessions(botId)).toHaveLength(12);
    for (let index = 0; index < 12; index += 1) {
      await until(() => s.model.holding(`j${index}`), `job ${index} to start`);
      s.model.release(`j${index}`);
    }
    await until(() => s.dispatcher.working(botId) === 0);
  });

  it('lets the owner close an idle session, refuses a working one, and reopens a closed one', async () => {
    const s = await setup();
    await s.send('fix CI hold:ci');
    await until(() => s.model.holding('ci'));
    const session = s.session('fix CI hold:ci');
    expect(s.dispatcher.closeByOwner(botId, session.id)).toBe(false);
    s.model.release('ci');
    await until(() => idle(s, 'fix CI hold:ci'));
    expect(s.dispatcher.closeByOwner(botId, session.id)).toBe(true);
    expect(s.dispatcher.reopenByOwner(botId, crypto.randomUUID())).toBe(false);
    expect(s.dispatcher.reopenByOwner(botId, session.id)).toBe(true);
    expect(s.store.getSession(session.id)?.state).toBe('idle');
    expect(s.dispatcher.reopenByOwner(botId, session.id)).toBe(false);
  });

  it('merges the notes of a closed session with many of them, and keeps them when that fails', async () => {
    const merged: string[][] = [];
    const s = await setup({
      merge: (_bot, _session, notes) => {
        merged.push([...notes]);
        return Promise.resolve(merged.length === 1 ? '- merged digest' : null);
      },
    });
    for (const title of ['first', 'second']) {
      await s.send(title, { explicit: 'new' });
      await until(() => idle(s, title));
      const session = s.session(title);
      for (let index = 0; index < 9; index += 1) {
        s.store.updateSessionCard(
          session.id,
          {
            progress: null,
            question: null,
            entities: [],
            notes: [`${title} build ${index * 31 + 7} passed on runner ${index}`],
            done: true,
          },
          s.deps().clock().toISOString(),
        );
      }
      expect(s.dispatcher.closeByOwner(botId, session.id)).toBe(true);
    }
    await until(() => merged.length === 2 && s.session('first').digest === '- merged digest');
    expect(merged[0]).toHaveLength(10);
    expect(s.session('second').digest).toContain('- second build 255 passed on runner 8');
  });
});

describe('after a restart', () => {
  it('each session answers the newest message it never replied to, once', async () => {
    const s = await setup();
    const session = s.store.openSession(
      { id: crypto.randomUUID(), botId, kind: 'worker', title: 'Fix CI', intent: '' },
      new Date(start).toISOString(),
    );
    s.store.setSessionState(session.id, 'running', new Date(start).toISOString());
    const tagged = withSession(s.store, botId, session.id);
    for (const [content, requestId] of [
      ['fix CI', 'old-1'],
      ['and the cache', 'old-2'],
    ] as const) {
      tagged.appendRequestMessage(
        {
          id: crypto.randomUUID(),
          botId,
          role: 'user',
          content,
          createdAt: new Date(start + 1).toISOString(),
          sourceDeviceId: null,
          screenshotId: null,
        },
        requestId,
      );
    }
    const asked = s.store.appendRequestMessage(
      {
        id: crypto.randomUUID(),
        botId,
        role: 'user',
        content: 'which one?',
        createdAt: new Date(start + 2).toISOString(),
        sourceDeviceId: null,
        screenshotId: null,
      },
      'old-3',
    );
    s.store.recordRoute(
      {
        id: crypto.randomUUID(),
        botId,
        messageId: asked.id,
        sessionId: null,
        mode: 'asked',
        by: 'orchestrator',
        evidence: 'invalid',
        choices: [{ to: 'new', title: 'New session' }],
      },
      new Date(start + 2).toISOString(),
    );
    const now = new Date(start + 60_000);
    expect(
      await resumeUnfinishedTurns(s.deps(), now, undefined, undefined, (id, messageId) =>
        s.dispatcher.owns(id, messageId),
      ),
    ).toBe(0);
    expect(await s.dispatcher.resume(now)).toBe(1);
    await until(() => idle(s, 'Fix CI') && s.model.turns.length === 1);
    expect(s.model.turns[0]?.messages.map((row) => row.content)).toEqual([
      'fix CI',
      'Message sent from: unknown origin\n\nand the cache',
    ]);
    const reply = s.store.getChatRequest(botId, 'old-2')?.replyId;
    expect(reply).not.toBeNull();
    expect(s.store.getChatRequest(botId, 'old-1')).toMatchObject({
      finished: true,
      replyId: reply,
    });
    expect(s.store.getChatRequest(botId, 'old-3')).toMatchObject({ finished: false });
    expect(s.dispatcher.list(botId).choices).toHaveLength(1);
    expect(await s.dispatcher.resume(new Date(start + 120_000))).toBe(0);
  });

  it('never runs two turns in one session, when a reply to it was stored and never routed', async () => {
    const s = await setup({ orchestrates: () => true });
    const session = s.store.openSession(
      { id: crypto.randomUUID(), botId, kind: 'worker', title: 'Fix CI', intent: '' },
      new Date(start).toISOString(),
    );
    s.store.setSessionState(session.id, 'running', new Date(start).toISOString());
    const row = (content: string, replyToId: string | null = null) => ({
      id: crypto.randomUUID(),
      botId,
      role: 'user' as const,
      content,
      createdAt: new Date(start + 1).toISOString(),
      sourceDeviceId: null,
      screenshotId: null,
      replyToId,
    });
    const first = withSession(s.store, botId, session.id).appendRequestMessage(
      row('fix CI deaf hold:ci'),
      'cut-1',
    );
    s.store.appendRequestMessage(row('and bump the cache', first.id), 'cut-2');
    expect(await s.dispatcher.resume(new Date(start + 60_000))).toBe(2);
    await until(() => s.model.turns.length === 2 && s.model.holding('ci'));
    expect(s.model.turns[0]?.signal?.aborted).toBe(true);
    expect(s.turns.list(botId)).toHaveLength(1);
    expect(s.dispatcher.list(botId).queued).toBeUndefined();
    expect(s.dispatcher.closeByOwner(botId, session.id)).toBe(false);
    s.model.release('ci');
    await until(() => idle(s, 'Fix CI'));
    expect(s.model.turns).toHaveLength(2);
    expect(s.rows(session.id).map((row) => row.split('\n')[0])).toEqual([
      'user: fix CI deaf hold:ci',
      'user: and bump the cache',
      'assistant: Done: Replying to my message:',
    ]);
    expect(s.store.getChatRequest(botId, 'cut-2')).toMatchObject({ finished: true });
  });

  it('routes a message the gateway stored and never routed, instead of a plain turn', async () => {
    const s = await setup({ orchestrates: () => true });
    const stored = s.store.appendRequestMessage(
      {
        id: crypto.randomUUID(),
        botId,
        role: 'user',
        content: 'fix CI on #229',
        createdAt: new Date(start + 1).toISOString(),
        sourceDeviceId: null,
        screenshotId: null,
      },
      'cut-1',
    );
    const now = new Date(start + 60_000);
    expect(s.dispatcher.owns(botId, stored.id)).toBe(true);
    expect(
      await resumeUnfinishedTurns(s.deps(), now, undefined, undefined, (id, messageId) =>
        s.dispatcher.owns(id, messageId),
      ),
    ).toBe(0);
    expect(await s.dispatcher.resume(now)).toBe(1);
    await until(() => idle(s, 'fix CI on #229'));
    const session = s.session('fix CI on #229');
    expect(s.rows(session.id)).toEqual(['user: fix CI on #229', 'assistant: Done: fix CI on #229']);
    expect(s.model.turns[0]?.warmKey).toBe(`${botId}:${session.id}`);
    expect(s.store.getChatRequest(botId, 'cut-1')).toMatchObject({ finished: true });
    const command = s.store.appendRequestMessage(
      {
        id: crypto.randomUUID(),
        botId,
        role: 'user',
        content: '/do write_file notes.txt hello',
        createdAt: new Date(start + 2).toISOString(),
        sourceDeviceId: null,
        screenshotId: null,
      },
      'cut-2',
    );
    expect(s.dispatcher.owns(botId, command.id)).toBe(false);
  });
});

describe('a store that tags rows', () => {
  it('tags only the rows of its own golem that carry no session yet', async () => {
    const s = await setup();
    const other = '11111111-2222-4333-8444-555555555555';
    s.store.createBot({ id: other, name: 'Scribe', createdAt: new Date(start).toISOString() });
    const tagged = withSession(s.store, botId, 'session-a');
    const row = (bot: string, sessionId?: string): ChatMessage => ({
      id: crypto.randomUUID(),
      botId: bot,
      role: 'assistant',
      content: 'x',
      createdAt: new Date(start).toISOString(),
      sourceDeviceId: null,
      screenshotId: null,
      ...(sessionId === undefined ? {} : { sessionId }),
    });
    expect(tagged.appendMessage(row(botId)).sessionId).toBe('session-a');
    expect(tagged.appendMessage(row(other)).sessionId).toBeUndefined();
    expect(tagged.appendMessage(row(botId, 'session-b')).sessionId).toBe('session-b');
    expect(tagged.appendRequestMessage(row(botId), 'r-1').sessionId).toBe('session-a');
    expect(tagged.listMessages(botId)).toHaveLength(3);
  });
});

describe('the place open beside the companion', () => {
  async function companion() {
    const s = await setup();
    s.store.writeSettings({ companionId: botId });
    const sourceDeviceId = s.store.ensureHostDevice(new Date(start).toISOString()).id;
    const board = (name: string): Place => {
      const id = crypto.randomUUID();
      s.store.createBoard(
        { id, name, description: '', context: '', autoRun: false },
        new Date(start).toISOString(),
      );
      return { kind: 'boards', id };
    };
    return { s, sourceDeviceId, garden: board('Garden'), house: board('House') };
  }

  it('keeps the board and masks secrets before shortening a resumed call preview', async () => {
    const { s, sourceDeviceId, garden } = await companion();
    const value = 'private-test-value-across-the-cutoff';
    s.store.saveSecret('KEY', { value, botIds: [botId] }, new Date(start).toISOString());
    const turns: { boardId?: string; label: string }[] = [];
    s.turns.onWorking((_id, working, active) => {
      if (working) turns.push(...active);
    });
    await s.send('Private details', {
      sourceDeviceId,
      viewing: garden,
      voiceCallId: crypto.randomUUID(),
    });
    await until(() => !s.turns.has(botId));
    const prefix = 'Check the following configuration using ';
    await s.send(prefix + value, {
      sourceDeviceId,
      viewing: garden,
      explicit: s.session('Voice call').id,
    });
    await until(() => !s.turns.has(botId));
    expect(turns).toMatchObject([
      { boardId: garden.id, label: 'Voice call' },
      { boardId: garden.id, label: prefix + '{{secrets.KEY}}' },
    ]);
  });

  it('keeps board IDs on turns and replies even when two boards share a session', async () => {
    const { s, sourceDeviceId, garden, house } = await companion();
    await s.send('Start hold:first', { sourceDeviceId, viewing: garden });
    const explicit = s.store.listSessions(botId)[0]?.id;
    await until(() => s.model.holding('first'));
    expect(s.turns.list(botId)[0]?.boardId).toBe(garden.id);
    s.model.release('first');
    await until(() => s.dispatcher.working(botId) === 0);
    await s.send('Check the roof', { sourceDeviceId, explicit, viewing: house });
    await until(() => s.dispatcher.working(botId) === 0);
    expect(s.store.listMessages(botId)?.map((message) => message.boardId)).toEqual([
      garden.id,
      garden.id,
      house.id,
      house.id,
    ]);
  });

  it('stays the one of each message across successive interruptions', async () => {
    const { s, sourceDeviceId, garden, house } = await companion();
    await s.send('Start deaf hold:first', { sourceDeviceId });
    await until(() => s.model.holding('first'));
    const explicit = s.store.listSessions(botId)[0]?.id;
    await s.send('Close this one deaf hold:garden', { sourceDeviceId, explicit, viewing: garden });
    await until(() => s.model.holding('garden'));
    await s.send('And close its first card deaf hold:card', {
      sourceDeviceId,
      explicit,
      viewing: garden,
    });
    await until(() => s.model.holding('card'));
    await s.send('What is late here?', { sourceDeviceId, explicit, viewing: house });
    s.model.release('first');
    await until(() => s.dispatcher.working(botId) === 0);

    const context = JSON.stringify(s.model.turns.at(-1));
    expect(s.model.turns).toHaveLength(4);
    expect(context).toMatch(/has this open beside you while they write.*House/);
    expect(context).toMatch(/Message: Close this one.*Message: And close its first card.*Garden/);
  });

  it('is said with a message that joins the work under way', async () => {
    const { s, sourceDeviceId, garden } = await companion();
    await s.send('Start hold:first', { sourceDeviceId });
    await until(() => s.model.holding('first'));
    const explicit = s.store.listSessions(botId)[0]?.id;
    await s.send('Close this one', { sourceDeviceId, explicit, viewing: garden });
    await until(() => s.model.heard.length === 1);
    expect(s.turns.list(botId)[0]).toMatchObject({ boardId: garden.id, label: 'Close this one' });
    s.model.release('first');
    await until(() => s.dispatcher.working(botId) === 0);

    expect(s.model.heard[0]).toContain('Garden');
    expect(s.model.heard[0]).toContain('Close this one');
    expect(s.store.listMessages(botId)?.at(-1)?.boardId).toBe(garden.id);
  });
});
