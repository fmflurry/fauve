import type { DatabaseSync, SQLOutputValue } from 'node:sqlite';

export type GolemContextState = {
  readonly summary: string | null;
  readonly summarySeq: number | null;
  readonly windowTokens: number | null;
  readonly compactedAt: string | null;
  readonly awaitingAfter: boolean;
  readonly baseTokens: number | null;
  readonly beforeTokens: number | null;
  readonly failures: number;
  readonly ineffective: number;
  readonly lastError: string | null;
};

export const emptyGolemContext: GolemContextState = {
  summary: null,
  summarySeq: null,
  windowTokens: null,
  compactedAt: null,
  awaitingAfter: false,
  baseTokens: null,
  beforeTokens: null,
  failures: 0,
  ineffective: 0,
  lastError: null,
};

export type ContextStore = {
  readContext(botId: string): GolemContextState;
  writeContext(botId: string, state: GolemContextState): void;
};

export function prepareContextSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS golem_context (
      bot_id TEXT PRIMARY KEY REFERENCES bots(id) ON DELETE CASCADE,
      summary TEXT,
      summary_seq INTEGER,
      window_tokens INTEGER,
      compacted_at TEXT,
      awaiting_after INTEGER NOT NULL DEFAULT 0,
      after_tokens INTEGER,
      failures INTEGER NOT NULL DEFAULT 0,
      ineffective INTEGER NOT NULL DEFAULT 0,
      last_error TEXT
    );
  `);
  const columns = db.prepare('PRAGMA table_info(golem_context)').all();
  if (!columns.some((row) => row['name'] === 'base_tokens')) {
    db.exec(`
      ALTER TABLE golem_context ADD COLUMN base_tokens INTEGER;
      ALTER TABLE golem_context ADD COLUMN before_tokens INTEGER;
      UPDATE golem_context SET base_tokens = after_tokens, ineffective = 0;
    `);
  }
}

type Row = Record<string, SQLOutputValue>;

function count(row: Row, key: string): number | null {
  const value = row[key];
  if (typeof value === 'number') {
    return value;
  }
  return typeof value === 'bigint' ? Number(value) : null;
}

function words(row: Row, key: string): string | null {
  const value = row[key];
  return typeof value === 'string' ? value : null;
}

export function createContextStore(db: DatabaseSync): ContextStore {
  const select = db.prepare(
    `SELECT summary, summary_seq, window_tokens, compacted_at, awaiting_after, base_tokens,
       before_tokens, failures, ineffective, last_error
     FROM golem_context WHERE bot_id = ?`,
  );
  const upsert = db.prepare(
    `INSERT INTO golem_context
       (bot_id, summary, summary_seq, window_tokens, compacted_at, awaiting_after, base_tokens,
        before_tokens, failures, ineffective, last_error)
     SELECT id, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? FROM bots WHERE id = ?
     ON CONFLICT(bot_id) DO UPDATE SET summary = excluded.summary,
       summary_seq = excluded.summary_seq, window_tokens = excluded.window_tokens,
       compacted_at = excluded.compacted_at, awaiting_after = excluded.awaiting_after,
       base_tokens = excluded.base_tokens, before_tokens = excluded.before_tokens,
       failures = excluded.failures,
       ineffective = excluded.ineffective, last_error = excluded.last_error`,
  );
  return {
    readContext(botId) {
      const row = select.get(botId);
      if (row === undefined) {
        return emptyGolemContext;
      }
      return {
        summary: words(row, 'summary'),
        summarySeq: count(row, 'summary_seq'),
        windowTokens: count(row, 'window_tokens'),
        compactedAt: words(row, 'compacted_at'),
        awaitingAfter: count(row, 'awaiting_after') === 1,
        baseTokens: count(row, 'base_tokens'),
        beforeTokens: count(row, 'before_tokens'),
        failures: count(row, 'failures') ?? 0,
        ineffective: count(row, 'ineffective') ?? 0,
        lastError: words(row, 'last_error'),
      };
    },
    writeContext(botId, state) {
      upsert.run(
        state.summary,
        state.summarySeq,
        state.windowTokens,
        state.compactedAt,
        state.awaitingAfter ? 1 : 0,
        state.baseTokens,
        state.beforeTokens,
        state.failures,
        state.ineffective,
        state.lastError,
        botId,
      );
    },
  };
}
