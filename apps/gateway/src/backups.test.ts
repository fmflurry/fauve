import { pluginSample } from '@fauve/shared';
import { chmodSync } from 'node:fs';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  backupId,
  backupPlaces,
  createBackups,
  databaseFootprintBytes,
  listBackups,
  type Backups,
} from './backups.js';
import { chatCandidates, createChatIndexer, prepareChatIndex } from './chat-index.js';
import { applyPendingRestore } from './restore-backup.js';
import { openBotStore, type BotStore } from './store.js';

const golem = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';
const start = Date.parse('2026-12-22T10:00:00.000Z');
const day = 86_400_000;

let dir: string;
let dbPath: string;
let now: number;
let logs: string[];
let store: BotStore | null;

const clock = () => new Date(now);
const note = (line: string) => void logs.push(line);
const places = () => backupPlaces(dbPath, {});

function backups(copy?: (source: string, target: string) => Promise<void>): Backups {
  return createBackups({
    places: places(),
    automatic: true,
    now: clock,
    log: note,
    ...(copy ? { copy } : {}),
  });
}

function say(id: number, content: string): void {
  store?.appendMessage({
    id: `00000000-0000-4000-9000-${String(id).padStart(12, '0')}`,
    botId: golem,
    role: 'assistant',
    content,
    createdAt: clock().toISOString(),
    sourceDeviceId: null,
    screenshotId: null,
  });
}

const contents = () => store?.listMessages(golem)?.map((message) => message.content);

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'fauve-backups-'));
  dbPath = path.join(dir, 'fauve.sqlite');
  now = start;
  logs = [];
  store = openBotStore(dbPath);
  store.createBot({ id: golem, name: 'Nimbus', createdAt: clock().toISOString() });
});

afterEach(async () => {
  store?.close();
  await rm(dir, { recursive: true, force: true });
});

function restart(): boolean {
  store?.close();
  const restored = applyPendingRestore(places(), clock, note);
  store = openBotStore(dbPath);
  return restored;
}

describe('backups', () => {
  it('copies a database in use, with rows still in its write-ahead log', async () => {
    say(1, 'kept');
    const saved = backups();
    expect(saved.start()).toBeNull();
    expect(saved.start()).toBe('busy');
    expect(saved.state().running).toBe(true);
    await saved.settled();
    const [backup] = saved.state().backups;
    expect(saved.state()).toMatchObject({ running: false, error: null, restoring: null });
    expect(backup).toMatchObject({ kind: 'manual', createdAt: clock().toISOString() });
    const file = path.join(places().folder, backup?.id ?? '');
    const copy = new DatabaseSync(file, { readOnly: true });
    expect(copy.prepare('SELECT content FROM messages').all()).toEqual([{ content: 'kept' }]);
    copy.close();
    expect(await readdir(places().folder)).toEqual([backup?.id]);
    if (process.platform !== 'win32') {
      expect(statSync(file).mode & 0o777).toBe(0o600);
      expect(statSync(places().folder).mode & 0o777).toBe(0o700);
    }
  });

  it('makes one automatic backup a day and keeps seven', async () => {
    const saved = backups(async (_source, target) => writeFileSync(target, 'copy'));
    for (let index = 0; index < 10; index += 1) {
      saved.daily();
      await saved.settled();
      now += day / 2;
      saved.daily();
      await saved.settled();
      now += day / 2;
    }
    const kept = saved.state().backups;
    expect(kept).toHaveLength(7);
    expect(kept[0]?.createdAt).toBe(new Date(start + 9 * day).toISOString());
  });

  it('never deletes a manual backup by itself and stops at twenty', async () => {
    const saved = backups(async (_source, target) => writeFileSync(target, 'copy'));
    for (let index = 0; index < 20; index += 1) {
      expect(saved.start()).toBeNull();
      await saved.settled();
      now += 1000;
    }
    expect(saved.start()).toBe('limit');
    const oldest = saved.state().backups.at(-1)?.id ?? '';
    expect(saved.remove(oldest)).toBeNull();
    expect(saved.remove(oldest)).toBe('not_found');
    expect(saved.remove('../fauve.sqlite')).toBe('not_found');
    expect(existsSync(dbPath)).toBe(true);
    expect(saved.start()).toBeNull();
    await saved.settled();
  });

  it('reports a failed copy, leaves no partial file and works again after it', async () => {
    let broken = true;
    const saved = backups(async (_source, target) => {
      if (broken) throw new Error('disk error');
      writeFileSync(target, 'copy');
    });
    saved.start();
    await saved.settled();
    expect(saved.state()).toMatchObject({ error: 'disk error', backups: [], running: false });
    expect(await readdir(places().folder)).toEqual([]);
    broken = false;
    saved.start();
    await saved.settled();
    expect(saved.state()).toMatchObject({ error: null, backups: [{ kind: 'manual' }] });
  });

  it('honours FAUVE_BACKUP_DIR', () => {
    expect(backupPlaces(dbPath, { FAUVE_BACKUP_DIR: '/mnt/disk' }).folder).toBe('/mnt/disk');
  });

  it('includes the SQLite WAL file in the free-disk-space check', async () => {
    const walPath = `${dbPath}-wal`;
    // Close store first so SQLite finishes its final WAL checkpoint before we measure dbPath.
    store?.close();
    store = null;
    const mainSize = statSync(dbPath).size;
    // Write a large uncheckpointed WAL file (4 MiB) so db + wal > db alone.
    const walBytes = 4 * 1024 * 1024;
    writeFileSync(walPath, Buffer.alloc(walBytes));
    expect(databaseFootprintBytes(dbPath)).toBe(mainSize + walBytes);

    // Free space covers db + 200 MiB spare, but NOT db + 4 MiB WAL + 200 MiB spare.
    const spare = 200 * 1024 ** 2;
    const saved = createBackups({
      places: places(),
      automatic: true,
      now: clock,
      log: note,
      copy: async (_source, target) => writeFileSync(target, 'copy'),
      freeSpace: async () => mainSize + spare + walBytes - 1,
    });
    expect(saved.start()).toBeNull();
    await saved.settled();
    expect(saved.state().error).toBe('there is not enough free disk space');
    expect(saved.state().backups).toEqual([]);
  });
});

describe('restoring a backup', () => {
  async function backedUp(): Promise<{ saved: Backups; id: string }> {
    const saved = backups();
    saved.start();
    await saved.settled();
    now += 60_000;
    return { saved, id: saved.state().backups[0]?.id ?? '' };
  }

  it('restores the chat index and resumes from the checkpoint in the copy', async () => {
    say(1, 'Reykjavík');
    const live = new DatabaseSync(dbPath);
    prepareChatIndex(live);
    createChatIndexer(live)();
    say(2, 'Kyoto');
    const { saved, id } = await backedUp();
    say(3, 'Dublin');
    createChatIndexer(live)();
    live.close();
    expect(saved.restore(id)).toBeNull();
    expect(restart()).toBe(true);
    const copy = new DatabaseSync(dbPath);
    try {
      prepareChatIndex(copy);
      expect(chatCandidates(copy, ['kyoto'], 'all')).toBe('[2]');
      expect(chatCandidates(copy, ['dublin'], 'all')).toBe('[2]');
      createChatIndexer(copy)();
      expect(chatCandidates(copy, ['reykjavik'], 'all')).toBe('[1]');
      expect(chatCandidates(copy, ['kyoto'], 'all')).toBe('[2]');
      expect(chatCandidates(copy, ['dublin'], 'all')).toBe('[]');
    } finally {
      copy.close();
    }
  });

  it('waits for a restart, brings the past back and keeps the replaced database', async () => {
    say(1, 'before');
    const { saved, id } = await backedUp();
    say(2, 'after');
    expect(saved.restore(id)).toBeNull();
    expect(saved.state().restoring).toBe(id);
    expect(saved.remove(id)).toBe('restoring');
    expect(contents()).toEqual(['before', 'after']);
    expect(restart()).toBe(true);
    expect(contents()).toEqual(['before']);
    expect(existsSync(places().marker)).toBe(false);
    const safety = listBackups(places().folder).find((entry) => entry.kind === 'before-restore');
    expect(saved.restore(safety?.id ?? '')).toBeNull();
    now += 60_000;
    expect(restart()).toBe(true);
    expect(contents()).toEqual(['before', 'after']);
    expect(restart()).toBe(false);
  });

  it('does nothing once the restore is cancelled', async () => {
    const { saved, id } = await backedUp();
    say(1, 'after');
    saved.restore(id);
    saved.cancelRestore();
    expect(restart()).toBe(false);
    expect(contents()).toEqual(['after']);
  });

  it('does not run again what was under way when the backup was made', async () => {
    const at = clock().toISOString();
    store?.recordChatRequest(golem, 'call-1', '00000000-0000-4000-9000-000000000001', at);
    store?.writeSettings({ scheduler: true, autonomous: true });
    const db = new DatabaseSync(dbPath);
    db.exec(`
      INSERT INTO boards (id, name, auto_run, created_at, updated_at) VALUES ('b', 'Board', 1, '${at}', '${at}');
      INSERT INTO board_cards (id, board_id, title, column_name, run_waiting, created_at, updated_at)
        VALUES ('c', 'b', 'Card', 'running', 'a job', '${at}', '${at}');
      INSERT INTO approvals (id, bot_id, action, risk_level, args_summary, status, created_at, expires_at)
        VALUES ('a', '${golem}', 'mail', 'high', 'Send', 'pending', '${at}', '2099-01-01T00:00:00.000Z');
    `);
    db.close();
    const { saved, id } = await backedUp();
    saved.restore(id);
    expect(restart()).toBe(true);
    expect(store?.listUnfinishedChatRequests('2000-01-01T00:00:00.000Z')).toEqual([]);
    expect(store?.waitingCards()).toEqual([]);
    expect(store?.readSettings()).toMatchObject({ scheduler: false, autonomous: false });
    const after = new DatabaseSync(dbPath, { readOnly: true });
    expect(after.prepare('SELECT auto_run FROM boards').get()).toEqual({ auto_run: 0 });
    expect(after.prepare('SELECT column_name FROM board_cards').get()).toEqual({
      column_name: 'failed',
    });
    expect(after.prepare('SELECT status FROM approvals').get()).toEqual({ status: 'expired' });
    after.close();
  });

  it('does not give access back to a device or member that lost it since', async () => {
    const at = clock().toISOString();
    const db = new DatabaseSync(dbPath);
    db.exec(`
      INSERT INTO members (id, name, permissions, created_at) VALUES
        ('off', 'Off', '["golems.chat"]', '${at}'), ('less', 'Less', '["golems.chat","golems.configure"]', '${at}'),
        ('gone', 'Gone', '["golems.chat"]', '${at}');
      INSERT INTO member_golems (member_id, bot_id) VALUES ('less', '${golem}');
      INSERT INTO devices (id, name, platform, role, created_at) VALUES
        ('lost', 'Lost', 'ios', 'client', '${at}'), ('safe', 'Safe', 'ios', 'client', '${at}');
    `);
    const { saved, id } = await backedUp();
    db.exec(`
      UPDATE devices SET revoked_at = '${at}' WHERE id = 'lost';
      UPDATE members SET disabled_at = '${at}' WHERE id = 'off';
      UPDATE members SET permissions = '["golems.chat"]' WHERE id = 'less';
      DELETE FROM member_golems;
      DELETE FROM members WHERE id = 'gone';
    `);
    db.close();
    saved.restore(id);
    expect(restart()).toBe(true);
    const after = new DatabaseSync(dbPath, { readOnly: true });
    expect(
      after
        .prepare("SELECT id FROM devices WHERE revoked_at IS NULL AND id IN ('lost', 'safe')")
        .all(),
    ).toEqual([{ id: 'safe' }]);
    expect(
      after
        .prepare("SELECT id, permissions FROM members WHERE disabled_at IS NULL AND name = 'Less'")
        .all(),
    ).toEqual([{ id: 'less', permissions: '["golems.chat"]' }]);
    expect(
      after.prepare("SELECT id FROM members WHERE disabled_at IS NULL AND name != 'Less'").all(),
    ).toHaveLength(1);
    expect(after.prepare('SELECT * FROM member_golems').all()).toEqual([]);
    after.close();
  });

  it('keeps the current database when the backup is damaged, missing or the request unreadable', async () => {
    const { saved, id } = await backedUp();
    say(1, 'after');
    saved.restore(id);
    writeFileSync(path.join(places().folder, id), 'not a database');
    expect(restart()).toBe(false);
    expect(contents()).toEqual(['after']);
    expect(existsSync(places().marker)).toBe(false);
    for (const request of [
      JSON.stringify({ id: backupId('daily', new Date(0)) }),
      JSON.stringify({ id: '../../etc/passwd' }),
      '{',
    ]) {
      writeFileSync(places().marker, request);
      expect(restart()).toBe(false);
    }
    expect(contents()).toEqual(['after']);
    expect(logs.filter((line) => line.includes('the current database is unchanged'))).toHaveLength(
      4,
    );
  });

  it('restores over a damaged database and keeps its files', async () => {
    say(1, 'before');
    const { saved, id } = await backedUp();
    store?.close();
    store = null;
    writeFileSync(dbPath, 'damaged');
    saved.restore(id);
    expect(restart()).toBe(true);
    expect(contents()).toEqual(['before']);
    const damaged = (await readdir(places().folder)).filter((name) => name.endsWith('.damaged'));
    expect(damaged).toHaveLength(1);
    expect(readFileSync(path.join(places().folder, damaged[0] ?? ''), 'utf8')).toBe('damaged');
  });

  it('gives members and devices back on a new install', async () => {
    const at = clock().toISOString();
    const db = new DatabaseSync(dbPath);
    db.exec(`
      INSERT INTO members (id, name, permissions, created_at) VALUES ('ana', 'Ana', '["golems.chat"]', '${at}');
      INSERT INTO member_golems (member_id, bot_id) VALUES ('ana', '${golem}');
      INSERT INTO devices (id, name, platform, role, created_at) VALUES ('phone', 'Phone', 'ios', 'client', '${at}');
    `);
    db.close();
    const { saved, id } = await backedUp();
    store?.close();
    await rm(dbPath);
    await new Promise((resolve) => setTimeout(resolve, 5));
    store = openBotStore(dbPath);
    saved.restore(id);
    expect(restart()).toBe(true);
    const after = new DatabaseSync(dbPath, { readOnly: true });
    expect(after.prepare("SELECT disabled_at FROM members WHERE id = 'ana'").get()).toEqual({
      disabled_at: null,
    });
    expect(after.prepare("SELECT revoked_at FROM devices WHERE id = 'phone'").get()).toEqual({
      revoked_at: null,
    });
    expect(after.prepare('SELECT bot_id FROM member_golems').all()).toEqual([{ bot_id: golem }]);
    after.close();
  });

  it('waits while another gateway has the database open', async () => {
    const { saved, id } = await backedUp();
    say(1, 'after');
    saved.restore(id);
    expect(applyPendingRestore(places(), clock, note)).toBe(false);
    expect(logs.at(-1)).toContain('another gateway uses this database');
    say(2, 'still written');
    expect(saved.state().restoring).toBe(id);
    expect(contents()).toEqual(['after', 'still written']);
    expect(restart()).toBe(true);
    expect(contents()).toEqual([]);
  });

  it('restores when the database file is missing or empty', async () => {
    say(1, 'before');
    const { saved, id } = await backedUp();
    for (const empty of [false, true]) {
      store?.close();
      store = null;
      await rm(dbPath);
      if (empty) writeFileSync(dbPath, '');
      saved.restore(id);
      expect(restart()).toBe(true);
      expect(contents()).toEqual(['before']);
    }
    expect(listBackups(places().folder)).toHaveLength(1);
  });

  it('gives up after three interrupted tries and removes the partial copies', async () => {
    const { saved, id } = await backedUp();
    saved.restore(id);
    writeFileSync(`${places().marker}.tries`, '3');
    const partial = path.join(places().folder, `${backupId('before-restore', clock())}.partial`);
    writeFileSync(partial, 'half');
    expect(listBackups(places().folder)).toHaveLength(1);
    expect(restart()).toBe(false);
    expect(logs.at(-1)).toContain('interrupted 3 times');
    expect(existsSync(partial)).toBe(false);
    saved.restore(id);
    expect(restart()).toBe(true);
    expect((await readdir(dir)).filter((name) => name.startsWith('restore'))).toEqual([]);
  });

  it('skips the slots of the past and the work items under way', async () => {
    const at = clock().toISOString();
    const db = new DatabaseSync(dbPath);
    db.exec(`
      INSERT INTO routines (id, bot_id, name, kind, schedule, prompt, quiet, created_at, next_run_at, once) VALUES
        ('once', '${golem}', 'Once', 'cron', '30 10 22 12 *', 'Go', 0, '${at}', '2026-12-22T10:30:00.000Z', 1),
        ('hourly', '${golem}', 'Hourly', 'cron', '30 * * * *', 'Go', 0, '${at}', '2026-12-22T10:30:00.000Z', 0),
        ('later', '${golem}', 'Later', 'cron', '0 8 * * *', 'Go', 0, '${at}', '2026-12-23T08:00:00.000Z', 0);
      INSERT INTO pending_routines (routine_id) VALUES ('hourly');
      INSERT INTO boards (id, name, created_at, updated_at) VALUES ('b', 'Board', '${at}', '${at}');
      INSERT INTO board_cards (id, board_id, title, column_name, work_item_review, created_at, updated_at)
        VALUES ('c', 'b', 'Card', 'todo', 'pending', '${at}', '${at}');
    `);
    db.close();
    const { saved, id } = await backedUp();
    now = Date.parse('2026-12-22T12:00:00.000Z');
    saved.restore(id);
    expect(restart()).toBe(true);
    const after = new DatabaseSync(dbPath, { readOnly: true });
    expect(after.prepare('SELECT id, next_run_at FROM routines ORDER BY id').all()).toEqual([
      { id: 'hourly', next_run_at: '2026-12-22T12:30:00.000Z' },
      { id: 'later', next_run_at: '2026-12-23T08:00:00.000Z' },
      { id: 'once', next_run_at: null },
    ]);
    expect(after.prepare('SELECT * FROM pending_routines').all()).toEqual([]);
    expect(store?.getBoard('b')?.syncWorkItemStates).toBe(false);
    expect(after.prepare('SELECT work_item_review AS review FROM board_cards').get()).toEqual({
      review: expect.stringContaining('Restored from a backup'),
    });
    after.close();
  });

  it('does not give back an approval rule or a secret withdrawn since', async () => {
    const at = clock().toISOString();
    const db = new DatabaseSync(dbPath);
    db.exec(`
      INSERT INTO allow_rules (id, bot_id, action, created_at) VALUES
        ('r1', '${golem}', 'write_file', '${at}'), ('r2', '${golem}', 'mail', '${at}');
      INSERT INTO secrets (name, value, all_golems, updated_at) VALUES ('KEY', 'v', 1, '${at}'), ('KEPT', 'v', 1, '${at}');
      INSERT INTO secret_grants (name, bot_id) VALUES ('KEY', '${golem}');
    `);
    const { saved, id } = await backedUp();
    db.exec(`
      DELETE FROM allow_rules WHERE action = 'mail';
      DELETE FROM secret_grants;
      UPDATE secrets SET all_golems = 0 WHERE name = 'KEY';
    `);
    db.close();
    saved.restore(id);
    expect(restart()).toBe(true);
    const after = new DatabaseSync(dbPath, { readOnly: true });
    expect(after.prepare('SELECT action FROM allow_rules').all()).toEqual([
      { action: 'write_file' },
    ]);
    expect(after.prepare('SELECT * FROM secret_grants').all()).toEqual([]);
    expect(after.prepare('SELECT name FROM secrets WHERE all_golems = 1').all()).toEqual([
      { name: 'KEPT' },
    ]);
    after.close();
  });

  it('keeps the chosen daily backup while another one is saved', async () => {
    const saved = backups(async (_source, target) => writeFileSync(target, 'copy'));
    for (let index = 0; index < 7; index += 1) {
      saved.start('daily');
      await saved.settled();
      now += day;
    }
    const oldest = saved.state().backups.at(-1)?.id ?? '';
    saved.start('daily');
    saved.restore(oldest);
    await saved.settled();
    expect(saved.state().backups.map((backup) => backup.id)).toContain(oldest);
  });
});
it('retains plugin withdrawals and billed usage on the same installation', async () => {
  const pluginId = pluginSample.id;
  const grant = (allow: boolean) =>
    store!.userPlugins.change({
      type: 'grant',
      pluginId,
      revision: store!.userPlugins.read(pluginId)!.revision,
      botId: golem,
      allow,
    });
  expect(store!.userPlugins.change({ type: 'install', manifest: pluginSample })).toBeNull();
  expect(grant(true)).toBeNull();
  const saved = backups();
  saved.start();
  await saved.settled();
  expect(grant(false)).toBeNull();
  const db = new DatabaseSync(dbPath);
  db.exec(
    "INSERT INTO stt_usage VALUES ('2026-12',60); INSERT INTO live_voice_usage VALUES ('2026-12',42)",
  );
  db.close();
  saved.restore(saved.state().backups[0]!.id);
  expect(restart()).toBe(true);
  expect(store!.stt.view('2026-12')).toMatchObject({ usedSeconds: 60, liveUsedCents: 42 });
  expect(store!.userPlugins.forBot({ botId: golem })).toEqual([]);
});
it('keeps the companion of the backup only when it still is the companion', async () => {
  const other = crypto.randomUUID();
  const restored = async (then: string, since: string | null) => {
    store!.writeSettings({ companionId: then });
    const saved = backups();
    saved.start();
    await saved.settled();
    const id = saved.state().backups[0]!.id;
    store!.writeSettings({ companionId: since });
    now += 60_000;
    saved.restore(id);
    expect(restart()).toBe(true);
    return store!.readSettings().companionId;
  };

  expect(await restored(golem, golem)).toBe(golem);
  expect(await restored(golem, other)).toBeNull();
  expect(await restored(golem, null)).toBeNull();
});
it('reports a non-directory backup path without rejecting', async () => {
  writeFileSync(places().folder, 'other');
  const saved = backups();
  saved.daily();
  await saved.settled();
  expect(saved.state().error).toBeTruthy();
});
it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'starts when the restore folder loses access',
  async () => {
    const saved = backups();
    saved.start();
    await saved.settled();
    saved.restore(saved.state().backups[0]!.id);
    chmodSync(places().folder, 0);
    try {
      expect(restart()).toBe(false);
      expect(existsSync(places().marker)).toBe(false);
    } finally {
      chmodSync(places().folder, 0o700);
    }
  },
);
