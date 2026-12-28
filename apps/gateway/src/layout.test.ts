import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import type { Bot } from '@fauve/shared';
import { EchoModelProvider } from './echo-provider.js';
import { createGatewayServer } from './server.js';
import { openBotStore, type BotStore } from './store.js';

const a = '11111111-2222-4333-8444-555555555555';
const b = '22222222-3333-4444-8555-666666666666';
const c = '33333333-4444-4555-8666-777777777777';

let servers: Server[] = [];

afterEach(async () => {
  await Promise.all(
    servers.map((server) => new Promise((resolve) => server.close(() => resolve(null)))),
  );
  servers = [];
});

async function openStore(): Promise<BotStore> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-layout-'));
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  store.createBot({ id: a, name: 'Alpha', createdAt: '2026-11-08T10:00:00.000Z' });
  store.createBot({ id: b, name: 'Beta', createdAt: '2026-11-08T11:00:00.000Z', group: 'Old' });
  store.createBot({ id: c, name: 'Gamma', createdAt: '2026-11-08T12:00:00.000Z' });
  return store;
}

async function start(store: BotStore): Promise<string> {
  const server = createGatewayServer({
    store,
    provider: new EchoModelProvider(),
    corsOrigin: 'http://localhost:4200',
    ids: () => crypto.randomUUID(),
    clock: () => new Date(),
    rateLimitMax: 100,
    rateLimitWindowMs: 10_000,
    bodyLimitBytes: 64 * 1024,
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('no port');
  }
  return `http://127.0.0.1:${address.port}`;
}

function put(baseUrl: string, body: unknown): Promise<Response> {
  return fetch(`${baseUrl}/v1/layout`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function order(store: BotStore): string[] {
  const sections = store.listSections();
  const rank = (bot: Bot) =>
    bot.pinned ? -2 : bot.group === null ? -1 : sections.indexOf(bot.group);
  return store
    .listBots()
    .sort((left, right) => rank(left) - rank(right) || left.position - right.position)
    .map((bot) => `${bot.name}:${bot.pinned ? 'pin' : (bot.group ?? '-')}`);
}

describe('sidebar layout', () => {
  it('lists a group no section row names yet as a section', async () => {
    const baseUrl = await start(await openStore());
    const listed = await fetch(`${baseUrl}/v1/sections`);
    expect(await listed.json()).toEqual({ sections: ['Old'] });
  });

  it('stores pins, sections, empty sections, and the order of everything', async () => {
    const store = await openStore();
    const baseUrl = await start(store);
    const saved = await put(baseUrl, {
      pinned: [c],
      ungrouped: [],
      sections: [
        { name: 'Work', botIds: [b, a] },
        { name: 'Later', botIds: [] },
      ],
    });
    expect(saved.status).toBe(200);
    expect(await saved.json()).toEqual({ sections: ['Work', 'Later'] });
    expect(order(store)).toEqual(['Gamma:pin', 'Beta:Work', 'Alpha:Work']);
    const listed = await fetch(`${baseUrl}/v1/sections`);
    expect(await listed.json()).toEqual({ sections: ['Work', 'Later'] });
  });

  it('keeps an unpinned bot in its section, and leaves bots the layout does not name alone', async () => {
    const store = await openStore();
    const baseUrl = await start(store);
    await put(baseUrl, { pinned: [a], ungrouped: [], sections: [{ name: 'Old', botIds: [b] }] });
    expect(store.getBot(a)?.pinned).toBe(true);
    expect(store.getBot(c)?.group).toBeNull();
    await put(baseUrl, { pinned: [], ungrouped: [c, a], sections: [{ name: 'Old', botIds: [b] }] });
    expect(order(store)).toEqual(['Gamma:-', 'Alpha:-', 'Beta:Old']);
  });

  it('drops a deleted section from a pinned bot, so the name does not come back', async () => {
    const store = await openStore();
    const baseUrl = await start(store);
    await put(baseUrl, { pinned: [b], ungrouped: [a, c], sections: [] });
    const listed = await fetch(`${baseUrl}/v1/sections`);
    expect(await listed.json()).toEqual({ sections: [] });
    expect(store.getBot(b)?.group).toBeNull();
  });

  it('refuses an unknown bot or a malformed layout and changes nothing', async () => {
    const store = await openStore();
    const baseUrl = await start(store);
    const before = order(store);
    const unknown = await put(baseUrl, {
      pinned: ['44444444-5555-4666-8777-888888888888'],
      ungrouped: [],
      sections: [],
    });
    expect(unknown.status).toBe(400);
    expect(((await unknown.json()) as { error: { code: string } }).error.code).toBe(
      'invalid_layout',
    );
    expect((await put(baseUrl, { pinned: [a, a], ungrouped: [], sections: [] })).status).toBe(400);
    expect(order(store)).toEqual(before);
  });

  it('puts a newly pinned or regrouped bot at the end of its new list', async () => {
    const store = await openStore();
    const baseUrl = await start(store);
    await put(baseUrl, { pinned: [c, b], ungrouped: [a], sections: [] });
    store.updateBot(a, { pinned: true });
    expect(order(store).slice(0, 3)).toEqual(['Gamma:pin', 'Beta:pin', 'Alpha:pin']);
  });

  it('treats "Work" and "work" as one section, so every layout still saves', async () => {
    const store = await openStore();
    store.createBot({
      id: crypto.randomUUID(),
      name: 'Delta',
      createdAt: '2026-11-08T13:00:00.000Z',
      group: 'work',
    });
    store.createBot({
      id: crypto.randomUUID(),
      name: 'Eta',
      createdAt: '2026-11-08T14:00:00.000Z',
      group: 'Work',
    });
    const baseUrl = await start(store);
    const listed = (await (await fetch(`${baseUrl}/v1/sections`)).json()) as { sections: string[] };
    expect(listed.sections).toEqual(['Old', 'Work']);
    store.updateBot(a, { group: 'WORK' });
    expect(store.getBot(a)?.group).toBe('Work');
    const saved = await put(baseUrl, {
      pinned: [],
      ungrouped: [],
      sections: listed.sections.map((name) => ({
        name,
        botIds: store
          .listBots()
          .filter((bot) => bot.group === name)
          .map((bot) => bot.id),
      })),
    });
    expect(saved.status).toBe(200);
  });

  it('numbers positions across every list, so the flat bot list reads in sidebar order', async () => {
    const store = await openStore();
    const baseUrl = await start(store);
    await put(baseUrl, { pinned: [c], ungrouped: [b], sections: [{ name: 'Work', botIds: [a] }] });
    const listed = (await (await fetch(`${baseUrl}/v1/bots`)).json()) as { bots: Bot[] };
    expect(listed.bots.map((bot) => bot.name)).toEqual(['Gamma', 'Beta', 'Alpha']);
  });

  it('leaves the order alone when a patch repeats the pin or the group', async () => {
    const store = await openStore();
    const baseUrl = await start(store);
    await put(baseUrl, { pinned: [c, a], ungrouped: [b], sections: [] });
    store.updateBot(c, { pinned: true });
    store.updateBot(b, { group: null });
    expect(order(store)).toEqual(['Gamma:pin', 'Alpha:pin', 'Beta:-']);
  });

  it('keeps a pinned bot in its section when the section is renamed', async () => {
    const store = await openStore();
    const baseUrl = await start(store);
    await put(baseUrl, { pinned: [b], ungrouped: [a, c], sections: [{ name: 'Old', botIds: [] }] });
    expect(store.getBot(b)?.group).toBe('Old');
    await put(baseUrl, {
      pinned: [b],
      ungrouped: [a, c],
      sections: [{ name: 'Archive', botIds: [] }],
      renames: [{ from: 'Old', to: 'Archive' }],
    });
    expect(store.getBot(b)?.group).toBe('Archive');
  });
});
