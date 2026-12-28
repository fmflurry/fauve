import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { createBoardStore, prepareBoardSchema } from './board-store.js';

const now = '2026-11-28T10:00:00.000Z';

function oldDatabase(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE bots (id TEXT PRIMARY KEY);
    CREATE TABLE member_golems (bot_id TEXT);
    CREATE TABLE boards (id TEXT PRIMARY KEY, name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '', context TEXT NOT NULL DEFAULT '',
      auto_run INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    INSERT INTO bots VALUES ('g1');
    INSERT INTO boards VALUES ('b1', 'Shop', '', '', 0, '${now}', '${now}');
  `);
  return db;
}

describe('a board default golem in the store', () => {
  it('adds the column to an older database, with no default on its boards', () => {
    const db = oldDatabase();
    prepareBoardSchema(db);
    const store = createBoardStore(db);
    expect(store.getBoard('b1')?.defaultGolemId).toBeNull();
    expect(() => prepareBoardSchema(db)).not.toThrow();
  });

  it('keeps the default through an edit that does not name it, and drops it with its golem', () => {
    const db = oldDatabase();
    prepareBoardSchema(db);
    const store = createBoardStore(db);
    expect(store.updateBoard('b1', { defaultGolemId: 'g1' }, now)).toMatchObject({
      defaultGolemId: 'g1',
    });
    expect(store.updateBoard('b1', { name: 'Store' }, now)).toMatchObject({
      name: 'Store',
      defaultGolemId: 'g1',
    });
    expect(store.boardsWithGolem('g1')).toEqual(['b1']);
    db.exec("DELETE FROM bots WHERE id = 'g1'");
    expect(store.getBoard('b1')?.defaultGolemId).toBeNull();
  });
});
