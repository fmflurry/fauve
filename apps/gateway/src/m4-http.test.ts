import { access, mkdtemp, rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  consumeSseBuffer,
  parseDeviceSession,
  parsePairingCode,
  type ServerEvent,
} from '@fauve/shared';
import { afterEach, assert, describe, expect, it } from 'vitest';
import { runDeviceNodeOnce } from './device-node.js';
import { EchoModelProvider } from './echo-provider.js';
import { createGatewayServer } from './server.js';
import { hostDeviceId, openBotStore, type BotStore } from './store.js';
import { tailscaleCommand } from './tailscale.js';

function ids(): () => string {
  let index = 0;
  return () => {
    index += 1;
    return `00000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}`;
  };
}

let cleanup: (() => Promise<void>) | undefined;

afterEach(async () => {
  if (cleanup) {
    await cleanup();
    cleanup = undefined;
  }
});

async function start(options?: {
  token?: string;
  peerAddress?: string;
  tailscale?: {
    mode: 'off' | 'mock' | 'serve';
    hostname: string | null;
    url: string | null;
    command: string;
  };
}): Promise<{ baseUrl: string; store: BotStore; sandbox: string }> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-m4-'));
  const sandbox = path.join(dir, 'sandbox');
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  const server = createGatewayServer({
    autonomousOn: false,
    store,
    provider: new EchoModelProvider(),
    corsOrigin: 'http://localhost:4200',
    ids: ids(),
    clock: () => new Date('2026-11-04T16:00:00.000Z'),
    now: () => new Date(),
    rateLimitMax: 100,
    rateLimitWindowMs: 10_000,
    bodyLimitBytes: 64 * 1024,
    sandboxRoot: sandbox,
    approvalTimeoutMs: 5_000,
    token: options?.token,
    tailscale: options?.tailscale,
    peerAddress: options?.peerAddress === undefined ? undefined : () => options.peerAddress,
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
  return { baseUrl: `http://127.0.0.1:${address.port}`, store, sandbox };
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

async function readUntil(
  response: Response,
  ready: (events: ServerEvent[]) => boolean,
): Promise<{ events: ServerEvent[]; finish: () => Promise<ServerEvent[]> }> {
  if (response.body === null) {
    throw new Error('missing stream');
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const events: ServerEvent[] = [];
  const pull = async (): Promise<void> => {
    const chunk = await reader.read();
    if (chunk.done) {
      return;
    }
    buffer += decoder.decode(chunk.value, { stream: true });
    const consumed = consumeSseBuffer(buffer);
    buffer = consumed.rest;
    events.push(...consumed.events);
  };
  while (!ready(events)) {
    const before = events.length;
    await pull();
    if (events.length === before) {
      break;
    }
  }
  return {
    events,
    finish: async () => {
      while (!events.some((event) => event.type === 'chat.done' || event.type === 'chat.error')) {
        const before = events.length;
        await pull();
        if (events.length === before) {
          break;
        }
      }
      return events;
    },
  };
}

describe('devices and pairing', () => {
  it('lets a paired owner issue, track and cancel codes for other devices', async () => {
    const { baseUrl } = await start({ token: 'shared-secret', peerAddress: '100.64.0.2' });
    const url = `${baseUrl}/v1/pairing`;
    const issue = async (token: string, name: string, platform: string) => {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
          origin: 'tauri://localhost',
        },
        body: JSON.stringify({ name, platform }),
      });
      expect(response.status).toBe(201);
      const pairing = parsePairingCode(await response.json());
      assert(pairing.success && pairing.data.id, 'Expected a pairing code with a status ID');
      return pairing.data;
    };
    const redeem = (code: string) =>
      fetch(`${url}/redeem`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code }),
      });

    const desktop = await issue('shared-secret', 'Mac', 'darwin');
    const session = await redeem(desktop.code);
    expect(session.status).toBe(201);
    const owner = parseDeviceSession(await session.json());
    assert(owner.success, 'Expected a paired desktop session');
    const { token } = owner.data;
    const headers = { authorization: `Bearer ${token}` };
    const me = await fetch(`${baseUrl}/v1/me`, { headers });
    expect(await me.json()).toMatchObject({ member: { owner: true }, hostDevice: false });

    const phone = await issue(token, 'Phone', 'ios');
    const statusUrl = `${url}/${phone.id}`;
    const status = () => fetch(statusUrl, { headers }).then((res) => res.json());
    const foreign = await fetch(statusUrl, {
      method: 'DELETE',
      headers: { ...headers, origin: 'https://other.example' },
    });
    expect(foreign.status).toBe(403);
    expect(await status()).toEqual({ state: 'pending' });
    expect((await redeem(phone.code)).status).toBe(201);
    expect(await status()).toEqual({ state: 'paired' });
    expect((await redeem(phone.code)).status).toBe(400);

    const pc = await issue(token, 'PC', 'linux');
    const cancelled = await fetch(`${url}/${pc.id}`, { method: 'DELETE', headers });
    expect(await cancelled.json()).toEqual({ state: 'expired' });
    expect((await redeem(pc.code)).status).toBe(400);
  });

  it('cancels a pending QR without putting the code in the URL', async () => {
    const { baseUrl } = await start();
    const headers = { 'content-type': 'application/json' };
    const created = await fetch(`${baseUrl}/v1/pairing`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: 'Phone', platform: 'ios' }),
    });
    const { id, code } = (await created.json()) as { id: string; code: string };
    const cancelled = await fetch(`${baseUrl}/v1/pairing/${id}`, { method: 'DELETE' });
    expect(await cancelled.json()).toEqual({ state: 'expired' });
    const redeemed = await fetch(`${baseUrl}/v1/pairing/redeem`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ code }),
    });
    expect(redeemed.status).toBe(400);
  });

  it('pairs a phone off loopback, queues in local, and lets the node finish it', async () => {
    const { baseUrl, sandbox } = await start({
      token: 'shared-secret',
      peerAddress: '100.64.0.2',
      tailscale: {
        mode: 'mock',
        hostname: 'fauve.tailnet.ts.net',
        url: 'https://fauve.tailnet.ts.net',
        command: tailscaleCommand,
      },
    });
    const hostHeaders = {
      authorization: 'Bearer shared-secret',
      'content-type': 'application/json',
    };
    const closed = await fetch(`${baseUrl}/v1/bots`);
    expect(closed.status).toBe(401);
    const status = await fetch(`${baseUrl}/v1/tailscale`, { headers: hostHeaders });
    expect(await status.json()).toEqual({
      mode: 'mock',
      hostname: 'fauve.tailnet.ts.net',
      url: 'https://fauve.tailnet.ts.net',
      command: 'tailscale serve --bg 4937',
    });
    const created = await fetch(`${baseUrl}/v1/pairing`, {
      method: 'POST',
      headers: hostHeaders,
      body: JSON.stringify({ name: 'Phone', platform: 'ios' }),
    });
    expect(created.status).toBe(201);
    const pairing = (await created.json()) as { id: string; code: string };
    const statusUrl = `${baseUrl}/v1/pairing/${pairing.id}`;
    expect(await (await fetch(statusUrl, { headers: hostHeaders })).json()).toEqual({
      state: 'pending',
    });
    expect(pairing.code).toMatch(/^[A-Z2-9]{8}$/);
    const redeemed = await fetch(`${baseUrl}/v1/pairing/redeem`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: pairing.code.toLowerCase() }),
    });
    expect(redeemed.status).toBe(201);
    const session = (await redeemed.json()) as {
      device: { id: string; role: string; name: string };
      token: string;
    };
    expect(session.device).toMatchObject({ name: 'Phone', role: 'phone' });
    expect(session.token).toMatch(/^[a-f0-9]{64}$/);
    const again = await fetch(`${baseUrl}/v1/pairing/redeem`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: pairing.code }),
    });
    expect(again.status).toBe(400);
    const phoneHeaders = {
      authorization: `Bearer ${session.token}`,
      'content-type': 'application/json',
    };
    expect(await (await fetch(statusUrl, { headers: hostHeaders })).json()).toEqual({
      state: 'paired',
    });
    expect(await (await fetch(statusUrl, { headers: phoneHeaders })).json()).toEqual({
      state: 'paired',
    });
    const forbidden = await fetch(`${baseUrl}/v1/devices`, { headers: phoneHeaders });
    expect(forbidden.status).toBe(403);
    const signIn = await fetch(`${baseUrl}/v1/agents/opencode/sign-ins/opencode-go`, {
      method: 'PUT',
      headers: phoneHeaders,
      body: JSON.stringify({ key: 'demo-token-11111' }),
    });
    expect(signIn.status).toBe(403);
    const install = await fetch(`${baseUrl}/v1/agents/custom/install`, {
      method: 'POST',
      headers: phoneHeaders,
    });
    expect(install.status).toBe(404);
    expect(((await install.json()) as { error: { code: string } }).error.code).toBe(
      'agent_not_installable',
    );
    const state = await fetch(`${baseUrl}/v1/apple-apps`, { headers: phoneHeaders });
    expect(state.status).toBe(200);
    expect(await state.json()).toMatchObject({ connected: false, hostDevice: false });
    const apple = await fetch(`${baseUrl}/v1/apple-apps/access`, {
      method: 'POST',
      headers: phoneHeaders,
    });
    expect(apple.status).toBe(403);
    const connect = await fetch(`${baseUrl}/v1/apple-apps`, {
      method: 'POST',
      headers: phoneHeaders,
    });
    expect(connect.status).toBe(403);
    const bot = await fetch(`${baseUrl}/v1/bots`, {
      method: 'POST',
      headers: hostHeaders,
      body: JSON.stringify({ name: 'Nimbus' }),
    });
    const botId = ((await bot.json()) as { id: string }).id;
    const chat = await fetch(`${baseUrl}/v1/bots/${botId}/messages`, {
      method: 'POST',
      headers: phoneHeaders,
      body: JSON.stringify({ content: 'in local ping', requestId: 'req-local' }),
    });
    const events = consumeSseBuffer(await chat.text()).events;
    expect(events.at(-1)).toMatchObject({
      type: 'chat.done',
      assistantMessage: { content: 'Queued on Phone.', sourceDeviceId: null, screenshotId: null },
    });
    expect(events[0]).toMatchObject({
      type: 'chat.ack',
      userMessage: { sourceDeviceId: session.device.id, content: 'in local ping' },
    });
    const nodeRoot = path.join(sandbox, 'node');
    const ran = await runDeviceNodeOnce({
      baseUrl,
      token: session.token,
      deviceId: session.device.id,
      root: nodeRoot,
    });
    expect(ran).toBe(1);
    const messages = await fetch(`${baseUrl}/v1/bots/${botId}/messages`, { headers: hostHeaders });
    expect(await messages.json()).toMatchObject({
      messages: [
        { role: 'user', content: 'in local ping' },
        { role: 'assistant', content: 'Queued on Phone.' },
        { role: 'assistant', content: 'Ran on Phone: Ran locally: ping' },
      ],
    });
    const revoked = await fetch(`${baseUrl}/v1/devices/${session.device.id}`, {
      method: 'DELETE',
      headers: hostHeaders,
    });
    expect(revoked.status).toBe(200);
    const hostRevoke = await fetch(`${baseUrl}/v1/devices/${hostDeviceId}`, {
      method: 'DELETE',
      headers: hostHeaders,
    });
    expect(hostRevoke.status).toBe(403);
    const after = await fetch(`${baseUrl}/v1/bots`, { headers: phoneHeaders });
    expect(after.status).toBe(401);
  });

  it('queues a local write only after approval and writes the node sandbox', async () => {
    const { baseUrl, sandbox } = await start();
    const botResponse = await fetch(`${baseUrl}/v1/bots`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Nimbus' }),
    });
    const botId = ((await botResponse.json()) as { id: string }).id;
    const pairing = await fetch(`${baseUrl}/v1/pairing`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Linux', platform: 'linux' }),
    });
    const code = ((await pairing.json()) as { code: string }).code;
    const session = (await (
      await fetch(`${baseUrl}/v1/pairing/redeem`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code }),
      })
    ).json()) as { device: { id: string }; token: string };
    const denied = await fetch(`${baseUrl}/v1/bots/${botId}/messages`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${session.token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        content: 'in local /do write_file notes/no.txt no',
        requestId: 'req-deny',
      }),
    });
    const pausedDeny = await readUntil(denied, (events) =>
      events.some((event) => event.type === 'approval.required'),
    );
    const denial = pausedDeny.events.find((event) => event.type === 'approval.required');
    if (denial?.type !== 'approval.required') {
      throw new Error('missing denial');
    }
    await fetch(`${baseUrl}/v1/approvals/${denial.approval.id}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ decision: 'deny' }),
    });
    expect((await pausedDeny.finish()).at(-1)).toMatchObject({
      assistantMessage: { content: 'Denied write_file.' },
    });
    const response = await fetch(`${baseUrl}/v1/bots/${botId}/messages`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${session.token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        content: 'in local /do write_file notes/hello.txt hi',
        requestId: 'req-write',
      }),
    });
    const paused = await readUntil(response, (events) =>
      events.some((event) => event.type === 'approval.required'),
    );
    const approval = paused.events.find((event) => event.type === 'approval.required');
    if (approval?.type !== 'approval.required') {
      throw new Error('missing approval');
    }
    await fetch(`${baseUrl}/v1/approvals/${approval.approval.id}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ decision: 'approve_once' }),
    });
    expect((await paused.finish()).at(-1)).toMatchObject({
      assistantMessage: { content: 'Queued on Linux.' },
    });
    await expect(access(path.join(sandbox, botId, 'notes/hello.txt'))).rejects.toThrow();
    const nodeRoot = path.join(sandbox, 'node');
    expect(
      await runDeviceNodeOnce({
        baseUrl,
        token: session.token,
        deviceId: session.device.id,
        root: nodeRoot,
      }),
    ).toBe(1);
    const { readFile } = await import('node:fs/promises');
    expect(await readFile(path.join(nodeRoot, session.device.id, 'notes/hello.txt'), 'utf8')).toBe(
      'hi',
    );
  });

  it('reports tailscale off and rejects a bad pairing body', async () => {
    const { baseUrl } = await start();
    const status = await fetch(`${baseUrl}/v1/tailscale`);
    expect(await status.json()).toEqual({
      mode: 'off',
      hostname: null,
      url: null,
      command: tailscaleCommand,
    });
    const bad = await fetch(`${baseUrl}/v1/pairing`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Phone', platform: 'windows' }),
    });
    expect(bad.status).toBe(400);
    const empty = await fetch(`${baseUrl}/v1/bots`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Nimbus' }),
    });
    const botId = ((await empty.json()) as { id: string }).id;
    const chat = await fetch(`${baseUrl}/v1/bots/${botId}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content: 'in local', requestId: 'req-empty' }),
    });
    expect(consumeSseBuffer(await chat.text()).events.at(-1)).toMatchObject({
      type: 'chat.error',
      message: 'Say what to run in local',
    });
  });
});

describe('a client naming itself while holding the host token', () => {
  it('routes in local to the named desktop', async () => {
    const desktopId = '3c3c3c3c-4444-4555-8666-777788889999';
    const { baseUrl, store } = await start({ token: 'shared-secret', peerAddress: '100.64.0.2' });
    const host = { authorization: 'Bearer shared-secret', 'content-type': 'application/json' };
    const desktop = {
      ...host,
      'x-fauve-device-id': desktopId,
      'x-fauve-device-name': 'Fauve app on macOS',
      'x-fauve-device-platform': 'darwin',
    };
    const bot = await fetch(`${baseUrl}/v1/bots`, {
      method: 'POST',
      headers: host,
      body: JSON.stringify({ name: 'Nimbus' }),
    });
    const botId = ((await bot.json()) as { id: string }).id;
    const chat = await fetch(`${baseUrl}/v1/bots/${botId}/messages`, {
      method: 'POST',
      headers: desktop,
      body: JSON.stringify({ content: 'in local ping', requestId: 'req-local' }),
    });
    const events = consumeSseBuffer(await chat.text()).events;
    expect(events[0]).toMatchObject({
      type: 'chat.ack',
      userMessage: { sourceDeviceId: desktopId },
    });
    expect(events.at(-1)).toMatchObject({
      type: 'chat.done',
      assistantMessage: { content: 'Queued on Fauve app on macOS.' },
    });
    expect(store.listPendingCommands(desktopId)).toMatchObject([
      { content: 'ping', status: 'pending' },
    ]);
    expect(store.listPendingCommands(hostDeviceId)).toEqual([]);
    expect(store.getDevice(desktopId)).toMatchObject({ platform: 'darwin', role: 'node' });
  });
});
