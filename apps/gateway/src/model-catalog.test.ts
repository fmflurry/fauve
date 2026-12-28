import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { AcpModelProvider } from './acp-provider.js';
import { agentCatalog, knownAgents } from './agent-catalog.js';
import { ClaudeCodeModelProvider } from './claude-provider.js';
import { EchoModelProvider, type ModelChunk, type ModelProvider } from './echo-provider.js';
import {
  effortsFor,
  modelCatalog,
  modelTarget,
  sessionModels,
  type CliModels,
  type ModelCatalog,
} from './model-catalog.js';
import { createGatewayServer } from './server.js';
import { openBotStore } from './store.js';

const acpFixture = fileURLToPath(new URL('../fixtures/fake-acp-agent.mjs', import.meta.url));
const claudeFixture = fileURLToPath(new URL('../fixtures/fake-claude.mjs', import.meta.url));

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) {
    await cleanup();
  }
});

async function scratch(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-models-'));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

function countingSpawn(env: Record<string, string> = {}): {
  spawnImpl: typeof spawn;
  count: () => number;
} {
  let spawned = 0;
  const spawnImpl = ((command: string, args: readonly string[], options: { env?: object }) => {
    spawned += 1;
    return spawn(command, args, { ...options, env: { ...options.env, ...env } });
  }) as typeof spawn;
  return { spawnImpl, count: () => spawned };
}

async function fakeCatalog(env: Record<string, string> = {}, now = () => 0) {
  const root = path.join(await scratch(), 'acp');
  const spawned = countingSpawn(env);
  const catalog = modelCatalog({
    command: () => process.execPath,
    args: [acpFixture],
    root,
    now,
    log: () => undefined,
    spawnImpl: spawned.spawnImpl,
  });
  return { catalog, count: spawned.count };
}

const fakeModels = [
  { id: 'opus', label: 'Opus 5.5', description: 'Opus 5.5 · Best for everyday, complex tasks' },
  { id: 'claude-fable-5-1[1m]', label: 'Fable 5.1' },
  { id: 'haiku', label: 'Haiku 5.5' },
];
const fakeEfforts = [
  { id: 'low', label: 'low' },
  { id: 'high', label: 'high' },
  { id: 'max', label: 'max' },
];
const fakeList = { models: fakeModels, currentId: null, efforts: fakeEfforts, currentEffort: null };

describe('model catalog', () => {
  it('reads the session model option, without default, grouped entries flattened, flags dropped', async () => {
    const { catalog } = await fakeCatalog();
    expect(await catalog.list()).toEqual(fakeList);
  });

  it('reads a session/new reply over 1 MB, which the old 1 MB line limit refused', async () => {
    const { catalog } = await fakeCatalog({ FAKE_ACP_PAD_NEW: '2000000' });
    expect(await catalog.list()).toEqual(fakeList);
  });

  it('reads the efforts the agent offers once a model is set, and none where it offers none', async () => {
    const { catalog, count } = await fakeCatalog();
    expect(await catalog.list(false, 'opus')).toEqual(fakeList);
    expect((await catalog.list(false, 'haiku'))?.efforts).toEqual([]);
    expect(catalog.knownEfforts('opus')).toEqual(['low', 'high', 'max']);
    expect(catalog.knownEfforts('haiku')).toEqual([]);
    expect(catalog.knownEfforts('claude-fable-5-1[1m]')).toBeNull();
    expect(await catalog.list(false, 'gpt-4')).toBeNull();
    expect(count()).toBe(3);
  });

  it('caches the list for the TTL and re-reads on refresh or expiry', async () => {
    let clock = 0;
    const { catalog, count } = await fakeCatalog({}, () => clock);
    await Promise.all([catalog.list(), catalog.list()]);
    expect(count()).toBe(1);
    await catalog.list();
    expect(count()).toBe(1);
    await catalog.list(true);
    expect(count()).toBe(2);
    clock = 300_000;
    await catalog.list();
    expect(count()).toBe(3);
  });

  it('uses the single session list for agents without per-model effort discovery', async () => {
    const { catalog, count } = await fakeCatalog({ FAKE_ACP_SET_MODEL: '1' });
    const list = await catalog.list();
    expect(list).not.toBeNull();
    expect((await effortsFor(catalog, list!, 'haiku')).efforts).toEqual(fakeEfforts);
    expect((await effortsFor(catalog, list!, 'removed')).efforts).toEqual([]);
    expect(catalog.knownEfforts('haiku')).toEqual(['low', 'high', 'max']);
    expect(catalog.knownEfforts('removed')).toBeNull();
    expect(await catalog.list(false, 'haiku')).toBe(list);
    expect(count()).toBe(1);
    const refreshed = await catalog.list(true);
    expect((await effortsFor(catalog, refreshed!, 'haiku', true)).efforts).toEqual(fakeEfforts);
    expect(count()).toBe(2);
    catalog.invalidate?.();
    expect(catalog.knownEfforts('haiku')).toBeNull();
  });

  it('drops old models and effort reads when an agent is updated', async () => {
    const { catalog, count } = await fakeCatalog();
    await catalog.list();
    const pending = catalog.list(false, 'opus');
    await Promise.resolve();
    expect(count()).toBe(2);
    catalog.invalidate?.();
    await pending;
    expect(catalog.known()).toBeNull();
    expect(catalog.knownEfforts('opus')).toBeNull();
    await catalog.list();
    expect(count()).toBe(3);
  });

  it('gives null, never a guessed list, when the agent is missing or offers no models', async () => {
    const missing = modelCatalog({ command: () => null, root: await scratch() });
    expect(await missing.list()).toBeNull();
    const { catalog } = await fakeCatalog({ FAKE_ACP_NO_MODELS: '1' });
    expect(await catalog.list()).toBeNull();
    expect(sessionModels(null)).toBeInstanceOf(Error);
  });

  it('says the agent is not on the PATH when its command cannot be found', async () => {
    const missing = modelCatalog({
      command: () => null,
      name: 'opencode',
      root: await scratch(),
      log: () => undefined,
    });
    expect(await missing.list()).toBeNull();
    expect(missing.failure()).toBe("opencode is not on the gateway's PATH");
  });

  it("keeps the agent's last stderr line when it exits before listing", async () => {
    const { catalog } = await fakeCatalog({ FAKE_ACP_EXIT: 'Error: no provider is logged in' });
    expect(await catalog.list()).toBeNull();
    expect(catalog.failure()).toBe(
      'model list agent exited (code 3): Error: no provider is logged in',
    );
  });

  it('says to update OpenCode when a 1.x CLI meets the OpenCode 2 database', async () => {
    const { catalog } = await fakeCatalog({
      FAKE_ACP_EXIT: 'Database is not empty and has no session table',
    });
    expect(await catalog.list()).toBeNull();
    expect(catalog.failure()).toBe(
      'model list agent exited (code 3): Database is not empty and has no session table. ' +
        'The OpenCode on the host is older than its database: update OpenCode in Settings.',
    );
  });

  it('reads again after a missing agent is installed or a spawn throws', async () => {
    const root = path.join(await scratch(), 'acp');
    let installed = false;
    let fail = true;
    const spawned = countingSpawn();
    const spawnImpl = ((...args: Parameters<typeof spawn>) => {
      if (fail) {
        fail = false;
        throw new Error('spawn failed');
      }
      return spawned.spawnImpl(...args);
    }) as typeof spawn;
    const catalog = modelCatalog({
      command: () => (installed ? process.execPath : null),
      args: [acpFixture],
      root,
      log: () => undefined,
      spawnImpl,
    });
    expect(await catalog.list()).toBeNull();
    installed = true;
    expect(await catalog.list(true)).toBeNull();
    expect(catalog.failure()).toBe('spawn failed');
    expect(await catalog.list(true)).toEqual(fakeList);
    expect(catalog.failure()).toBeNull();
    expect(spawned.count()).toBe(1);
  });

  it('keeps the current model only when it is listed', () => {
    const option = (currentValue: string) => ({
      configOptions: [{ id: 'model', currentValue, options: [{ value: 'opus', name: 'Opus' }] }],
    });
    expect(sessionModels(option('opus'))).toEqual({
      models: [{ id: 'opus', label: 'Opus' }],
      currentId: 'opus',
      efforts: [],
      currentEffort: null,
    });
    expect(sessionModels(option('default'))).toMatchObject({ currentId: null });
  });

  it('targets an ACP agent with a model list, or the claude -p default', () => {
    const cli = new ClaudeCodeModelProvider({
      command: 'claude',
      model: 'sonnet',
      effort: undefined,
      cwd: '/',
    });
    expect(modelTarget({ agent: null }, cli)).toEqual({
      kind: 'cli',
      catalog: 'claude',
      defaultId: 'sonnet',
    });
    expect(modelTarget({ agent: 'claude' }, new EchoModelProvider())).toEqual({
      kind: 'agent',
      catalog: 'claude',
    });
    expect(modelTarget({ agent: 'opencode' }, cli)).toEqual({ kind: 'agent', catalog: 'opencode' });
    expect(modelTarget({ agent: 'codex' }, cli)).toEqual({ kind: 'agent', catalog: 'codex' });
    expect(modelTarget({ agent: 'custom' }, cli)).toBeNull();
    expect(modelTarget({ agent: null }, new EchoModelProvider())).toBeNull();
  });
});

async function drain(stream: AsyncIterable<ModelChunk>): Promise<string> {
  let text = '';
  for await (const chunk of stream) {
    text += typeof chunk === 'string' ? chunk : '';
  }
  return text;
}

describe('applying the bot model', () => {
  it('sets the ACP session model with session/set_config_option, and a refusal fails the turn', async () => {
    const acp = new AcpModelProvider({
      command: process.execPath,
      args: [acpFixture],
      root: path.join(await scratch(), 'acp'),
      log: () => undefined,
    });
    const turn = (model?: string) => ({
      botName: 'Nimbus',
      botId: 'b1',
      messages: [{ role: 'user' as const, content: 'INFO' }],
      ...(model === undefined ? {} : { model }),
    });
    expect(JSON.parse(await drain(acp.complete(turn('haiku')))).model).toBe('haiku');
    expect(JSON.parse(await drain(acp.complete(turn()))).model).toBe('default');
    await expect(drain(acp.complete(turn('gpt-4')))).rejects.toThrow('ACP agent failed');
  });

  it('sets the effort after the model, and drops one the session does not list for that model', async () => {
    const acp = new AcpModelProvider({
      command: process.execPath,
      args: [acpFixture],
      root: path.join(await scratch(), 'acp'),
      log: () => undefined,
    });
    const info = async (model: string | undefined, effort: string) =>
      JSON.parse(
        await drain(
          acp.complete({
            botName: 'Nimbus',
            botId: 'b1',
            messages: [{ role: 'user' as const, content: 'INFO' }],
            ...(model === undefined ? {} : { model }),
            effort,
          }),
        ),
      ) as { model: string; effort: string };
    expect(await info('opus', 'high')).toMatchObject({ model: 'opus', effort: 'high' });
    expect(await info(undefined, 'max')).toMatchObject({ model: 'default', effort: 'max' });
    expect(await info('haiku', 'high')).toMatchObject({ model: 'haiku', effort: 'default' });
  });

  it('passes --model to claude -p, the bot model over the default', async () => {
    const seen: string[][] = [];
    const spawnImpl = ((_command: string, args: readonly string[], options: object) => {
      seen.push([...args]);
      return spawn(process.execPath, [claudeFixture, ...args], options);
    }) as typeof spawn;
    const cli = new ClaudeCodeModelProvider({
      command: 'claude',
      model: 'sonnet',
      effort: undefined,
      cwd: process.cwd(),
      spawnImpl,
    });
    const messages = [{ role: 'user' as const, content: 'hi' }];
    await drain(cli.complete({ botName: 'Nimbus', messages, model: 'opus', effort: 'high' }));
    await drain(cli.complete({ botName: 'Nimbus', messages }));
    expect(seen.map((args) => args[args.indexOf('--model') + 1])).toEqual(['opus', 'sonnet']);
    expect(seen[0]?.[seen[0].indexOf('--effort') + 1]).toBe('high');
    expect(seen[1]).not.toContain('--effort');
  });
});

let lastStore: ReturnType<typeof openBotStore> | null = null;

async function start(
  provider: ModelProvider,
  claude: ModelCatalog,
  opencode?: ModelCatalog,
  pathEnv = '',
  schedulerMs = 0,
  log: (line: string) => void = () => undefined,
): Promise<string> {
  const dir = await scratch();
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  lastStore = store;
  const server: Server = createGatewayServer({
    store,
    provider,
    agents: agentCatalog(
      {
        PATH: pathEnv,
        FAUVE_ACP_COMMAND: process.execPath,
        FAUVE_ACP_ARGS: JSON.stringify([acpFixture]),
      },
      path.join(dir, 'acp'),
    ),
    models: { claude, ...(opencode === undefined ? {} : { opencode }) },
    log,
    corsOrigin: '*',
    ids: () => crypto.randomUUID(),
    clock: () => new Date(),
    rateLimitMax: 100,
    rateLimitWindowMs: 10_000,
    bodyLimitBytes: 64 * 1024,
    schedulerMs,
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  cleanups.unshift(async () => {
    await new Promise((resolve) => server.close(resolve));
    store.close();
  });
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('no port');
  }
  return `http://127.0.0.1:${address.port}`;
}

async function newBot(baseUrl: string): Promise<string> {
  const response = await fetch(`${baseUrl}/v1/bots`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Nimbus' }),
  });
  return ((await response.json()) as { id: string }).id;
}

const patch = (baseUrl: string, id: string, body: object): Promise<Response> =>
  fetch(`${baseUrl}/v1/bots/${id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

const errorCode = async (response: Response): Promise<string> =>
  ((await response.json()) as { error: { code: string } }).error.code;

describe('bot model routes', () => {
  const seen: string[][] = [];
  const cli = () =>
    new ClaudeCodeModelProvider({
      command: 'claude',
      model: 'sonnet',
      effort: undefined,
      cwd: process.cwd(),
      spawnImpl: ((_command: string, args: readonly string[], options: object) => {
        seen.push([...args]);
        return spawn(process.execPath, [claudeFixture, ...args], options);
      }) as typeof spawn,
    });

  it('lists the CLI models with the provider default, and stores a listed model', async () => {
    const { catalog } = await fakeCatalog();
    const baseUrl = await start(cli(), catalog);
    const id = await newBot(baseUrl);
    const listed = await fetch(`${baseUrl}/v1/bots/${id}/models?refresh=1`);
    expect(listed.status).toBe(200);
    expect(await listed.json()).toEqual({
      provider: 'claude',
      models: fakeModels,
      defaultId: 'sonnet',
      efforts: fakeEfforts,
      defaultEffort: null,
    });

    const set = await patch(baseUrl, id, { model: 'claude-fable-5-1[1m]' });
    expect(set.status).toBe(200);
    expect(((await set.json()) as { model: string }).model).toBe('claude-fable-5-1[1m]');
    await (
      await fetch(`${baseUrl}/v1/bots/${id}/messages`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ content: 'hi', requestId: 'r1' }),
      })
    ).text();
    const args = seen.at(-1) ?? [];
    expect(args[args.indexOf('--model') + 1]).toBe('claude-fable-5-1[1m]');
    const unknown = await patch(baseUrl, id, { model: 'gpt-4o' });
    expect(unknown.status).toBe(400);
    expect(await errorCode(unknown)).toBe('unknown_model');
    const cleared = await patch(baseUrl, id, { model: null });
    expect(((await cleared.json()) as { model: string | null }).model).toBeNull();
  });

  it('logs one autonomous switch when a slower settings patch lands after a faster one', async () => {
    const { catalog } = await fakeCatalog();
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let entered = (): void => undefined;
    const waitingOnList = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const slow: ModelCatalog = Object.assign(Object.create(catalog) as ModelCatalog, {
      list: async (refresh?: boolean, model?: string | null) => {
        entered();
        await held;
        return catalog.list(refresh, model);
      },
    });
    const lines: string[] = [];
    const baseUrl = await start(cli(), slow, undefined, '', 0, (line) => lines.push(line));
    const settings = (body: object) =>
      fetch(`${baseUrl}/v1/settings`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    expect((await settings({ autonomous: false })).status).toBe(200);
    const waiting = settings({ defaultModel: 'haiku', autonomous: true });
    await waitingOnList;
    expect((await settings({ autonomous: true })).status).toBe(200);
    release();
    expect((await waiting).status).toBe(200);
    expect(lines.filter((line) => line.includes('autonomous off -> on'))).toEqual([
      expect.stringMatching(/^settings: autonomous off -> on by device /),
    ]);
  });

  it('stores server settings, and the default model reaches bots with no model of their own', async () => {
    const { catalog } = await fakeCatalog();
    const baseUrl = await start(cli(), catalog);
    const settings = (body: object) =>
      fetch(`${baseUrl}/v1/settings`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    expect(await (await fetch(`${baseUrl}/v1/settings`)).json()).toEqual({
      name: null,
      preferredName: null,
      defaultModel: null,
      defaultEffort: null,
      routineModel: null,
      approvalTimeoutMs: 60_000,
      scheduler: true,
      autonomous: true,
      defaultAgent: null,
      icon: null,
      providerFallback: true,
      providerFallbacks: [],
      orchestration: false,
      sessionsRunningMax: 3,
      orchestratorModel: null,
      browserBackend: 'auto',
      usageRetentionDays: 90,
      companionId: null,
      companionManner: null,
      speech: { engine: 'kokoro', voice: 'ff_siwis', rate: 1 },
    });
    expect(await (await fetch(`${baseUrl}/v1/models`)).json()).toEqual({
      provider: 'claude',
      models: fakeModels,
      defaultId: 'sonnet',
      efforts: fakeEfforts,
      defaultEffort: null,
    });
    const unknown = await settings({ defaultModel: 'gpt-4o' });
    expect(unknown.status).toBe(400);
    expect(await errorCode(unknown)).toBe('unknown_model');
    expect(await errorCode(await settings({}))).toBe('invalid_settings');
    expect(await errorCode(await settings({ preferredName: 'One\nTwo' }))).toBe('invalid_settings');
    const saved = await settings({
      preferredName: '  Sam  ',
      name: 'Mac mini',
      defaultModel: 'haiku',
      approvalTimeoutMs: 30_000,
    });
    expect(await saved.json()).toEqual({
      preferredName: 'Sam',
      name: 'Mac mini',
      defaultModel: 'haiku',
      defaultEffort: null,
      routineModel: null,
      approvalTimeoutMs: 30_000,
      scheduler: true,
      autonomous: true,
      defaultAgent: null,
      icon: null,
      providerFallback: true,
      providerFallbacks: [],
      orchestration: false,
      sessionsRunningMax: 3,
      orchestratorModel: null,
      browserBackend: 'auto',
      usageRetentionDays: 90,
      companionId: null,
      companionManner: null,
      speech: { engine: 'kokoro', voice: 'ff_siwis', rate: 1 },
    });
    expect(((await (await settings({ scheduler: false })).json()) as { name: string }).name).toBe(
      'Mac mini',
    );
    const health = (await (await fetch(`${baseUrl}/health`)).json()) as { model: string };
    expect(health.model).toBe('Claude · haiku');
    const id = await newBot(baseUrl);
    const listed = (await (await fetch(`${baseUrl}/v1/bots/${id}/models`)).json()) as {
      defaultId: string;
    };
    expect(listed.defaultId).toBe('haiku');
    const send = async (requestId: string) => {
      await (
        await fetch(`${baseUrl}/v1/bots/${id}/messages`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ content: 'hi', requestId }),
        })
      ).text();
      const args = seen.at(-1) ?? [];
      return args[args.indexOf('--model') + 1];
    };
    expect(await send('r1')).toBe('haiku');
    const both = await settings({ defaultModel: 'opus', routineModel: 'gpt-4o' });
    expect(await errorCode(both)).toBe('unknown_model');
    expect(
      ((await (await fetch(`${baseUrl}/v1/settings`)).json()) as { defaultModel: string })
        .defaultModel,
    ).toBe('haiku');
    expect(await (await fetch(`${baseUrl}/v1/settings`)).json()).toMatchObject({
      preferredName: 'Sam',
    });
    await patch(baseUrl, id, { model: 'opus' });
    expect(await send('r2')).toBe('opus');
    await settings({ defaultModel: null });
    await patch(baseUrl, id, { model: null });
    expect(await send('r3')).toBe('sonnet');
    expect(await (await settings({ approvalTimeoutMs: null, scheduler: null })).json()).toEqual({
      name: 'Mac mini',
      preferredName: 'Sam',
      defaultModel: null,
      defaultEffort: null,
      routineModel: null,
      approvalTimeoutMs: 60_000,
      scheduler: true,
      autonomous: true,
      defaultAgent: null,
      icon: null,
      providerFallback: true,
      providerFallbacks: [],
      orchestration: false,
      sessionsRunningMax: 3,
      orchestratorModel: null,
      browserBackend: 'auto',
      usageRetentionDays: 90,
      companionId: null,
      companionManner: null,
      speech: { engine: 'kokoro', voice: 'ff_siwis', rate: 1 },
    });
  });

  it('stores a server icon every client reads, refuses a picture it would not show, and clears it', async () => {
    const { catalog } = await fakeCatalog();
    const baseUrl = await start(cli(), catalog);
    const settings = (body: object) =>
      fetch(`${baseUrl}/v1/settings`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    const read = async () =>
      ((await (await fetch(`${baseUrl}/v1/settings`)).json()) as { icon: string | null }).icon;
    const icon = `data:image/webp;base64,${'A'.repeat(40_000)}`;
    expect(await (await settings({ icon })).json()).toMatchObject({ icon });
    expect(await read()).toBe(icon);
    await settings({ scheduler: false });
    expect(await read()).toBe(icon);
    for (const bad of ['data:image/svg+xml;base64,PHN2Zz4=', 'https://example.com/a.png']) {
      expect(await errorCode(await settings({ icon: bad }))).toBe('invalid_settings');
    }
    expect(await read()).toBe(icon);
    expect(await (await settings({ icon: null })).json()).toMatchObject({ icon: null });
    expect(await read()).toBeNull();
  });

  it('runs a scheduled routine on the routine model, and the chat on the default one', async () => {
    const { catalog } = await fakeCatalog();
    const baseUrl = await start(cli(), catalog, undefined, '', 20);
    const settings = (body: object) =>
      fetch(`${baseUrl}/v1/settings`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    expect(await errorCode(await settings({ routineModel: 'gpt-4o' }))).toBe('unknown_model');
    expect(
      await (await settings({ defaultModel: 'haiku', routineModel: 'opus' })).json(),
    ).toMatchObject({ defaultModel: 'haiku', routineModel: 'opus' });
    const id = await newBot(baseUrl);
    const before = seen.length;
    lastStore?.insertRoutine({
      id: crypto.randomUUID(),
      botId: id,
      name: 'Hourly',
      kind: 'cron',
      schedule: '0 * * * *',
      prompt: 'check',
      quiet: false,
      createdAt: '2026-11-04T12:00:00.000Z',
      nextRunAt: '2026-11-04T12:00:00.000Z',
    });
    for (let tries = 0; seen.length === before && tries < 200; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    const routineArgs = seen.at(-1) ?? [];
    expect(routineArgs[routineArgs.indexOf('--model') + 1]).toBe('opus');
    await (
      await fetch(`${baseUrl}/v1/bots/${id}/messages`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ content: 'hi', requestId: 'chat-1' }),
      })
    ).text();
    const chatArgs = seen.at(-1) ?? [];
    expect(chatArgs[chatArgs.indexOf('--model') + 1]).toBe('haiku');
  });

  it('falls back to the provider default when a stored model leaves the CLI list', async () => {
    let offered: CliModels | null = fakeList;
    const catalog: ModelCatalog = {
      list: () => Promise.resolve(offered),
      known: () => offered?.models.map((model) => model.id) ?? null,
      knownEfforts: () => offered?.efforts.map((effort) => effort.id) ?? null,
      failure: () => null,
    };
    const baseUrl = await start(cli(), catalog);
    await fetch(`${baseUrl}/v1/settings`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ defaultModel: 'haiku' }),
    });
    const id = await newBot(baseUrl);
    await patch(baseUrl, id, { model: 'opus' });
    const send = async (requestId: string) => {
      await (
        await fetch(`${baseUrl}/v1/bots/${id}/messages`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ content: 'hi', requestId }),
        })
      ).text();
      const args = seen.at(-1) ?? [];
      return args[args.indexOf('--model') + 1];
    };
    expect(await send('s1')).toBe('opus');
    offered = { ...fakeList, models: fakeModels.filter((model) => model.id !== 'opus') };
    expect(await send('s2')).toBe('haiku');
    offered = { ...fakeList, models: [fakeModels[1]!] };
    expect(await send('s3')).toBe('sonnet');
    offered = null;
    expect(await send('s4')).toBe('opus');
  });

  it('refuses a model for a provider that cannot pick one', async () => {
    const { catalog } = await fakeCatalog();
    const baseUrl = await start(cli(), catalog);
    const id = await newBot(baseUrl);
    const custom = await patch(baseUrl, id, { agent: 'custom', model: 'opus' });
    expect(custom.status).toBe(400);
    expect(await errorCode(custom)).toBe('models_unsupported');
    expect((await patch(baseUrl, id, { model: 'opus' })).status).toBe(200);
    const moved = await patch(baseUrl, id, { agent: 'custom' });
    expect(moved.status).toBe(200);
    expect(((await moved.json()) as { model: string | null }).model).toBeNull();
    const listed = await fetch(`${baseUrl}/v1/bots/${id}/models`);
    expect(listed.status).toBe(404);
    expect(await errorCode(listed)).toBe('models_unsupported');
    expect((await fetch(`${baseUrl}/v1/bots/${crypto.randomUUID()}/models`)).status).toBe(404);
    expect((await patch(baseUrl, crypto.randomUUID(), { model: 'opus' })).status).toBe(404);
    const browsed = await fetch(`${baseUrl}/v1/models?agent=custom`);
    expect(browsed.status).toBe(400);
    expect(await errorCode(browsed)).toBe('models_unsupported');
  });

  it('answers 503 when the list cannot be read', async () => {
    const baseUrl = await start(cli(), {
      list: () => Promise.resolve(null),
      known: () => null,
      knownEfforts: () => null,
      failure: () => 'model list timed out',
    });
    const id = await newBot(baseUrl);
    const listed = await fetch(`${baseUrl}/v1/bots/${id}/models`);
    expect(listed.status).toBe(503);
    expect(((await listed.json()) as { error: { message: string } }).error.message).toBe(
      'The model list could not be read from the agent: model list timed out',
    );
    const refused = await patch(baseUrl, id, { model: 'opus' });
    expect(refused.status).toBe(503);
    expect(await errorCode(refused)).toBe('models_unavailable');
    expect((await fetch(`${baseUrl}/v1/models`)).status).toBe(503);
    const setting = await fetch(`${baseUrl}/v1/settings`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ defaultModel: 'opus' }),
    });
    expect(setting.status).toBe(503);
  });

  it('answers agent_signed_out, with the same words, when the agent is not signed in', async () => {
    const reason =
      'ACP error: {"code":-32000,"message":"Missing API key for mistral provider."}. Not signed in on the host: Sign it in from Providers, or run vibe --setup on the host.';
    const baseUrl = await start(cli(), {
      list: () => Promise.resolve(null),
      known: () => null,
      knownEfforts: () => null,
      failure: () => reason,
      signedOut: () => true,
    });
    const id = await newBot(baseUrl);
    const listed = await fetch(`${baseUrl}/v1/bots/${id}/models`);
    expect(listed.status).toBe(503);
    const body = (await listed.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe('agent_signed_out');
    expect(body.error.message).toBe(`The model list could not be read from the agent: ${reason}`);
    expect(await errorCode(await fetch(`${baseUrl}/v1/models`))).toBe('agent_signed_out');
  });

  it('offers Auto only on a compatible golem, validates it and drops it when the model changes', async () => {
    const { catalog } = await fakeCatalog();
    const base = await start(cli(), catalog);
    const id = await newBot(base);
    const list = async () =>
      (await (await fetch(`${base}/v1/bots/${id}/models`)).json()) as {
        efforts: { id: string; label: string }[];
      };
    const auto = { id: 'fauve-auto', label: 'Auto' };
    expect((await list()).efforts).not.toContainEqual(auto);
    expect((await patch(base, id, { agent: 'claude', model: 'opus' })).status).toBe(200);
    expect((await list()).efforts[0]).toEqual(auto);
    expect(await (await patch(base, id, { effort: auto.id })).json()).toMatchObject({
      effort: auto.id,
    });
    expect(await (await patch(base, id, { model: 'haiku' })).json()).toMatchObject({
      effort: null,
    });
    expect((await list()).efforts).toEqual([]);
    expect(await errorCode(await patch(base, id, { effort: auto.id }))).toBe('unknown_effort');
  });

  it('stores a listed effort for the bot model, drops it on a model change, and sends it', async () => {
    const { catalog } = await fakeCatalog();
    const baseUrl = await start(cli(), catalog);
    const id = await newBot(baseUrl);
    const unknown = await patch(baseUrl, id, { effort: 'medium' });
    expect(unknown.status).toBe(400);
    expect(await errorCode(unknown)).toBe('unknown_effort');
    const set = await patch(baseUrl, id, { model: 'opus', effort: 'high' });
    expect(await set.json()).toMatchObject({ model: 'opus', effort: 'high' });
    await (
      await fetch(`${baseUrl}/v1/bots/${id}/messages`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ content: 'hi', requestId: 'e1' }),
      })
    ).text();
    const args = seen.at(-1) ?? [];
    expect(args[args.indexOf('--effort') + 1]).toBe('high');
    const moved = await patch(baseUrl, id, { model: 'haiku' });
    expect(await moved.json()).toMatchObject({ model: 'haiku', effort: null });
    const listed = (await (await fetch(`${baseUrl}/v1/bots/${id}/models`)).json()) as {
      efforts: unknown[];
    };
    expect(listed.efforts).toEqual([]);
    expect(await errorCode(await patch(baseUrl, id, { effort: 'high' }))).toBe('unknown_effort');
  });

  it('offers Auto as an ACP server default and inherits it on new golems', async () => {
    const { catalog } = await fakeCatalog();
    const bin = await scratch();
    const executable = path.join(bin, 'claude-agent-acp');
    writeFileSync(
      executable,
      `#!/bin/sh\nFAKE_ACP_MODE=1 exec ${JSON.stringify(process.execPath)} ${JSON.stringify(acpFixture)}\n`,
    );
    chmodSync(executable, 0o755);
    const base = await start(cli(), catalog, undefined, bin);
    const settings = (body: object) =>
      fetch(base + '/v1/settings', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    const auto = { id: 'fauve-auto', label: 'Auto' };
    const choice = { defaultModel: 'opus', defaultEffort: auto.id };
    expect(await errorCode(await settings(choice))).toBe('unknown_effort');
    expect(await (await settings({ ...choice, defaultAgent: 'claude' })).json()).toMatchObject(
      choice,
    );
    const server = await (await fetch(base + '/v1/models')).json();
    expect(server).toMatchObject({ efforts: [auto, ...fakeEfforts] });
    const id = await newBot(base);
    expect(await (await fetch(base + '/v1/bots/' + id + '/models')).json()).toMatchObject({
      defaultEffort: auto.id,
    });
    const effort = async (content: string) => {
      const result = await (
        await fetch(base + '/v1/bots/' + id + '/messages', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ content, requestId: crypto.randomUUID() }),
        })
      ).text();
      const last = result
        .split('\n')
        .filter((line) => line.startsWith('data: '))
        .map((line) => JSON.parse(line.slice(6)))
        .find((event) => event.type === 'chat.done');
      return JSON.parse(last.assistantMessage.content).effort;
    };
    expect(await effort('Traduis SHOW')).toBe('low');
    expect(await effort('Analyse SHOW')).toBe('high');
    expect((await patch(base, id, { effort: 'max' })).status).toBe(200);
    expect(await effort('Traduis SHOW')).toBe('max');
    expect(await (await settings({ defaultAgent: null })).json()).toMatchObject({
      defaultEffort: null,
    });
    expect((await settings({ ...choice, defaultAgent: 'claude' })).status).toBe(200);
    expect(await errorCode(await settings({ ...choice, defaultModel: 'haiku' }))).toBe(
      'unknown_effort',
    );
    expect(await (await settings({ defaultModel: 'haiku' })).json()).toMatchObject({
      defaultEffort: null,
    });
  });

  it('checks the server default effort against the default model, and sends it', async () => {
    const { catalog } = await fakeCatalog();
    const baseUrl = await start(cli(), catalog);
    const settings = (body: object) =>
      fetch(`${baseUrl}/v1/settings`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    expect(await errorCode(await settings({ defaultModel: 'haiku', defaultEffort: 'max' }))).toBe(
      'unknown_effort',
    );
    expect(
      await (await settings({ defaultModel: 'opus', defaultEffort: 'max' })).json(),
    ).toMatchObject({ defaultModel: 'opus', defaultEffort: 'max' });
    const id = await newBot(baseUrl);
    await (
      await fetch(`${baseUrl}/v1/bots/${id}/messages`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ content: 'hi', requestId: 'd1' }),
      })
    ).text();
    const args = seen.at(-1) ?? [];
    expect(args[args.indexOf('--effort') + 1]).toBe('max');
    expect(await (await settings({ defaultModel: 'haiku' })).json()).toMatchObject({
      defaultEffort: null,
    });
  });

  it('clears only the updated provider’s cached models on a successful install', async () => {
    const bin = await scratch();
    for (const name of ['npm', 'opencode']) {
      writeFileSync(path.join(bin, name), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    }
    const claude = await fakeCatalog();
    const opencode = await fakeCatalog();
    const baseUrl = await start(cli(), claude.catalog, opencode.catalog, bin);
    await claude.catalog.list();
    await opencode.catalog.list();
    const response = await fetch(baseUrl + '/v1/agents/opencode/install', { method: 'POST' });
    expect(response.status).toBe(200);
    expect(opencode.catalog.known()).toBeNull();
    expect(claude.catalog.known()).toContain('opus');
  });

  it('gives an OpenCode bot its own model list, and drops a Claude model on the move', async () => {
    const claude = await fakeCatalog();
    const opencode = modelCatalog({
      command: () => process.execPath,
      args: [acpFixture],
      root: path.join(await scratch(), 'acp'),
      log: () => undefined,
    });
    const baseUrl = await start(cli(), claude.catalog, opencode);
    const id = await newBot(baseUrl);
    await patch(baseUrl, id, { model: 'opus', effort: 'low' });
    const moved = await patch(baseUrl, id, { agent: 'opencode' });
    expect(await moved.json()).toMatchObject({ agent: 'opencode', model: null, effort: null });
    const listed = (await (await fetch(`${baseUrl}/v1/bots/${id}/models`)).json()) as {
      provider: string;
      defaultId: string | null;
    };
    expect(listed).toMatchObject({ provider: 'opencode', defaultId: null });
    expect((await patch(baseUrl, id, { model: 'haiku' })).status).toBe(200);
  });

  it('saves and reloads every installed built-in agent as the server default', async () => {
    const bin = await scratch();
    const { catalog } = await fakeCatalog();
    const baseUrl = await start(cli(), catalog, undefined, bin);
    for (const { id, command } of knownAgents) {
      const save = () =>
        fetch(`${baseUrl}/v1/settings`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ defaultAgent: id }),
        });
      expect(await errorCode(await save())).toBe('invalid_settings');
      symlinkSync(process.execPath, path.join(bin, command));
      expect((await save()).status).toBe(200);
      expect(await (await fetch(`${baseUrl}/v1/settings`)).json()).toMatchObject({
        defaultAgent: id,
      });
    }
  });

  it("runs every bot with no agent of its own on the default agent, with that agent's models", async () => {
    const claude = await fakeCatalog();
    const opencode = modelCatalog({
      command: () => process.execPath,
      args: [acpFixture],
      root: path.join(await scratch(), 'acp'),
      log: () => undefined,
    });
    const bin = path.join(await scratch(), 'bin');
    mkdirSync(bin);
    for (const name of ['opencode', 'claude-agent-acp']) {
      writeFileSync(
        path.join(bin, name),
        `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(acpFixture)}\n`,
      );
      chmodSync(path.join(bin, name), 0o755);
    }
    const baseUrl = await start(cli(), claude.catalog, opencode, bin);
    const settings = (body: object) =>
      fetch(`${baseUrl}/v1/settings`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    await settings({ defaultModel: 'haiku', defaultEffort: null, routineModel: 'haiku' });
    expect(await errorCode(await settings({ defaultAgent: 'custom' }))).toBe('invalid_settings');
    const claudeBot = await newBot(baseUrl);
    await patch(baseUrl, claudeBot, { model: 'opus' });

    expect(await (await settings({ defaultAgent: 'opencode' })).json()).toMatchObject({
      defaultAgent: 'opencode',
      defaultModel: null,
      defaultEffort: null,
      routineModel: null,
    });
    expect(lastStore?.getBot(claudeBot)?.model).toBeNull();
    const served = (await (await fetch(`${baseUrl}/v1/models`)).json()) as { provider: string };
    expect(served.provider).toBe('opencode');
    expect(await errorCode(await settings({ defaultModel: 'gpt-4o' }))).toBe('unknown_model');
    expect((await settings({ defaultModel: 'opus' })).status).toBe(200);

    const id = await newBot(baseUrl);
    expect(await (await fetch(`${baseUrl}/v1/bots/${id}/models`)).json()).toMatchObject({
      provider: 'opencode',
      defaultId: 'opus',
    });
    const before = seen.length;
    const reply = await (
      await fetch(`${baseUrl}/v1/bots/${id}/messages`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ content: 'SHOW hi', requestId: 'r-default-agent' }),
      })
    ).text();
    expect(seen.length).toBe(before);
    expect(reply).toContain('chat.done');
    expect(reply).toContain('SHOW hi');
    const shown = (body: string): { sessionId: string; loaded: string | null } => {
      const done = body
        .split('\n')
        .filter((line) => line.startsWith('data: '))
        .map(
          (line) =>
            JSON.parse(line.slice(6)) as { type: string; assistantMessage?: { content: string } },
        )
        .find((event) => event.type === 'chat.done');
      return JSON.parse(done?.assistantMessage?.content ?? '{}') as {
        sessionId: string;
        loaded: string | null;
      };
    };
    const again = await (
      await fetch(`${baseUrl}/v1/bots/${id}/messages`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ content: 'SHOW again', requestId: 'r-default-agent-2' }),
      })
    ).text();
    expect(shown(again).sessionId).toBe(shown(reply).sessionId);
    expect(lastStore?.getAgentSession(id, 'opencode')?.id).toBe(shown(reply).sessionId);

    const own = await newBot(baseUrl);
    await patch(baseUrl, own, { agent: 'claude' });
    const store = lastStore;
    if (store === null) {
      throw new Error('no store');
    }
    for (const botId of [id, own]) {
      store.insertAllowRule({
        id: crypto.randomUUID(),
        botId,
        action: 'agent_tool_edit',
        createdAt: new Date().toISOString(),
      });
    }
    const generation = store.agentGeneration(id);
    await settings({ defaultAgent: 'claude' });
    expect(store.findAllowRule(id, 'agent_tool_edit')).toBeNull();
    expect(store.findAllowRule(own, 'agent_tool_edit')).not.toBeNull();
    expect(store.agentGeneration(id)).toBe(generation + 1);
    store.insertAllowRule({
      id: crypto.randomUUID(),
      botId: id,
      action: 'agent_tool_edit',
      createdAt: new Date().toISOString(),
    });
    await settings({ name: 'Mac mini' });
    expect(store.findAllowRule(id, 'agent_tool_edit')).not.toBeNull();

    expect(await (await settings({ defaultAgent: null })).json()).toMatchObject({
      defaultAgent: null,
      defaultModel: null,
    });
    expect(
      ((await (await fetch(`${baseUrl}/v1/models`)).json()) as { provider: string }).provider,
    ).toBe('claude');
    expect(
      ((await (await fetch(`${baseUrl}/v1/models?agent=opencode`)).json()) as { provider: string })
        .provider,
    ).toBe('opencode');
    const unknown = await fetch(`${baseUrl}/v1/models?agent=nope`);
    expect(unknown.status).toBe(400);
    expect(await errorCode(unknown)).toBe('invalid_agent');
  });

  it('still lists the models when the stored model left the list, so another can be picked', async () => {
    let offered: CliModels = fakeList;
    const asked: (string | null)[] = [];
    const catalog: ModelCatalog = {
      list: (_refresh, model = null) => {
        asked.push(model);
        return Promise.resolve(
          model !== null && !offered.models.some((entry) => entry.id === model) ? null : offered,
        );
      },
      known: () => offered.models.map((model) => model.id),
      knownEfforts: () => offered.efforts.map((effort) => effort.id),
      failure: () => null,
    };
    const baseUrl = await start(cli(), catalog);
    const id = await newBot(baseUrl);
    await patch(baseUrl, id, { model: 'opus', effort: 'high' });
    expect(await (await patch(baseUrl, id, { model: 'opus' })).json()).toMatchObject({
      effort: 'high',
    });
    offered = { ...fakeList, models: fakeModels.filter((model) => model.id !== 'opus') };
    asked.length = 0;
    const listed = await fetch(`${baseUrl}/v1/bots/${id}/models`);
    expect(listed.status).toBe(200);
    expect(await listed.json()).toMatchObject({ models: offered.models, efforts: [] });
    expect(asked).toEqual([null]);
    expect(await errorCode(await patch(baseUrl, id, { effort: 'low' }))).toBe('unknown_effort');
  });

  it('previews the same model and efforts as the saved provider switch, including server defaults', async () => {
    const { catalog } = await fakeCatalog();
    const baseUrl = await start(cli(), catalog);
    const id = await newBot(baseUrl);
    await patch(baseUrl, id, { agent: 'custom' });
    await fetch(baseUrl + '/v1/settings', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ defaultModel: 'haiku' }),
    });
    const url = baseUrl + '/v1/models?agent=claude';
    expect(await (await fetch(url)).json()).toMatchObject({ efforts: fakeEfforts });
    expect(await (await fetch(url + '&defaults=bot')).json()).toMatchObject({
      defaultId: 'haiku',
      efforts: [],
    });
    const preview = await (await fetch(url + '&defaults=bot&model=opus')).json();
    expect(preview).toMatchObject({
      defaultId: 'haiku',
      efforts: [{ id: 'fauve-auto', label: 'Auto' }, ...fakeEfforts],
    });
    expect(lastStore?.getBot(id)?.agent).toBe('custom');
    const choice = { agent: 'claude', model: 'opus', effort: 'high' };
    expect(await (await patch(baseUrl, id, choice)).json()).toMatchObject(choice);
    expect(await (await fetch(baseUrl + '/v1/bots/' + id + '/models')).json()).toEqual(preview);
  });

  it("lists an agent's efforts for one of its models, so a fallback entry picks one it has", async () => {
    const { catalog } = await fakeCatalog();
    const baseUrl = await start(cli(), catalog);
    const efforts = async (query: string): Promise<unknown> =>
      (
        (await (await fetch(`${baseUrl}/v1/models?agent=claude${query}`)).json()) as {
          efforts: unknown;
        }
      ).efforts;
    expect(await efforts('&model=opus')).toEqual(fakeEfforts);
    expect(await efforts('&model=haiku')).toEqual([]);
    expect(await efforts('&model=gpt-4')).toEqual([]);
  });
});
