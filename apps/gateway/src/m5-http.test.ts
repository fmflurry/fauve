import { mkdtemp, readFile, rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { consumeSseBuffer, type ServerEvent } from '@fauve/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createBrowserDriver, type BrowserLauncher, type BrowserPage } from './browser-driver.js';
import { samplePng } from './computer.js';
import { runDeviceNodeOnce } from './device-node.js';
import { EchoModelProvider } from './echo-provider.js';
import { createGatewayServer } from './server.js';
import { hostDeviceId, openBotStore, type BotStore } from './store.js';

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

async function start(): Promise<{
  baseUrl: string;
  store: BotStore;
  shots: string;
  hostVisits: string[];
}> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-m5-'));
  const shots = path.join(dir, 'screenshots');
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  const hostVisits: string[] = [];
  const page: BrowserPage = {
    async goto(url) {
      hostVisits.push(url);
    },
    async click() {
      return undefined;
    },
    async fill() {
      return undefined;
    },
    async title() {
      return 'Example';
    },
    url() {
      return 'https://example.com/';
    },
    async text() {
      return '';
    },
    async close() {
      return undefined;
    },
  };
  const launch: BrowserLauncher = async () => page;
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
    screenshotsRoot: shots,
    browser: createBrowserDriver(path.join(dir, 'profiles'), launch, async () => false),
    approvalTimeoutMs: 5_000,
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
  return { baseUrl: `http://127.0.0.1:${address.port}`, store, shots, hostVisits };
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

describe('computer use', () => {
  it('queues a screenshot for the host and returns the png in chat', async () => {
    const { baseUrl, shots } = await start();
    const bot = await fetch(`${baseUrl}/v1/bots`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Nimbus' }),
    });
    const botId = ((await bot.json()) as { id: string }).id;
    const chat = await fetch(`${baseUrl}/v1/bots/${botId}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content: '/do screenshot', requestId: 'req-shot' }),
    });
    const paused = await readUntil(chat, (events) =>
      events.some((event) => event.type === 'approval.required'),
    );
    const approval = paused.events.find((event) => event.type === 'approval.required');
    if (approval?.type !== 'approval.required') {
      throw new Error('missing approval');
    }
    expect(approval.approval).toMatchObject({ action: 'screenshot', riskLevel: 'high' });
    await fetch(`${baseUrl}/v1/approvals/${approval.approval.id}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ decision: 'approve_once' }),
    });
    expect((await paused.finish()).at(-1)).toMatchObject({
      assistantMessage: { content: 'Queued on Host.' },
    });
    const listed = (await (
      await fetch(`${baseUrl}/v1/devices/${hostDeviceId}/commands`)
    ).json()) as {
      commands: { id: string }[];
    };
    const commandId = listed.commands[0]?.id;
    const rejected = await fetch(`${baseUrl}/v1/devices/${hostDeviceId}/commands/${commandId}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ result: 'Screenshot captured.', screenshotPng: 'aaaa' }),
    });
    expect(rejected.status).toBe(400);
    const still = (await (
      await fetch(`${baseUrl}/v1/devices/${hostDeviceId}/commands`)
    ).json()) as {
      commands: { id: string }[];
    };
    expect(still.commands).toHaveLength(1);
    const nodeRoot = path.join(shots, 'node');
    const ran = await runDeviceNodeOnce({
      baseUrl,
      token: 'host-loopback',
      deviceId: hostDeviceId,
      root: nodeRoot,
    });
    expect(ran).toBe(1);
    const messages = (await (await fetch(`${baseUrl}/v1/bots/${botId}/messages`)).json()) as {
      messages: { content: string; screenshotId: string | null }[];
    };
    const done = messages.messages.at(-1);
    expect(done?.content).toBe('Ran on Host: Screenshot captured.');
    expect(done?.screenshotId).toMatch(/^[0-9a-f-]{36}$/);
    const image = await fetch(`${baseUrl}/v1/screenshots/${done?.screenshotId}`);
    expect(image.headers.get('content-type')).toBe('image/png');
    expect(Buffer.from(await image.arrayBuffer()).equals(samplePng)).toBe(true);
    expect(await readFile(path.join(shots, `${done?.screenshotId}.png`))).toEqual(samplePng);
  });

  it('refuses computer use from a phone before the approval gate', async () => {
    const { baseUrl, store } = await start();
    const botId = store.createBot({
      id: '11111111-2222-4333-8444-555555555555',
      name: 'Nimbus',
      createdAt: '2026-11-04T16:00:00.000Z',
    }).id;
    const pairing = await fetch(`${baseUrl}/v1/pairing`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Phone', platform: 'ios' }),
    });
    const code = ((await pairing.json()) as { code: string }).code;
    const redeemed = await fetch(`${baseUrl}/v1/pairing/redeem`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code }),
    });
    const session = (await redeemed.json()) as { token: string };
    const chat = await fetch(`${baseUrl}/v1/bots/${botId}/messages`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${session.token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ content: '/do screenshot', requestId: 'req-phone' }),
    });
    const events = consumeSseBuffer(await chat.text()).events;
    expect(events.at(-1)).toMatchObject({
      type: 'chat.error',
      message: 'This device cannot use the computer',
    });
    expect(events.some((event) => event.type === 'approval.required')).toBe(false);
    const localBrowser = await fetch(`${baseUrl}/v1/bots/${botId}/messages`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${session.token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        content: 'in local /do browser_navigate https://example.com',
        requestId: 'req-phone-browser',
      }),
    });
    expect(consumeSseBuffer(await localBrowser.text()).events.at(-1)).toMatchObject({
      type: 'chat.error',
      message: 'This device cannot use the computer',
    });
  });

  it('keeps a host browser action on the gateway and a local one on the device', async () => {
    const { baseUrl, hostVisits } = await start();
    const bot = await fetch(`${baseUrl}/v1/bots`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Nimbus' }),
    });
    const botId = ((await bot.json()) as { id: string }).id;
    const host = await fetch(`${baseUrl}/v1/bots/${botId}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        content: '/do browser_navigate https://example.com/docs',
        requestId: 'req-host-browser',
      }),
    });
    const paused = await readUntil(host, (events) =>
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
      assistantMessage: { content: 'Opened https://example.com/docs.' },
    });
    expect(hostVisits).toEqual(['https://example.com/docs']);
    const local = await fetch(`${baseUrl}/v1/bots/${botId}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        content: 'in local /do browser_navigate https://example.com/local',
        requestId: 'req-local-browser',
      }),
    });
    const localPaused = await readUntil(local, (events) =>
      events.some((event) => event.type === 'approval.required'),
    );
    const localApproval = localPaused.events.find((event) => event.type === 'approval.required');
    if (localApproval?.type !== 'approval.required') {
      throw new Error('missing local approval');
    }
    await fetch(`${baseUrl}/v1/approvals/${localApproval.approval.id}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ decision: 'deny' }),
    });
    expect((await localPaused.finish()).at(-1)).toMatchObject({
      assistantMessage: { content: 'Denied browser_navigate.' },
    });
    expect(hostVisits).toEqual(['https://example.com/docs']);
    const listed = await fetch(`${baseUrl}/v1/devices/${hostDeviceId}/commands`);
    expect(await listed.json()).toEqual({ commands: [] });
  });
});
