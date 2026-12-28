import { mkdtemp, rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sharedMcpScope, type McpServer, type SecretView } from '@fauve/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { acpMcpServers } from './acp-provider.js';
import { botIntro } from './echo-provider.js';
import { botMcpServers, runChatTurn, withSecrets } from './chat-turn.js';
import type { ApprovalWaitResult, DecisionGate } from './decision-gate.js';
import type { ModelProvider, ModelTurn } from './echo-provider.js';
import { createGatewayServer } from './server.js';
import { openBotStore, type BotStore } from './store.js';

const at = '2026-11-23T10:00:00.000Z';
const nimbus = { id: '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6', name: 'Nimbus', createdAt: at };
const ledger = { id: '11111111-2222-4333-8444-555555555555', name: 'Ledger', createdAt: at };
const gatewayToken = 'g'.repeat(40);
const remote = (value: string): McpServer => ({
  name: 'executor',
  type: 'http',
  url: 'https://executor.example/mcp',
  headers: [
    { name: 'Authorization', value },
    { name: 'X-Plain', value: 'kept' },
  ],
});

const dirs: string[] = [];
const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function freshStore(): Promise<BotStore> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-secrets-'));
  dirs.push(dir);
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  store.createBot(nimbus);
  store.createBot(ledger);
  cleanups.push(async () => store.close());
  return store;
}

const neverGate: DecisionGate = {
  wait: () => new Promise<ApprovalWaitResult>(() => undefined),
  settle: () => false,
  expireDue: () => [],
};

describe('the secrets vault store', () => {
  it('lists names and grants, never a value, and keeps fields left out of a change', async () => {
    const store = await freshStore();
    expect(store.saveSecret('API_KEY', { value: 'k-1', botIds: [nimbus.id] }, at)).toEqual({
      ok: true,
      created: true,
      secret: {
        name: 'API_KEY',
        allGolems: false,
        botIds: [nimbus.id],
        updatedAt: at,
        origin: 'owner',
        hosts: [],
      },
    });
    const later = '2026-11-23T11:00:00.000Z';
    expect(store.saveSecret('API_KEY', { allGolems: true }, later)).toMatchObject({
      ok: true,
      created: false,
      secret: { allGolems: true, botIds: [nimbus.id], updatedAt: later },
    });
    expect(JSON.stringify(store.listSecrets())).not.toContain('k-1');
    expect(store.secretValuesFor(ledger.id)).toEqual(new Map([['API_KEY', 'k-1']]));
  });

  it('refuses a new secret with no value, a grant to a missing golem, and nothing is written', async () => {
    const store = await freshStore();
    expect(store.saveSecret('A', { allGolems: true }, at)).toEqual({
      ok: false,
      reason: 'needs_value',
    });
    expect(
      store.saveSecret('A', { value: 'v', botIds: ['22222222-2222-4222-8222-222222222222'] }, at),
    ).toEqual({ ok: false, reason: 'unknown_golem' });
    expect(store.listSecrets()).toEqual([]);
  });

  it('gives a golem only what is granted to it, and every-golem grants skip a sealed golem', async () => {
    const store = await freshStore();
    store.saveSecret('MINE', { value: 'm', botIds: [nimbus.id] }, at);
    store.saveSecret('ALL', { value: 'a', allGolems: true }, at);
    expect(store.secretValuesFor(nimbus.id)).toEqual(
      new Map([
        ['ALL', 'a'],
        ['MINE', 'm'],
      ]),
    );
    expect(store.secretValuesFor(ledger.id)).toEqual(new Map([['ALL', 'a']]));

    const member = store.createMember({
      id: '33333333-3333-4333-8333-333333333333',
      name: 'Ana',
      createdAt: at,
    });
    store.updateMember(member.id, { golemIds: [ledger.id] });
    expect(store.secretValuesFor(ledger.id)).toEqual(new Map());
    store.saveSecret('ALL', { botIds: [ledger.id] }, at);
    expect(store.secretValuesFor(ledger.id)).toEqual(new Map([['ALL', 'a']]));
  });

  it('drops a deleted golem from every grant, and deletes a secret whole', async () => {
    const store = await freshStore();
    store.saveSecret('MINE', { value: 'm', botIds: [nimbus.id, ledger.id] }, at);
    expect(store.deleteBot(ledger.id)).not.toBeNull();
    expect(store.listSecrets()[0]?.botIds).toEqual([nimbus.id]);
    expect(store.deleteSecret('MINE')).toBe(true);
    expect(store.deleteSecret('MINE')).toBe(false);
    expect(store.secretValuesFor(nimbus.id)).toEqual(new Map());
  });
});

const search = {
  name: 'brave-search',
  command: 'npx',
  args: ['-y', '@brave/brave-search-mcp-server'],
  env: [{ name: 'BRAVE_API_KEY', value: '{{secrets.SEARCH_KEY}}' }],
};

it('refuses to persist resolved environment values even when called directly', async () => {
  const store = await freshStore();
  store.saveMcpServer(nimbus.id, search);
  const expanded = { ...search, env: [{ name: 'BRAVE_API_KEY', value: 'resolved-credential' }] };
  expect(store.saveMcpServer(nimbus.id, expanded)).toBe(false);
  expect(store.listMcpServers(nimbus.id)).toEqual([search]);
});

it('delivers only granted stdio secrets to ACP and picks up rotation and revocation', async () => {
  const store = await freshStore();
  store.saveMcpServer(sharedMcpScope, search);
  store.saveSecret('SEARCH_KEY', { value: 'vault-value-1', botIds: [nimbus.id] }, at);
  const logs: string[] = [];
  const log = (line: string) => logs.push(line);
  const run = async (botId: string) => {
    const turns: ModelTurn[] = [];
    const provider: ModelProvider = {
      id: 'acp',
      async *complete(turn) {
        turns.push(turn);
        yield 'ok';
      },
    };
    for await (const event of runChatTurn(
      {
        store,
        provider,
        ids: () => crypto.randomUUID(),
        clock: () => new Date(at),
        gate: neverGate,
        log,
      },
      { botId, content: 'search', requestId: crypto.randomUUID() },
    )) {
      expect(JSON.stringify(event)).not.toContain('vault-value');
    }
    const turn = turns[0]!;
    expect(botIntro(turn)).not.toContain('vault-value');
    expect(JSON.stringify(turn.messages)).not.toContain('vault-value');
    return acpMcpServers(turn.mcpServers ?? [], undefined, log);
  };
  expect(await run(nimbus.id)).toEqual([
    {
      ...search,
      name: 'fauve-brave-search',
      env: [{ name: 'BRAVE_API_KEY', value: 'vault-value-1' }],
    },
  ]);
  expect(await run(ledger.id)).toEqual([]);
  store.saveSecret('SEARCH_KEY', { value: 'vault-value-2' }, at);
  expect(await run(nimbus.id)).toMatchObject([{ env: [{ value: 'vault-value-2' }] }]);
  store.saveSecret('SEARCH_KEY', { botIds: [] }, at);
  expect(await run(nimbus.id)).toEqual([]);
  expect(logs.join(' ')).toContain('not granted: SEARCH_KEY');
  expect(logs.join(' ')).not.toContain('vault-value');
  expect(store.listMcpServers(sharedMcpScope)).toEqual([search]);
});

describe('secrets in MCP headers', () => {
  it('fills a header from the vault and leaves stdio servers and plain headers alone', () => {
    const stdio: McpServer = { name: 'mail', command: 'uvx', args: ['{{secrets.KEY}}'] };
    const logs: string[] = [];
    const out = withSecrets(
      [{ server: stdio }, { server: remote('Bearer {{secrets.KEY}}') }],
      new Map([['KEY', 'k-1']]),
      (line) => logs.push(line),
    );
    expect(out.map((entry) => entry.server)).toEqual([stdio, { ...remote('Bearer k-1') }]);
    expect(logs).toEqual([]);
  });

  it('leaves out a server naming a secret the golem lacks, and logs names only', () => {
    const logs: string[] = [];
    const out = withSecrets(
      [{ server: remote('Bearer {{secrets.KEY}} {{secrets.OTHER}}') }],
      new Map([['KEY', 'k-1']]),
      (line) => logs.push(line),
    );
    expect(out).toEqual([]);
    expect(logs).toEqual(['secrets: MCP server executor left out, not granted: OTHER']);
    expect(logs.join('')).not.toContain('k-1');
  });

  it('leaves out a server whose filled header grows past 8000 characters', () => {
    const logs: string[] = [];
    const out = withSecrets(
      [{ server: remote('{{secrets.K}}'.repeat(3)) }],
      new Map([['K', 'x'.repeat(3000)]]),
      (line) => logs.push(line),
    );
    expect(out).toEqual([]);
    expect(logs).toEqual(['secrets: MCP server executor left out, header Authorization too long']);
  });

  it("reach the agent in a turn's MCP headers, never in the prompt", async () => {
    const store = await freshStore();
    store.saveMcpServer(nimbus.id, remote('Bearer {{secrets.KEY}}'));
    store.saveMcpServer(sharedMcpScope, { ...remote('{{secrets.KEY}}'), name: 'shared' });
    store.saveSecret('KEY', { value: 'k-secret-1', botIds: [nimbus.id] }, at);
    const turns: ModelTurn[] = [];
    const provider: ModelProvider = {
      id: 'acp',
      async *complete(turn) {
        turns.push(turn);
        yield 'hi';
      },
    };
    const logs: string[] = [];
    for (const botId of [nimbus.id, ledger.id]) {
      const run = runChatTurn(
        {
          store,
          provider,
          ids: () => crypto.randomUUID(),
          clock: () => new Date(at),
          gate: neverGate,
          log: (line) => logs.push(line),
        },
        { botId, content: 'call executor', requestId: `req-${botId}` },
      );
      for await (const _event of run) {
        // drain
      }
    }
    expect(turns[0]?.mcpServers).toEqual([
      remote('Bearer k-secret-1'),
      { ...remote('k-secret-1'), name: 'shared' },
    ]);
    expect(turns[1]?.mcpServers).toEqual([]);
    expect(logs.join('\n')).not.toContain('k-secret-1');
    const prompts = JSON.stringify(turns.map(({ mcpServers: _servers, ...rest }) => rest));
    expect(prompts).not.toContain('k-secret-1');
    expect(JSON.stringify(botMcpServers(store, nimbus.id))).not.toContain('k-secret-1');
  });
});

describe('the secrets routes', () => {
  async function start(): Promise<{ baseUrl: string; store: BotStore }> {
    const store = await freshStore();
    const server: Server = createGatewayServer({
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

  const call = (
    baseUrl: string,
    method: string,
    route: string,
    body?: unknown,
    token = gatewayToken,
  ) =>
    fetch(`${baseUrl}${route}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

  it('adds, changes, lists, and deletes a secret without ever answering its value', async () => {
    const { baseUrl } = await start();
    const created = await call(baseUrl, 'PUT', '/v1/secrets/API_KEY', {
      value: 'k-route-1',
      botIds: [nimbus.id],
    });
    expect(created.status).toBe(201);
    const createdText = await created.text();
    expect(createdText).not.toContain('k-route-1');
    expect(JSON.parse(createdText)).toEqual({
      name: 'API_KEY',
      allGolems: false,
      botIds: [nimbus.id],
      updatedAt: at,
      origin: 'owner',
      hosts: [],
    } satisfies SecretView);

    const changed = await call(baseUrl, 'PUT', '/v1/secrets/API_KEY', { allGolems: true });
    expect(changed.status).toBe(200);
    const list = await call(baseUrl, 'GET', '/v1/secrets');
    const listText = await list.text();
    expect(listText).not.toContain('k-route-1');
    expect(JSON.parse(listText)).toEqual({
      secrets: [
        {
          name: 'API_KEY',
          allGolems: true,
          botIds: [nimbus.id],
          updatedAt: at,
          origin: 'owner',
          hosts: [],
        },
      ],
    });

    expect((await call(baseUrl, 'DELETE', '/v1/secrets/API_KEY')).status).toBe(204);
    expect((await call(baseUrl, 'DELETE', '/v1/secrets/API_KEY')).status).toBe(404);
  });

  it('refuses a bad name, a header-breaking value, a new secret with no value, and a missing golem', async () => {
    const { baseUrl } = await start();
    expect((await call(baseUrl, 'PUT', '/v1/secrets/bad-name', { value: 'v' })).status).toBe(400);
    expect((await call(baseUrl, 'PUT', '/v1/secrets/K', { value: 'a\r\nX: 1' })).status).toBe(400);
    const noValue = await call(baseUrl, 'PUT', '/v1/secrets/K', { allGolems: true });
    expect(noValue.status).toBe(400);
    expect(await noValue.json()).toMatchObject({ error: { code: 'secret_needs_value' } });
    const missing = await call(baseUrl, 'PUT', '/v1/secrets/K', {
      value: 'v',
      botIds: ['22222222-2222-4222-8222-222222222222'],
    });
    expect(missing.status).toBe(404);
  });

  it('returns references only to an opted-in owner and clears them on replacement', async () => {
    const { baseUrl, store } = await start();
    const path = `/v1/bots/${nimbus.id}/mcp-servers`;
    const route = path + '/brave-search';
    const { env, ...plain } = search;
    store.saveSecret('SEARCH_KEY', { value: 'vault-value', botIds: [nimbus.id] }, at);
    expect(
      (await call(baseUrl, 'PUT', route, { ...plain, env: [{ name: 'KEY', value: 'literal' }] }))
        .status,
    ).toBe(400);
    expect((await call(baseUrl, 'PUT', route, search)).status).toBe(200);
    expect(await (await call(baseUrl, 'GET', path)).json()).toEqual({ servers: [plain] });
    expect(await (await call(baseUrl, 'GET', path + '?includeEnv=1')).json()).toEqual({
      servers: [search],
    });
    expect((await call(baseUrl, 'PUT', route, { askEachTool: true })).status).toBe(200);
    expect(store.listMcpServers(nimbus.id)).toEqual([{ ...plain, env, askEachTool: true }]);
    expect((await call(baseUrl, 'PUT', route, plain)).status).toBe(200);
    expect(store.listMcpServers(nimbus.id)).toEqual([{ ...plain, askEachTool: true }]);
  });

  it("refuses a member's header naming a secret, and keeps the routes the owner's", async () => {
    const { baseUrl, store } = await start();
    store.saveSecret('KEY', { value: 'k', botIds: [nimbus.id] }, at);
    const created = await call(baseUrl, 'POST', '/v1/members', { name: 'Ana' });
    const member = (await created.json()) as { id: string };
    const granted = await call(baseUrl, 'PATCH', `/v1/members/${member.id}`, {
      permissions: ['golems.chat', 'golems.configure'],
      golemIds: [nimbus.id],
      acknowledgeHostAccess: true,
    });
    expect(granted.status).toBe(200);
    const pairing = await call(baseUrl, 'POST', `/v1/members/${member.id}/pairing`, {
      name: 'Ana phone',
      platform: 'ios',
    });
    const { code } = (await pairing.json()) as { code: string };
    const redeemed = await fetch(`${baseUrl}/v1/pairing/redeem`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code }),
    });
    const { token } = (await redeemed.json()) as { token: string };

    const route = `/v1/bots/${nimbus.id}/mcp-servers/executor`;
    const { name: _name, ...body } = remote('Bearer {{secrets.KEY}}') as McpServer & {
      headers: unknown;
    };
    expect((await call(baseUrl, 'PUT', route, search, token)).status).toBe(403);
    const list = `/v1/bots/${nimbus.id}/mcp-servers`;
    store.saveMcpServer(nimbus.id, search);
    expect(
      await (await call(baseUrl, 'GET', list + '?includeEnv=1', undefined, token)).text(),
    ).not.toContain('SEARCH_KEY');
    expect(
      (await call(baseUrl, 'PUT', list + '/brave-search', { command: 'other' }, token)).status,
    ).toBe(403);
    expect((await call(baseUrl, 'DELETE', list + '/brave-search', undefined, token)).status).toBe(
      403,
    );
    store.deleteMcpServer(nimbus.id, search.name);
    const refused = await call(baseUrl, 'PUT', route, body, token);
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ error: { code: 'secrets_owner_only' } });
    expect(store.listMcpServers(nimbus.id)).toEqual([]);
    const plain = { ...body, headers: [{ name: 'X-Plain', value: 'kept' }] };
    expect((await call(baseUrl, 'PUT', route, plain, token)).status).toBe(200);
    expect(store.listMcpServers(nimbus.id)).toMatchObject([
      { headers: [{ name: 'X-Plain', value: 'kept' }] },
    ]);
    expect((await call(baseUrl, 'PUT', route, body)).status).toBe(200);

    expect((await call(baseUrl, 'GET', '/v1/secrets', undefined, token)).status).toBe(403);
    expect((await call(baseUrl, 'PUT', '/v1/secrets/X', { value: 'v' }, token)).status).toBe(403);
    expect((await call(baseUrl, 'DELETE', '/v1/secrets/KEY', undefined, token)).status).toBe(403);
  });
});
