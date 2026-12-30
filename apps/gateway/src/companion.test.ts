import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  chefGolemId,
  companionCrew,
  companionPresetsSchema,
  companionResultsSchema,
  defaultSculpt,
  parseCompanionAnswer,
  parseServerSettings,
} from '@fauve/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createBotsMcp } from './bots-mcp.js';
import { runChatTurn, type ChatTurnDeps } from './chat-turn.js';
import { awakenCompanion, companionOf, throughCompanion } from './companion.js';
import type { ModelProvider, ModelTurn } from './echo-provider.js';
import type { PushNote } from './push.js';
import { runRoutine } from './routines.js';
import { createGatewayServer, gatewayTurnDeps, type GatewayHttpOptions } from './server.js';
import { openBotStore, type BotStore } from './store.js';

const at = '2026-12-23T08:00:00.000Z';
const inbox = { id: '11111111-2222-4333-8444-555555555555', name: 'Inbox Watch', createdAt: at };
const look = {
  shape: 'round',
  color: '#b08a72',
  moss: '#6f9e3a',
  eyes: '#ff9a3c',
  sprout: 'leaf',
  sculpt: { ...defaultSculpt, stone: 'marble' },
} as const;
const cleanup: (() => Promise<void> | void)[] = [];

afterEach(async () => {
  for (const undo of cleanup.splice(0).reverse()) {
    await undo();
  }
});

async function freshStore(): Promise<{ store: BotStore; dir: string }> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-companion-'));
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  cleanup.push(
    () => rm(dir, { recursive: true, force: true }),
    () => store.close(),
  );
  store.createBot({ id: chefGolemId, name: 'Chef des Golems', createdAt: at });
  store.createBot(inbox);
  return { store, dir };
}

function answering(
  answer: (turn: ModelTurn) => string | Promise<string>,
  heard: ModelTurn[] = [],
): ModelProvider {
  return {
    id: 'openai-compatible',
    async *complete(turn: ModelTurn) {
      heard.push(turn);
      yield await answer(turn);
    },
  };
}

async function start(provider: ModelProvider, extra: Partial<GatewayHttpOptions> = {}) {
  const { store, dir } = await freshStore();
  const pushed: PushNote[] = [];
  const server = createGatewayServer({
    store,
    provider,
    corsOrigin: 'http://localhost:4200',
    ids: () => crypto.randomUUID(),
    clock: () => new Date(at),
    now: () => new Date(at),
    rateLimitMax: 500,
    rateLimitWindowMs: 10_000,
    bodyLimitBytes: 64 * 1024,
    sandboxRoot: path.join(dir, 'sandbox'),
    workspaceRoot: path.join(dir, 'workspace'),
    sharedRoot: path.join(dir, 'shared'),
    attachmentsRoot: path.join(dir, 'attachments'),
    screenshotsRoot: path.join(dir, 'screenshots'),
    notify: (note) => pushed.push(note),
    log: () => undefined,
    ...extra,
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  cleanup.push(
    () =>
      new Promise<void>((resolve) => {
        (server as Server).closeAllConnections();
        server.close(() => resolve());
      }),
  );
  const address = server.address();
  const port = typeof address === 'object' && address !== null ? address.port : 0;
  const send = (method: string, route: string, body?: unknown) =>
    fetch(`http://127.0.0.1:${port}${route}`, {
      method,
      ...(body === undefined
        ? {}
        : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    });
  const deps = gatewayTurnDeps(server);
  if (deps === null) {
    throw new Error('the server gave no turn dependencies');
  }
  return { store, pushed, send, deps };
}

function awaken(store: BotStore, crew = false): void {
  awakenCompanion(
    store,
    { name: 'Moss', appearance: look, manner: 'Direct and brief', botId: chefGolemId, crew },
    () => crypto.randomUUID(),
    new Date(at),
  );
}

async function heardBy(store: BotStore, botId: string, extra: object = {}): Promise<string> {
  const heard: ModelTurn[] = [];
  const deps: ChatTurnDeps = {
    store,
    provider: answering(() => 'Fine.', heard),
    ids: () => crypto.randomUUID(),
    clock: () => new Date(at),
    log: () => undefined,
  };
  for await (const _event of runChatTurn(deps, {
    botId,
    content: 'Hello',
    requestId: crypto.randomUUID(),
    ...extra,
  })) {
    // Run the turn to its end.
  }
  return heard[0]?.context ?? '';
}

describe('companion presets', () => {
  const route = '/v1/companion/presets';
  const day = { label: 'Day', name: 'Jeff', appearance: look, manner: 'Warm' };
  const night = { ...day, label: 'Night', appearance: { ...look, eyes: '#7fb2ff' }, manner: null };

  it('keeps outfits separate from the live companion and from one another', async () => {
    const { store, send } = await start(answering(() => 'ok'));
    awaken(store);
    const before = companionOf(store);
    expect(await (await send('GET', route)).json()).toEqual({ presets: [] });
    expect((await send('POST', route, day)).status).toBe(201);
    const { presets } = companionPresetsSchema.parse(
      await (await send('POST', route, night)).json(),
    );
    expect(presets).toMatchObject([night, day]);
    expect((await send('POST', route, { ...night, label: ' day ' })).status).toBe(409);
    expect((await send('POST', route, { ...day, crew: true })).status).toBe(400);
    expect((await send('POST', route, { ...day, label: '  ' })).status).toBe(400);
    expect((await send('POST', route, { ...night, appearance: {} })).status).toBe(400);
    expect(await (await send('GET', route)).json()).toEqual({ presets });
    expect(companionOf(store)).toEqual(before);
    expect(store.readSettings().companionManner).toBe('Direct and brief');

    const { name, appearance, manner, id } = presets[0]!;
    const changed = await send('POST', '/v1/companion', {
      name,
      appearance,
      manner,
      botId: chefGolemId,
      crew: false,
    });
    expect(changed.status).toBe(200);
    expect(await (await send('DELETE', route + '/' + id)).json()).toEqual({
      presets: [presets[1]],
    });
    expect(companionOf(store)).toMatchObject({ id: chefGolemId, name, appearance });
    expect(store.readSettings().companionManner).toBeNull();
  });

  it('keeps the name, custom manner and sculpt after a restart', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-presets-'));
    cleanup.push(() => rm(dir, { recursive: true, force: true }));
    const file = path.join(dir, 'fauve.sqlite');
    const store = openBotStore(file);
    const saved = { ...day, id: crypto.randomUUID(), manner: 'Use examples about plants.' };
    store.companionPresets.add(saved);
    store.close();
    const reopened = openBotStore(file);
    cleanup.push(() => reopened.close());
    expect(reopened.companionPresets.list()).toEqual([saved]);
  });
});

describe('awakening a companion', () => {
  it('gives the coordinator its new identity, keeps its chat and adds the crew once', async () => {
    const { store, send } = await start(answering(() => 'ok'));
    store.appendMessage({
      id: crypto.randomUUID(),
      botId: chefGolemId,
      role: 'user',
      content: 'My cat is called Pixel',
      createdAt: at,
      sourceDeviceId: null,
      screenshotId: null,
    });
    const request = { name: 'Moss', appearance: look, manner: 'Warm', botId: chefGolemId };

    const answer = parseCompanionAnswer(
      await (await send('POST', '/v1/companion', request)).json(),
    );

    expect(answer?.bot).toMatchObject({ id: chefGolemId, name: 'Moss', orchestration: true });
    expect(answer?.bot.appearance?.sculpt?.stone).toBe('marble');
    expect(answer?.bot.capabilities).toEqual(['bots', 'browser', 'board']);
    expect(answer?.settings).toMatchObject({
      companionId: chefGolemId,
      companionManner: 'Warm',
    });
    expect(answer?.added).toHaveLength(companionCrew.length);
    expect(store.listMessages(chefGolemId)).toHaveLength(1);
    const golems = store.listBots().length;

    const again = parseCompanionAnswer(await (await send('POST', '/v1/companion', request)).json());

    expect(again?.added).toEqual([]);
    expect(store.listBots()).toHaveLength(golems);
  });

  it('changes the look of the companion without giving back a tool the owner took away', async () => {
    const { store, send } = await start(answering(() => 'ok'));
    awaken(store);
    store.updateBot(chefGolemId, {
      capabilities: ['bots'],
      orchestration: false,
      description: 'Mine',
    });

    const answer = await send('POST', '/v1/companion', {
      name: 'Pebble',
      appearance: { ...look, color: '#9c8f86' },
      botId: chefGolemId,
      crew: false,
    });

    expect(answer.status).toBe(200);
    expect(store.getBot(chefGolemId)).toMatchObject({
      name: 'Pebble',
      appearance: { color: '#9c8f86' },
      capabilities: ['bots'],
      orchestration: false,
      description: 'Mine',
    });
  });

  it('makes a new golem when none is named, and refuses one that is gone', async () => {
    const { store, send } = await start(answering(() => 'ok'));

    const made = parseCompanionAnswer(
      await (await send('POST', '/v1/companion', { name: 'Moss', appearance: look })).json(),
    );
    const refused = await send('POST', '/v1/companion', {
      name: 'Moss',
      appearance: look,
      botId: crypto.randomUUID(),
    });

    expect(made?.bot.id).not.toBe(chefGolemId);
    expect(store.getBot(chefGolemId)?.name).toBe('Chef des Golems');
    expect(refused.status).toBe(400);
    expect(store.readSettings().companionId).toBe(made?.bot.id);
  });

  it('goes back to the golem list, and forgets a companion that was deleted', async () => {
    const { store, send } = await start(answering(() => 'ok'));
    awaken(store);
    const settings = async () => {
      const read = parseServerSettings(await (await send('GET', '/v1/settings')).json());
      return read.success ? read.data.companionId : 'invalid';
    };

    expect(await settings()).toBe(chefGolemId);
    expect((await send('PATCH', '/v1/settings', { companionId: null })).status).toBe(200);
    expect(await settings()).toBeNull();
    expect((await send('PATCH', '/v1/settings', { companionId: chefGolemId })).status).toBe(200);
    expect((await send('PATCH', '/v1/settings', { companionId: crypto.randomUUID() })).status).toBe(
      400,
    );
    store.deleteBot(chefGolemId);
    expect(await settings()).toBeNull();
  });
});

describe('what each golem hears', () => {
  it('tells the companion it is the only one the owner talks to, in the manner they chose', async () => {
    const { store } = await freshStore();
    expect(await heardBy(store, chefGolemId)).not.toContain("the owner's companion agent");

    awaken(store);
    const context = await heardBy(store, chefGolemId);

    expect(context).toContain("You are the owner's companion agent");
    expect(context).toContain('"Direct and brief"');
    expect(context).toContain('CREATE BOT: {');
    expect(await heardBy(store, chefGolemId, { news: true })).not.toContain('CREATE BOT: {');
    expect(context).toContain('that one sentence is your complete answer for the turn');
    expect(context).toContain('never do the same work yourself');
  });

  it('tells the crew who reads its work, but not while the owner writes to it', async () => {
    const { store } = await freshStore();
    awaken(store);

    expect(await heardBy(store, inbox.id)).not.toContain('The owner talks only with');
    expect(await heardBy(store, inbox.id, { askedBy: 'Moss' })).toContain(
      'The owner talks only with Moss',
    );
  });

  it.each([
    ['a golem answering in a channel', inbox.id, { channel: {} }],
    ['a golem answering a reaction', inbox.id, { reaction: true, quiet: true }],
    ['the companion itself, asked by another golem', chefGolemId, { askedBy: 'Inbox Watch' }],
  ])('does not say that the owner reads elsewhere to %s', async (_who, botId, extra) => {
    const { store } = await freshStore();
    awaken(store);

    expect(await heardBy(store, botId, extra)).not.toContain('The owner talks only with');
  });
});

describe('news from the crew', () => {
  const routine = {
    id: '22222222-2222-4333-8444-555555555555',
    botId: inbox.id,
    name: 'Morning mail',
    kind: 'cron' as const,
    schedule: '0 8 * * *',
    prompt: 'Check the inbox',
    quiet: true,
    createdAt: at,
    nextRunAt: null,
  };

  type Running = Awaited<ReturnType<typeof start>>;

  it('delivers the original brief and files across writes, even when the companion says nothing', async () => {
    const { store, send, deps } = await start({
      id: 'echo',
      async *complete(turn) {
        if (turn.botId === chefGolemId) {
          yield 'NO_REPLY';
          return;
        }
        yield 'The first meeting is at ten.\nATTACH: {"path":"brief.mp3","shared":true}';
        yield { kind: 'status', text: 'Checking mail' };
        yield 'There are no urgent messages.';
      },
    });
    awaken(store);
    const root = deps().sharedRoot!;
    await mkdir(root, { recursive: true });
    await writeFile(path.join(root, 'brief.mp3'), 'file bytes');
    const saved = store.insertRoutine({ ...routine, quiet: false });
    const read = async () =>
      companionResultsSchema.parse(await (await send('GET', '/v1/companion/results')).json())
        .results;
    expect(await read()).toEqual([]);
    await runRoutine(deps(), saved);
    const results = await read();
    expect(results).toMatchObject([
      {
        name: routine.name,
        golem: inbox.name,
        botId: inbox.id,
        output: 'The first meeting is at ten.\n\nThere are no urgent messages.',
        attachments: [{ name: 'brief.mp3' }],
      },
    ]);
    const file = results[0]!.attachments[0]!;
    const response = await send('GET', `/v1/attachments/${file.id}?token=${file.token}`);
    expect(await response.text()).toBe('file bytes');
    expect(JSON.stringify(results)).not.toContain(routine.prompt);
    store.deleteRoutine(saved.id);
    expect(await read()).toEqual([]);
  });

  it('shows the latest kept result per routine, even after a silent check or failure', async () => {
    const { store, send } = await start(answering(() => 'ok'));
    const first = store.insertRoutine(routine);
    const second = store.insertRoutine({
      ...routine,
      id: crypto.randomUUID(),
      name: 'Weekly',
      botId: chefGolemId,
    });
    const run = (
      saved: typeof first,
      output: string,
      state: 'kept' | 'quiet' | 'failed',
      date = at,
    ) => {
      const id = crypto.randomUUID();
      store.startRoutineRun({ id, routineId: saved.id, botId: saved.botId, startedAt: date });
      store.finishRoutineRun(id, state, output, date);
    };
    run(first, 'Earlier', 'kept');
    run(first, 'Your parcel has arrived.', 'kept');
    run(first, 'Checked. NO_REPLY', 'quiet');
    run(first, 'Error', 'failed');
    run(first, ' \n ', 'kept');
    run(first, 'NO_REPLY', 'kept');
    run(second, 'Last month', 'kept', '2026-11-20T08:00:00.000Z');
    const read = async () =>
      companionResultsSchema.parse(await (await send('GET', '/v1/companion/results')).json())
        .results;
    expect(await read()).toMatchObject([{ output: 'Your parcel has arrived.', attachments: [] }]);
    run(second, 'This week', 'kept');
    expect((await read()).map((row) => row.name)).toEqual(['Weekly', 'Morning mail']);
    const memberId = crypto.randomUUID();
    store.createMember({ id: memberId, name: 'Ana', createdAt: at });
    store.updateMember(memberId, { golemIds: [inbox.id] });
    expect((await read()).map((row) => row.name)).toEqual(['Weekly']);
  });

  it('marks a private delivery read without resurfacing a previous run or hiding the next', async () => {
    const { store, send } = await start(answering(() => 'ok'));
    store.insertRoutine(routine);
    const deliver = (output: string, date = at) => {
      const id = crypto.randomUUID();
      store.startRoutineRun({ id, routineId: routine.id, botId: inbox.id, startedAt: date });
      store.finishRoutineRun(id, 'kept', output, date);
      return id;
    };
    const mark = (id: string) => send('PUT', `/v1/companion/results/${id}/read`);
    const list = async () =>
      companionResultsSchema.parse(await (await send('GET', '/v1/companion/results')).json());
    expect((await mark(deliver('Old', '2026-11-20T08:00:00.000Z'))).status).toBe(404);
    expect((await mark(deliver('NO_REPLY'))).status).toBe(404);
    deliver('Earlier');
    const id = deliver('Today');
    expect((await mark(id)).status).toBe(200);
    expect((await mark(id)).status).toBe(200);
    expect(await list()).toMatchObject({ results: [], read: [{ id, output: 'Today' }] });
    const next = deliver('Later');
    expect(await list()).toMatchObject({ results: [{ id: next }], read: [{ id }] });
    const memberId = crypto.randomUUID();
    store.createMember({ id: memberId, name: 'Ana', createdAt: at });
    store.updateMember(memberId, { golemIds: [inbox.id] });
    expect((await mark(next)).status).toBe(404);
    expect(await list()).toEqual({ results: [], read: [] });
  });

  it('moves exact deliveries together and keeps explicitly unread history across refreshes', async () => {
    const { store, send } = await start(answering(() => 'ok'));
    store.insertRoutine(routine);
    const deliver = (output: string) => {
      const id = crypto.randomUUID();
      store.startRoutineRun({ id, routineId: routine.id, botId: inbox.id, startedAt: at });
      store.finishRoutineRun(id, 'kept', output, at);
      return id;
    };
    const mark = (ids: string[], read: boolean) =>
      send('PUT', '/v1/companion/results/read', { ids, read });
    const list = async () =>
      companionResultsSchema.parse(await (await send('GET', '/v1/companion/results')).json());
    const first = deliver('First');
    expect((await mark([first], true)).status).toBe(200);
    const second = deliver('Second');
    expect((await mark([second, crypto.randomUUID()], true)).status).toBe(404);
    expect(await list()).toMatchObject({ results: [{ id: second }], read: [{ id: first }] });
    await mark([second], true);
    const third = deliver('Third');
    expect((await mark([first, second], false)).status).toBe(200);
    const restored = await list();
    expect(restored.results.map((item) => item.id).sort()).toEqual([first, second, third].sort());
    expect(restored.read).toEqual([]);
    await mark([second, first], true);
    expect(await list()).toMatchObject({
      results: [{ id: third }],
      read: [{ id: second }, { id: first }],
    });
    for (const ids of [
      [],
      [first, first],
      ['invalid'],
      Array.from({ length: 25 }, () => crypto.randomUUID()),
    ]) {
      expect((await mark(ids, false)).status).toBe(400);
    }
    const memberId = crypto.randomUUID();
    store.createMember({ id: memberId, name: 'Ana', createdAt: at });
    store.updateMember(memberId, { golemIds: [inbox.id] });
    expect((await mark([first], false)).status).toBe(404);
  });

  it('finds an older audio reply only when the routine, time and text identify one message', async () => {
    const { store } = await freshStore();
    store.insertRoutine(routine);
    const id = crypto.randomUUID();
    const content = 'Your brief.';
    store.startRoutineRun({ id, routineId: routine.id, botId: inbox.id, startedAt: at });
    store.finishRoutineRun(id, 'kept', content, at);
    const file = {
      id: crypto.randomUUID(),
      token: 'a'.repeat(32),
      name: 'brief.mp3',
      size: 12,
      kind: 'file' as const,
    };
    const add = (origin?: 'routine') =>
      store.appendMessage({
        id: crypto.randomUUID(),
        role: 'assistant',
        botId: inbox.id,
        content,
        createdAt: at,
        sourceDeviceId: null,
        screenshotId: null,
        attachments: [file],
        ...(origin ? { origin } : {}),
      });
    add();
    expect(store.companionResults(at)[0]?.attachments).toEqual([]);
    add('routine');
    expect(store.companionResults(at)[0]?.attachments).toEqual([file]);
    add('routine');
    expect(store.companionResults(at)[0]?.attachments).toEqual([]);
  });

  async function morning(
    companionSays: string | (() => string),
    before: (running: Running) => void = () => undefined,
    golemSays: () => string = () => 'Your parcel is ready.',
  ) {
    const heard: ModelTurn[] = [];
    const running = await start(
      answering((turn) => {
        const news = JSON.stringify(turn.messages.at(-1)).includes('news from Inbox Watch');
        if (!news) {
          return golemSays();
        }
        return typeof companionSays === 'string' ? companionSays : companionSays();
      }, heard),
    );
    awaken(running.store);
    before(running);
    running.store.insertRoutine(routine);
    const saved = running.store.getRoutine(routine.id);
    if (saved === null) {
      throw new Error('the routine was not saved');
    }
    await runRoutine(running.deps(), saved);
    return { ...running, heard };
  }

  it('reaches the owner through the companion, in its words and under its name', async () => {
    const { store, pushed } = await morning('Your parcel is waiting for you.');

    await expect.poll(() => pushed.length).toBe(1);
    expect(pushed[0]).toMatchObject({
      title: 'Moss',
      body: 'Your parcel is waiting for you.',
      botId: chefGolemId,
    });
    expect(store.listMessages(chefGolemId)?.map((row) => row.content)).toEqual([
      'Your parcel is waiting for you.',
    ]);
  });

  it('stays quiet when the companion finds it not worth an interruption', async () => {
    const { store, pushed, heard } = await morning('NO_REPLY');

    await expect.poll(() => heard.length).toBe(2);
    await expect.poll(() => store.listMessages(chefGolemId)?.length).toBe(0);
    expect(pushed).toEqual([]);
  });

  it('tells the companion which routine failed', async () => {
    const { heard } = await morning('Your mail check failed.', undefined, () => {
      throw new Error('mailbox down');
    });

    await expect
      .poll(() => JSON.stringify(heard.at(-1)?.messages.at(-1)))
      .toContain('Morning mail failed');
  });

  it('sends the original notification when the companion cannot tell it', async () => {
    const { store, pushed } = await morning(() => {
      throw new Error('model down');
    });

    await expect.poll(() => pushed.length, { timeout: 8000 }).toBe(1);
    expect(pushed[0]).toEqual({
      title: 'Morning mail',
      body: 'Your parcel is ready.',
      botId: inbox.id,
      event: { kind: 'reply', asked: true },
    });
    expect(store.listMessages(chefGolemId)).toEqual([]);
  });

  it('changes no board, whatever the news makes the companion write', async () => {
    const card = (title: string) =>
      `CARD CREATE: ${JSON.stringify({ project: 'Work', title, task: 'x', column: 'todo' })}`;
    const { store, pushed } = await morning(`A mail came.\n${card('Injected')}`, ({ store }) => {
      store.createBoard(
        { id: 'work', name: 'Work', description: '', context: '', autoRun: false },
        at,
      );
    });

    await expect.poll(() => pushed.length).toBe(1);
    expect(store.getBoard('work')?.cards).toEqual([]);
  });

  it('opens the card the news is about', async () => {
    const { store, pushed, deps } = await start(answering(() => 'The login fix is in review.'));
    awaken(store);
    const target = { kind: 'card', boardId: 'board', cardId: 'card' } as const;

    deps().notify?.({
      title: 'Fix the login is in review',
      body: 'Done',
      botId: inbox.id,
      event: { kind: 'reply', asked: true },
      target,
    });

    await expect.poll(() => pushed).toMatchObject([{ botId: chefGolemId, target }]);
  });

  it('asks once for the OK a golem needs while it works for the companion', async () => {
    const botsMcp = createBotsMcp('http://127.0.0.1:0');
    const provider: ModelProvider = {
      id: 'acp',
      async *complete(turn) {
        if (turn.botId === inbox.id) {
          yield 'Done.\nREMEMBER: the owner likes blue';
          return;
        }
        if (String(turn.messages.at(-1)?.content).includes('please')) {
          await botsMcp.answer(
            chefGolemId,
            {
              jsonrpc: '2.0',
              id: 1,
              method: 'tools/call',
              params: { name: 'ask_bot', arguments: { bot: inbox.name, message: 'Sort the mail' } },
            },
            turn.botsMcp?.url.split('/').at(-1),
          );
        }
        yield 'On it.';
      },
    };
    const { store, pushed, deps } = await start(provider, { botsMcp });
    awaken(store);
    store.writeSettings({ autonomous: false });

    for await (const _event of runChatTurn(deps(), {
      botId: chefGolemId,
      content: 'Sort my mail please',
      requestId: crypto.randomUUID(),
    })) {
      // Run the turn to its end.
    }

    const cards = () => pushed.filter((note) => note.title === 'Moss needs your OK');
    await expect.poll(() => cards().length).toBeGreaterThan(0);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(cards()).toHaveLength(1);
  });

  it('gives waiting news back to its golem when the role ends first', async () => {
    let free = (): void => undefined;
    const busy = new Promise<string>((resolve) => {
      free = () => resolve('Told.');
    });
    const { store, pushed, deps } = await start(answering(() => busy));
    awaken(store);
    const news = (body: string) =>
      ({
        title: 'Inbox Watch',
        body,
        botId: inbox.id,
        event: { kind: 'reply', asked: true },
      }) as const;

    deps().notify?.(news('The first mail'));
    deps().notify?.(news('A private mail'));
    store.writeSettings({ companionId: null });
    free();

    await expect.poll(() => pushed.map((note) => note.body)).toEqual(['Told.', 'A private mail']);
    expect(pushed[1]).toEqual(news('A private mail'));
  });

  it('never goes to a golem that a member can read', async () => {
    const { store, send } = await start(answering(() => 'ok'));
    awaken(store);
    const made = await (await send('POST', '/v1/members', { name: 'Ana' })).json();
    const share = (golemIds: readonly string[]) =>
      send('PATCH', `/v1/members/${made.id}`, { golemIds, acknowledgeHostAccess: true });

    expect((await share([chefGolemId])).status).toBe(400);
    store.writeSettings({ companionId: null });
    expect((await share([chefGolemId])).status).toBe(200);
    store.writeSettings({ companionId: chefGolemId });

    const pushed: PushNote[] = [];
    const relayed: string[] = [];
    const note = { title: 'Mail', body: 'Private', botId: inbox.id } as const;
    throughCompanion(
      store,
      (sent) => pushed.push(sent),
      (_companion, _note, from) => relayed.push(from),
    )({ ...note, event: { kind: 'reply', asked: true } });

    expect(companionOf(store)).toBeNull();
    expect(relayed).toEqual([]);
    expect(pushed).toMatchObject([note]);
  });

  it('pushes a card at once under the companion’s name, and leaves the owner’s own places alone', async () => {
    const { store } = await freshStore();
    awaken(store);
    const pushed: PushNote[] = [];
    const relayed: string[] = [];
    const notify = throughCompanion(
      store,
      (note) => pushed.push(note),
      (_companion, _note, from) => relayed.push(from),
    );
    const note = { title: 'Inbox Watch asks to send', body: 'Open', botId: inbox.id } as const;

    notify({ ...note, event: { kind: 'attention' }, card: true });
    notify({ ...note, event: { kind: 'reply', asked: true }, direct: true });
    notify({
      ...note,
      event: { kind: 'reply', asked: true },
      target: { kind: 'channel', channelId: 'plans' },
    });
    notify({ ...note, event: { kind: 'reply', asked: true } });

    expect(pushed.map(({ title, botId }) => [title, botId])).toEqual([
      ['Moss needs your OK', chefGolemId],
      ['Inbox Watch asks to send', inbox.id],
      ['Inbox Watch asks to send', inbox.id],
    ]);
    expect(relayed).toEqual(['Inbox Watch']);

    store.updateBot(inbox.id, { notificationLevel: 'none' });
    notify({ ...note, event: { kind: 'attention' }, card: true });
    notify({ ...note, event: { kind: 'reply', asked: true } });

    expect(pushed).toHaveLength(3);
    expect(relayed).toHaveLength(1);
  });
});
