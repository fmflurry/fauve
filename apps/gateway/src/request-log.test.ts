import { mkdtemp, rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { EchoModelProvider } from './echo-provider.js';
import { formatAgentTurn, formatGatewayRequest } from './request-log.js';
import { createGatewayServer } from './server.js';
import { openBotStore } from './store.js';

describe('formatAgentTurn', () => {
  it('names each phase of a turn in whole milliseconds', () => {
    expect(
      formatAgentTurn({
        botId: 'nimbus',
        resumed: true,
        startMs: 312.4,
        sessionMs: 540.6,
        firstWordMs: 4321,
        totalMs: 9000,
        steps: 2,
        contextTokens: 17_591,
      }),
    ).toBe(
      'agent turn: bot=nimbus session=resumed start=312ms open=541ms first=4321ms total=9000ms steps=2 context=17591',
    );
  });

  it('says what it does not know and stays on one line', () => {
    expect(
      formatAgentTurn({
        botId: undefined,
        resumed: false,
        startMs: Number.NaN,
        sessionMs: -4,
        firstWordMs: null,
        totalMs: 10,
        steps: 0,
        contextTokens: null,
      }),
    ).toBe(
      'agent turn: bot=unknown session=new start=0ms open=0ms first=none total=10ms steps=0 context=unknown',
    );
    expect(
      formatAgentTurn({
        botId: 'a\nb',
        resumed: false,
        startMs: 1,
        sessionMs: 1,
        firstWordMs: 1,
        totalMs: 1,
        steps: 0,
        contextTokens: 1,
      }),
    ).not.toContain('\n');
  });
});

describe('formatGatewayRequest', () => {
  it('keeps method, path, status, peer, and duration', () => {
    expect(
      formatGatewayRequest({
        method: 'GET',
        path: '/v1/bots',
        status: 200,
        peer: '127.0.0.1',
        durationMs: 4.2,
      }),
    ).toBe('GET /v1/bots 200 127.0.0.1 4ms');
  });

  it('drops a query string and fills missing method or peer', () => {
    expect(
      formatGatewayRequest({
        method: undefined,
        path: '/v1/bots?token=query-secret',
        status: 401,
        peer: '',
        durationMs: Number.NaN,
      }),
    ).toBe('GET /v1/bots 401 unknown 0ms');
    expect(
      formatGatewayRequest({
        method: 'GET',
        path: '?token=query-secret',
        status: 400,
        peer: '127.0.0.1',
        durationMs: 1,
      }),
    ).toBe('GET / 400 127.0.0.1 1ms');
  });

  it('stays on one line when the path contains a newline', () => {
    expect(
      formatGatewayRequest({
        method: 'GET',
        path: '/v1/bots\nPOST /health 200 injected',
        status: 200,
        peer: '127.0.0.1',
        durationMs: 1,
      }),
    ).toBe('GET /v1/botsPOST /health 200 injected 200 127.0.0.1 1ms');
  });
});

describe('gateway request log', () => {
  let cleanup: (() => Promise<void>) | undefined;

  afterEach(async () => {
    if (cleanup) {
      await cleanup();
      cleanup = undefined;
    }
  });

  it('logs the request line and leaves out the token and body', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-log-'));
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    const server = createGatewayServer({
      store,
      provider: new EchoModelProvider(),
      corsOrigin: 'http://localhost:4200',
      ids: () => '11111111-2222-4333-8444-555555555555',
      clock: () => new Date('2026-11-04T16:00:00.000Z'),
      rateLimitMax: 20,
      rateLimitWindowMs: 10_000,
      bodyLimitBytes: 1024,
    });
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const address = server.address();
    if (address === null || typeof address === 'string') {
      throw new Error('gateway test server did not bind a port');
    }
    cleanup = async () => {
      await closeServer(server);
      store.close();
      await rm(dir, { recursive: true, force: true });
    };
    const lines: string[] = [];
    const write = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((chunk: string | Uint8Array) => {
      lines.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'));
      return true;
    }) as typeof process.stdout.write;
    try {
      const response = await fetch(`http://127.0.0.1:${address.port}/v1/bots?token=query-secret`, {
        method: 'POST',
        headers: {
          authorization: 'Bearer super-secret-token',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ name: 'Nimbus', token: 'body-secret' }),
      });
      await response.arrayBuffer();
    } finally {
      process.stdout.write = write;
    }
    const logged = lines.find((line) => line.startsWith('POST /v1/bots '));
    expect(logged).toMatch(/^POST \/v1\/bots \d{3} 127\.0\.0\.1 \d+ms\n$/);
    const text = lines.join('');
    expect(text).not.toContain('super-secret-token');
    expect(text).not.toContain('body-secret');
    expect(text).not.toContain('query-secret');
    expect(text).not.toContain('authorization');
    expect(text).not.toContain('Bearer');
  });
});

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}
