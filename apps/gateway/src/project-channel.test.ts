import { mkdtemp, rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import type { Board, BoardSummary, Channel } from '@fauve/shared';
import { createBoardStore, prepareBoardSchema } from './board-store.js';
import { createChannelStore, prepareChannelSchema } from './channel-store.js';
import { EchoModelProvider } from './echo-provider.js';
import { boardsWithChannels, followProjectGolems, syncProjectChannel } from './project-channel.js';
import { createGatewayServer } from './server.js';
import { openBotStore } from './store.js';

const now = '2026-12-01T10:00:00.000Z';

function database(golems = ['g1', 'g2', 'g3']): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE bots (id TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT 'Golem');
    CREATE TABLE member_golems (bot_id TEXT);
    CREATE TABLE messages (id TEXT PRIMARY KEY, bot_id TEXT, seq INTEGER);
  `);
  for (const golem of golems) {
    db.prepare('INSERT INTO bots (id, name) VALUES (?, ?)').run(golem, golem.toUpperCase());
  }
  return db;
}

function stores(db: DatabaseSync) {
  prepareBoardSchema(db);
  prepareChannelSchema(db);
  const boards = createBoardStore(db);
  const channels = createChannelStore(db);
  let next = 0;
  const newId = () => `ch-${++next}`;
  const sync = (boardId: string) => syncProjectChannel(boards, channels, boardId, now, newId);
  return { boards, channels, sync };
}

function board(store: ReturnType<typeof stores>['boards'], id = 'b1', extra = {}) {
  const created = store.createBoard(
    { id, name: 'Shop', description: '', context: '', autoRun: false, ...extra },
    now,
  );
  if (typeof created === 'string') {
    throw new Error(created);
  }
  return created;
}

function card(
  store: ReturnType<typeof stores>['boards'],
  id: string,
  golemId: string | null,
  boardId = 'b1',
) {
  const created = store.createCard(
    boardId,
    { id, title: id, description: '', column: 'todo', priority: 'normal', golemId, dependsOn: [] },
    now,
  );
  if (created === null || typeof created === 'string') {
    throw new Error(String(created));
  }
  return created;
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('the project fields of a board', () => {
  it('migrates an older database: personal, no color, no hand-picked golem', () => {
    const db = database();
    db.exec(`
      CREATE TABLE boards (id TEXT PRIMARY KEY, name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '', context TEXT NOT NULL DEFAULT '',
        auto_run INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      INSERT INTO boards VALUES ('b1', 'Shop', '', '', 0, '${now}', '${now}');
      CREATE TABLE channels (id TEXT PRIMARY KEY, title TEXT NOT NULL,
        state TEXT NOT NULL DEFAULT 'active', bearer_id TEXT, board_id TEXT, card_id TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      INSERT INTO channels VALUES ('c0', 'Old', 'active', 'g1', 'b1', NULL, '${now}', '${now}');
    `);
    const { boards, channels } = stores(db);
    expect(boards.getBoard('b1')).toMatchObject({
      name: 'Shop',
      scope: 'personal',
      color: null,
      manualGolemIds: [],
      golemIds: [],
    });
    expect(channels.getChannelSummary('c0')?.project).toBe(false);
    expect(channels.projectChannel('b1')).toBeNull();
    expect(() => stores(db)).not.toThrow();
  });

  it('saves a scope, a color, and hand-picked golems, and keeps them through other edits', () => {
    const { boards } = stores(database());
    board(boards, 'b1', { scope: 'work', color: '#112233', golemIds: ['g2'] });
    expect(boards.getBoard('b1')).toMatchObject({
      scope: 'work',
      color: '#112233',
      manualGolemIds: ['g2'],
    });
    expect(boards.updateBoard('b1', { name: 'Store' }, now)).toMatchObject({
      scope: 'work',
      color: '#112233',
      manualGolemIds: ['g2'],
    });
    expect(
      boards.updateBoard('b1', { scope: 'personal', color: null, golemIds: ['g3', 'g1'] }, now),
    ).toMatchObject({ scope: 'personal', color: null, manualGolemIds: ['g3', 'g1'] });
  });

  it('refuses an unknown golem, and a newly added golem shared with a member', () => {
    const db = database();
    const { boards } = stores(db);
    board(boards, 'b1', { golemIds: ['g1'] });
    expect(boards.updateBoard('b1', { golemIds: ['g1', 'nobody'] }, now)).toBe('unknown_golem');
    db.exec("INSERT INTO member_golems VALUES ('g1'), ('g2')");
    expect(boards.updateBoard('b1', { golemIds: ['g1', 'g2'] }, now)).toBe('sealed_golem');
    expect(boards.updateBoard('b1', { golemIds: ['g1'], scope: 'work' }, now)).toMatchObject({
      scope: 'work',
    });
  });
});

describe('the golems of a project', () => {
  it('are the hand-picked golems, then each card golem once; archived cards add none', () => {
    const { boards } = stores(database());
    board(boards, 'b1', { golemIds: ['g3'] });
    card(boards, 'k1', 'g1');
    card(boards, 'k2', null);
    card(boards, 'k3', 'g3');
    card(boards, 'k4', 'g2');
    boards.archiveCard('b1', 'k4', now);
    expect(boards.getBoard('b1')?.golemIds).toEqual(['g3', 'g1']);
    expect(boards.listBoards()[0]?.golemIds).toEqual(['g3', 'g1']);
  });

  it('lose a deleted golem, which announces its boards first', () => {
    const db = database();
    const { boards } = stores(db);
    board(boards, 'b1', { golemIds: ['g2'] });
    expect(boards.boardsWithGolem('g2')).toEqual(['b1']);
    db.exec("DELETE FROM bots WHERE id = 'g2'");
    expect(boards.getBoard('b1')).toMatchObject({ manualGolemIds: [], golemIds: [] });
  });
});

describe('the project channel', () => {
  it('is not made for a project with no golem', () => {
    const { boards, channels, sync } = stores(database());
    board(boards);
    expect(sync('b1')).toBeNull();
    expect(channels.listChannels()).toEqual([]);
    expect(sync('nope')).toBeNull();
  });

  it('is made once: opening it again gives the same channel', () => {
    const { boards, channels, sync } = stores(database());
    board(boards, 'b1', { defaultGolemId: 'g2' });
    card(boards, 'k1', 'g1');
    card(boards, 'k2', 'g2');
    const first = sync('b1');
    const again = sync('b1');
    expect(first).toMatchObject({ created: true });
    expect(again).toMatchObject({ created: false });
    if (first === null || first === 'limit' || again === null || again === 'limit') {
      throw new Error('no channel');
    }
    expect(again.channel.id).toBe(first.channel.id);
    expect(first.channel).toMatchObject({
      title: 'Shop',
      boardId: 'b1',
      cardId: null,
      project: true,
      bearerId: 'g2',
      participants: ['g2', 'g1'],
    });
    expect(channels.listChannels()).toHaveLength(1);
    expect(channels.projectChannel('b1')?.id).toBe(first.channel.id);
  });

  it('cannot be stored twice for one board, even past the store', () => {
    const db = database();
    const { boards, sync } = stores(db);
    board(boards);
    card(boards, 'k1', 'g1');
    sync('b1');
    expect(() =>
      db.exec(`INSERT INTO channels (id, title, state, bearer_id, board_id, card_id, project,
        created_at, updated_at) VALUES ('x', 'Dup', 'active', 'g1', 'b1', NULL, 1, '${now}',
        '${now}')`),
    ).toThrow(/UNIQUE/);
  });

  it('is made when a golem joins the project, and adds each golem that joins later', async () => {
    const { boards, channels } = stores(database());
    followProjectGolems(boards, channels, () => new Date(now));
    board(boards);
    card(boards, 'k1', null);
    await tick();
    expect(channels.projectChannel('b1')).toBeNull();
    boards.updateCard('b1', 'k1', { golemId: 'g1' }, now);
    await tick();
    expect(channels.projectChannel('b1')?.participants).toEqual(['g1']);
    boards.updateBoard('b1', { golemIds: ['g3'] }, now);
    await tick();
    expect(channels.projectChannel('b1')?.participants).toEqual(['g1', 'g3']);
    expect(channels.listChannels()).toHaveLength(1);
  });

  it('does not recreate a deleted project channel on board changes until explicitly reopened', async () => {
    const db = database();
    const { boards, channels, sync } = stores(db);
    followProjectGolems(boards, channels, () => new Date(now));
    board(boards);
    card(boards, 'k1', 'g1');
    await tick();
    const id = channels.projectChannel('b1')?.id;
    expect(channels.deleteChannel(id ?? '')).toEqual([]);
    boards.updateBoard('b1', { golemIds: ['g3'] }, now);
    await tick();
    expect(channels.listChannels()).toEqual([]);
    expect(boards.getCard('b1', 'k1')).not.toBeNull();
    sync('b1');
    expect(channels.projectChannel('b1')).toMatchObject({ messageCount: 0 });
    expect(channels.projectChannel('b1')?.id).not.toBe(id);
  });

  it('keeps a golem that left the project, and its messages', async () => {
    const { boards, channels } = stores(database());
    followProjectGolems(boards, channels, () => new Date(now));
    board(boards);
    card(boards, 'k1', 'g1');
    card(boards, 'k2', 'g2');
    await tick();
    const channel = channels.projectChannel('b1');
    if (channel === null) {
      throw new Error('no channel');
    }
    channels.appendChannelMessage(
      channel.id,
      {
        id: 'm1',
        authorKind: 'golem',
        botId: 'g2',
        authorName: 'G2',
        role: 'bearer',
        text: 'On it.',
        status: 'done',
      },
      now,
    );
    boards.updateCard('b1', 'k2', { golemId: null }, now);
    await tick();
    expect(boards.getBoard('b1')?.golemIds).toEqual(['g1']);
    const after = channels.getChannel(channel.id);
    expect(after?.participants).toEqual(['g1', 'g2']);
    expect(after?.messages.map((message) => message.text)).toEqual(['On it.']);
  });

  it('never adds back a golem the owner took out, until the owner adds it again', async () => {
    const { boards, channels } = stores(database());
    followProjectGolems(boards, channels, () => new Date(now));
    board(boards);
    card(boards, 'k1', 'g1');
    card(boards, 'k2', 'g2');
    await tick();
    const channel = channels.projectChannel('b1');
    if (channel === null) {
      throw new Error('no channel');
    }
    expect(
      channels.editChannel(channel.id, { title: 'Shop crew', participants: [] }, 'n1', now),
    ).toMatchObject({ title: 'Shop crew', participants: ['g1'], boardId: 'b1', project: true });
    boards.updateBoard('b1', { golemIds: ['g3'] }, now);
    await tick();
    expect(channels.projectChannel('b1')).toMatchObject({
      title: 'Shop crew',
      participants: ['g1', 'g3'],
    });
    channels.editChannel(channel.id, { participants: ['g3', 'g2'] }, 'n2', now);
    boards.updateCard('b1', 'k1', { title: 'k1 again' }, now);
    await tick();
    expect(channels.projectChannel('b1')?.participants).toEqual(['g1', 'g3', 'g2']);
  });

  it('leaves out a golem shared with a member', () => {
    const db = database();
    const { boards, sync } = stores(db);
    board(boards);
    card(boards, 'k1', 'g1');
    card(boards, 'k2', 'g2');
    db.exec("INSERT INTO member_golems VALUES ('g1')");
    const outcome = sync('b1');
    expect(outcome === null || outcome === 'limit' ? null : outcome.channel).toMatchObject({
      bearerId: 'g2',
      participants: ['g2'],
    });
  });

  it('holds as many golems as a channel does', () => {
    const golems = Array.from({ length: 10 }, (_, index) => `g${index}`);
    const { boards, sync } = stores(database(golems));
    board(boards, 'b1', { golemIds: golems.slice(0, 10) });
    const outcome = sync('b1');
    expect(outcome === null || outcome === 'limit' ? [] : outcome.channel.participants).toEqual(
      golems.slice(0, 8),
    );
  });

  it('takes a bearer back from the project once its bearer was deleted', () => {
    const db = database();
    const { boards, sync } = stores(db);
    board(boards);
    card(boards, 'k1', 'g1');
    card(boards, 'k2', 'g2');
    sync('b1');
    db.exec("DELETE FROM bots WHERE id = 'g1'");
    const outcome = sync('b1');
    expect(outcome === null || outcome === 'limit' ? null : outcome.channel).toMatchObject({
      bearerId: 'g2',
      participants: ['g2'],
    });
  });

  it('starts afresh once the owner archived it, and stays one live channel', () => {
    const { boards, channels, sync } = stores(database());
    board(boards);
    card(boards, 'k1', 'g1');
    const first = sync('b1');
    if (first === null || first === 'limit') {
      throw new Error('no channel');
    }
    channels.archiveChannel(first.channel.id, now);
    expect(channels.projectChannel('b1')).toBeNull();
    const second = sync('b1');
    expect(second).toMatchObject({ created: true });
    expect(channels.listChannels().filter((entry) => entry.state !== 'archived')).toHaveLength(1);
  });

  it('is named on the board a client reads', () => {
    const { boards, channels, sync } = stores(database());
    const reads = boardsWithChannels(boards, channels);
    board(boards);
    card(boards, 'k1', 'g1');
    expect(reads.getBoard('b1')?.channelId).toBeNull();
    const outcome = sync('b1');
    const id = outcome === null || outcome === 'limit' ? 'none' : outcome.channel.id;
    expect(reads.getBoard('b1')?.channelId).toBe(id);
    expect(reads.listBoards()[0]?.channelId).toBe(id);
    expect(reads.updateBoard('b1', { scope: 'work' }, now)).toMatchObject({ channelId: id });
    expect(reads.getBoard('nope')).toBeNull();
    expect(reads.updateBoard('nope', { scope: 'work' }, now)).toBeNull();
    expect(
      reads.createBoard(
        { id: 'b2', name: 'New', description: '', context: '', autoRun: false },
        now,
      ),
    ).toMatchObject({ channelId: null });
  });
});

describe('POST /v1/boards/:id/channel', () => {
  const token = 'g'.repeat(40);
  const golem = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';
  let cleanup: (() => Promise<void>) | undefined;

  afterEach(async () => {
    await cleanup?.();
    cleanup = undefined;
  });

  async function start(): Promise<string> {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-project-channel-'));
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    store.createBot({ id: golem, name: 'Builder', createdAt: now });
    let index = 0;
    const server = createGatewayServer({
      store,
      provider: new EchoModelProvider(),
      corsOrigin: 'http://localhost:4200',
      ids: () => `00000000-0000-4000-9000-${(++index).toString(16).padStart(12, '0')}`,
      clock: () => new Date(now),
      now: () => new Date(now),
      rateLimitMax: 1000,
      rateLimitWindowMs: 10_000,
      bodyLimitBytes: 64 * 1024,
      sandboxRoot: path.join(dir, 'sandbox'),
      workspaceRoot: path.join(dir, 'workspace'),
      sharedRoot: path.join(dir, 'shared'),
      attachmentsRoot: path.join(dir, 'attachments'),
      screenshotsRoot: path.join(dir, 'screenshots'),
      token,
      peerAddress: () => '100.64.0.7',
      log: () => undefined,
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    if (address === null || typeof address === 'string') {
      throw new Error('no port');
    }
    cleanup = async () => {
      await new Promise<void>((resolve, reject) => {
        (server as Server).closeAllConnections();
        server.close((error) => (error ? reject(error) : resolve()));
      });
      store.close();
      await rm(dir, { recursive: true, force: true });
    };
    return `http://127.0.0.1:${address.port}`;
  }

  function call(base: string, method: string, route: string, body?: unknown) {
    return fetch(`${base}${route}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  }

  it('makes the channel at the first open and gives the same one after', async () => {
    const base = await start();
    const created = (await (
      await call(base, 'POST', '/v1/boards', { name: 'Shop', scope: 'work', color: '#336699' })
    ).json()) as Board;
    expect(created).toMatchObject({ scope: 'work', color: '#336699', golemIds: [] });
    const lonely = await call(base, 'POST', `/v1/boards/${created.id}/channel`);
    expect(lonely.status).toBe(409);
    expect(((await lonely.json()) as { error: { code: string } }).error.code).toBe(
      'project_no_golem',
    );
    const patched = await call(base, 'PATCH', `/v1/boards/${created.id}`, { golemIds: [golem] });
    expect(((await patched.json()) as Board).golemIds).toEqual([golem]);
    const opened = await call(base, 'POST', `/v1/boards/${created.id}/channel`);
    const reopened = await call(base, 'POST', `/v1/boards/${created.id}/channel`);
    expect([200, 201]).toContain(opened.status);
    expect(reopened.status).toBe(200);
    const first = (await opened.json()) as Channel;
    const second = (await reopened.json()) as Channel;
    expect(second.id).toBe(first.id);
    expect(first).toMatchObject({ project: true, boardId: created.id, participants: [golem] });
    const list = (await (await call(base, 'GET', '/v1/boards')).json()) as {
      boards: BoardSummary[];
    };
    expect(list.boards[0]).toMatchObject({ channelId: first.id, golemIds: [golem] });
    expect((await call(base, 'POST', '/v1/boards/nope/channel')).status).toBe(404);
  });

  it('refuses an unknown hand-picked golem', async () => {
    const base = await start();
    const created = (await (
      await call(base, 'POST', '/v1/boards', { name: 'Shop' })
    ).json()) as Board;
    const refused = await call(base, 'PATCH', `/v1/boards/${created.id}`, { golemIds: ['ghost'] });
    expect(refused.status).toBe(400);
    const bad = await call(base, 'POST', '/v1/boards', { name: 'X', golemIds: ['ghost'] });
    expect(bad.status).toBe(400);
  });
});
