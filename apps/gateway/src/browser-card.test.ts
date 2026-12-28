import { mkdtemp, rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ServerEvent } from '@fauve/shared';
import { browserCardMessage, readBrowserCard } from '@fauve/shared/browser-card';
import { authorizeRoute } from './authorization.js';
import { createBrowserDriver, type BrowserLauncher } from './browser-driver.js';
import { createBrowserMcp, type BrowserMcp, type BrowserVault } from './browser-mcp.js';
import { runChatTurn } from './chat-turn.js';
import { createDecisionGate } from './decision-gate.js';
import type { ModelProvider } from './echo-provider.js';
import { createGatewayServer } from './server.js';
import { openBotStore, type BotStore } from './store.js';

const at = '2026-12-07T10:00:00.000Z';
const nimbus = { id: '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6', name: 'Nimbus', createdAt: at };
const gatewayToken = 'g'.repeat(40);
const password = 'Hunter2-taskboard!';
const email = 'owner@example.com';
const jpeg = Buffer.from('a jpeg of the page').toString('base64');

const dirs: string[] = [];
const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

function pageLauncher(page: {
  title: string;
  snapshots: number;
  typed: string[];
}): BrowserLauncher {
  let address = 'about:blank';
  return async () => ({
    async goto(url) {
      address = url;
    },
    async click() {
      return undefined;
    },
    async fill(_selector, text) {
      page.typed.push(text);
    },
    async title() {
      return page.title;
    },
    url() {
      return address;
    },
    async text() {
      return '';
    },
    async snapshot() {
      page.snapshots += 1;
      return jpeg;
    },
    async close() {
      return undefined;
    },
  });
}

type Typable = Map<string, { value: string; hosts: string[] }>;

const vaultOf = (owner: Map<string, string>, typable: Typable): BrowserVault => ({
  values: (botId) => (botId === nimbus.id ? owner : new Map()),
  typable: (botId) => (botId === nimbus.id ? typable : new Map()),
});

async function browserWith(
  typable: Typable = new Map(),
  owner = new Map<string, string>(),
  title = 'Example Domain',
) {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-browser-card-'));
  dirs.push(dir);
  const page = { title, snapshots: 0, typed: [] as string[] };
  const driver = createBrowserDriver(dir, pageLauncher(page), async () => false);
  const mcp = createBrowserMcp(driver, 'http://127.0.0.1:4937', undefined, vaultOf(owner, typable));
  return { driver, mcp, page };
}

describe('the browser card of a golem (ADR 0256)', () => {
  it('says no page is open before the golem opens one', async () => {
    const { mcp, page } = await browserWith();
    expect(await mcp.card(nimbus.id)).toEqual({
      open: false,
      url: null,
      title: null,
      thumbnail: null,
      noThumbnail: 'no_page',
    });
    expect(page.snapshots).toBe(0);
  });

  it('shows the address, the title, and a JPEG thumbnail, and asks for no step', async () => {
    const { driver, mcp } = await browserWith();
    await driver.navigate(nimbus.id, 'https://example.com/');
    expect(await mcp.card(nimbus.id)).toEqual({
      open: true,
      url: 'https://example.com/',
      title: 'Example Domain',
      thumbnail: `data:image/jpeg;base64,${jpeg}`,
      noThumbnail: null,
    });
  });

  it('shows no thumbnail on a site a form secret of the golem is bound to', async () => {
    const typable: Typable = new Map([
      ['TASKBOARD_PASSWORD', { value: password, hosts: ['app.taskboard.example'] }],
    ]);
    const { driver, mcp, page } = await browserWith(typable, new Map(), 'TaskBoard');
    await driver.navigate(nimbus.id, 'https://app.taskboard.example/login');
    expect(await mcp.card(nimbus.id)).toEqual({
      open: true,
      url: 'https://app.taskboard.example/login',
      title: 'TaskBoard',
      thumbnail: null,
      noThumbnail: 'secret_site',
    });
    expect(page.snapshots).toBe(0);
  });

  it('masks a vault value in the address or the title, and then shows no thumbnail', async () => {
    const owner = new Map([['TASKBOARD_EMAIL', email]]);
    const { driver, mcp, page } = await browserWith(new Map(), owner, `Welcome ${email}`);
    await driver.navigate(
      nimbus.id,
      `https://example.com/account?user=${encodeURIComponent(email)}`,
    );
    const card = await mcp.card(nimbus.id);
    expect(JSON.stringify(card)).not.toContain(email);
    expect(JSON.stringify(card)).not.toContain(encodeURIComponent(email));
    expect(card.title).toBe('Welcome «secret TASKBOARD_EMAIL, masked»');
    expect(card.url).toContain('«secret TASKBOARD_EMAIL, masked»');
    expect(card.thumbnail).toBeNull();
    expect(card.noThumbnail).toBe('secret_site');
    expect(page.snapshots).toBe(0);
  });

  it('says a browser with no screen gives no thumbnail', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-browser-card-'));
    dirs.push(dir);
    const plain: BrowserLauncher = async (profile) => {
      const page = await pageLauncher({ title: 'Plain', snapshots: 0, typed: [] })(profile);
      return { ...page, snapshot: undefined };
    };
    const driver = createBrowserDriver(dir, plain, async () => false);
    await driver.navigate(nimbus.id, 'https://example.com/');
    const card = await createBrowserMcp(driver, 'http://127.0.0.1:4937').card(nimbus.id);
    expect(card).toMatchObject({ open: true, thumbnail: null, noThumbnail: 'unavailable' });
  });

  it('treats a failed picture as no thumbnail, never as an error', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-browser-card-'));
    dirs.push(dir);
    const broken: BrowserLauncher = async (profile) => {
      const page = await pageLauncher({ title: 'Broken', snapshots: 0, typed: [] })(profile);
      return { ...page, snapshot: () => Promise.reject(new Error('Target closed')) };
    };
    const driver = createBrowserDriver(dir, broken, async () => false);
    await driver.navigate(nimbus.id, 'https://example.com/');
    const card = await createBrowserMcp(driver, 'http://127.0.0.1:4937').card(nimbus.id);
    expect(card).toMatchObject({ open: true, thumbnail: null, noThumbnail: 'unavailable' });
  });
});

async function freshStore(): Promise<BotStore> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-browser-card-store-'));
  dirs.push(dir);
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  store.createBot({ ...nimbus, capabilities: ['bots', 'browser'] });
  cleanups.push(async () => store.close());
  return store;
}

async function serve(store: BotStore, browserMcp?: BrowserMcp): Promise<string> {
  const server: Server = createGatewayServer({
    store,
    ...(browserMcp === undefined ? {} : { browserMcp }),
    provider: { id: 'echo', async *complete() {} },
    corsOrigin: 'http://localhost:4200',
    ids: () => crypto.randomUUID(),
    clock: () => new Date(at),
    now: () => new Date(at),
    rateLimitMax: 500,
    rateLimitWindowMs: 10_000,
    bodyLimitBytes: 64 * 1024,
    token: gatewayToken,
    peerAddress: () => '100.64.0.7',
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('no port');
  }
  cleanups.push(
    () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  );
  return `http://127.0.0.1:${address.port}`;
}

const get = (baseUrl: string, route: string, token = gatewayToken) =>
  fetch(`${baseUrl}${route}`, { headers: { authorization: `Bearer ${token}` } });

describe('GET /v1/bots/:id/browser/card', () => {
  it("answers the golem's card, which the app reads back", async () => {
    const store = await freshStore();
    const { driver, mcp } = await browserWith();
    await driver.navigate(nimbus.id, 'https://example.com/');
    const baseUrl = await serve(store, mcp);
    const response = await get(baseUrl, `/v1/bots/${nimbus.id}/browser/card`);
    expect(response.status).toBe(200);
    const body = (await response.json()) as unknown;
    expect(body).toMatchObject({ botId: nimbus.id });
    expect(readBrowserCard(body)).toEqual({
      open: true,
      url: 'https://example.com/',
      title: 'Example Domain',
      thumbnail: `data:image/jpeg;base64,${jpeg}`,
      noThumbnail: null,
    });
  });

  it('says no page with no golem browser wired, 404 for an unknown golem, 401 with no token', async () => {
    const store = await freshStore();
    const baseUrl = await serve(store);
    const closed = await get(baseUrl, `/v1/bots/${nimbus.id}/browser/card`);
    expect(readBrowserCard(await closed.json())).toMatchObject({ open: false });
    const missing = await get(
      baseUrl,
      `/v1/bots/11111111-2222-4333-8444-555555555555/browser/card`,
    );
    expect(missing.status).toBe(404);
    const anonymous = await get(baseUrl, `/v1/bots/${nimbus.id}/browser/card`, 'x'.repeat(40));
    expect(anonymous.status).toBe(401);
  });

  it('needs golems.configure on that golem, as the live view does', () => {
    const route = `/v1/bots/${nimbus.id}/browser/card`;
    const member = (permissions: string[], golemIds: string[]) => ({
      memberId: 'm-1',
      owner: false,
      permissions: new Set(permissions) as never,
      golemIds: new Set(golemIds),
    });
    expect(authorizeRoute(member(['golems.configure'], [nimbus.id]), 'GET', route)).toEqual({
      ok: true,
    });
    expect(authorizeRoute(member(['golems.chat'], [nimbus.id]), 'GET', route).ok).toBe(false);
    expect(authorizeRoute(member(['golems.configure'], []), 'GET', route).ok).toBe(false);
  });
});

describe("the card's secret button in autonomous mode", () => {
  it('still gets the forced card, and no value reaches the chat or the card', async () => {
    const store = await freshStore();
    store.saveGolemSecret(
      nimbus.id,
      'TASKBOARD_PASSWORD',
      password,
      { hosts: ['app.taskboard.example'], computers: [] },
      at,
    );
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-browser-card-turn-'));
    dirs.push(dir);
    const page = { title: 'TaskBoard', snapshots: 0, typed: [] as string[] };
    const driver = createBrowserDriver(dir, pageLauncher(page), async () => false);
    const browserMcp = createBrowserMcp(driver, 'http://127.0.0.1:4937', undefined, {
      values: (botId) => store.secretValuesFor(botId),
      typable: (botId) => store.formSecretsFor(botId),
    });
    await driver.navigate(nimbus.id, 'https://app.taskboard.example/login');
    const gate = createDecisionGate({
      now: () => Date.now(),
      schedule: (fn, delayMs) => {
        const timer = setTimeout(fn, delayMs);
        return () => clearTimeout(timer);
      },
    });
    const replies: string[] = [];
    const provider: ModelProvider = {
      id: 'acp',
      async *complete(turn) {
        const route = turn.browserMcp?.url.split('/').at(-1);
        const asked = turn.messages.findLast((message) => message.role === 'user')?.content ?? '';
        const field = /the field "([^"]+)"/.exec(asked)?.[1] ?? '';
        const text = /with the text (\{\{secrets\.[A-Z_]+\}\})/.exec(asked)?.[1] ?? '';
        const reply = (await browserMcp.answer(
          nimbus.id,
          {
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name: 'browser_type', arguments: { selector: field, text } },
          },
          route,
        )) as { result: { content: { text: string }[] } };
        replies.push(reply.result.content[0]?.text ?? '');
        yield 'Done.';
      },
    };
    const content = browserCardMessage({
      kind: 'secret',
      field: '#password',
      name: 'TASKBOARD_PASSWORD',
    });
    const events: ServerEvent[] = [];
    for await (const event of runChatTurn(
      {
        store,
        provider,
        agents: { list: () => [], has: () => true, resolve: () => ({ kind: 'ready', provider }) },
        defaultAgent: 'claude',
        ids: () => crypto.randomUUID(),
        clock: () => new Date(),
        gate,
        browserMcp,
        autonomous: () => true,
      },
      { botId: nimbus.id, content, requestId: 'r-card' },
    )) {
      events.push(event);
      if (event.type === 'approval.required') {
        const id = event.approval.id;
        setTimeout(() => gate.settle(id, 'approve_once'), 0);
      }
    }
    const cards = events.flatMap((event) =>
      event.type === 'approval.required' ? [event.approval] : [],
    );
    expect(cards.map((card) => card.action)).toEqual(['agent_browser_type']);
    expect(cards[0]?.argsSummary).toContain('Host: app.taskboard.example');
    expect(cards[0]?.argsSummary).toContain('{{secrets.TASKBOARD_PASSWORD}}');
    expect(replies).toEqual(['Typed (secret TASKBOARD_PASSWORD filled from the vault).']);
    expect(page.typed).toEqual([password]);
    expect(JSON.stringify(events)).not.toContain(password);
    expect(JSON.stringify(store.listMessages(nimbus.id))).not.toContain(password);
    expect(JSON.stringify(await browserMcp.card(nimbus.id))).not.toContain(password);
    expect((await browserMcp.card(nimbus.id)).noThumbnail).toBe('secret_site');
  });
});
