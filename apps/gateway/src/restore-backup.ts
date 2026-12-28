import {
  chmodSync,
  constants,
  copyFileSync,
  existsSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ownerMemberId } from '@fauve/shared';
import {
  backupId,
  clearPartials,
  forgetRestore,
  pendingRestore,
  pruneBackups,
  type BackupPlaces,
} from './backups.js';
import { nextCron } from './cron.js';

const sidecars = ['-wal', '-shm', '-journal'];
const busyCode = 5;
const triesMax = 3;

function healthy(file: string): boolean {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return db.prepare('PRAGMA quick_check(1)').all()[0]?.['quick_check'] === 'ok';
  } finally {
    db.close();
  }
}

// The backup is a past state: what was under way then must not run a second time.
function settle(db: DatabaseSync, now: Date): void {
  const nowIso = now.toISOString();
  // An older backup predates the board switch. Do not let its historical
  // Done cards change live tickets during the first startup after restore.
  if (
    !db
      .prepare("SELECT 1 FROM pragma_table_info('boards') WHERE name = 'sync_work_item_states'")
      .get()
  ) {
    db.exec('ALTER TABLE boards ADD COLUMN sync_work_item_states INTEGER NOT NULL DEFAULT 1');
  }
  db.exec(`
    UPDATE chat_requests SET finished = 1 WHERE finished = 0;
    UPDATE boards SET auto_run = 0, sync_work_item_states = 0;
    UPDATE local_commands SET status = 'failed', result = 'Restored from a backup'
     WHERE status = 'pending';
    DELETE FROM pairing_codes;
    DELETE FROM pending_routines;
    UPDATE board_cards
       SET work_item_review = 'Restored from a backup. Check whether this work item already exists, then paste its exact URL here.'
     WHERE work_item_url IS NULL
       AND (work_item_review = 'pending' OR work_item_review LIKE 'choice:%');
  `);
  db.prepare(
    `UPDATE board_cards SET column_name = 'failed', run_finished_at = ?, run_waiting = NULL,
       checkout_queued = 0, run_error = 'This run was under way when the backup was made.'
     WHERE column_name = 'running'`,
  ).run(nowIso);
  db.prepare(
    "UPDATE approvals SET status = 'expired', decided_at = ? WHERE status = 'pending'",
  ).run(nowIso);
  const reschedule = db.prepare('UPDATE routines SET next_run_at = ? WHERE id = ?');
  const due = db.prepare('SELECT id, schedule, once FROM routines WHERE next_run_at <= ?');
  for (const { id, schedule, once } of due.all(nowIso)) {
    const next = once === 1 || typeof schedule !== 'string' ? null : nextCron(schedule, now);
    reschedule.run(next?.toISOString() ?? null, String(id));
  }
  db.prepare(
    `INSERT INTO settings (id, value) VALUES (1, ?)
     ON CONFLICT(id) DO UPDATE SET value = json_patch(value, excluded.value)`,
  ).run(JSON.stringify({ scheduler: false, autonomous: false }));
}

// Access withdrawn since the backup stays withdrawn.
function keepRevocations(db: DatabaseSync, current: string, nowIso: string): void {
  db.prepare('ATTACH DATABASE ? AS live').run(current);
  try {
    // On a new install nothing was withdrawn: the backup comes from another database.
    const created = (schema: 'main' | 'live') =>
      db.prepare(`SELECT created_at FROM ${schema}.members WHERE id = ?`).get(ownerMemberId)?.[
        'created_at'
      ];
    if (created('main') !== created('live')) {
      return;
    }
    db.prepare(
      `UPDATE main.devices SET revoked_at = ?
        WHERE revoked_at IS NULL
          AND id NOT IN (SELECT id FROM live.devices WHERE revoked_at IS NULL)`,
    ).run(nowIso);
    db.prepare(
      `UPDATE main.members SET disabled_at = ?
        WHERE disabled_at IS NULL
          AND id NOT IN (SELECT id FROM live.members WHERE disabled_at IS NULL)`,
    ).run(nowIso);
    db.prepare(
      `UPDATE main.members
          SET permissions = (SELECT permissions FROM live.members l WHERE l.id = main.members.id)
        WHERE id IN (SELECT id FROM live.members)`,
    ).run();
    db.prepare(
      `DELETE FROM main.member_golems WHERE NOT EXISTS (
         SELECT 1 FROM live.member_golems l
          WHERE l.member_id = main.member_golems.member_id AND l.bot_id = main.member_golems.bot_id)`,
    ).run();
    db.exec(`
      INSERT INTO main.stt_usage(month,seconds)
        SELECT month,seconds FROM live.stt_usage WHERE true
        ON CONFLICT(month) DO UPDATE SET seconds=max(seconds,excluded.seconds);
      INSERT INTO main.live_voice_usage(month,cents)
        SELECT month,cents FROM live.live_voice_usage WHERE true
        ON CONFLICT(month) DO UPDATE SET cents=max(cents,excluded.cents);
      UPDATE main.user_plugins AS old SET state=json_set(old.state,
        '$.enabled',json(CASE WHEN json_extract(old.state,'$.enabled') AND EXISTS (
          SELECT 1 FROM live.user_plugins AS current
          WHERE current.id=old.id AND json_extract(current.state,'$.enabled')
        ) THEN 'true' ELSE 'false' END),
        '$.grants',json((SELECT json_group_array(g.value)
          FROM json_each(old.state,'$.grants') AS g WHERE EXISTS (
            SELECT 1 FROM live.user_plugins AS current, json_each(current.state,'$.grants') AS active
            WHERE current.id=old.id AND active.value=g.value
          ))));
      -- The companion reads every plugin, so an earlier one does not get that back.
      UPDATE main.settings SET value=json_set(value,'$.companionId',NULL)
        WHERE json_extract(value,'$.companionId') IS NOT NULL
          AND json_extract(value,'$.companionId') IS NOT
            (SELECT json_extract(value,'$.companionId') FROM live.settings WHERE id=1);
      DELETE FROM main.allow_rules WHERE (bot_id, action) NOT IN
        (SELECT bot_id, action FROM live.allow_rules);
      DELETE FROM main.secret_grants WHERE (name, bot_id) NOT IN
        (SELECT name, bot_id FROM live.secret_grants);
      UPDATE main.secrets SET all_golems = 0 WHERE name NOT IN
        (SELECT name FROM live.secrets WHERE all_golems = 1);
    `);
  } finally {
    db.exec('DETACH DATABASE live');
  }
}

// A connection left open by a running gateway keeps SQLite from leaving the write-ahead log.
function inUse(db: DatabaseSync): boolean {
  for (let tries = 0; tries < 30; tries += 1) {
    try {
      if (db.prepare('PRAGMA journal_mode = DELETE').get()?.['journal_mode'] === 'delete') {
        return false;
      }
    } catch (error) {
      if ((error as { errcode?: number }).errcode !== busyCode) {
        throw error;
      }
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
  }
  return true;
}

type Current = 'empty' | 'busy' | 'readable' | 'damaged';

function inspect(dbPath: string): Current {
  if (!existsSync(dbPath) || statSync(dbPath).size === 0) {
    return 'empty';
  }
  try {
    const db = new DatabaseSync(dbPath);
    try {
      if (inUse(db)) {
        return 'busy';
      }
      return db.prepare('PRAGMA quick_check(1)').all()[0]?.['quick_check'] === 'ok'
        ? 'readable'
        : 'damaged';
    } finally {
      db.close();
    }
  } catch {
    // A damaged database is one of the reasons to restore. Its files are kept as they are.
    return 'damaged';
  }
}

function setAside(places: BackupPlaces, current: Current, now: Date): void {
  const target = path.join(places.folder, backupId('before-restore', now));
  for (const suffix of current === 'damaged' ? ['', ...sidecars] : ['']) {
    const source = `${places.dbPath}${suffix}`;
    if (current !== 'empty' && existsSync(source)) {
      const partial = `${target}.partial`;
      copyPrivately(source, partial);
      renameSync(partial, current === 'damaged' ? `${target}.damaged${suffix}` : target);
    }
  }
}

function copyPrivately(source: string, target: string): void {
  copyFileSync(source, target, constants.COPYFILE_FICLONE);
  if (process.platform !== 'win32') {
    chmodSync(target, 0o600);
  }
}

function countTry(file: string): number {
  let tries = 1;
  try {
    tries += Number(readFileSync(file, 'utf8')) || 0;
  } catch {
    // The first try has no count yet.
  }
  writeFileSync(file, String(tries), { mode: 0o600 });
  return tries;
}

export function applyPendingRestore(
  places: BackupPlaces,
  now: () => Date,
  note: (line: string) => void,
): boolean {
  if (!existsSync(places.marker)) {
    return false;
  }
  const id = pendingRestore(places.marker);
  const next = `${places.dbPath}.restoring`;
  const clear = (): void => {
    for (const suffix of ['', ...sidecars]) {
      rmSync(`${next}${suffix}`, { force: true });
    }
  };
  let current: Current;
  try {
    if (id === null) {
      throw new Error('the request is unreadable');
    }
    current = inspect(places.dbPath);
    if (current === 'busy') {
      note('restore: another gateway uses this database; stop it, then start this one again');
      return false;
    }
    // A supervisor that stops a slow start would otherwise do so forever.
    if (countTry(`${places.marker}.tries`) > triesMax) {
      throw new Error(`${id} was interrupted ${triesMax} times`);
    }
    const source = path.join(places.folder, id);
    if (!existsSync(source) || !healthy(source)) {
      throw new Error(`${id} is missing or damaged`);
    }
    clearPartials(places.folder);
    setAside(places, current, now());
    clear();
    copyPrivately(source, next);
    const db = new DatabaseSync(next);
    try {
      db.exec('PRAGMA journal_mode = DELETE; PRAGMA foreign_keys = OFF;');
      settle(db, now());
      if (current === 'readable') {
        keepRevocations(db, places.dbPath, now().toISOString());
      }
    } finally {
      db.close();
    }
    for (const suffix of sidecars) {
      rmSync(`${places.dbPath}${suffix}`, { force: true });
    }
    renameSync(next, places.dbPath);
  } catch (error) {
    for (const cleanup of [
      clear,
      () => clearPartials(places.folder),
      () => forgetRestore(places.marker),
    ]) {
      try {
        cleanup();
      } catch (failure) {
        note('restore cleanup failed: ' + String(failure));
      }
    }
    note(`restore: ${(error as Error).message}; the current database is unchanged`);
    return false;
  }
  note(
    `restored ${id}; routines, autonomous work and automatic boards are off until you turn them on`,
  );
  if (current === 'damaged') {
    note('the replaced database was damaged: check Settings › Members for devices to remove');
  }
  try {
    forgetRestore(places.marker);
    pruneBackups(places.folder);
  } catch (error) {
    note(`restore: could not tidy the backup folder: ${(error as Error).message}`);
  }
  return true;
}
