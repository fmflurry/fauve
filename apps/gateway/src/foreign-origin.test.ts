import { mkdtemp, rm } from 'node:fs/promises';
import { request as httpRequest, type IncomingMessage, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { EchoModelProvider } from './echo-provider.js';
import { createGatewayServer, foreignOrigin } from './server.js';
import { openBotStore } from './store.js';

type Options = Parameters<typeof foreignOrigin>[1];

const options = { corsOrigin: '*' } as Options;

function request(headers: Record<string, string>, encrypted: boolean): IncomingMessage {
  return {
    headers,
    socket: { remoteAddress: '127.0.0.1', encrypted },
  } as unknown as IncomingMessage;
}

describe('same-origin page on the HTTPS listener', () => {
  it('is the app only when the page itself came over https', () => {
    const host = 'localhost';
    expect(foreignOrigin(request({ host, origin: 'https://localhost' }, true), options)).toBe(
      false,
    );
    expect(foreignOrigin(request({ host, origin: 'http://localhost' }, true), options)).toBe(true);
  });

  it('holds the same rule on its own loopback port', () => {
    const host = 'localhost:4938';
    expect(foreignOrigin(request({ host, origin: 'https://localhost:4938' }, true), options)).toBe(
      false,
    );
    expect(foreignOrigin(request({ host, origin: 'http://localhost:4938' }, true), options)).toBe(
      true,
    );
    expect(foreignOrigin(request({ host, origin: 'http://127.0.0.1:4938' }, true), options)).toBe(
      true,
    );
    expect(foreignOrigin(request({ host, origin: 'https://127.0.0.1:4938' }, true), options)).toBe(
      false,
    );
    expect(foreignOrigin(request({ host, origin: 'http://localhost:4200' }, true), options)).toBe(
      false,
    );
  });

  it('keeps the plain listener as it was', () => {
    const host = 'localhost:4937';
    expect(foreignOrigin(request({ host, origin: 'http://localhost:4937' }, false), options)).toBe(
      false,
    );
    expect(foreignOrigin(request({ host }, false), options)).toBe(false);
    expect(foreignOrigin(request({ host, origin: 'https://evil.example' }, false), options)).toBe(
      true,
    );
  });
});

describe('loopback cross-origin, DNS rebinding, and pairing redeem guards', () => {
  let cleanup: (() => Promise<void>) | undefined;

  afterEach(async () => {
    await cleanup?.();
    cleanup = undefined;
  });

  async function startLoopback(): Promise<{ baseUrl: string; port: number }> {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-loopback-guard-'));
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    const server: Server = createGatewayServer({
      store,
      provider: new EchoModelProvider(),
      corsOrigin: '*',
      ids: () => crypto.randomUUID(),
      clock: () => new Date('2026-12-18T12:00:00.000Z'),
      rateLimitMax: 180,
      rateLimitWindowMs: 10_000,
      bodyLimitBytes: 64 * 1024,
      trustLoopback: true,
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    if (address === null || typeof address === 'string') {
      throw new Error('no port');
    }
    cleanup = async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      store.close();
      await rm(dir, { recursive: true, force: true });
    };
    return { baseUrl: `http://127.0.0.1:${address.port}`, port: address.port };
  }

  function rawPost(
    port: number,
    route: string,
    headers: Record<string, string>,
    body: string,
  ): Promise<number> {
    return new Promise((resolve, reject) => {
      const req = httpRequest(
        {
          host: '127.0.0.1',
          port,
          method: 'POST',
          path: route,
          headers: {
            'content-type': 'application/json',
            'content-length': String(Buffer.byteLength(body)),
            ...headers,
          },
        },
        (res) => {
          res.resume();
          res.on('end', () => resolve(res.statusCode ?? 0));
        },
      );
      req.on('error', reject);
      req.end(body);
    });
  }

  it('refuses foreign origins and DNS-rebound Host headers on loopback owner routes', async () => {
    const { baseUrl, port } = await startLoopback();

    const evilBots = await fetch(`${baseUrl}/v1/bots`, {
      headers: { origin: 'https://evil.example' },
    });
    expect(evilBots.status).toBe(403);

    const evilPairing = await fetch(`${baseUrl}/v1/pairing`, {
      method: 'POST',
      headers: { origin: 'https://evil.example', 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Attacker', platform: 'darwin' }),
    });
    expect(evilPairing.status).toBe(403);

    const reboundHost = await rawPost(
      port,
      '/v1/pairing',
      { host: `evil.example:${port}` },
      JSON.stringify({ name: 'Rebound', platform: 'darwin' }),
    );
    expect(reboundHost).toBe(403);

    const trustedDev = await fetch(`${baseUrl}/v1/bots`, {
      headers: { origin: 'http://localhost:4200' },
    });
    expect(trustedDev.status).toBe(200);

    const trustedTauri = await fetch(`${baseUrl}/v1/bots`, {
      headers: { origin: 'tauri://localhost' },
    });
    expect(trustedTauri.status).toBe(200);

    const trustedCli = await fetch(`${baseUrl}/v1/bots`);
    expect(trustedCli.status).toBe(200);
  });

  it('rate-limits pairing code redemption independently of the global burst limit', async () => {
    const { baseUrl } = await startLoopback();
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 11; attempt += 1) {
      const response = await fetch(`${baseUrl}/v1/pairing/redeem`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: 'AAAAAAAA' }),
      });
      statuses.push(response.status);
    }
    expect(statuses.slice(0, 10).every((status) => status === 400)).toBe(true);
    expect(statuses[10]).toBe(429);
  });
});
