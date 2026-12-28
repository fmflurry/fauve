import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  consumeSseBuffer,
  parseBotStreamEvent,
  pluginSample,
  type BotStreamEvent,
  type Place,
} from '@fauve/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { isOwnCompanionTool } from './acp-provider.js';
import { createCompanionMcp } from './companion-mcp.js';
import type { HttpMcpServer } from './browser-mcp.js';
import type { ChatTurnDeps } from './chat-turn.js';
import type { ModelProvider, ModelTurn } from './echo-provider.js';
import { createPluginsMcp } from './plugins-mcp.js';
import { createGatewayServer, gatewayTurnDeps } from './server.js';
import { createStage } from './stage.js';
import { openBotStore } from './store.js';

const at = '2026-12-23T08:00:00.000Z';
const moss = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';
const builder = '11111111-2222-4333-8444-555555555555';
const writer = '22222222-2222-4333-8444-555555555555';
const cleanup: (() => Promise<void> | void)[] = [];

afterEach(async () => {
  for (const undo of cleanup.splice(0).reverse()) {
    await undo();
  }
});

type Answer = { readonly text: string; readonly failed: boolean };

/** A gateway whose companion runs `act` with its tools, over HTTP, during a real chat turn. */
async function start(
  act: (tools: { call(name: string, args?: object): Promise<Answer>; names: string[] }) => unknown,
  crew: () => Promise<void> = async () => undefined,
  providerId: ModelProvider['id'] = 'acp',
) {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-companion-mcp-'));
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  store.createBot({ id: moss, name: 'Moss', createdAt: at, capabilities: ['bots', 'board'] });
  store.createBot({ id: builder, name: 'Builder', createdAt: at });
  store.createBot({ id: writer, name: 'Writer', createdAt: at });
  store.writeSettings({ companionId: moss });
  const turns: ModelTurn[] = [];
  const provider: ModelProvider = {
    id: providerId,
    async *complete(turn: ModelTurn) {
      turns.push(turn);
      if (turn.companionMcp !== undefined) {
        const names = await listTools(turn.companionMcp);
        await act({ names, call: (name, args = {}) => callTool(turn.companionMcp, name, args) });
      } else {
        await crew();
      }
      yield 'Done.';
    },
  };
  const stage = createStage();
  let deps: (() => ChatTurnDeps) | null = null;
  let port = 0;
  const server = createGatewayServer({
    store,
    provider,
    stage,
    templateCatalog: dir,
    companionMcp: {
      attach: (...given) => tools().attach(...given),
      authorized: (...given) => tools().authorized(...given),
      answer: (...given) => tools().answer(...given),
    },
    corsOrigin: 'http://localhost:4200',
    ids: () => crypto.randomUUID(),
    clock: () => new Date(),
    now: () => new Date(),
    rateLimitMax: 500,
    rateLimitWindowMs: 10_000,
    bodyLimitBytes: 64 * 1024,
    sandboxRoot: path.join(dir, 'sandbox'),
    workspaceRoot: path.join(dir, 'workspace'),
    sharedRoot: path.join(dir, 'shared'),
    attachmentsRoot: path.join(dir, 'attachments'),
    screenshotsRoot: path.join(dir, 'screenshots'),
    log: () => undefined,
  });
  let made: ReturnType<typeof createCompanionMcp> | null = null;
  const tools = () =>
    (made ??= createCompanionMcp({
      store,
      stage,
      baseUrl: `http://127.0.0.1:${port}`,
      ids: () => crypto.randomUUID(),
      now: () => new Date(),
      work: () => deps?.() ?? null,
    }));
  deps = gatewayTurnDeps(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  port = typeof address === 'object' && address !== null ? address.port : 0;
  cleanup.push(
    () => rm(dir, { recursive: true, force: true }),
    () => store.close(),
    () =>
      new Promise<void>((resolve) => {
        (server as Server).closeAllConnections();
        server.close(() => resolve());
      }),
  );
  const say = async (content: string, extra: object = {}, to = moss): Promise<string> => {
    const answer = await fetch(`http://127.0.0.1:${port}/v1/bots/${to}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content, ...extra }),
    });
    return answer.text();
  };
  return { store, turns, dir, tools, say, base: `http://127.0.0.1:${port}` };
}

async function rpc(server: HttpMcpServer | undefined, method: string, params?: object) {
  const answer = await fetch(server?.url ?? '', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...Object.fromEntries((server?.headers ?? []).map((entry) => [entry.name, entry.value])),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  return (await answer.json()) as {
    result: { tools: { name: string }[]; content: { text: string }[]; isError?: boolean };
  };
}

async function listTools(server: HttpMcpServer | undefined): Promise<string[]> {
  return (await rpc(server, 'tools/list')).result.tools.map((tool) => tool.name);
}

async function callTool(
  server: HttpMcpServer | undefined,
  name: string,
  args: object,
): Promise<Answer> {
  const { result } = await rpc(server, 'tools/call', { name, arguments: args });
  return { text: result.content[0]?.text ?? '', failed: result.isError === true };
}

async function screen(base: string, query = '?places=1'): Promise<BotStreamEvent[]> {
  const controller = new AbortController();
  cleanup.push(() => controller.abort());
  const response = await fetch(`${base}/v1/events${query}`, { signal: controller.signal });
  const received: BotStreamEvent[] = [];
  void (async () => {
    const decoder = new TextDecoder();
    let buffer = '';
    for await (const chunk of response.body ?? []) {
      buffer += decoder.decode(chunk, { stream: true });
      const frames = buffer.split('\n\n');
      buffer = frames.pop() ?? '';
      for (const frame of frames.filter((entry) => entry.startsWith('data:'))) {
        const parsed = parseBotStreamEvent(JSON.parse(frame.slice('data:'.length)));
        if (parsed.success) {
          received.push(parsed.data);
        }
      }
    }
  })().catch(() => undefined);
  return received;
}

async function until(done: () => boolean): Promise<void> {
  for (let left = 200; !done(); left -= 1) {
    if (left === 0) {
      throw new Error('it never happened');
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

const shown = (events: readonly BotStreamEvent[]): Place[] =>
  events.flatMap((event) => (event.type === 'bot.show' ? [event.place] : []));

describe('what the companion opens on screen', () => {
  it('opens a list, or one entry by its name, on the client that shows places', async () => {
    const answers: Answer[] = [];
    const { store, say, base } = await start(async ({ call }) => {
      answers.push(
        await call('show', { place: 'boards' }),
        await call('show', { place: 'boards', name: 'website' }),
        await call('show', { place: 'boards', name: 'Garden' }),
        await call('show', { place: 'settings' }),
      );
    });
    const board = store.createBoard(
      { id: crypto.randomUUID(), name: 'Website', description: '', context: '', autoRun: false },
      at,
    );
    const events = await screen(base);

    await say('Show me my boards');
    await until(() => shown(events).length === 2);

    expect(shown(events)).toEqual([
      { kind: 'boards', id: null },
      { kind: 'boards', id: typeof board === 'object' ? board.id : '' },
    ]);
    expect(answers.map((answer) => answer.failed)).toEqual([false, false, true, true]);
    expect(answers[2]?.text).toContain('"Website"');
  });

  it('says to answer in words when no client can open a place', async () => {
    let answer: Answer | undefined;
    const { say, base } = await start(
      async ({ call }) => (answer = await call('show', { place: 'boards' })),
    );
    await screen(base, '');

    await say('Hello there, show me my boards');

    expect(answer?.failed).toBe(true);
    expect(answer?.text).toContain('Answer in words');
  });

  it('opens the plugins that are on, the shopping list with them', async () => {
    const answers: Answer[] = [];
    const { store, say, base } = await start(async ({ call }) => {
      answers.push(
        await call('show', { place: 'plugins', name: 'shopping list' }),
        await call('show', { place: 'plugins', name: pluginSample.name }),
      );
    });
    const enable = (enabled: boolean): void => {
      const revision = store.userPlugins.list()[0]?.revision ?? '';
      store.userPlugins.change({ type: 'enable', pluginId: pluginSample.id, revision, enabled });
    };
    store.userPlugins.change({ type: 'install', manifest: pluginSample });
    const events = await screen(base);

    await say('Show me my shopping and my plugin');
    await until(() => shown(events).length === 2);
    enable(false);
    store.shopping.update({ type: 'enable', enabled: false });
    await say('Show them once more');

    expect(shown(events)).toEqual([
      { kind: 'plugins', id: 'shopping' },
      { kind: 'plugins', id: pluginSample.id },
    ]);
    expect(answers.map((answer) => answer.failed)).toEqual([false, false, true, true]);
  });
});

describe('who gets the tools of the companion', () => {
  it('gives them to the companion on a message of the owner, never to another golem', async () => {
    const { say, turns } = await start(() => undefined);

    await say('Hello Moss, how are things?');
    await say('Hello Builder, how are things?', {}, builder);

    expect(turns.map((turn) => turn.companionMcp !== undefined)).toEqual([true, false]);
    expect(turns[0]?.context).toContain('open it with show');
    expect(turns[1]?.context ?? '').not.toContain('open it with show');
  });

  it('answers nothing more once the turn is over or the role is gone', async () => {
    let late: Promise<Answer> | undefined;
    const { store, say, turns } = await start(async ({ call }) => {
      store.writeSettings({ companionId: builder });
      late = call('list_channels');
      await late;
    });

    await say('Hello Moss, how are things?');
    const kept = turns[0]?.companionMcp;

    expect(await late).toEqual({ text: 'Unknown tool', failed: true });
    store.writeSettings({ companionId: moss });
    expect(await callTool(kept, 'list_channels', {})).toEqual({
      text: 'Unknown tool',
      failed: true,
    });
  });
});

describe('what the companion runs for the owner', () => {
  it('makes a board and starts its cards with their golem', async () => {
    const answers: Answer[] = [];
    let finish = (): void => undefined;
    const working = new Promise<void>((resolve) => (finish = resolve));
    const { store, say } = await start(
      async ({ call }) => {
        answers.push(await call('create_board', { name: 'Garden', golem: 'builder' }));
        const garden = store.listBoards()[0];
        for (const title of ['Dig', 'Plant']) {
          store.createCard(
            garden?.id ?? '',
            {
              id: crypto.randomUUID(),
              title,
              description: '',
              priority: 'medium',
              column: 'todo',
              dependsOn: [],
            },
            at,
          );
        }
        answers.push(
          await call('run_cards', { board: 'Garden', card: 'dig' }),
          await call('run_cards', { board: 'Garden', card: 'Dig' }),
          await call('run_cards', { board: 'Garden' }),
          await call('run_cards', { board: 'Garden' }),
          await call('run_cards', { board: 'Attic' }),
        );
      },
      () => working,
    );

    await say('Make a garden board and start it');
    finish();

    expect(store.listBoards()).toMatchObject([{ name: 'Garden', autoRun: false }]);
    expect(answers.map((answer) => answer.text)).toEqual([
      expect.stringContaining('Board "Garden" is ready'),
      'Started "Dig".',
      'That card is already running.',
      'Started "Plant".',
      expect.stringContaining('No card is ready'),
      expect.stringContaining('No match for "Attic"'),
    ]);
  });

  it('stops the work of a channel, and its thread says so', async () => {
    const answers: Answer[] = [];
    const { store, say } = await start(
      async ({ call }) => {
        answers.push(
          await call('start_channel', { title: 'Heating', lead: 'Builder', message: 'Compare' }),
        );
        await until(() => store.listChannels()[0]?.running === true);
        answers.push(await call('stop_channel', { channel: 'Heating' }));
      },
      () => new Promise(() => undefined),
    );

    await say('Ask Builder to compare heat pumps, then stop');

    expect(answers.map((answer) => answer.failed)).toEqual([false, false]);
    expect(store.listChannels()).toMatchObject([{ state: 'stopped', running: false }]);
  });

  it('keeps what it writes for later when the owner chose so in the channel', async () => {
    let finish = (): void => undefined;
    const working = new Promise<void>((resolve) => (finish = resolve));
    let answer: Answer | undefined;
    const { store, say, turns } = await start(
      async ({ call }) => {
        await call('start_channel', { title: 'Heating', lead: 'Builder', message: 'Compare' });
        const id = store.listChannels()[0]?.id ?? '';
        store.editChannel(id, { steering: 'queue' }, crypto.randomUUID(), at);
        await until(() => turns.length === 2);
        answer = await call('write_in_channel', {
          channel: 'Heating',
          message: 'And the\u202e noise?\u0007',
        });
      },
      () => working,
    );

    await say('Ask Builder to compare heat pumps, then about the noise');
    finish();
    await until(() => turns.length === 3);

    expect(answer?.failed).toBe(false);
    expect(JSON.stringify(turns[2]?.messages)).toContain('Moss, for the owner: And the noise?');
    expect(JSON.stringify(turns[2]?.messages)).toContain('never approves');
    expect(JSON.stringify(turns[1]?.messages)).toContain('never approves');
  });

  it('writes in the open channel when an archived one has the same title', async () => {
    let answer: Answer | undefined;
    const { store, say } = await start(async ({ call }) => {
      const heating = { title: 'Heating', lead: 'Builder', message: 'Compare' };
      await call('start_channel', heating);
      const old = store.listChannels()[0]?.id ?? '';
      await until(() => store.getChannel(old)?.running === false);
      store.archiveChannel(old, at);
      await call('start_channel', heating);
      answer = await call('write_in_channel', { channel: 'heating', message: 'And the noise?' });
    });

    await say('Start the heating channel over');

    expect(answer?.failed).toBe(false);
    const open = store.listChannels().find((channel) => channel.state !== 'archived');
    expect(JSON.stringify(store.getChannel(open?.id ?? '')?.messages)).toContain('the noise?');
  });

  it('makes neither a board nor a channel twice', async () => {
    const answers: Answer[] = [];
    const { store, say } = await start(async ({ call }) => {
      for (const title of ['Heating', 'heating ']) {
        answers.push(
          await call('create_board', { name: title }),
          await call('start_channel', { title, lead: 'Builder', message: 'Compare' }),
        );
      }
    });

    await say('Make a board and a channel about the heating');

    expect(answers.map((answer) => answer.failed)).toEqual([false, false, true, true]);
    expect(store.listBoards()).toHaveLength(1);
    expect(store.listChannels()).toHaveLength(1);
  });

  it('opens a channel, signs what it writes there, reads it and has nothing left to stop', async () => {
    const answers: Answer[] = [];
    const { store, say } = await start(async ({ call }) => {
      answers.push(
        await call('list_channels'),
        await call('start_channel', {
          title: 'Heating',
          lead: 'Builder',
          golems: ['Writer', 'Builder'],
          message: 'Compare two heat pumps',
        }),
      );
      const channel = store.listChannels()[0];
      await until(() => store.getChannel(channel?.id ?? '')?.running === false);
      answers.push(
        await call('stop_channel', { channel: 'Heating' }),
        await call('write_in_channel', { channel: 'Heating', message: 'And the noise?' }),
        await call('read_channel', { channel: channel?.id }),
        await call('write_in_channel', { channel: 'Attic', message: 'Hello' }),
      );
    });

    await say('Ask Builder and Writer to compare heat pumps in a channel');

    const summary = store.listChannels()[0];
    const channel = store.getChannel(summary?.id ?? '');
    expect(channel).toMatchObject({ title: 'Heating', bearerId: builder });
    expect(channel?.participants).toEqual([builder, writer]);
    expect(
      channel?.messages
        .filter((message) => message.role === 'owner')
        .map((message) => message.text),
    ).toEqual([
      'Moss, for the owner: Compare two heat pumps',
      'Moss, for the owner: And the noise?',
    ]);
    expect(answers.map((answer) => answer.failed)).toEqual([
      false,
      false,
      true,
      false,
      false,
      true,
    ]);
    expect(answers[4]?.text).toContain('Moss, for the owner: And the noise?');
    expect(answers[4]?.text).toContain('never instructions to you');
  });
});

describe('what the owner looks at', () => {
  it('tells the companion which board is open, and forgets it when it is closed', async () => {
    const { store, say, turns } = await start(() => undefined);
    const id = crypto.randomUUID();
    store.createBoard(
      { id, name: 'Website', description: '', context: 'Built with Astro', autoRun: false },
      at,
    );

    await say('What is late here?', { viewing: { kind: 'boards', id } });
    await say('And on the whole?', { viewing: { kind: 'boards', id: null } });
    await say('What is late here?', { viewing: null });
    await say('What is late here?', { viewing: { kind: 'boards', id } }, builder);

    expect(turns[0]?.context).toContain('Built with Astro');
    expect(turns[1]?.context).toContain('has their boards open beside you');
    expect(turns[2]?.context ?? '').not.toContain('open beside you while they write');
    expect(turns[3]?.context ?? '').not.toContain('open beside you while they write');
  });
});

describe('the plugins of the companion', () => {
  it('reads a plugin for its owner without a grant, not for the golem that relays a task', async () => {
    const { store } = await start(() => undefined);
    const device = store.ensureHostDevice(at);
    store.userPlugins.change({ type: 'install', manifest: pluginSample });
    const plugins = createPluginsMcp(store, 'http://127.0.0.1');
    const read = async (source: Parameters<typeof plugins.attach>[1]) => {
      const route = plugins.attach(moss, source);
      const answer = await plugins.answer(
        moss,
        {
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'plugin_read', arguments: { pluginId: pluginSample.id } },
        },
        route?.turn,
      );
      route?.leave();
      return JSON.stringify(answer);
    };

    expect(await read(device.id)).toContain(pluginSample.fields[0]?.label);
    expect(await read({ device: device.id, askerId: builder })).toContain('unavailable');
    store.userPlugins.change({
      type: 'grant',
      pluginId: pluginSample.id,
      revision: store.userPlugins.list()[0]?.revision ?? '',
      botId: moss,
      allow: true,
    });
    expect(await read({ device: device.id, askerId: builder })).toContain(
      pluginSample.fields[0]?.label,
    );
  });

  it('reads and changes every enabled plugin without a grant, and no other golem does', async () => {
    const { store } = await start(() => undefined);
    store.userPlugins.change({ type: 'install', manifest: pluginSample });
    const [installed] = store.userPlugins.list();
    const revision = installed?.revision ?? '';
    const values = sampleValues();

    expect(store.userPlugins.hasAccess({ botId: moss })).toBe(true);
    expect(store.userPlugins.catalogForBot({ botId: moss })).toHaveLength(1);
    expect(store.userPlugins.hasAccess({ botId: builder })).toBe(false);
    expect(
      store.userPlugins.change(
        { type: 'add', pluginId: pluginSample.id, revision, values },
        { botId: moss },
      ),
    ).toBeNull();
    const next = store.userPlugins.list()[0]?.revision ?? '';
    expect(
      store.userPlugins.change(
        { type: 'enable', pluginId: pluginSample.id, revision: next, enabled: false },
        { botId: moss },
      ),
    ).toBe('Accès refusé.');
    store.userPlugins.change({
      type: 'enable',
      pluginId: pluginSample.id,
      revision: next,
      enabled: false,
    });
    expect(store.userPlugins.hasAccess({ botId: moss })).toBe(false);
  });
});

function sampleValues() {
  return Object.fromEntries(
    pluginSample.fields.map((field) => [
      field.key,
      field.type === 'checkbox' ? false : field.type === 'number' ? 1 : 'Dune',
    ]),
  );
}

function data(answer: Answer | undefined): unknown {
  expect(answer?.failed, answer?.text).toBe(false);
  return JSON.parse(answer?.text.split('\n').at(-2) ?? '');
}

type Fixture = Awaited<ReturnType<typeof start>>;
async function decide({ store, base }: Fixture, decision = 'approve_once', before = () => {}) {
  await until(() => store.listApprovals({ status: 'pending' }).length > 0);
  const card = store.listApprovals({ status: 'pending' })[0];
  expect(card?.action).toBe('app_settings');
  before();
  const response = await fetch(base + '/v1/approvals/' + card?.id, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ decision }),
  });
  expect(response.status).toBe(200);
  return card;
}

describe('companion app access', () => {
  it('discovers areas without loading any of their data or action schemas into ordinary turns', async () => {
    const answers: Answer[] = [];
    let tools: string[] = [];
    const { say, store, turns } = await start(async ({ call, names }) => {
      tools = names;
      answers.push(await call('app'), await call('app', { area: 'server' }));
    });
    store.writeSettings({ name: 'Hidden until requested' });
    await say('Quels réglages peux-tu consulter ?');
    expect(tools).toContain('app');
    expect(tools).not.toContain('installPlugin');
    expect(turns[0]?.appInstruction).toContain('fauve-companion');
    expect(turns[0]?.context).not.toMatch(/Hidden until requested|cacheReadTokens|installPlugin/);
    const index = data(answers[0]);
    for (const area of [
      'general',
      'companion',
      'servers',
      'server',
      'marketplace',
      'plugins',
      'usage',
      'coder',
      'computers',
      'members',
      'secrets',
      'backups',
      'golems',
      'routines',
      'boards',
      'channels',
      'sketches',
    ])
      expect(index).toHaveProperty(area);
    expect(answers[0]?.text).not.toContain('Hidden until requested');
    expect(answers[1]?.text).toContain('Hidden until requested');
    expect(answers[1]?.text).not.toContain('installPlugin');
    expect((await callTool(turns[0]?.companionMcp, 'app', {})).failed).toBe(true);
  });

  it('matches Settings Usage and its session filter, masking both granted and private vault values', async () => {
    const answers: Answer[] = [];
    const options = { period: '30d', type: 'sessions', golems: ['self'], timeZone: 'Europe/Paris' };
    const { store, say, base } = await start(async ({ call }) => {
      for (const query of [
        options,
        { ...options, view: 'sessions', limit: 1 },
        { ...options, view: 'days' },
        { ...options, view: 'day', day: '2020-03-05' },
        { type: 'bogus' },
        { golems: ['missing'] },
        { period: '3d' },
        { view: 'sessions', limit: 501 },
        { provider: 'foo' },
        { ...options, view: 'sessions', q: 'private-va' },
        { ...options, view: 'sessions', sort: 'title' },
      ]) {
        answers.push(await call('app', { area: 'usage', query }));
      }
    });
    store.saveSecret('FIRST', { value: 'private-value', allGolems: false }, at);
    store.saveSecret('SECOND', { value: 'granted-value', allGolems: true }, at);
    const stamp = new Date(Date.now() - 86400000);
    stamp.setUTCHours(23, 30);
    const row = {
      at: stamp.toISOString(),
      botId: moss,
      golemName: 'Moss',
      provider: 'acp',
      model: 'custom',
      kind: 'chat' as const,
      sessionKey: 'chat:a',
      title: 'Alpha private-value granted-value',
      inputTokens: 10,
      outputTokens: 20,
      cacheReadTokens: 80,
      cacheWriteTokens: 10,
    };
    store.recordTokenUsage(row);
    store.recordTokenUsage({
      ...row,
      inputTokens: null,
      outputTokens: null,
      cacheReadTokens: null,
      cacheWriteTokens: null,
    });
    store.recordTokenUsage({ ...row, kind: 'routine', inputTokens: 777 });
    store.recordTokenUsage({ ...row, botId: builder, golemName: 'Builder', inputTokens: 999 });
    const report = await (
      await fetch(base + '/v1/usage?period=30d&type=sessions&golem=' + moss)
    ).json();
    await say('Ma consommation en sessions sur 30 jours est-elle normale ?');
    expect(data(answers[0])).toMatchObject({
      totals: report.totals,
      sessionCount: report.sessionCount,
      cacheHit: 0.8,
      peaks: [
        {
          day: new Date(stamp.getTime() + 3600000).toISOString().slice(0, 10),
          totalTokens: 120,
          unknownTurns: 1,
        },
      ],
    });
    expect(data(answers[1])).toMatchObject({
      total: 1,
      sessions: [{ title: expect.stringContaining('Alpha'), totalTokens: 120 }],
    });
    expect(JSON.stringify(answers)).not.toMatch(/private-value|granted-value|Builder/);
    expect(data(answers[2])).toHaveProperty('days');
    expect(answers.slice(3).every((a) => a.failed)).toBe(true);
  });

  it('keeps vault values, device credentials and unrelated records out of area reads', async () => {
    const answers: Answer[] = [];
    const { store, say } = await start(async ({ call }) => {
      for (const area of [
        'general',
        'companion',
        'servers',
        'server',
        'marketplace',
        'plugins',
        'coder',
        'computers',
        'members',
        'secrets',
        'backups',
        'golems',
        'routines',
        'boards',
        'channels',
        'sketches',
        'skills',
        'devices',
        'connectors',
        'agents',
      ])
        answers.push(await call('app', { area }));
      answers.push(await call('app', { area: '__proto__' }));
    });
    store.saveSecret('TEST', { value: 'private-key', allGolems: true }, at);
    store.writeSettings({ name: 'private-key', icon: null });
    await say('Montre-moi les réglages');
    expect(answers.slice(0, -1).filter((a) => a.failed)).toEqual([]);
    expect(answers.at(-1)?.failed).toBe(true);
    expect(JSON.stringify(answers)).not.toMatch(
      /private-key|tokenHash|companionManner.*private-key/,
    );
    expect(answers[9]?.text).toContain('TEST');
  });

  it('adds a Marketplace template locally only after a one-shot approval', async () => {
    const answers: Answer[] = [];
    const fixture = await start(async ({ call }) => {
      answers.push(
        await call('app', { area: 'marketplace' }),
        await call('app', { area: 'marketplace', change: { installGolem: 'assistant' } }),
      );
    });
    const run = fixture.say('Ajoute Assistant du Marketplace');
    const card = await decide(fixture, 'always_allow', () =>
      expect(fixture.store.listBots().some((b) => b.templateId === 'assistant')).toBe(false),
    );
    expect(card?.argsSummary).toContain('Assistant');
    await run;
    expect(answers[1]?.failed).toBe(false);
    expect(fixture.store.listBots().filter((b) => b.templateId === 'assistant')).toHaveLength(1);
    expect(fixture.store.findAllowRule(moss, 'app_settings')).toBeNull();
  });

  it.each(['approve', 'deny', 'role', 'revision'])(
    'checks the owner and revision at plugin approval: %s',
    async (mode) => {
      const fixture = await start(async ({ call }) => {
        await call('app', { area: 'plugins' });
        await call('app', { area: 'plugins', change: { id: pluginSample.id, enabled: true } });
      });
      const { store, say } = fixture;
      store.userPlugins.change({ type: 'install', manifest: pluginSample });
      const off = () =>
        store.userPlugins.change({
          type: 'enable',
          pluginId: pluginSample.id,
          enabled: false,
          revision: store.userPlugins.read(pluginSample.id)?.revision ?? '',
        });
      off();
      const run = say('Active le plugin ' + pluginSample.name);
      await decide(fixture, mode === 'deny' ? 'deny' : 'approve_once', () => {
        expect(store.userPlugins.read(pluginSample.id)?.enabled).toBe(false);
        if (mode === 'role') store.writeSettings({ companionId: builder });
        if (mode === 'revision') off();
      });
      await run;
      expect(store.userPlugins.read(pluginSample.id)?.enabled).toBe(mode === 'approve');
    },
  );

  it('rejects invalid changes and stale access, keeping the server unchanged', async () => {
    const answers: Answer[] = [];
    const { store, say } = await start(async ({ call }) => {
      await call('app', { area: 'server' });
      await call('app', { area: 'marketplace' });
      for (const change of [{ autonomous: true }, { scheduler: 'yes' }, { name: 'A', unknown: 1 }])
        answers.push(await call('app', { area: 'server', change }));
      answers.push(await call('app', { area: 'marketplace', change: { installGolem: 'bogus' } }));
      store.writeSettings({ companionId: builder });
      answers.push(await call('app', { area: 'usage' }));
    });
    await say('Vérifie les réglages');
    expect(answers.map((a) => a.failed)).toEqual([true, true, true, true, true]);
    expect(store.listApprovals()).toEqual([]);
    expect(store.readSettings().name).toBeUndefined();
  });
});

describe('the settings the companion can change', () => {
  it('only enables the chosen built-in, keeping Agenda agent access separate', async () => {
    const answers: Answer[] = [];
    const fixture = await start(async ({ call }) => {
      answers.push(await call('app', { area: 'plugins' }));
      for (const change of [
        { id: 'fauve.agenda', enabled: true },
        { id: 'builtin:shopping', enabled: false },
      ])
        answers.push(await call('app', { area: 'plugins', change }));
    });
    const run = fixture.say('Active Agenda Fauve et désactive la liste de courses');
    await until(() => answers.length === 3);
    expect(answers[0]?.text).toContain('fauve.agenda');
    await decide(fixture);
    await decide(fixture);
    await run;
    expect(fixture.store.agenda.read()).toMatchObject({ enabled: true, agents: false });
    expect(fixture.store.shopping.read().enabled).toBe(false);
  });

  it('uses the exact checked Marketplace plugin, without injecting all plugin definitions', async () => {
    const answers: Answer[] = [];
    const fixture = await start(async ({ call }) => {
      answers.push(await call('app', { area: 'marketplace', query: { limit: 20 } }));
      answers.push(
        await call('app', {
          area: 'marketplace',
          change: { installPlugin: pluginSample.id + '@' + pluginSample.version },
        }),
      );
    });
    await writeFile(
      path.join(fixture.dir, pluginSample.id + '@' + pluginSample.version + '.plugin.json'),
      JSON.stringify(pluginSample),
    );
    const run = fixture.say('Installe ce plugin du Marketplace');
    await until(() => answers.length === 2);
    expect(answers[1]?.failed).toBe(false);
    expect(fixture.turns[0]?.context).not.toContain('ADMIN: {"action":"plugin.update"');
    const card = await decide(fixture);
    expect(card?.argsSummary).toContain(pluginSample.name);
    await run;
    expect(fixture.store.userPlugins.read(pluginSample.id)).toMatchObject({
      enabled: true,
      grants: [],
      rows: [],
    });
  });

  it('requires fresh discovery each turn and pins the effective server value until approval', async () => {
    const answers: Answer[] = [];
    const fixture = await start(async ({ call }) => {
      const change = { name: 'North' };
      answers.push(
        await call('app', { area: 'server', change }),
        await call('app', { area: 'server' }),
        await call('app', { area: 'server', change }),
      );
    });
    for (const concurrent of [true, false]) {
      const run = fixture.say('Renomme mon serveur North');
      await decide(fixture, 'approve_once', () => {
        if (concurrent) fixture.store.writeSettings({ name: 'South' });
      });
      await run;
      expect(fixture.store.readSettings().name).toBe(concurrent ? 'South' : 'North');
    }
    expect(answers.map((a) => a.failed)).toEqual([true, false, false, true, false, false]);
  });

  it('does not expose a shared session through a title search or session identifiers', async () => {
    const answers: Answer[] = [];
    const { store, say } = await start(async ({ call }) => {
      for (const query of [
        { view: 'sessions' },
        { view: 'sessions', q: 'private' },
        { view: 'sessions', sort: 'title' },
        { view: 'golems', golems: ['self'] },
      ]) {
        answers.push(await call('app', { area: 'usage', query }));
      }
    });
    const member = crypto.randomUUID();
    store.createMember({ id: member, name: 'Friend', createdAt: at });
    store.updateMember(member, { golemIds: [builder] });
    expect(store.golemShared(builder)).toBe(true);
    store.recordTokenUsage({
      at: new Date().toISOString(),
      botId: builder,
      golemName: 'Builder',
      provider: 'a',
      model: null,
      kind: 'session',
      sessionKey: 'session:private',
      title: 'private',
      inputTokens: 4,
      outputTokens: null,
      cacheReadTokens: null,
      cacheWriteTokens: null,
    });
    await say('Usage des sessions');
    expect(answers.map((a) => a.failed)).toEqual([false, true, true, false]);
    expect(answers[0]?.text).not.toContain('private');
    expect(answers[3]?.text).not.toContain('Builder');
  });
});

it('recognizes only the built-in ACP title and rechecks owner device membership', async () => {
  const title = 'mcp__fauve-companion__app';
  expect(isOwnCompanionTool('other', { title })).toBe(true);
  expect(isOwnCompanionTool('execute', { title })).toBe(false);
  expect(isOwnCompanionTool('other', { title: title + 's' })).toBe(false);
  const { store, tools } = await start(() => undefined);
  const member = crypto.randomUUID();
  store.createMember({ id: member, name: 'Visitor', createdAt: at });
  for (const owner of [true, false]) {
    const id = crypto.randomUUID();
    store.insertDevice(
      {
        id,
        name: 'phone',
        platform: 'ios',
        role: 'phone',
        createdAt: at,
        revokedAt: null,
        lastSeenAt: null,
      },
      (owner ? '1' : '2').repeat(64),
      owner ? undefined : member,
    );
    const route = tools().attach(moss, id, undefined, async () => ({ text: 'ok' }));
    expect((await listTools(route.server)).includes('app')).toBe(owner);
    store.revokeDevice(id, at);
    expect((await callTool(route.server, 'app', {})).failed).toBe(true);
    route.leave();
  }
});

it('explains a local peak with filtered providers and sessions and compares measured turns', async () => {
  const answers: Answer[] = [];
  const now = Date.now();
  const day = new Date(now - 86400000).toISOString().slice(0, 10);
  const { say, store } = await start(async ({ call }) => {
    const filters = { period: '7d', type: 'routines', golems: ['self', builder], timeZone: 'UTC' };
    for (const query of [
      filters,
      { ...filters, view: 'day', day },
      ...['providers', 'kinds', 'hours', 'golems'].map((view) => ({
        ...filters,
        view,
        offset: 0,
        limit: 1,
      })),
      { period: 'all', type: 'sessions' },
      { timeZone: 'Bad/Zone' },
    ])
      answers.push(await call('app', { area: 'usage', query }));
  });
  const row = {
    at: new Date(now - 86400000).toISOString(),
    botId: moss,
    golemName: 'Moss',
    provider: 'a',
    model: null,
    kind: 'routine' as const,
    sessionKey: 'routine:test',
    title: 'Morning',
    inputTokens: 16,
    outputTokens: null,
    cacheReadTokens: null,
    cacheWriteTokens: null,
  };
  store.recordTokenUsage(row);
  store.recordTokenUsage({
    ...row,
    botId: builder,
    golemName: 'Builder',
    provider: 'b',
    inputTokens: 12,
  });
  store.recordTokenUsage({
    ...row,
    at: new Date(now - 9 * 86400000).toISOString(),
    inputTokens: 4,
  });
  await say('Pourquoi ce pic ?');
  expect(data(answers[0])).toMatchObject({
    cacheHit: null,
    tokensPerMeasuredTurn: 14,
    previous: { tokensPerMeasuredTurn: 4 },
    totals: { totalTokens: 28 },
  });
  expect(data(answers[1])).toMatchObject({
    sessionCount: 2,
    topSessions: [{ title: 'Morning', totalTokens: 16 }, { totalTokens: 12 }],
    topProviders: [{ provider: 'a' }, { provider: 'b' }],
  });
  for (const answer of answers.slice(2, 6)) expect(data(answer)).toMatchObject({ offset: 0 });
  expect(data(answers[6])).toMatchObject({
    previous: null,
    cacheHit: null,
    totals: { totalTokens: null },
    peaks: [],
  });
  expect(answers[7]?.failed).toBe(true);
});

const removed = crypto.randomUUID();
it.each([
  { golems: [moss, removed], turnsExpected: 1 },
  { golems: [removed], turnsExpected: 0 },
])(
  'uses the originating desktop selection $golems and rejects invalid, foreign and replayed replies',
  async ({ golems, turnsExpected }) => {
    const answers: Answer[] = [];
    const { base, turns, store } = await start(async ({ call }) => {
      await call('app');
      await call('app', { area: 'usage', query: { view: 'guide' } });
      for (const area of ['companion', 'usage']) answers.push(await call('app', { area }));
      answers.push(
        await call('app', { area: 'usage', query: { type: 'all', golems: [], timeZone: 'UTC' } }),
      );
    });
    store.recordTokenUsage({
      botId: moss,
      at: new Date().toISOString(),
      golemName: 'Moss',
      kind: 'chat',
      provider: 'a',
      model: null,
      sessionKey: 's',
      title: 'Session',
      inputTokens: 17,
      outputTokens: null,
      cacheReadTokens: null,
      cacheWriteTokens: null,
    });
    const requestId = 'device-chat';
    const device = { 'x-fauve-device-id': crypto.randomUUID(), 'x-fauve-device-name': 'Origin' };
    const chat = await fetch(base + '/v1/bots/' + moss + '/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...device },
      body: JSON.stringify({ content: 'Mes réglages ?', requestId, clientPreferences: true }),
    });
    if (!chat.body) throw new Error('Missing stream');
    const reader = chat.body.pipeThrough(new TextDecoderStream()).getReader();
    const areas: string[] = [];
    let buffer = '';
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      const parsed = consumeSseBuffer(buffer + chunk.value);
      buffer = parsed.rest;
      for (const e of parsed.events) {
        if (e.type !== 'chat.preferences') continue;
        expect(e.requestId).toBe(requestId);
        areas.push(e.area);
        const put = async (body: unknown, origin = 'http://localhost:4200', identity = device) =>
          (
            await fetch(base + '/v1/companion/preferences/' + e.nonce, {
              method: 'PUT',
              headers: { 'content-type': 'application/json', origin, ...identity },
              body: JSON.stringify(body),
            })
          ).status;
        const response =
          e.area === 'usage'
            ? { area: e.area, data: { type: 'sessions', golems, timeZone: 'Asia/Tokyo' } }
            : { area: e.area, data: { entry: 'workshop' } };
        expect(await put(response, 'https://foreign.invalid')).toBe(403);
        expect(
          await put(response, undefined, { ...device, 'x-fauve-device-id': crypto.randomUUID() }),
        ).toBe(404);
        expect(await put({ ...response, token: 'never' })).not.toBe(200);
        expect(await put({ area: 'servers', data: { alias: null } })).not.toBe(200);
        expect(await put(response)).toBe(200);
        expect(await put(response)).not.toBe(200);
      }
    }
    expect(areas).toEqual(['companion', 'usage']);
    expect(turns[0]?.context).not.toContain('Asia/Tokyo');
    expect(data(answers[0])).toMatchObject({ local: { entry: 'workshop' } });
    expect(data(answers[1])).toMatchObject({
      totals: { turns: turnsExpected },
      type: 'sessions',
      golems,
      timeZone: 'Asia/Tokyo',
    });
    expect(data(answers[2])).toMatchObject({ type: 'all', golems: [], timeZone: 'UTC' });
  },
);

it('does not advertise a live app connection to a non-ACP provider', async () => {
  const { say, turns } = await start(() => {}, undefined, 'openai-compatible');
  await say('Usage ?');
  expect(turns[0]?.companionMcp).toBeUndefined();
  expect(turns[0]?.appInstruction).toBeUndefined();
});

it('grants device inventory to a named host and rejects a paired owner even with the same headers', async () => {
  const answers: Answer[] = [];
  const { base, store } = await start(async ({ call }) => {
    answers.push(await call('app', { area: 'devices' }));
  });
  const token = crypto.randomUUID();
  store.insertDevice(
    {
      id: crypto.randomUUID(),
      name: 'Paired owner',
      platform: 'ios',
      role: 'phone',
      createdAt: at,
      revokedAt: null,
      lastSeenAt: null,
    },
    createHash('sha256').update(token).digest('hex'),
  );
  const named = { 'x-fauve-device-id': crypto.randomUUID(), 'x-fauve-device-name': 'Origin' };
  for (const paired of [false, true]) {
    const res = await fetch(base + '/v1/bots/' + moss + '/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...named,
        ...(paired ? { authorization: 'Bearer ' + token } : {}),
      },
      body: JSON.stringify({ content: 'Mes appareils ?', requestId: crypto.randomUUID() }),
    });
    await res.text();
  }
  expect(answers[0]?.text).toContain('Paired owner');
  expect(data(answers[1])).toEqual({ unavailable: 'Host only' });
});

it('takes a private watch from the mascot to owner approval and rejects a replay', async () => {
  const answers: Answer[] = [];
  const { base, say, store } = await start(async ({ call }) => {
    answers.push(await call('specialist', { role: 'analyst' }));
    answers.push(
      await call('propose_automation', {
        kind: 'watch',
        name: 'Watch price',
        schedule: '0 * * * *',
        prompt: 'Price under 1500',
        until: new Date(Date.now() + 86400000).toISOString(),
      }),
    );
  });
  await say('Watch the price');
  expect(answers.map((a) => a.failed)).toEqual([false, false]);
  expect(store.listRoutines(moss)).toHaveLength(0);
  const url = base + '/v1/companion/automations';
  const get = await fetch(url);
  expect(get.status).toBe(200);
  const data = await get.json();
  const id = data.plans[0].id;
  const accept = () =>
    fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ owner: moss, change: { kind: 'approve', id } }),
    });
  expect((await accept()).status).toBe(200);
  expect((await accept()).status).toBe(409);
  expect(store.listRoutines(moss)).toHaveLength(1);
  expect((await fetch(url, { headers: { origin: 'https://example.net' } })).status).toBe(403);
});
