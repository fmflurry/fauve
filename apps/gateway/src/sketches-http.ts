import {
  parseCreateSketchRequest,
  parseSendSketchRequest,
  parseUpdateSketchRequest,
  type Sketch,
  refusalWithIssue,
} from '@fauve/shared';
import type { ChatTurnDeps } from './chat-turn.js';
import { launchSketchDiagram } from './sketch-diagram.js';
import { launchSketch, sketchPrompt } from './sketch-run.js';
import type { SketchRefusal } from './sketch-store.js';
import type { BotStore } from './store.js';

type ApiError = { readonly error: { readonly code: string; readonly message: string } };

type JsonBody = { ok: true; value: unknown } | { ok: false; status: number; error: ApiError };

export type SketchesHttp = {
  readonly store: BotStore;
  readonly method: string;
  readonly path: string;
  read(): Promise<JsonBody>;
  write(status: number, body: unknown): void;
  now(): Date;
  newId(): string;
  chat(): ChatTurnDeps | null;
  savePng(png: string): string | null;
  dropPng(screenshotId: string): void;
  busy(golemId: string): boolean;
};

function failure(code: string, message: string): ApiError {
  return { error: { code, message } };
}

const sketchNotFound = failure('sketch_not_found', 'Sketch not found');
const invalidSketch = failure('invalid_sketch', 'The sketch request is invalid');
const invalidSketchImage = failure('invalid_sketch_image', 'The sketch is not a PNG picture');
const sendUnavailable = failure(
  'sketch_unavailable',
  'This gateway cannot send a sketch to an agent',
);

const refusals: Record<SketchRefusal, { status: number; body: ApiError }> = {
  limit: {
    status: 409,
    body: failure('sketch_limit', 'This server has the most sketches it can have'),
  },
  unknown_board: { status: 400, body: failure('unknown_board', 'The board does not exist') },
  unknown_card: { status: 400, body: failure('unknown_card', 'The card is not on that board') },
};

function decode(value: string | undefined): string {
  try {
    return decodeURIComponent(value ?? '');
  } catch {
    return '';
  }
}

export async function sketchRoutes(http: SketchesHttp): Promise<boolean> {
  const { method, path } = http;
  if (path === '/v1/sketches') {
    if (method === 'GET') {
      http.write(200, { sketches: http.store.listSketches() });
      return true;
    }
    if (method === 'POST') {
      await createSketch(http);
      return true;
    }
    return false;
  }
  const diagram = path.match(/^\/v1\/sketches\/([^/]+)\/diagram$/);
  if (diagram !== null && method === 'POST') {
    drawDiagram(http, decode(diagram[1]));
    return true;
  }
  const send = path.match(/^\/v1\/sketches\/([^/]+)\/send$/);
  if (send !== null && method === 'POST') {
    await sendToGolem(http, decode(send[1]));
    return true;
  }
  const one = path.match(/^\/v1\/sketches\/([^/]+)$/);
  if (one === null) {
    return false;
  }
  const id = decode(one[1]);
  if (method === 'GET') {
    const sketch = http.store.getSketch(id);
    http.write(sketch === null ? 404 : 200, sketch ?? sketchNotFound);
    return true;
  }
  if (method === 'PATCH') {
    await updateSketch(http, id);
    return true;
  }
  if (method === 'DELETE') {
    const gone = http.store.deleteSketch(id);
    if (gone === null) {
      http.write(404, sketchNotFound);
      return true;
    }
    for (const picture of new Set([gone.screenshotId, gone.baseScreenshotId])) {
      if (picture !== null) {
        http.dropPng(picture);
      }
    }
    http.write(204, null);
    return true;
  }
  return false;
}

function writeSketch(http: SketchesHttp, outcome: Sketch | SketchRefusal, status: number): void {
  if (typeof outcome === 'string') {
    http.write(refusals[outcome].status, refusals[outcome].body);
  } else {
    http.write(status, outcome);
  }
}

async function createSketch(http: SketchesHttp): Promise<void> {
  const body = await http.read();
  if (!body.ok) {
    http.write(body.status, body.error);
    return;
  }
  const parsed = parseCreateSketchRequest(body.value);
  if (!parsed.success) {
    http.write(400, refusalWithIssue(invalidSketch, parsed.error));
    return;
  }
  const screenshotId = http.savePng(parsed.data.imagePng);
  if (screenshotId === null) {
    http.write(400, invalidSketchImage);
    return;
  }
  const created = http.store.createSketch(
    {
      id: http.newId(),
      title: parsed.data.title,
      boardId: parsed.data.boardId ?? null,
      cardId: parsed.data.cardId ?? null,
      ink: parsed.data.ink,
      screenshotId,
    },
    http.now().toISOString(),
  );
  if (typeof created === 'string') {
    http.dropPng(screenshotId);
  }
  writeSketch(http, created, 201);
}

async function updateSketch(http: SketchesHttp, id: string): Promise<void> {
  const body = await http.read();
  if (!body.ok) {
    http.write(body.status, body.error);
    return;
  }
  const parsed = parseUpdateSketchRequest(body.value);
  if (!parsed.success) {
    http.write(400, refusalWithIssue(invalidSketch, parsed.error));
    return;
  }
  const before = http.store.getSketch(id);
  if (before === null) {
    http.write(404, sketchNotFound);
    return;
  }
  const { ink, imagePng, ...rest } = parsed.data;
  const screenshotId = imagePng === undefined ? null : http.savePng(imagePng);
  if (imagePng !== undefined && screenshotId === null) {
    http.write(400, invalidSketchImage);
    return;
  }
  const updated = http.store.updateSketch(
    id,
    {
      ...rest,
      ...(ink === undefined || screenshotId === null ? {} : { drawn: { ink, screenshotId } }),
    },
    http.now().toISOString(),
  );
  if (updated === null || typeof updated === 'string') {
    if (screenshotId !== null) {
      http.dropPng(screenshotId);
    }
    if (updated === null) {
      http.write(404, sketchNotFound);
    } else {
      writeSketch(http, updated, 200);
    }
    return;
  }
  if (screenshotId !== null && before.screenshotId !== null) {
    http.dropPng(before.screenshotId);
  }
  http.write(200, updated);
}

function drawDiagram(http: SketchesHttp, id: string): void {
  const sketch = http.store.getSketch(id);
  if (sketch === null) {
    http.write(404, sketchNotFound);
    return;
  }
  const deps = http.chat();
  if (deps === null) {
    http.write(503, failure('sketch_unavailable', 'This gateway cannot draw a diagram'));
    return;
  }
  if (sketch.screenshotId === null) {
    http.write(409, failure('sketch_empty', 'Draw on the sketch first'));
    return;
  }
  const pending = http.store.beginSketchDiagram(id, http.now().toISOString());
  if (pending === null) {
    http.write(404, sketchNotFound);
    return;
  }
  if (pending === 'pending') {
    http.write(409, failure('diagram_pending', 'The diagram of this sketch is being drawn'));
    return;
  }
  http.write(202, pending);
  launchSketchDiagram(deps, pending);
}

async function sendToGolem(http: SketchesHttp, id: string): Promise<void> {
  const body = await http.read();
  if (!body.ok) {
    http.write(body.status, body.error);
    return;
  }
  const parsed = parseSendSketchRequest(body.value);
  if (!parsed.success) {
    http.write(400, refusalWithIssue(invalidSketch, parsed.error));
    return;
  }
  const sketch = http.store.getSketch(id);
  if (sketch === null) {
    http.write(404, sketchNotFound);
    return;
  }
  const deps = http.chat();
  if (deps === null) {
    http.write(503, sendUnavailable);
    return;
  }
  const golem = http.store.getBot(parsed.data.golemId);
  if (golem === null) {
    http.write(400, failure('unknown_golem', 'The agent does not exist'));
    return;
  }
  if (http.store.golemShared(golem.id)) {
    http.write(400, failure('sealed_golem', 'An agent shared with a member cannot take a sketch'));
    return;
  }
  if (http.busy(golem.id) || http.store.runningGolems().has(golem.id)) {
    http.write(409, failure('golem_busy', 'The agent is working; send the sketch when it is free'));
    return;
  }
  if (sketch.screenshotId === null) {
    http.write(409, failure('sketch_empty', 'Draw on the sketch first'));
    return;
  }
  const board = sketch.boardId === null ? null : http.store.getBoard(sketch.boardId);
  if (parsed.data.mode === 'cards' && board === null) {
    http.write(
      409,
      failure('sketch_unattached', 'Put the sketch on a board first, so its cards have a board'),
    );
    return;
  }
  const content = sketchPrompt(
    { title: sketch.title, board, cardTitle: sketch.cardTitle },
    parsed.data.mode,
    parsed.data.note ?? null,
  );
  http.write(202, { started: { golemId: golem.id, mode: parsed.data.mode } });
  launchSketch(
    deps,
    golem.id,
    { content, screenshotId: sketch.screenshotId, requestId: http.newId() },
    { sketchId: sketch.id, title: sketch.title, mode: parsed.data.mode },
  );
}
