import type { DatabaseSync, SQLInputValue, SQLOutputValue } from 'node:sqlite';
import {
  usageOutcomes,
  usageTriggers,
  type UsageFilter,
  type UsageGroup,
  type UsageGroupBy,
  type UsageOutcome,
  type UsageRecord,
  type UsageRecordPage,
  type UsageRecordsQuery,
  type UsageSummary,
  type UsageSummaryQuery,
  type UsageTotals,
  type UsageTrigger,
} from '@fauve/shared/usage';

export type UsageStore = {
  recordUsage(record: UsageRecord): void;
  usageRecords(query: UsageRecordsQuery): UsageRecordPage | null;
  usageSummary(query: UsageSummaryQuery): UsageSummary;
  pruneUsageBefore(before: string): number;
};

export function prepareUsageSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS usage_records (
      id TEXT PRIMARY KEY,
      at TEXT NOT NULL,
      provider TEXT NOT NULL,
      model TEXT,
      golem_id TEXT NOT NULL,
      golem_name TEXT,
      session_id TEXT,
      room_id TEXT,
      trigger TEXT NOT NULL,
      card_id TEXT,
      routine_id TEXT,
      task TEXT,
      outcome TEXT NOT NULL,
      input_tokens INTEGER,
      output_tokens INTEGER,
      cache_read_tokens INTEGER,
      cache_write_tokens INTEGER,
      total_tokens INTEGER,
      cost REAL,
      cost_currency TEXT,
      duration_ms INTEGER
    );
    CREATE INDEX IF NOT EXISTS usage_records_at ON usage_records (at, id);
    CREATE INDEX IF NOT EXISTS usage_records_golem_at ON usage_records (golem_id, at);
  `);
}

type Row = Record<string, SQLOutputValue>;

const columns = `id, at, provider, model, golem_id, golem_name, session_id, room_id, trigger,
  card_id, routine_id, task, outcome, input_tokens, output_tokens, cache_read_tokens,
  cache_write_tokens, total_tokens, cost, cost_currency, duration_ms`;

function str(row: Row, key: string): string | null {
  const value = row[key];
  return typeof value === 'string' ? value : null;
}

function num(row: Row, key: string): number | null {
  const value = row[key];
  return typeof value === 'number' ? value : typeof value === 'bigint' ? Number(value) : null;
}

function oneOf<T extends string>(values: readonly T[], value: string | null, fallback: T): T {
  return values.find((entry) => entry === value) ?? fallback;
}

function toRecord(row: Row): UsageRecord {
  return {
    id: str(row, 'id') ?? '',
    at: str(row, 'at') ?? '',
    provider: str(row, 'provider') ?? '',
    model: str(row, 'model'),
    golemId: str(row, 'golem_id') ?? '',
    golemName: str(row, 'golem_name'),
    sessionId: str(row, 'session_id'),
    roomId: str(row, 'room_id'),
    trigger: oneOf<UsageTrigger>(usageTriggers, str(row, 'trigger'), 'owner'),
    cardId: str(row, 'card_id'),
    routineId: str(row, 'routine_id'),
    task: str(row, 'task'),
    outcome: oneOf<UsageOutcome>(usageOutcomes, str(row, 'outcome'), 'completed'),
    inputTokens: num(row, 'input_tokens'),
    outputTokens: num(row, 'output_tokens'),
    cacheReadTokens: num(row, 'cache_read_tokens'),
    cacheWriteTokens: num(row, 'cache_write_tokens'),
    totalTokens: num(row, 'total_tokens'),
    cost: num(row, 'cost'),
    costCurrency: str(row, 'cost_currency'),
    durationMs: num(row, 'duration_ms'),
  };
}

function where(filter: UsageFilter): { sql: string; values: SQLInputValue[] } {
  const parts = ['at >= ?', 'at < ?'];
  const values: SQLInputValue[] = [filter.from, filter.to];
  const add = (column: string, value: string | undefined): void => {
    if (value !== undefined) {
      parts.push(`${column} = ?`);
      values.push(value);
    }
  };
  add('golem_id', filter.golemId);
  add('provider', filter.provider);
  add('session_id', filter.sessionId);
  add('model', filter.model);
  add('trigger', filter.trigger);
  return { sql: parts.join(' AND '), values };
}

function encodeCursor(record: UsageRecord): string {
  return Buffer.from(JSON.stringify([record.at, record.id])).toString('base64url');
}

function decodeCursor(cursor: string): { at: string; id: string } | null {
  try {
    const value: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (
      Array.isArray(value) &&
      value.length === 2 &&
      typeof value[0] === 'string' &&
      typeof value[1] === 'string'
    ) {
      return { at: value[0], id: value[1] };
    }
  } catch {
    // Not a cursor of ours.
  }
  return null;
}

const groupColumns: Record<UsageGroupBy, string> = {
  provider: 'provider',
  golem: 'golem_id',
  session: 'golem_id, session_id',
  model: 'model',
  trigger: 'trigger',
  day: 'substr(at, 1, 10)',
};

const groupKey: Record<UsageGroupBy, string> = {
  provider: 'provider',
  golem: 'golem_id',
  session: 'session_id',
  model: 'model',
  trigger: 'trigger',
  day: 'substr(at, 1, 10)',
};

const totalsSql = `
  COUNT(*) AS turns,
  SUM(CASE WHEN input_tokens IS NULL AND output_tokens IS NULL AND cache_read_tokens IS NULL
    AND cache_write_tokens IS NULL AND total_tokens IS NULL THEN 1 ELSE 0 END) AS unreported,
  SUM(CASE WHEN outcome = 'failed' THEN 1 ELSE 0 END) AS failed,
  SUM(CASE WHEN outcome = 'cancelled' THEN 1 ELSE 0 END) AS cancelled,
  SUM(input_tokens) AS input_tokens,
  SUM(output_tokens) AS output_tokens,
  SUM(cache_read_tokens) AS cache_read_tokens,
  SUM(cache_write_tokens) AS cache_write_tokens,
  SUM(total_tokens) AS total_tokens,
  CASE WHEN COUNT(DISTINCT CASE WHEN cost IS NOT NULL THEN COALESCE(cost_currency, '') END) = 1
    THEN SUM(cost) END AS cost,
  CASE WHEN COUNT(DISTINCT CASE WHEN cost IS NOT NULL THEN COALESCE(cost_currency, '') END) = 1
    THEN MAX(CASE WHEN cost IS NOT NULL THEN cost_currency END) END AS cost_currency,
  COALESCE(SUM(duration_ms), 0) AS duration_ms`;

function toTotals(row: Row | undefined): UsageTotals {
  const at = (key: string): number => (row === undefined ? 0 : (num(row, key) ?? 0));
  const sum = (key: string): number | null => (row === undefined ? null : num(row, key));
  return {
    turns: at('turns'),
    unreported: at('unreported'),
    failed: at('failed'),
    cancelled: at('cancelled'),
    inputTokens: sum('input_tokens'),
    outputTokens: sum('output_tokens'),
    cacheReadTokens: sum('cache_read_tokens'),
    cacheWriteTokens: sum('cache_write_tokens'),
    totalTokens: sum('total_tokens'),
    cost: sum('cost'),
    costCurrency: row === undefined ? null : str(row, 'cost_currency'),
    durationMs: at('duration_ms'),
  };
}

export function createUsageStore(db: DatabaseSync): UsageStore {
  const insert = db.prepare(
    `INSERT OR IGNORE INTO usage_records (${columns})
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const prune = db.prepare('DELETE FROM usage_records WHERE at < ?');
  const statements = new Map<string, ReturnType<DatabaseSync['prepare']>>();
  const prepared = (sql: string) => {
    let statement = statements.get(sql);
    if (statement === undefined) {
      statement = db.prepare(sql);
      statements.set(sql, statement);
    }
    return statement;
  };
  const golemLabel = `COALESCE((SELECT name FROM bots WHERE bots.id = golem_id),
    (SELECT r.golem_name FROM usage_records r WHERE r.golem_id = usage_records.golem_id
      ORDER BY r.at DESC LIMIT 1))`;
  return {
    recordUsage(record) {
      insert.run(
        record.id,
        record.at,
        record.provider,
        record.model,
        record.golemId,
        record.golemName,
        record.sessionId,
        record.roomId,
        record.trigger,
        record.cardId,
        record.routineId,
        record.task,
        record.outcome,
        record.inputTokens,
        record.outputTokens,
        record.cacheReadTokens,
        record.cacheWriteTokens,
        record.totalTokens,
        record.cost,
        record.costCurrency,
        record.durationMs,
      );
    },
    usageRecords(query) {
      const filter = where(query);
      let sql = filter.sql;
      const values = [...filter.values];
      if (query.cursor !== undefined) {
        const after = decodeCursor(query.cursor);
        if (after === null) {
          return null;
        }
        sql += ' AND (at < ? OR (at = ? AND id < ?))';
        values.push(after.at, after.at, after.id);
      }
      const rows = prepared(
        `SELECT ${columns} FROM usage_records WHERE ${sql} ORDER BY at DESC, id DESC LIMIT ?`,
      ).all(...values, query.limit + 1);
      const records = rows.slice(0, query.limit).map(toRecord);
      const last = records.at(-1);
      return {
        records,
        nextCursor: rows.length > query.limit && last !== undefined ? encodeCursor(last) : null,
      };
    },
    usageSummary(query) {
      const filter = where(query);
      const key = groupKey[query.groupBy];
      const label = query.groupBy === 'golem' || query.groupBy === 'session' ? golemLabel : key;
      const order =
        query.groupBy === 'day'
          ? 'group_key ASC'
          : 'COALESCE(SUM(total_tokens), 0) DESC, COUNT(*) DESC, group_key ASC';
      const groups = prepared(
        `SELECT ${key} AS group_key, ${label} AS group_label,
           ${query.groupBy === 'session' ? 'golem_id' : 'NULL'} AS group_golem, ${totalsSql}
         FROM usage_records WHERE ${filter.sql}
         GROUP BY ${groupColumns[query.groupBy]} ORDER BY ${order}`,
      )
        .all(...filter.values)
        .map((row): UsageGroup => ({
          key: str(row, 'group_key'),
          label: str(row, 'group_label'),
          golemId: str(row, 'group_golem'),
          ...toTotals(row),
        }));
      const totals = prepared(`SELECT ${totalsSql} FROM usage_records WHERE ${filter.sql}`).get(
        ...filter.values,
      );
      return {
        from: query.from,
        to: query.to,
        groupBy: query.groupBy,
        groups,
        totals: toTotals(totals),
      };
    },
    pruneUsageBefore(before) {
      return Number(prune.run(before).changes);
    },
  };
}
