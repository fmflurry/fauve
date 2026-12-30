import { mkdtemp, rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ServerEvent } from '@fauve/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { runChatTurn } from './chat-turn.js';
import type { ApprovalWaitResult, DecisionGate } from './decision-gate.js';
import { EchoModelProvider } from './echo-provider.js';
import { createHostMcpBridge } from './host-mcp.js';
import type { HttpExchange } from './mcp-http.js';
import { createGatewayServer } from './server.js';
import { openBotStore } from './store.js';

const fixture = path.join(path.dirname(fileURLToPath(import.meta.url)), '../fixtures/mcp-echo.mjs');
const pi = {
  name: 'pi',
  transport: 'http' as const,
  url: 'http://pi.tailnet.ts.net:8080/mcp',
  tokenEnv: 'FAUVE_MCP_TOKEN_PI',
};
const token = 'fauve-mcp-test-token';
const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('host mcp bridge', () => {
  it('keeps a bare tool name working for the one local server', async () => {
    const bridge = createHostMcpBridge({
      readEnv: () => ({
        FAUVE_MCP_COMMAND: process.execPath,
        FAUVE_MCP_ARGS: JSON.stringify([fixture]),
        FAUVE_MCP_SERVER_NAME: 'echo',
      }),
      readStored: () => [],
      writeStored: () => undefined,
    });
    await expect(bridge.listTools()).resolves.toEqual([
      { server: 'echo', name: 'echo', description: 'Echo text' },
    ]);
    await expect(bridge.callTool('echo', { text: 'ping' })).resolves.toBe('ping');
    await expect(bridge.callTool('echo.echo', { text: 'pong' })).resolves.toBe('pong');
    expect((await bridge.status?.())?.[0]).toMatchObject({
      name: 'echo',
      state: 'up',
      source: 'env',
    });
  });

  it('namespaces tools when a tailnet server is added and never returns its token', async () => {
    let stored: unknown = [];
    const bridge = createHostMcpBridge({
      readEnv: () => ({
        FAUVE_MCP_COMMAND: process.execPath,
        FAUVE_MCP_ARGS: JSON.stringify([fixture]),
        FAUVE_MCP_SERVER_NAME: 'echo',
        FAUVE_MCP_TOKEN_PI: token,
      }),
      readStored: () => stored,
      writeStored: (servers) => {
        stored = servers;
      },
      lookup: async () => [{ address: '100.64.0.8' }],
      exchange: canned('echo'),
    });
    const saved = await bridge.save?.({ servers: [pi] });
    expect(saved?.ok).toBe(true);
    expect(JSON.stringify(stored)).not.toContain(token);
    expect(JSON.stringify(saved)).not.toContain(token);
    const tools = await bridge.listTools();
    expect(tools.map((tool) => `${tool.server}.${tool.name}`).sort()).toEqual([
      'echo.echo',
      'pi.echo',
    ]);
    await expect(bridge.callTool('echo', { text: 'x' })).rejects.toThrow(/server\.tool/);
    await expect(bridge.callTool('pi.echo', { text: 'remote' })).resolves.toBe('remote');
    const status = await bridge.status?.();
    expect(status?.find((server) => server.name === 'pi')).toMatchObject({
      state: 'up',
      source: 'settings',
      tokenEnv: 'FAUVE_MCP_TOKEN_PI',
      target: pi.url,
    });
  });

  it('reaches a server on a network the host listed and says when one left it', async () => {
    let stored: unknown = [];
    let addresses = [{ address: '192.168.1.50' }];
    let clock = 0;
    const nas = { name: 'nas', transport: 'http' as const, url: 'http://nas.home.arpa:8080/mcp' };
    const bridge = createHostMcpBridge({
      readEnv: () => ({ FAUVE_PRIVATE_NETWORKS: '192.168.1.0/24' }),
      readStored: () => stored,
      writeStored: (servers) => {
        stored = servers;
      },
      lookup: async () => addresses,
      exchange: canned('echo'),
      now: () => clock,
    });
    const saved = await bridge.save?.({ servers: [nas] });
    expect(saved).toMatchObject({
      ok: true,
      servers: [{ name: 'nas', state: 'up', target: nas.url }],
    });
    await expect(bridge.callTool('nas.echo', { text: 'home' })).resolves.toBe('home');
    addresses = [{ address: '8.8.8.8' }];
    clock += 60_000;
    expect((await bridge.status?.())?.[0]).toMatchObject({
      name: 'nas',
      state: 'down',
      detail: 'Off the tailnet and the listed private networks',
    });
    await expect(bridge.callTool('nas.echo', { text: 'home' })).rejects.toThrow('MCP tool failed');
    const refused = await bridge.save?.({
      servers: [{ ...nas, url: 'http://127.0.0.1:4937/v1/pairing' }],
    });
    expect(refused).toMatchObject({ ok: false });
  });

  it('says when a named server off the tailnet would get its token over http', async () => {
    const bridge = createHostMcpBridge({
      readEnv: () => ({ FAUVE_PRIVATE_NETWORKS: '192.168.1.0/24', FAUVE_MCP_TOKEN_PI: token }),
      readStored: () => [
        {
          name: 'nas',
          transport: 'http',
          url: 'http://nas.home.arpa:8080/mcp',
          tokenEnv: 'FAUVE_MCP_TOKEN_PI',
        },
      ],
      writeStored: () => undefined,
      lookup: async () => [{ address: '192.168.1.50' }],
      exchange: canned('echo'),
    });
    expect((await bridge.status?.())?.[0]).toMatchObject({
      name: 'nas',
      state: 'down',
      detail: 'Token needs https off the tailnet',
    });
  });

  it('serves the list over HTTP and stores no token', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-host-mcp-'));
    dirs.push(dir);
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    const bridge = createHostMcpBridge({
      readEnv: () => ({ FAUVE_MCP_TOKEN_PI: token }),
      readStored: () => store.readHostMcpServers(),
      writeStored: (servers) => store.writeHostMcpServers(servers),
      lookup: async () => [{ address: '100.64.0.8' }],
      exchange: canned('ping'),
    });
    const server = createGatewayServer({
      store,
      provider: new EchoModelProvider(),
      corsOrigin: '*',
      ids: () => '00000000-0000-4000-8000-000000000010',
      clock: () => new Date('2026-11-14T12:00:00.000Z'),
      rateLimitMax: 100,
      rateLimitWindowMs: 10_000,
      bodyLimitBytes: 64 * 1024,
      mcp: bridge,
    });
    const base = await listen(server);
    const rejected = await fetch(`${base}/v1/mcp/bridge`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ servers: [{ ...pi, token }] }),
    });
    const rejectedBody = await rejected.text();
    expect(rejected.status).toBe(400);
    expect(rejectedBody).not.toContain(token);
    const saved = await fetch(`${base}/v1/mcp/bridge`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ servers: [pi] }),
    });
    expect(saved.status).toBe(200);
    const body = await saved.json();
    expect(body).toMatchObject({
      servers: [{ name: 'pi', state: 'up', source: 'settings', tokenEnv: 'FAUVE_MCP_TOKEN_PI' }],
    });
    expect(JSON.stringify(body)).not.toContain(token);
    expect(JSON.stringify(store.readHostMcpServers())).not.toContain(token);
    await close(server);
    store.close();
  });
});

describe('host mcp approvals', () => {
  it('always-allows one server tool and keeps an old rule on the legacy server', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-mcp-allow-'));
    dirs.push(dir);
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    const botId = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';
    store.createBot({ id: botId, name: 'Nimbus', createdAt: '2026-11-14T12:00:00.000Z' });
    store.insertAllowRule({
      id: '00000000-0000-4000-8000-0000000000aa',
      botId,
      action: 'mcp_call',
      createdAt: '2026-11-14T12:00:00.000Z',
    });
    const gate = new ManualGate();
    const ids = sequence();
    const calls: string[] = [];
    const mcp = {
      async listTools() {
        return [];
      },
      async callTool(name: string) {
        calls.push(name);
        return 'ok';
      },
      resolveTool(name: string) {
        if (name === 'echo' || name === 'echo.echo') {
          return { server: 'echo', tool: 'echo' };
        }
        if (name === 'pi.echo') {
          return { server: 'pi', tool: 'echo' };
        }
        return { error: 'Name the MCP tool as server.tool' };
      },
      legacyServer: () => 'echo',
    };
    const legacy = await turn(store, gate, mcp, ids, botId, '/do mcp_call echo {"text":"ping"}');
    expect(legacy).toBe('MCP echo.echo: ok');
    expect(calls).toEqual(['echo.echo']);
    const events: ServerEvent[] = [];
    const iterator = runChatTurn(deps(store, gate, mcp, ids), {
      botId,
      content: '/do mcp_call pi.echo {"text":"ping"}',
      requestId: 'req-pi',
    });
    for (let index = 0; index < 2; index += 1) {
      const next = await iterator.next();
      if (next.value !== undefined) {
        events.push(next.value);
      }
    }
    expect(events[1]).toMatchObject({
      type: 'approval.required',
      approval: { action: 'mcp:pi.echo' },
    });
    const finishing = iterator.next();
    gate.release('always_allow');
    const settled = await finishing;
    expect(settled.value).toMatchObject({ type: 'approval.settled', status: 'approved' });
    const done = await iterator.next();
    expect(done.value).toMatchObject({ type: 'chat.done' });
    const again = await turn(store, gate, mcp, ids, botId, '/do mcp_call pi.echo {"text":"ping"}');
    expect(again).toBe('MCP pi.echo: ok');
    expect(store.findAllowRule(botId, 'mcp:pi.echo')).not.toBeNull();
    expect(store.findAllowRule(botId, 'mcp:echo.echo')).toBeNull();
    store.close();
  });
});

function canned(text: string): HttpExchange {
  return async (_pin, init) => {
    const message = JSON.parse(init.body) as {
      id?: number;
      method?: string;
      params?: { arguments?: { text?: string } };
    };
    if (message.method === 'notifications/initialized') {
      return { status: 202, headers: {}, body: '' };
    }
    if (message.method === 'initialize') {
      return {
        status: 200,
        headers: { 'content-type': 'application/json', 'mcp-session-id': 'sess' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: message.id,
          result: { protocolVersion: '2025-03-26' },
        }),
      };
    }
    if (message.method === 'tools/list') {
      return {
        status: 200,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: message.id,
          result: { tools: [{ name: 'echo', description: 'Echo text' }] },
        }),
      };
    }
    return {
      status: 200,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: message.id,
        result: { content: [{ type: 'text', text: message.params?.arguments?.text ?? text }] },
      }),
    };
  };
}

class ManualGate implements DecisionGate {
  private resolve: ((result: ApprovalWaitResult) => void) | null = null;

  wait(): Promise<ApprovalWaitResult> {
    return new Promise((resolve) => {
      this.resolve = resolve;
    });
  }

  settle(_id: string, result: ApprovalWaitResult): boolean {
    const resolve = this.resolve;
    this.resolve = null;
    if (resolve === null) {
      return false;
    }
    resolve(result);
    return true;
  }

  expireDue(): string[] {
    return [];
  }

  release(result: ApprovalWaitResult): void {
    this.settle('ignored', result);
  }
}

function deps(
  store: ReturnType<typeof openBotStore>,
  gate: ManualGate,
  mcp: {
    listTools(): Promise<never[]>;
    callTool(name: string): Promise<string>;
    resolveTool(name: string): { server: string; tool: string } | { error: string };
    legacyServer(): string;
  },
  ids: () => string,
) {
  return {
    store,
    provider: new EchoModelProvider(),
    ids,
    clock: () => new Date('2026-11-14T12:00:00.000Z'),
    gate,
    sandboxRoot: '/tmp/fauve-mcp-sandbox',
    mcp,
  };
}

async function turn(
  store: ReturnType<typeof openBotStore>,
  gate: ManualGate,
  mcp: Parameters<typeof deps>[2],
  ids: () => string,
  botId: string,
  content: string,
): Promise<string> {
  const iterator = runChatTurn(deps(store, gate, mcp, ids), { botId, content, requestId: content });
  for await (const event of iterator) {
    if (event.type === 'chat.done') {
      return event.assistantMessage.content;
    }
    if (event.type === 'chat.error') {
      throw new Error(event.message);
    }
  }
  throw new Error('the turn ended without a reply');
}

function sequence(): () => string {
  let index = 0;
  return () => {
    index += 1;
    return `00000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}`;
  };
}

function listen(server: Server): Promise<string> {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (address === null || typeof address === 'string') {
        throw new Error('no port');
      }
      resolve(`http://127.0.0.1:${address.port}`);
    });
  });
}

function close(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}
