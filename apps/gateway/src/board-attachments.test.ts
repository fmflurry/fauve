import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { openBotStore } from './store.js';
import { runCard } from './board-run.js';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Board, BoardCard } from '@fauve/shared';
import { ownerFileMime, ownerFilePath, removeOwnerFile, storeOwnerFile } from './attachments.js';
import { cardPrompt, fileSize, filesBlock } from './board-run.js';
import { createBoardStore, prepareBoardSchema } from './board-store.js';

const id = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const token = 'f'.repeat(32);
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const now = '2026-11-27T10:00:00.000Z';

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

async function scratch(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-card-files-'));
  dirs.push(dir);
  return dir;
}

function oldDatabase(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE bots (id TEXT PRIMARY KEY);
    CREATE TABLE member_golems (bot_id TEXT);
    CREATE TABLE boards (id TEXT PRIMARY KEY, name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '', context TEXT NOT NULL DEFAULT '',
      auto_run INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE board_cards (id TEXT PRIMARY KEY, board_id TEXT NOT NULL, title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '', column_name TEXT NOT NULL,
      priority TEXT NOT NULL DEFAULT 'normal', golem_id TEXT, depends_on TEXT NOT NULL DEFAULT '[]',
      position INTEGER NOT NULL DEFAULT 0, run_count INTEGER NOT NULL DEFAULT 0,
      run_started_at TEXT, run_finished_at TEXT, run_result TEXT, run_error TEXT,
      run_assistant_id TEXT, archived_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    INSERT INTO boards VALUES ('b1', 'Shop', '', '', 0, '${now}', '${now}');
    INSERT INTO board_cards (id, board_id, title, column_name, created_at, updated_at)
      VALUES ('c1', 'b1', 'Logo', 'backlog', '${now}', '${now}');
  `);
  return db;
}

describe('card tags in the store', () => {
  it('adds the column to an older database, with no tag on its cards', () => {
    const db = oldDatabase();
    prepareBoardSchema(db);
    const store = createBoardStore(db);
    expect(store.getCard('b1', 'c1')?.tags).toEqual([]);
    expect(() => prepareBoardSchema(db)).not.toThrow();
    store.updateCard('b1', 'c1', { tags: ['Ready'] }, now);
    store.updateCard('b1', 'c1', { title: 'New logo' }, now);
    expect(store.getCard('b1', 'c1')?.tags).toEqual(['Ready']);
    db.prepare("UPDATE board_cards SET tags = 'broken'").run();
    expect(store.getCard('b1', 'c1')?.tags).toEqual([]);
  });
});

describe('card files in the store', () => {
  it('adds the column to an older database, with no file on its cards', () => {
    const db = oldDatabase();
    prepareBoardSchema(db);
    const store = createBoardStore(db);
    expect(store.getCard('b1', 'c1')?.attachments).toEqual([]);
    expect(() => prepareBoardSchema(db)).not.toThrow();
  });

  it('attaches up to three files, takes one off, and skips an entry it did not write', () => {
    const db = oldDatabase();
    prepareBoardSchema(db);
    const store = createBoardStore(db);
    const file = (index: number) => ({
      id: `aaaaaaaa-bbbb-4ccc-8ddd-00000000000${index}`,
      token,
      name: `photo-${index}.png`,
      mime: 'image/png',
      size: 10,
    });
    for (const index of [1, 2, 3]) {
      expect(typeof store.attachToCard('b1', 'c1', file(index), now)).toBe('object');
    }
    expect(store.attachToCard('b1', 'c1', file(4), now)).toBe('limit');
    const detached = store.detachFromCard('b1', 'c1', file(2).id, now);
    expect(detached === null || detached === 'running' ? null : detached.removed.name).toBe(
      'photo-2.png',
    );
    expect(store.getCard('b1', 'c1')?.attachments.map((entry) => entry.name)).toEqual([
      'photo-1.png',
      'photo-3.png',
    ]);
    expect(store.detachFromCard('b1', 'c1', file(2).id, now)).toBeNull();

    db.prepare('UPDATE board_cards SET attachments_json = ? WHERE id = ?').run(
      JSON.stringify([{ id: '../x', token, name: 'x', mime: 'a/b', size: 1 }, file(1)]),
      'c1',
    );
    expect(store.getCard('b1', 'c1')?.attachments).toEqual([file(1)]);
    db.prepare('UPDATE board_cards SET attachments_json = ? WHERE id = ?').run('nope', 'c1');
    expect(store.getCard('b1', 'c1')?.attachments).toEqual([]);
  });

  it('keeps a running card and an archived one as they are', () => {
    const db = oldDatabase();
    prepareBoardSchema(db);
    const store = createBoardStore(db);
    const file = { id, token, name: 'a.png', mime: 'image/png', size: 1 };
    store.startCardRun('b1', 'c1', now);
    expect(store.attachToCard('b1', 'c1', file, now)).toBe('running');
    db.prepare(
      "UPDATE board_cards SET column_name = 'review', archived_at = ? WHERE id = 'c1'",
    ).run(now);
    expect(store.attachToCard('b1', 'c1', file, now)).toBeNull();
  });
});

describe('owner files on disk', () => {
  it('stores a photo with a readable path and removes both', async () => {
    const root = await scratch();
    const stored = storeOwnerFile({
      root,
      id,
      token,
      name: 'Kitchen wall.PNG',
      declaredMime: 'image/png',
      bytes: png,
    });
    if (!stored.ok) {
      throw new Error(stored.reason);
    }
    expect(stored.file).toEqual({
      id,
      token,
      name: 'Kitchen wall.PNG',
      mime: 'image/png',
      size: 11,
    });
    const readable = ownerFilePath(root, stored.file);
    expect(readable).toBe(path.join(root, `${id}.${token}.open.png`));
    expect(await readFile(readable ?? '')).toEqual(png);
    removeOwnerFile(root, stored.file);
    expect([existsSync(readable ?? ''), existsSync(path.join(root, `${id}.${token}`))]).toEqual([
      false,
      false,
    ]);
  });

  it('never lets a .json name land on the sidecar', async () => {
    const root = await scratch();
    const stored = storeOwnerFile({
      root,
      id,
      token,
      name: 'data.json',
      declaredMime: 'application/json',
      bytes: Buffer.from('{}'),
    });
    if (!stored.ok) {
      throw new Error(stored.reason);
    }
    expect(JSON.parse(await readFile(path.join(root, `${id}.${token}.json`), 'utf8'))).toEqual({
      name: 'data.json',
      kind: 'file',
      mime: 'application/json',
    });
    expect(await readFile(path.join(root, `${id}.${token}.open.json`), 'utf8')).toBe('{}');
  });

  it('reads the type from the bytes first and refuses a type that is not one', () => {
    expect(ownerFileMime('application/octet-stream', png)).toBe('image/png');
    expect(ownerFileMime('image/png', Buffer.from('<svg/>'))).toBe('application/octet-stream');
    expect(ownerFileMime('application/pdf; charset=binary', Buffer.from('%PDF'))).toBe(
      'application/pdf',
    );
    expect(ownerFileMime('text/html\r\nx: y', Buffer.from('x'))).toBe('application/octet-stream');
    expect(ownerFileMime(null, Buffer.from('x'))).toBe('application/octet-stream');
  });
});

describe('the card prompt', () => {
  const card: BoardCard = {
    id: 'c1',
    boardId: 'b1',
    title: 'Logo',
    description: 'Redraw the logo from the photo',
    column: 'todo',
    priority: 'normal',
    golemId: 'g1',
    dependsOn: [],
    position: 0,
    runCount: 0,
    lastRun: null,
    archivedAt: null,
    attachments: [
      { id, token, name: 'wall.jpg', mime: 'image/jpeg', size: 2_400_000 },
      { id, token, name: 'notes', mime: 'text/plain', size: 900 },
    ],
    createdAt: now,
    updatedAt: now,
  };
  const board: Board = {
    id: 'b1',
    name: 'Shop',
    description: '',
    autoRun: false,
    createdAt: now,
    updatedAt: now,
    counts: { backlog: 0, todo: 1, running: 0, review: 0, done: 0, failed: 0 },
    context: '',
    cards: [card],
  };

  it('keeps ACP output from a board turn before trailing notes and explains outside paths', async () => {
    const root = await scratch();
    const store = openBotStore(path.join(root, 'fauve.sqlite'));
    store.createBot({ id, name: 'Creator', createdAt: now });
    const acpRoot = path.join(root, 'acp');
    mkdirSync(path.join(acpRoot, id), { recursive: true });
    writeFileSync(path.join(acpRoot, id, 'logo.png'), png);
    await runCard(
      {
        store,
        acpRoot,
        workspaceRoot: path.join(root, 'workspace'),
        attachmentsRoot: path.join(root, 'files'),
        ids: () => crypto.randomUUID(),
        clock: () => new Date(now),
        provider: {
          id: 'acp',
          async *complete() {
            yield 'ATTACH: {"path":"logo.png"}\nATTACH: {"path":"/other/logo.png"}\nDone.';
          },
        },
      },
      board,
      { ...card, golemId: id, attachments: [] },
      null,
    );
    const reply = store.listMessages(id)?.at(-1);
    expect(reply?.content).toContain('Done.');
    expect(reply?.content).toContain('/other/logo.png');
    expect(reply?.content).not.toContain('ATTACH:');
    expect(reply?.attachments?.[0]?.name).toBe('logo.png');
    store.close();
  });
  it("lists each file's absolute path and asks the golem to read them", () => {
    const prompt = cardPrompt(board, card, null, '/data/attachments');
    expect(prompt).toContain(
      [
        'Task:\nRedraw the logo from the photo',
        '',
        'The owner attached 2 files to this card. Read each one from its path on this computer before you start; an image is a picture to look at:',
        `- wall.jpg (image/jpeg, 2.4 MB): /data/attachments/${id}.${token}.open.jpg`,
        `- notes (text/plain, 900 B): /data/attachments/${id}.${token}`,
      ].join('\n'),
    );
  });

  it('says nothing of files with none or with no store', () => {
    expect(filesBlock({ ...card, attachments: [] }, '/data')).toBeNull();
    expect(cardPrompt(board, card, null)).not.toContain('attached');
    expect([fileSize(12), fileSize(4_500), fileSize(8_000_000)]).toEqual([
      '12 B',
      '5 KB',
      '8.0 MB',
    ]);
  });
});
