import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { prepareBoardSchema, createBoardStore } from './board-store.js';

it('backfills only unambiguous old cards once and preserves a later removal', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('CREATE TABLE bots (id TEXT PRIMARY KEY); CREATE TABLE member_golems (bot_id TEXT)');
    prepareBoardSchema(db);
    const store = createBoardStore(db);
    const at = '2026-12-01T10:00:00Z';
    store.createBoard({ id: 'b', name: 'Shop', context: '', description: '', autoRun: false }, at);
    const url = 'https://dev.azure.com/org/proj/_workitems/edit/142';
    for (const [id, description] of Object.entries({
      one: url,
      two: url + ' ' + url + '1',
      none: 'AB#142',
    })) {
      store.createCard(
        'b',
        { id, title: 'Feature', column: 'todo', description, priority: 'normal', dependsOn: [] },
        at,
      );
    }
    db.exec('ALTER TABLE board_cards DROP COLUMN work_item_url');
    prepareBoardSchema(db);
    const migrated = createBoardStore(db);
    expect(migrated.getCard('b', 'one')).toMatchObject({ workItemUrl: url, updatedAt: at });
    expect(migrated.getCard('b', 'two')?.workItemUrl).toBeNull();
    expect(migrated.getCard('b', 'none')?.workItemUrl).toBeNull();
    migrated.updateCard('b', 'one', { workItemUrl: null }, at);
    prepareBoardSchema(db);
    expect(createBoardStore(db).getCard('b', 'one')?.workItemUrl).toBeNull();
  } finally {
    db.close();
  }
});
