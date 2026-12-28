import { mkdtemp, rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Sketch, SketchInk, SketchSummary } from '@fauve/shared';
import { samplePng } from './computer.js';
import type { ModelChunk, ModelProvider, ModelTurn } from './echo-provider.js';
import { createGatewayServer } from './server.js';
import { diagramOf, sketchDiagramInstructions, sketchTexts } from './sketch-diagram.js';
import { sketchDiagramLost } from './sketch-store.js';
import { openBotStore, type BotStore } from './store.js';

const chatTurns = vi.hoisted(() => ({ calls: 0 }));
vi.mock('./chat-turn.js', async (original) => {
  const real = await original<typeof import('./chat-turn.js')>();
  return {
    ...real,
    runChatTurn: (...args: Parameters<typeof real.runChatTurn>) => {
      chatTurns.calls += 1;
      return real.runChatTurn(...args);
    },
  };
});

const gatewayToken = 'g'.repeat(40);
const builder = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';
const createdAt = '2026-12-06T10:00:00.000Z';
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
  shapes: [
    { kind: 'text', colour: '#1f2937', size: 16, from: [300, 40], text: 'Pay' },
    { kind: 'text', colour: '#1f2937', size: 16, from: [20, 40], text: 'Cart' },
    { kind: 'rect', colour: '#1f2937', width: 2, from: [0, 0], to: [90, 90] },
  ],
};

class HeldProvider implements ModelProvider {
  readonly id = 'echo' as const;
  readonly turns: ModelTurn[] = [];
  private release: (() => void) | null = null;
  private readonly gate = new Promise<void>((resolve) => (this.release = resolve));
  constructor(private readonly answer: () => string) {}
  open(): void {
    this.release?.();
  }
  async *complete(turn: ModelTurn): AsyncIterable<ModelChunk> {
    this.turns.push(turn);
    await this.gate;
    yield this.answer();
  }
}

let cleanup: (() => Promise<void>) | undefined;

beforeEach(() => {
  chatTurns.calls = 0;
});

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
  provider: ModelProvider,
  dbPath?: string,
): Promise<{ baseUrl: string; store: BotStore }> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-sketch-diagram-'));
  const store = openBotStore(dbPath ?? path.join(dir, 'fauve.sqlite'));
  if (store.getBot(builder) === null) {
    store.createBot({ id: builder, name: 'Chef des Golems', createdAt });
  }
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
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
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
  return { baseUrl: `http://127.0.0.1:${address.port}`, store };
}

function call(baseUrl: string, method: string, route: string, body?: unknown): Promise<Response> {
  return fetch(`${baseUrl}${route}`, {
    method,
    headers: {
      authorization: `Bearer ${gatewayToken}`,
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

async function until<T>(read: () => Promise<T>, done: (value: T) => boolean): Promise<T> {
  for (let attempt = 0; attempt < 500; attempt += 1) {
    const value = await read();
    if (done(value)) {
      return value;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('condition never held');
}

function newSketch(baseUrl: string): Promise<Sketch> {
  return json<Sketch>(
    call(baseUrl, 'POST', '/v1/sketches', { title: 'Checkout flow', ink, imagePng: png }),
    201,
  );
}

const readSketch = (baseUrl: string, id: string) =>
  json<Sketch>(call(baseUrl, 'GET', `/v1/sketches/${id}`), 200);

const mermaid = ['```mermaid', 'flowchart LR', '  Cart --> Pay', '```'].join('\n');

describe('To Mermaid, drawn by the gateway itself', () => {
  it('goes pending, then done, with no golem, no chat turn, and no chat row', async () => {
    const provider = new HeldProvider(() => mermaid);
    const { baseUrl, store } = await start(provider);
    const sketch = await newSketch(baseUrl);

    const started = await json<Sketch>(
      call(baseUrl, 'POST', `/v1/sketches/${sketch.id}/diagram`),
      202,
    );
    expect(started).toMatchObject({ diagramStatus: 'pending', diagramError: null, diagram: '' });
    const listed = await json<{ sketches: SketchSummary[] }>(
      call(baseUrl, 'GET', '/v1/sketches'),
      200,
    );
    expect(listed.sketches[0]?.diagramStatus).toBe('pending');
    const again = await json<{ error: { code: string } }>(
      call(baseUrl, 'POST', `/v1/sketches/${sketch.id}/diagram`),
      409,
    );
    expect(again.error.code).toBe('diagram_pending');

    provider.open();
    const drawn = await until(
      () => readSketch(baseUrl, sketch.id),
      (read) => read.diagramStatus !== 'pending',
    );

    expect(drawn).toMatchObject({
      diagramStatus: 'done',
      diagramError: null,
      mode: 'diagram',
      golemId: null,
      diagram: 'flowchart LR\n  Cart --> Pay',
    });
    expect(chatTurns.calls).toBe(0);
    expect(store.listMessages(builder)).toEqual([]);
    expect(store.runningGolems().size).toBe(0);
    expect(provider.turns).toHaveLength(1);
    const turn = provider.turns[0];
    expect(turn?.instructions).toBe(sketchDiagramInstructions);
    expect(turn?.botId).toBe('fauve-sketch');
    expect(turn?.images).toEqual([{ mimeType: 'image/png', data: png }]);
    expect(turn?.messages[0]?.content).toContain('Cart\nPay');
    expect(turn?.messages[0]?.content).toContain('Checkout flow');
  });

  it('fails with the reason when the model sends no diagram, and keeps the one it had', async () => {
    const provider = new HeldProvider(() => 'Sorry, I cannot read this.');
    const { baseUrl, store } = await start(provider);
    const sketch = await newSketch(baseUrl);
    store.recordSketchAnswer(
      sketch.id,
      { mode: 'diagram', golemId: builder, diagram: 'flowchart LR\n  Old --> One' },
      createdAt,
    );

    await json(call(baseUrl, 'POST', `/v1/sketches/${sketch.id}/diagram`), 202);
    provider.open();
    const failed = await until(
      () => readSketch(baseUrl, sketch.id),
      (read) => read.diagramStatus !== 'pending',
    );

    expect(failed).toMatchObject({
      diagramStatus: 'failed',
      diagramError: 'The model answered without a Mermaid diagram',
      diagram: 'flowchart LR\n  Old --> One',
    });
    expect(chatTurns.calls).toBe(0);
    expect(store.listMessages(builder)).toEqual([]);

    const retried = await json<Sketch>(
      call(baseUrl, 'POST', `/v1/sketches/${sketch.id}/diagram`),
      202,
    );
    expect(retried).toMatchObject({ diagramStatus: 'pending', diagramError: null });
  });

  it('fails when the model throws', async () => {
    const provider: ModelProvider = {
      id: 'echo',
      // eslint-disable-next-line require-yield
      async *complete(): AsyncIterable<ModelChunk> {
        throw new Error('The agent is not signed in');
      },
    };
    const { baseUrl } = await start(provider);
    const sketch = await newSketch(baseUrl);

    await json(call(baseUrl, 'POST', `/v1/sketches/${sketch.id}/diagram`), 202);
    const failed = await until(
      () => readSketch(baseUrl, sketch.id),
      (read) => read.diagramStatus !== 'pending',
    );

    expect(failed).toMatchObject({
      diagramStatus: 'failed',
      diagramError: 'The agent is not signed in',
    });
  });

  it('leaves Send to a golem as it was: that path still runs the golem’s chat turn', async () => {
    const provider = new HeldProvider(() => mermaid);
    provider.open();
    const { baseUrl } = await start(provider);
    const sketch = await newSketch(baseUrl);

    await json(
      call(baseUrl, 'POST', `/v1/sketches/${sketch.id}/send`, {
        golemId: builder,
        mode: 'diagram',
      }),
      202,
    );
    const drawn = await until(
      () => readSketch(baseUrl, sketch.id),
      (read) => read.diagram.length > 0,
    );

    expect(chatTurns.calls).toBe(1);
    expect(drawn).toMatchObject({ golemId: builder, diagramStatus: null });
  });

  it('answers 404 for a sketch that does not exist', async () => {
    const { baseUrl } = await start(new HeldProvider(() => mermaid));
    const body = await json<{ error: { code: string } }>(
      call(baseUrl, 'POST', '/v1/sketches/nope/diagram'),
      404,
    );
    expect(body.error.code).toBe('sketch_not_found');
  });

  it('a golem’s own answer clears the gateway’s run status', async () => {
    const provider = new HeldProvider(() => mermaid);
    const { baseUrl, store } = await start(provider);
    const sketch = await newSketch(baseUrl);
    await json(call(baseUrl, 'POST', `/v1/sketches/${sketch.id}/diagram`), 202);
    provider.open();
    await until(
      () => readSketch(baseUrl, sketch.id),
      (read) => read.diagramStatus === 'done',
    );

    const answered = store.recordSketchAnswer(
      sketch.id,
      { mode: 'cards', golemId: builder, diagram: '' },
      createdAt,
    );

    expect(answered).toMatchObject({ diagramStatus: null, golemId: builder });
  });
});

describe('a run lost to a restart', () => {
  it('starts again as failed, so the pad offers Retry', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-sketch-lost-'));
    const file = path.join(dir, 'fauve.sqlite');
    const first = openBotStore(file);
    first.createBot({ id: builder, name: 'Chef des Golems', createdAt });
    const made = first.createSketch(
      { id: 's1', title: 'Flow', boardId: null, cardId: null, ink, screenshotId: 'shot-1' },
      createdAt,
    );
    expect(typeof made).not.toBe('string');
    expect(first.beginSketchDiagram('s1', createdAt)).toMatchObject({ diagramStatus: 'pending' });
    first.close();

    const again = openBotStore(file);
    expect(again.getSketch('s1')).toMatchObject({
      diagramStatus: 'failed',
      diagramError: sketchDiagramLost,
    });
    again.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('adds the two columns to a sketches table made before them', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-sketch-old-'));
    const file = path.join(dir, 'fauve.sqlite');
    openBotStore(file).close();
    const db = new DatabaseSync(file);
    db.exec('ALTER TABLE sketches DROP COLUMN diagram_status');
    db.exec('ALTER TABLE sketches DROP COLUMN diagram_error');
    db.close();

    const reopened = openBotStore(file);
    const made = reopened.createSketch(
      { id: 's2', title: 'Flow', boardId: null, cardId: null, ink, screenshotId: null },
      createdAt,
    );
    expect(made).toMatchObject({ diagramStatus: null, diagramError: null });
    reopened.close();
    await rm(dir, { recursive: true, force: true });
  });
});

describe('the diagram in a reply', () => {
  it('takes the first mermaid block, or a bare source', () => {
    expect(diagramOf(`Here:\n${mermaid}\nDone.`)).toBe('flowchart LR\n  Cart --> Pay');
    expect(diagramOf('flowchart TD\n  A --> B')).toBe('flowchart TD\n  A --> B');
    expect(diagramOf('No diagram here')).toBeNull();
  });

  it('reads the typed words top to bottom, then left to right', () => {
    expect(sketchTexts(ink)).toEqual(['Cart', 'Pay']);
    expect(sketchTexts({ width: 0, height: 0, strokes: [] })).toEqual([]);
  });
});
