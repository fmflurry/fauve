import { DatabaseSync } from 'node:sqlite';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  messageMaxLength,
  type Board,
  type BoardCard,
  type CardHistory,
  type ChatMessage,
  type Member,
} from '@fauve/shared';
import { EchoModelProvider, type ModelProvider, type ModelTurn } from './echo-provider.js';
import { taggedBoards } from './board-tags.js';
import { LastingProviderError } from './provider-retry.js';
import { createGatewayServer, gatewayPrWatcher } from './server.js';
import * as azureStates from './azure-work-item-states.js';
import { prWatchConfig, snapshotFromGh } from './pr-watch.js';
import { openBotStore, type BotStore } from './store.js';

const gatewayToken = 'g'.repeat(40);
const builder = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';
const tester = '11111111-2222-4333-8444-555555555555';
const createdAt = '2026-11-25T10:00:00.000Z';

let cleanup: (() => Promise<void>) | undefined;

afterEach(async () => {
  await cleanup?.();
  cleanup = undefined;
});

function ids(): () => string {
  let index = 0;
  return () => {
    index += 1;
    return `00000000-0000-4000-9000-${index.toString(16).padStart(12, '0')}`;
  };
}

async function start(
  provider: ModelProvider = new EchoModelProvider(),
  extra: Partial<Parameters<typeof createGatewayServer>[0]> = {},
): Promise<{
  baseUrl: string;
  store: BotStore;
  logs: string[];
  attachments: string;
  server: Server;
}> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-boards-http-'));
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  store.createBot({ id: builder, name: 'Builder', createdAt });
  store.createBot({ id: tester, name: 'Tester', createdAt });
  const logs: string[] = [];
  const server = createGatewayServer({
    store,
    provider,
    corsOrigin: 'http://localhost:4200',
    ids: ids(),
    clock: () => new Date(createdAt),
    now: () => new Date(createdAt),
    rateLimitMax: 1000,
    rateLimitWindowMs: 10_000,
    bodyLimitBytes: 64 * 1024,
    sandboxRoot: path.join(dir, 'sandbox'),
    workspaceRoot: path.join(dir, 'workspace'),
    sharedRoot: path.join(dir, 'shared'),
    attachmentsRoot: path.join(dir, 'attachments'),
    screenshotsRoot: path.join(dir, 'screenshots'),
    token: gatewayToken,
    peerAddress: () => '100.64.0.7',
    log: (line) => logs.push(line),
    ...extra,
    ...(extra.prWatch
      ? { prWatch: { ...extra.prWatch, stateFile: path.join(dir, 'pr-watch.json') } }
      : {}),
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('gateway test server did not bind a port');
  }
  cleanup = async () => {
    await new Promise<void>((resolve, reject) => {
      (server as Server).closeAllConnections();
      server.close((error) => (error ? reject(error) : resolve()));
    });
    store.close();
    await rm(dir, { recursive: true, force: true });
  };
  return {
    server,
    baseUrl: `http://127.0.0.1:${address.port}`,
    store,
    logs,
    attachments: path.join(dir, 'attachments'),
  };
}

function call(
  baseUrl: string,
  method: string,
  route: string,
  body?: unknown,
  token = gatewayToken,
): Promise<Response> {
  return fetch(`${baseUrl}${route}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function json<T>(response: Promise<Response>, status: number): Promise<T> {
  const answered = await response;
  expect(answered.status).toBe(status);
  return (await answered.json()) as T;
}

async function errorCode(response: Promise<Response>, status: number): Promise<string> {
  const body = await json<{ error: { code: string } }>(response, status);
  return body.error.code;
}

async function until<T>(read: () => Promise<T>, done: (value: T) => boolean): Promise<T> {
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    const value = await read();
    if (done(value)) {
      return value;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('condition never held');
}

const holdingProvider: ModelProvider = {
  id: 'echo',
  async *complete(turn: ModelTurn): AsyncIterable<string> {
    await new Promise<void>((_resolve, reject) => {
      turn.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    });
    yield '';
  },
};

function gatedProvider(): { provider: ModelProvider; release: () => void } {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  return {
    provider: {
      id: 'echo',
      async *complete(): AsyncIterable<string> {
        await gate;
        yield 'Done: secret plan from the board.';
      },
    },
    release: () => release(),
  };
}

async function streamText(
  baseUrl: string,
  token: string,
  seen: (text: string) => boolean,
  act: () => Promise<void>,
): Promise<string> {
  const stop = new AbortController();
  const response = await fetch(`${baseUrl}/v1/events`, {
    headers: { authorization: `Bearer ${token}` },
    signal: stop.signal,
  });
  const reader = response.body?.getReader();
  if (reader === undefined) {
    throw new Error('no stream body');
  }
  const decoder = new TextDecoder();
  let text = '';
  await reader.read();
  await act();
  const deadline = Date.now() + 1500;
  while (!seen(text) && Date.now() < deadline) {
    const chunk = await Promise.race([
      reader.read(),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 100)),
    ]);
    if (chunk !== null && !chunk.done) {
      text += decoder.decode(chunk.value);
    }
  }
  stop.abort();
  return text;
}

async function memberToken(baseUrl: string, golemIds: string[] = []): Promise<string> {
  const member = await json<Member>(call(baseUrl, 'POST', '/v1/members', { name: 'Ana' }), 201);
  await json(
    call(baseUrl, 'PATCH', `/v1/members/${member.id}`, {
      permissions: ['golems.chat'],
      golemIds,
      acknowledgeHostAccess: true,
    }),
    200,
  );
  const { code } = await json<{ code: string }>(
    call(baseUrl, 'POST', `/v1/members/${member.id}/pairing`, { name: 'Phone', platform: 'ios' }),
    201,
  );
  const { token } = await json<{ token: string }>(
    fetch(`${baseUrl}/v1/pairing/redeem`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code }),
    }),
    201,
  );
  return token;
}

async function newBoard(baseUrl: string, body: Record<string, unknown> = {}): Promise<Board> {
  return json<Board>(
    call(baseUrl, 'POST', '/v1/boards', { name: 'Shop', context: 'Repo at ~/shop', ...body }),
    201,
  );
}

async function newCard(
  baseUrl: string,
  boardId: string,
  body: Record<string, unknown>,
): Promise<BoardCard> {
  return json<BoardCard>(call(baseUrl, 'POST', `/v1/boards/${boardId}/cards`, body), 201);
}

function readBoard(baseUrl: string, boardId: string): Promise<Board> {
  return json<Board>(call(baseUrl, 'GET', `/v1/boards/${boardId}`), 200);
}

describe('card history', () => {
  it('keeps full reasons on their events across edits, reorders, runs and archive', async () => {
    const { baseUrl, store } = await start();
    const board = await newBoard(baseUrl);
    const reason = '**Waiting**\n\n' + 'Long note. '.repeat(60).trim();
    const card = await newCard(baseUrl, board.id, { title: 'Release', reason });
    expect(card.reason).toBe(reason);
    const path = '/v1/boards/' + board.id + '/cards/' + card.id;
    const move = (column: string, reason?: string) =>
      json<BoardCard>(call(baseUrl, 'POST', path + '/move', { column, reason, position: 0 }), 200);
    const patch = (body: object) => json<BoardCard>(call(baseUrl, 'PATCH', path, body), 200);
    expect((await patch({ priority: 'high' })).reason).toBe(reason);
    expect((await move('blocked', 'Needs **QA**')).reason).toBe('Needs **QA**');
    expect((await move('blocked')).reason).toBe('Needs **QA**');
    expect((await patch({ reason: ' **QA** booked ' })).reason).toBe('**QA** booked');
    await patch({ reason: '**QA** booked' });
    expect((await patch({ reason: '' })).reason).toBeFalsy();
    await patch({ reason: 'Still waiting' });
    expect((await move('todo')).reason).toBeFalsy();
    await patch({ reason: 'Ready' });
    store.startCardRun(board.id, card.id, createdAt);
    expect(store.getCard(board.id, card.id)?.reason).toBeFalsy();
    store.finishCardRun(
      card.id,
      {
        column: 'review',
        result: 'Finished',
        error: null,
        assistantMessageId: null,
      },
      createdAt,
    );
    await json(call(baseUrl, 'POST', path + '/archive', {}), 200);
    const history = () => json<CardHistory>(call(baseUrl, 'GET', path + '/history'), 200);
    const { events } = await history();
    expect(events.map((e) => e.kind)).toEqual([
      'archived',
      'run_finished',
      'run_started',
      'updated',
      'moved',
      'updated',
      'updated',
      'updated',
      'moved',
      'moved',
      'updated',
      'created',
    ]);
    expect(events.filter((e) => e.reason).map((e) => e.reason)).toEqual([
      'Ready',
      'Still waiting',
      '**QA** booked',
      'Needs **QA**',
      reason,
    ]);
    expect(events[6]?.detail).toContain('cleared');
    expect(events[7]?.detail).toContain('blocked');
    expect(events[9]?.detail).toBe('backlog → blocked');
    await json(call(baseUrl, 'POST', path + '/restore', {}), 200);
    expect((await history()).events[0]?.kind).toBe('restored');
  });

  it('scopes pages to one card and rejects invalid input without recording a change', async () => {
    const { baseUrl, store } = await start();
    const board = await newBoard(baseUrl);
    const other = await newBoard(baseUrl);
    const card = await newCard(baseUrl, board.id, { title: 'First' });
    await newCard(baseUrl, board.id, { title: 'Second', reason: 'Private' });
    const path = '/v1/boards/' + board.id + '/cards/' + card.id;
    const history = path + '/history';
    expect((await call(baseUrl, 'GET', history.replace(board.id, other.id))).status).toBe(404);
    expect(
      (await call(baseUrl, 'GET', history, undefined, await memberToken(baseUrl))).status,
    ).toBe(403);
    expect((await call(baseUrl, 'PATCH', path, { reason: 'x'.repeat(4001) })).status).toBe(400);
    expect(
      (await call(baseUrl, 'POST', path + '/move', { column: 'todo', reason: 15, position: 0 }))
        .status,
    ).toBe(400);
    for (let i = 0; i < 55; i++) {
      store.updateCard(board.id, card.id, { reason: String(i) }, createdAt);
    }
    const first = await json<CardHistory>(call(baseUrl, 'GET', history), 200);
    expect(first.before).toBeTruthy();
    store.updateCard(board.id, card.id, { reason: 'Later' }, createdAt);
    const rest = await json<CardHistory>(
      call(baseUrl, 'GET', history + '?before=' + first.before),
      200,
    );
    expect(rest.before).toBeNull();
    const events = [...first.events, ...rest.events];
    expect(events.map((e) => e.reason)).toEqual([
      ...Array.from({ length: 55 }, (_, i) => String(54 - i)),
      undefined,
    ]);
    expect(events.every((e) => e.cardId === card.id)).toBe(true);
  });
});

describe('board routes', () => {
  it('synchronizes a manual move after opt-in without invoking an agent', async () => {
    const project = 'https://dev.azure.com/org/proj';
    const state = { id: 42, type: 'Task', state: 'Active', revision: 3 };
    const read = vi.fn(async () => new Map([[42, state]]));
    const update = vi.fn(async () => undefined);
    const adapter = vi.spyOn(azureStates, 'azureWorkItemStates').mockReturnValue({ read, update });
    try {
      const { baseUrl } = await start(holdingProvider);
      const board = await newBoard(baseUrl, {
        azureProjectUrl: project,
        syncWorkItemStates: false,
      });
      const card = await newCard(baseUrl, board.id, {
        title: 'Checkout',
        workItemUrl: project + '/_workitems/edit/42',
      });
      const route = '/v1/boards/' + board.id;
      await json(
        call(baseUrl, 'POST', route + '/cards/' + card.id + '/move', {
          column: 'done',
          position: 0,
        }),
        200,
      );
      expect(read).not.toHaveBeenCalled();
      await json(call(baseUrl, 'PATCH', route, { syncWorkItemStates: true }), 200);
      await vi.waitFor(() => expect(update).toHaveBeenCalledWith(project, state, 'Resolved'));
      expect((await readBoard(baseUrl, board.id)).cards[0]?.workItemSync).toBe('checked');
    } finally {
      adapter.mockRestore();
    }
  });

  it('keeps Orchard readable after a legacy write, including the archive and unrelated edits', async () => {
    const { baseUrl, store, attachments } = await start();
    const board = await newBoard(baseUrl, { name: 'Orchard' });
    const good = await newCard(baseUrl, board.id, { title: 'Good' });
    const long = await newCard(baseUrl, board.id, { title: 'Long task' });
    const original = 'x'.repeat(3998) + '🚀' + 'y'.repeat(325);
    const db = new DatabaseSync(path.resolve(attachments, '../fauve.sqlite'));
    try {
      db.prepare(
        'UPDATE board_cards SET description = ?, position = ?, work_item_url = ? WHERE id = ?',
      ).run(original, 'oops', 'not a URL', long.id);
      db.prepare('UPDATE boards SET coder_defaults = ?, color = ?, context = ? WHERE id = ?').run(
        '{"target":',
        '#bad',
        'z'.repeat(4020),
        board.id,
      );
      const route = '/v1/boards/' + board.id;
      const cardPath = route + '/cards/' + long.id;
      const opened = await readBoard(baseUrl, board.id);
      const note = taggedBoards(store, 'Fix @board/Orchard').context;
      expect(note).toContain(`Card ${long.id} has a 4325-character task`);
      expect(note).not.toContain(original);
      expect(opened.cards).toHaveLength(2);
      expect(opened.cards.find((card) => card.id === good.id)?.title).toBe('Good');
      const task = opened.cards.find((card) => card.id === long.id)!;
      expect(task).toMatchObject({
        description: 'x'.repeat(3998) + '…',
        originalDescription: original,
        position: 0,
        workItemUrl: null,
      });
      expect(opened.context).toHaveLength(4000);
      expect(opened.coderDefaults).toBeNull();
      const list = await json<{ boards: Board[] }>(call(baseUrl, 'GET', '/v1/boards'), 200);
      expect(list.boards[0]).toMatchObject({ name: 'Orchard', color: null, coderDefaults: null });
      await json(
        call(baseUrl, 'PATCH', route, { name: 'Orchard 2', context: opened.context }),
        200,
      );
      expect(
        db
          .prepare('SELECT coder_defaults, length(context) AS n FROM boards WHERE id = ?')
          .get(board.id),
      ).toMatchObject({ coder_defaults: '{"target":', n: 4020 });
      const updated = await json<BoardCard>(
        call(baseUrl, 'PATCH', cardPath, {
          priority: 'high',
          description: task.description,
        }),
        200,
      );
      expect(updated.description).toBe(task.description);
      expect(store.getCard(board.id, long.id)?.description).toBe(original);
      await json(call(baseUrl, 'POST', cardPath + '/archive', {}), 200);
      const archive = await json<{ cards: BoardCard[] }>(
        call(baseUrl, 'GET', route + '/archive'),
        200,
      );
      expect(archive.cards[0]?.originalDescription).toBe(original);
      await json(call(baseUrl, 'POST', cardPath + '/restore', {}), 200);
      await json(call(baseUrl, 'PATCH', cardPath, { description: 'Recovered task' }), 200);
      expect(store.getCard(board.id, long.id)?.description).toBe('Recovered task');
    } finally {
      db.close();
    }
  });

  it('keeps damaged dependencies blocked until explicitly repaired', async () => {
    const { baseUrl, attachments } = await start();
    const board = await newBoard(baseUrl);
    const card = await newCard(baseUrl, board.id, {
      title: 'Review',
      column: 'todo',
      golemId: builder,
    });
    const route = '/v1/boards/' + board.id;
    const pathToCard = route + '/cards/' + card.id;
    const db = new DatabaseSync(path.resolve(attachments, '../fauve.sqlite'));
    try {
      db.prepare('UPDATE board_cards SET depends_on = ? WHERE id = ?').run('["broken"', card.id);
      const patched = await json<BoardCard>(
        call(baseUrl, 'PATCH', pathToCard, {
          priority: 'high',
          title: 'Review again',
          dependsOn: [],
        }),
        200,
      );
      expect(patched.dependenciesInvalid).toBe(true);
      expect(patched.title).toBe('Review again');
      expect(
        db.prepare('SELECT depends_on FROM board_cards WHERE id = ?').get(card.id)?.['depends_on'],
      ).toBe('["broken"');
      expect(
        await errorCode(call(baseUrl, 'PATCH', pathToCard, { repairDependencies: true }), 400),
      ).toBe('invalid_card');
      expect(await json(call(baseUrl, 'POST', route + '/run', {}), 200)).toEqual({ started: [] });
      expect(await errorCode(call(baseUrl, 'POST', pathToCard + '/run', {}), 409)).toBe(
        'card_blocked',
      );
      const repaired = await json<BoardCard>(
        call(baseUrl, 'PATCH', pathToCard, { dependsOn: [], repairDependencies: true }),
        200,
      );
      expect(repaired.dependenciesInvalid).toBeUndefined();
      expect(repaired.dependsOn).toEqual([]);
    } finally {
      db.close();
    }
  });

  it('checks internal writes before committing any changes or emitting a change event', async () => {
    const { baseUrl, store } = await start();
    const board = await newBoard(baseUrl);
    const card = await newCard(baseUrl, board.id, { title: 'Original' });
    const onChange = vi.fn();
    const off = store.onBoardChange(onChange);
    expect(store.updateBoard(board.id, { name: ' ', color: 'z' }, createdAt)).toBe('invalid');
    expect(
      store.createBoard(
        { id: 'bad', name: 'Bad', description: '', context: 'x'.repeat(4200), autoRun: true },
        createdAt,
      ),
    ).toBe('invalid');
    expect(
      store.createCard(
        board.id,
        {
          id: 'bad',
          title: 'Bad',
          description: 'x'.repeat(4325),
          column: 'todo',
          priority: 'high',
          dependsOn: [],
        },
        createdAt,
      ),
    ).toBe('invalid');
    expect(
      store.updateCard(
        board.id,
        card.id,
        { title: 'Changed', description: 'x'.repeat(4001) },
        createdAt,
      ),
    ).toBe('invalid');
    expect(store.getBoard(board.id)?.cards.map((entry) => entry.title)).toEqual(['Original']);
    expect(onChange).not.toHaveBeenCalled();
    off();
  });

  it('creates a board, lists it with its column counts, and edits and deletes it', async () => {
    const { baseUrl } = await start();
    const board = await newBoard(baseUrl);
    await newCard(baseUrl, board.id, { title: 'Schema', column: 'todo' });

    const list = await json<{ boards: Board[] }>(call(baseUrl, 'GET', '/v1/boards'), 200);
    expect(list.boards.map((entry) => [entry.name, entry.counts.todo])).toEqual([['Shop', 1]]);

    const renamed = await json<Board>(
      call(baseUrl, 'PATCH', `/v1/boards/${board.id}`, { name: 'Shop v2', autoRun: true }),
      200,
    );
    expect([renamed.name, renamed.autoRun, renamed.context]).toEqual([
      'Shop v2',
      true,
      'Repo at ~/shop',
    ]);
    expect((await call(baseUrl, 'DELETE', `/v1/boards/${board.id}`)).status).toBe(204);
    expect(await errorCode(call(baseUrl, 'GET', `/v1/boards/${board.id}`), 404)).toBe(
      'board_not_found',
    );
  });

  it('refuses an unknown golem, an unknown dependency, and a dependency loop', async () => {
    const { baseUrl } = await start();
    const board = await newBoard(baseUrl);
    const schema = await newCard(baseUrl, board.id, { title: 'Schema' });
    const auth = await newCard(baseUrl, board.id, { title: 'Auth', dependsOn: [schema.id] });

    const route = `/v1/boards/${board.id}/cards`;
    expect(
      await errorCode(call(baseUrl, 'POST', route, { title: 'X', golemId: 'nope' }), 400),
    ).toBe('unknown_golem');
    expect(
      await errorCode(call(baseUrl, 'POST', route, { title: 'X', dependsOn: ['nope'] }), 400),
    ).toBe('unknown_dependency');
    expect(
      await errorCode(
        call(baseUrl, 'PATCH', `${route}/${schema.id}`, { dependsOn: [auth.id] }),
        400,
      ),
    ).toBe('dependency_cycle');
  });

  it('moves a card within and across columns, renumbering both, and never into running', async () => {
    const { baseUrl } = await start();
    const board = await newBoard(baseUrl);
    const first = await newCard(baseUrl, board.id, { title: 'First', column: 'todo' });
    const second = await newCard(baseUrl, board.id, { title: 'Second', column: 'todo' });
    const third = await newCard(baseUrl, board.id, { title: 'Third', column: 'todo' });
    const route = `/v1/boards/${board.id}/cards`;

    await json(
      call(baseUrl, 'POST', `${route}/${third.id}/move`, { column: 'todo', position: 0 }),
      200,
    );
    await json(
      call(baseUrl, 'POST', `${route}/${first.id}/move`, { column: 'done', position: 5 }),
      200,
    );
    const after = await readBoard(baseUrl, board.id);
    const todo = after.cards.filter((card) => card.column === 'todo');
    expect(todo.map((card) => [card.title, card.position])).toEqual([
      ['Third', 0],
      ['Second', 1],
    ]);
    expect(after.cards.find((card) => card.id === first.id)?.position).toBe(0);
    expect(
      await errorCode(
        call(baseUrl, 'POST', `${route}/${second.id}/move`, { column: 'running', position: 0 }),
        400,
      ),
    ).toBe('invalid_card');
  });

  it('tags a card, replaces its tags, and refuses too many or the same twice', async () => {
    const { baseUrl } = await start();
    const board = await newBoard(baseUrl);
    const card = await newCard(baseUrl, board.id, { title: 'Logo', tags: [' Idea ', 'v2'] });
    expect(card.tags).toEqual(['Idea', 'v2']);
    const route = `/v1/boards/${board.id}/cards/${card.id}`;
    for (const tags of [['a', 'b', 'c', 'd'], ['a', 'A'], [''], ['x'.repeat(25)], 'ready']) {
      expect(await errorCode(call(baseUrl, 'PATCH', route, { tags }), 400)).toBe('invalid_card');
    }
    const kept = await json<BoardCard>(call(baseUrl, 'PATCH', route, { title: 'Mark' }), 200);
    expect(kept.tags).toEqual(['Idea', 'v2']);
    const cleared = await json<BoardCard>(call(baseUrl, 'PATCH', route, { tags: [] }), 200);
    expect(cleared.tags).toEqual([]);
    expect((await newCard(baseUrl, board.id, { title: 'Plain' })).tags).toEqual([]);
  });

  it('counts a blocked card, and a wave never starts it', async () => {
    const { baseUrl } = await start();
    const board = await newBoard(baseUrl, { autoRun: true });
    const card = await newCard(baseUrl, board.id, {
      title: 'Domain',
      column: 'todo',
      golemId: builder,
    });
    await json(
      call(baseUrl, 'POST', `/v1/boards/${board.id}/cards/${card.id}/move`, {
        column: 'blocked',
        position: 0,
      }),
      200,
    );
    const wave = await json<{ started: string[] }>(
      call(baseUrl, 'POST', `/v1/boards/${board.id}/run`, {}),
      200,
    );
    expect(wave.started).toEqual([]);
    const after = await readBoard(baseUrl, board.id);
    expect(after.cards[0]).toMatchObject({ column: 'blocked', runCount: 0 });
    const list = await json<{ boards: Board[] }>(call(baseUrl, 'GET', '/v1/boards'), 200);
    expect(list.boards).toHaveLength(1);
    for (const sent of [after, ...list.boards]) {
      expect(sent.blockedCount).toBe(1);
      expect(sent.counts).not.toHaveProperty('blocked');
    }
  });

  it('drops a deleted card from the cards that depended on it', async () => {
    const { baseUrl } = await start();
    const board = await newBoard(baseUrl);
    const schema = await newCard(baseUrl, board.id, { title: 'Schema' });
    const auth = await newCard(baseUrl, board.id, { title: 'Auth', dependsOn: [schema.id] });

    expect(
      (await call(baseUrl, 'DELETE', `/v1/boards/${board.id}/cards/${schema.id}`)).status,
    ).toBe(204);
    const after = await readBoard(baseUrl, board.id);
    expect(after.cards.find((card) => card.id === auth.id)?.dependsOn).toEqual([]);
  });

  it('leaves the cards of a deleted golem without a golem', async () => {
    const { baseUrl, store } = await start();
    const board = await newBoard(baseUrl);
    const card = await newCard(baseUrl, board.id, { title: 'Tests', golemId: tester });

    expect(store.deleteBot(tester)).not.toBeNull();
    expect(store.getCard(board.id, card.id)?.golemId).toBeNull();
  });

  it('keeps boards from a member, whatever the member may do with golems', async () => {
    const { baseUrl } = await start();
    const member = await json<Member>(call(baseUrl, 'POST', '/v1/members', { name: 'Ana' }), 201);
    await json(
      call(baseUrl, 'PATCH', `/v1/members/${member.id}`, {
        permissions: ['golems.chat', 'golems.configure'],
        golemIds: [builder],
        acknowledgeHostAccess: true,
      }),
      200,
    );
    const { code } = await json<{ code: string }>(
      call(baseUrl, 'POST', `/v1/members/${member.id}/pairing`, { name: 'Phone', platform: 'ios' }),
      201,
    );
    const { token } = await json<{ token: string }>(
      fetch(`${baseUrl}/v1/pairing/redeem`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code }),
      }),
      201,
    );
    expect((await call(baseUrl, 'GET', '/v1/boards', undefined, token)).status).toBe(403);
    expect((await call(baseUrl, 'POST', '/v1/boards', { name: 'Mine' }, token)).status).toBe(403);

    const board = await newBoard(baseUrl);
    expect(
      await errorCode(
        call(baseUrl, 'POST', `/v1/boards/${board.id}/cards`, { title: 'X', golemId: builder }),
        400,
      ),
    ).toBe('sealed_golem');
  });

  it('never runs a card on a golem shared after the card was given to it', async () => {
    const { baseUrl, store } = await start();
    const board = await newBoard(baseUrl);
    const card = await newCard(baseUrl, board.id, { title: 'Docs', golemId: builder });
    const member = store.createMember({
      id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      name: 'Ana',
      createdAt,
    });
    store.updateMember(member.id, { golemIds: [builder] });

    expect(
      await errorCode(
        call(baseUrl, 'POST', `/v1/boards/${board.id}/cards/${card.id}/run`, {}),
        409,
      ),
    ).toBe('sealed_golem');
    expect(store.getCard(board.id, card.id)?.column).toBe('backlog');
    expect(
      await errorCode(
        call(baseUrl, 'PATCH', `/v1/boards/${board.id}/cards/${card.id}`, { golemId: builder }),
        400,
      ),
    ).toBe('sealed_golem');
    await newCard(baseUrl, board.id, { title: 'Ready', column: 'todo', golemId: tester });
    await json(
      call(baseUrl, 'POST', `/v1/boards/${board.id}/cards/${card.id}/move`, {
        column: 'todo',
        position: 0,
      }),
      200,
    );
    const wave = await json<{ started: string[] }>(
      call(baseUrl, 'POST', `/v1/boards/${board.id}/run`, {}),
      200,
    );
    expect(wave.started).toHaveLength(1);
    expect(store.getCard(board.id, card.id)?.column).toBe('todo');
  });
});

describe('a board default golem', () => {
  it('stores it with the board, clears it, and lists it', async () => {
    const { baseUrl } = await start();
    const board = await newBoard(baseUrl, { defaultGolemId: builder });
    expect(board.defaultGolemId).toBe(builder);
    expect((await readBoard(baseUrl, board.id)).defaultGolemId).toBe(builder);
    const list = await json<{ boards: Board[] }>(call(baseUrl, 'GET', '/v1/boards'), 200);
    expect(list.boards[0]?.defaultGolemId).toBe(builder);

    const renamed = await json<Board>(
      call(baseUrl, 'PATCH', `/v1/boards/${board.id}`, { name: 'Store' }),
      200,
    );
    expect(renamed.defaultGolemId).toBe(builder);
    const switched = await json<Board>(
      call(baseUrl, 'PATCH', `/v1/boards/${board.id}`, { defaultGolemId: tester }),
      200,
    );
    expect(switched.defaultGolemId).toBe(tester);
    const cleared = await json<Board>(
      call(baseUrl, 'PATCH', `/v1/boards/${board.id}`, { defaultGolemId: null }),
      200,
    );
    expect(cleared.defaultGolemId).toBeNull();
    expect((await newBoard(baseUrl)).defaultGolemId).toBeNull();
  });

  it('gives a new card the default unless the card names a golem or none', async () => {
    const { baseUrl } = await start();
    const board = await newBoard(baseUrl, { defaultGolemId: builder });

    expect((await newCard(baseUrl, board.id, { title: 'Plain' })).golemId).toBe(builder);
    expect((await newCard(baseUrl, board.id, { title: 'Picked', golemId: tester })).golemId).toBe(
      tester,
    );
    expect((await newCard(baseUrl, board.id, { title: 'None', golemId: null })).golemId).toBeNull();
  });

  it('leaves the cards already on the board as they are when the default changes', async () => {
    const { baseUrl } = await start();
    const board = await newBoard(baseUrl);
    const before = await newCard(baseUrl, board.id, { title: 'Before' });
    await json(call(baseUrl, 'PATCH', `/v1/boards/${board.id}`, { defaultGolemId: tester }), 200);

    const cards = (await readBoard(baseUrl, board.id)).cards;
    expect(cards.find((card) => card.id === before.id)?.golemId).toBeNull();
    expect((await newCard(baseUrl, board.id, { title: 'After' })).golemId).toBe(tester);
  });

  it('refuses an unknown golem or one shared with a member as the default', async () => {
    const { baseUrl, store } = await start();
    const board = await newBoard(baseUrl);
    expect(
      await errorCode(
        call(baseUrl, 'PATCH', `/v1/boards/${board.id}`, { defaultGolemId: 'nobody' }),
        400,
      ),
    ).toBe('unknown_golem');
    expect(
      await errorCode(call(baseUrl, 'POST', '/v1/boards', { name: 'X', defaultGolemId: 'n' }), 400),
    ).toBe('unknown_golem');
    store.createMember({ id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', name: 'Ana', createdAt });
    store.updateMember('aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', { golemIds: [builder] });
    expect(
      await errorCode(
        call(baseUrl, 'PATCH', `/v1/boards/${board.id}`, { defaultGolemId: builder }),
        400,
      ),
    ).toBe('sealed_golem');
    expect((await readBoard(baseUrl, board.id)).defaultGolemId).toBeNull();
  });

  it('creates a card with no golem once the default is shared with a member', async () => {
    const { baseUrl, store } = await start();
    const board = await newBoard(baseUrl, { defaultGolemId: builder });
    store.createMember({ id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', name: 'Ana', createdAt });
    store.updateMember('aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', { golemIds: [builder] });

    expect((await newCard(baseUrl, board.id, { title: 'Docs' })).golemId).toBeNull();
  });

  it('saves the other fields while the default is shared, and refuses a new sealed default', async () => {
    const { baseUrl, store } = await start();
    const board = await newBoard(baseUrl, { defaultGolemId: builder });
    store.createMember({ id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', name: 'Ana', createdAt });
    store.updateMember('aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', { golemIds: [builder, tester] });

    const saved = await call(baseUrl, 'PATCH', `/v1/boards/${board.id}`, {
      name: 'Store',
      description: 'Front and back',
      context: 'Repo at ~/store',
      defaultGolemId: builder,
    });
    expect(saved.status).toBe(200);
    expect(await readBoard(baseUrl, board.id)).toMatchObject({
      name: 'Store',
      description: 'Front and back',
      context: 'Repo at ~/store',
      defaultGolemId: builder,
    });
    const without = await call(baseUrl, 'PATCH', `/v1/boards/${board.id}`, { name: 'Shop' });
    expect(without.status).toBe(200);

    expect(
      await errorCode(
        call(baseUrl, 'PATCH', `/v1/boards/${board.id}`, { defaultGolemId: tester }),
        400,
      ),
    ).toBe('sealed_golem');
    expect((await readBoard(baseUrl, board.id)).defaultGolemId).toBe(builder);
  });

  it('drops the default with its golem and tells the board', async () => {
    const { baseUrl, store } = await start();
    const board = await newBoard(baseUrl, { defaultGolemId: tester });
    const owner = await streamText(
      baseUrl,
      gatewayToken,
      (text) => text.includes('board.changed'),
      async () => {
        store.deleteBot(tester);
      },
    );
    expect(owner).toContain(`"boardId":"${board.id}"`);
    expect((await readBoard(baseUrl, board.id)).defaultGolemId).toBeNull();
    expect((await newCard(baseUrl, board.id, { title: 'Later' })).golemId).toBeNull();
  });
});

describe('live board events', () => {
  it('tells the owner a board changed, and never a member', async () => {
    const { baseUrl } = await start();
    const token = await memberToken(baseUrl, [tester]);
    let boardId = '';
    const owner = await streamText(
      baseUrl,
      gatewayToken,
      (text) => text.includes('board.changed'),
      async () => {
        boardId = (await newBoard(baseUrl)).id;
      },
    );
    expect(owner).toContain(`{"type":"board.changed","boardId":"${boardId}"}`);

    const member = await streamText(
      baseUrl,
      token,
      () => false,
      async () => {
        await call(baseUrl, 'PATCH', `/v1/boards/${boardId}`, { name: 'Renamed' });
      },
    );
    expect(member).not.toContain('board.changed');
  });

  it('tells the boards of a deleted golem', async () => {
    const { baseUrl, store } = await start();
    const board = await newBoard(baseUrl);
    await newCard(baseUrl, board.id, { title: 'Tests', golemId: tester });
    const owner = await streamText(
      baseUrl,
      gatewayToken,
      (text) => text.includes('board.changed'),
      async () => {
        store.deleteBot(tester);
      },
    );
    expect(owner).toContain(`"boardId":"${board.id}"`);
  });
});

describe('running cards', () => {
  it('keeps a running card and its board as they are, and stops it on request', async () => {
    const { baseUrl } = await start(holdingProvider);
    const board = await newBoard(baseUrl);
    const card = await newCard(baseUrl, board.id, { title: 'Schema', golemId: builder });
    const route = `/v1/boards/${board.id}/cards/${card.id}`;
    expect(await errorCode(call(baseUrl, 'POST', `${route}/stop`, {}), 409)).toBe(
      'card_not_running',
    );
    await json(call(baseUrl, 'POST', `${route}/run`, {}), 202);

    expect(await errorCode(call(baseUrl, 'PATCH', route, { title: 'X' }), 409)).toBe(
      'card_running',
    );
    expect(
      await errorCode(call(baseUrl, 'POST', `${route}/move`, { column: 'done', position: 0 }), 409),
    ).toBe('card_running');
    expect(await errorCode(call(baseUrl, 'DELETE', route), 409)).toBe('card_running');
    expect(await errorCode(call(baseUrl, 'DELETE', `/v1/boards/${board.id}`), 409)).toBe(
      'card_running',
    );

    expect((await call(baseUrl, 'POST', `${route}/stop`, {})).status).toBe(202);
    const after = await until(
      () => readBoard(baseUrl, board.id),
      (read) => read.cards[0]?.column === 'failed',
    );
    expect(after.cards[0]?.lastRun?.error).toBe('Stopped by you');
  });

  it('keeps no report of a golem shared with a member during the run, and starts nothing after it', async () => {
    const gated = gatedProvider();
    const { baseUrl, store } = await start(gated.provider);
    const board = await newBoard(baseUrl, { autoRun: true });
    const card = await newCard(baseUrl, board.id, {
      title: 'Schema',
      column: 'todo',
      golemId: builder,
    });
    const next = await newCard(baseUrl, board.id, {
      title: 'Auth',
      column: 'todo',
      golemId: tester,
      dependsOn: [card.id],
    });
    await json(call(baseUrl, 'POST', `/v1/boards/${board.id}/cards/${card.id}/run`, {}), 202);
    const member = store.createMember({
      id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      name: 'Ana',
      createdAt,
    });
    store.updateMember(member.id, { golemIds: [builder] });
    gated.release();

    const after = await until(
      () => readBoard(baseUrl, board.id),
      (read) => read.cards.find((entry) => entry.id === card.id)?.column === 'failed',
    );
    const failed = after.cards.find((entry) => entry.id === card.id);
    expect(failed?.lastRun?.result).toBeNull();
    expect(failed?.lastRun?.error).toContain('shared with a member');
    expect(after.cards.find((entry) => entry.id === next.id)?.column).toBe('todo');
  });

  it('leaves the golem of a failed card out of the next auto-run wave', async () => {
    const failing: ModelProvider = {
      id: 'echo',
      async *complete(turn: ModelTurn): AsyncIterable<string> {
        if (turn.botId === builder) {
          throw new Error('signed out');
        }
        yield 'Done.';
      },
    };
    const { baseUrl } = await start(failing);
    const board = await newBoard(baseUrl, { autoRun: true });
    const broken = await newCard(baseUrl, board.id, {
      title: 'Broken',
      column: 'todo',
      golemId: builder,
    });
    const same = await newCard(baseUrl, board.id, {
      title: 'Same golem',
      column: 'todo',
      golemId: builder,
    });
    await json(call(baseUrl, 'POST', `/v1/boards/${board.id}/cards/${broken.id}/run`, {}), 202);
    const after = await until(
      () => readBoard(baseUrl, board.id),
      (read) => read.cards.find((entry) => entry.id === broken.id)?.column === 'failed',
    );
    expect(after.cards.find((entry) => entry.id === same.id)?.column).toBe('todo');
  }, 15_000);

  it('starts the next card of a golem whose last card failed', async () => {
    const { baseUrl, store } = await start();
    const board = await newBoard(baseUrl, { autoRun: true });
    const broken = await newCard(baseUrl, board.id, {
      title: 'Broken',
      column: 'todo',
      golemId: builder,
    });
    const after = await newCard(baseUrl, board.id, {
      title: 'After',
      column: 'todo',
      golemId: builder,
    });
    store.startCardRun(board.id, broken.id, createdAt);
    store.finishCardRun(
      broken.id,
      { column: 'failed', result: null, error: 'boom', assistantMessageId: null },
      createdAt,
    );
    await json(call(baseUrl, 'POST', `/v1/boards/${board.id}/run`, {}), 200);
    const done = await until(
      () => readBoard(baseUrl, board.id),
      (read) => read.cards.find((entry) => entry.id === after.id)?.column === 'done',
    );
    expect(done.cards.find((entry) => entry.id === broken.id)?.column).toBe('failed');
  });

  it('refuses a card with no golem and one whose dependency is not done', async () => {
    const { baseUrl } = await start();
    const board = await newBoard(baseUrl);
    const schema = await newCard(baseUrl, board.id, { title: 'Schema' });
    const auth = await newCard(baseUrl, board.id, {
      title: 'Auth',
      golemId: builder,
      dependsOn: [schema.id],
    });
    const route = `/v1/boards/${board.id}/cards`;

    expect(await errorCode(call(baseUrl, 'POST', `${route}/${schema.id}/run`, {}), 409)).toBe(
      'card_unassigned',
    );
    expect(await errorCode(call(baseUrl, 'POST', `${route}/${auth.id}/run`, {}), 409)).toBe(
      'card_blocked',
    );
  });

  it("runs a card as a fresh turn of its golem and puts the golem's report up for review", async () => {
    const { baseUrl, store } = await start();
    const board = await newBoard(baseUrl);
    const schema = await newCard(baseUrl, board.id, {
      title: 'Schema',
      description: 'Write the first migration',
      golemId: builder,
    });

    const started = await json<BoardCard>(
      call(baseUrl, 'POST', `/v1/boards/${board.id}/cards/${schema.id}/run`, {}),
      202,
    );
    expect([started.column, started.runCount]).toEqual(['running', 1]);

    const after = await until(
      () => readBoard(baseUrl, board.id),
      (read) => read.cards[0]?.column !== 'running',
    );
    const card = after.cards[0];
    expect(card?.column).toBe('review');
    expect(card?.lastRun?.result).toContain('Write the first migration');
    const chat = store.listMessages(builder) ?? [];
    expect(chat.map((message) => [message.role, message.origin ?? null])).toEqual([
      ['user', 'routine'],
      ['assistant', null],
    ]);
    expect(chat[0]?.content).toContain('Project context:\nRepo at ~/shop');
    expect(card?.lastRun?.assistantMessageId).toBe(chat[1]?.id);
  });

  it('sends the previous answer and the feedback when the owner asks for changes', async () => {
    const { baseUrl, store } = await start();
    const board = await newBoard(baseUrl);
    const card = await newCard(baseUrl, board.id, { title: 'Docs', golemId: builder });
    const run = `/v1/boards/${board.id}/cards/${card.id}/run`;
    await json(call(baseUrl, 'POST', run, {}), 202);
    await until(
      () => readBoard(baseUrl, board.id),
      (read) => read.cards[0]?.column === 'review',
    );

    await json(call(baseUrl, 'POST', run, { feedback: 'Add the API section' }), 202);
    const after = await until(
      () => readBoard(baseUrl, board.id),
      (read) => read.cards[0]?.column === 'review' && read.cards[0].runCount === 2,
    );
    expect(after.cards[0]?.runCount).toBe(2);
    const prompts = (store.listMessages(builder) ?? []).filter(
      (message) => message.role === 'user',
    );
    expect(prompts[1]?.content).toContain('Your previous answer on this card:');
    expect(prompts[1]?.content).toContain('The owner asks for changes:\nAdd the API section');
  });

  it('runs another card on a golem that is already running one', async () => {
    const { baseUrl } = await start(holdingProvider);
    const board = await newBoard(baseUrl);
    const first = await newCard(baseUrl, board.id, { title: 'First', golemId: builder });
    const second = await newCard(baseUrl, board.id, { title: 'Second', golemId: builder });
    const firstRun = `/v1/boards/${board.id}/cards/${first.id}/run`;
    const secondRun = `/v1/boards/${board.id}/cards/${second.id}/run`;
    await json(call(baseUrl, 'POST', firstRun, {}), 202);
    await until(
      () => readBoard(baseUrl, board.id),
      (read) => read.cards.find((entry) => entry.id === first.id)?.column === 'running',
    );

    await json(call(baseUrl, 'POST', secondRun, {}), 202);
    const running = await until(
      () => readBoard(baseUrl, board.id),
      (read) => read.counts.running === 2,
    );
    expect(
      running.cards
        .filter((entry) => entry.column === 'running')
        .map((entry) => entry.id)
        .toSorted(),
    ).toEqual([first.id, second.id].toSorted());

    await call(baseUrl, 'POST', `/v1/boards/${board.id}/cards/${first.id}/stop`, {});
    await call(baseUrl, 'POST', `/v1/boards/${board.id}/cards/${second.id}/stop`, {});
    const stopped = await until(
      () => readBoard(baseUrl, board.id),
      (read) => read.cards.every((entry) => entry.column === 'failed'),
    );
    expect(stopped.cards.map((entry) => entry.lastRun?.error)).toEqual([
      'Stopped by you',
      'Stopped by you',
    ]);
  }, 15_000);

  it('starts every ready card of one golem in a wave', async () => {
    const { baseUrl } = await start(holdingProvider);
    const board = await newBoard(baseUrl);
    const first = await newCard(baseUrl, board.id, {
      title: 'First',
      column: 'todo',
      golemId: builder,
    });
    const second = await newCard(baseUrl, board.id, {
      title: 'Second',
      column: 'todo',
      golemId: builder,
    });
    const wave = await json<{ started: string[] }>(
      call(baseUrl, 'POST', `/v1/boards/${board.id}/run`, {}),
      200,
    );
    expect(wave.started.toSorted()).toEqual([first.id, second.id].toSorted());

    const running = await until(
      () => readBoard(baseUrl, board.id),
      (read) => read.counts.running === 2,
    );
    expect(running.counts.running).toBe(2);
    for (const card of [first, second]) {
      await call(baseUrl, 'POST', `/v1/boards/${board.id}/cards/${card.id}/stop`, {});
    }
  }, 15_000);

  it('runs the board in waves on auto-run until every card is done', async () => {
    const { baseUrl } = await start();
    const board = await newBoard(baseUrl, { autoRun: true });
    const schema = await newCard(baseUrl, board.id, {
      title: 'Schema',
      column: 'todo',
      golemId: builder,
    });
    const tests = await newCard(baseUrl, board.id, {
      title: 'Tests',
      column: 'todo',
      golemId: tester,
    });
    await newCard(baseUrl, board.id, {
      title: 'Auth',
      column: 'todo',
      golemId: builder,
      dependsOn: [schema.id, tests.id],
    });

    const wave = await json<{ started: string[] }>(
      call(baseUrl, 'POST', `/v1/boards/${board.id}/run`, {}),
      200,
    );
    expect(wave.started.toSorted()).toEqual([schema.id, tests.id].toSorted());
    const after = await until(
      () => readBoard(baseUrl, board.id),
      (read) => read.cards.every((card) => card.column === 'done'),
    );
    expect(after.cards.map((card) => card.runCount)).toEqual([1, 1, 1]);
    expect(after.counts.done).toBe(3);
  });

  it.each([true, false])(
    'starts the next cards after a manual Done only on auto-run: %s',
    async (autoRun) => {
      const { baseUrl } = await start();
      const board = await newBoard(baseUrl, { autoRun });
      const schema = await newCard(baseUrl, board.id, { title: 'Schema', column: 'todo' });
      await newCard(baseUrl, board.id, {
        title: 'Auth',
        column: 'todo',
        golemId: builder,
        dependsOn: [schema.id],
      });
      await newCard(baseUrl, board.id, { title: 'Docs', column: 'todo', golemId: builder });
      const notes = await newCard(baseUrl, board.id, { title: 'Notes', column: 'todo' });
      const finish = (card: BoardCard) =>
        json(
          call(baseUrl, 'POST', `/v1/boards/${board.id}/cards/${card.id}/move`, {
            column: 'done',
            position: 0,
          }),
          200,
        );
      const read = async (title: string) =>
        (await readBoard(baseUrl, board.id)).cards.find((card) => card.title === title);
      await finish(notes);
      expect((await read('Docs'))?.runCount).toBe(0);
      await finish(schema);
      if (autoRun) {
        await until(
          () => read('Auth'),
          (card) => card?.column === 'done',
        );
      }
      expect((await read('Auth'))?.runCount).toBe(autoRun ? 1 : 0);
    },
  );

  it('starts only the cards that waited on a linked card the owner closes', async () => {
    const { provider, release } = gatedProvider();
    const { baseUrl } = await start(provider);
    const board = await newBoard(baseUrl, { autoRun: true });
    const linked = await newCard(baseUrl, board.id, {
      title: 'https://github.com/acme/shop/pull/12',
      column: 'todo',
    });
    await newCard(baseUrl, board.id, {
      title: 'Auth',
      column: 'todo',
      golemId: builder,
      dependsOn: [linked.id],
    });
    await newCard(baseUrl, board.id, { title: 'Docs', column: 'todo', golemId: builder });
    const { column, updatedAt, runCount, pullRequests } = linked;
    await json(
      call(baseUrl, 'POST', `/v1/boards/${board.id}/cards/${linked.id}/move`, {
        column: 'done',
        position: 0,
        mergeCheck: { column, updatedAt, runCount, pullRequests, force: true },
      }),
      200,
    );
    const cards = (await readBoard(baseUrl, board.id)).cards;
    const columns = cards.map((card) => [card.title, card.column]);
    release();
    expect(Object.fromEntries(columns)).toMatchObject({ Auth: 'running', Docs: 'todo' });
  });

  it('marks a run the gateway stopped in the middle of as failed', async () => {
    const { baseUrl, store } = await start();
    const board = await newBoard(baseUrl);
    const card = await newCard(baseUrl, board.id, { title: 'Schema', golemId: builder });
    store.startCardRun(board.id, card.id, createdAt);

    expect(store.failInterruptedRuns(createdAt)).toBe(1);
    const after = store.getCard(board.id, card.id);
    expect([after?.column, after?.lastRun?.error]).toEqual([
      'failed',
      'The gateway stopped during the run.',
    ]);
  });

  it('archives a card off the board, keeps it browsable, and restores it', async () => {
    const { baseUrl } = await start();
    const board = await newBoard(baseUrl);
    const schema = await newCard(baseUrl, board.id, { title: 'Schema', column: 'todo' });
    await newCard(baseUrl, board.id, {
      title: 'Auth',
      column: 'todo',
      dependsOn: [schema.id],
    });

    const archived = await json<BoardCard>(
      call(baseUrl, 'POST', `/v1/boards/${board.id}/cards/${schema.id}/archive`, {}),
      200,
    );
    expect(archived.archivedAt).not.toBeNull();

    const after = await readBoard(baseUrl, board.id);
    expect(after.cards.map((card) => card.title)).toEqual(['Auth']);
    expect([after.counts.todo, after.counts.backlog]).toEqual([1, 0]);
    expect(after.cards[0]?.dependsOn).toEqual([]);

    const archive = await json<{ cards: BoardCard[] }>(
      call(baseUrl, 'GET', `/v1/boards/${board.id}/archive`),
      200,
    );
    expect(archive.cards.map((card) => [card.title, card.archivedAt === null])).toEqual([
      ['Schema', false],
    ]);

    const restored = await json<BoardCard>(
      call(baseUrl, 'POST', `/v1/boards/${board.id}/cards/${schema.id}/restore`, {}),
      200,
    );
    expect([restored.archivedAt, restored.column, restored.position]).toEqual([null, 'todo', 1]);
    expect((await readBoard(baseUrl, board.id)).cards).toHaveLength(2);

    const from = encodeURIComponent('2026-11-25T00:00:00.000Z');
    const to = encodeURIComponent('2026-11-26T00:00:00.000Z');
    const journal = await json<{ events: { kind: string; cardTitle: string }[] }>(
      call(baseUrl, 'GET', `/v1/boards/activity?from=${from}&to=${to}`),
      200,
    );
    expect(journal.events.map((event) => event.kind)).toEqual([
      'created',
      'created',
      'archived',
      'restored',
    ]);
    expect(journal.events.filter((event) => event.kind === 'archived')[0]?.cardTitle).toBe(
      'Schema',
    );

    expect(
      await errorCode(call(baseUrl, 'GET', '/v1/boards/activity?from=nope&to=then'), 400),
    ).toBe('invalid_range');
  });
});

const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);

function upload(
  baseUrl: string,
  boardId: string,
  cardId: string,
  name: string,
  type: string,
  bytes: Buffer,
): Promise<Response> {
  return fetch(
    `${baseUrl}/v1/boards/${boardId}/cards/${cardId}/attachments?name=${encodeURIComponent(name)}`,
    {
      method: 'POST',
      headers: { authorization: `Bearer ${gatewayToken}`, 'content-type': type },
      body: new Uint8Array(bytes),
    },
  );
}

function storedFiles(root: string, card: BoardCard): string[] {
  return card.attachments.map((file) => path.join(root, `${file.id}.${file.token}`));
}

describe('card files', () => {
  it('puts a photo and a file on a card, serves them by token, and takes one off', async () => {
    const { baseUrl, attachments } = await start();
    const board = await newBoard(baseUrl);
    const card = await newCard(baseUrl, board.id, { title: 'Logo' });

    const withPhoto = await json<BoardCard>(
      upload(baseUrl, board.id, card.id, 'sketch.png', 'image/png', png),
      201,
    );
    const withFile = await json<BoardCard>(
      upload(baseUrl, board.id, card.id, 'brief.pdf', 'application/pdf', Buffer.from('%PDF-1.7')),
      201,
    );
    expect(withPhoto.attachments.map((file) => [file.name, file.mime, file.size])).toEqual([
      ['sketch.png', 'image/png', png.length],
    ]);
    expect(withFile.attachments.map((file) => [file.name, file.mime])).toEqual([
      ['sketch.png', 'image/png'],
      ['brief.pdf', 'application/pdf'],
    ]);
    const [photo, brief] = withFile.attachments;
    if (photo === undefined || brief === undefined) {
      throw new Error('no files');
    }

    const image = await fetch(`${baseUrl}/v1/attachments/${photo.id}?token=${photo.token}`);
    expect([image.status, image.headers.get('content-type')]).toEqual([200, 'image/png']);
    const document = await fetch(`${baseUrl}/v1/attachments/${brief.id}?token=${brief.token}`);
    expect(document.headers.get('content-type')).toBe('application/pdf');
    expect(document.headers.get('content-disposition')).toMatch(/^inline; filename="brief.pdf"/);
    expect(readFileSync(path.join(attachments, `${photo.id}.${photo.token}.open.png`))).toEqual(
      png,
    );

    const left = await json<BoardCard>(
      call(baseUrl, 'DELETE', `/v1/boards/${board.id}/cards/${card.id}/attachments/${photo.id}`),
      200,
    );
    expect(left.attachments.map((file) => file.name)).toEqual(['brief.pdf']);
    expect(existsSync(path.join(attachments, `${photo.id}.${photo.token}`))).toBe(false);
    expect(existsSync(path.join(attachments, `${photo.id}.${photo.token}.open.png`))).toBe(false);
    expect(
      await errorCode(
        call(baseUrl, 'DELETE', `/v1/boards/${board.id}/cards/${card.id}/attachments/${photo.id}`),
        404,
      ),
    ).toBe('attachment_not_found');

    const journal = await json<{ events: { kind: string; detail: string | null }[] }>(
      call(
        baseUrl,
        'GET',
        `/v1/boards/activity?from=${encodeURIComponent('2026-11-25T00:00:00.000Z')}&to=${encodeURIComponent('2026-11-26T00:00:00.000Z')}`,
      ),
      200,
    );
    expect(journal.events.map((event) => event.detail)).toContain('attached sketch.png');
  });

  it('refuses a fourth file, an empty one, a large one, and a picture that is not one', async () => {
    const { baseUrl } = await start();
    const board = await newBoard(baseUrl);
    const card = await newCard(baseUrl, board.id, { title: 'Logo' });
    for (const name of ['a.png', 'b.png', 'c.png']) {
      await json(upload(baseUrl, board.id, card.id, name, 'image/png', png), 201);
    }
    expect(
      await errorCode(upload(baseUrl, board.id, card.id, 'd.png', 'image/png', png), 409),
    ).toBe('attachment_limit');

    const other = await newCard(baseUrl, board.id, { title: 'Copy' });
    expect(
      await errorCode(
        upload(baseUrl, board.id, other.id, 'empty.txt', 'text/plain', Buffer.alloc(0)),
        400,
      ),
    ).toBe('invalid_attachment');
    expect(
      await errorCode(
        upload(
          baseUrl,
          board.id,
          other.id,
          'big.bin',
          'application/zip',
          Buffer.alloc(51 * 1024 * 1024),
        ),
        413,
      ),
    ).toBe('attachment_too_large');
    const video = await json<BoardCard>(
      upload(
        baseUrl,
        board.id,
        other.id,
        'demo.mp4',
        'video/mp4',
        Buffer.alloc(49 * 1024 * 1024, 1),
      ),
      201,
    );
    expect(video.attachments[0]?.size).toBe(49 * 1024 * 1024);
    const fake = await json<BoardCard>(
      upload(baseUrl, board.id, other.id, 'fake.png', 'image/png', Buffer.from('<html>')),
      201,
    );
    expect(fake.attachments.at(-1)?.mime).toBe('application/octet-stream');
    expect(await errorCode(upload(baseUrl, board.id, 'nope', 'a.png', 'image/png', png), 404)).toBe(
      'card_not_found',
    );
  });

  it('refuses a file on a running card', async () => {
    const { baseUrl } = await start(holdingProvider);
    const board = await newBoard(baseUrl);
    const card = await newCard(baseUrl, board.id, { title: 'Run', golemId: builder });
    await json(call(baseUrl, 'POST', `/v1/boards/${board.id}/cards/${card.id}/run`, {}), 202);
    expect(
      await errorCode(upload(baseUrl, board.id, card.id, 'a.png', 'image/png', png), 409),
    ).toBe('card_running');
    await json(call(baseUrl, 'POST', `/v1/boards/${board.id}/cards/${card.id}/stop`, {}), 202);
  });

  it('deletes the files with their card or board, and an archived card keeps its own', async () => {
    const { baseUrl, attachments } = await start();
    const board = await newBoard(baseUrl);
    const gone = await newCard(baseUrl, board.id, { title: 'Gone' });
    const kept = await newCard(baseUrl, board.id, { title: 'Kept' });
    const goneCard = await json<BoardCard>(
      upload(baseUrl, board.id, gone.id, 'a.png', 'image/png', png),
      201,
    );
    const keptCard = await json<BoardCard>(
      upload(baseUrl, board.id, kept.id, 'b.png', 'image/png', png),
      201,
    );

    await call(baseUrl, 'DELETE', `/v1/boards/${board.id}/cards/${gone.id}`);
    expect(storedFiles(attachments, goneCard).map(existsSync)).toEqual([false]);

    const archived = await json<BoardCard>(
      call(baseUrl, 'POST', `/v1/boards/${board.id}/cards/${kept.id}/archive`, {}),
      200,
    );
    expect(archived.attachments).toHaveLength(1);
    expect(storedFiles(attachments, keptCard).map(existsSync)).toEqual([true]);

    const deleted = await call(baseUrl, 'DELETE', `/v1/boards/${board.id}`);
    expect(deleted.status).toBe(204);
    expect(storedFiles(attachments, keptCard).map(existsSync)).toEqual([false]);
  });

  it("lists each file's path on the host in the card's prompt", async () => {
    const { baseUrl, store, attachments } = await start();
    const board = await newBoard(baseUrl);
    const card = await newCard(baseUrl, board.id, { title: 'Logo', golemId: builder });
    const withPhoto = await json<BoardCard>(
      upload(baseUrl, board.id, card.id, 'sketch.png', 'image/png', png),
      201,
    );
    const photo = withPhoto.attachments[0];
    await json(call(baseUrl, 'POST', `/v1/boards/${board.id}/cards/${card.id}/run`, {}), 202);
    await until(
      () => readBoard(baseUrl, board.id),
      (read) => read.cards[0]?.column === 'review',
    );
    const prompt = store.listMessages(builder)?.[0]?.content ?? '';
    expect(prompt).toContain('The owner attached a file to this card.');
    expect(prompt).toContain(
      `- sketch.png (image/png, 12 B): ${path.join(attachments, `${photo?.id}.${photo?.token}.open.png`)}`,
    );
  });
});

function steeringAgent(): {
  provider: ModelProvider;
  heard: string[];
  running: () => boolean;
  finish: () => void;
} {
  const heard: string[] = [];
  let running = false;
  let finish = (): void => undefined;
  const finished = new Promise<void>((resolve) => (finish = resolve));
  const provider: ModelProvider = {
    id: 'echo',
    async *complete(turn: ModelTurn): AsyncIterable<string> {
      const steered: string[] = [];
      let wake = (): void => undefined;
      if (turn.steering !== undefined) {
        turn.steering.send = (text) => {
          heard.push(text);
          steered.push(text);
          wake();
          return Promise.resolve(true);
        };
      }
      try {
        yield 'Working.';
        running = true;
        let ended = false;
        void finished.then(() => {
          ended = true;
          wake();
        });
        const stopped = new Promise<void>((resolve) =>
          turn.signal?.addEventListener('abort', () => resolve(), { once: true }),
        );
        while (!ended && turn.signal?.aborted !== true) {
          if (steered.shift() !== undefined) {
            yield ' Noted.';
            continue;
          }
          await Promise.race([new Promise<void>((resolve) => (wake = resolve)), stopped]);
        }
        if (turn.signal?.aborted === true) {
          throw new Error('aborted');
        }
        yield ' Done.';
      } finally {
        running = false;
        if (turn.steering !== undefined) {
          turn.steering.send = null;
        }
      }
    },
  };
  return { provider, heard, running: () => running, finish: () => finish() };
}

describe('a message to a running card', () => {
  async function untilTrue(check: () => boolean): Promise<void> {
    await until(
      () => Promise.resolve(check()),
      (value) => value,
    );
  }

  it('reaches the running turn and leaves one plain user row, never a chat request', async () => {
    const agent = steeringAgent();
    const { baseUrl, store } = await start(agent.provider);
    const board = await newBoard(baseUrl);
    const card = await newCard(baseUrl, board.id, { title: 'Schema', golemId: builder });
    const route = `/v1/boards/${board.id}/cards/${card.id}`;
    await json(call(baseUrl, 'POST', `${route}/run`, {}), 202);
    await untilTrue(agent.running);

    const { message } = await json<{ message: ChatMessage }>(
      call(baseUrl, 'POST', `${route}/message`, { content: 'Use the v2 table' }),
      200,
    );
    expect(message).toMatchObject({ botId: builder, role: 'user', content: 'Use the v2 table' });
    expect(message.origin).toBeUndefined();
    expect(agent.heard).toHaveLength(1);
    expect(agent.heard[0]).toContain('Use the v2 table');

    const rows = store.listMessages(builder) ?? [];
    expect(rows.filter((row) => row.content === 'Use the v2 table')).toEqual([message]);
    expect(store.listUnfinishedChatRequests('2000-01-01T00:00:00.000Z')).toEqual([]);
    expect(
      await errorCode(
        call(baseUrl, 'POST', `/v1/bots/${builder}/steer`, { content: 'From the chat' }),
        409,
      ),
    ).toBe('not_steerable');

    agent.finish();
    const after = await until(
      () => readBoard(baseUrl, board.id),
      (read) => read.cards[0]?.column === 'review',
    );
    expect(after.cards[0]?.lastRun?.result).toContain('Done.');
    expect(store.listUnfinishedChatRequests('2000-01-01T00:00:00.000Z')).toEqual([]);
    expect(
      await errorCode(call(baseUrl, 'POST', `${route}/message`, { content: 'Late' }), 409),
    ).toBe('card_not_running');
  }, 15_000);

  it('refuses an invalid message, an unknown board or card, and a card that is not running', async () => {
    const { baseUrl } = await start(holdingProvider);
    const board = await newBoard(baseUrl);
    const card = await newCard(baseUrl, board.id, { title: 'Schema', golemId: builder });
    const route = `/v1/boards/${board.id}/cards/${card.id}/message`;
    expect(await errorCode(call(baseUrl, 'POST', route, { content: '  ' }), 400)).toBe(
      'invalid_message',
    );
    expect(await errorCode(call(baseUrl, 'POST', route, {}), 400)).toBe('invalid_message');
    expect(
      await errorCode(
        call(baseUrl, 'POST', route, { content: 'x'.repeat(messageMaxLength + 1) }),
        400,
      ),
    ).toBe('invalid_message');
    expect(
      await errorCode(
        call(baseUrl, 'POST', `/v1/boards/${board.id}/cards/nope/message`, { content: 'Hi' }),
        404,
      ),
    ).toBe('card_not_found');
    expect(
      await errorCode(
        call(baseUrl, 'POST', `/v1/boards/nope/cards/${card.id}/message`, { content: 'Hi' }),
        404,
      ),
    ).toBe('board_not_found');
    expect(await errorCode(call(baseUrl, 'POST', route, { content: 'Hi' }), 409)).toBe(
      'card_not_running',
    );
  });

  it('stores nothing when the running agent cannot take a message', async () => {
    const { baseUrl, store } = await start(holdingProvider);
    const board = await newBoard(baseUrl);
    const card = await newCard(baseUrl, board.id, { title: 'Schema', golemId: builder });
    const route = `/v1/boards/${board.id}/cards/${card.id}`;
    await json(call(baseUrl, 'POST', `${route}/run`, {}), 202);
    await until(
      () => readBoard(baseUrl, board.id),
      (read) => read.cards[0]?.column === 'running',
    );
    const before = store.listMessages(builder)?.length;

    expect(
      await errorCode(call(baseUrl, 'POST', `${route}/message`, { content: 'Hello?' }), 409),
    ).toBe('not_steerable');
    expect(store.listMessages(builder)?.length).toBe(before);
    expect(store.listMessages(builder)?.some((row) => row.content === 'Hello?')).toBe(false);

    await call(baseUrl, 'POST', `${route}/stop`, {});
    await until(
      () => readBoard(baseUrl, board.id),
      (read) => read.cards[0]?.column === 'failed',
    );
  });

  it('answers card_not_running once the card is stopped', async () => {
    const agent = steeringAgent();
    const { baseUrl } = await start(agent.provider);
    const board = await newBoard(baseUrl);
    const card = await newCard(baseUrl, board.id, { title: 'Schema', golemId: builder });
    const route = `/v1/boards/${board.id}/cards/${card.id}`;
    await json(call(baseUrl, 'POST', `${route}/run`, {}), 202);
    await untilTrue(agent.running);

    expect((await call(baseUrl, 'POST', `${route}/stop`, {})).status).toBe(202);
    expect(
      await errorCode(call(baseUrl, 'POST', `${route}/message`, { content: 'Still there?' }), 409),
    ).toBe('card_not_running');
    expect(agent.heard).toEqual([]);
  });

  it('keeps the route from a member', async () => {
    const agent = steeringAgent();
    const { baseUrl } = await start(agent.provider);
    const board = await newBoard(baseUrl);
    const card = await newCard(baseUrl, board.id, { title: 'Schema', golemId: builder });
    const route = `/v1/boards/${board.id}/cards/${card.id}`;
    await json(call(baseUrl, 'POST', `${route}/run`, {}), 202);
    await untilTrue(agent.running);
    const token = await memberToken(baseUrl, [tester]);

    expect((await call(baseUrl, 'POST', `${route}/message`, { content: 'Hi' }, token)).status).toBe(
      403,
    );
    expect(agent.heard).toEqual([]);
    await call(baseUrl, 'POST', `${route}/stop`, {});
  });
});

function scriptedProvider(replies: string[]): { provider: ModelProvider; prompts: string[] } {
  const prompts: string[] = [];
  return {
    prompts,
    provider: {
      id: 'echo',
      async *complete(turn: ModelTurn): AsyncIterable<string> {
        prompts.push(turn.messages.at(-1)?.content ?? '');
        yield replies[Math.min(prompts.length - 1, replies.length - 1)] ?? '';
      },
    },
  };
}

describe('Done after merge', () => {
  it('watches linked repositories without a global PR watcher or owner click', async () => {
    let state = 'OPEN';
    const get = vi.fn(async (number: number) => snapshotFromGh({ number, state }));
    const sourceFor = vi.fn(() => ({ get }));
    const { baseUrl, store, server } = await start(undefined, {
      boardPoll: { everyMs: 10, sourceFor },
    });
    expect(gatewayPrWatcher(server)).toBeNull();
    const board = await newBoard(baseUrl);
    const card = await newCard(baseUrl, board.id, { title: 'https://github.com/team/web/pull/27' });
    store.moveCard(board.id, card.id, 'review', 0, createdAt);
    await vi.waitFor(() => expect(get).toHaveBeenCalled());
    expect(store.getCard(board.id, card.id)?.column).toBe('review');
    state = 'MERGED';
    await vi.waitFor(() => expect(store.getCard(board.id, card.id)?.column).toBe('done'));
    expect(sourceFor).toHaveBeenCalledWith('team/web');
    expect(get).toHaveBeenCalledWith(27);
  });

  it('adds PRs to one work item and refuses stale or unrelated repairs atomically', async () => {
    const { baseUrl, store } = await start();
    const board = await newBoard(baseUrl);
    const workItemUrl = 'https://dev.azure.com/org/proj/_workitems/edit/88';
    const card = await newCard(baseUrl, board.id, {
      title: 'PR #117',
      workItemUrl,
      addPullRequests: ['https://github.com/Team/API/pull/676', 'team/api#654'],
    });
    expect(card.pullRequests).toEqual(['team/api#676', 'team/api#654', '#117']);
    const route = `/v1/boards/${board.id}/cards/${card.id}`;
    const patch = (number: string, updatedAt = card.updatedAt) =>
      call(baseUrl, 'PATCH', route, {
        addPullRequests: ['team/api#676', 'team/web#654'],
        repairPullRequests: {
          updatedAt,
          runCount: 0,
          resolutions: { [number]: 'team/web' + number },
        },
      });
    expect((await patch('#118')).status).toBe(400);
    expect((await patch('#117', '2020-01-01T10:00:00Z')).status).toBe(400);
    expect(store.getCard(board.id, card.id)?.pullRequests).toEqual(card.pullRequests);
    const repaired = await json<BoardCard>(patch('#117'), 200);
    expect(repaired.workItemUrl).toBe(workItemUrl);
    expect(repaired.pullRequests?.sort()).toEqual([
      'team/api#654',
      'team/api#676',
      'team/web#117',
      'team/web#654',
    ]);
  });

  it('checks a manual Done move immediately and limits a force to the reviewed card version', async () => {
    const config = prWatchConfig({
      FAUVE_PR_WATCH_REPO: 'acme/shop',
      FAUVE_PR_WATCH_WORKTREE_DIR: 'off',
    })!;
    let last = 'OPEN';
    let duringLookup = () => {};
    const { baseUrl, store } = await start(undefined, {
      prWatch: {
        config: { ...config, allOpen: false, everyMs: 0 },
        stateFile: '',
        source: {
          listOpen: async () => [],
          merge: async () => undefined,
          get: async (number) => {
            if (number === 13) duringLookup();
            if (number === 13 && last === 'offline') throw new Error('offline');
            return snapshotFromGh({ number, state: number === 12 ? 'MERGED' : last });
          },
        },
      },
    });
    const board = await newBoard(baseUrl);
    const add = () =>
      newCard(baseUrl, board.id, {
        title: 'PR #12 and https://github.com/acme/shop/pull/13',
        column: 'todo',
      });
    const move = (item: BoardCard, force = false, token = gatewayToken) => {
      const { column, updatedAt, runCount, pullRequests } = item;
      return call(
        baseUrl,
        'POST',
        `/v1/boards/${board.id}/cards/${item.id}/move`,
        {
          column: 'done',
          position: 0,
          reason: 'Approved',
          mergeCheck: { column, updatedAt, runCount, pullRequests, force },
        },
        token,
      );
    };
    expect(board.pullRequestRepo).toBe('acme/shop');
    expect((await readBoard(baseUrl, board.id)).pullRequestRepo).toBe('acme/shop');
    const updated = await json<Board>(
      call(baseUrl, 'PATCH', `/v1/boards/${board.id}`, { name: 'Renamed' }),
      200,
    );
    expect(updated.pullRequestRepo).toBe('acme/shop');
    const first = await add();
    for (last of ['OPEN', 'CLOSED']) {
      expect(await errorCode(move(first), 409)).toBe('pr_unmerged');
      expect(store.getCard(board.id, first.id)?.column).toBe('todo');
    }
    last = 'offline';
    expect(await errorCode(move(first), 503)).toBe('pr_unavailable');
    const offlineCard = await add();
    expect(await errorCode(move(offlineCard), 503)).toBe('pr_unavailable');
    expect((await json<BoardCard>(move(offlineCard, true), 200)).column).toBe('done');
    last = 'MERGED';
    expect(await json<BoardCard>(move(first), 200)).toMatchObject({
      column: 'done',
      reason: 'Approved',
    });
    last = 'OPEN';
    const second = await add();
    expect(await errorCode(move(second), 409)).toBe('pr_unmerged');
    expect((await move(second, true, await memberToken(baseUrl, [tester]))).status).toBe(403);
    expect((await json<BoardCard>(move(second, true), 200)).column).toBe('done');
    expect(store.getBoard(board.id)?.requirePrMerge).toBe(true);
    const third = await add();
    last = 'MERGED';
    duringLookup = () => {
      store.updateCard(board.id, third.id, { description: 'PR #14' }, createdAt);
    };
    expect(await errorCode(move(third), 409)).toBe('card_changed');
    expect(await errorCode(move(third, true), 409)).toBe('card_changed');
    expect(store.getCard(board.id, third.id)?.column).toBe('todo');
    const fourth = await add();
    const reviewing = await json<BoardCard>(
      call(baseUrl, 'POST', `/v1/boards/${board.id}/cards/${fourth.id}/move`, {
        column: 'review',
        position: 0,
      }),
      200,
    );
    duringLookup = () => {
      store.moveCard(board.id, reviewing.id, 'done', 0, createdAt, { verified: reviewing });
    };
    expect((await json<BoardCard>(move(reviewing), 200)).column).toBe('done');
  });

  it('merges the pull requests of a card on request, then moves it to Done', async () => {
    const config = prWatchConfig({
      FAUVE_PR_WATCH_REPO: 'acme/shop',
      FAUVE_PR_WATCH_WORKTREE_DIR: 'off',
    })!;
    let checks = 'FAILURE';
    let duringMerge = () => {};
    const merged: number[] = [];
    const { baseUrl, store } = await start(undefined, {
      prWatch: {
        config: { ...config, allOpen: false, everyMs: 0 },
        stateFile: '',
        source: {
          listOpen: async () => [],
          get: async (number) =>
            snapshotFromGh({
              number,
              state: merged.includes(number) ? 'MERGED' : 'OPEN',
              baseRefName: 'main',
              statusCheckRollup: [{ name: 'unit', status: 'COMPLETED', conclusion: checks }],
            }),
          merge: async ({ number }) => {
            merged.push(number);
            duringMerge();
          },
        },
      },
    });
    const board = await newBoard(baseUrl);
    const add = (title: string) => newCard(baseUrl, board.id, { title, column: 'todo' });
    const move = (item: BoardCard, choice: object, token = gatewayToken) => {
      const { column, updatedAt, runCount, pullRequests } = item;
      const mergeCheck = { column, updatedAt, runCount, pullRequests, ...choice };
      const path = `/v1/boards/${board.id}/cards/${item.id}/move`;
      return call(baseUrl, 'POST', path, { column: 'done', position: 0, mergeCheck }, token);
    };
    const first = await add('PR #12');
    const refused = await move(first, { merge: true });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({
      error: { code: 'pr_merge_refused', message: 'PR acme/shop#12 failed its checks (unit).' },
    });
    checks = 'SUCCESS';
    expect(await errorCode(move(first, {}), 409)).toBe('pr_unmerged');
    expect(await errorCode(move(first, { merge: true, force: true }), 400)).toBe('invalid_card');
    const member = await memberToken(baseUrl, [tester]);
    expect((await move(first, { merge: true }, member)).status).toBe(403);
    expect(merged).toEqual([]);
    expect(store.getCard(board.id, first.id)?.column).toBe('todo');
    expect((await json<BoardCard>(move(first, { merge: true }), 200)).column).toBe('done');
    expect(merged).toEqual([12]);

    const second = await add('PR #13');
    duringMerge = () => {
      store.updateCard(board.id, second.id, { description: 'PR #14' }, createdAt);
    };
    const outdated = await move(second, { merge: true });
    expect(outdated.status).toBe(409);
    expect(await outdated.json()).toEqual({
      error: {
        code: 'card_changed',
        message:
          'The merge went through. The card changed. Check it again before moving it to Done.',
      },
    });
    expect(merged).toEqual([12, 13]);
    expect(store.getCard(board.id, second.id)?.column).toBe('todo');

    const third = await add('PR #15 and PR #16');
    duringMerge = () => {
      checks = 'FAILURE';
      store.updateCard(board.id, third.id, { description: 'PR #17' }, createdAt);
      duringMerge = () => {
        merged.pop();
        throw new Error('gh pr merge: X Checks failed.');
      };
    };
    const half = (await (await move(third, { merge: true })).json()) as {
      error: { code: string; message: string };
    };
    expect(half.error.code).toBe('card_changed');
    expect(half.error.message).toBe(
      'PR acme/shop#15 merged. GitHub refused to merge PR acme/shop#16: Checks failed. The card changed. Check it again before moving it to Done.',
    );
  });

  it('never asks GitHub about a number whose repository the checkouts do not tell', async () => {
    const config = prWatchConfig({
      FAUVE_PR_WATCH_REPO: 'acme/shop',
      FAUVE_PR_WATCH_WORKTREE_DIR: 'off',
    })!;
    const get = vi.fn(async (number: number) => snapshotFromGh({ number, state: 'MERGED' }));
    const merge = vi.fn(async () => undefined);
    const { baseUrl, store } = await start(undefined, {
      prWatch: {
        config: { ...config, allOpen: false, everyMs: 0 },
        stateFile: '',
        source: { listOpen: async () => [], merge, get },
      },
    });
    const board = await newBoard(baseUrl);
    const { id } = await newCard(baseUrl, board.id, { title: 'PR #12', column: 'todo' });
    for (const [root, repo] of [
      ['/api', 'team/api'],
      ['/web', 'team/web'],
    ] as const) {
      const tree = { root, directory: root + '-wt', branch: 'x', managed: true };
      store.bindWorktree(id, tree, repo);
    }
    const card = (await readBoard(baseUrl, board.id)).cards.find((entry) => entry.id === id)!;
    expect(card).toMatchObject({ pullRequests: ['#12'], checkedOut: true });
    const { column, updatedAt, runCount, pullRequests } = card;
    for (const choice of [{}, { merge: true }]) {
      const mergeCheck = { column, updatedAt, runCount, pullRequests, ...choice };
      const move = { column: 'done', position: 0, mergeCheck };
      const answer = await call(baseUrl, 'POST', `/v1/boards/${board.id}/cards/${id}/move`, move);
      expect(answer.status).toBe(409);
      expect(await answer.json()).toEqual({
        error: {
          code: 'pr_merge_refused',
          message: 'Fauve does not know which repository PR #12 is in.',
        },
      });
    }
    expect(get).not.toHaveBeenCalled();
    expect(merge).not.toHaveBeenCalled();
    expect(store.getCard(board.id, id)?.column).toBe('todo');
  });

  it('learns at start-up the repository of a checkout saved without one', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'checkout-'));
    execFileSync('git', ['init', '-q', root]);
    const origin = 'https://github.com/team/api.git';
    execFileSync('git', ['-C', root, 'remote', 'add', 'origin', origin]);
    const old = openBotStore(path.join(root, 'boards.db'));
    try {
      const draft = { name: 'Shop', description: '', context: '', autoRun: false };
      old.createBoard({ id: builder, ...draft }, createdAt);
      const entry = { title: 'PR #622', description: '', priority: 'normal' as const };
      old.createCard(builder, { id: tester, ...entry, column: 'todo', dependsOn: [] }, createdAt);
      const tree = { root, directory: root + '-wt', branch: 'x', managed: true };
      old.bindWorktree(tester, tree, null);
      expect(old.getCard(builder, tester)?.pullRequests).toEqual(['#622']);
      await start(undefined, { store: old });
      await vi.waitFor(
        () => expect(old.getCard(builder, tester)?.pullRequests).toEqual(['team/api#622']),
        { timeout: 5000 },
      );
    } finally {
      await cleanup?.();
      cleanup = undefined;
      old.close();
      await rm(root, { recursive: true, force: true });
    }
  });

  it('keeps a stack in review until GitHub confirms every merge and then resumes the wave once', async () => {
    const { provider, prompts } = scriptedProvider([
      'All done! [PR #12](https://github.com/acme/shop/pull/12) and https://github.com/acme/shop/pull/13',
      'Published the release notes.',
    ]);
    const config = prWatchConfig({
      FAUVE_PR_WATCH_REPO: 'acme/shop',
      FAUVE_PR_WATCH_WORKTREE_DIR: 'off',
    })!;
    let last = 'OPEN';
    const { baseUrl, server, store } = await start(provider, {
      prWatch: {
        config: { ...config, allOpen: false, everyMs: 0 },
        stateFile: '',
        source: {
          listOpen: async () => [],
          merge: async () => undefined,
          get: async (number) => {
            if (number === 13 && last === 'offline') throw new Error('unavailable');
            return snapshotFromGh({ number, state: number === 12 ? 'MERGED' : last });
          },
        },
      },
    });
    const board = await newBoard(baseUrl, { autoRun: true });
    expect(board.requirePrMerge).toBe(true);
    const card = await newCard(baseUrl, board.id, { title: 'Cart', golemId: builder });
    const next = await newCard(baseUrl, board.id, {
      title: 'Release notes',
      column: 'todo',
      golemId: tester,
      dependsOn: [card.id],
    });
    const route = `/v1/boards/${board.id}/cards/${card.id}`;
    await json(call(baseUrl, 'POST', route + '/run', {}), 202);
    await until(
      () => readBoard(baseUrl, board.id),
      (read) => read.counts.review === 1,
    );
    expect(store.getCard(board.id, card.id)?.pullRequests).toEqual([
      'acme/shop#12',
      'acme/shop#13',
    ]);
    const moved = await json<BoardCard>(
      call(baseUrl, 'POST', route + '/move', { column: 'done', position: 0 }),
      200,
    );
    expect(moved.column).toBe('review');
    const watcher = gatewayPrWatcher(server)!;
    for (last of ['OPEN', 'CLOSED', 'offline']) {
      await watcher.poll();
      expect(store.getCard(board.id, card.id)?.column).toBe('review');
      expect(store.getCard(board.id, next.id)?.column).toBe('todo');
    }
    last = 'MERGED';
    await watcher.poll();
    await until(
      () => readBoard(baseUrl, board.id),
      (read) => read.counts.done === 2,
    );
    await watcher.poll();
    expect(prompts).toHaveLength(2);
    expect(store.getCard(board.id, card.id)?.lastRun?.result).toContain('All done!');
    expect(
      store.cardActivity(createdAt, '2099-01-01').filter((e) => e.detail === 'review → done'),
    ).toHaveLength(1);
  });

  it('honours the board opt-out and checks linked cards again when re-enabled', async () => {
    const { baseUrl } = await start(scriptedProvider(['PR #20']).provider);
    const board = await newBoard(baseUrl, { autoRun: true, requirePrMerge: false });
    const card = await newCard(baseUrl, board.id, { title: 'Cart', golemId: builder });
    await json(call(baseUrl, 'POST', `/v1/boards/${board.id}/cards/${card.id}/run`, {}), 202);
    await until(
      () => readBoard(baseUrl, board.id),
      (read) => read.counts.done === 1,
    );
    const changed = await json<Board>(
      call(baseUrl, 'PATCH', `/v1/boards/${board.id}`, { requirePrMerge: true }),
      200,
    );
    expect(changed.cards[0]?.column).toBe('review');
  });
});

const launched =
  'Started a /ship coding session on branch fix/cart; it opens the pull request when it is done.\nCARD WAITING: the /ship session on fix/cart, no pull request yet';

describe('a card waiting on the session its golem started', () => {
  it('stays running while the session works, and goes to review once the pull request is open', async () => {
    const { provider, prompts } = scriptedProvider([
      launched,
      'Still running the tests.\nCARD WAITING: the /ship session on fix/cart, tests running',
      'The session finished: pull request https://github.com/acme/shop/pull/12 is open.',
    ]);
    // A check replaces the waiting state, so none answers before the first state is read.
    let firstStateRead = (): void => undefined;
    const checksMayAnswer = new Promise<void>((resolve) => {
      firstStateRead = resolve;
    });
    const held: ModelProvider = {
      id: provider.id,
      async *complete(turn) {
        if (prompts.length > 0) await checksMayAnswer;
        yield* provider.complete(turn);
      },
    };
    const { baseUrl, store } = await start(held, { cardCheckMs: 20 });
    const board = await newBoard(baseUrl);
    const card = await newCard(baseUrl, board.id, { title: 'Fix the cart', golemId: builder });

    await json(call(baseUrl, 'POST', `/v1/boards/${board.id}/cards/${card.id}/run`, {}), 202);
    const waiting = await until(
      () => readBoard(baseUrl, board.id),
      (read) => read.cards[0]?.lastRun?.waitingFor != null,
    );
    expect(waiting.cards[0]?.column).toBe('running');
    expect(waiting.cards[0]?.lastRun?.result).toBe(
      'Started a /ship coding session on branch fix/cart; it opens the pull request when it is done.',
    );
    expect(waiting.cards[0]?.lastRun?.waitingFor).toBe(
      'the /ship session on fix/cart, no pull request yet',
    );
    firstStateRead();

    const after = await until(
      () => readBoard(baseUrl, board.id),
      (read) => read.cards[0]?.column !== 'running',
    );
    const done = after.cards[0];
    expect(done?.column).toBe('review');
    expect(done?.runCount).toBe(1);
    expect(done?.lastRun?.result).toContain('https://github.com/acme/shop/pull/12');
    expect(done?.lastRun?.waitingFor).toBeNull();
    expect(prompts).toHaveLength(3);
    expect(prompts[0]).toContain('CARD WAITING:');
    expect(prompts[1]).toContain('Check on it now, without starting it again');
    expect(prompts[1]).toContain('the /ship session on fix/cart, no pull request yet');
    expect(prompts[2]).toContain('the /ship session on fix/cart, tests running');
    expect(prompts[2]).toContain('Started a /ship coding session on branch fix/cart');
    const replies = (store.listMessages(builder) ?? []).filter((row) => row.role === 'assistant');
    expect(replies.map((row) => row.content)).toEqual([
      'Started a /ship coding session on branch fix/cart; it opens the pull request when it is done.',
      'Still running the tests.',
      'The session finished: pull request https://github.com/acme/shop/pull/12 is open.',
    ]);
  });

  it('waits on a report that is only its CARD WAITING line, and still leaves a chat row', async () => {
    const { provider } = scriptedProvider(['CARD WAITING: the /ship session on fix/cart']);
    const { baseUrl, store } = await start(provider, { cardCheckMs: 60_000 });
    const board = await newBoard(baseUrl);
    const card = await newCard(baseUrl, board.id, { title: 'Fix the cart', golemId: builder });
    await json(call(baseUrl, 'POST', `/v1/boards/${board.id}/cards/${card.id}/run`, {}), 202);
    const waiting = await until(
      () => readBoard(baseUrl, board.id),
      (read) => read.cards[0]?.lastRun?.waitingFor != null,
    );
    expect(waiting.cards[0]?.column).toBe('running');
    expect(waiting.cards[0]?.lastRun?.waitingFor).toBe('the /ship session on fix/cart');
    const replies = (store.listMessages(builder) ?? []).filter((row) => row.role === 'assistant');
    expect(replies.map((row) => row.content)).toEqual([
      'Still working: the /ship session on fix/cart',
    ]);
    await json(call(baseUrl, 'POST', `/v1/boards/${board.id}/cards/${card.id}/stop`), 202);
  });

  it('goes to review with its report when the owner stops waiting, and is not checked again', async () => {
    const { provider, prompts } = scriptedProvider([launched, 'PR opened.']);
    const { baseUrl } = await start(provider, { cardCheckMs: 60_000 });
    const board = await newBoard(baseUrl);
    const card = await newCard(baseUrl, board.id, { title: 'Fix the cart', golemId: builder });
    await json(call(baseUrl, 'POST', `/v1/boards/${board.id}/cards/${card.id}/run`, {}), 202);
    await until(
      () => readBoard(baseUrl, board.id),
      (read) => read.cards[0]?.lastRun?.waitingFor != null,
    );
    expect(
      await errorCode(
        call(baseUrl, 'POST', `/v1/boards/${board.id}/cards/${card.id}/move`, {
          column: 'review',
          position: 0,
        }),
        409,
      ),
    ).toBe('card_running');

    await json(call(baseUrl, 'POST', `/v1/boards/${board.id}/cards/${card.id}/stop`), 202);
    const after = await readBoard(baseUrl, board.id);
    expect(after.cards[0]?.column).toBe('review');
    expect(after.cards[0]?.lastRun?.result).toContain('Started a /ship coding session');
    expect(after.cards[0]?.lastRun?.waitingFor).toBeNull();
    expect(prompts).toHaveLength(1);
    await json(call(baseUrl, 'POST', `/v1/boards/${board.id}/cards/${card.id}/stop`), 409);
  });

  it('goes to review, saying what it still waits for, once it waited too long', async () => {
    const { provider } = scriptedProvider([launched]);
    const { baseUrl } = await start(provider, { cardWaitMaxMs: 0 });
    const board = await newBoard(baseUrl);
    const card = await newCard(baseUrl, board.id, { title: 'Fix the cart', golemId: builder });
    await json(call(baseUrl, 'POST', `/v1/boards/${board.id}/cards/${card.id}/run`, {}), 202);
    const after = await until(
      () => readBoard(baseUrl, board.id),
      (read) => read.cards[0]?.column !== 'running',
    );
    expect(after.cards[0]?.column).toBe('review');
    expect(after.cards[0]?.lastRun?.result).toContain(
      'Still not finished after 0 h: the /ship session on fix/cart, no pull request yet. Check it yourself.',
    );
    expect(after.cards[0]?.lastRun?.result).not.toContain('CARD WAITING');
  });

  it('keeps waiting when a check-in fails on its own, since the session may still run', async () => {
    let calls = 0;
    const provider: ModelProvider = {
      id: 'echo',
      async *complete(): AsyncIterable<string> {
        calls += 1;
        if (calls === 2) {
          throw new LastingProviderError('agent crashed');
        }
        yield calls === 1 ? launched : 'Pull request #12 is open.';
      },
    };
    const { baseUrl, logs } = await start(provider, { cardCheckMs: 20 });
    const board = await newBoard(baseUrl);
    const card = await newCard(baseUrl, board.id, { title: 'Fix the cart', golemId: builder });
    await json(call(baseUrl, 'POST', `/v1/boards/${board.id}/cards/${card.id}/run`, {}), 202);
    const after = await until(
      () => readBoard(baseUrl, board.id),
      (read) => read.cards[0]?.column !== 'running',
    );
    expect(after.cards[0]?.column).toBe('review');
    expect(after.cards[0]?.lastRun?.result).toBe('Pull request #12 is open.');
    expect(calls).toBe(3);
    expect(logs.some((line) => line.includes(`check of card ${card.id} failed`))).toBe(true);
  });

  it('keeps waiting through a gateway restart instead of failing the run', async () => {
    const { provider } = scriptedProvider([launched]);
    const { baseUrl, store } = await start(provider, { cardCheckMs: 60_000 });
    const board = await newBoard(baseUrl);
    const card = await newCard(baseUrl, board.id, { title: 'Fix the cart', golemId: builder });
    await json(call(baseUrl, 'POST', `/v1/boards/${board.id}/cards/${card.id}/run`, {}), 202);
    await until(
      () => readBoard(baseUrl, board.id),
      (read) => read.cards[0]?.lastRun?.waitingFor != null,
    );

    expect(store.failInterruptedRuns(createdAt)).toBe(0);
    expect(store.waitingCards()).toEqual([{ id: card.id, boardId: board.id }]);
    expect(store.getCard(board.id, card.id)?.column).toBe('running');
  });
});

describe('card work items', () => {
  it('infers one Azure item, preserves it on edits and honors explicit clearing', async () => {
    const { baseUrl } = await start();
    const board = await newBoard(baseUrl);
    const url = 'https://dev.azure.com/org/My%20Project/_workitems/edit/142';
    const card = await newCard(baseUrl, board.id, {
      title: 'Story',
      description: 'See [item](' + url + '?view=full).',
    });
    expect(card.workItemUrl).toBe(url);
    expect(card.pullRequests).toEqual([]);
    const route = '/v1/boards/' + board.id + '/cards/' + card.id;
    const patch = (body: unknown) => json<BoardCard>(call(baseUrl, 'PATCH', route, body), 200);
    expect((await patch({ priority: 'high' })).workItemUrl).toBe(url);
    expect((await patch({ workItemUrl: 'https://issues.example/ABC-12' })).workItemUrl).toBe(
      'https://issues.example/ABC-12',
    );
    expect(
      (await call(baseUrl, 'PATCH', route, { workItemUrl: 'javascript:alert(1)' })).status,
    ).toBe(400);
    await patch({ workItemUrl: null });
    expect((await readBoard(baseUrl, board.id)).cards[0]?.workItemUrl).toBeNull();
    expect(
      (await newCard(baseUrl, board.id, { title: 'Manual', description: url, workItemUrl: null }))
        .workItemUrl,
    ).toBeNull();
    expect(
      (
        await newCard(baseUrl, board.id, {
          title: 'Other',
          description: url,
          workItemUrl: url + '9',
        })
      ).workItemUrl,
    ).toBe(url + '9');
  });
});

it('requests owner attention for any card without a configured project', async () => {
  const notes: unknown[] = [];
  const { baseUrl } = await start(new EchoModelProvider(), { notify: (note) => notes.push(note) });
  const board = await newBoard(baseUrl, { name: 'Shop' });
  const card = await newCard(baseUrl, board.id, { title: 'Checkout' });
  const current = await readBoard(baseUrl, board.id);
  expect(current.cards[0]?.workItemReview).toContain('Which Azure DevOps project');
  expect(notes).toContainEqual(
    expect.objectContaining({
      event: { kind: 'attention' },
      target: { kind: 'card', boardId: board.id, cardId: card.id },
    }),
  );
});

it('assesses the direct parent in a separate turn without enabling tools', async () => {
  const turns: ModelTurn[] = [];
  const { baseUrl, store, server } = await start({
    id: 'acp',
    async *complete(turn) {
      turns.push(turn);
      yield JSON.stringify({
        action: 'create',
        parent: 7,
        type: 'Enabler Story',
        confidence: 80,
        doubt: false,
        reason: 'Technical scope',
      });
    },
  });
  const board = await newBoard(baseUrl, { defaultGolemId: builder });
  const card = await newCard(baseUrl, board.id, { title: 'Migrate the data' });
  const { gatewayTurnDeps } = await import('./server.js');
  const { assessWorkItem } = await import('./board-assessment.js');
  const deps = gatewayTurnDeps(server)?.();
  if (!deps || !store.getBot(builder)) throw new Error('Missing turn dependencies');
  const result = await assessWorkItem(deps)(board, card, [
    { id: 7, title: 'Storage', type: 'Enabler', area: 'org', parent: 3 },
  ]);
  expect(result).toMatchObject({ parent: 7, type: 'Enabler Story', confidence: 80 });
  expect(turns[0]).toMatchObject({ autonomous: false, trigger: 'router' });
  expect(turns[0]?.boardMcp).toBeUndefined();
  expect(turns[0]?.messages[0]?.content).toContain('Storage');
});

it('rejects unknown Coder destinations and arbitrary worker options on board writes', async () => {
  const { baseUrl } = await start();
  const board = await newBoard(baseUrl);
  const coderDefaults = { target: 'missing', binding: 'a'.repeat(64) };
  expect(
    await errorCode(call(baseUrl, 'POST', '/v1/boards', { name: 'Kuro', coderDefaults }), 400),
  ).toBe('invalid_coder_defaults');
  expect(
    await errorCode(call(baseUrl, 'PATCH', '/v1/boards/' + board.id, { coderDefaults }), 400),
  ).toBe('invalid_coder_defaults');
  expect(
    await errorCode(
      call(baseUrl, 'PATCH', '/v1/boards/' + board.id, {
        coderDefaults: { ...coderDefaults, command: 'arbitrary' },
      }),
      400,
    ),
  ).toBe('invalid_board');
});
