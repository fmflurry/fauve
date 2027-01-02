import {
  attachmentMaxLabel,
  boardAnswer,
  cardAttachmentMaxBytes,
  type Board,
  type BoardCard,
  isPullRequestRepo,
  type MoveCardRequest,
  parseArchivedCards,
  parseBoard,
  parseBoardActivityList,
  parseCardHistory,
  parseBoardCard,
  parseBoardList,
  parseCreateBoardRequest,
  parseSendMessageRequest,
  stripHiddenText,
  parseCreateCardRequest,
  parseMoveCardRequest,
  parseRunCardRequest,
  parseUpdateBoardRequest,
  parseUpdateCardRequest,
  refusalWithIssue,
} from '@fauve/shared';
import { newAttachmentToken, removeOwnerFile, storeOwnerFile } from './attachments.js';
import { launch, runReady, startCard, steerCard, stopCard, stopWaiting } from './board-run.js';
import { checkCardPulls, mergeCardPulls } from './board-prs.js';
import type { BoardRefusal, CardRefusal } from './board-store.js';
import { syncProjectChannel } from './project-channel.js';
import { redactOwnerMessage } from './owner-secrets.js';
import { isPlainChat, type ChatTurnDeps } from './chat-turn.js';
import type { BotStore } from './store.js';

type ApiError = { readonly error: { readonly code: string; readonly message: string } };

type JsonBody = { ok: true; value: unknown } | { ok: false; status: number; error: ApiError };

export type BoardsHttp = {
  readonly store: BotStore;
  checkCoder(defaults: NonNullable<Board['coderDefaults']>): string | null;
  readonly method: string;
  readonly path: string;
  readonly query: URLSearchParams;
  read(): Promise<JsonBody>;
  readBytes(limit: number): Promise<Buffer | null>;
  header(name: string): string | undefined;
  readonly attachmentsRoot: string;
  write(status: number, body: unknown): void;
  now(): Date;
  newId(): string;
  chat(): ChatTurnDeps | null;
  senderId(): string;
  readonly steerTimeoutMs: number;
  readonly prWatch: Parameters<typeof checkCardPulls>[1];
  cleanMergedCard(cardId: string): Promise<void> | undefined;
};

function failure(code: string, message: string): ApiError {
  return { error: { code, message } };
}

const boardNotFound = failure('board_not_found', 'Board not found');
const cardNotFound = failure('card_not_found', 'Card not found');
const invalidBoard = failure('invalid_board', 'The board request is invalid');
const invalidCard = failure('invalid_card', 'The card request is invalid');
const boardLimit = failure('board_limit', 'This server has the most boards it can have');
const cardRunning = failure('card_running', 'The card is running; stop it first');
const cardNotRunning = failure('card_not_running', 'The card is not running');
const runUnavailable = failure('run_unavailable', 'This gateway cannot run an agent turn');
const attachmentNotFound = failure('attachment_not_found', 'Attachment not found');
const attachmentLimit = failure('attachment_limit', 'This card has the most files it can have');
const attachmentTooLarge = failure(
  'attachment_too_large',
  `A card file is ${attachmentMaxLabel} at most`,
);
const attachmentEmpty = failure('invalid_attachment', 'The file is empty');
const notSteerable = failure(
  'not_steerable',
  'The agent cannot take a message in this run now; try again in a moment or stop the card',
);

const cardRefusals: Record<CardRefusal, { status: number; body: ApiError }> = {
  invalid: { status: 400, body: invalidCard },
  unknown_golem: { status: 400, body: failure('unknown_golem', 'The agent does not exist') },
  sealed_golem: {
    status: 400,
    body: failure('sealed_golem', 'An agent shared with a member cannot take board cards'),
  },
  unknown_dependency: {
    status: 400,
    body: failure('unknown_dependency', 'A dependency is not a card of this board'),
  },
  cycle: { status: 400, body: failure('dependency_cycle', 'The dependencies would form a loop') },
  running: { status: 409, body: cardRunning },
  limit: { status: 409, body: failure('card_limit', 'This board has the most cards it can have') },
};

const boardRefusals: Record<BoardRefusal, { status: number; body: ApiError }> = {
  invalid: { status: 400, body: invalidBoard },
  unknown_golem: cardRefusals.unknown_golem,
  sealed_golem: cardRefusals.sealed_golem,
};

const runRefusals = {
  no_golem: { status: 409, body: failure('card_unassigned', 'Pick an agent for the card first') },
  unknown_golem: { status: 409, body: failure('unknown_golem', 'The agent does not exist') },
  sealed_golem: {
    status: 409,
    body: failure('sealed_golem', 'An agent shared with a member cannot take board cards'),
  },
  blocked: {
    status: 409,
    body: failure('card_blocked', 'A card this one depends on is not done yet'),
  },
  running: { status: 409, body: cardRunning },
} as const;

function decode(value: string | undefined): string {
  try {
    return decodeURIComponent(value ?? '');
  } catch {
    return '';
  }
}

export async function boardRoutes(http: BoardsHttp): Promise<boolean> {
  const { method, path } = http;
  if (path === '/v1/boards') {
    if (method === 'GET') {
      const list = parseBoardList({ boards: http.store.listBoards() });
      if (!list.success) http.write(500, invalidBoard);
      else http.write(200, { boards: list.data.boards.map(boardAnswer) });
      return true;
    }
    if (method === 'POST') {
      await createBoard(http);
      return true;
    }
    return false;
  }
  if (path === '/v1/boards/activity') {
    if (method === 'GET') {
      activity(http);
      return true;
    }
    return false;
  }
  const archive = path.match(/^\/v1\/boards\/([^/]+)\/archive$/);
  if (archive !== null && method === 'GET') {
    const result = parseArchivedCards({ cards: http.store.archivedCards(decode(archive[1])) });
    http.write(result.success ? 200 : 500, result.data ?? invalidCard);
    return true;
  }
  const channel = path.match(/^\/v1\/boards\/([^/]+)\/channel$/);
  if (channel !== null && method === 'POST') {
    openProjectChannel(http, decode(channel[1]));
    return true;
  }
  const runAll = path.match(/^\/v1\/boards\/([^/]+)\/run$/);
  if (runAll !== null && method === 'POST') {
    runWave(http, decode(runAll[1]));
    return true;
  }
  const history = path.match(/^\/v1\/boards\/([^/]+)\/cards\/([^/]+)\/history$/);
  if (history && method === 'GET') {
    const page = http.store.cardHistory(
      decode(history[1]),
      decode(history[2]),
      http.query.get('before'),
    );
    if (!page) {
      http.write(404, cardNotFound);
    } else {
      const result = parseCardHistory(page);
      http.write(result.success ? 200 : 500, result.data ?? invalidCard);
    }
    return true;
  }
  const cards = path.match(/^\/v1\/boards\/([^/]+)\/cards$/);
  if (cards !== null && method === 'POST') {
    await createCard(http, decode(cards[1]));
    return true;
  }
  const action = path.match(
    /^\/v1\/boards\/([^/]+)\/cards\/([^/]+)\/(move|run|stop|archive|restore|message)$/,
  );
  if (action !== null && method === 'POST') {
    const boardId = decode(action[1]);
    const cardId = decode(action[2]);
    if (action[3] === 'move') {
      await moveCard(http, boardId, cardId);
    } else if (action[3] === 'run') {
      await runOne(http, boardId, cardId);
    } else if (action[3] === 'stop') {
      stopOne(http, boardId, cardId);
    } else if (action[3] === 'message') {
      await messageOne(http, boardId, cardId);
    } else if (action[3] === 'archive') {
      archiveOne(http, boardId, cardId);
    } else {
      restoreOne(http, boardId, cardId);
    }
    return true;
  }
  const files = path.match(/^\/v1\/boards\/([^/]+)\/cards\/([^/]+)\/attachments$/);
  if (files !== null && method === 'POST') {
    await attachOne(http, decode(files[1]), decode(files[2]));
    return true;
  }
  const file = path.match(/^\/v1\/boards\/([^/]+)\/cards\/([^/]+)\/attachments\/([^/]+)$/);
  if (file !== null && method === 'DELETE') {
    detachOne(http, decode(file[1]), decode(file[2]), decode(file[3]));
    return true;
  }
  const card = path.match(/^\/v1\/boards\/([^/]+)\/cards\/([^/]+)$/);
  if (card !== null) {
    return cardRoute(http, decode(card[1]), decode(card[2]));
  }
  const board = path.match(/^\/v1\/boards\/([^/]+)$/);
  if (board !== null) {
    return boardRoute(http, decode(board[1]));
  }
  return false;
}

function writeBoard(http: BoardsHttp, board: Board | null, status = 200): void {
  if (!board) {
    http.write(404, boardNotFound);
    return;
  }
  // Validate at the wire boundary as well as on the client. A preview
  // must never replace the full task seen by the worker or stored in SQLite.
  const parsed = parseBoard(board);
  if (!parsed.success) {
    http.write(500, invalidBoard);
    return;
  }
  const answer = boardAnswer(parsed.data);
  const repo = http.prWatch?.config.repo;
  http.write(
    status,
    repo && isPullRequestRepo(repo) ? { ...answer, pullRequestRepo: repo } : answer,
  );
}

async function boardRoute(http: BoardsHttp, id: string): Promise<boolean> {
  if (http.method === 'GET') {
    writeBoard(http, http.store.getBoard(id));
    return true;
  }
  if (http.method === 'PATCH') {
    const body = await http.read();
    if (!body.ok) {
      http.write(body.status, body.error);
      return true;
    }
    const parsed = parseUpdateBoardRequest(body.value);
    if (!parsed.success) {
      http.write(400, refusalWithIssue(invalidBoard, parsed.error));
      return true;
    }
    if (invalidCoder(http, parsed.data.coderDefaults)) return true;
    const updated = http.store.updateBoard(id, parsed.data, http.now().toISOString());
    if (typeof updated === 'string') {
      http.write(boardRefusals[updated].status, boardRefusals[updated].body);
      return true;
    }
    writeBoard(http, updated);
    return true;
  }
  if (http.method === 'DELETE') {
    const result = deleteBoard(http.store, id, http.attachmentsRoot);
    if (result === 'running') http.write(409, cardRunning);
    else if (!result) http.write(404, boardNotFound);
    else http.write(204, null);
    return true;
  }
  return false;
}

async function cardRoute(http: BoardsHttp, boardId: string, cardId: string): Promise<boolean> {
  if (http.method === 'PATCH') {
    const body = await http.read();
    if (!body.ok) {
      http.write(body.status, body.error);
      return true;
    }
    const parsed = parseUpdateCardRequest(body.value);
    if (!parsed.success) {
      http.write(400, refusalWithIssue(invalidCard, parsed.error));
      return true;
    }
    const updated = http.store.updateCard(boardId, cardId, parsed.data, http.now().toISOString());
    writeCard(http, updated, 200);
    return true;
  }
  if (http.method === 'DELETE') {
    const before = http.store.getCard(boardId, cardId);
    const outcome = http.store.deleteCard(boardId, cardId, http.now().toISOString());
    if (outcome === null) {
      http.write(404, cardNotFound);
    } else if (outcome === 'running') {
      http.write(409, cardRunning);
    } else {
      removeFiles(http, before === null ? [] : [before]);
      http.write(204, null);
    }
    return true;
  }
  return false;
}

export function deleteBoard(
  store: BotStore,
  id: string,
  attachmentsRoot: string,
): boolean | 'running' {
  const board = store.getBoard(id);
  if (!board) return false;
  if (board.cards.some((card) => card.column === 'running' || card.workItemReview === 'creating'))
    return 'running';
  const cards = [...board.cards, ...store.archivedCards(id)];
  if (!store.deleteBoard(id)) return false;
  removeFiles({ attachmentsRoot }, cards);
  return true;
}

function removeFiles(http: Pick<BoardsHttp, 'attachmentsRoot'>, cards: readonly BoardCard[]): void {
  for (const card of cards) {
    for (const attachment of card.attachments) {
      removeOwnerFile(http.attachmentsRoot, attachment);
    }
  }
}

async function attachOne(http: BoardsHttp, boardId: string, cardId: string): Promise<void> {
  const declared = Number(http.header('content-length'));
  const tooLong = Number.isFinite(declared) && declared > cardAttachmentMaxBytes;
  const bytes = await http.readBytes(tooLong ? 0 : cardAttachmentMaxBytes);
  if (bytes === null) {
    http.write(413, attachmentTooLarge);
    return;
  }
  const card = http.store.getCard(boardId, cardId);
  if (card === null || card.archivedAt !== null) {
    http.write(404, http.store.getBoard(boardId) === null ? boardNotFound : cardNotFound);
    return;
  }
  if (card.column === 'running') {
    http.write(409, cardRunning);
    return;
  }
  const stored = storeOwnerFile({
    root: http.attachmentsRoot,
    id: http.newId(),
    token: newAttachmentToken(),
    name: http.query.get('name') ?? '',
    declaredMime: http.header('content-type') ?? null,
    bytes,
  });
  if (!stored.ok) {
    http.write(
      stored.reason === 'too_large' ? 413 : 400,
      stored.reason === 'too_large' ? attachmentTooLarge : attachmentEmpty,
    );
    return;
  }
  const attached = http.store.attachToCard(boardId, cardId, stored.file, http.now().toISOString());
  if (typeof attached !== 'object' || attached === null) {
    removeOwnerFile(http.attachmentsRoot, stored.file);
    if (attached === 'limit') {
      http.write(409, attachmentLimit);
    } else if (attached === 'running') {
      http.write(409, cardRunning);
    } else {
      http.write(404, cardNotFound);
    }
    return;
  }
  writeCard(http, attached, 201);
}

function detachOne(http: BoardsHttp, boardId: string, cardId: string, attachmentId: string): void {
  const outcome = http.store.detachFromCard(
    boardId,
    cardId,
    attachmentId,
    http.now().toISOString(),
  );
  if (outcome === null) {
    http.write(
      404,
      http.store.getCard(boardId, cardId) === null ? cardNotFound : attachmentNotFound,
    );
    return;
  }
  if (outcome === 'running') {
    http.write(409, cardRunning);
    return;
  }
  removeOwnerFile(http.attachmentsRoot, outcome.removed);
  writeCard(http, outcome.card, 200);
}

function writeCard(http: BoardsHttp, outcome: unknown, status: number): void {
  if (outcome === null) {
    http.write(404, cardNotFound);
  } else if (typeof outcome === 'string' && outcome in cardRefusals) {
    const refusal = cardRefusals[outcome as CardRefusal];
    http.write(refusal.status, refusal.body);
  } else {
    const parsed = parseBoardCard(outcome);
    http.write(parsed.success ? status : 500, parsed.data ?? invalidCard);
  }
}

function invalidCoder(http: BoardsHttp, defaults: Board['coderDefaults']) {
  if (!defaults) return false;
  const error = http.checkCoder(defaults);
  if (error) http.write(400, failure('invalid_coder_defaults', error));
  return !!error;
}

async function createBoard(http: BoardsHttp): Promise<void> {
  const body = await http.read();
  if (!body.ok) {
    http.write(body.status, body.error);
    return;
  }
  const parsed = parseCreateBoardRequest(body.value);
  if (!parsed.success) {
    http.write(400, refusalWithIssue(invalidBoard, parsed.error));
    return;
  }
  if (invalidCoder(http, parsed.data.coderDefaults)) return;
  const created = http.store.createBoard(
    {
      id: http.newId(),
      name: parsed.data.name,
      description: parsed.data.description ?? '',
      context: parsed.data.context ?? '',
      coderDefaults: parsed.data.coderDefaults,
      requirePrMerge: parsed.data.requirePrMerge ?? true,
      azureProjectUrl: parsed.data.azureProjectUrl,
      syncWorkItemStates: parsed.data.syncWorkItemStates,
      resolutionDefaults: parsed.data.resolutionDefaults,
      autoRun: parsed.data.autoRun ?? false,
      defaultGolemId: parsed.data.defaultGolemId ?? null,
      scope: parsed.data.scope ?? 'personal',
      color: parsed.data.color ?? null,
      golemIds: parsed.data.golemIds ?? [],
    },
    http.now().toISOString(),
  );
  if (created === 'limit') {
    http.write(409, boardLimit);
    return;
  }
  if (typeof created === 'string') {
    http.write(boardRefusals[created].status, boardRefusals[created].body);
    return;
  }
  writeBoard(http, created, 201);
}

function openProjectChannel(http: BoardsHttp, boardId: string): void {
  if (http.store.getBoard(boardId) === null) {
    http.write(404, boardNotFound);
    return;
  }
  const outcome = syncProjectChannel(
    http.store,
    http.store,
    boardId,
    http.now().toISOString(),
    () => http.newId(),
  );
  if (outcome === null) {
    http.write(
      409,
      failure('project_no_golem', 'Give a card of this board an agent, or add one in Edit board'),
    );
    return;
  }
  if (outcome === 'limit') {
    http.write(409, failure('channel_limit', 'This server has the most channels it can have'));
    return;
  }
  http.write(outcome.created ? 201 : 200, http.store.getChannel(outcome.channel.id));
}

async function createCard(http: BoardsHttp, boardId: string): Promise<void> {
  const body = await http.read();
  if (!body.ok) {
    http.write(body.status, body.error);
    return;
  }
  const parsed = parseCreateCardRequest(body.value);
  if (!parsed.success) {
    http.write(400, refusalWithIssue(invalidCard, parsed.error));
    return;
  }
  const created = http.store.createCard(
    boardId,
    {
      id: http.newId(),
      title: parsed.data.title,
      description: parsed.data.description ?? '',
      workItemUrl: parsed.data.workItemUrl,
      addPullRequests: parsed.data.addPullRequests,
      column: parsed.data.column ?? 'backlog',
      reason: parsed.data.reason,
      priority: parsed.data.priority ?? 'normal',
      tags: parsed.data.tags ?? [],
      ...(parsed.data.golemId === undefined ? {} : { golemId: parsed.data.golemId }),
      dependsOn: parsed.data.dependsOn ?? [],
    },
    http.now().toISOString(),
  );
  if (created === null) {
    http.write(404, boardNotFound);
    return;
  }
  writeCard(http, created, 201);
}

async function moveCard(http: BoardsHttp, boardId: string, cardId: string): Promise<void> {
  const body = await http.read();
  if (!body.ok) {
    http.write(body.status, body.error);
    return;
  }
  const parsed = parseMoveCardRequest(body.value);
  if (!parsed.success) {
    http.write(400, refusalWithIssue(invalidCard, parsed.error));
    return;
  }
  if (parsed.data.mergeCheck) {
    await completeLinkedCard(
      http,
      boardId,
      cardId,
      parsed.data.position,
      parsed.data.mergeCheck,
      parsed.data.reason,
    );
    return;
  }
  const before = http.store.getCard(boardId, cardId)?.column;
  const moved = http.store.moveCard(
    boardId,
    cardId,
    parsed.data.column,
    parsed.data.position,
    http.now().toISOString(),
    { reason: parsed.data.reason },
  );
  writeCard(http, moved, 200);
  if (before !== 'done' && typeof moved === 'object' && moved?.column === 'done')
    startNext(http, boardId, cardId);
}

function startNext(http: BoardsHttp, boardId: string, after?: string): void {
  if (!http.store.getBoard(boardId)?.autoRun) return;
  const deps = http.chat();
  if (deps) runReady(deps, boardId, null, after);
}

async function completeLinkedCard(
  http: BoardsHttp,
  boardId: string,
  cardId: string,
  position: number,
  check: NonNullable<MoveCardRequest['mergeCheck']>,
  reason?: string,
): Promise<void> {
  let merges = '';
  const changed = () =>
    http.write(
      409,
      failure(
        'card_changed',
        `${merges}The card changed. Check it again before moving it to Done.`,
      ),
    );
  const matches = (card: BoardCard | null) =>
    card?.archivedAt === null &&
    card.column === check.column &&
    card.updatedAt === check.updatedAt &&
    card.runCount === check.runCount &&
    card.pullRequests?.length === check.pullRequests.length &&
    card.pullRequests.every((link, i) => link === check.pullRequests[i]);
  const card = http.store.getCard(boardId, cardId);
  if (!card || !matches(card)) return changed();
  if (!check.force) {
    const settle = check.merge ? mergeCardPulls : checkCardPulls;
    const result = await settle(card.pullRequests ?? [], http.prWatch, undefined, card.checkedOut);
    if (typeof result === 'object' && 'refused' in result) merges = `${result.refused} `;
    else if (check.merge && result === 'merged') merges = 'The merge went through. ';
    const latest = http.store.getCard(boardId, cardId);
    if (latest?.column === 'done' && latest.archivedAt === null) {
      writeCard(http, latest, 200);
      return;
    }
    if (!matches(latest)) return changed();
    if (result === 'unavailable') {
      http.write(
        503,
        failure(
          'pr_unavailable',
          'GitHub could not confirm the merge status. The card stayed in place.',
        ),
      );
      return;
    }
    if (result !== 'merged') {
      http.write(
        409,
        'refused' in result
          ? failure('pr_merge_refused', result.refused)
          : failure('pr_unmerged', `PR ${result.unmerged} has not merged yet.`),
      );
      return;
    }
  }
  const moved = http.store.moveCard(boardId, cardId, 'done', position, http.now().toISOString(), {
    ownerDone: card,
    reason,
  });
  if (!moved || moved === 'running') {
    changed();
    return;
  }
  writeCard(http, moved, 200);
  if (!check.force) await http.cleanMergedCard(cardId);
  startNext(http, boardId, cardId);
}

async function runOne(http: BoardsHttp, boardId: string, cardId: string): Promise<void> {
  const body = await http.read();
  if (!body.ok) {
    http.write(body.status, body.error);
    return;
  }
  const parsed = parseRunCardRequest(body.value);
  if (!parsed.success) {
    http.write(400, refusalWithIssue(invalidCard, parsed.error));
    return;
  }
  const deps = http.chat();
  if (deps === null) {
    http.write(503, runUnavailable);
    return;
  }
  const before = http.store.getBoard(boardId);
  const started = startCard(deps, boardId, cardId);
  const card = before?.cards.find((entry) => entry.id === cardId) ?? null;
  if (started === null || before === null || card === null) {
    http.write(404, before === null ? boardNotFound : cardNotFound);
    return;
  }
  if (typeof started === 'string') {
    http.write(runRefusals[started].status, runRefusals[started].body);
    return;
  }
  writeCard(http, started, 202);
  launch(deps, before, { ...card, column: started.column }, parsed.data.feedback ?? null);
}

function stopOne(http: BoardsHttp, boardId: string, cardId: string): void {
  if (http.store.getCard(boardId, cardId) === null) {
    http.write(404, cardNotFound);
    return;
  }
  if (!stopCard(cardId) && !stopWaiting(http.store, cardId, http.now().toISOString(), boardId)) {
    http.write(409, cardNotRunning);
    return;
  }
  http.write(202, { ok: true });
}

function messageError(content: string): ApiError {
  return failure(
    'invalid_message',
    stripHiddenText(content).trim().length === 0 ? 'Message is empty' : 'Message is too long',
  );
}

async function messageOne(http: BoardsHttp, boardId: string, cardId: string): Promise<void> {
  const body = await http.read();
  if (!body.ok) {
    http.write(body.status, body.error);
    return;
  }
  const value: unknown = body.value;
  const content =
    typeof value === 'object' && value !== null && 'content' in value
      ? typeof value.content === 'string'
        ? value.content
        : ''
      : '';
  const parsed = parseSendMessageRequest({ content });
  if (!parsed.success) {
    http.write(400, messageError(content));
    return;
  }
  if (!isPlainChat(parsed.data.content)) {
    http.write(
      400,
      failure('invalid_message', 'A command cannot go into a running card; send it in the chat'),
    );
    return;
  }
  if (http.store.getBoard(boardId) === null) {
    http.write(404, boardNotFound);
    return;
  }
  const card = http.store.getCard(boardId, cardId);
  if (card === null) {
    http.write(404, cardNotFound);
    return;
  }
  if (card.column !== 'running' || card.golemId === null) {
    http.write(409, cardNotRunning);
    return;
  }
  const deps = http.chat();
  if (deps === null) {
    http.write(503, runUnavailable);
    return;
  }
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), http.steerTimeoutMs);
  try {
    const outcome = await steerCard(cardId, {
      content: redactOwnerMessage(http.store, card.golemId, parsed.data.content),
      requestId: http.newId(),
      sourceDeviceId: http.senderId(),
      signal: stop.signal,
    });
    if (outcome === 'not_running') {
      http.write(409, cardNotRunning);
    } else if (outcome === 'not_steerable') {
      http.write(409, notSteerable);
    } else {
      http.write(200, { message: outcome });
    }
  } finally {
    clearTimeout(timer);
  }
}

function archiveOne(http: BoardsHttp, boardId: string, cardId: string): void {
  const archived = http.store.archiveCard(boardId, cardId, http.now().toISOString());
  if (archived === null) {
    http.write(404, cardNotFound);
    return;
  }
  if (archived === 'running') {
    http.write(409, cardRunning);
    return;
  }
  writeCard(http, archived, 200);
}

function restoreOne(http: BoardsHttp, boardId: string, cardId: string): void {
  const restored = http.store.restoreCard(boardId, cardId, http.now().toISOString());
  if (restored === null) {
    http.write(404, cardNotFound);
    return;
  }
  writeCard(http, restored, 200);
}

const activityMaxSpanMs = 31 * 24 * 60 * 60 * 1000;

function activity(http: BoardsHttp): void {
  const from = http.query.get('from');
  const to = http.query.get('to');
  const start = from === null ? Number.NaN : Date.parse(from);
  const end = to === null ? Number.NaN : Date.parse(to);
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    end <= start ||
    end - start > activityMaxSpanMs
  ) {
    http.write(400, failure('invalid_range', 'The activity range is invalid'));
    return;
  }
  const result = parseBoardActivityList({
    events: http.store.cardActivity(new Date(start).toISOString(), new Date(end).toISOString()),
  });
  http.write(result.success ? 200 : 500, result.data ?? invalidBoard);
}

function runWave(http: BoardsHttp, boardId: string): void {
  if (http.store.getBoard(boardId) === null) {
    http.write(404, boardNotFound);
    return;
  }
  const deps = http.chat();
  if (deps === null) {
    http.write(503, runUnavailable);
    return;
  }
  http.write(200, { started: runReady(deps, boardId) });
}
