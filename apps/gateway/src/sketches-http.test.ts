import { existsSync, readdirSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import type { Board, BoardCard, Member, Sketch, SketchInk, SketchSummary } from '@fauve/shared';
import { samplePng } from './computer.js';
import { EchoModelProvider, type ModelProvider, type ModelTurn } from './echo-provider.js';
import { createGatewayServer } from './server.js';
import { openBotStore, type BotStore } from './store.js';

const gatewayToken = 'g'.repeat(40);
const builder = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';
const tester = '11111111-2222-4333-8444-555555555555';
const createdAt = '2026-11-26T10:00:00.000Z';
const png = samplePng.toString('base64');
const ink: SketchInk = {
  width: 800,
  height: 600,
  strokes: [
    {
      colour: '#1f2937',
      erase: false,
      points: [
        [10, 12, 2.4],
        [40, 60, 3],
      ],
    },
  ],
};

class DiagramProvider implements ModelProvider {
  readonly id = 'echo' as const;
  readonly label = 'Diagram';
  async *complete(_turn: ModelTurn): AsyncIterable<string> {
    yield ['```mermaid', 'flowchart LR', '  Notes --> Cards', '```'].join('\n');
  }
}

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
): Promise<{ baseUrl: string; store: BotStore; shots: string }> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-sketches-http-'));
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  store.createBot({ id: builder, name: 'Builder', createdAt });
  store.createBot({ id: tester, name: 'Tester', createdAt });
  const shots = path.join(dir, 'screenshots');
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
    screenshotsRoot: shots,
    token: gatewayToken,
    peerAddress: () => '100.64.0.7',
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
  return { baseUrl: `http://127.0.0.1:${address.port}`, store, shots };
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

function newBoard(baseUrl: string, name = 'Shop'): Promise<Board> {
  return json<Board>(call(baseUrl, 'POST', '/v1/boards', { name }), 201);
}

function newCard(baseUrl: string, boardId: string, title: string): Promise<BoardCard> {
  return json<BoardCard>(call(baseUrl, 'POST', `/v1/boards/${boardId}/cards`, { title }), 201);
}

function newSketch(baseUrl: string, body: Record<string, unknown> = {}): Promise<Sketch> {
  return json<Sketch>(
    call(baseUrl, 'POST', '/v1/sketches', { title: 'Checkout flow', ink, imagePng: png, ...body }),
    201,
  );
}

function listSketches(baseUrl: string): Promise<SketchSummary[]> {
  return json<{ sketches: SketchSummary[] }>(call(baseUrl, 'GET', '/v1/sketches'), 200).then(
    (read) => read.sketches,
  );
}

function pictureExists(shots: string, id: string | null): boolean {
  return id !== null && existsSync(path.join(shots, `${id}.png`));
}

describe('sketches', () => {
  it('keeps a sketch on no board, with its ink and its picture', async () => {
    const { baseUrl, shots } = await start();

    const sketch = await newSketch(baseUrl);

    expect(sketch).toMatchObject({
      title: 'Checkout flow',
      boardId: null,
      cardId: null,
      mode: null,
      golemId: null,
      diagram: '',
      baseScreenshotId: null,
      ink,
    });
    expect(pictureExists(shots, sketch.screenshotId)).toBe(true);
    const listed = await listSketches(baseUrl);
    expect(listed.map((entry) => entry.id)).toEqual([sketch.id]);
    expect(listed[0]).not.toHaveProperty('ink');
    expect(await json<Sketch>(call(baseUrl, 'GET', `/v1/sketches/${sketch.id}`), 200)).toEqual(
      sketch,
    );
    expect(await errorCode(call(baseUrl, 'GET', '/v1/sketches/nope'), 404)).toBe(
      'sketch_not_found',
    );
  });

  it('puts a sketch on a board or on one of its cards, and takes it off again', async () => {
    const { baseUrl } = await start();
    const board = await newBoard(baseUrl);
    const other = await newBoard(baseUrl, 'Blog');
    const card = await newCard(baseUrl, board.id, 'Payment');

    const onBoard = await newSketch(baseUrl, { boardId: board.id });
    expect([onBoard.boardId, onBoard.cardId]).toEqual([board.id, null]);

    const route = `/v1/sketches/${onBoard.id}`;
    const onCard = await json<Sketch>(call(baseUrl, 'PATCH', route, { cardId: card.id }), 200);
    expect([onCard.boardId, onCard.cardId]).toEqual([board.id, card.id]);

    const moved = await json<Sketch>(call(baseUrl, 'PATCH', route, { boardId: other.id }), 200);
    expect([moved.boardId, moved.cardId]).toEqual([other.id, null]);

    const free = await json<Sketch>(call(baseUrl, 'PATCH', route, { boardId: null }), 200);
    expect([free.boardId, free.cardId]).toEqual([null, null]);

    const byCard = await newSketch(baseUrl, { title: 'By card', cardId: card.id });
    expect([byCard.boardId, byCard.cardId]).toEqual([board.id, card.id]);
  });

  it('refuses a board or a card that does not exist, and a card of another board', async () => {
    const { baseUrl, shots } = await start();
    const board = await newBoard(baseUrl);
    const other = await newBoard(baseUrl, 'Blog');
    const card = await newCard(baseUrl, board.id, 'Payment');
    const create = (body: Record<string, unknown>) =>
      call(baseUrl, 'POST', '/v1/sketches', { title: 'Flow', ink, imagePng: png, ...body });

    expect(await errorCode(create({ boardId: 'nope' }), 400)).toBe('unknown_board');
    expect(await errorCode(create({ cardId: 'nope' }), 400)).toBe('unknown_card');
    expect(await errorCode(create({ boardId: other.id, cardId: card.id }), 400)).toBe(
      'unknown_card',
    );
    expect(await errorCode(create({ imagePng: 'bm90IGEgcG5n' }), 400)).toBe('invalid_sketch_image');
    expect(await errorCode(create({ title: '' }), 400)).toBe('invalid_sketch');
    expect(await listSketches(baseUrl)).toEqual([]);
    expect(existsSync(shots) ? readdirSync(shots) : []).toEqual([]);
  });

  it('keeps a sketch when its board or its card is deleted', async () => {
    const { baseUrl } = await start();
    const board = await newBoard(baseUrl);
    const card = await newCard(baseUrl, board.id, 'Payment');
    const sketch = await newSketch(baseUrl, { cardId: card.id });
    const read = () => json<Sketch>(call(baseUrl, 'GET', `/v1/sketches/${sketch.id}`), 200);

    await call(baseUrl, 'DELETE', `/v1/boards/${board.id}/cards/${card.id}`);
    expect([(await read()).boardId, (await read()).cardId]).toEqual([board.id, null]);

    await call(baseUrl, 'DELETE', `/v1/boards/${board.id}`);
    expect([(await read()).boardId, (await read()).cardId]).toEqual([null, null]);
  });

  it('edits a sketch: new ink replaces the picture, a title alone keeps it', async () => {
    const { baseUrl, shots } = await start();
    const sketch = await newSketch(baseUrl);
    const route = `/v1/sketches/${sketch.id}`;

    const renamed = await json<Sketch>(call(baseUrl, 'PATCH', route, { title: 'Checkout' }), 200);
    expect([renamed.title, renamed.screenshotId]).toEqual(['Checkout', sketch.screenshotId]);

    const more: SketchInk = { ...ink, strokes: [...ink.strokes, ...ink.strokes] };
    const drawn = await json<Sketch>(
      call(baseUrl, 'PATCH', route, { ink: more, imagePng: png }),
      200,
    );
    expect(drawn.ink.strokes).toHaveLength(2);
    expect(drawn.screenshotId).not.toBe(sketch.screenshotId);
    expect(pictureExists(shots, drawn.screenshotId)).toBe(true);
    expect(pictureExists(shots, sketch.screenshotId)).toBe(false);

    expect(await errorCode(call(baseUrl, 'PATCH', route, {}), 400)).toBe('invalid_sketch');
    expect(await errorCode(call(baseUrl, 'PATCH', route, { ink: more }), 400)).toBe(
      'invalid_sketch',
    );
    expect(await errorCode(call(baseUrl, 'PATCH', '/v1/sketches/nope', { title: 'X' }), 404)).toBe(
      'sketch_not_found',
    );
  });

  it('gives a second sketch of the same title a number, so a tag names one sketch', async () => {
    const { baseUrl } = await start();
    await newSketch(baseUrl);

    const second = await newSketch(baseUrl, { title: 'checkout FLOW' });
    const third = await newSketch(baseUrl);

    expect([second.title, third.title]).toEqual(['checkout FLOW 2', 'Checkout flow 3']);
    const same = await json<Sketch>(
      call(baseUrl, 'PATCH', `/v1/sketches/${second.id}`, { title: 'checkout FLOW 2' }),
      200,
    );
    expect(same.title).toBe('checkout FLOW 2');
  });

  it('deletes a sketch with its picture', async () => {
    const { baseUrl, shots } = await start();
    const sketch = await newSketch(baseUrl);

    expect((await call(baseUrl, 'DELETE', `/v1/sketches/${sketch.id}`)).status).toBe(204);

    expect(await listSketches(baseUrl)).toEqual([]);
    expect(pictureExists(shots, sketch.screenshotId)).toBe(false);
    expect(await errorCode(call(baseUrl, 'DELETE', `/v1/sketches/${sketch.id}`), 404)).toBe(
      'sketch_not_found',
    );
  });

  it('keeps sketches from a member', async () => {
    const { baseUrl } = await start();
    const sketch = await newSketch(baseUrl);
    const member = await json<Member>(call(baseUrl, 'POST', '/v1/members', { name: 'Ana' }), 201);
    await json(
      call(baseUrl, 'PATCH', `/v1/members/${member.id}`, {
        permissions: ['golems.chat', 'golems.configure'],
        golemIds: [tester],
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

    expect((await call(baseUrl, 'GET', '/v1/sketches', undefined, token)).status).toBe(403);
    expect((await call(baseUrl, 'GET', `/v1/sketches/${sketch.id}`, undefined, token)).status).toBe(
      403,
    );
    expect(
      (await call(baseUrl, 'DELETE', `/v1/sketches/${sketch.id}`, undefined, token)).status,
    ).toBe(403);
    expect(
      (await call(baseUrl, 'GET', `/v1/screenshots/${sketch.screenshotId}`, undefined, token))
        .status,
    ).toBe(404);
  });
});

describe('a sketch sent to a golem', () => {
  it('asks for action cards on the board the sketch is on', async () => {
    const { baseUrl, store } = await start();
    const board = await newBoard(baseUrl);
    const card = await newCard(baseUrl, board.id, 'Payment');
    const sketch = await newSketch(baseUrl, { cardId: card.id });

    const started = await json<{ started: { golemId: string; mode: string } }>(
      call(baseUrl, 'POST', `/v1/sketches/${sketch.id}/send`, {
        golemId: builder,
        mode: 'cards',
        note: 'Standup notes',
      }),
      202,
    );
    expect(started.started).toEqual({ golemId: builder, mode: 'cards' });

    const chat = await until(
      () => Promise.resolve(store.listMessages(builder) ?? []),
      (rows) => rows.some((message) => message.role === 'assistant'),
    );
    const prompt = chat.find((message) => message.role === 'user');
    expect(prompt?.screenshotId).toBe(sketch.screenshotId);
    expect(prompt?.content).toContain('add_cards');
    expect(prompt?.content).toContain(`board "Shop" (id ${board.id})`);
    expect(prompt?.content).toContain('card "Payment"');
    expect(prompt?.content).toContain('Standup notes');
  });

  it('keeps the diagram the golem drew back on the sketch, board or no board', async () => {
    const { baseUrl } = await start(new DiagramProvider());
    const sketch = await newSketch(baseUrl);

    await json(
      call(baseUrl, 'POST', `/v1/sketches/${sketch.id}/send`, {
        golemId: builder,
        mode: 'diagram',
      }),
      202,
    );

    const drawn = await until(
      () => json<Sketch>(call(baseUrl, 'GET', `/v1/sketches/${sketch.id}`), 200),
      (read) => read.diagram.length > 0,
    );
    expect(drawn).toMatchObject({
      mode: 'diagram',
      golemId: builder,
      diagram: 'flowchart LR\n  Notes --> Cards',
      boardId: null,
    });
  });

  it('refuses action cards with no board, an unknown golem, and a busy one', async () => {
    const { baseUrl, store } = await start();
    const board = await newBoard(baseUrl);
    const sketch = await newSketch(baseUrl);
    const route = `/v1/sketches/${sketch.id}/send`;

    expect(
      await errorCode(call(baseUrl, 'POST', route, { golemId: builder, mode: 'cards' }), 409),
    ).toBe('sketch_unattached');
    expect(
      await errorCode(call(baseUrl, 'POST', route, { golemId: 'nope', mode: 'diagram' }), 400),
    ).toBe('unknown_golem');
    expect(await errorCode(call(baseUrl, 'POST', route, { golemId: builder }), 400)).toBe(
      'invalid_sketch',
    );
    expect(
      await errorCode(
        call(baseUrl, 'POST', '/v1/sketches/nope/send', { golemId: builder, mode: 'diagram' }),
        404,
      ),
    ).toBe('sketch_not_found');
    const card = await json<BoardCard>(
      call(baseUrl, 'POST', `/v1/boards/${board.id}/cards`, { title: 'Busy', golemId: builder }),
      201,
    );
    store.startCardRun(board.id, card.id, createdAt);
    expect(
      await errorCode(call(baseUrl, 'POST', route, { golemId: builder, mode: 'diagram' }), 409),
    ).toBe('golem_busy');
  });

  it('keeps the picture a chat message shows when the sketch is drawn again or deleted', async () => {
    const { baseUrl, store, shots } = await start();
    const sketch = await newSketch(baseUrl);
    await json(
      call(baseUrl, 'POST', `/v1/sketches/${sketch.id}/send`, {
        golemId: builder,
        mode: 'diagram',
      }),
      202,
    );
    await until(
      () => Promise.resolve(store.listMessages(builder) ?? []),
      (rows) => rows.some((message) => message.role === 'assistant'),
    );

    const drawn = await json<Sketch>(
      call(baseUrl, 'PATCH', `/v1/sketches/${sketch.id}`, { ink, imagePng: png }),
      200,
    );
    expect(pictureExists(shots, sketch.screenshotId)).toBe(true);

    await call(baseUrl, 'DELETE', `/v1/sketches/${sketch.id}`);
    expect(pictureExists(shots, sketch.screenshotId)).toBe(true);
    expect(pictureExists(shots, drawn.screenshotId)).toBe(false);
  });

  it('keeps the picture of a sketch when the chat message that showed it is deleted', async () => {
    const { baseUrl, store, shots } = await start();
    const sketch = await newSketch(baseUrl);
    await json(
      call(baseUrl, 'POST', `/v1/sketches/${sketch.id}/send`, {
        golemId: builder,
        mode: 'diagram',
      }),
      202,
    );
    const chat = await until(
      () => Promise.resolve(store.listMessages(builder) ?? []),
      (rows) => rows.some((message) => message.role === 'assistant'),
    );
    const prompt = chat.find((message) => message.role === 'user');

    await call(baseUrl, 'DELETE', `/v1/bots/${builder}/messages/${prompt?.id}`);
    expect(pictureExists(shots, sketch.screenshotId)).toBe(true);

    await call(baseUrl, 'DELETE', `/v1/bots/${builder}`);
    expect(pictureExists(shots, sketch.screenshotId)).toBe(true);
  });
});

describe('live sketch events', () => {
  it('tells the owner a sketch changed', async () => {
    const { baseUrl } = await start();
    const stop = new AbortController();
    const response = await fetch(`${baseUrl}/v1/events`, {
      headers: { authorization: `Bearer ${gatewayToken}` },
      signal: stop.signal,
    });
    const reader = response.body?.getReader();
    if (reader === undefined) {
      throw new Error('no stream body');
    }
    const decoder = new TextDecoder();
    await reader.read();

    await newSketch(baseUrl);

    let text = '';
    const deadline = Date.now() + 1500;
    while (!text.includes('sketch.changed') && Date.now() < deadline) {
      const chunk = await Promise.race([
        reader.read(),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 100)),
      ]);
      if (chunk !== null && !chunk.done) {
        text += decoder.decode(chunk.value);
      }
    }
    stop.abort();
    expect(text).toContain('{"type":"sketch.changed"}');
  });
});

describe('a board change that touches a sketch', () => {
  it('tells of the sketch when its board or card is renamed or deleted, not when a card moves', async () => {
    const { baseUrl, store } = await start();
    const board = await newBoard(baseUrl);
    const card = await newCard(baseUrl, board.id, 'Payment');
    const other = await newCard(baseUrl, board.id, 'Search');
    await newSketch(baseUrl, { cardId: card.id });
    let told = 0;
    store.onSketchChange(() => (told += 1));
    const after = async (change: () => Promise<unknown>): Promise<number> => {
      const before = told;
      await change();
      await new Promise((resolve) => setTimeout(resolve, 10));
      return told - before;
    };
    const boardRoute = `/v1/boards/${board.id}`;

    expect(
      await after(() =>
        call(baseUrl, 'POST', `${boardRoute}/cards/${other.id}/move`, {
          column: 'todo',
          position: 0,
        }),
      ),
    ).toBe(0);
    expect(
      await after(() =>
        call(baseUrl, 'PATCH', `${boardRoute}/cards/${other.id}`, { title: 'Find' }),
      ),
    ).toBe(0);
    expect(
      await after(() => call(baseUrl, 'PATCH', `${boardRoute}/cards/${card.id}`, { title: 'Pay' })),
    ).toBe(1);
    expect(await after(() => call(baseUrl, 'PATCH', boardRoute, { name: 'Store' }))).toBe(1);
    expect((await listSketches(baseUrl))[0]).toMatchObject({
      boardName: 'Store',
      cardTitle: 'Pay',
    });
    expect(await after(() => call(baseUrl, 'DELETE', boardRoute))).toBe(1);
  });
});

describe('pages a board kept before sketches', () => {
  it('become sketches of that board, with their picture under new ink', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-sketches-old-'));
    const file = path.join(dir, 'fauve.sqlite');
    const first = openBotStore(file);
    first.createBot({ id: builder, name: 'Builder', createdAt });
    const board = first.createBoard(
      { id: 'b1', name: 'Shop', description: '', context: '', autoRun: false },
      createdAt,
    );
    first.close();
    const db = new DatabaseSync(file);
    db.exec(`
      CREATE TABLE board_pages (
        id TEXT PRIMARY KEY,
        board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
        mode TEXT NOT NULL,
        golem_id TEXT REFERENCES bots(id) ON DELETE SET NULL,
        screenshot_id TEXT,
        diagram TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );
      INSERT INTO board_pages VALUES
        ('p1', 'b1', 'diagram', '${builder}', 'shot-1', 'flowchart LR\n  API --> DB', '2026-11-26T02:29:31.000Z');
    `);
    db.close();

    const store = openBotStore(file);
    cleanup = async () => {
      store.close();
      await rm(dir, { recursive: true, force: true });
    };

    expect(board).not.toBe('limit');
    expect(store.getSketch('p1')).toMatchObject({
      title: 'Diagram 2026-11-26 02:29:31',
      boardId: 'b1',
      cardId: null,
      mode: 'diagram',
      golemId: builder,
      screenshotId: 'shot-1',
      baseScreenshotId: 'shot-1',
      diagram: 'flowchart LR\n  API --> DB',
      ink: { width: 0, height: 0, strokes: [] },
      createdAt: '2026-11-26T02:29:31.000Z',
    });
    expect(store.sketchPictureInUse('shot-1')).toBe(true);
    expect(store.sketchPictureInUse('shot-2')).toBe(false);
  });
});
