import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runChatTurn, type ChatTurnInput } from './chat-turn.js';
import {
  EchoModelProvider,
  botIntro,
  type ModelProvider,
  type ModelTurn,
} from './echo-provider.js';
import { interfaceInstruction } from './model-context.js';
import { pushBody } from './push.js';
import { createGatewayServer } from './server.js';
import { messagePreview, openBotStore } from './store.js';

const offLoopback = { 'x-forwarded-for': '100.64.0.8' };

let cleanup: (() => Promise<void>) | undefined;

afterEach(async () => {
  await cleanup?.();
  cleanup = undefined;
});

async function start(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-embed-'));
  const webRoot = path.join(dir, 'browser');
  await mkdir(webRoot);
  await writeFile(path.join(webRoot, 'index.html'), '<html><head></head><body>app</body></html>');
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  const server: Server = createGatewayServer({
    store,
    provider: new EchoModelProvider(),
    corsOrigin: '*',
    ids: () => crypto.randomUUID(),
    clock: () => new Date('2026-11-19T10:00:00.000Z'),
    rateLimitMax: 100,
    rateLimitWindowMs: 10_000,
    bodyLimitBytes: 64 * 1024,
    token: 'host-token',
    trustLoopback: false,
    webRoot,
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
  return `http://127.0.0.1:${address.port}`;
}

describe('the YouTube player page', () => {
  it('frames the privacy-enhanced player with a referrer and no token', async () => {
    const base = await start();
    const response = await fetch(`${base}/embed/youtube/dQw4w9WgXcQ?start=90`, {
      headers: offLoopback,
    });
    expect(response.status).toBe(200);
    const body = await response.text();
    expect(body).toContain(
      'src="https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1&playsinline=1&rel=0&start=90"',
    );
    expect(response.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    expect(response.headers.get('content-security-policy')).toContain(
      'frame-src https://www.youtube-nocookie.com',
    );
    expect(response.headers.get('content-security-policy')).not.toContain('script-src');
    expect(response.headers.get('x-frame-options')).toBe(null);
  });

  it('drops a start time out of range', async () => {
    const base = await start();
    const body = await (
      await fetch(`${base}/embed/youtube/dQw4w9WgXcQ?start=-4`, { headers: offLoopback })
    ).text();
    expect(body).not.toContain('start=');
  });

  it('answers 404 for anything that is not a video id', async () => {
    const base = await start();
    for (const id of ['short', '%22onload%3D1', 'dQw4w9WgXcQ%2F..']) {
      const response = await fetch(`${base}/embed/youtube/${id}`, { headers: offLoopback });
      expect(response.status).toBe(404);
      expect(await response.text()).not.toContain('iframe');
    }
  });
});

describe('the app runner page', () => {
  it('runs inline script only, with no network, and needs no token', async () => {
    const base = await start();
    const response = await fetch(`${base}/embed/app`, { headers: offLoopback });
    expect(response.status).toBe(200);
    const policy = response.headers.get('content-security-policy') ?? '';
    expect(policy).toMatch(/^sandbox allow-scripts;/);
    expect(policy).not.toContain('allow-same-origin');
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain("script-src 'unsafe-inline'");
    expect(policy).not.toMatch(/connect-src|https:|http:/);
    const body = await response.text();
    expect(body).toContain('event.source !== parent');
    expect(body).toContain('fauveAppReady');
  });

  it('keeps every other path on the app or the token', async () => {
    const base = await start();
    const other = await fetch(`${base}/embed/elsewhere`, { headers: offLoopback });
    expect(await other.text()).toContain('app');
    const posted = await fetch(`${base}/embed/app`, { method: 'POST', headers: offLoopback });
    expect(posted.status).toBe(401);
  });
});

const block = [
  'Here you go.',
  '```fauve-ui',
  '{"title": "Loan", "ui": [{"type": "divider"}]}',
  '```',
].join('\n');

describe('interface previews', () => {
  it('shows a block as one line in the golem list and a push', () => {
    expect(messagePreview(block)).toBe('Here you go. [Interactive: Loan]');
    expect(pushBody(block)).toBe('Here you go. [Interactive: Loan]');
  });
});

describe('interfaceInstruction', () => {
  it('names the fence, the catalog, the actions, and the YouTube Play button', () => {
    expect(interfaceInstruction).toContain('```fauve-ui');
    expect(interfaceInstruction).toContain('```fauve-app');
    expect(interfaceInstruction).toContain('{"send": text}');
    expect(interfaceInstruction).toContain('Play button');
    expect(interfaceInstruction.length).toBeLessThan(3200);
  });

  it('describes the map and asks for a block on its own for places, comparisons, numbers, and checklists', () => {
    expect(interfaceInstruction).toMatch(/^Add a fauve-ui block on your own/);
    for (const part of ['places (a map)', 'compare (a table)', 'slider or number', 'checklist']) {
      expect(interfaceInstruction).toContain(part);
    }
    expect(interfaceInstruction).toContain(
      'map (markers: [{"lat", "lng", "label", "group", "detail", "url"}]',
    );
    expect(interfaceInstruction).toContain('legend: [{"group", "label", "color"}]');
    expect(interfaceInstruction).toContain('never map code or a tile URL');
  });

  it('asks for a link on each place: its own website, else a Google Maps search', () => {
    expect(interfaceInstruction).toContain('url is optional, https only');
    expect(interfaceInstruction).toContain("the place's own website if known");
    expect(interfaceInstruction).toContain(
      'else https://www.google.com/maps/search/?api=1&query=<name and town, URL-encoded>',
    );
  });
});

describe('where golems hear the interface instruction', () => {
  const golem = {
    id: '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6',
    name: 'Nimbus',
    createdAt: '2026-11-01T10:00:00.000Z',
  };

  async function contextOf(input: Partial<ChatTurnInput>): Promise<string> {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-ui-turn-'));
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    store.createBot(golem);
    const heard: string[] = [];
    const provider: ModelProvider = {
      id: 'openai-compatible',
      async *complete(turn: ModelTurn) {
        heard.push(turn.context ?? '');
        yield 'Done.';
      },
    };
    try {
      const run = runChatTurn(
        {
          store,
          provider,
          ids: () => crypto.randomUUID(),
          clock: () => new Date('2026-11-19T10:00:00.000Z'),
          log: () => undefined,
        },
        { botId: golem.id, content: 'Plan my budget', requestId: crypto.randomUUID(), ...input },
      );
      for await (const event of run) {
        void event;
      }
    } finally {
      store.close();
      await rm(dir, { recursive: true, force: true });
    }
    return heard[0] ?? '';
  }

  it('sits in the intro a session hears once, not in the context every turn repeats', async () => {
    expect(botIntro({ botName: 'Nimbus', botDescription: null })).toContain(interfaceInstruction);
    expect(await contextOf({})).not.toContain('fauve-ui');
  });

  it('tells a golem another golem asked to answer in words', async () => {
    expect(await contextOf({ askedBy: 'Docteur Golem' })).toContain(
      'with no fauve-ui or fauve-app block',
    );
  });
});
