import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { openBotStore, type BotStore } from './store.js';

const now = '2026-12-18T10:00:00.000Z';
const defaults = { target: 'shop', binding: 'a'.repeat(64), effort: 'high' };
const shipping = { ...defaults, ship: true };
let root: string;
let file: string;
let store: BotStore;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'fauve-board-ships-'));
  file = path.join(root, 'bots.sqlite');
  store = openBotStore(file);
  store.createBoard(
    {
      id: 'b1',
      name: 'Shop',
      description: '',
      context: '',
      autoRun: true,
      coderDefaults: shipping,
    },
    now,
  );
});

afterEach(() => {
  store.close();
  rmSync(root, { recursive: true, force: true });
});

const saved = () => store.getBoard('b1')?.coderDefaults;

function reopen(change?: string) {
  store.close();
  const db = new DatabaseSync(file);
  if (change) db.exec(change);
  const row = db.prepare('SELECT * FROM boards').get();
  db.close();
  store = openBotStore(file);
  return row;
}

it('saves the options an older gateway knows, and the setting in a column of its own', () => {
  const row = reopen();
  expect(JSON.parse(String(row?.['coder_defaults']))).toEqual(defaults);
  expect(row?.['ship_binding']).toBe(defaults.binding);
  expect(saved()).toEqual(shipping);
  expect(store.listBoards()[0]?.coderDefaults).toEqual(shipping);
});

it('adds the column to an older database, where no board ships', () => {
  reopen('ALTER TABLE boards DROP COLUMN ship_binding');
  expect(saved()).toEqual(defaults);
  store.updateBoard('b1', { coderDefaults: shipping }, now);
  expect(saved()).toEqual(shipping);
});

it('keeps the setting through an edit that does not name it, and drops it with the options', () => {
  store.updateBoard('b1', { name: 'Store' }, now);
  expect(saved()).toEqual(shipping);
  store.updateBoard('b1', { coderDefaults: defaults }, now);
  expect(saved()).toEqual(defaults);
  store.updateBoard('b1', { coderDefaults: shipping }, now);
  store.updateBoard('b1', { coderDefaults: null }, now);
  expect(saved()).toBeNull();
  store.updateBoard('b1', { coderDefaults: defaults }, now);
  expect(saved()).toEqual(defaults);
});

it('does not carry the setting to a destination an older gateway chose', () => {
  const other = { ...defaults, target: 'docs', binding: 'b'.repeat(64) };
  reopen(`UPDATE boards SET coder_defaults = '${JSON.stringify(other)}'`);
  expect(saved()).toEqual(other);
});
