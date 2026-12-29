import { mkdtemp, rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { EchoModelProvider } from './echo-provider.js';
import { createGatewayServer } from './server.js';
import { hostDeviceId, openBotStore, type BotStore } from './store.js';

const id = '11111111-2222-4333-8444-555555555555';
const shared = 'fauve-shared-token';
const proxyHeaders = {
  'x-forwarded-for': '100.64.0.8',
  'x-forwarded-host': 'fauve.tailnet.ts.net',
  'x-forwarded-proto': 'https',
  forwarded: 'for=100.64.0.8',
  'x-real-ip': '100.64.0.8',
  'tailscale-user-login': 'camille@github',
};

function routes(): { method: string; path: string }[] {
  return [
    { method: 'GET', path: '/health' },
    { method: 'GET', path: '/v1/bots' },
    { method: 'POST', path: '/v1/bots' },
    { method: 'GET', path: `/v1/bots/${id}` },
    { method: 'PATCH', path: `/v1/bots/${id}` },
    { method: 'GET', path: `/v1/bots/${id}/messages` },
    { method: 'POST', path: `/v1/bots/${id}/messages` },
    { method: 'GET', path: '/v1/approvals' },
    { method: 'GET', path: `/v1/approvals/${id}/audit` },
    { method: 'POST', path: `/v1/approvals/${id}` },
    { method: 'GET', path: `/v1/bots/${id}/routines` },
    { method: 'POST', path: `/v1/bots/${id}/routines` },
    { method: 'DELETE', path: `/v1/bots/${id}/routines/${id}` },
    { method: 'POST', path: `/v1/hooks/${id}` },
    { method: 'GET', path: '/v1/shared' },
    { method: 'GET', path: '/v1/skills' },
    { method: 'GET', path: '/v1/mcp/tools' },
    { method: 'GET', path: `/v1/bots/${id}/memory` },
    { method: 'GET', path: `/v1/bots/${id}/workspace` },
    { method: 'GET', path: `/v1/bots/${id}/skills` },
    { method: 'GET', path: `/v1/bots/${id}/browser` },
    { method: 'POST', path: `/v1/bots/${id}/browser/takeover` },
    { method: 'POST', path: `/v1/bots/${id}/browser/release` },
    { method: 'GET', path: `/v1/bots/${id}/browser/live` },
    { method: 'POST', path: `/v1/bots/${id}/browser/input` },
    { method: 'POST', path: `/v1/bots/${id}/browser/open` },
    { method: 'POST', path: `/v1/bots/${id}/browser/sign-in` },
    { method: 'POST', path: `/v1/bots/${id}/browser/sign-in-done` },
    { method: 'GET', path: `/v1/screenshots/${id}` },
    { method: 'GET', path: '/v1/tailscale' },
    { method: 'GET', path: '/v1/devices' },
    { method: 'POST', path: '/v1/pairing' },
    { method: 'GET', path: `/v1/pairing/${id}` },
    { method: 'DELETE', path: `/v1/pairing/${id}` },
    { method: 'POST', path: `/v1/devices/${hostDeviceId}/heartbeat` },
    { method: 'GET', path: `/v1/devices/${hostDeviceId}/commands` },
    { method: 'POST', path: `/v1/devices/${hostDeviceId}/commands/${id}` },
    { method: 'DELETE', path: `/v1/devices/${id}` },
  ];
}

let cleanup: (() => Promise<void>) | undefined;

afterEach(async () => {
  if (cleanup) {
    await cleanup();
    cleanup = undefined;
  }
});

async function start(trustLoopback = true): Promise<{ baseUrl: string; store: BotStore }> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-proxy-'));
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  const server = createGatewayServer({
    store,
    provider: new EchoModelProvider(),
    corsOrigin: 'http://localhost:4200',
    ids: () => '22222222-3333-4444-8555-666666666666',
    clock: () => new Date('2026-11-04T16:00:00.000Z'),
    rateLimitMax: 1000,
    rateLimitWindowMs: 10_000,
    bodyLimitBytes: 64 * 1024,
    token: shared,
    trustLoopback,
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
  return { baseUrl: `http://127.0.0.1:${address.port}`, store };
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

async function call(
  baseUrl: string,
  route: { method: string; path: string },
  headers: Record<string, string>,
): Promise<number> {
  const response = await fetch(`${baseUrl}${route.path}`, {
    method: route.method,
    headers:
      route.method === 'GET' || route.method === 'DELETE'
        ? headers
        : { ...headers, 'content-type': 'application/json' },
    body: route.method === 'GET' || route.method === 'DELETE' ? undefined : '{}',
  });
  await response.arrayBuffer();
  return response.status;
}

describe('proxied loopback authentication', () => {
  it('rejects a loopback request that carries any proxy or Tailscale header', async () => {
    const { baseUrl } = await start();
    const names = [
      'x-forwarded-for',
      'x-forwarded-host',
      'x-forwarded-proto',
      'forwarded',
      'x-real-ip',
      'tailscale-user-login',
    ];
    for (const name of names) {
      expect(await call(baseUrl, { method: 'GET', path: '/v1/devices' }, { [name]: 'peer' })).toBe(
        401,
      );
      expect(
        await call(
          baseUrl,
          { method: 'GET', path: '/v1/devices' },
          {
            [name]: 'peer',
            authorization: `Bearer ${shared}`,
          },
        ),
      ).toBe(200);
    }
  });

  it('rejects every protected route from a proxied loopback peer without a token', async () => {
    const { baseUrl } = await start();
    for (const route of routes()) {
      expect(await call(baseUrl, route, {}), `${route.method} ${route.path}`).not.toBe(401);
      expect(
        await call(baseUrl, route, proxyHeaders),
        `proxied ${route.method} ${route.path}`,
      ).toBe(401);
      expect(
        await call(baseUrl, route, { ...proxyHeaders, authorization: `Bearer ${shared}` }),
        `token ${route.method} ${route.path}`,
      ).not.toBe(401);
    }
  });

  it('requires a token for plain loopback only when the flag is off', async () => {
    const open = await start(true);
    expect(await call(open.baseUrl, { method: 'GET', path: '/v1/devices' }, {})).toBe(200);
    await cleanup?.();
    cleanup = undefined;
    const closed = await start(false);
    expect(await call(closed.baseUrl, { method: 'GET', path: '/v1/devices' }, {})).toBe(401);
    expect(
      await call(
        closed.baseUrl,
        { method: 'GET', path: '/v1/devices' },
        {
          authorization: `Bearer ${shared}`,
        },
      ),
    ).toBe(200);
    for (const route of routes()) {
      expect(await call(closed.baseUrl, route, {}), `untrusted ${route.method} ${route.path}`).toBe(
        401,
      );
    }
  });

  it('accepts a device token on a proxied loopback request and still redeems without one', async () => {
    const { baseUrl } = await start(false);
    const created = await fetch(`${baseUrl}/v1/pairing`, {
      method: 'POST',
      headers: { authorization: `Bearer ${shared}`, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Mini', platform: 'darwin' }),
    });
    expect(created.status).toBe(201);
    const code = ((await created.json()) as { code: string }).code;
    const redeemed = await fetch(`${baseUrl}/v1/pairing/redeem`, {
      method: 'POST',
      headers: { ...proxyHeaders, 'content-type': 'application/json' },
      body: JSON.stringify({ code }),
    });
    expect(redeemed.status).toBe(201);
    const session = (await redeemed.json()) as { device: { id: string }; token: string };
    const bots = await fetch(`${baseUrl}/v1/bots`, {
      headers: { ...proxyHeaders, authorization: `Bearer ${session.token}` },
    });
    expect(bots.status).toBe(200);
    const devices = await fetch(`${baseUrl}/v1/devices`, {
      headers: { ...proxyHeaders, authorization: `Bearer ${session.token}` },
    });
    expect(devices.status).toBe(403);
    const beat = await fetch(`${baseUrl}/v1/devices/${session.device.id}/heartbeat`, {
      method: 'POST',
      headers: {
        ...proxyHeaders,
        authorization: `Bearer ${session.token}`,
        'content-type': 'application/json',
      },
      body: '{}',
    });
    expect(beat.status).toBe(200);
    const anonymous = await fetch(`${baseUrl}/v1/pairing/redeem`, {
      method: 'POST',
      headers: { ...proxyHeaders, 'content-type': 'application/json' },
      body: JSON.stringify({ code: 'NOPECODE' }),
    });
    expect(anonymous.status).toBe(400);
  });
});

it('identifies pairing support without a token and keeps gateway details private', async () => {
  const { baseUrl } = await start(false);
  const marker = await fetch(baseUrl + '/v1/pairing/discovery', { headers: proxyHeaders });
  expect(marker.status).toBe(200);
  expect(marker.headers.get('cache-control')).toBe('no-store');
  expect(await marker.json()).toEqual({ service: 'fauve', pairing: 1 });
  expect(await call(baseUrl, { method: 'GET', path: '/health' }, proxyHeaders)).toBe(401);
  expect(await call(baseUrl, { method: 'POST', path: '/v1/pairing' }, proxyHeaders)).toBe(401);
});
