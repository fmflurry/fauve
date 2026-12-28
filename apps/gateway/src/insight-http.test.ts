import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseBackupState, parseRecap, parseSearchResult } from '@fauve/shared';
import type { MemberAccess } from './authorization.js';
import { backupPlaces, createBackups, type Backups } from './backups.js';
import { insightRoutes } from './insight-http.js';
import { createMessageSearch, type MessageSearch } from './message-search.js';
import { openBotStore, type BotStore } from './store.js';

const nimbus = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';
const atlas = '11111111-2222-4333-8444-555555555555';
const at = '2026-12-22T10:00:00.000Z';
const later = '2026-12-22T11:00:00.000Z';
const now = new Date('2026-12-22T12:00:00.000Z');
const owner: MemberAccess = {
  memberId: 'owner',
  owner: true,
  permissions: new Set(),
  golemIds: new Set(),
};
const guest: MemberAccess = {
  memberId: 'guest',
  owner: false,
  permissions: new Set(['golems.chat']),
  golemIds: new Set([atlas]),
};

let dir: string;
let store: BotStore;
let search: MessageSearch;
let backups: Backups;

function sql(text: string): void {
  const db = new DatabaseSync(path.join(dir, 'fauve.sqlite'));
  db.exec(text);
  db.close();
}

function say(
  id: string,
  botId: string,
  role: 'user' | 'assistant',
  content: string,
  createdAt = later,
  origin?: 'routine',
): void {
  store.appendMessage({
    id,
    botId,
    role,
    content,
    createdAt,
    sourceDeviceId: null,
    screenshotId: null,
    ...(origin ? { origin } : {}),
  });
}

async function call(
  method: string,
  url: string,
  options: { access?: MemberAccess; foreign?: boolean; body?: unknown; bare?: boolean } = {},
): Promise<{ handled: boolean; status: number; body: unknown }> {
  const { pathname, searchParams } = new URL(url, 'http://localhost');
  let answer = { status: 0, body: null as unknown };
  const handled = await insightRoutes({
    method,
    path: pathname,
    params: searchParams,
    access: options.access ?? owner,
    foreign: options.foreign ?? false,
    now,
    store,
    search: options.bare ? undefined : search,
    backups: options.bare ? undefined : backups,
    read: () => Promise.resolve({ ok: true, value: options.body }),
    write: (status, body) => {
      answer = { status, body };
    },
  });
  return { handled, ...answer };
}

it('keeps follow-ups owner-only and validates changes before enabling a private chat', async () => {
  const route = '/v1/follow-ups';
  const body = { kind: 'enable', botId: nimbus, enabled: true };
  expect((await call('GET', route, { access: guest })).status).toBe(403);
  expect((await call('POST', route, { body, access: guest })).status).toBe(403);
  expect((await call('POST', route, { body, foreign: true })).status).toBe(403);
  expect((await call('POST', route, { body: { ...body, script: 'x' } })).status).toBe(400);
  expect((await call('POST', route, { body })).status).toBe(200);
  expect((await call('GET', route)).body).toMatchObject({
    chats: expect.arrayContaining([expect.objectContaining({ id: nimbus, enabled: true })]),
  });
});

const find = async (query: string, access = owner) => {
  const { status, body } = await call('GET', `/v1/search?q=${encodeURIComponent(query)}`, {
    access,
  });
  expect(status).toBe(200);
  const parsed = parseSearchResult(body);
  if (!parsed.success) throw parsed.error;
  return parsed.data;
};

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'fauve-insight-'));
  const dbPath = path.join(dir, 'fauve.sqlite');
  store = openBotStore(dbPath);
  store.createBot({ id: nimbus, name: 'Nimbus', createdAt: at });
  store.createBot({ id: atlas, name: 'Atlas', createdAt: at });
  search = createMessageSearch(dbPath);
  backups = createBackups({
    places: backupPlaces(dbPath, {}),
    automatic: true,
    now: () => now,
    log: () => undefined,
  });
  sql(`
    INSERT INTO channels (id, title, created_at, updated_at) VALUES ('chan', 'Launch', '${at}', '${at}');
    INSERT INTO channel_messages (id, channel_id, seq, author_kind, author_name, role, text, status, created_at, updated_at) VALUES
      ('cm1', 'chan', 1, 'golem', 'Atlas', 'assistant', 'The résumé is ready', 'done', '${later}', '${later}'),
      ('cm2', 'chan', 2, 'golem', 'Atlas', 'assistant', '', 'failed', '${later}', '${later}');
    INSERT INTO boards (id, name, created_at, updated_at) VALUES ('board', 'Site', '${at}', '${at}');
    INSERT INTO board_cards (id, board_id, title, description, column_name, run_finished_at, run_error, archived_at, created_at, updated_at) VALUES
      ('k1', 'board', 'Write the résumé', '', 'review', '${later}', NULL, NULL, '${at}', '${later}'),
      ('k2', 'board', 'Broken', '', 'failed', '${later}', 'No network', NULL, '${at}', '${later}'),
      ('k3', 'board', 'Old résumé', '', 'done', '${later}', NULL, '${later}', '${at}', '${later}');
  `);
});

afterEach(async () => {
  await search.close();
  await backups.settled();
  store.close();
  await rm(dir, { recursive: true, force: true });
});

describe('search', () => {
  it('finds a message, a channel message and a card, whatever the accents and case', async () => {
    say('m1', nimbus, 'assistant', 'Voici ton RÉSUMÉ du matin');
    say('m2', atlas, 'user', 'un autre sujet');
    const { hits, partial } = await find('resume');
    expect(partial).toBe(false);
    expect(hits.map((hit) => [hit.kind, hit.id, hit.placeName, hit.author])).toEqual([
      ['chat', 'm1', 'Nimbus', 'Nimbus'],
      ['channel', 'cm1', 'Launch', 'Atlas'],
      ['card', 'k1', 'Site', null],
    ]);
    expect(hits[0]?.excerpt).toEqual({
      before: 'Voici ton ',
      match: 'RÉSUMÉ',
      after: ' du matin',
    });
  });

  it('needs every word, treats % and _ as text, and sees a message written since', async () => {
    say('m1', nimbus, 'user', 'remise de 50% sur tout');
    expect((await find('50% remise')).hits).toHaveLength(1);
    expect((await find('50% absent')).hits).toHaveLength(0);
    expect((await find('5_%')).hits).toHaveLength(0);
    say('m2', nimbus, 'user', 'encore 50% de remise');
    expect((await find('50% remise')).hits.map((hit) => hit.id)).toEqual(['m2', 'm1']);
  });

  it('shows a member only the chats of the golems they share', async () => {
    say('m1', nimbus, 'assistant', 'secret résumé');
    say('m2', atlas, 'assistant', 'shared résumé');
    expect((await find('résumé', guest)).hits.map((hit) => hit.id)).toEqual(['m2']);
    expect((await find('résumé', { ...guest, golemIds: new Set() })).hits).toEqual([]);
    expect((await find('résumé', { ...guest, permissions: new Set() })).hits).toEqual([]);
  });

  it('leaves routine prompts out and says when it stopped early', async () => {
    say('m0', nimbus, 'user', 'needle prompt', later, 'routine');
    expect((await find('needle')).hits).toEqual([]);
    for (let index = 0; index < 31; index += 1) {
      say(`n${index}`, nimbus, 'user', `needle ${index}`);
    }
    const { hits, partial } = await find('needle');
    expect(hits).toHaveLength(30);
    expect(hits[0]?.id).toBe('n30');
    expect(partial).toBe(true);
  });

  it('refuses a short query and says when it cannot search', async () => {
    expect((await call('GET', '/v1/search?q=a')).status).toBe(400);
    expect((await call('GET', '/v1/search?q=abc', { bare: true })).status).toBe(503);
    const pending = expect(search.find('needle', null)).rejects.toThrow('closing');
    await search.close();
    await pending;
  });
});

describe('recap', () => {
  const recap = async (access = owner, since = at) => {
    const { status, body } = await call('GET', `/v1/recap?since=${since}`, { access });
    expect(status).toBe(200);
    const parsed = parseRecap(body);
    if (!parsed.success) throw parsed.error;
    return parsed.data;
  };

  beforeEach(() => {
    say('old', nimbus, 'assistant', 'before leaving', at);
    say('m1', nimbus, 'assistant', 'first');
    say('m2', nimbus, 'assistant', 'latest answer', '2026-12-22T11:30:00.000Z');
    say('m3', atlas, 'user', 'my own message');
    say('m4', atlas, 'assistant', 'routine report', later, 'routine');
    sql(`
      INSERT INTO routines (id, bot_id, name, kind, prompt, quiet, created_at) VALUES ('r', '${atlas}', 'Mail', 'cron', 'p', 0, '${at}');
      INSERT INTO routine_runs (id, routine_id, bot_id, started_at, finished_at, result, output) VALUES
        ('r1', 'r', '${atlas}', '${at}', '${later}', 'kept', 'Two mails'),
        ('r2', 'r', '${atlas}', '${at}', '${later}', 'quiet', 'Nothing'),
        ('r3', 'r', '${atlas}', '${at}', '${later}', 'failed', 'No sign-in');
      INSERT INTO approvals (id, bot_id, action, risk_level, args_summary, status, created_at, expires_at) VALUES
        ('a1', '${atlas}', 'mail', 'high', 'Send a mail', 'pending', '${at}', '2026-12-23T00:00:00.000Z'),
        ('a2', '${atlas}', 'mail', 'high', 'Too late', 'pending', '${at}', '${later}');
    `);
  });

  it('lists what waits, then what failed, then what finished', async () => {
    const { items, counts } = await recap();
    expect(items.map((item) => [item.outcome, item.source, item.id, item.count])).toEqual([
      ['waiting', 'card', 'k1', 1],
      ['waiting', 'approval', 'a1', 1],
      ['failed', 'routine', 'r3', 1],
      ['failed', 'card', 'k2', 1],
      ['failed', 'channel', 'cm2', 1],
      ['finished', 'chat', 'm2', 2],
      ['finished', 'routine', 'r1', 1],
      ['finished', 'channel', 'cm1', 1],
    ]);
    expect(items[5]?.detail).toBe('latest answer');
    expect(counts).toEqual({ waiting: 2, failed: 3, finished: 4 });
  });

  it('shows a member only their golems, and never a board or a channel', async () => {
    const { items } = await recap(guest);
    expect(items.map((item) => item.id)).toEqual(['a1', 'r3', 'r1']);
  });

  it('keeps only what still waits when nothing happened, and limits the look back', async () => {
    const quiet = await recap(owner, now.toISOString());
    expect(quiet.items.map((item) => item.id)).toEqual(['a1']);
    expect((await recap(owner, '2020-01-01T00:00:00.000Z')).since).toBe('2026-11-22T12:00:00.000Z');
    expect((await call('GET', '/v1/recap?since=yesterday')).status).toBe(400);
  });
});

describe('backup routes', () => {
  it('lets the owner make, restore, cancel and delete a backup', async () => {
    const made = await call('POST', '/v1/backups');
    expect(made.status).toBe(202);
    expect((await call('POST', '/v1/backups')).status).toBe(409);
    await backups.settled();
    const listed = parseBackupState((await call('GET', '/v1/backups')).body);
    const id = listed.success ? (listed.data.backups[0]?.id ?? '') : '';
    expect((await call('PUT', '/v1/backups/restore', { body: { id } })).body).toMatchObject({
      restoring: id,
    });
    expect((await call('DELETE', `/v1/backups/${id}`)).status).toBe(409);
    expect((await call('DELETE', '/v1/backups/restore')).body).toMatchObject({ restoring: null });
    expect((await call('DELETE', `/v1/backups/${id}`)).body).toMatchObject({ backups: [] });
    expect((await call('PUT', '/v1/backups/restore', { body: { id } })).status).toBe(404);
    expect((await call('PUT', '/v1/backups/restore', { body: { id: '../x' } })).status).toBe(400);
    expect((await call('PATCH', '/v1/backups')).status).toBe(404);
  });

  it('refuses a member and a foreign page', async () => {
    expect((await call('GET', '/v1/backups', { access: guest })).status).toBe(403);
    expect((await call('POST', '/v1/backups', { foreign: true })).status).toBe(403);
    expect((await call('GET', '/v1/backups', { bare: true })).status).toBe(503);
    expect((await call('GET', '/v1/backupsies')).handled).toBe(false);
  });
});
