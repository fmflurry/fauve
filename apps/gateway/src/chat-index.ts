import type { DatabaseSync } from 'node:sqlite';
import { foldText } from '@fauve/shared';

const batchSize = 64;
const batchMs = 4;
const maxCandidates = 512;
const cursor = "(SELECT value FROM counters WHERE name = 'chat_index_seq')";

function transaction<T>(db: DatabaseSync, run: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = run();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}

/** Install only the schema. The first batch starts at the beginning of the transcript. */
export function prepareChatIndex(db: DatabaseSync): void {
  transaction(db, () => {
    const tables = db
      .prepare("SELECT name FROM sqlite_schema WHERE name IN ('chat_fts', 'chat_index_dirty')")
      .all();
    if (tables.length !== 2 || db.prepare(`SELECT ${cursor} AS seq`).get()?.['seq'] === null) {
      db.exec(`
        DROP TABLE IF EXISTS chat_fts;
        CREATE VIRTUAL TABLE chat_fts USING fts5(
          body, tokenize='trigram case_sensitive 1', detail=none, content='', contentless_delete=1
        );
        CREATE TABLE IF NOT EXISTS chat_index_dirty (seq INTEGER PRIMARY KEY);
        DELETE FROM chat_index_dirty;
        INSERT OR REPLACE INTO counters(name, value) VALUES ('chat_index_seq', 0);
      `);
    }

    // New messages are already queued by messages_seq. Only changes behind the cursor need a marker.
    db.exec(`
      CREATE TRIGGER IF NOT EXISTS chat_index_insert AFTER INSERT ON messages
      WHEN new.seq <= ${cursor} BEGIN
        INSERT OR IGNORE INTO chat_index_dirty VALUES (new.seq);
      END;
      CREATE TRIGGER IF NOT EXISTS chat_index_update AFTER UPDATE OF content, seq ON messages BEGIN
        INSERT OR IGNORE INTO chat_index_dirty SELECT old.seq WHERE old.seq <= ${cursor};
        INSERT OR IGNORE INTO chat_index_dirty SELECT new.seq WHERE new.seq <= ${cursor};
      END;
      CREATE TRIGGER IF NOT EXISTS chat_index_delete AFTER DELETE ON messages
      WHEN old.seq <= ${cursor} BEGIN
        INSERT OR IGNORE INTO chat_index_dirty VALUES (old.seq);
      END;
    `);
  });
}

/** Only the indexing worker writes the FTS table. A crash rolls the cursor back with the batch. */
export function createChatIndexer(db: DatabaseSync): () => boolean {
  const dirty = db.prepare(`
    SELECT d.seq, m.content FROM chat_index_dirty d LEFT JOIN messages m ON m.seq = d.seq
    ORDER BY d.seq LIMIT ?`);
  const tail = db.prepare(`
    SELECT seq, content FROM messages WHERE seq > ${cursor} ORDER BY seq LIMIT ?`);
  const remove = db.prepare('DELETE FROM chat_fts WHERE rowid = ?');
  const insert = db.prepare('INSERT INTO chat_fts(rowid, body) VALUES (?, ?)');
  const clean = db.prepare('DELETE FROM chat_index_dirty WHERE seq = ?');
  const advance = db.prepare("UPDATE counters SET value = ? WHERE name = 'chat_index_seq'");

  return () =>
    transaction(db, () => {
      const until = performance.now() + batchMs;
      const edits = dirty.all(batchSize);
      for (const { seq, content } of edits) {
        remove.run(Number(seq));
        if (typeof content === 'string') insert.run(Number(seq), foldText(content));
        clean.run(Number(seq));
        if (performance.now() >= until) return true;
      }
      let indexed = 0;
      let last: number | undefined;
      for (const { seq, content } of tail.iterate(batchSize - edits.length)) {
        last = Number(seq);
        insert.run(last, foldText(String(content)));
        indexed++;
        if (performance.now() >= until) break;
      }
      if (last !== undefined) advance.run(last);
      return edits.length + indexed === batchSize || performance.now() >= until;
    });
}

// detail=none stores membership only. Each quoted trigram is necessary, never sufficient.
// A short term can be left out of an AND, but leaving one out of an OR loses matches.
function expression(terms: readonly string[], match: 'all' | 'any'): string | null {
  const groups: string[] = [];
  for (const term of terms) {
    if (term.includes('\0') || /[\uD800-\uDFFF]/u.test(term)) return null;
    const chars = [...term];
    if (chars.length < 3) {
      if (match === 'any') return null;
      continue;
    }
    const triples = new Set<string>();
    for (let i = 0; i + 2 < chars.length; i++) {
      const triple = chars
        .slice(i, i + 3)
        .join('')
        .replaceAll('"', '""');
      triples.add(`"${triple}"`);
    }
    groups.push(`(${[...triples].join(' AND ')})`);
  }
  return groups.length === 0 ? null : groups.join(match === 'all' ? ' AND ' : ' OR ');
}

/**
 * Called inside the same read transaction as the message lookup. null means scan as usual.
 * Never truncate a large candidate set before checking access, timestamps and actual text.
 */
export function chatCandidates(
  db: DatabaseSync,
  terms: readonly string[],
  match: 'all' | 'any',
): string | null {
  const query = expression(terms, match);
  if (!query) return null;
  try {
    const through = db.prepare(`SELECT ${cursor} AS seq`).get()?.['seq'];
    if (typeof through !== 'number') return null;
    // Bound the work before deduplication. An edited row can also match its old index entry.
    const rows = db.prepare(`
      SELECT CASE WHEN count(*) <= ${maxCandidates} THEN json_group_array(DISTINCT seq) END AS ids
      FROM (
        SELECT seq FROM messages WHERE seq > ?
        UNION ALL SELECT seq FROM chat_index_dirty
        UNION ALL SELECT rowid FROM chat_fts WHERE chat_fts MATCH ?
        LIMIT ${maxCandidates + 1}
      )`);
    const ids = rows.get(through, query)?.['ids'];
    return typeof ids === 'string' ? ids : null;
  } catch {
    // Older databases and SQLite builds without the trigram tokenizer still support search.
    return null;
  }
}
