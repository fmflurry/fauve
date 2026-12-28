import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { exchangePinned, httpMcpCall, type HttpExchange } from './mcp-http.js';
import { readPrivateNetworks } from './private-networks.js';
import type { TailnetPin } from './tailnet-host.js';

const token = 'fauve-mcp-test-token';
const pi = 'http://pi.tailnet.ts.net:8080/mcp';

describe('streamable HTTP MCP', () => {
  it('does not open a connection to an address off the tailnet', async () => {
    const seen: string[] = [];
    const server = createServer((req, res) => {
      seen.push(req.url ?? '');
      res.end('no');
    });
    const port = await listen(server);
    const pin: TailnetPin = {
      address: '127.0.0.1',
      family: 4,
      hostname: 'pi.tailnet.ts.net',
      port,
      protocol: 'http:',
      path: '/mcp',
    };
    await expect(
      exchangePinned(pin, { headers: { accept: 'application/json' }, body: '{}' }),
    ).rejects.toThrow(/tailnet/i);
    expect(seen).toEqual([]);
    await close(server);
  });

  it('calls a fake server on a pinned tailnet address and keeps the token out of errors', async () => {
    const auths: string[] = [];
    const server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        auths.push(String(req.headers.authorization ?? ''));
        const message = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
          id?: number;
          method?: string;
        };
        if (message.method === 'initialize') {
          res.setHeader('mcp-session-id', 'sess-1');
          res.setHeader('content-type', 'application/json');
          res.end(
            JSON.stringify({
              jsonrpc: '2.0',
              id: message.id,
              result: { protocolVersion: '2025-03-26', capabilities: {} },
            }),
          );
          return;
        }
        if (message.method === 'notifications/initialized') {
          res.writeHead(202);
          res.end();
          return;
        }
        if (message.method === 'tools/list') {
          res.setHeader('content-type', 'text/event-stream');
          res.end(
            `event: message\ndata: ${JSON.stringify({
              jsonrpc: '2.0',
              id: message.id,
              result: { tools: [{ name: 'echo', description: 'Echo text' }] },
            })}\n\n`,
          );
          return;
        }
        res.statusCode = 500;
        res.end(token);
      });
    });
    const port = await listen(server);
    const exchange = proxy(port);
    const lookup = async () => [{ address: '100.64.0.8' }];
    const listed = await httpMcpCall(
      { url: pi, tokenEnv: 'FAUVE_MCP_TOKEN_PI' },
      'tools/list',
      {},
      { env: { FAUVE_MCP_TOKEN_PI: token }, lookup, exchange },
    );
    expect(listed).toMatchObject({ tools: [{ name: 'echo' }] });
    expect(auths.every((header) => header === `Bearer ${token}`)).toBe(true);
    const failure = httpMcpCall(
      { url: pi, tokenEnv: 'FAUVE_MCP_TOKEN_PI' },
      'tools/call',
      {},
      { env: { FAUVE_MCP_TOKEN_PI: token }, lookup, exchange },
    );
    await expect(failure).rejects.toThrow('MCP tool failed');
    await expect(failure).rejects.not.toThrow(token);
    await close(server);
  });

  it('stops when DNS returns anything off the tailnet and does not follow a redirect', async () => {
    const calls: string[] = [];
    const exchange: HttpExchange = async (pin) => {
      calls.push(pin.address);
      return { status: 302, headers: { location: 'http://127.0.0.1/mcp' }, body: token };
    };
    await expect(
      httpMcpCall(
        { url: pi, tokenEnv: null },
        'tools/list',
        {},
        {
          env: {},
          lookup: async () => [{ address: '100.64.0.8' }, { address: '8.8.8.8' }],
          exchange,
        },
      ),
    ).rejects.toMatchObject({ reason: 'off_tailnet' });
    expect(calls).toEqual([]);
    await expect(
      httpMcpCall(
        { url: pi, tokenEnv: null },
        'tools/list',
        {},
        { env: {}, lookup: async () => [{ address: '100.64.0.8' }], exchange },
      ),
    ).rejects.toMatchObject({ reason: 'failed' });
    expect(calls).toEqual(['100.64.0.8']);
    await expect(
      httpMcpCall(
        { url: 'http://127.0.0.1/mcp', tokenEnv: 'FAUVE_MCP_TOKEN_PI' },
        'tools/list',
        {},
        { env: { FAUVE_MCP_TOKEN_PI: token }, exchange },
      ),
    ).rejects.toMatchObject({ reason: 'off_tailnet' });
    expect(calls).toEqual(['100.64.0.8']);
  });

  it('calls a name that resolves into a network the host listed, and no other', async () => {
    const calls: string[] = [];
    const exchange: HttpExchange = async (pin) => {
      calls.push(`${pin.address} as ${pin.hostname}`);
      return { status: 302, headers: {}, body: '' };
    };
    const env = { FAUVE_PRIVATE_NETWORKS: '192.168.1.0/24' };
    const nas = { url: 'http://nas.home.arpa:8080/mcp', tokenEnv: null };
    await expect(
      httpMcpCall(
        nas,
        'tools/list',
        {},
        { env, lookup: async () => [{ address: '192.168.1.50' }], exchange },
      ),
    ).rejects.toMatchObject({ reason: 'failed' });
    expect(calls).toEqual(['192.168.1.50 as nas.home.arpa']);
    for (const address of ['192.168.2.50', '8.8.8.8', '127.0.0.1']) {
      await expect(
        httpMcpCall(nas, 'tools/list', {}, { env, lookup: async () => [{ address }], exchange }),
        address,
      ).rejects.toMatchObject({ reason: 'off_tailnet' });
    }
    await expect(
      httpMcpCall(
        nas,
        'tools/list',
        {},
        { env: {}, lookup: async () => [{ address: '192.168.1.50' }], exchange },
      ),
    ).rejects.toMatchObject({ reason: 'off_tailnet' });
    expect(calls).toEqual(['192.168.1.50 as nas.home.arpa']);
  });

  it('sends a token off the tailnet only over HTTPS', async () => {
    const calls: string[] = [];
    const exchange: HttpExchange = async (pin, init) => {
      calls.push(`${pin.protocol}//${pin.address} ${init.headers.authorization ?? 'no token'}`);
      return { status: 302, headers: {}, body: '' };
    };
    const env = { FAUVE_PRIVATE_NETWORKS: '192.168.1.0/24', FAUVE_MCP_TOKEN_PI: token };
    const lookup = async () => [{ address: '192.168.1.50' }];
    for (const url of ['http://192.168.1.50:8080/mcp', 'http://nas.home.arpa:8080/mcp']) {
      await expect(
        httpMcpCall(
          { url, tokenEnv: 'FAUVE_MCP_TOKEN_PI' },
          'tools/list',
          {},
          {
            env,
            lookup,
            exchange,
          },
        ),
        url,
      ).rejects.toMatchObject({ reason: 'token_clear_text' });
    }
    expect(calls).toEqual([]);
    await expect(
      httpMcpCall(
        { url: 'https://nas.home.arpa/mcp', tokenEnv: 'FAUVE_MCP_TOKEN_PI' },
        'tools/list',
        {},
        { env, lookup, exchange },
      ),
    ).rejects.toMatchObject({ reason: 'failed' });
    await expect(
      httpMcpCall(
        { url: 'http://192.168.1.50:8080/mcp', tokenEnv: null },
        'tools/list',
        {},
        {
          env,
          lookup,
          exchange,
        },
      ),
    ).rejects.toMatchObject({ reason: 'failed' });
    await expect(
      httpMcpCall(
        { url: pi, tokenEnv: 'FAUVE_MCP_TOKEN_PI' },
        'tools/list',
        {},
        {
          env,
          lookup: async () => [{ address: '100.64.0.8' }],
          exchange,
        },
      ),
    ).rejects.toMatchObject({ reason: 'failed' });
    expect(calls).toEqual([
      `https://192.168.1.50 Bearer ${token}`,
      'http://192.168.1.50 no token',
      `http://100.64.0.8 Bearer ${token}`,
    ]);
  });

  it('dials a listed network itself when no exchange is given', async () => {
    await expect(
      httpMcpCall(
        { url: 'http://192.0.2.1:9/mcp', tokenEnv: null },
        'tools/list',
        {},
        { env: { FAUVE_PRIVATE_NETWORKS: '192.0.2.0/24' }, timeoutMs: 200 },
      ),
    ).rejects.toMatchObject({ reason: 'unreachable' });
  });

  it('never opens a connection to loopback, even when listed', async () => {
    const seen: string[] = [];
    const server = createServer((req, res) => {
      seen.push(req.url ?? '');
      res.end('ok');
    });
    const port = await listen(server);
    const loopback: TailnetPin = {
      address: '127.0.0.1',
      family: 4,
      hostname: 'nas.home.arpa',
      port,
      protocol: 'http:',
      path: '/mcp',
    };
    const wide = readPrivateNetworks({ FAUVE_PRIVATE_NETWORKS: '127.0.0.0/8,192.168.1.0/24' });
    await expect(
      exchangePinned(loopback, { headers: {}, body: '{}' }, 1_000, wide),
    ).rejects.toThrow(/tailnet/i);
    expect(seen).toEqual([]);
    await close(server);
  });

  it('does not call the server when its token is missing or not a single line', async () => {
    const exchange: HttpExchange = async () => {
      throw new Error('called');
    };
    await expect(
      httpMcpCall(
        { url: pi, tokenEnv: 'FAUVE_MCP_TOKEN_PI' },
        'tools/list',
        {},
        { env: {}, exchange },
      ),
    ).rejects.toMatchObject({ reason: 'token_missing' });
    await expect(
      httpMcpCall(
        { url: pi, tokenEnv: 'FAUVE_MCP_TOKEN_PI' },
        'tools/list',
        {},
        { env: { FAUVE_MCP_TOKEN_PI: 'fauve\r\nsecret' }, exchange },
      ),
    ).rejects.toMatchObject({ reason: 'token_unusable' });
  });

  it('refuses a session id that could break the next header', async () => {
    const calls: string[] = [];
    const exchange: HttpExchange = async (_pin, init) => {
      calls.push(JSON.parse(init.body).method as string);
      return {
        status: 200,
        headers: { 'content-type': 'application/json', 'mcp-session-id': 'sess\r\nX-Injected: 1' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          result: { protocolVersion: '2025-03-26' },
        }),
      };
    };
    await expect(
      httpMcpCall(
        { url: pi, tokenEnv: null },
        'tools/list',
        {},
        { env: {}, lookup: async () => [{ address: '100.64.0.8' }], exchange },
      ),
    ).rejects.toMatchObject({ reason: 'failed' });
    expect(calls).toEqual(['initialize']);
  });
});

function proxy(port: number): HttpExchange {
  return async (pin, init) => {
    if (pin.address !== '100.64.0.8') {
      throw new Error('exchange saw a non-tailnet pin');
    }
    const response = await fetch(`http://127.0.0.1:${port}${pin.path}`, {
      method: 'POST',
      headers: init.headers,
      body: init.body,
      redirect: 'manual',
    });
    const headers: Record<string, string> = {};
    response.headers.forEach((value, key) => {
      headers[key] = value;
    });
    return { status: response.status, headers, body: await response.text() };
  };
}

function listen(server: Server): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address() as AddressInfo;
      resolve(address.port);
    });
  });
}

function close(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}
