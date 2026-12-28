import type { DatabaseSync, SQLOutputValue } from 'node:sqlite';
import type {
  TokenUsageDay,
  TokenUsageGolem,
  TokenUsageHour,
  TokenUsageKind,
  TokenUsageKindTotals,
  TokenUsageProvider,
  TokenUsageSession,
  TokenUsageSessionSort,
  TokenUsageTotals,
} from '@fauve/shared/token-usage';

export type TokenUsageRecord = {
  readonly at: string;
  readonly botId: string;
  readonly golemName: string;
  readonly provider: string;
  readonly model: string | null;
  readonly kind: TokenUsageKind;
  readonly sessionKey: string;
  readonly title: string;
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
  readonly cacheReadTokens: number | null;
  readonly cacheWriteTokens: number | null;
};

export type TokenUsageAggregates = {
  readonly totals: TokenUsageTotals;
  readonly byProvider: readonly TokenUsageProvider[];
  readonly byGolem: readonly TokenUsageGolem[];
  readonly sessions: readonly TokenUsageSession[];
  readonly daily: readonly TokenUsageDay[];
  readonly hourly: readonly TokenUsageHour[];
  readonly byKind: readonly TokenUsageKindTotals[];
  readonly sessionCount: number;
};

export type TokenUsageSessionFilter = {
  readonly from: string | null;
  readonly to: string;
  readonly sort: TokenUsageSessionSort;
  readonly descending: boolean;
  readonly offset: number;
  readonly limit: number;
  readonly search?: string;
  readonly botId?: string | null;
  readonly provider?: string | null;
  readonly kinds?: readonly TokenUsageKind[] | null;
  readonly botIds?: readonly string[];
  readonly upTo?: number | null;
  readonly scope?: string;
};

export type TokenUsageSessionRows = {
  readonly total: number;
  readonly sessions: readonly TokenUsageSession[];
  readonly snapshot: number;
};

const orderLifetimeMs = 60_000;
const ordersKept = 6;

export type TokenUsageScope = {
  readonly kinds?: readonly TokenUsageKind[] | null;
  readonly botIds?: readonly string[];
};

export type TokenUsageStore = {
  recordTokenUsage(record: TokenUsageRecord): void;
  tokenUsage(from: string | null, to: string, scope?: TokenUsageScope): TokenUsageAggregates;
  tokenUsageSessions(filter: TokenUsageSessionFilter): TokenUsageSessionRows;
};

export const tokenUsageSessionLimit = 200;

export function prepareTokenUsageSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS token_usage (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      at TEXT NOT NULL,
      bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
      golem_name TEXT NOT NULL,
      provider TEXT NOT NULL,
      model TEXT,
      kind TEXT NOT NULL,
      session_key TEXT NOT NULL,
      title TEXT NOT NULL,
      input_tokens INTEGER,
      output_tokens INTEGER,
      cache_read_tokens INTEGER,
      cache_write_tokens INTEGER
    );
    CREATE INDEX IF NOT EXISTS token_usage_at ON token_usage (at);
    CREATE INDEX IF NOT EXISTS token_usage_bot ON token_usage (bot_id);
    CREATE INDEX IF NOT EXISTS token_usage_session ON token_usage (bot_id, session_key, id);
  `);
}

type Row = Record<string, SQLOutputValue>;

function nullableCount(row: Row, key: string): number | null {
  const value = row[key];
  if (typeof value === 'number') {
    return value;
  }
  return typeof value === 'bigint' ? Number(value) : null;
}

function words(row: Row, key: string): string {
  const value = row[key];
  return typeof value === 'string' ? value : '';
}

const sums = `
  COUNT(*) AS turns,
  SUM(CASE WHEN input_tokens IS NULL AND output_tokens IS NULL AND cache_read_tokens IS NULL
    AND cache_write_tokens IS NULL THEN 1 ELSE 0 END) AS unknown_turns,
  SUM(input_tokens) AS input_tokens,
  SUM(output_tokens) AS output_tokens,
  SUM(cache_read_tokens) AS cache_read_tokens,
  SUM(cache_write_tokens) AS cache_write_tokens`;

function totals(row: Row): TokenUsageTotals {
  const inputTokens = nullableCount(row, 'input_tokens');
  const outputTokens = nullableCount(row, 'output_tokens');
  const cacheReadTokens = nullableCount(row, 'cache_read_tokens');
  const cacheWriteTokens = nullableCount(row, 'cache_write_tokens');
  const known = [inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens].filter(
    (part) => part !== null,
  );
  return {
    turns: nullableCount(row, 'turns') ?? 0,
    unknownTurns: nullableCount(row, 'unknown_turns') ?? 0,
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    totalTokens: known.length === 0 ? null : known.reduce((sum, part) => sum + part, 0),
  };
}

const range = 'at >= ? AND at < ?';
const kinds: readonly TokenUsageKind[] = [
  'chat',
  'session',
  'routine',
  'asked',
  'channel',
  'other',
];

function kindOf(value: string): TokenUsageKind {
  return kinds.find((kind) => kind === value) ?? 'other';
}

function scopeWhere(
  scope: TokenUsageScope,
  golems: boolean,
): { readonly parts: string[]; readonly params: string[]; readonly key: string[] } {
  const parts: string[] = [];
  const params: string[] = [];
  const key: string[] = [];
  const kindList = scope.kinds ?? null;
  if (kindList !== null) {
    parts.push(kindList.length === 0 ? '0' : `kind IN (${kindList.map(() => '?').join(', ')})`);
    params.push(...kindList);
    key.push(`kind${kindList.length}`);
  }
  const botIds = scope.botIds ?? [];
  if (golems && botIds.length > 0) {
    parts.push(`bot_id IN (${botIds.map(() => '?').join(', ')})`);
    params.push(...botIds);
    key.push(`golem${botIds.length}`);
  }
  return { parts, params, key };
}

function sessionWhere(
  filter: TokenUsageSessionFilter,
  upTo: number,
): {
  readonly sql: string;
  readonly params: (string | number)[];
  readonly key: string;
} {
  const parts = [range];
  const params: (string | number)[] = [filter.from ?? '', filter.to];
  const key: string[] = [];
  const search = filter.search?.trim() ?? '';
  if (search.length > 0) {
    const like = `%${search.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
    parts.push(
      `(title LIKE ? ESCAPE '\\' OR golem_name LIKE ? ESCAPE '\\' OR provider LIKE ? ESCAPE '\\'
        OR model LIKE ? ESCAPE '\\')`,
    );
    params.push(like, like, like, like);
    key.push('q');
  }
  const scoped = scopeWhere(
    {
      kinds: filter.kinds,
      botIds: filter.botId != null ? [filter.botId] : filter.botIds,
    },
    true,
  );
  parts.push(...scoped.parts);
  params.push(...scoped.params);
  key.push(...scoped.key);
  if (filter.provider != null) {
    parts.push('provider = ?');
    params.push(filter.provider);
    key.push('provider');
  }
  parts.push('id <= ?');
  params.push(upTo);
  return { sql: parts.join(' AND '), params, key: key.join(',') };
}

function sessionOrder(sort: TokenUsageSessionSort, descending: boolean): string {
  const direction = descending ? 'DESC' : 'ASC';
  const tie = 'g.last_at DESC, g.bot_id, g.session_key';
  switch (sort) {
    case 'tokens':
      return `g.total IS NULL, g.total ${direction}, ${tie}`;
    case 'date':
      return `g.last_at ${direction}, g.bot_id, g.session_key`;
    case 'golem':
      return `l.golem_name COLLATE NOCASE ${direction}, ${tie}`;
    case 'title':
      return `f.title COLLATE NOCASE ${direction}, ${tie}`;
    case 'provider':
      return `l.provider || ' ' || COALESCE(l.model, '') COLLATE NOCASE ${direction}, ${tie}`;
  }
}

const sessionTotal = `CASE WHEN COUNT(input_tokens) + COUNT(output_tokens) + COUNT(cache_read_tokens)
    + COUNT(cache_write_tokens) = 0 THEN NULL
    ELSE COALESCE(SUM(input_tokens), 0) + COALESCE(SUM(output_tokens), 0)
      + COALESCE(SUM(cache_read_tokens), 0) + COALESCE(SUM(cache_write_tokens), 0) END`;

function sessionOrderSql(where: string, order: string): string {
  return `WITH g AS (
      SELECT bot_id, session_key, MAX(at) AS last_at, MIN(id) AS first_id, MAX(id) AS last_id,
        ${sessionTotal} AS total
      FROM token_usage WHERE ${where} GROUP BY bot_id, session_key
    )
    SELECT g.first_id AS first_id
    FROM g JOIN token_usage AS f ON f.id = g.first_id JOIN token_usage AS l ON l.id = g.last_id
    ORDER BY ${order}`;
}

function sessionPageSql(where: string): string {
  return `WITH k AS (
      SELECT CAST(value AS INTEGER) AS first_id, CAST(key AS INTEGER) AS ord FROM json_each(?)
    ),
    s AS (
      SELECT k.ord AS ord, f.bot_id AS sb, f.session_key AS sk
      FROM k JOIN token_usage AS f ON f.id = k.first_id
    ),
    g AS (
      SELECT s.ord AS ord, bot_id, session_key, MIN(at) AS first_at, MAX(at) AS last_at,
        MIN(id) AS first_id, MAX(id) AS last_id, ${sums}
      FROM s JOIN token_usage ON bot_id = s.sb AND session_key = s.sk
      WHERE ${where} GROUP BY s.ord
    )
    SELECT g.*, f.title AS title, l.golem_name AS golem_name, l.provider AS provider,
      l.model AS model, l.kind AS kind
    FROM g JOIN token_usage AS f ON f.id = g.first_id JOIN token_usage AS l ON l.id = g.last_id
    ORDER BY g.ord`;
}

function sessionOf(row: Row): TokenUsageSession {
  const model = words(row, 'model');
  return {
    key: words(row, 'session_key'),
    botId: words(row, 'bot_id'),
    golemName: words(row, 'golem_name'),
    kind: kindOf(words(row, 'kind')),
    title: words(row, 'title'),
    provider: words(row, 'provider'),
    model: model.length === 0 ? null : model,
    firstAt: words(row, 'first_at'),
    lastAt: words(row, 'last_at'),
    ...totals(row),
  };
}

export function createTokenUsageStore(db: DatabaseSync): TokenUsageStore {
  const insert = db.prepare(
    `INSERT INTO token_usage (at, bot_id, golem_name, provider, model, kind, session_key, title,
       input_tokens, output_tokens, cache_read_tokens, cache_write_tokens)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const total = `COALESCE(SUM(input_tokens), 0) + COALESCE(SUM(output_tokens), 0)
       + COALESCE(SUM(cache_read_tokens), 0) + COALESCE(SUM(cache_write_tokens), 0)`;
  const aggregateSql = {
    totals: (where) => `SELECT ${sums} FROM token_usage WHERE ${where}`,
    providers: (where) =>
      `SELECT provider, ${sums} FROM token_usage WHERE ${where} GROUP BY provider
       ORDER BY ${total} DESC, provider`,
    golems: (where) =>
      `SELECT bot_id,
         (SELECT golem_name FROM token_usage AS latest WHERE latest.bot_id = token_usage.bot_id
           ORDER BY latest.id DESC LIMIT 1) AS name,
         ${sums}
       FROM token_usage WHERE ${where} GROUP BY bot_id
       ORDER BY ${total} DESC, name`,
    daily: (where) =>
      `SELECT substr(at, 1, 10) AS day, ${sums} FROM token_usage WHERE ${where}
       GROUP BY day ORDER BY day`,
    hourly: (where) =>
      `SELECT substr(at, 1, 13) AS hour, ${sums} FROM token_usage WHERE ${where}
       GROUP BY hour ORDER BY hour`,
    kinds: (where) =>
      `SELECT kind, COUNT(DISTINCT bot_id || char(31) || session_key) AS sessions, ${sums}
       FROM token_usage WHERE ${where} GROUP BY kind
       ORDER BY ${total} DESC, kind`,
  } satisfies Record<string, (where: string) => string>;
  const selectLastId = db.prepare('SELECT COALESCE(MAX(id), 0) AS id FROM token_usage');
  const statements = new Map<string, ReturnType<DatabaseSync['prepare']>>();
  function prepared(key: string, sql: () => string): ReturnType<DatabaseSync['prepare']> {
    let statement = statements.get(key);
    if (statement === undefined) {
      statement = db.prepare(sql());
      statements.set(key, statement);
    }
    return statement;
  }
  type Order = {
    readonly ids: Float64Array;
    readonly where: ReturnType<typeof sessionWhere>;
    readonly at: number;
  };
  const orders = new Map<string, Order>();
  function orderOf(filter: TokenUsageSessionFilter, upTo: number): Order {
    const where = sessionWhere(filter, upTo);
    const key = JSON.stringify([
      filter.scope ?? filter.from,
      where.params.slice(2),
      filter.sort,
      filter.descending,
    ]);
    const now = Date.now();
    const kept = orders.get(key);
    if (kept !== undefined && now - kept.at < orderLifetimeMs) {
      return kept;
    }
    const statement = prepared(`order|${where.key}|${filter.sort}|${filter.descending}`, () =>
      sessionOrderSql(where.sql, sessionOrder(filter.sort, filter.descending)),
    );
    let ids = new Float64Array(1024);
    let length = 0;
    for (const row of statement.iterate(...where.params)) {
      if (length === ids.length) {
        const grown = new Float64Array(ids.length * 2);
        grown.set(ids);
        ids = grown;
      }
      ids[length] = nullableCount(row, 'first_id') ?? 0;
      length += 1;
    }
    const order = { ids: ids.slice(0, length), where, at: now };
    orders.delete(key);
    orders.set(key, order);
    for (const [old, entry] of orders) {
      if (orders.size <= ordersKept && now - entry.at < orderLifetimeMs) {
        break;
      }
      orders.delete(old);
    }
    return order;
  }
  function sessionRows(filter: TokenUsageSessionFilter): TokenUsageSessionRows {
    const latest = nullableCount(selectLastId.get() ?? {}, 'id') ?? 0;
    const upTo = Math.min(filter.upTo ?? latest, latest);
    const order = orderOf(filter, upTo);
    const total = order.ids.length;
    if (filter.offset >= total) {
      return { total, sessions: [], snapshot: upTo };
    }
    const slice = Array.from(order.ids.subarray(filter.offset, filter.offset + filter.limit));
    const page = prepared(`page|${order.where.key}`, () => sessionPageSql(order.where.sql)).all(
      JSON.stringify(slice),
      ...order.where.params,
    );
    return { total, sessions: page.map(sessionOf), snapshot: upTo };
  }
  return {
    recordTokenUsage(record) {
      insert.run(
        record.at,
        record.botId,
        record.golemName,
        record.provider,
        record.model,
        record.kind,
        record.sessionKey,
        record.title,
        record.inputTokens,
        record.outputTokens,
        record.cacheReadTokens,
        record.cacheWriteTokens,
      );
    },
    tokenUsage(from, to, scope: TokenUsageScope = {}) {
      const start = from ?? '';
      function rows(name: keyof typeof aggregateSql, golems = true): Row[] {
        const scoped = scopeWhere(scope, golems);
        const where = [range, ...scoped.parts].join(' AND ');
        return prepared(`${name}|${scoped.key.join(',')}`, () => aggregateSql[name](where)).all(
          start,
          to,
          ...scoped.params,
        );
      }
      const overall = rows('totals')[0];
      const costliest = sessionRows({
        from,
        to,
        sort: 'tokens',
        descending: true,
        offset: 0,
        limit: tokenUsageSessionLimit,
        kinds: scope.kinds,
        botIds: scope.botIds,
      });
      return {
        totals: totals(overall ?? {}),
        byProvider: rows('providers').map((row) => ({
          provider: words(row, 'provider'),
          ...totals(row),
        })),
        byGolem: rows('golems', false).map((row) => ({
          botId: words(row, 'bot_id'),
          name: words(row, 'name'),
          ...totals(row),
        })),
        sessions: costliest.sessions,
        sessionCount: costliest.total,
        daily: rows('daily').map((row) => ({
          day: words(row, 'day'),
          ...totals(row),
        })),
        hourly: rows('hourly').map((row) => ({
          hour: words(row, 'hour'),
          ...totals(row),
        })),
        byKind: rows('kinds').map((row) => ({
          kind: kindOf(words(row, 'kind')),
          sessions: nullableCount(row, 'sessions') ?? 0,
          ...totals(row),
        })),
      };
    },
    tokenUsageSessions: sessionRows,
  };
}
