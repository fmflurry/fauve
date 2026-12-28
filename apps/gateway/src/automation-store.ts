import type { DatabaseSync, SQLOutputValue } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { automationDraft, type AutomationDraft, type AutomationRow } from '@fauve/shared';

export function createAutomationStore(db: DatabaseSync, transaction: (fn: () => void) => void) {
  db.exec(`
 CREATE TABLE IF NOT EXISTS mascot_plans(
 id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
 draft TEXT NOT NULL, status TEXT NOT NULL, stage INTEGER NOT NULL DEFAULT 0,
 until_at TEXT, last TEXT, archived INTEGER DEFAULT 0);
 CREATE INDEX IF NOT EXISTS mascot_owner ON mascot_plans(owner,status);
 CREATE INDEX IF NOT EXISTS mascot_due ON mascot_plans(status,until_at);
 CREATE TABLE IF NOT EXISTS mascot_attention(
 owner TEXT PRIMARY KEY REFERENCES bots(id) ON DELETE CASCADE, enabled INTEGER NOT NULL DEFAULT 0,
 day TEXT, choice TEXT, hidden TEXT NOT NULL DEFAULT '[]');
 CREATE TRIGGER IF NOT EXISTS sync_mascot_edit AFTER UPDATE OF name,prompt,schedule ON routines WHEN NEW.once=0 BEGIN
 UPDATE mascot_plans SET draft=json_set(draft,'$.name',NEW.name,'$.prompt',NEW.prompt,'$.schedule',NEW.schedule)
 WHERE id=NEW.id AND status='active'; END;
 CREATE TRIGGER IF NOT EXISTS forget_plan AFTER DELETE ON routines BEGIN
 DELETE FROM mascot_plans WHERE id=OLD.id; END;
 CREATE TRIGGER IF NOT EXISTS stop_mascot_share AFTER INSERT ON member_golems BEGIN
 DELETE FROM routines WHERE id IN (SELECT id FROM mascot_plans WHERE owner=NEW.bot_id);
 DELETE FROM mascot_plans WHERE owner=NEW.bot_id;
 DELETE FROM mascot_attention WHERE owner=NEW.bot_id; END;`);
  const byId = db.prepare('SELECT * FROM mascot_plans WHERE id=?');
  function row(r: Record<string, SQLOutputValue>): AutomationRow {
    return {
      id: String(r.id),
      draft: automationDraft.parse(JSON.parse(String(r.draft))),
      status: r.status as AutomationRow['status'],
      stage: Number(r.stage),
      last: typeof r.last === 'string' ? r.last : null,
    };
  }
  const stop = db.prepare(
    "UPDATE mascot_plans SET status=?,stage=0 WHERE id=? AND status='active'",
  );
  function finish(id: string, status: 'done' | 'expired' | 'stopped' | 'failed') {
    let changed = false;
    transaction(() => {
      changed = stop.run(status, id).changes === 1;
      if (!changed) return;
      db.prepare('DELETE FROM pending_routines WHERE routine_id=?').run(id);
      db.prepare('UPDATE routines SET next_run_at=NULL WHERE id=?').run(id);
    });
    return changed;
  }
  return {
    finish,
    get(id: string) {
      const r = byId.get(id);
      return r ? row(r) : null;
    },
    list(owner: string) {
      return db
        .prepare(
          `SELECT * FROM mascot_plans WHERE owner=? AND archived=0 ORDER BY CASE status WHEN 'pending' THEN 0 WHEN 'active' THEN 1 ELSE 2 END,rowid DESC LIMIT 100`,
        )
        .all(owner)
        .map(row);
    },
    offer(owner: string, draft: AutomationDraft) {
      const data = JSON.stringify(draft);
      const old = db
        .prepare(
          "SELECT id FROM mascot_plans WHERE owner=? AND draft=? AND status IN ('pending','active')",
        )
        .get(owner, data);
      if (old) return String(old.id);
      if (
        Number(
          db
            .prepare(
              "SELECT count(*) AS n FROM mascot_plans WHERE owner=? AND status IN ('pending','active')",
            )
            .get(owner)?.n,
        ) >= 32
      )
        return null;
      const id = randomUUID();
      db.prepare(
        "INSERT INTO mascot_plans(id,owner,draft,status,until_at) VALUES(?,?,?,'pending',?)",
      ).run(id, owner, data, draft.kind === 'watch' ? new Date(draft.until).toISOString() : null);
      return id;
    },
    remove(owner: string, id: string) {
      // An Agenda link can still call the routine. Keep its stopped state until the routine is deleted.
      if (db.prepare('SELECT 1 FROM routines WHERE id=? AND bot_id=?').get(id, owner)) {
        return (
          db
            .prepare(
              "UPDATE mascot_plans SET archived=1 WHERE id=? AND owner=? AND status<>'active'",
            )
            .run(id, owner).changes === 1
        );
      }
      return (
        db
          .prepare("DELETE FROM mascot_plans WHERE id=? AND owner=? AND status<>'active'")
          .run(id, owner).changes === 1
      );
    },
    approve(owner: string, id: string, draft: AutomationDraft, now: string, next: string) {
      let changed = false;
      transaction(() => {
        if (
          draft.kind === 'skill' &&
          db.prepare('SELECT 1 FROM skills WHERE name=?').get(draft.name)
        )
          return;
        changed =
          db
            .prepare(
              "UPDATE mascot_plans SET draft=?,status=? WHERE id=? AND owner=? AND status='pending'",
            )
            .run(JSON.stringify(draft), draft.kind === 'skill' ? 'done' : 'active', id, owner)
            .changes === 1;
        if (!changed) return;
        if (draft.kind === 'skill') {
          db.prepare('INSERT INTO skills(name,body,created_at) VALUES(?,?,?)').run(
            draft.name,
            draft.prompt,
            now,
          );
          db.prepare('INSERT INTO bot_skills(bot_id,name) VALUES(?,?)').run(owner, draft.name);
        } else {
          db.prepare(
            `INSERT INTO routines(id,bot_id,name,kind,schedule,prompt,quiet,created_at,next_run_at,once)
 VALUES(?,?,?,'cron',?,?,1,?,?,?)`,
          ).run(
            id,
            owner,
            draft.name,
            draft.schedule ?? null,
            draft.prompt,
            now,
            next,
            Number(!draft.schedule),
          );
        }
      });
      return changed;
    },
    progress(id: string, stage: number, last: string | null) {
      db.prepare("UPDATE mascot_plans SET stage=?,last=? WHERE id=? AND status='active'").run(
        stage,
        last,
        id,
      );
    },
    expired(now: string) {
      return db
        .prepare(`SELECT id,owner FROM mascot_plans WHERE status='active' AND until_at<=?`)
        .all(now)
        .map((r) => ({ id: String(r.id), owner: String(r.owner) }));
    },
    attention(owner: string) {
      const r = db.prepare('SELECT * FROM mascot_attention WHERE owner=?').get(owner);
      return {
        enabled: r?.enabled === 1,
        day: r?.day,
        choice: r?.choice,
        hidden: JSON.parse(String(r?.hidden ?? '[]')) as string[],
      };
    },
    preference(owner: string, enabled: boolean, hidden: string[]) {
      db.prepare(
        `INSERT INTO mascot_attention(owner,enabled,hidden) VALUES(?,?,?)
 ON CONFLICT(owner) DO UPDATE SET enabled=excluded.enabled,hidden=excluded.hidden`,
      ).run(owner, Number(enabled), JSON.stringify(hidden.slice(-64)));
    },
    choose(owner: string, day: string, key: string) {
      db.prepare('UPDATE mascot_attention SET day=?,choice=? WHERE owner=?').run(day, key, owner);
    },
    // Replay a new-message check over pairs of real runs. A visible result without
    // intervening user activity invalidates this optimization for the whole routine.
    history(id: string, owner: string) {
      return db
        .prepare(
          `SELECT result,output,started_at,
 (SELECT max(m.seq) FROM messages m WHERE m.bot_id=? AND m.role='user' AND m.origin IS NULL AND m.created_at<=r.started_at) AS cursor
 FROM routine_runs r WHERE routine_id=? AND finished_at IS NOT NULL ORDER BY started_at DESC LIMIT 20`,
        )
        .all(owner, id)
        .reverse();
    },
  };
}
