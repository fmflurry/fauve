import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  followUpStatus,
  type FollowUpView,
  type FollowUpCommand,
  type ChatMessage,
} from '@fauve/shared';
import { wallDay } from './agenda-store.js';
import { nextCron } from './cron.js';
import { interpret, nextDay, planTitle, recurringRequest } from './follow-up-text.js';

type Schedule = Extract<FollowUpCommand, { kind: 'automate' }>;
type Transaction = (work: () => void) => void;

export function createFollowUps(
  db: DatabaseSync,
  transaction: Transaction,
  schedule: (bot: string, cmd: Schedule, now: Date, next: Date) => void,
) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS followed_chats(
      bot TEXT PRIMARY KEY REFERENCES bots(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS follow_ups(
      id TEXT PRIMARY KEY,
      bot TEXT NOT NULL REFERENCES followed_chats(bot) ON DELETE CASCADE,
      source TEXT UNIQUE NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      evidence TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      status TEXT NOT NULL, due TEXT, snooze TEXT, notified INTEGER NOT NULL DEFAULT 0,
      revision INTEGER NOT NULL DEFAULT 1, previous TEXT,
      prior TEXT REFERENCES messages(id) ON DELETE CASCADE,
      pattern TEXT, days INTEGER NOT NULL DEFAULT 0, UNIQUE(bot,pattern)
    );
    CREATE INDEX IF NOT EXISTS follow_due ON follow_ups(notified,status,due);
    CREATE INDEX IF NOT EXISTS follow_evidence ON follow_ups(evidence);
    CREATE INDEX IF NOT EXISTS follow_prior ON follow_ups(prior);
    CREATE TABLE IF NOT EXISTS repeated_requests(
      message TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
      bot TEXT NOT NULL REFERENCES followed_chats(bot) ON DELETE CASCADE,
      pattern TEXT NOT NULL, day TEXT NOT NULL, UNIQUE(bot,pattern,day)
    );
    CREATE TRIGGER IF NOT EXISTS stop_following_shared AFTER INSERT ON member_golems
    BEGIN DELETE FROM followed_chats WHERE bot=NEW.bot_id; END;
  `);
  const enabled = db.prepare('SELECT 1 FROM followed_chats WHERE bot=?');
  const candidates = db.prepare(`
    SELECT f.id,m.content AS title,
      f.evidence=(
        SELECT id FROM messages WHERE bot_id=f.bot AND role='user'
          AND seq<(SELECT seq FROM messages WHERE id=?) ORDER BY seq DESC LIMIT 1
      ) AND julianday(?) - julianday(e.created_at) BETWEEN 0 AND (30.0 / 1440) AS adjacent
    FROM follow_ups f JOIN messages m ON m.id=f.source JOIN messages e ON e.id=f.evidence
    WHERE f.bot=? AND f.status IN ('open','waiting')`);
  const insert = db.prepare(`
    INSERT OR IGNORE INTO follow_ups(id,bot,source,evidence,status,due,pattern,days)
    VALUES(?,?,?,?,?,?,?,?)`);
  const update = db.prepare(`
    UPDATE follow_ups SET
      previous=json_object('status',status,'due',due,'snooze',snooze,'notified',notified),
      prior=evidence, status=?,due=?,snooze=?,notified=0,evidence=?,revision=revision+1
    WHERE id=?`);
  const list = db.prepare(`
    SELECT f.*,m.content AS title,e.content AS quote,p.content AS old
    FROM follow_ups f JOIN messages m ON m.id=f.source JOIN messages e ON e.id=f.evidence
    LEFT JOIN messages p ON p.id=f.prior
    ORDER BY f.status NOT IN ('open','waiting'), f.due IS NULL,f.due,f.rowid DESC`);
  const find = db.prepare('SELECT * FROM follow_ups WHERE id=? AND revision=?');
  const nullable = (value: unknown) => (typeof value === 'string' ? value : null);
  function view(now: Date): FollowUpView {
    return {
      today: wallDay(now),
      chats: db
        .prepare(
          `SELECT id,name,bot FROM bots LEFT JOIN followed_chats ON bot=id
           WHERE COALESCE(template_id,'') NOT LIKE 'mascot:%' AND NOT EXISTS (SELECT 1 FROM member_golems WHERE bot_id=bots.id) ORDER BY name`,
        )
        .all()
        .map((row) => ({
          id: String(row['id']),
          name: String(row['name']),
          enabled: row['bot'] !== null,
        })),
      items: list.all().map((row) => ({
        id: String(row['id']),
        botId: String(row['bot']),
        revision: Number(row['revision']),
        title: row['pattern'] ? String(row['title']) : planTitle(String(row['title'])),
        original: String(row['title']),
        status: followUpStatus.parse(row['status']),
        due: nullable(row['due']),
        snoozedUntil: nullable(row['snooze']),
        source: String(row['source']),
        evidence: String(row['quote']),
        previous: nullable(row['old']),
        days: Number(row['days']),
      })),
    };
  }
  function observe(m: ChatMessage) {
    if (
      m.content.length > 400 ||
      m.role !== 'user' ||
      m.origin ||
      m.spoken ||
      m.attachments?.length ||
      m.screenshotId ||
      !enabled.get(m.botId)
    )
      return;
    const now = new Date(m.createdAt);
    const pattern = recurringRequest(m.content);
    if (pattern) {
      const day = wallDay(now);
      transaction(() => {
        db.prepare('DELETE FROM repeated_requests WHERE bot=? AND day<?').run(
          m.botId,
          nextDay(now, -20),
        );
        const added = db
          .prepare('INSERT OR IGNORE INTO repeated_requests VALUES(?,?,?,?)')
          .run(m.id, m.botId, pattern, day);
        if (!added.changes) return;
        const days = Number(
          db
            .prepare('SELECT count(*) AS n FROM repeated_requests WHERE bot=? AND pattern=?')
            .get(m.botId, pattern)?.['n'],
        );
        if (days < 3) return;
        const existing = db
          .prepare("SELECT prompt FROM routines WHERE bot_id=? AND kind='cron'")
          .all(m.botId);
        if (existing.some((r) => recurringRequest(String(r['prompt'])) === pattern)) return;
        insert.run(randomUUID(), m.botId, m.id, m.id, 'suggested', null, pattern, days);
      });
      return;
    }
    const open = candidates.all(m.id, m.createdAt, m.botId).map((row) => ({
      id: String(row['id']),
      title: String(row['title']),
      adjacent: row['adjacent'] === 1,
    }));
    const action = interpret(m.content, now, open);
    if (!action) return;
    if (action.id === null) {
      insert.run(randomUUID(), m.botId, m.id, m.id, action.status, action.due, null, 0);
    } else {
      const current = db
        .prepare(
          `SELECT f.snooze,m.seq FROM follow_ups f JOIN messages m ON m.id=f.evidence
           WHERE f.id=? AND m.seq<(SELECT seq FROM messages WHERE id=?)`,
        )
        .get(action.id, m.id);
      if (current)
        update.run(action.status, action.due, nullable(current['snooze']), m.id, action.id);
    }
  }
  function edit(cmd: FollowUpCommand, now: Date) {
    if (cmd.kind === 'enable') {
      if (!cmd.enabled) {
        db.prepare('DELETE FROM followed_chats WHERE bot=?').run(cmd.botId);
        return true;
      }
      if (
        !db
          .prepare(
            "SELECT 1 FROM bots WHERE id=? AND COALESCE(template_id,'') NOT LIKE 'mascot:%' AND NOT EXISTS(SELECT 1 FROM member_golems WHERE bot_id=?)",
          )
          .get(cmd.botId, cmd.botId)
      )
        return false;
      db.prepare('INSERT OR IGNORE INTO followed_chats VALUES(?)').run(cmd.botId);
      return true;
    }
    const row = find.get(cmd.id, cmd.revision);
    if (!row) return false;
    const status = followUpStatus.parse(row['status']);
    if (cmd.kind === 'automate') {
      if (status !== 'suggested') return false;
      const next = nextCron(cmd.schedule, now);
      if (!next) return false;
      transaction(() => {
        const changed = db
          .prepare(
            "UPDATE follow_ups SET status='automated',prior=NULL,previous=NULL,revision=revision+1 WHERE id=? AND revision=?",
          )
          .run(cmd.id, cmd.revision);
        if (changed.changes) schedule(String(row['bot']), cmd, now, next);
      });
      return true;
    }
    if (status === 'automated') return false;
    if (cmd.kind === 'undo') {
      return (
        db
          .prepare(
            `UPDATE follow_ups SET status=json_extract(previous,'$.status'),due=json_extract(previous,'$.due'),
               snooze=json_extract(previous,'$.snooze'),notified=json_extract(previous,'$.notified'),evidence=prior,
               previous=NULL,prior=NULL,revision=revision+1 WHERE id=? AND previous IS NOT NULL`,
          )
          .run(cmd.id).changes === 1
      );
    }
    if (cmd.kind === 'reopen') {
      if (status !== 'done' && status !== 'dismissed') return false;
    } else if (
      status === 'done' ||
      status === 'dismissed' ||
      (status === 'suggested' && cmd.kind !== 'dismiss')
    )
      return false;
    const state =
      cmd.kind === 'done'
        ? 'done'
        : cmd.kind === 'dismiss'
          ? 'dismissed'
          : cmd.kind === 'reopen'
            ? row['pattern']
              ? 'suggested'
              : 'open'
            : status;
    update.run(
      state,
      cmd.kind === 'date' ? cmd.due : nullable(row['due']),
      cmd.kind === 'snooze' ? nextDay(now) : null,
      String(row['evidence']),
      cmd.id,
    );
    return true;
  }
  const dueWhere = `WHERE notified=0 AND status IN ('open','waiting')
    AND (snooze<=? OR (snooze IS NULL AND due<=?))`;
  const hasDue = db.prepare(`SELECT 1 FROM follow_ups ${dueWhere} LIMIT 1`);
  const claimDue = db.prepare(`
    UPDATE follow_ups SET snooze=NULL,notified=CASE WHEN due>? THEN 0 ELSE 1 END
    ${dueWhere} RETURNING bot`);
  function due(now: Date) {
    if (now.getHours() < 9 || now.getHours() >= 19) return [];
    const day = wallDay(now);
    if (!hasDue.get(day, day)) return [];
    const rows = claimDue.all(day, day, day);
    return [...new Set(rows.map((r) => String(r['bot'])))];
  }
  return { observe, edit, view, due, enabled: (bot: string) => !!enabled.get(bot) };
}
