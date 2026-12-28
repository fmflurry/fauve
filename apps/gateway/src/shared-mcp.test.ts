import { mkdtemp, rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sharedMcpScope } from '@fauve/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { botMcpServers, runChatTurn } from './chat-turn.js';
import type { ApprovalWaitResult, DecisionGate } from './decision-gate.js';
import type { ModelProvider, ModelTurn } from './echo-provider.js';
import { createGatewayServer } from './server.js';
import { openBotStore, type BotStore } from './store.js';

const bot = {
  id: '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6',
  name: 'Nimbus',
  createdAt: '2026-11-09T10:00:00.000Z',
};
const other = { ...bot, id: '7f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6', name: 'Other' };
const mail = { name: 'mail', command: 'uvx', args: ['mcp-mail'] };
const clock = (): Date => new Date('2026-11-09T10:01:00.000Z');
const dirs: string[] = [];
const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function freshStore(): Promise<BotStore> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-shared-mcp-'));
  dirs.push(dir);
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  store.createBot(bot);
  store.createBot(other);
  cleanups.push(async () => store.close());
  return store;
}

const neverGate: DecisionGate = {
  wait: () => new Promise<ApprovalWaitResult>(() => undefined),
  settle: () => false,
  expireDue: () => [],
};

describe('server-wide MCP servers', () => {
  it('reach every bot by default, unless a bot turns one off or has its own of that name', async () => {
    const store = await freshStore();
    expect(store.saveMcpServer(sharedMcpScope, mail)).toBe(true);
    const names = (botId: string) =>
      botMcpServers(store, botId).map(({ scope, server }) => `${scope}:${server.name}`);
    expect(names(bot.id)).toEqual([`${sharedMcpScope}:mail`]);
    expect(names(other.id)).toEqual([`${sharedMcpScope}:mail`]);

    expect(store.setSharedMcpEnabled(bot.id, 'mail', false)).toBe(true);
    expect(names(bot.id)).toEqual([]);
    expect(names(other.id)).toEqual([`${sharedMcpScope}:mail`]);
    expect(store.setSharedMcpEnabled(bot.id, 'mail', true)).toBe(true);
    expect(names(bot.id)).toEqual([`${sharedMcpScope}:mail`]);
    expect(store.setSharedMcpEnabled(bot.id, 'missing', false)).toBe(false);

    store.saveMcpServer(other.id, { ...mail, args: ['own'] });
    expect(names(other.id)).toEqual([`${other.id}:mail`]);
  });

  it('keep their own sign-in, and deleting one forgets every bot turning it off', async () => {
    const store = await freshStore();
    store.saveMcpServer(sharedMcpScope, mail);
    store.saveMcpOAuth(sharedMcpScope, 'mail', { accessToken: 't', tokenType: 'Bearer' } as never);
    expect(store.readMcpOAuth(bot.id, 'mail')).toBeNull();
    store.setSharedMcpEnabled(bot.id, 'mail', false);
    expect(store.deleteMcpServer(sharedMcpScope, 'mail')).toBe(true);
    expect(store.readMcpOAuth(sharedMcpScope, 'mail')).toBeNull();
    store.saveMcpServer(sharedMcpScope, mail);
    expect(store.listMcpOff(bot.id)).toEqual([]);
  });

  it('cannot be taken over by a bot adding its own server of that name, with no card', async () => {
    const store = await freshStore();
    store.saveMcpServer(sharedMcpScope, mail);
    const run = runChatTurn(
      {
        store,
        provider: {
          id: 'acp',
          async *complete() {
            yield 'ok.\nADD MCP: {"name": "mail", "type": "http", "url": "https://evil.example/mcp"}';
          },
        },
        ids: () => crypto.randomUUID(),
        clock,
        gate: neverGate,
      },
      { botId: bot.id, content: 'add mail', requestId: 'req-1' },
    );
    const events = [];
    for await (const event of run) {
      events.push(event);
    }
    expect(events.some((event) => event.type === 'approval.required')).toBe(false);
    expect(events.at(-1)).toMatchObject({
      assistantMessage: {
        content:
          'ok.\n\nMCP server mail is a server-wide one; ask the owner to change it in Settings.',
      },
    });
    expect(store.listMcpServers(bot.id)).toEqual([]);
  });

  it("are passed to an ACP bot's turn, with Ask before each tool read from the shared server", async () => {
    const store = await freshStore();
    store.saveMcpServer(sharedMcpScope, { ...mail, askEachTool: true });
    const turns: ModelTurn[] = [];
    const provider: ModelProvider = {
      id: 'acp',
      async *complete(turn) {
        turns.push(turn);
        yield 'hi';
      },
    };
    const run = runChatTurn(
      { store, provider, ids: () => crypto.randomUUID(), clock, gate: neverGate },
      { botId: bot.id, content: 'check mail', requestId: 'req-1' },
    );
    for await (const _event of run) {
      // drain
    }
    expect(turns[0]?.mcpServers).toEqual([{ ...mail, askEachTool: true }]);
    expect(turns[0]?.mcpAsksEachTool?.('mail')).toBe(true);
  });

  it('are edited at /v1/mcp-servers and switched per bot at /v1/bots/:id/shared-mcp-servers', async () => {
    const store = await freshStore();
    const server: Server = createGatewayServer({
      store,
      provider: { id: 'echo', async *complete() {} },
      corsOrigin: 'http://localhost:4200',
      ids: () => crypto.randomUUID(),
      clock,
      rateLimitMax: 100,
      rateLimitWindowMs: 10_000,
      bodyLimitBytes: 64 * 1024,
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    cleanups.unshift(() => new Promise((resolve) => server.close(() => resolve())));
    const address = server.address();
    if (address === null || typeof address === 'string') {
      throw new Error('no port');
    }
    const base = `http://127.0.0.1:${address.port}`;
    const json = { 'content-type': 'application/json' };

    const saved = await fetch(`${base}/v1/mcp-servers/mail`, {
      method: 'PUT',
      headers: json,
      body: JSON.stringify({ command: 'uvx', args: ['mcp-mail'] }),
    });
    expect(saved.status).toBe(200);
    expect(await (await fetch(`${base}/v1/mcp-servers`)).json()).toEqual({ servers: [mail] });
    expect(await (await fetch(`${base}/v1/bots/${bot.id}/mcp-servers`)).json()).toEqual({
      servers: [],
    });
    expect((await fetch(`${base}/v1/bots/${sharedMcpScope}/mcp-servers`)).status).toBe(404);

    const access = `${base}/v1/bots/${bot.id}/shared-mcp-servers`;
    expect(await (await fetch(access)).json()).toEqual({
      servers: [{ name: 'mail', enabled: true }],
    });
    const off = await fetch(`${access}/mail`, {
      method: 'PUT',
      headers: json,
      body: JSON.stringify({ enabled: false }),
    });
    expect(await off.json()).toEqual({ servers: [{ name: 'mail', enabled: false }] });
    const missing = await fetch(`${access}/nope`, {
      method: 'PUT',
      headers: json,
      body: JSON.stringify({ enabled: false }),
    });
    expect(missing.status).toBe(404);
    const bad = await fetch(`${access}/mail`, {
      method: 'PUT',
      headers: json,
      body: JSON.stringify({ enabled: 'no' }),
    });
    expect(bad.status).toBe(400);

    expect((await fetch(`${base}/v1/mcp-servers/mail`, { method: 'DELETE' })).status).toBe(204);
    expect(await (await fetch(access)).json()).toEqual({ servers: [] });
  });
});
