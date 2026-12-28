import { mkdtemp, rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { sharedMcpScope } from '@fauve/shared';
import type { BrowserDriver } from './browser-driver.js';
import { createGatewayServer } from './server.js';
import { openBotStore, type BotStore } from './store.js';

const at = '2026-12-05T10:00:00.000Z';
const nimbus = { id: '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6', name: 'Chef', createdAt: at };
const ledger = { id: '11111111-2222-4333-8444-555555555555', name: 'Ledger', createdAt: at };
const gatewayToken = 'g'.repeat(40);
const taskboard = ['app.taskboard.example'];

const dirs: string[] = [];
const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function start(): Promise<{ baseUrl: string; store: BotStore }> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-secret-kept-'));
  dirs.push(dir);
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  store.createBot(nimbus);
  store.createBot(ledger);
  cleanups.push(async () => store.close());
  const browser = {
    currentUrl: () => null,
    close: async () => undefined,
  } as unknown as BrowserDriver;
  const server: Server = createGatewayServer({
    browser,
    store,
    provider: { id: 'echo', async *complete() {} },
    corsOrigin: 'http://localhost:4200',
    ids: () => crypto.randomUUID(),
    clock: () => new Date(at),
    now: () => new Date(at),
    rateLimitMax: 500,
    rateLimitWindowMs: 10_000,
    bodyLimitBytes: 64 * 1024,
    token: gatewayToken,
    peerAddress: () => '100.64.0.7',
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('no port');
  }
  cleanups.push(
    () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  );
  return { baseUrl: `http://127.0.0.1:${address.port}`, store };
}

const call = (baseUrl: string, method: string, route: string, body?: unknown) =>
  fetch(`${baseUrl}${route}`, {
    method,
    headers: {
      authorization: `Bearer ${gatewayToken}`,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

const golemSecret = (botId: string, name: string) => `/v1/bots/${botId}/secrets/${name}`;
const view = (store: BotStore, name: string) =>
  store.listSecrets().find((secret) => secret.name === name);

describe('Settings › Secrets keeps a secret where it may be typed', () => {
  it('keeps the origin and hosts of a form secret whose value the owner replaces', async () => {
    const { baseUrl, store } = await start();
    store.saveGolemSecret(
      nimbus.id,
      'TASKBOARD_PASSWORD',
      'old-pass',
      { hosts: taskboard, computers: [] },
      at,
    );
    const replaced = await call(baseUrl, 'PUT', '/v1/secrets/TASKBOARD_PASSWORD', {
      value: 'new-pass-2026',
    });
    expect(replaced.status).toBe(200);
    const text = await replaced.text();
    expect(text).not.toContain('new-pass-2026');
    expect(JSON.parse(text)).toMatchObject({
      origin: 'form',
      hosts: taskboard,
      botIds: [nimbus.id],
    });
    expect(store.formSecretsFor(nimbus.id).get('TASKBOARD_PASSWORD')).toEqual({
      value: 'new-pass-2026',
      hosts: taskboard,
      computers: [],
    });
  });

  it('lets the owner set the hosts, which makes a secret typable there, and clear them', async () => {
    const { baseUrl, store } = await start();
    store.saveSecret('TASKBOARD_EMAIL', { value: 'owner@example.com', botIds: [nimbus.id] }, at);
    expect(store.formSecretsFor(nimbus.id).size).toBe(0);

    const set = await call(baseUrl, 'PUT', '/v1/secrets/TASKBOARD_EMAIL', {
      hosts: ['App.TaskBoard.example', 'www.taskboard.example'],
    });
    expect(set.status).toBe(200);
    expect(await set.json()).toMatchObject({
      origin: 'form',
      hosts: ['app.taskboard.example', 'www.taskboard.example'],
    });
    expect(store.formSecretsFor(nimbus.id).get('TASKBOARD_EMAIL')?.hosts).toEqual([
      'app.taskboard.example',
      'www.taskboard.example',
    ]);

    await call(baseUrl, 'PUT', '/v1/secrets/TASKBOARD_EMAIL', { botIds: [nimbus.id, ledger.id] });
    expect(view(store, 'TASKBOARD_EMAIL')).toMatchObject({
      origin: 'form',
      hosts: ['app.taskboard.example', 'www.taskboard.example'],
    });

    const cleared = await call(baseUrl, 'PUT', '/v1/secrets/TASKBOARD_EMAIL', { hosts: [] });
    expect(await cleared.json()).toMatchObject({ origin: 'owner', hosts: [] });
    expect(store.formSecretsFor(nimbus.id).size).toBe(0);
    expect(store.secretValuesFor(nimbus.id).get('TASKBOARD_EMAIL')).toBe('owner@example.com');
  });

  it('adds a new secret with hosts as a form secret, and refuses a bad host', async () => {
    const { baseUrl, store } = await start();
    const created = await call(baseUrl, 'PUT', '/v1/secrets/SITE_PASSWORD', {
      value: 'site-pass',
      botIds: [nimbus.id],
      hosts: taskboard,
    });
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({ origin: 'form', hosts: taskboard });
    for (const hosts of [['https://evil.example'], ['a.fr', 'b.fr', 'c.fr', 'd.fr', 'e.fr']]) {
      const refused = await call(baseUrl, 'PUT', '/v1/secrets/SITE_PASSWORD', { hosts });
      expect(refused.status).toBe(400);
    }
    expect(view(store, 'SITE_PASSWORD')).toMatchObject({ hosts: taskboard });
  });
});

describe('a secret input reuses a name already granted to its golem', () => {
  it('updates a secret shared with every golem in place, keeps its grants, adds its host', async () => {
    const { baseUrl, store } = await start();
    store.saveSecret('TASKBOARD_PASSWORD', { value: 'stale', allGolems: true }, at);
    const saved = await call(baseUrl, 'PUT', golemSecret(nimbus.id, 'TASKBOARD_PASSWORD'), {
      value: 'fresh-pass-2026',
      hosts: taskboard,
    });
    expect(saved.status).toBe(200);
    const text = await saved.text();
    expect(text).not.toContain('fresh-pass-2026');
    expect(JSON.parse(text)).toEqual({
      name: 'TASKBOARD_PASSWORD',
      allGolems: true,
      botIds: [],
      updatedAt: at,
      origin: 'form',
      hosts: taskboard,
    });
    expect(store.formSecretsFor(nimbus.id).get('TASKBOARD_PASSWORD')).toEqual({
      value: 'fresh-pass-2026',
      hosts: taskboard,
      computers: [],
    });
    expect(store.secretValuesFor(ledger.id).get('TASKBOARD_PASSWORD')).toBe('fresh-pass-2026');
  });

  it('keeps the grants by name and adds the host to those a form secret already has', async () => {
    const { baseUrl, store } = await start();
    store.saveSecret(
      'TASKBOARD_EMAIL',
      {
        value: 'old@example.com',
        botIds: [nimbus.id, ledger.id],
        hosts: ['www.taskboard.example'],
      },
      at,
    );
    const saved = await call(baseUrl, 'PUT', golemSecret(nimbus.id, 'TASKBOARD_EMAIL'), {
      value: 'owner@example.com',
      hosts: taskboard,
    });
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({
      allGolems: false,
      botIds: [ledger.id, nimbus.id].sort(),
      origin: 'form',
      hosts: ['www.taskboard.example', 'app.taskboard.example'],
    });
    expect(store.secretValuesFor(ledger.id).get('TASKBOARD_EMAIL')).toBe('owner@example.com');
  });

  it('refuses an every-golem secret to a golem shared with a member, which never gets it', async () => {
    const { baseUrl, store } = await start();
    store.saveSecret('TASKBOARD_PASSWORD', { value: 'owner-pass', allGolems: true }, at);
    store.createMember({ id: 'member-1', name: 'Ana', createdAt: at });
    store.updateMember('member-1', { permissions: ['golems.chat'], golemIds: [nimbus.id] });
    expect(store.golemShared(nimbus.id)).toBe(true);
    const refused = await call(baseUrl, 'PUT', golemSecret(nimbus.id, 'TASKBOARD_PASSWORD'), {
      value: 'stolen',
      hosts: taskboard,
    });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ error: { code: 'secret_shared' } });
    expect(store.secretValuesFor(ledger.id).get('TASKBOARD_PASSWORD')).toBe('owner-pass');
    store.saveSecret('TASKBOARD_PASSWORD', { hosts: taskboard }, at);
    expect(store.formSecretsFor(nimbus.id).size).toBe(0);
    expect(store.formSecretsFor(ledger.id).has('TASKBOARD_PASSWORD')).toBe(true);
  });

  it('keeps a stdio credential out of agent-controlled secret inputs', async () => {
    const { baseUrl, store } = await start();
    store.saveSecret('KEY', { value: 'original', botIds: [nimbus.id], hosts: taskboard }, at);
    store.saveMcpServer(nimbus.id, {
      name: 'search',
      command: 'npx',
      args: [],
      env: [{ name: 'API_KEY', value: '{{secrets.KEY}}' }],
    });
    const result = await call(baseUrl, 'PUT', golemSecret(nimbus.id, 'KEY'), {
      value: 'swapped',
      hosts: taskboard,
    });
    expect(result.status).toBe(409);
    expect(store.secretValuesFor(nimbus.id).get('KEY')).toBe('original');
  });

  it('refuses a granted secret that a server-wide MCP header names, even a form one', async () => {
    const { baseUrl, store } = await start();
    store.saveSecret(
      'EXECUTOR_TOKEN',
      { value: 'exec-token', allGolems: true, hosts: ['executor.example'] },
      at,
    );
    store.saveMcpServer(sharedMcpScope, {
      name: 'executor',
      type: 'http',
      url: 'https://executor.example/mcp',
      headers: [{ name: 'Authorization', value: 'Bearer {{ secrets.EXECUTOR_TOKEN }}' }],
    });
    const refused = await call(baseUrl, 'PUT', golemSecret(nimbus.id, 'EXECUTOR_TOKEN'), {
      value: 'swapped',
      hosts: ['executor.example'],
    });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ error: { code: 'secret_in_header' } });
    expect(store.secretValuesFor(nimbus.id).get('EXECUTOR_TOKEN')).toBe('exec-token');
  });
});
