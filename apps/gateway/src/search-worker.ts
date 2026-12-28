import { DatabaseSync } from 'node:sqlite';
import { parentPort, workerData } from 'node:worker_threads';
import {
  foldText,
  searchExcerpt,
  searchHitsPerKind,
  searchTerms,
  withoutInterfaces,
  type SearchHit,
  type SearchKind,
} from '@fauve/shared';
import { chatCandidates } from './chat-index.ts';
import type { Found, FoundRow, LookBackQuery, LookBackScope } from './look-back.js';

type Request = {
  readonly id: number;
  readonly query: string;
  readonly golemIds: readonly string[] | null;
};
type LookRequest =
  | { readonly id: number; readonly look: LookBackQuery }
  | {
      readonly id: number;
      readonly read: string;
      readonly botId: string;
      readonly scope: LookBackScope;
    };
type Source = {
  readonly kind: SearchKind;
  readonly sql: string;
  readonly values: readonly string[];
};

const budgetMs = 3_000;
const db = new DatabaseSync((workerData as { readonly dbPath: string }).dbPath, {
  readOnly: true,
});
const text = (value: unknown): string => (typeof value === 'string' ? value : '');

// Drive the join from the short list. Otherwise SQLite can walk a whole chat in date order.
const chatFrom = (ids: string | null) =>
  ids === null ? 'messages m' : 'json_each(?) ids CROSS JOIN messages m ON m.seq = ids.value';

function sources(golemIds: readonly string[] | null, terms: readonly string[]): Source[] {
  if (golemIds?.length === 0) return [];
  const ids = chatCandidates(db, terms, 'all');
  const shared = golemIds === null ? '' : `AND m.bot_id IN (${golemIds.map(() => '?').join(',')})`;
  const chat: Source = {
    kind: 'chat',
    sql: `SELECT m.id, m.bot_id AS place, b.name AS place_name, m.content AS body, m.created_at,
             CASE m.role WHEN 'assistant' THEN b.name END AS author
           FROM ${chatFrom(ids)} JOIN bots b ON b.id = m.bot_id
          WHERE m.origin IS NOT 'voice' AND NOT (m.role = 'user' AND m.origin IS 'routine') ${shared}
          ORDER BY m.seq DESC`,
    values: [...(ids === null ? [] : [ids]), ...(golemIds ?? [])],
  };
  if (golemIds !== null) {
    return [chat];
  }
  return [
    chat,
    {
      kind: 'channel',
      sql: `SELECT m.id, m.channel_id AS place, c.title AS place_name, m.text AS body, m.created_at,
               CASE m.author_kind WHEN 'golem' THEN m.author_name END AS author
             FROM channel_messages m JOIN channels c ON c.id = m.channel_id
            WHERE m.role != 'notice' ORDER BY m.created_at DESC, m.seq DESC`,
      values: [],
    },
    {
      kind: 'card',
      sql: `SELECT k.id, k.board_id AS place, b.name AS place_name, NULL AS author,
               k.title || char(10) || k.description || char(10) || COALESCE(k.run_result, '') AS body,
               k.updated_at AS created_at
             FROM board_cards k JOIN boards b ON b.id = k.board_id
            WHERE k.archived_at IS NULL ORDER BY k.updated_at DESC`,
      values: [],
    },
  ];
}

function search(request: Request): { hits: SearchHit[]; partial: boolean } {
  const terms = searchTerms(request.query);
  const deadline = Date.now() + budgetMs;
  const hits: SearchHit[] = [];
  let partial = false;
  const groups = sources(request.golemIds, terms);
  for (const [index, source] of groups.entries()) {
    // Reserve a share for every remaining source and pass unused time forward.
    const start = Date.now();
    const until = start + (deadline - start) / (groups.length - index);
    let found = 0;
    for (const row of db.prepare(source.sql).iterate(...source.values)) {
      if (Date.now() > until) {
        partial = true;
        break;
      }
      const folded = foldText(text(row['body']));
      if (!terms.every((term) => folded.includes(term))) {
        continue;
      }
      const excerpt = searchExcerpt(withoutInterfaces(text(row['body'])), terms);
      if (excerpt === null) {
        continue;
      }
      if (found === searchHitsPerKind) {
        partial = true;
        break;
      }
      found += 1;
      hits.push({
        kind: source.kind,
        id: text(row['id']),
        placeId: text(row['place']),
        placeName: text(row['place_name']),
        author: row['author'] === null ? null : text(row['author']),
        excerpt,
        createdAt: text(row['created_at']),
      });
    }
  }
  return { hits, partial };
}

// CROSS JOIN keeps SQLite on the order of the messages, so the time budget can stop it anywhere.
const lookSql = {
  chat: (
    ids: string | null,
  ) => `SELECT 'chat' AS kind, m.id, m.bot_id AS place, b.name AS place_name, m.content AS body,
      m.created_at, s.title AS session, m.source_device_id AS device,
      CASE WHEN m.role = 'assistant' THEN b.name WHEN m.origin IS 'routine' THEN 'routine'
        END AS author
    FROM ${chatFrom(ids)} CROSS JOIN bots b ON b.id = m.bot_id
      LEFT JOIN golem_sessions s ON s.id = m.session_id`,
  channel: () => `SELECT 'channel' AS kind, m.id, m.channel_id AS place, c.title AS place_name,
      m.text AS body, m.created_at, NULL AS session, NULL AS device,
      CASE m.author_kind WHEN 'golem' THEN m.author_name ELSE 'owner' END AS author
    FROM channel_messages m JOIN channels c ON c.id = m.channel_id`,
  card: () => `SELECT 'card' AS kind, m.id, m.board_id AS place, b.name AS place_name,
      m.title || char(10) || m.description || char(10) || COALESCE(m.run_result, '') AS body,
      m.updated_at AS created_at, NULL AS session, NULL AS device, '' AS author
    FROM board_cards m JOIN boards b ON b.id = m.board_id`,
} as const;

/** What the owner's own search leaves out, and the chats that members write in. */
const lookLimits = {
  chat: 'NOT EXISTS (SELECT 1 FROM member_golems g WHERE g.bot_id = m.bot_id)',
  channel: "m.role != 'notice'",
  card: 'm.archived_at IS NULL',
} as const;
const kindsOf = (scope: LookBackScope) =>
  scope === 'own' ? (['chat'] as const) : (['card', 'channel', 'chat'] as const);

function toRow(row: Record<string, unknown>): FoundRow {
  return {
    kind: text(row['kind']) as SearchKind,
    id: text(row['id']),
    placeId: text(row['place']),
    placeName: text(row['place_name']),
    author: row['author'] === null ? null : text(row['author']),
    deviceId: row['device'] === null ? null : text(row['device']),
    session: row['session'] === null ? null : text(row['session']),
    text: text(row['body']),
    createdAt: text(row['created_at']),
  };
}

function read(id: string, botId: string, scope: LookBackScope): FoundRow | null {
  if (scope === 'own') {
    const row = db.prepare(`${lookSql.chat(null)} WHERE m.id = ? AND m.bot_id = ?`).get(id, botId);
    return row === undefined ? null : toRow(row);
  }
  for (const kind of kindsOf(scope)) {
    const row = db.prepare(`${lookSql[kind](null)} WHERE m.id = ? AND ${lookLimits[kind]}`).get(id);
    if (row !== undefined) return toRow(row);
  }
  return null;
}

/**
 * For a golem, which guesses its words: one of them is enough, and the message with the most comes
 * first. At equal words, what a golem showed comes before what was said about it.
 */
function lookBack({ botId, scope, words, from, to, limit }: LookBackQuery): Found {
  const deadline = Date.now() + budgetMs;
  const found: { readonly row: FoundRow; readonly score: number }[] = [];
  let more = false;
  const best = (): void => {
    found.sort((a, b) => b.score - a.score || b.row.createdAt.localeCompare(a.row.createdAt));
    if (found.length > limit) {
      more = true;
      found.length = limit;
    }
  };
  // The chats hold the most and come last: they get the time that the others leave.
  const kinds = kindsOf(scope);
  for (const [index, kind] of kinds.entries()) {
    const until = Date.now() + (deadline - Date.now()) / (kinds.length - index);
    const date = kind === 'card' ? 'm.updated_at' : 'm.created_at';
    // Every chat at once has an index on the order of arrival only.
    const ids = kind === 'chat' ? chatCandidates(db, words, 'any') : null;
    const order = scope === 'own' ? 'm.created_at DESC, m.seq' : kind === 'chat' ? 'm.seq' : date;
    const period = [
      ...(from === null ? [] : [[`${date} >= ?`, from] as const]),
      ...(to === null ? [] : [[`${date} <= ?`, to] as const]),
    ];
    const where = [
      scope === 'own' ? 'm.bot_id = ?' : lookLimits[kind],
      ...period.map(([sql]) => sql),
    ].join(' AND ');
    const rows = db
      .prepare(`${lookSql[kind](ids)} WHERE ${where} ORDER BY ${order} DESC`)
      .iterate(
        ...(ids === null ? [] : [ids]),
        ...(scope === 'own' ? [botId] : []),
        ...period.map(([, value]) => value),
      );
    for (const row of rows) {
      if (Date.now() > until) {
        more = true;
        break;
      }
      const body = text(row['body']);
      const folded = foldText(body);
      const held = words.filter((word) => folded.includes(word));
      if (body.trim() === '' || (words.length > 0 && held.length === 0)) continue;
      const shown = row['author'] !== null && body.includes('```fauve-ui');
      found.push({
        row: toRow(row),
        score: words.length === 0 ? 0 : held.length * 2 + (shown ? 1 : 0),
      });
      if (found.length > limit * 20) best();
    }
  }
  best();
  const rows = found.map((entry) => entry.row);
  return {
    // A period reads as it went.
    rows: words.length === 0 ? rows.reverse() : rows,
    more,
  };
}

parentPort?.on('message', (request: Request | LookRequest) => {
  try {
    // See the index, any unindexed writes and the original rows at one point in time.
    db.exec('BEGIN');
    parentPort?.postMessage({
      id: request.id,
      result:
        'look' in request
          ? lookBack(request.look)
          : 'read' in request
            ? { row: read(request.read, request.botId, request.scope) }
            : search(request),
    });
  } catch (error) {
    parentPort?.postMessage({ id: request.id, error: (error as Error).message });
  } finally {
    if (db.isTransaction) db.exec('ROLLBACK');
  }
});
