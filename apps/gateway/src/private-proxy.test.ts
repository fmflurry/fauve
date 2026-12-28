import { createServer, request, type Server } from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { startPrivateProxy, type PrivateProxy } from './private-proxy.js';

const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(closers.splice(0).map((close) => close()));
});

async function target(): Promise<{ port: number; hits: () => number }> {
  let hits = 0;
  const server: Server = createServer((_req, res) => {
    hits += 1;
    res.end('gateway data');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  closers.push(() => new Promise((resolve) => server.close(() => resolve())));
  return { port: (server.address() as AddressInfo).port, hits: () => hits };
}

async function proxy(options: Parameters<typeof startPrivateProxy>[0] = {}): Promise<PrivateProxy> {
  const started = await startPrivateProxy(options);
  closers.push(() => started.close());
  return started;
}

function viaProxy(through: PrivateProxy, url: string): Promise<{ status: number; body: string }> {
  return viaProxyWithin(through, url, 0);
}

function viaProxyWithin(
  through: PrivateProxy,
  url: string,
  timeoutMs: number,
): Promise<{ status: number; body: string }> {
  const { port } = new URL(through.url);
  return new Promise((resolve, reject) => {
    const req = request(
      { host: '127.0.0.1', port: Number(port), path: url, method: 'GET' },
      (res) => {
        let body = '';
        res.on('data', (chunk: Buffer) => (body += chunk.toString()));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
      },
    );
    if (timeoutMs > 0) {
      req.setTimeout(timeoutMs, () => {
        req.destroy(new Error('timed out'));
      });
    }
    req.on('error', reject);
    req.end();
  });
}

function tunnel(through: PrivateProxy, authority: string): Promise<string> {
  const { port } = new URL(through.url);
  return new Promise((resolve, reject) => {
    const socket = connect(Number(port), '127.0.0.1', () => {
      socket.write(`CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n\r\n`);
    });
    socket.once('data', (chunk: Buffer) => {
      resolve(chunk.toString().split('\r\n')[0] ?? '');
      socket.destroy();
    });
    socket.on('error', reject);
  });
}

describe("the bot browser's proxy", () => {
  it('refuses the gateway on loopback, by address and by a name that resolves there', async () => {
    const gateway = await target();
    const through = await proxy({ resolve: async () => ['127.0.0.1'] });
    expect((await viaProxy(through, `http://127.0.0.1:${gateway.port}/v1/settings`)).status).toBe(
      403,
    );
    expect((await viaProxy(through, `http://localhost:${gateway.port}/`)).status).toBe(403);
    expect((await viaProxy(through, `http://rebind.example:${gateway.port}/`)).status).toBe(403);
    expect(await tunnel(through, `127.0.0.1:${gateway.port}`)).toBe('HTTP/1.1 403 Forbidden');
    expect(await tunnel(through, `[::1]:${gateway.port}`)).toBe('HTTP/1.1 403 Forbidden');
    expect(gateway.hits()).toBe(0);
  });

  it('refuses a name when any resolved address is private, even if another is public', async () => {
    const through = await proxy({
      resolve: async () => ['93.184.216.34', '127.0.0.1'],
    });
    expect((await viaProxy(through, 'http://rebind.example/')).status).toBe(403);
  });

  it('answers 502 when every address is dead', async () => {
    const unavailable = createServer();
    await new Promise<void>((resolve) => unavailable.listen(0, '127.0.0.1', resolve));
    const port = (unavailable.address() as AddressInfo).port;
    await new Promise<void>((resolve) => unavailable.close(() => resolve()));
    const through = await proxy({
      isPrivate: () => false,
      resolve: async () => ['127.0.0.1'],
    });
    expect((await viaProxy(through, `http://public.example:${port}/page`)).status).toBe(502);
  });

  it('reaches the site when the first address is dead and a later one works', async () => {
    const site = await target();
    const through = await proxy({
      isPrivate: () => false,
      resolve: async () => ['2001:db8::1', '127.0.0.1'],
    });
    expect(await viaProxy(through, `http://public.example:${site.port}/page`)).toEqual({
      status: 200,
      body: 'gateway data',
    });
    expect(site.hits()).toBe(1);
  });

  it('reaches the site when the first address never answers', async () => {
    const site = await target();
    const through = await proxy({
      isPrivate: () => false,
      resolve: async () => ['192.0.2.1', '127.0.0.1'],
    });
    expect(await viaProxyWithin(through, `http://public.example:${site.port}/page`, 3_000)).toEqual(
      {
        status: 200,
        body: 'gateway data',
      },
    );
    expect(site.hits()).toBe(1);
  });

  it('forwards an allowed request to the address it checked, and opens an allowed tunnel', async () => {
    const site = await target();
    const through = await proxy({
      isPrivate: () => false,
      resolve: async () => ['127.0.0.1'],
    });
    expect(await viaProxy(through, `http://public.example:${site.port}/page`)).toEqual({
      status: 200,
      body: 'gateway data',
    });
    expect(await tunnel(through, `public.example:${site.port}`)).toBe(
      'HTTP/1.1 200 Connection Established',
    );
  });

  it('refuses a name that does not resolve, and anything but http in plain requests', async () => {
    const through = await proxy({
      resolve: async () => {
        throw new Error('ENOTFOUND');
      },
    });
    expect((await viaProxy(through, 'http://nowhere.invalid/')).status).toBe(403);
    expect((await viaProxy(through, 'ftp://8.8.8.8/')).status).toBe(403);
    expect((await viaProxy(through, '/not-absolute')).status).toBe(400);
  });

  it('refuses a tunnel to a port out of range, and keeps serving', async () => {
    const through = await proxy({ resolve: async () => ['93.184.216.34'] });
    expect(await tunnel(through, 'example.com:0')).toBe('HTTP/1.1 403 Forbidden');
    expect(await tunnel(through, 'example.com:70000')).toBe('HTTP/1.1 403 Forbidden');
  });

  it('survives a browser that resets a tunnel while its host is looked up', async () => {
    const through = await proxy({
      resolve: () => new Promise((done) => setTimeout(() => done(['93.184.216.34']), 100)),
    });
    const { port } = new URL(through.url);
    await new Promise<void>((done) => {
      const socket = connect(Number(port), '127.0.0.1', () => {
        socket.write('CONNECT example.com:443 HTTP/1.1\r\nHost: example.com:443\r\n\r\n');
        setTimeout(() => {
          socket.resetAndDestroy();
          done();
        }, 20);
      });
      socket.on('error', () => undefined);
    });
    await new Promise((done) => setTimeout(done, 200));
    expect(await tunnel(through, '127.0.0.1:1')).toBe('HTTP/1.1 403 Forbidden');
  });
});
