import type { DatabaseSync } from 'node:sqlite';
import {
  golemPolicy,
  routinePolicy,
  type AutonomyEdit,
  type AutonomyView,
  type GolemPolicy,
  type RoutinePolicy,
} from '@fauve/shared';

type Summary = NonNullable<AutonomyView['routines'][number]['review']>;
const dayMs = 86_400_000;
const dayOf = (now: Date) => now.toISOString().slice(0, 10);

export function createAutonomyStore(db: DatabaseSync, transaction: (work: () => void) => void) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS golem_policy (
      bot_id TEXT PRIMARY KEY REFERENCES bots(id) ON DELETE CASCADE,
      policy TEXT NOT NULL, reviewed TEXT
    );
    CREATE TABLE IF NOT EXISTS routine_policy (
      routine_id TEXT PRIMARY KEY REFERENCES routines(id) ON DELETE CASCADE,
      policy TEXT NOT NULL, review TEXT
    );
    CREATE TABLE IF NOT EXISTS routine_chat_cursor (
      routine_id TEXT PRIMARY KEY REFERENCES routines(id) ON DELETE CASCADE,
      seq INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS pending_routines (
      routine_id TEXT PRIMARY KEY REFERENCES routines(id) ON DELETE CASCADE,
      resume_from TEXT
    );
    CREATE TABLE IF NOT EXISTS routine_evaluations (
      run_id TEXT PRIMARY KEY REFERENCES routine_runs(id) ON DELETE CASCADE,
      checkpoint TEXT, interrupted INTEGER NOT NULL DEFAULT 0,
      value REAL, met INTEGER, rating TEXT
    );
    CREATE TABLE IF NOT EXISTS routine_review_counts (
      routine_id TEXT NOT NULL REFERENCES routines(id) ON DELETE CASCADE,
      day TEXT NOT NULL, runs INTEGER, failed INTEGER, met INTEGER, missed INTEGER,
      useful INTEGER, corrections INTEGER, PRIMARY KEY(routine_id,day)
    );
  `);
  const settings = db.prepare('SELECT policy FROM golem_policy WHERE bot_id=?');
  const plans = db.prepare('SELECT policy,review FROM routine_policy WHERE routine_id=?');
  const pending = db.prepare('SELECT routine_id,resume_from FROM pending_routines ORDER BY rowid');
  const totals = `SELECT coalesce(sum(coalesce(total_tokens,input_tokens+output_tokens)),0) AS tokens,
    count(*)-count(coalesce(total_tokens,input_tokens+output_tokens)) AS missing
    FROM usage_records WHERE at>=? AND at<? AND `;
  const perBot = db.prepare(totals + 'golem_id=?');
  const perRoutine = db.prepare(totals + 'routine_id=?');
  const spending = (bot: string, now: Date, id: string | null = null) => {
    const row = (id === null ? perBot : perRoutine).get(
      dayOf(now),
      dayOf(new Date(now.getTime() + dayMs)),
      id ?? bot,
    );
    return { tokens: Number(row?.['tokens']), missing: Number(row?.['missing']) };
  };
  function policyFor(bot: string): GolemPolicy {
    const row = settings.get(bot);
    return row
      ? golemPolicy.parse(JSON.parse(String(row['policy'])))
      : { dailyTokens: 0, nightlyReview: false, deferredSkills: [] };
  }
  function planFor(id: string): RoutinePolicy {
    const row = plans.get(id);
    return row
      ? routinePolicy.parse(JSON.parse(String(row['policy'])))
      : { dailyTokens: 0, goal: null };
  }
  function reviewFor(id: string): Summary | null {
    const raw = plans.get(id)?.['review'];
    return typeof raw === 'string' ? (JSON.parse(raw) as Summary) : null;
  }
  const recent =
    db.prepare(`SELECT r.id,e.* FROM routine_runs r LEFT JOIN routine_evaluations e ON e.run_id=r.id
    WHERE r.routine_id=? ORDER BY r.started_at DESC,r.rowid DESC LIMIT 10`);
  function results(id: string): AutonomyView['routines'][number]['results'] {
    return recent.all(id).map((row) => ({
      id: String(row['id']),
      checkpoint: typeof row['checkpoint'] === 'string' ? row['checkpoint'] : null,
      value: typeof row['value'] === 'number' ? row['value'] : null,
      met: row['met'] == null ? null : row['met'] === 1,
      interrupted: row['interrupted'] === 1,
      rating: row['rating'] === 'useful' || row['rating'] === 'correction' ? row['rating'] : null,
    }));
  }
  const slot = db.prepare(
    'INSERT OR IGNORE INTO pending_routines(routine_id,resume_from) VALUES (?,?)',
  );
  const consume = db.prepare('DELETE FROM pending_routines WHERE routine_id=?');
  const schedule = db.prepare('UPDATE routines SET next_run_at=? WHERE id=?');
  const status =
    db.prepare(`INSERT INTO routine_evaluations(run_id,checkpoint) SELECT id,? FROM routine_runs WHERE id=?
     ON CONFLICT(run_id) DO UPDATE SET checkpoint=excluded.checkpoint`);
  const owners = db.prepare('SELECT id FROM routines WHERE bot_id=?');
  const aggregate = `count(*) runs, count(*) FILTER(WHERE result='failed') failed,
      count(*) FILTER(WHERE met=1) met, count(*) FILTER(WHERE met=0) missed,
      count(*) FILTER(WHERE rating='useful') useful, count(*) FILTER(WHERE rating='correction') corrections`;
  const rollup = db.prepare(`INSERT INTO routine_review_counts
    SELECT routine_id,substr(finished_at,1,10),${aggregate}
    FROM (SELECT id,routine_id,finished_at,result FROM routine_runs WHERE routine_id=? AND finished_at IS NOT NULL
      ORDER BY started_at DESC,id DESC LIMIT -1 OFFSET ?) r
    LEFT JOIN routine_evaluations e ON e.run_id=r.id GROUP BY routine_id,substr(finished_at,1,10)
    ON CONFLICT(routine_id,day) DO UPDATE SET runs=runs+excluded.runs,failed=failed+excluded.failed,
      met=met+excluded.met,missed=missed+excluded.missed,useful=useful+excluded.useful,corrections=corrections+excluded.corrections`);
  const summary =
    db.prepare(`SELECT sum(runs) runs,sum(failed) failed,sum(met) met,sum(missed) missed,
    sum(useful) useful,sum(corrections) corrections FROM (
    SELECT ${aggregate} FROM routine_runs r LEFT JOIN routine_evaluations e ON e.run_id=r.id
      WHERE routine_id=? AND finished_at>=? AND finished_at<?
    UNION ALL SELECT runs,failed,met,missed,useful,corrections FROM routine_review_counts WHERE routine_id=? AND day>=? AND day<?)`);
  const dueReview =
    db.prepare(`SELECT bot_id FROM golem_policy WHERE (reviewed IS NULL OR reviewed<?)
     AND json_extract(policy,'$.nightlyReview')=1`);
  const saveReview = db.prepare(`INSERT INTO routine_policy(routine_id,policy,review) VALUES(?,?,?)
    ON CONFLICT(routine_id) DO UPDATE SET review=excluded.review`);
  return {
    policyFor,
    planFor,
    chatCursor(bot: string, id: string) {
      const row = db
        .prepare(
          `SELECT (SELECT seq FROM routine_chat_cursor WHERE routine_id=?) AS last,
        (SELECT coalesce(max(seq),0) FROM messages WHERE bot_id=? AND role='user' AND origin IS NULL) AS latest`,
        )
        .get(id, bot);
      return { last: row?.['last'], latest: Number(row?.['latest']) };
    },
    saveChatCursor(id: string, seq: number) {
      db.prepare(
        'INSERT OR REPLACE INTO routine_chat_cursor SELECT id,? FROM routines WHERE id=?',
      ).run(seq, id);
    },
    results,
    reviewFor,
    budgetError(bot: string, now: Date, id?: string | null): string | null {
      const limit = policyFor(bot).dailyTokens;
      if (limit && spending(bot, now).tokens >= limit)
        return 'Agent daily token limit reached. Resets at 00:00 UTC.';
      if (id) {
        const max = planFor(id).dailyTokens;
        if (max && spending(bot, now, id).tokens >= max)
          return 'Routine daily token limit reached. Resets at 00:00 UTC.';
      }
      return null;
    },
    view(bot: string, now: Date, skills: string[]): AutonomyView {
      const queued = new Set(pending.all().map((row) => row['routine_id']));
      const policy = policyFor(bot);
      return {
        policy: {
          ...policy,
          deferredSkills: policy.deferredSkills.filter((name) => skills.includes(name)),
        },
        skills,
        spending: spending(bot, now),
        routines: owners.all(bot).map((row) => {
          const id = String(row['id']);
          return {
            id,
            policy: planFor(id),
            spending: spending(bot, now, id),
            queued: queued.has(id),
            results: results(id),
            review: policy.nightlyReview ? reviewFor(id) : null,
          };
        }),
      };
    },
    edit(bot: string, edit: AutonomyEdit): boolean {
      if (edit.kind === 'golem') {
        db.prepare(
          `INSERT INTO golem_policy(bot_id,policy) VALUES(?,?)
          ON CONFLICT(bot_id) DO UPDATE SET policy=excluded.policy,reviewed=NULL`,
        ).run(bot, JSON.stringify(edit.policy));
        return true;
      }
      const id = edit.routineId;
      const routine = db
        .prepare('SELECT kind,once FROM routines WHERE id=? AND bot_id=?')
        .get(id, bot);
      if (!routine) return false;
      if (edit.kind === 'routine') {
        if (edit.policy.check && (routine['kind'] !== 'cron' || routine['once'] === 1))
          return false;
        const reset = JSON.stringify(planFor(id).check) !== JSON.stringify(edit.policy.check);
        const target = (policy: RoutinePolicy) =>
          policy.goal ? JSON.stringify({ ...policy.goal, adaptive: false }) : null;
        const changed = target(planFor(id)) !== target(edit.policy);
        transaction(() => {
          db.prepare(
            `INSERT INTO routine_policy(routine_id,policy) VALUES(?,?)
            ON CONFLICT(routine_id) DO UPDATE SET policy=excluded.policy`,
          ).run(id, JSON.stringify(edit.policy));
          if (reset) db.prepare('DELETE FROM routine_chat_cursor WHERE routine_id=?').run(id);
          if (changed) {
            db.prepare('UPDATE routine_policy SET review=NULL WHERE routine_id=?').run(id);
            db.prepare('UPDATE routine_review_counts SET met=0,missed=0 WHERE routine_id=?').run(
              id,
            );
            db.prepare(
              'UPDATE routine_evaluations SET value=NULL,met=NULL WHERE run_id IN (SELECT id FROM routine_runs WHERE routine_id=?)',
            ).run(id);
          }
        });
        return true;
      }
      if (edit.kind === 'rate') {
        return (
          db
            .prepare(
              `INSERT INTO routine_evaluations(run_id,rating)
          SELECT id,? FROM routine_runs WHERE id=? AND routine_id=? AND finished_at IS NOT NULL
          ON CONFLICT(run_id) DO UPDATE SET rating=excluded.rating`,
            )
            .run(edit.rating, edit.runId, id).changes === 1
        );
      }
      const last = results(id)[0];
      if (routine['kind'] !== 'cron' || !last?.interrupted || last.id !== edit.runId) return false;
      return slot.run(id, last.id).changes === 1;
    },
    consolidate(now: Date) {
      const day = dayOf(now);
      for (const row of dueReview.all(day)) {
        const bot = String(row['bot_id']);
        transaction(() => {
          for (const item of owners.all(bot)) {
            const id = String(item['id']);
            const first = dayOf(new Date(now.getTime() - 7 * dayMs));
            db.prepare('DELETE FROM routine_review_counts WHERE routine_id=? AND day<?').run(
              id,
              first,
            );
            const counts = summary.get(id, first, day, id, first, day);
            saveReview.run(id, JSON.stringify(planFor(id)), JSON.stringify({ day, ...counts }));
          }
          db.prepare('UPDATE golem_policy SET reviewed=? WHERE bot_id=?').run(day, bot);
        });
      }
    },
    archive(bot: string, id: string, keep: number) {
      if (policyFor(bot).nightlyReview) rollup.run(id, keep);
    },
    queue(id: string, next: string | null, skip: boolean) {
      transaction(() => {
        schedule.run(next, id);
        if (!skip) slot.run(id, null);
      });
    },
    pending: () =>
      pending.all().map((row) => ({
        id: String(row['routine_id']),
        resume: typeof row['resume_from'] === 'string' ? row['resume_from'] : null,
      })),
    consume(id: string) {
      return consume.run(id).changes === 1;
    },
    checkpoint(run: string, label: string) {
      status.run(label.slice(0, 420), run);
    },
    interrupt() {
      db.exec(`INSERT INTO routine_evaluations(run_id,interrupted) SELECT id,1 FROM routine_runs WHERE finished_at IS NULL
        ON CONFLICT(run_id) DO UPDATE SET interrupted=1`);
    },
    evaluate(run: string, value: number, met: boolean) {
      db.prepare(
        `INSERT INTO routine_evaluations(run_id,value,met) SELECT id,?,? FROM routine_runs WHERE id=?
        ON CONFLICT(run_id) DO UPDATE SET value=excluded.value,met=excluded.met`,
      ).run(value, met ? 1 : 0, run);
    },
  };
}
