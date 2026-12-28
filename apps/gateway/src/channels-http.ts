import {
  channelMessageMaxLength,
  parseCreateChannelRequest,
  transferChannelSchema,
  parsePostChannelMessageRequest,
  parseReassignChannelRequest,
  parseStopChannelRequest,
  parseStartCardChannelRequest,
  parseUpdateChannelMessageRequest,
  parseUpdateChannelRequest,
  refusalWithIssue,
  type ChatMessage,
  type ChannelSummary,
  type PostChannelMessageRequest,
  type MessageAttachment,
  type DeviceDescriptor,
  type OwnerFile,
} from '@fauve/shared';
import {
  channelRunning,
  deliverOwnerMessage,
  launchBearerTurn,
  stopChannelDelegation,
  stopChannelTurn,
} from './channel-run.js';
import { cutText, type ChannelRefusal, type NewChannelMessage } from './channel-store.js';
import type { ChatTurnDeps } from './chat-turn.js';
import { oneLine } from './model-context.js';
import type { BotStore } from './store.js';

type ApiError = { readonly error: { readonly code: string; readonly message: string } };

type JsonBody = { ok: true; value: unknown } | { ok: false; status: number; error: ApiError };

export type ChannelsHttp = {
  readonly store: BotStore;
  readonly method: string;
  readonly path: string;
  readonly query: URLSearchParams;
  read(): Promise<JsonBody>;
  write(status: number, body: unknown): void;
  now(): Date;
  newId(): string;
  chat(): ChatTurnDeps | null;
  linkScreenshot?(id: string): MessageAttachment | null;
  linkFile?(file: MessageAttachment): MessageAttachment | null;
  storeFile?(file: OwnerFile): MessageAttachment | 'invalid';
  dropFile?(file: MessageAttachment): void;
  device?(hint: unknown): DeviceDescriptor | null;
};

function failure(code: string, message: string): ApiError {
  return { error: { code, message } };
}

const channelNotFound = failure('channel_not_found', 'Channel not found');
const invalidChannel = failure('invalid_channel', 'The channel request is invalid');
const notRunning = failure('channel_not_running', 'No turn of this channel is running');
const golemNotWorking = failure(
  'golem_not_working',
  'That agent is not working in this channel now',
);
const runUnavailable = failure('run_unavailable', 'This gateway cannot run an agent turn');
const invalidAttachment = failure('invalid_attachment', 'The attached file is invalid');
const messageTaken = failure('message_exists', 'Another channel holds a message with this id');

const refusals: Record<ChannelRefusal, { status: number; body: ApiError }> = {
  not_found: { status: 404, body: channelNotFound },
  archived: { status: 409, body: failure('channel_archived', 'The channel is archived') },
  running: {
    status: 409,
    body: failure('channel_running', 'A turn of this channel is running; stop it first'),
  },
  no_bearer: {
    status: 409,
    body: failure('channel_no_bearer', 'The channel has no bearer; reassign it first'),
  },
  unknown_golem: { status: 400, body: failure('unknown_golem', 'The agent does not exist') },
  sealed_golem: {
    status: 400,
    body: failure('sealed_golem', 'An agent shared with a member cannot join a channel'),
  },
  not_participant: {
    status: 400,
    body: failure('not_participant', 'Choose an agent that belongs to this channel'),
  },
  participants_limit: {
    status: 400,
    body: failure('participants_limit', 'A channel has at most 8 agents'),
  },
  full: {
    status: 409,
    body: failure('channel_full', 'The channel holds the most messages it can; archive it'),
  },
  limit: {
    status: 409,
    body: failure('channel_limit', 'This server has the most channels it can'),
  },
  message_not_found: {
    status: 404,
    body: failure('message_not_found', 'The message is not in this channel'),
  },
};

function decode(value: string | undefined): string {
  try {
    return decodeURIComponent(value ?? '');
  } catch {
    return '';
  }
}

function writeOutcome(http: ChannelsHttp, outcome: unknown, status: number): void {
  if (outcome === null) {
    http.write(404, channelNotFound);
  } else if (typeof outcome === 'string' && outcome in refusals) {
    const refusal = refusals[outcome as ChannelRefusal];
    http.write(refusal.status, refusal.body);
  } else {
    http.write(status, outcome);
  }
}

async function body<T>(
  http: ChannelsHttp,
  parse: (
    value: unknown,
  ) =>
    { success: true; data: T } | { success: false; error?: Parameters<typeof refusalWithIssue>[1] },
): Promise<T | null> {
  const read = await http.read();
  if (!read.ok) {
    http.write(read.status, read.error);
    return null;
  }
  const parsed = parse(read.value);
  if (!parsed.success) {
    http.write(400, refusalWithIssue(invalidChannel, parsed.error));
    return null;
  }
  return parsed.data;
}

function ownerMessage(
  id: string,
  text: string,
  attachments: readonly MessageAttachment[] = [],
  replyToId?: string,
  device: DeviceDescriptor | null = null,
  spoken?: true,
): NewChannelMessage {
  return {
    id,
    authorKind: 'owner',
    botId: null,
    authorName: 'Owner',
    role: 'owner',
    text,
    status: 'done',
    ...(attachments.length > 0 ? { attachments } : {}),
    ...(replyToId === undefined ? {} : { replyToId }),
    ...(device === null ? {} : { device }),
    ...(spoken ? { spoken } : {}),
  };
}

type ChannelFiles = Pick<ChannelsHttp, 'storeFile' | 'dropFile'>;
type SentFile = { readonly shown: MessageAttachment; readonly turn: MessageAttachment };

function startTurn(
  http: ChannelsHttp,
  deps: ChatTurnDeps,
  channelId: string,
  text: string | null,
  status: number,
  files: readonly SentFile[] = [],
  replyToId?: string,
  messageId: string = http.newId(),
  device: DeviceDescriptor | null = null,
  spoken?: true,
): void {
  const rowId = http.newId();
  const opened = http.store.openChannelTurn(
    channelId,
    text === null
      ? null
      : ownerMessage(
          messageId,
          text,
          files.map((file) => file.shown),
          replyToId,
          device,
          spoken,
        ),
    rowId,
    http.now().toISOString(),
  );
  if (typeof opened === 'string') {
    dropSent(http, files);
    writeOutcome(http, opened, status);
    return;
  }
  launchBearerTurn(
    deps,
    channelId,
    rowId,
    opened.ownerMessage?.id ?? null,
    files.map((file) => file.turn),
  );
  http.write(status, http.store.getChannel(channelId) ?? opened.channel);
}

export async function channelRoutes(http: ChannelsHttp): Promise<boolean> {
  const { method, path } = http;
  if (method === 'POST' && path === '/v1/channels/transfer') {
    await transfer(http);
    return true;
  }
  if (path === '/v1/channels') {
    if (method === 'GET') {
      const boardId = http.query.get('boardId');
      const cardId = http.query.get('cardId');
      http.write(200, {
        channels: http.store.listChannels(
          boardId === null ? undefined : { boardId, ...(cardId === null ? {} : { cardId }) },
        ),
      });
      return true;
    }
    if (method === 'POST') {
      await create(http);
      return true;
    }
    return false;
  }
  if (path === '/v1/channels/from-card') {
    if (method === 'POST') {
      await fromCard(http);
      return true;
    }
    return false;
  }
  const action = path.match(/^\/v1\/channels\/([^/]+)\/(messages|stop|resume|reassign|archive)$/);
  if (action !== null && method === 'POST') {
    const id = decode(action[1]);
    switch (action[2]) {
      case 'messages':
        await post(http, id);
        break;
      case 'stop':
        await stop(http, id);
        break;
      case 'resume':
        resume(http, id);
        break;
      case 'reassign':
        await reassign(http, id);
        break;
      default:
        archive(http, id);
    }
    return true;
  }
  const message = path.match(/^\/v1\/channels\/([^/]+)\/messages\/([^/]+)$/);
  if (message !== null && method === 'PATCH') {
    await react(http, decode(message[1]), decode(message[2]));
    return true;
  }
  const one = path.match(/^\/v1\/channels\/([^/]+)$/);
  if (one !== null) {
    const id = decode(one[1]);
    if (method === 'GET') {
      writeOutcome(http, http.store.getChannel(id), 200);
      return true;
    }
    if (method === 'DELETE') {
      const removed = deleteChannel(http.store, id, http.dropFile);
      http.write(removed ? 204 : 404, removed ? null : channelNotFound);
      return true;
    }
    if (method === 'PATCH') {
      await update(http, id);
      return true;
    }
  }
  return false;
}

async function transfer(http: ChannelsHttp): Promise<void> {
  const input = await body(http, (value) => transferChannelSchema.safeParse(value));
  if (!input) return;
  const { source, destination, botId } = input;
  const bot = http.store.getBot(botId);
  if (!bot || http.store.golemShared(botId)) {
    writeOutcome(http, bot ? 'sealed_golem' : 'unknown_golem', 400);
    return;
  }
  if ('sessionId' in source && http.store.getSession(source.sessionId)?.state === 'running') {
    http.write(409, failure('working', 'Wait for the current turn to finish and try again.'));
    return;
  }
  const wanted = new Set('messageIds' in source ? source.messageIds : []);
  let messages: ChatMessage[];
  // A thread copies just its starting message. A retry opens the same channel.
  if ('threadFrom' in source) {
    if (
      typeof destination === 'string' ||
      destination.bearerId !== botId ||
      destination.participants?.length
    ) {
      http.write(400, invalidChannel);
      return;
    }
    const linked = http.store.messageThread(botId, source.threadFrom);
    if (linked) {
      writeOutcome(http, http.store.getChannel(linked), 200);
      return;
    }
    const first = http.store.getMessage(botId, source.threadFrom);
    messages = first ? [first] : [];
  } else {
    messages = (http.store.listMessages(botId) ?? []).filter((row) =>
      'sessionId' in source ? row.sessionId === source.sessionId : wanted.has(row.id),
    );
  }
  if (!messages.length || (wanted.size && messages.length !== wanted.size)) {
    writeOutcome(http, 'message_not_found', 404);
    return;
  }
  if (messages.some((m) => m.content.length > channelMessageMaxLength)) {
    http.write(400, failure('too_long', 'One of the messages is too long for a channel'));
    return;
  }
  const ids = new Map(messages.map((m) => [m.id, http.newId()]));
  const files: MessageAttachment[] = [];
  let committed = false;
  try {
    const rows: NewChannelMessage[] = [];
    for (const message of messages) {
      const attachments: MessageAttachment[] = [];
      if (message.screenshotId) {
        const shot = http.linkScreenshot?.(message.screenshotId);
        if (!shot) {
          http.write(409, invalidAttachment);
          return;
        }
        files.push(shot);
        attachments.push(shot);
      }
      for (const file of message.attachments ?? []) {
        const linked = http.linkFile?.(file);
        if (!linked) {
          http.write(409, invalidAttachment);
          return;
        }
        files.push(linked);
        attachments.push(linked);
      }
      const id = ids.get(message.id);
      if (!id) throw new Error('Missing channel message id');
      const owner = message.role === 'user';
      rows.push({
        id,
        authorKind: owner ? 'owner' : 'golem',
        botId: owner ? null : botId,
        authorName: owner ? 'Owner' : bot.name,
        role: owner ? 'owner' : 'delegate',
        text: message.content,
        status: 'done',
        originalAt: message.createdAt,
        device: message.device,
        attachments,
        replyToId: ids.get(message.replyToId ?? ''),
      });
    }
    const result = http.store.transferChannel(
      typeof destination === 'string'
        ? destination
        : {
            ...destination,
            ...('threadFrom' in source ? { threadFrom: source.threadFrom } : {}),
            id: http.newId(),
            boardId: null,
            cardId: null,
            participants: destination.participants ?? [],
          },
      rows,
      http.now().toISOString(),
    );
    committed = typeof result !== 'string';
    writeOutcome(http, typeof result === 'string' ? result : http.store.getChannel(result.id), 200);
  } finally {
    if (!committed) for (const file of files) http.dropFile?.(file);
  }
}

async function create(http: ChannelsHttp): Promise<void> {
  const request = await body(http, parseCreateChannelRequest);
  if (request === null) {
    return;
  }
  const deps = request.message === undefined ? null : http.chat();
  if (request.message !== undefined && deps === null) {
    http.write(503, runUnavailable);
    return;
  }
  const id = http.newId();
  const created = http.store.createChannel(
    {
      id,
      title: request.title,
      bearerId: request.bearerId,
      participants: request.participants ?? [],
      boardId: null,
      cardId: null,
    },
    http.now().toISOString(),
  );
  if (typeof created === 'string' || deps === null || request.message === undefined) {
    writeOutcome(http, typeof created === 'string' ? created : http.store.getChannel(id), 201);
    return;
  }
  startTurn(http, deps, id, request.message, 201);
}

async function fromCard(http: ChannelsHttp): Promise<void> {
  const request = await body(http, parseStartCardChannelRequest);
  if (request === null) {
    return;
  }
  const card = http.store.getCard(request.boardId, request.cardId);
  if (card === null) {
    http.write(404, failure('card_not_found', 'Card not found'));
    return;
  }
  const open = http.store
    .listChannels({ boardId: request.boardId, cardId: request.cardId })
    .find((channel: ChannelSummary) => channel.state !== 'archived');
  if (open !== undefined) {
    http.write(200, http.store.getChannel(open.id));
    return;
  }
  if (card.golemId === null) {
    http.write(409, failure('card_unassigned', 'Pick an agent for the card first'));
    return;
  }
  const deps = http.chat();
  if (deps === null) {
    http.write(503, runUnavailable);
    return;
  }
  const id = http.newId();
  const created = http.store.createChannel(
    {
      id,
      title: oneLine(card.title),
      bearerId: card.golemId,
      participants: request.participants ?? [],
      boardId: request.boardId,
      cardId: request.cardId,
    },
    http.now().toISOString(),
  );
  if (typeof created === 'string') {
    writeOutcome(http, created, 201);
    return;
  }
  const task = card.description.trim();
  const message = cutText(
    task.length > 0 ? `${card.title}\n\n${task}` : card.title,
    channelMessageMaxLength,
  );
  startTurn(http, deps, id, message, 201);
}

async function update(http: ChannelsHttp, id: string): Promise<void> {
  const patch = await body(http, parseUpdateChannelRequest);
  if (patch === null) {
    return;
  }
  const edited = http.store.editChannel(
    id,
    {
      ...(patch.title === undefined ? {} : { title: patch.title }),
      ...(patch.steering === undefined ? {} : { steering: patch.steering }),
      ...(patch.participants === undefined ? {} : { participants: patch.participants }),
    },
    http.newId(),
    http.now().toISOString(),
  );
  writeOutcome(http, typeof edited === 'string' ? edited : http.store.getChannel(id), 200);
}

async function post(http: ChannelsHttp, id: string): Promise<void> {
  const request = await body(http, parsePostChannelMessageRequest);
  if (request === null) {
    return;
  }
  const deps = http.chat();
  if (deps === null) {
    http.write(503, runUnavailable);
    return;
  }
  if (request.id !== undefined) {
    const holder = http.store.channelOfMessage(request.id);
    if (holder === id) {
      writeOutcome(http, http.store.getChannel(id), 202);
      return;
    }
    if (holder !== null) {
      http.write(409, messageTaken);
      return;
    }
  }
  const channel = http.store.getChannel(id);
  const target = typeof request.routing === 'object' ? request.routing.steerTo : undefined;
  if (
    target !== undefined &&
    (!channelRunning(id) ||
      !channel?.participants.includes(target) ||
      http.store.golemShared(target) ||
      !channel.working.some((worker) => worker.botId === target))
  ) {
    http.write(409, golemNotWorking);
    return;
  }
  const files = storeChannelFiles(
    http,
    request.attachments ?? (request.attachment === undefined ? [] : [request.attachment]),
  );
  if (!files) {
    http.write(400, invalidAttachment);
    return;
  }
  const messageId = request.id ?? http.newId();
  const device = http.device?.(request.device) ?? null;
  if (channel !== null) {
    for (const golem of new Set([
      ...(channel.bearerId === null ? [] : [channel.bearerId]),
      ...channel.participants,
    ])) {
      deps.computerControls?.allow(golem);
    }
  }
  if (channelRunning(id)) {
    const preference = channel?.steering;
    const routed =
      request.routing === undefined && preference !== undefined && preference !== 'auto'
        ? { ...request, routing: preference }
        : request;
    duringTurn(http, deps, id, messageId, routed, files, device);
    return;
  }
  startTurn(
    http,
    deps,
    id,
    request.text,
    202,
    files,
    request.replyToId,
    messageId,
    device,
    request.spoken,
  );
}

function duringTurn(
  http: ChannelsHttp,
  deps: ChatTurnDeps,
  id: string,
  messageId: string,
  request: PostChannelMessageRequest,
  files: readonly SentFile[],
  device: DeviceDescriptor | null,
): void {
  const { text, replyToId, spoken, routing } = request;
  const stored = http.store.postOwnerMessage(
    id,
    ownerMessage(
      messageId,
      text,
      files.map((file) => file.shown),
      replyToId,
      device,
      spoken,
    ),
    http.now().toISOString(),
  );
  if (typeof stored === 'string') {
    dropSent(http, files);
    writeOutcome(http, stored, 202);
    return;
  }
  if (
    !deliverOwnerMessage(
      deps,
      id,
      stored.id,
      files.map((file) => file.turn),
      routing,
    )
  ) {
    http.store.setChannelMessageDelivery(id, [stored.id], null, http.now().toISOString());
  }
  http.write(202, http.store.getChannel(id));
}

async function react(http: ChannelsHttp, channelId: string, messageId: string): Promise<void> {
  const request = await body(http, parseUpdateChannelMessageRequest);
  if (request === null) {
    return;
  }
  writeOutcome(
    http,
    http.store.setChannelMessageReactions(channelId, messageId, request.reactions),
    200,
  );
}

export function storeChannelFiles(
  http: ChannelFiles,
  sent: readonly OwnerFile[],
): SentFile[] | null {
  const files: SentFile[] = [];
  for (const file of sent) {
    const stored = storeTwice(http, file);
    if (!stored) {
      dropSent(http, files);
      return null;
    }
    files.push(stored);
  }
  return files;
}

export function dropSent(http: ChannelFiles, files: readonly SentFile[]): void {
  for (const file of files) {
    http.dropFile?.(file.shown);
    http.dropFile?.(file.turn);
  }
}

function storeTwice(http: ChannelFiles, sent: OwnerFile): SentFile | null {
  const shown = http.storeFile?.(sent) ?? 'invalid';
  if (shown === 'invalid') {
    return null;
  }
  const turn = http.storeFile?.(sent) ?? 'invalid';
  if (turn === 'invalid') {
    http.dropFile?.(shown);
    return null;
  }
  return { shown, turn };
}

function resume(http: ChannelsHttp, id: string): void {
  const deps = http.chat();
  if (deps === null) {
    http.write(503, runUnavailable);
    return;
  }
  if (channelRunning(id)) {
    writeOutcome(http, 'running', 202);
    return;
  }
  startTurn(http, deps, id, null, 202);
}

async function stop(http: ChannelsHttp, id: string): Promise<void> {
  const request = await body(http, parseStopChannelRequest);
  if (request === null) {
    return;
  }
  const current = http.store.getChannelSummary(id);
  if (current === null) {
    http.write(404, channelNotFound);
    return;
  }
  if (current.state === 'archived') {
    writeOutcome(http, 'archived', 200);
    return;
  }
  const golemId = request.golemId;
  if (golemId !== undefined && golemId !== current.bearerId) {
    stopDelegate(http, id, golemId);
    return;
  }
  const aborted = stopChannelTurn(id);
  if (!aborted && !current.running) {
    http.write(409, notRunning);
    return;
  }
  http.store.stopChannel(id, http.now().toISOString());
  http.write(200, http.store.getChannel(id));
}

function stopDelegate(http: ChannelsHttp, id: string, golemId: string): void {
  const channel = http.store.getChannel(id);
  if (channel === null) {
    http.write(404, channelNotFound);
    return;
  }
  const aborted = stopChannelDelegation(id, golemId);
  const rows = new Set([
    ...aborted,
    ...channel.messages
      .filter(
        (message) =>
          message.status === 'running' && message.role === 'delegate' && message.botId === golemId,
      )
      .map((message) => message.id),
  ]);
  if (rows.size === 0) {
    http.write(409, golemNotWorking);
    return;
  }
  const nowIso = http.now().toISOString();
  for (const rowId of rows) {
    http.store.updateChannelMessage(id, rowId, { status: 'stopped' }, nowIso);
  }
  http.write(200, http.store.getChannel(id));
}

async function reassign(http: ChannelsHttp, id: string): Promise<void> {
  const request = await body(http, parseReassignChannelRequest);
  if (request === null) {
    return;
  }
  const outcome = reassignChannel(
    http.store,
    id,
    request.bearerId,
    http.newId(),
    http.now().toISOString(),
  );
  writeOutcome(http, typeof outcome === 'string' ? outcome : http.store.getChannel(id), 200);
}

export function reassignChannel(
  store: BotStore,
  id: string,
  bearerId: string,
  noticeId: string,
  now: string,
) {
  const golem = store.getBot(bearerId);
  const name = golem === null ? 'another agent' : oneLine(golem.name).slice(0, 80);
  return store.reassignChannel(
    id,
    bearerId,
    {
      id: noticeId,
      authorKind: 'owner',
      botId: null,
      authorName: 'Owner',
      role: 'notice',
      text: `The owner handed the channel to ${name}; ${name} bears it now.`,
      status: 'done',
    },
    now,
  );
}

export function deleteChannel(
  store: BotStore,
  id: string,
  dropFile?: (file: MessageAttachment) => void,
): boolean {
  const files = store.deleteChannel(id);
  if (!files) return false;
  stopChannelTurn(id);
  for (const file of files) dropFile?.(file);
  return true;
}

function archive(http: ChannelsHttp, id: string): void {
  stopChannelTurn(id);
  const archived = http.store.archiveChannel(id, http.now().toISOString());
  writeOutcome(http, archived === null ? null : http.store.getChannel(id), 200);
}
