import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { LiveDesktop } from './live-desktop.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { request, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ComputerPollAnswer, ComputerRegistration } from '@fauve/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { samplePng } from './computer.js';
import { createComputerHub } from './computers.js';
import { EchoModelProvider } from './echo-provider.js';
import { createGatewayServer } from './server.js';
import { openBotStore } from './store.js';

const macId = '11111111-1111-4111-8111-111111111111';
const registration: ComputerRegistration = {
  name: 'MacBook',
  platform: 'darwin',
  supported: true,
  enabled: true,
  permissions: { screenRecording: true, accessibility: true },
  screen: { width: 1280, height: 800 },
};

let cleanup: (() => Promise<void>) | undefined;

afterEach(async () => {
  await cleanup?.();
  cleanup = undefined;
});

async function start(
  hostnames?: readonly string[],
  liveDesktop?: LiveDesktop,
  computers = createComputerHub(),
): Promise<{ baseUrl: string }> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-computers-'));
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  let index = 0;
  const server: Server = createGatewayServer({
    store,
    provider: new EchoModelProvider(),
    corsOrigin: 'http://localhost:4200',
    ids: () => `00000000-0000-4000-8000-${(++index).toString(16).padStart(12, '0')}`,
    clock: () => new Date(),
    rateLimitMax: 1_000,
    rateLimitWindowMs: 10_000,
    bodyLimitBytes: 64 * 1024,
    computers,
    liveDesktop,
    computerPollMs: 200,
    ...(hostnames === undefined ? {} : { hostnames }),
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('no port');
  }
  cleanup = async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    store.close();
    await rm(dir, { recursive: true, force: true });
  };
  return { baseUrl: `http://127.0.0.1:${address.port}` };
}

async function pairedToken(baseUrl: string): Promise<string> {
  const pairing = await fetch(`${baseUrl}/v1/pairing`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Laptop', platform: 'darwin' }),
  });
  const { code } = (await pairing.json()) as { code: string };
  const redeemed = await fetch(`${baseUrl}/v1/pairing/redeem`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code }),
  });
  return ((await redeemed.json()) as { token: string }).token;
}

function post(url: string, body: unknown, token?: string): Promise<Response> {
  return fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
    },
    body: JSON.stringify(body),
  });
}

describe('computer routes', () => {
  it('keeps new commands off older clients while allowing ordinary inputs', async () => {
    const hub = createComputerHub();
    const { baseUrl } = await start(undefined, undefined, hub);
    const url = baseUrl + '/v1/computers/' + macId + '/poll';
    await post(url, registration);
    const region = { x: 3, y: 7, width: 55, height: 40 };
    const sequence = { id: macId, index: 0, next: 'type' as const };
    for (const enabled of [false, true]) {
      const step = hub.run(
        macId,
        { kind: 'click', button: 'left', double: false, x: 12, y: 12 },
        undefined,
        { capture: 'none', sequence },
      );
      const { commands } = (await (
        await post(url + '?capture=1' + (enabled ? '&focus=1' : ''), registration)
      ).json()) as ComputerPollAnswer;
      if (enabled) {
        expect(commands[0]?.sequence).toEqual(sequence);
        hub.complete(macId, commands[0]!.id, { ok: true, message: 'Confirmed', screenshot: null });
      } else expect(commands).toEqual([]);
      expect(await step).toMatchObject({ ok: enabled, screenshot: null });
    }
    for (const capture of [region, 'none'] as const) {
      const unsupported = hub.run(
        macId,
        capture === 'none' ? { kind: 'move', x: 1, y: 1 } : { kind: 'screenshot' },
        undefined,
        { capture },
      );
      expect(await (await post(url, registration)).json()).toEqual({ commands: [] });
      expect(await unsupported).toMatchObject({ ok: false, screenshot: null });
    }
    for (const [query, capture] of [
      ['', undefined],
      ['?capture=1', region],
      ['?capture=1', 'none'],
    ] as const) {
      const action =
        typeof capture !== 'object'
          ? { kind: 'move' as const, x: 4, y: 3 }
          : { kind: 'screenshot' as const };
      const pending = hub.run(macId, action, undefined, { capture });
      const { commands } = (await (
        await post(url + query, registration)
      ).json()) as ComputerPollAnswer;
      expect(commands[0]?.capture).toEqual(query ? capture : undefined);
      hub.complete(macId, commands[0]!.id, { ok: true, message: 'Done', screenshot: samplePng });
      await pending;
    }
  });

  it('lists nothing until an app polls, then lists its computer', async () => {
    const { baseUrl } = await start();
    expect(await (await fetch(`${baseUrl}/v1/computers`)).json()).toEqual({ computers: [] });
    const poll = await post(`${baseUrl}/v1/computers/${macId}/poll`, registration);
    expect(await poll.json()).toEqual({ commands: [] });
    const listed = (await (await fetch(`${baseUrl}/v1/computers`)).json()) as {
      computers: unknown[];
    };
    expect(listed.computers).toEqual([
      expect.objectContaining({ id: macId, name: 'MacBook', online: true, enabled: true }),
    ]);
  });

  it('runs an owner action on a polling computer and returns its screenshot', async () => {
    const { baseUrl } = await start();
    await post(`${baseUrl}/v1/computers/${macId}/poll`, registration);
    const waiting = post(`${baseUrl}/v1/computers/${macId}/poll`, registration).then(
      async (response) => (await response.json()) as ComputerPollAnswer,
    );
    const acted = post(`${baseUrl}/v1/computers/${macId}/actions`, {
      action: { kind: 'click', x: 10, y: 20 },
    });
    const polled = await waiting;
    const command = polled.commands[0];
    expect(command?.action).toEqual({ kind: 'click', x: 10, y: 20, button: 'left', double: false });
    const done = await post(`${baseUrl}/v1/computers/${macId}/commands/${command?.id}`, {
      ok: true,
      message: 'Clicked.',
      screenshotPng: samplePng.toString('base64'),
    });
    expect(done.status).toBe(204);
    const answer = await acted;
    expect(answer.status).toBe(200);
    expect(await answer.json()).toEqual({
      ok: true,
      message: 'Clicked.',
      screenshotPng: samplePng.toString('base64'),
      width: 1,
      height: 1,
    });
  });

  it('refuses an action on a computer that turned computer use off', async () => {
    const { baseUrl } = await start();
    await post(`${baseUrl}/v1/computers/${macId}/poll`, { ...registration, enabled: false });
    const acted = await post(`${baseUrl}/v1/computers/${macId}/actions`, {
      action: { kind: 'screenshot' },
    });
    expect(acted.status).toBe(409);
    expect(await acted.json()).toEqual({
      error: { code: 'computer_unavailable', message: 'Computer use is turned off on MacBook.' },
    });
  });

  it('refuses an invalid registration, action, and result', async () => {
    const { baseUrl } = await start();
    expect((await post(`${baseUrl}/v1/computers/${macId}/poll`, { name: 'x' })).status).toBe(400);
    expect((await post(`${baseUrl}/v1/computers/not-a-uuid/poll`, registration)).status).toBe(404);
    await post(`${baseUrl}/v1/computers/${macId}/poll`, registration);
    expect(
      (await post(`${baseUrl}/v1/computers/${macId}/actions`, { action: { kind: 'shell' } }))
        .status,
    ).toBe(400);
    expect(
      (
        await post(`${baseUrl}/v1/computers/${macId}/commands/${macId}`, {
          ok: true,
          message: 'x',
          screenshotPng: 'AAAA',
        })
      ).status,
    ).toBe(400);
    expect(
      (await post(`${baseUrl}/v1/computers/${macId}/commands/${macId}`, { ok: true, message: 'x' }))
        .status,
    ).toBe(404);
  });

  it('refuses a page from another origin on the tokenless loopback address', async () => {
    const { baseUrl } = await start();
    const evil = { origin: 'https://evil.example' };
    const listed = await fetch(`${baseUrl}/v1/computers`, { headers: evil });
    expect(listed.status).toBe(403);
    for (const route of ['poll', 'actions']) {
      const sent = await fetch(`${baseUrl}/v1/computers/${macId}/${route}`, {
        method: 'POST',
        headers: { ...evil, 'content-type': 'text/plain' },
        body: JSON.stringify(route === 'poll' ? registration : { action: { kind: 'screenshot' } }),
      });
      expect(sent.status).toBe(403);
    }
    const own = await fetch(`${baseUrl}/v1/computers`, {
      headers: { origin: 'http://localhost:4200' },
    });
    expect(own.status).toBe(200);
  });

  it('answers a loopback proxy only under a name the host gave this gateway', async () => {
    const named = (baseUrl: string, host: string): Promise<number> =>
      new Promise((resolve, reject) => {
        const req = request(`${baseUrl}/v1/computers`, { headers: { host } }, (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        });
        req.on('error', reject);
        req.end();
      });
    const plain = await start();
    expect(await named(plain.baseUrl, 'fauve.home.arpa')).toBe(403);
    await cleanup?.();
    const proxied = await start(['fauve.home.arpa']);
    expect(await named(proxied.baseUrl, 'fauve.home.arpa')).toBe(200);
    expect(await named(proxied.baseUrl, 'FAUVE.home.arpa:443')).toBe(200);
    expect(await named(proxied.baseUrl, 'evil.example')).toBe(403);
  });

  it('answers 404 for an action on a computer no app registered', async () => {
    const { baseUrl } = await start();
    const acted = await post(`${baseUrl}/v1/computers/${macId}/actions`, {
      action: { kind: 'screenshot' },
    });
    expect(acted.status).toBe(404);
  });

  it('keeps a computer for the device that registered it', async () => {
    const { baseUrl } = await start();
    const laptop = await pairedToken(baseUrl);
    const other = await pairedToken(baseUrl);
    expect((await post(`${baseUrl}/v1/computers/${macId}/poll`, registration, laptop)).status).toBe(
      200,
    );
    const taken = await post(`${baseUrl}/v1/computers/${macId}/poll`, registration, other);
    expect(taken.status).toBe(403);
    const removed = await fetch(`${baseUrl}/v1/computers/${macId}`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${other}` },
    });
    expect(removed.status).toBe(403);
    const listed = await fetch(`${baseUrl}/v1/computers`, {
      headers: { authorization: `Bearer ${other}` },
    });
    expect(((await listed.json()) as { computers: unknown[] }).computers).toHaveLength(1);
    const own = await fetch(`${baseUrl}/v1/computers/${macId}`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${laptop}` },
    });
    expect(own.status).toBe(204);
    expect(await (await fetch(`${baseUrl}/v1/computers`)).json()).toEqual({ computers: [] });
  });
});

describe('live server desktop', () => {
  it('requires an owner ticket for this server, transmits binary frames, and accepts only checked input', async () => {
    const lines: string[] = [];
    let starts = 0;
    const live = new LiveDesktop(
      () => macId,
      (jpeg) => {
        starts++;
        expect(jpeg).toBe(true);
        const child = spawn(process.execPath, [
          '-e',
          `
        process.stdout.write(Buffer.from([0,0,0]));
        setTimeout(() => process.stdout.write(Buffer.from([3,3,7,8])),5);
        process.stdin.pipe(process.stderr);
      `,
        ]);
        child.stderr.on('data', (data) => lines.push(data.toString()));
        return child;
      },
    );
    const { baseUrl } = await start(undefined, live);
    const path = baseUrl + '/v1/computers/' + macId;
    expect((await post(path + '/live', {})).status).toBe(404);
    await post(path + '/poll', registration);
    const list = await (await fetch(baseUrl + '/v1/computers')).json();
    expect(list).toMatchObject({ computers: [{ id: macId, liveDesktop: true }] });
    expect(
      (
        await fetch(path + '/live', {
          method: 'POST',
          headers: { origin: 'https://elsewhere.invalid' },
        })
      ).status,
    ).toBe(403);
    const laptop = await pairedToken(baseUrl);
    const ticket = ((await (await post(path + '/live', {}, laptop)).json()) as { ticket: string })
      .ticket;
    expect(ticket).toBeTruthy();
    const url = baseUrl.replace('http:', 'ws:') + '/v1/computers/live';
    const connect = (ticket: string) => {
      const ws = new WebSocket(url);
      ws.on('open', () => ws.send(JSON.stringify({ ticket, jpeg: true })));
      return ws;
    };
    expect((await once(connect('invalid'), 'close'))[0]).toBe(1008);
    expect(starts).toBe(0);
    const ws = connect(ticket);
    const [frame, binary] = await once(ws, 'message');
    expect(binary).toBe(true);
    expect([...frame]).toEqual([3, 7, 8]);
    expect((await once(connect(ticket), 'close'))[0]).toBe(1008);
    ws.send(JSON.stringify({ kind: 'pointer', phase: 'down', x: 1700, y: 20, clicks: 1 }));
    const right = JSON.stringify({ kind: 'click', button: 'right', x: 1700, y: 20 });
    ws.send(right);
    ws.send(JSON.stringify({ kind: 'pointer', phase: 'drag', x: 1800, y: 30, clicks: 1 }));
    ws.send(JSON.stringify({ kind: 'pointer', phase: 'up', x: 1800, y: 30, clicks: 1 }));
    ws.send(right);
    ws.send(JSON.stringify({ kind: 'key', key: 'Return' }));
    await expect.poll(() => lines.join('').trim().split('\n').length).toBe(5);
    expect(
      lines
        .join('')
        .trim()
        .split('\n')
        .flatMap((line) => JSON.parse(line)),
    ).toMatchObject([
      { e: 'mouse', type: 1, x: 1700, button: 0 },
      { e: 'mouse', type: 6, x: 1800, button: 0 },
      { e: 'mouse', type: 2, button: 0 },
      { e: 'mouse', type: 5, x: 1700 },
      { e: 'mouse', type: 3, button: 1 },
      { e: 'mouse', type: 4, button: 1 },
      { e: 'key', code: 36 },
    ]);
    ws.send(JSON.stringify({ kind: 'type', text: '\u0000' }));
    expect((await once(ws, 'close'))[0]).toBe(1008);
    expect(starts).toBe(1);
  });

  it('rejects a foreign WebSocket origin before starting the capture helper', async () => {
    const live = new LiveDesktop(() => macId);
    const { baseUrl } = await start(undefined, live);
    const ws = new WebSocket(baseUrl.replace('http:', 'ws:') + '/v1/computers/live', {
      origin: 'https://elsewhere.invalid',
    });
    await once(ws, 'error');
    expect(ws.readyState).not.toBe(WebSocket.OPEN);
  });
});
