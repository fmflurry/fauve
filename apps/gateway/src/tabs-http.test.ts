import { mkdtemp, rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { consumeTabStream, tabPilotId } from '@fauve/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createTabHub, type TabHub } from './browser-tabs.js';
import { EchoModelProvider } from './echo-provider.js';
import { createGatewayServer } from './server.js';
import { openBotStore } from './store.js';

const extensionOrigin = `chrome-extension://${'a'.repeat(32)}`;
const tab = { id: '12', url: 'https://example.com/', title: 'Example', active: true };

let cleanup: (() => Promise<void>) | undefined;

afterEach(async () => {
  await cleanup?.();
  cleanup = undefined;
});

async function start(
  trustLoopback = true,
  extensionIds?: readonly string[],
): Promise<{ baseUrl: string; hub: TabHub }> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-tabs-'));
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  const hub = createTabHub({ answerMs: 5_000 });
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
    tabs: hub,
    trustLoopback,
    ...(extensionIds === undefined ? {} : { extensionIds }),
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
  return { baseUrl: `http://127.0.0.1:${address.port}`, hub };
}

async function pairedToken(baseUrl: string): Promise<string> {
  const pairing = await fetch(`${baseUrl}/v1/pairing`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Chrome', platform: 'darwin' }),
  });
  const { code } = (await pairing.json()) as { code: string };
  const redeemed = await fetch(`${baseUrl}/v1/pairing/redeem`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code }),
  });
  return ((await redeemed.json()) as { token: string }).token;
}

function headers(token: string, origin = extensionOrigin): Record<string, string> {
  return { authorization: `Bearer ${token}`, 'content-type': 'application/json', origin };
}

describe('browser tab routes', () => {
  it('streams a command to the panel and takes its answer', async () => {
    const { baseUrl, hub } = await start();
    const token = await pairedToken(baseUrl);
    const controller = new AbortController();
    const stream = await fetch(`${baseUrl}/v1/tabs/stream`, {
      headers: headers(token),
      signal: controller.signal,
    });
    expect(stream.status).toBe(200);
    expect(stream.headers.get('content-type')).toContain('text/event-stream');
    const presence = await fetch(`${baseUrl}/v1/tabs/presence`, {
      method: 'POST',
      headers: headers(token),
      body: JSON.stringify({ name: 'Work Chrome', tabs: [tab] }),
    });
    expect(presence.status).toBe(204);
    const [browser] = hub.list();
    expect(browser).toMatchObject({ name: 'Work Chrome', tabs: [tab] });

    const running = hub.run(
      browser?.id ?? '',
      { id: tabPilotId, name: 'Tab Pilot' },
      { kind: 'snapshot' },
    );
    const reader = stream.body?.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let command: { id: string } | null = null;
    while (command === null && reader !== undefined) {
      const chunk = await reader.read();
      buffer += decoder.decode(chunk.value, { stream: true });
      const parsed = consumeTabStream(buffer);
      buffer = parsed.rest;
      command = parsed.events[0] ?? null;
    }
    expect(command).toMatchObject({
      type: 'tab.command',
      botName: 'Tab Pilot',
      command: { kind: 'snapshot' },
    });

    const answered = await fetch(`${baseUrl}/v1/tabs/commands/${command?.id}`, {
      method: 'POST',
      headers: headers(token),
      body: JSON.stringify({ ok: false, code: 'denied', error: 'The owner denied it' }),
    });
    expect(answered.status).toBe(204);
    await expect(running).resolves.toEqual({
      kind: 'answered',
      answer: { ok: false, code: 'denied', error: 'The owner denied it' },
    });
    const again = await fetch(`${baseUrl}/v1/tabs/commands/${command?.id}`, {
      method: 'POST',
      headers: headers(token),
      body: JSON.stringify({ ok: false, code: 'denied', error: '' }),
    });
    expect(again.status).toBe(404);
    controller.abort();
  });

  it('sends golem browser commands only to a host panel that asked for them (ADR 0242)', async () => {
    const { baseUrl, hub } = await start();
    const token = await pairedToken(baseUrl);
    const proxied = new AbortController();
    const viaProxy = await fetch(`${baseUrl}/v1/tabs/stream?golems=1`, {
      headers: { ...headers(token), 'x-forwarded-for': '203.0.113.9' },
      signal: proxied.signal,
    });
    expect(viaProxy.status).toBe(200);
    expect(hub.golemBrowser()).toBeNull();
    proxied.abort();
    const plain = new AbortController();
    await fetch(`${baseUrl}/v1/tabs/stream`, { headers: headers(token), signal: plain.signal });
    expect(hub.golemBrowser()).toBeNull();
    plain.abort();

    const controller = new AbortController();
    const stream = await fetch(`${baseUrl}/v1/tabs/stream?golems=1`, {
      headers: headers(token),
      signal: controller.signal,
    });
    const deviceId = hub.golemBrowser();
    expect(deviceId).not.toBeNull();
    const running = hub.runGolem(
      deviceId ?? '',
      { id: 'b', name: 'Scout' },
      { kind: 'open', url: 'https://example.com/' },
    );
    const reader = stream.body?.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let command: { id: string } | null = null;
    while (command === null && reader !== undefined) {
      const chunk = await reader.read();
      buffer += decoder.decode(chunk.value, { stream: true });
      const parsed = consumeTabStream(buffer);
      buffer = parsed.rest;
      expect(parsed.events).toEqual([]);
      command = parsed.golem[0] ?? null;
    }
    expect(command).toMatchObject({
      type: 'golem.command',
      botName: 'Scout',
      command: { kind: 'open', url: 'https://example.com/' },
    });
    const wrongRoute = await fetch(`${baseUrl}/v1/tabs/commands/${command?.id}`, {
      method: 'POST',
      headers: headers(token),
      body: JSON.stringify({ ok: false, code: 'failed', error: 'x' }),
    });
    expect(wrongRoute.status).toBe(404);
    const malformed = await fetch(`${baseUrl}/v1/tabs/golem-commands/${command?.id}`, {
      method: 'POST',
      headers: headers(token),
      body: JSON.stringify({ ok: true }),
    });
    expect(malformed.status).toBe(400);
    const page = { url: 'https://example.com/', title: 'Example', text: 'Hello' };
    const answered = await fetch(`${baseUrl}/v1/tabs/golem-commands/${command?.id}`, {
      method: 'POST',
      headers: headers(token),
      body: JSON.stringify({ ok: true, page }),
    });
    expect(answered.status).toBe(204);
    await expect(running).resolves.toEqual({ kind: 'answered', answer: { ok: true, page } });
    controller.abort();
  });

  it('refuses a presence before the stream opens and a malformed answer', async () => {
    const { baseUrl } = await start();
    const token = await pairedToken(baseUrl);
    const presence = await fetch(`${baseUrl}/v1/tabs/presence`, {
      method: 'POST',
      headers: headers(token),
      body: JSON.stringify({ name: 'Work Chrome', tabs: [] }),
    });
    expect(presence.status).toBe(409);
    const bad = await fetch(`${baseUrl}/v1/tabs/commands/x`, {
      method: 'POST',
      headers: headers(token),
      body: JSON.stringify({ ok: true }),
    });
    expect(bad.status).toBe(400);
  });

  it('refuses a web page of another origin', async () => {
    const { baseUrl } = await start();
    const token = await pairedToken(baseUrl);
    const response = await fetch(`${baseUrl}/v1/tabs/stream`, {
      headers: headers(token, 'https://evil.example'),
    });
    expect(response.status).toBe(403);
    expect(((await response.json()) as { error: { code: string } }).error.code).toBe(
      'cross_origin_denied',
    );
  });

  it('needs a paired device', async () => {
    const { baseUrl } = await start(false);
    const response = await fetch(`${baseUrl}/v1/tabs/stream`, {
      headers: { authorization: `Bearer ${'0'.repeat(64)}`, origin: extensionOrigin },
    });
    expect(response.status).toBe(401);
  });

  it('rejects a tokenless extension origin before dispatching to the tab stream', async () => {
    const { baseUrl } = await start(true);
    const response = await fetch(`${baseUrl}/v1/tabs/stream`, {
      headers: { origin: `chrome-extension://${'b'.repeat(32)}` },
    });
    expect(response.status).toBe(403);
    expect(((await response.json()) as { error: { code: string } }).error.code).toBe(
      'cross_origin_denied',
    );
  });

  it('requires a device token even on trusted loopback without an Origin header', async () => {
    const { baseUrl } = await start(true);
    const response = await fetch(`${baseUrl}/v1/tabs/stream`);
    expect(response.status).toBe(403);
    expect(((await response.json()) as { error: { code: string } }).error.code).toBe(
      'device_token_required',
    );
  });

  it('takes only the pinned extension ids when FAUVE_EXTENSION_IDS is set', async () => {
    const { baseUrl } = await start(true, ['a'.repeat(32)]);
    const token = await pairedToken(baseUrl);
    const other = await fetch(`${baseUrl}/v1/tabs/presence`, {
      method: 'POST',
      headers: headers(token, `chrome-extension://${'b'.repeat(32)}`),
      body: JSON.stringify({ name: 'Chrome', tabs: [] }),
    });
    expect(other.status).toBe(403);
    expect(((await other.json()) as { error: { code: string } }).error.code).toBe(
      'cross_origin_denied',
    );
    const pinned = await fetch(`${baseUrl}/v1/tabs/presence`, {
      method: 'POST',
      headers: headers(token),
      body: JSON.stringify({ name: 'Chrome', tabs: [] }),
    });
    expect(pinned.status).toBe(409);
  });

  it("takes Firefox's moz-extension origin, pinned by its install UUID (ADR 0192)", async () => {
    const firefox = 'moz-extension://3f8b2c1a-5d6e-4f70-8a9b-0c1d2e3f4a5b';
    const presence = (baseUrl: string, token: string, origin: string) =>
      fetch(`${baseUrl}/v1/tabs/presence`, {
        method: 'POST',
        headers: headers(token, origin),
        body: JSON.stringify({ name: 'Firefox', tabs: [] }),
      });
    const open = await start(true);
    const openToken = await pairedToken(open.baseUrl);
    expect((await presence(open.baseUrl, openToken, firefox)).status).toBe(409);
    for (const forged of [
      'moz-extension://not-a-uuid',
      'moz-extension://3F8B2C1A-5D6E-4F70-8A9B-0C1D2E3F4A5B',
      `${firefox}.evil.example`,
    ]) {
      expect((await presence(open.baseUrl, openToken, forged)).status).toBe(403);
    }
    const pinned = await start(true, ['3f8b2c1a-5d6e-4f70-8a9b-0c1d2e3f4a5b']);
    const pinnedToken = await pairedToken(pinned.baseUrl);
    expect((await presence(pinned.baseUrl, pinnedToken, firefox)).status).toBe(409);
    expect(
      (
        await presence(
          pinned.baseUrl,
          pinnedToken,
          'moz-extension://00000000-0000-4000-8000-000000000000',
        )
      ).status,
    ).toBe(403);
  });
});
