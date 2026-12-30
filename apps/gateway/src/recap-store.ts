import type { DatabaseSync } from 'node:sqlite';
import {
  recapItemsMax,
  recapOutcomes,
  withoutInterfaces,
  type Recap,
  type RecapItem,
  type RecapOutcome,
} from '@fauve/shared';
import { isOwnerOnlyApprovalAction } from './approval-lifecycle.js';

export type RecapStore = {
  recap(sinceIso: string, nowIso: string, golemIds: ReadonlySet<string> | null): Recap;
};

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

function brief(value: unknown): string {
  const flat = withoutInterfaces(text(value)).replace(/\s+/g, ' ').trim();
  return flat.length <= 160 ? flat : `${flat.slice(0, 159)}…`;
}

export function createRecapStore(db: DatabaseSync): RecapStore {
  const approvals = db.prepare(
    `SELECT a.id, a.bot_id, b.name, a.action, a.args_summary, a.created_at
       FROM approvals a JOIN bots b ON b.id = a.bot_id
      WHERE a.status = 'pending' AND a.expires_at > ?`,
  );
  const routines = db.prepare(
    `SELECT r.id, r.bot_id, b.name || ' · ' || t.name AS title, r.result, r.output,
            r.finished_at, COUNT(*) AS n, MAX(r.finished_at)
       FROM routine_runs r JOIN routines t ON t.id = r.routine_id JOIN bots b ON b.id = r.bot_id
      WHERE r.finished_at > ? AND r.result IN ('kept', 'failed')
      GROUP BY r.routine_id, r.result`,
  );
  const chats = db.prepare(
    `SELECT m.id, b.id AS bot_id, b.name, m.content, m.created_at, COUNT(*) AS n, MAX(m.seq)
       FROM bots b JOIN messages m ON m.bot_id = b.id
      WHERE m.created_at > ? AND m.role = 'assistant' AND m.origin IS NOT 'routine'
        AND m.origin IS NOT 'voice' AND length(m.content) > 0
      GROUP BY b.id`,
  );
  const cards = db.prepare(
    `SELECT k.id, k.board_id, b.name || ' · ' || k.title AS title, k.column_name, k.run_result,
            k.run_error, k.run_finished_at
       FROM board_cards k JOIN boards b ON b.id = k.board_id
      WHERE k.archived_at IS NULL AND k.run_finished_at > ?
        AND k.column_name IN ('review', 'done', 'failed')`,
  );
  const channels = db.prepare(
    `SELECT m.id, m.channel_id, c.title, m.author_name, m.text, m.status, m.updated_at,
            COUNT(*) AS n, MAX(m.updated_at)
       FROM channel_messages m JOIN channels c ON c.id = m.channel_id
      WHERE m.updated_at > ? AND m.author_kind = 'golem' AND m.role != 'notice'
        AND m.status IN ('done', 'failed')
      GROUP BY m.channel_id, m.status`,
  );

  return {
    recap(sinceIso, nowIso, golemIds) {
      const sees = (botId: unknown): boolean => golemIds === null || golemIds.has(text(botId));
      const items: RecapItem[] = [];
      for (const row of approvals.all(nowIso)) {
        if (
          sees(row['bot_id']) &&
          (golemIds === null || !isOwnerOnlyApprovalAction(text(row['action'])))
        ) {
          items.push({
            outcome: 'waiting',
            source: 'approval',
            id: text(row['id']),
            placeId: text(row['bot_id']),
            title: text(row['name']),
            detail: brief(row['args_summary']) || text(row['action']),
            count: 1,
            at: text(row['created_at']),
          });
        }
      }
      for (const row of routines.all(sinceIso)) {
        if (sees(row['bot_id'])) {
          items.push({
            outcome: row['result'] === 'failed' ? 'failed' : 'finished',
            source: 'routine',
            id: text(row['id']),
            placeId: text(row['bot_id']),
            title: text(row['title']),
            detail: brief(row['output']),
            count: Number(row['n']),
            at: text(row['finished_at']),
          });
        }
      }
      for (const row of chats.all(sinceIso)) {
        if (sees(row['bot_id'])) {
          items.push({
            outcome: 'finished',
            source: 'chat',
            id: text(row['id']),
            placeId: text(row['bot_id']),
            title: text(row['name']),
            detail: brief(row['content']),
            count: Number(row['n']),
            at: text(row['created_at']),
          });
        }
      }
      if (golemIds === null) {
        const outcomes: Record<string, RecapOutcome> = { review: 'waiting', failed: 'failed' };
        for (const row of cards.all(sinceIso)) {
          items.push({
            outcome: outcomes[text(row['column_name'])] ?? 'finished',
            source: 'card',
            id: text(row['id']),
            placeId: text(row['board_id']),
            title: text(row['title']),
            detail: brief(row['run_error'] ?? row['run_result']),
            count: 1,
            at: text(row['run_finished_at']),
          });
        }
        for (const row of channels.all(sinceIso)) {
          items.push({
            outcome: row['status'] === 'failed' ? 'failed' : 'finished',
            source: 'channel',
            id: text(row['id']),
            placeId: text(row['channel_id']),
            title: text(row['title']),
            detail: brief(`${text(row['author_name'])}: ${text(row['text'])}`),
            count: Number(row['n']),
            at: text(row['updated_at']),
          });
        }
      }
      const total = (outcome: RecapOutcome): number =>
        items.reduce((sum, item) => sum + (item.outcome === outcome ? item.count : 0), 0);
      const counts = {
        waiting: total('waiting'),
        failed: total('failed'),
        finished: total('finished'),
      };
      items.sort(
        (a, b) =>
          recapOutcomes.indexOf(a.outcome) - recapOutcomes.indexOf(b.outcome) ||
          b.at.localeCompare(a.at),
      );
      return { since: sinceIso, items: items.slice(0, recapItemsMax), counts };
    },
  };
}
