import { mkdtemp, rm } from 'node:fs/promises';
import { request, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseConnectorList, sharedMcpScope, type Office365SignIn } from '@fauve/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { appleAppsServer } from './mac-automation.js';
import type { Office365SignInManager } from './office365.js';
import { EchoModelProvider } from './echo-provider.js';
import { createGatewayServer } from './server.js';
import { openBotStore, type BotStore } from './store.js';

let cleanup: (() => Promise<void>) | undefined;

afterEach(async () => {
  if (cleanup) {
    await cleanup();
    cleanup = undefined;
  }
});

function fakeSignIn(initial: Office365SignIn['state'] = 'unknown'): Office365SignInManager {
  let current: Office365SignIn = {
    state: initial,
    account: null,
    verificationUrl: null,
    userCode: null,
    message: null,
    checkedAt: initial === 'unknown' ? null : '2026-11-16T09:00:00.000Z',
  };
  return {
    state: () => current,
    async start() {
      current = {
        state: 'pending',
        account: null,
        verificationUrl: 'https://login.microsoft.com/device',
        userCode: 'GUF8SQ3N7',
        message: null,
        checkedAt: '2026-11-16T10:00:00.000Z',
      };
      return current;
    },
    async verify() {
      current = {
        state: 'signed-in',
        account: 'camille@contoso.com',
        verificationUrl: null,
        userCode: null,
        message: null,
        checkedAt: '2026-11-16T10:00:00.000Z',
      };
      return current;
    },
    async signOut() {
      current = {
        state: 'signed-out',
        account: null,
        verificationUrl: null,
        userCode: null,
        message: null,
        checkedAt: '2026-11-16T10:00:00.000Z',
      };
      return current;
    },
  };
}

async function start(options?: { withApple?: boolean; signIn?: Office365SignInManager }): Promise<{
  baseUrl: string;
  store: BotStore;
  hostHeaders: HeadersInit;
  phoneHeaders: HeadersInit;
}> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-connectors-'));
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  let index = 0;
  const server = createGatewayServer({
    store,
    provider: new EchoModelProvider(),
    ...(options?.withApple === false ? {} : { appleAppsServer }),
    ...(options?.signIn === undefined ? {} : { office365SignIn: options.signIn }),
    corsOrigin: 'http://localhost:4200',
    ids: () => {
      index += 1;
      return `00000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}`;
    },
    clock: () => new Date('2026-11-16T10:00:00.000Z'),
    now: () => new Date('2026-11-16T10:00:00.000Z'),
    rateLimitMax: 200,
    rateLimitWindowMs: 10_000,
    bodyLimitBytes: 64 * 1024,
    approvalTimeoutMs: 5_000,
    token: 'shared-secret',
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('gateway test server did not bind a port');
  }
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const hostHeaders = {
    authorization: 'Bearer shared-secret',
    'content-type': 'application/json',
  };
  const created = await fetch(`${baseUrl}/v1/pairing`, {
    method: 'POST',
    headers: hostHeaders,
    body: JSON.stringify({ name: 'Phone', platform: 'ios' }),
  });
  const pairing = (await created.json()) as { code: string };
  const redeemed = await fetch(`${baseUrl}/v1/pairing/redeem`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code: pairing.code }),
  });
  const session = (await redeemed.json()) as { token: string };
  cleanup = async () => {
    await closeServer(server);
    store.close();
    await rm(dir, { recursive: true, force: true });
  };
  return {
    baseUrl,
    store,
    hostHeaders,
    phoneHeaders: { authorization: `Bearer ${session.token}`, 'content-type': 'application/json' },
  };
}

function rawStatus(
  url: string,
  options: { method?: string; headers?: Record<string, string> },
): Promise<number> {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const req = request(
      {
        hostname: target.hostname,
        port: target.port,
        path: target.pathname,
        method: options.method ?? 'GET',
        headers: options.headers ?? {},
      },
      (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode ?? 0));
      },
    );
    req.on('error', reject);
    req.end();
  });
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

async function list(baseUrl: string, headers: HeadersInit) {
  const reply = await fetch(`${baseUrl}/v1/connectors`, { headers });
  expect(reply.status).toBe(200);
  const parsed = parseConnectorList(await reply.json());
  expect(parsed.success).toBe(true);
  if (!parsed.success) {
    throw new Error('connector list is invalid');
  }
  return parsed.data;
}

describe('connectors', () => {
  it('lists every connector with its server-wide switch and the host flag', async () => {
    const { baseUrl, hostHeaders, phoneHeaders } = await start();
    const host = await list(baseUrl, hostHeaders);
    expect(host.hostDevice).toBe(true);
    expect(host.connectors.map((entry) => [entry.id, entry.serverName, entry.enabled])).toEqual([
      ['apple-apps', 'apple-apps', false],
      ['office365', 'office365', false],
    ]);
    expect(host.connectors[0]?.hostOnly).toBe(true);

    const phone = await list(baseUrl, phoneHeaders);
    expect(phone.hostDevice).toBe(false);
    expect(phone.connectors).toHaveLength(2);
  });

  it('saves and removes the Microsoft 365 server-wide server from the switch', async () => {
    const { baseUrl, store, hostHeaders } = await start();
    const on = await fetch(`${baseUrl}/v1/connectors/office365`, {
      method: 'PUT',
      headers: hostHeaders,
      body: JSON.stringify({ enabled: true }),
    });
    expect(on.status).toBe(200);
    const saved = parseConnectorList(await on.json());
    expect(saved.success && saved.data.connectors[1]?.enabled).toBe(true);
    const servers = store.listMcpServers(sharedMcpScope);
    expect(servers.map((entry) => entry.name)).toEqual(['office365']);
    expect(servers[0]?.askEachTool).toBe(true);

    const off = await fetch(`${baseUrl}/v1/connectors/office365`, {
      method: 'PUT',
      headers: hostHeaders,
      body: JSON.stringify({ enabled: false }),
    });
    expect(off.status).toBe(200);
    expect(store.listMcpServers(sharedMcpScope)).toEqual([]);
  });

  it('tells only the host what a stop would cut (ADR 0252)', async () => {
    const { baseUrl, hostHeaders, phoneHeaders } = await start();
    const host = await fetch(`${baseUrl}/v1/host/activity`, { headers: hostHeaders });
    expect(host.status).toBe(200);
    const phone = await fetch(`${baseUrl}/v1/host/activity`, { headers: phoneHeaders });
    expect(phone.status).toBe(403);
    expect(((await phone.json()) as { error: { code: string } }).error.code).toBe('host_only');
  });

  it('lets a paired phone switch Microsoft 365 but never Apple apps', async () => {
    const { baseUrl, store, phoneHeaders } = await start();
    const office = await fetch(`${baseUrl}/v1/connectors/office365`, {
      method: 'PUT',
      headers: phoneHeaders,
      body: JSON.stringify({ enabled: true }),
    });
    expect(office.status).toBe(200);
    expect(store.listMcpServers(sharedMcpScope)).toHaveLength(1);

    const apple = await fetch(`${baseUrl}/v1/connectors/apple-apps`, {
      method: 'PUT',
      headers: phoneHeaders,
      body: JSON.stringify({ enabled: true }),
    });
    expect(apple.status).toBe(403);
    expect(((await apple.json()) as { error: { code: string } }).error.code).toBe('host_only');
  });

  it('answers 409 for a connector this host cannot offer', async () => {
    const { baseUrl, hostHeaders } = await start({ withApple: false });
    const listOffMac = await list(baseUrl, hostHeaders);
    expect(listOffMac.connectors[0]).toMatchObject({ available: false, enabled: false });
    const apple = await fetch(`${baseUrl}/v1/connectors/apple-apps`, {
      method: 'PUT',
      headers: hostHeaders,
      body: JSON.stringify({ enabled: true }),
    });
    expect(apple.status).toBe(409);
    expect(((await apple.json()) as { error: { code: string } }).error.code).toBe(
      'connector_unavailable',
    );
  });

  it('refuses an unknown connector and a body that is not a switch', async () => {
    const { baseUrl, hostHeaders } = await start();
    const unknown = await fetch(`${baseUrl}/v1/connectors/gmail`, {
      method: 'PUT',
      headers: hostHeaders,
      body: JSON.stringify({ enabled: true }),
    });
    expect(unknown.status).toBe(404);
    const invalid = await fetch(`${baseUrl}/v1/connectors/office365`, {
      method: 'PUT',
      headers: hostHeaders,
      body: JSON.stringify({ enabled: 'yes' }),
    });
    expect(invalid.status).toBe(400);
  });

  it('drives the Microsoft 365 sign-in from the host only', async () => {
    const signIn = fakeSignIn();
    const { baseUrl, hostHeaders, phoneHeaders } = await start({ signIn });
    const started = await fetch(`${baseUrl}/v1/connectors/office365/sign-in`, {
      method: 'POST',
      headers: hostHeaders,
    });
    expect(started.status).toBe(200);
    const pending = parseConnectorList(await started.json());
    expect(pending.success && pending.data.connectors[1]?.signIn).toMatchObject({
      state: 'pending',
      verificationUrl: 'https://login.microsoft.com/device',
      userCode: 'GUF8SQ3N7',
    });

    const phone = await list(baseUrl, phoneHeaders);
    expect(phone.connectors[1]?.signIn).toMatchObject({
      state: 'pending',
      verificationUrl: null,
      userCode: null,
    });

    const checked = await fetch(`${baseUrl}/v1/connectors/office365/sign-in/check`, {
      method: 'POST',
      headers: hostHeaders,
    });
    const signedIn = parseConnectorList(await checked.json());
    expect(signedIn.success && signedIn.data.connectors[1]?.signIn).toMatchObject({
      state: 'signed-in',
      account: 'camille@contoso.com',
    });

    const signedOut = await fetch(`${baseUrl}/v1/connectors/office365/sign-in`, {
      method: 'DELETE',
      headers: hostHeaders,
    });
    const out = parseConnectorList(await signedOut.json());
    expect(out.success && out.data.connectors[1]?.signIn?.state).toBe('signed-out');

    const phoneStart = await fetch(`${baseUrl}/v1/connectors/office365/sign-in`, {
      method: 'POST',
      headers: phoneHeaders,
    });
    expect(phoneStart.status).toBe(403);
  });

  it('refuses a page from another origin and still answers the app', async () => {
    const { baseUrl, hostHeaders } = await start();
    const foreign = { ...hostHeaders, origin: 'https://evil.example' };
    const read = await fetch(`${baseUrl}/v1/connectors`, { headers: foreign });
    expect(read.status).toBe(403);
    expect(((await read.json()) as { error: { code: string } }).error.code).toBe(
      'cross_origin_denied',
    );
    const started = await fetch(`${baseUrl}/v1/connectors/office365/sign-in`, {
      method: 'POST',
      headers: foreign,
    });
    expect(started.status).toBe(403);

    const same = await fetch(`${baseUrl}/v1/connectors`, {
      headers: { ...hostHeaders, origin: baseUrl },
    });
    expect(same.status).toBe(200);
    const dev = await fetch(`${baseUrl}/v1/connectors`, {
      headers: { ...hostHeaders, origin: 'http://localhost:4200' },
    });
    expect(dev.status).toBe(200);

    const local = await fetch(`${baseUrl}/v1/connectors`, {
      headers: { ...hostHeaders, origin: 'http://localhost:9999' },
    });
    expect(local.status).toBe(403);
  });

  it('refuses a rebound page that reaches loopback under its own name', async () => {
    const { baseUrl } = await start();
    const auth = { authorization: 'Bearer shared-secret' };
    const rebound = await rawStatus(`${baseUrl}/v1/connectors`, {
      headers: { ...auth, host: 'evil.example:4937', origin: 'http://evil.example:4937' },
    });
    expect(rebound).toBe(403);
    const reboundRead = await rawStatus(`${baseUrl}/v1/connectors`, {
      headers: { ...auth, host: 'evil.example:4937' },
    });
    expect(reboundRead).toBe(403);
    const started = await rawStatus(`${baseUrl}/v1/connectors/office365/sign-in`, {
      method: 'POST',
      headers: { ...auth, host: 'evil.example:4937', origin: 'http://evil.example:4937' },
    });
    expect(started).toBe(403);
  });
});
