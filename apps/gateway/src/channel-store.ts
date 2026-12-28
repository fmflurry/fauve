import type { DatabaseSync, SQLOutputValue } from 'node:sqlite';
import {
  channelAuthorNameMaxLength,
  channelMessageMaxLength,
  channelMessageDeliveries,
  channelMessageRoles,
  channelMessageStatuses,
  channelMessagesMax,
  channelNeedsParticipant,
  channelParticipantsMax,
  channelStates,
  channelsMax,
  messageReactions,
  parseMessageAttachments,
  projectChannelBearer,
  projectChannelParticipants,
  type Channel,
  type ChannelMessage,
  type ChannelMessageDelivery,
  type ChannelMessageRole,
  type ChannelMessageStatus,
  type ChannelState,
  type ChannelSteering,
  type ChannelSummary,
  type ChannelWorker,
  type ChannelWorkerRole,
  type MessageAttachment,
  type MessageBookmark,
  type MessageReaction,
  parseDeviceDescriptor,
  type DeviceDescriptor,
} from '@fauve/shared';
import { oneLine } from './model-context.js';

export type NewChannel = {
  readonly threadFrom?: string;
  readonly id: string;
  readonly title: string;
  readonly bearerId: string;
  readonly participants: readonly string[];
  readonly boardId: string | null;
  readonly cardId: string | null;
};

export type ChannelRefusal =
  | 'not_found'
  | 'archived'
  | 'running'
  | 'no_bearer'
  | 'unknown_golem'
  | 'sealed_golem'
  | 'not_participant'
  | 'participants_limit'
  | 'full'
  | 'limit'
  | 'message_not_found';

export type NewChannelMessage = {
  readonly originalAt?: string;
  readonly id: string;
  readonly authorKind: 'owner' | 'golem';
  readonly botId: string | null;
  readonly authorName: string;
  readonly role: ChannelMessageRole;
  readonly text: string;
  readonly status: ChannelMessageStatus;
  readonly attachments?: readonly MessageAttachment[];
  readonly replyToId?: string;
  readonly delivery?: ChannelMessageDelivery;
  readonly device?: DeviceDescriptor | null;
  readonly spoken?: true;
};

export type OpenedTurn = {
  readonly channel: ChannelSummary;
  readonly ownerMessage: ChannelMessage | null;
  readonly bearerMessage: ChannelMessage;
};

export type ProjectChannelSync = {
  readonly automatic?: boolean;
  readonly boardId: string;
  readonly title: string;
  readonly golemIds: readonly string[];
  readonly defaultGolemId: string | null;
  readonly newId: string;
};

export type ChannelEdit = {
  readonly steering?: ChannelSteering;
  readonly title?: string;
  readonly participants?: readonly string[];
};

export type ProjectChannelOutcome = {
  readonly channel: ChannelSummary;
  readonly created: boolean;
};

export type ChannelStore = {
  bookmarks(botId: string): MessageBookmark[];
  messageThread(botId: string, messageId: string): string | null;
  isMessageThread(channelId: string): boolean;
  bookmark(botId: string, messageId: string, savedAt: string | null): boolean;
  listChannels(filter?: { readonly boardId?: string; readonly cardId?: string }): ChannelSummary[];
  getChannel(id: string): Channel | null;
  setChannelProgress(channelId: string, messageId: string, step: ChannelMessage['progress']): void;
  getChannelSummary(id: string): ChannelSummary | null;
  transferChannel(
    destination: string | NewChannel,
    rows: readonly NewChannelMessage[],
    nowIso: string,
  ): ChannelSummary | ChannelRefusal;
  createChannel(
    channel: NewChannel,
    nowIso: string,
    rows?: readonly NewChannelMessage[],
  ): ChannelSummary | ChannelRefusal;
  renameChannel(id: string, title: string, nowIso: string): ChannelSummary | ChannelRefusal;
  editChannel(
    id: string,
    edit: ChannelEdit,
    noticeId: string,
    nowIso: string,
  ): ChannelSummary | ChannelRefusal;
  openChannelTurn(
    id: string,
    owner: NewChannelMessage | null,
    bearerRowId: string,
    nowIso: string,
  ): OpenedTurn | ChannelRefusal;
  postOwnerMessage(
    id: string,
    owner: NewChannelMessage,
    nowIso: string,
  ): ChannelMessage | ChannelRefusal;
  setChannelMessageDelivery(
    channelId: string,
    messageIds: readonly string[],
    delivery: { readonly delivery: ChannelMessageDelivery; readonly to?: string | null } | null,
    nowIso: string,
  ): void;
  channelOfMessage(messageId: string): string | null;
  appendChannelMessage(
    channelId: string,
    message: NewChannelMessage,
    nowIso: string,
  ): ChannelMessage | ChannelRefusal;
  clearChannelSignIns(agent: string): void;
  updateChannelMessage(
    channelId: string,
    messageId: string,
    patch: {
      readonly text?: string;
      readonly status?: ChannelMessageStatus;
      readonly signedOutAgent?: string;
      readonly attachments?: readonly MessageAttachment[];
    },
    nowIso: string,
  ): ChannelMessage | null;
  setChannelMessageReactions(
    channelId: string,
    messageId: string,
    reactions: readonly MessageReaction[],
  ): ChannelMessage | ChannelRefusal;
  moveChannelMessageLast(channelId: string, messageId: string, nowIso: string): void;
  stopChannel(id: string, nowIso: string): ChannelSummary | null;
  reassignChannel(
    id: string,
    bearerId: string,
    notice: NewChannelMessage,
    nowIso: string,
  ): ChannelSummary | ChannelRefusal;
  deleteChannel(id: string): MessageAttachment[] | null;
  archiveChannel(id: string, nowIso: string): ChannelSummary | null;
  failInterruptedChannelTurns(nowIso: string): number;
  onChannelChange(listener: (channelId: string) => void): () => void;
  projectChannel(boardId: string): ChannelSummary | null;
  syncProjectChannel(
    sync: ProjectChannelSync,
    nowIso: string,
  ): ProjectChannelOutcome | 'limit' | null;
};

type Row = Record<string, SQLOutputValue>;

function str(row: Row, key: string): string {
  const value = row[key];
  if (typeof value !== 'string') {
    throw new Error(`Expected text for ${key}`);
  }
  return value;
}

function maybe(row: Row, key: string): string | null {
  const value = row[key];
  return value === null || value === undefined ? null : str(row, key);
}

function num(row: Row, key: string): number {
  const value = row[key];
  if (typeof value === 'number') {
    return value;
  }
  if (typeof value === 'bigint') {
    return Number(value);
  }
  throw new Error(`Expected a number for ${key}`);
}

function oneOf<T extends string>(values: readonly T[], value: string, fallback: T): T {
  return (values as readonly string[]).includes(value) ? (value as T) : fallback;
}

export function cutText(value: string, max: number): string {
  if (value.length <= max) {
    return value;
  }
  const cut = value.slice(0, Math.max(max - 1, 0));
  return `${/[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut}…`;
}

export function prepareChannelSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS channels (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      state TEXT NOT NULL DEFAULT 'active',
      bearer_id TEXT REFERENCES bots(id) ON DELETE SET NULL,
      board_id TEXT,
      card_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS channels_card ON channels(board_id, card_id);
    CREATE TABLE IF NOT EXISTS message_bookmarks (
      message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
      saved_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS message_threads (
      channel_id TEXT PRIMARY KEY REFERENCES channels(id) ON DELETE CASCADE,
      message_id TEXT UNIQUE REFERENCES messages(id) ON DELETE SET NULL
    );
    CREATE TABLE IF NOT EXISTS channel_participants (
      channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
      bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
      position INTEGER NOT NULL,
      PRIMARY KEY (channel_id, bot_id)
    );
    CREATE TABLE IF NOT EXISTS channel_messages (
      id TEXT PRIMARY KEY,
      channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
      seq INTEGER NOT NULL,
      author_kind TEXT NOT NULL,
      bot_id TEXT REFERENCES bots(id) ON DELETE SET NULL,
      author_name TEXT NOT NULL,
      role TEXT NOT NULL,
      text TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (channel_id, seq)
    );
    CREATE INDEX IF NOT EXISTS channel_messages_status ON channel_messages(status);
  `);
  const columns = db.prepare('PRAGMA table_info(channel_messages)').all();
  if (!columns.some((row) => row['name'] === 'signed_out_agent')) {
    db.exec('ALTER TABLE channel_messages ADD COLUMN signed_out_agent TEXT');
  }
  if (!columns.some((row) => row['name'] === 'attachments')) {
    db.exec('ALTER TABLE channel_messages ADD COLUMN attachments TEXT');
  }
  if (!columns.some((row) => row['name'] === 'reply_to_id')) {
    db.exec('ALTER TABLE channel_messages ADD COLUMN reply_to_id TEXT');
  }
  if (!columns.some((row) => row['name'] === 'reactions')) {
    db.exec('ALTER TABLE channel_messages ADD COLUMN reactions TEXT');
  }
  if (!columns.some((row) => row['name'] === 'delivery')) {
    db.exec('ALTER TABLE channel_messages ADD COLUMN delivery TEXT');
  }
  if (!columns.some((row) => row['name'] === 'delivered_to')) {
    db.exec('ALTER TABLE channel_messages ADD COLUMN delivered_to TEXT');
  }
  if (!columns.some((row) => row['name'] === 'spoken')) {
    db.exec('ALTER TABLE channel_messages ADD COLUMN spoken INTEGER NOT NULL DEFAULT 0');
  }
  if (!columns.some((row) => row['name'] === 'device')) {
    db.exec('ALTER TABLE channel_messages ADD COLUMN device TEXT');
  }
  const channelColumns = db.prepare('PRAGMA table_info(channels)').all();
  if (!channelColumns.some((row) => row['name'] === 'project')) {
    db.exec('ALTER TABLE channels ADD COLUMN project INTEGER NOT NULL DEFAULT 0');
  }
  if (!channelColumns.some((row) => row['name'] === 'queue_during_turn')) {
    db.exec('ALTER TABLE channels ADD COLUMN queue_during_turn INTEGER NOT NULL DEFAULT 0');
  }
  if (!channelColumns.some((row) => row['name'] === 'steer_to')) {
    db.exec('ALTER TABLE channels ADD COLUMN steer_to TEXT REFERENCES bots(id) ON DELETE SET NULL');
  }
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS channels_project ON channels(board_id)
    WHERE project = 1 AND state != 'archived'`);
  db.exec(`CREATE TABLE IF NOT EXISTS suppressed_project_channels (
    board_id TEXT PRIMARY KEY REFERENCES boards(id) ON DELETE CASCADE
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS channel_left_golems (
    channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
    PRIMARY KEY (channel_id, bot_id)
  )`);
}

const knownReactions: ReadonlySet<string> = new Set(messageReactions);

function isReaction(value: unknown): value is MessageReaction {
  return typeof value === 'string' && knownReactions.has(value);
}

function reactionsOf(raw: string | null): MessageReaction[] {
  if (raw === null) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? [...new Set(parsed.filter(isReaction))] : [];
  } catch {
    return [];
  }
}

function attachmentsOf(raw: string | null): MessageAttachment[] {
  if (raw === null) {
    return [];
  }
  try {
    const parsed = parseMessageAttachments(JSON.parse(raw));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

function deviceOf(value: string | null): DeviceDescriptor | null {
  if (value === null) {
    return null;
  }
  try {
    return parseDeviceDescriptor(JSON.parse(value));
  } catch {
    return null;
  }
}

function deviceText(device: DeviceDescriptor | null | undefined): string | null {
  const parsed = device ? parseDeviceDescriptor(device) : null;
  return parsed === null ? null : JSON.stringify(parsed);
}

export function createChannelStore(db: DatabaseSync): ChannelStore {
  // Start from the small set of bookmarks even in chats with years of messages.
  const marks = db.prepare(`
    WITH linked AS (
      SELECT message_id FROM message_bookmarks UNION SELECT message_id FROM message_threads
    )
    SELECT m.id AS message_id, b.saved_at, c.id, c.title
    FROM linked CROSS JOIN messages m ON m.id = linked.message_id
    LEFT JOIN message_bookmarks b ON b.message_id = m.id
    LEFT JOIN message_threads t ON t.message_id = m.id
    LEFT JOIN channels c ON c.id = t.channel_id
    WHERE m.bot_id = ? ORDER BY b.saved_at DESC, m.seq DESC`);
  const mark = db.prepare(`
    INSERT INTO message_bookmarks (message_id, saved_at)
    SELECT id, ? FROM messages WHERE bot_id = ? AND id = ?
    ON CONFLICT(message_id) DO NOTHING`);
  const unmark = db.prepare(`
    DELETE FROM message_bookmarks
    WHERE message_id = (SELECT id FROM messages WHERE bot_id = ? AND id = ?)`);
  const thread = db.prepare(`
    SELECT m.id, t.channel_id FROM messages m LEFT JOIN message_threads t ON t.message_id = m.id
    WHERE m.bot_id = ? AND m.id = ?`);
  const isThread = db.prepare('SELECT 1 FROM message_threads WHERE channel_id = ?');
  const linkThread = db.prepare(`
    INSERT INTO message_threads (channel_id, message_id)
    SELECT ?, id FROM messages WHERE bot_id = ? AND id = ?
    ON CONFLICT(message_id) DO NOTHING`);
  const channelFields = `id, title, state, bearer_id, board_id, card_id, project, queue_during_turn,
    steer_to, created_at, updated_at,
    EXISTS (SELECT 1 FROM message_threads t WHERE t.channel_id = channels.id) AS message_thread`;
  const messageFields = `id, channel_id, seq, author_kind, bot_id, author_name, role, text, status,
    created_at, updated_at, attachments, reply_to_id, reactions, delivery, delivered_to, device, spoken, signed_out_agent`;
  const selectChannels = db.prepare(
    `SELECT ${channelFields} FROM channels ORDER BY updated_at DESC, id ASC LIMIT ?`,
  );
  const selectCardChannels = db.prepare(
    `SELECT ${channelFields} FROM channels WHERE board_id = ? AND (? IS NULL OR card_id = ?)
     ORDER BY updated_at DESC, id ASC LIMIT ?`,
  );
  const selectChannel = db.prepare(`SELECT ${channelFields} FROM channels WHERE id = ?`);
  const selectProjectChannel = db.prepare(
    `SELECT ${channelFields} FROM channels
     WHERE board_id = ? AND project = 1 AND state != 'archived' LIMIT 1`,
  );
  const insertProjectChannel = db.prepare(
    `INSERT INTO channels (id, title, state, bearer_id, board_id, card_id, project, created_at,
       updated_at)
     VALUES (?, ?, 'active', ?, ?, NULL, 1, ?, ?)`,
  );
  const countChannels = db.prepare('SELECT COUNT(*) AS n FROM channels');
  const insertChannel = db.prepare(
    `INSERT INTO channels (id, title, state, bearer_id, board_id, card_id, created_at, updated_at)
     VALUES (?, ?, 'active', ?, ?, ?, ?, ?)`,
  );
  const setSteering = db.prepare(
    'UPDATE channels SET queue_during_turn = ?, steer_to = ? WHERE id = ?',
  );
  const setTitle = db.prepare('UPDATE channels SET title = ?, updated_at = ? WHERE id = ?');
  const setState = db.prepare('UPDATE channels SET state = ?, updated_at = ? WHERE id = ?');
  const setBearer = db.prepare('UPDATE channels SET bearer_id = ?, updated_at = ? WHERE id = ?');
  const touch = db.prepare('UPDATE channels SET updated_at = ? WHERE id = ?');
  const selectParticipants = db.prepare(
    'SELECT bot_id FROM channel_participants WHERE channel_id = ? ORDER BY position ASC',
  );
  const clearParticipants = db.prepare('DELETE FROM channel_participants WHERE channel_id = ?');
  const insertParticipant = db.prepare(
    'INSERT INTO channel_participants (channel_id, bot_id, position) VALUES (?, ?, ?)',
  );
  const selectLeft = db.prepare('SELECT bot_id FROM channel_left_golems WHERE channel_id = ?');
  const insertLeft = db.prepare(
    'INSERT OR IGNORE INTO channel_left_golems (channel_id, bot_id) VALUES (?, ?)',
  );
  const deleteLeft = db.prepare(
    'DELETE FROM channel_left_golems WHERE channel_id = ? AND bot_id = ?',
  );
  const selectMessages = db.prepare(
    `SELECT ${messageFields} FROM channel_messages WHERE channel_id = ? ORDER BY seq ASC LIMIT ?`,
  );
  const selectMessage = db.prepare(
    `SELECT ${messageFields} FROM channel_messages WHERE channel_id = ? AND id = ?`,
  );
  const countMessages = db.prepare(
    'SELECT COUNT(*) AS n, MAX(seq) AS last FROM channel_messages WHERE channel_id = ?',
  );
  const countRunning = db.prepare(
    "SELECT COUNT(*) AS n FROM channel_messages WHERE channel_id = ? AND status = 'running'",
  );
  const selectWorking = db.prepare(
    `SELECT bot_id, role FROM channel_messages
     WHERE channel_id = ? AND status = 'running' AND author_kind = 'golem'
       AND bot_id IS NOT NULL AND role IN ('bearer', 'delegate')
     ORDER BY seq ASC`,
  );
  const insertMessage = db.prepare(
    `INSERT INTO channel_messages (id, channel_id, seq, author_kind, bot_id, author_name, role,
       text, status, created_at, updated_at, attachments, reply_to_id, delivery, device, spoken)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const writeDelivery = db.prepare(
    `UPDATE channel_messages SET delivery = ?, delivered_to = ?, updated_at = ?
     WHERE channel_id = ? AND id = ? AND author_kind = 'owner'`,
  );
  const selectMessageChannel = db.prepare('SELECT channel_id FROM channel_messages WHERE id = ?');
  const clearQueued = db.prepare(
    `UPDATE channel_messages SET delivery = NULL, updated_at = ?
     WHERE channel_id = ? AND delivery = 'queued'`,
  );
  const selectQueuedChannels = db.prepare(
    "SELECT DISTINCT channel_id FROM channel_messages WHERE delivery = 'queued'",
  );
  const writeMessage = db.prepare(
    'UPDATE channel_messages SET text = ?, status = ?, signed_out_agent = ?, updated_at = ? WHERE id = ?',
  );
  const writeAttachments = db.prepare(
    'UPDATE channel_messages SET attachments = ? WHERE channel_id = ? AND id = ?',
  );
  const writeReactions = db.prepare(
    'UPDATE channel_messages SET reactions = ? WHERE channel_id = ? AND id = ?',
  );
  const setSeq = db.prepare('UPDATE channel_messages SET seq = ? WHERE id = ? AND channel_id = ?');
  const stopRunning = db.prepare(
    `UPDATE channel_messages SET status = 'stopped', updated_at = ?
     WHERE channel_id = ? AND status = 'running'`,
  );
  const selectInterrupted = db.prepare(
    "SELECT DISTINCT channel_id FROM channel_messages WHERE status = 'running'",
  );
  const failRunning = db.prepare(
    `UPDATE channel_messages SET status = 'failed',
       text = CASE WHEN text = '' THEN 'The gateway stopped during this turn.' ELSE text END,
       updated_at = ?
     WHERE channel_id = ? AND status = 'running'`,
  );
  const selectBot = db.prepare('SELECT id FROM bots WHERE id = ?');
  const selectBotName = db.prepare('SELECT name FROM bots WHERE id = ?');
  const selectShared = db.prepare('SELECT 1 AS shared FROM member_golems WHERE bot_id = ? LIMIT 1');
  const selectCardTitle = db.prepare('SELECT title FROM board_cards WHERE board_id = ? AND id = ?');

  const listeners = new Set<(channelId: string) => void>();
  // Message ids are unique across channels. A live step never enters the saved conversation.
  const progress = new Map<string, NonNullable<ChannelMessage['progress']>>();
  const changed = new Set<string>();
  function channelChanged(channelId: string): void {
    if (listeners.size === 0) {
      return;
    }
    if (changed.size === 0) {
      queueMicrotask(tell);
    }
    changed.add(channelId);
  }
  function tell(): void {
    const ids = [...changed];
    changed.clear();
    for (const channelId of ids) {
      for (const listener of [...listeners]) {
        try {
          listener(channelId);
        } catch {
          // One broken client stream must not keep the others from hearing it.
        }
      }
    }
  }

  function inTransaction<T>(work: () => T): T {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      if (db.isTransaction) {
        db.exec('ROLLBACK');
      }
      throw error;
    }
  }

  function guarded<T>(work: () => T): T | ChannelRefusal {
    try {
      return inTransaction(work);
    } catch (error) {
      if (error instanceof ChannelAbort) {
        return error.refusal;
      }
      throw error;
    }
  }

  function participantsOf(channelId: string): string[] {
    return selectParticipants.all(channelId).map((row) => str(row, 'bot_id'));
  }

  function running(channelId: string): boolean {
    return num(countRunning.get(channelId) ?? { n: 0 }, 'n') > 0;
  }

  function workingIn(channelId: string): ChannelWorker[] {
    const working: ChannelWorker[] = [];
    for (const row of selectWorking.all(channelId)) {
      const botId = str(row, 'bot_id');
      const role: ChannelWorkerRole = str(row, 'role') === 'bearer' ? 'bearer' : 'delegate';
      if (!working.some((entry) => entry.botId === botId)) {
        working.push({ botId, role });
      }
    }
    return [
      ...working.filter((w) => w.role === 'bearer'),
      ...working.filter((w) => w.role !== 'bearer'),
    ];
  }

  function buildSummary(
    row: Row,
    participants: string[],
    cardTitle: string | null,
    isRunning: boolean,
    working: ChannelWorker[],
    messageCount: number,
  ): ChannelSummary {
    const steerTo = maybe(row, 'steer_to');
    return {
      id: str(row, 'id'),
      title: str(row, 'title'),
      state: oneOf<ChannelState>(channelStates, str(row, 'state'), 'active'),
      bearerId: maybe(row, 'bearer_id'),
      participants,
      boardId: maybe(row, 'board_id'),
      cardId: maybe(row, 'card_id'),
      project: num(row, 'project') === 1,
      messageThread: num(row, 'message_thread') === 1,
      cardTitle,
      steering:
        num(row, 'queue_during_turn') === 1 ? 'queue' : steerTo === null ? 'auto' : { steerTo },
      running: isRunning,
      working,
      messageCount,
      createdAt: str(row, 'created_at'),
      updatedAt: str(row, 'updated_at'),
    };
  }

  function toSummary(row: Row): ChannelSummary {
    const id = str(row, 'id');
    const boardId = maybe(row, 'board_id');
    const cardId = maybe(row, 'card_id');
    const card =
      boardId === null || cardId === null ? undefined : selectCardTitle.get(boardId, cardId);
    return buildSummary(
      row,
      participantsOf(id),
      card === undefined ? null : str(card, 'title'),
      running(id),
      workingIn(id),
      num(countMessages.get(id) ?? { n: 0 }, 'n'),
    );
  }

  function toMessage(row: Row): ChannelMessage {
    const kind = str(row, 'author_kind') === 'golem' ? 'golem' : 'owner';
    const attachments = attachmentsOf(maybe(row, 'attachments'));
    const replyToId = maybe(row, 'reply_to_id');
    const reactions = reactionsOf(maybe(row, 'reactions'));
    const delivery = maybe(row, 'delivery');
    const known = channelMessageDeliveries.find((value) => value === delivery);
    const device = deviceOf(maybe(row, 'device'));
    const signedOutAgent = maybe(row, 'signed_out_agent');
    const step =
      kind === 'golem' && row.status === 'running' ? progress.get(str(row, 'id')) : undefined;
    return {
      id: str(row, 'id'),
      channelId: str(row, 'channel_id'),
      seq: num(row, 'seq'),
      authorKind: kind,
      ...(step ? { progress: step } : {}),
      botId: maybe(row, 'bot_id'),
      authorName: str(row, 'author_name'),
      role: oneOf<ChannelMessageRole>(channelMessageRoles, str(row, 'role'), 'notice'),
      text: str(row, 'text'),
      ...(attachments.length > 0 ? { attachments } : {}),
      ...(replyToId === null ? {} : { replyToId }),
      ...(reactions.length > 0 ? { reactions } : {}),
      ...(known === undefined ? {} : { delivery: known, deliveredTo: maybe(row, 'delivered_to') }),
      ...(device === null ? {} : { device }),
      ...(row['spoken'] === 1 ? { spoken: true as const } : {}),
      ...(signedOutAgent ? { signedOutAgent } : {}),
      status: oneOf<ChannelMessageStatus>(channelMessageStatuses, str(row, 'status'), 'done'),
      createdAt: str(row, 'created_at'),
      updatedAt: str(row, 'updated_at'),
    };
  }

  function summary(id: string): ChannelSummary | null {
    const row = selectChannel.get(id);
    return row === undefined ? null : toSummary(row);
  }

  function golemRefusal(botId: string): ChannelRefusal | null {
    if (selectBot.get(botId) === undefined) {
      return 'unknown_golem';
    }
    if (selectShared.get(botId) !== undefined) {
      return 'sealed_golem';
    }
    return null;
  }

  function nameOf(botId: string): string {
    const row = selectBotName.get(botId);
    return row === undefined
      ? 'a deleted agent'
      : oneLine(str(row, 'name')).slice(0, 80) || 'Agent';
  }

  function writeParticipants(channelId: string, bearerId: string, others: readonly string[]) {
    const all = [bearerId, ...others.filter((botId) => botId !== bearerId)];
    if (all.length > channelParticipantsMax) {
      return 'participants_limit' as const;
    }
    for (const botId of all) {
      const refused = golemRefusal(botId);
      if (refused !== null) {
        return refused;
      }
    }
    clearParticipants.run(channelId);
    all.forEach((botId, index) => insertParticipant.run(channelId, botId, index));
    return null;
  }

  function projectParticipants(
    channelId: string,
    bearerId: string,
    participants: readonly string[],
  ): void {
    clearParticipants.run(channelId);
    [bearerId, ...participants.filter((botId) => botId !== bearerId)]
      .slice(0, channelParticipantsMax)
      .forEach((botId, index) => insertParticipant.run(channelId, botId, index));
  }

  function insert(channelId: string, message: NewChannelMessage, nowIso: string): ChannelMessage {
    const counted = countMessages.get(channelId) ?? { n: 0, last: null };
    const last = counted['last'];
    const seq = (last === null || last === undefined ? 0 : num(counted, 'last')) + 1;
    insertMessage.run(
      message.id,
      channelId,
      seq,
      message.authorKind,
      message.botId,
      cutText(message.authorName, channelAuthorNameMaxLength),
      message.role,
      cutText(message.text, channelMessageMaxLength),
      message.status,
      message.originalAt ?? nowIso,
      nowIso,
      message.attachments !== undefined && message.attachments.length > 0
        ? JSON.stringify(message.attachments)
        : null,
      message.replyToId ?? null,
      message.delivery ?? null,
      message.authorKind === 'owner' ? deviceText(message.device) : null,
      message.authorKind === 'owner' && message.spoken ? 1 : 0,
    );
    touch.run(nowIso, channelId);
    const row = selectMessage.get(channelId, message.id);
    if (row === undefined) {
      throw new Error(`Channel message was not stored: ${message.id}`);
    }
    return toMessage(row);
  }

  function full(channelId: string, adding: number): boolean {
    return num(countMessages.get(channelId) ?? { n: 0 }, 'n') + adding > channelMessagesMax;
  }

  function after<T>(channelId: string, outcome: T): T {
    if (typeof outcome === 'object' && outcome !== null) {
      channelChanged(channelId);
    }
    return outcome;
  }

  return {
    bookmarks(botId) {
      return marks.all(botId).map((row) => {
        const id = maybe(row, 'id');
        return {
          messageId: str(row, 'message_id'),
          savedAt: maybe(row, 'saved_at'),
          thread: id ? { id, title: str(row, 'title') } : null,
        };
      });
    },
    messageThread(botId, messageId) {
      const row = thread.get(botId, messageId);
      return row ? maybe(row, 'channel_id') : null;
    },
    isMessageThread(channelId) {
      return !!isThread.get(channelId);
    },
    bookmark(botId, messageId, savedAt) {
      if (savedAt === null) {
        unmark.run(botId, messageId);
        return true;
      }
      return mark.run(savedAt, botId, messageId).changes > 0 || !!thread.get(botId, messageId);
    },
    listChannels(filter) {
      const rows =
        filter?.boardId === undefined
          ? selectChannels.all(channelsMax)
          : selectCardChannels.all(
              filter.boardId,
              filter.cardId ?? null,
              filter.cardId ?? null,
              channelsMax,
            );
      if (rows.length === 0) {
        return [];
      }
      const channelIds = rows.map((row) => str(row, 'id'));
      const placeholders = channelIds.map(() => '?').join(', ');

      const participantsByChannel = new Map<string, string[]>();
      for (const row of db
        .prepare(
          `SELECT channel_id, bot_id FROM channel_participants
           WHERE channel_id IN (${placeholders}) ORDER BY position ASC`,
        )
        .all(...channelIds)) {
        const channelId = str(row, 'channel_id');
        let list = participantsByChannel.get(channelId);
        if (list === undefined) {
          list = [];
          participantsByChannel.set(channelId, list);
        }
        list.push(str(row, 'bot_id'));
      }

      const countsByChannel = new Map<
        string,
        { readonly total: number; readonly running: boolean }
      >();
      for (const row of db
        .prepare(
          `SELECT channel_id, COUNT(*) AS n,
             SUM(CASE WHEN status = 'running' THEN 1 ELSE 0 END) AS running_n
           FROM channel_messages WHERE channel_id IN (${placeholders})
           GROUP BY channel_id`,
        )
        .all(...channelIds)) {
        countsByChannel.set(str(row, 'channel_id'), {
          total: num(row, 'n'),
          running: num(row, 'running_n') > 0,
        });
      }

      const workingByChannel = new Map<string, ChannelWorker[]>();
      for (const row of db
        .prepare(
          `SELECT channel_id, bot_id, role FROM channel_messages
           WHERE status = 'running' AND channel_id IN (${placeholders})
             AND author_kind = 'golem' AND bot_id IS NOT NULL AND role IN ('bearer', 'delegate')
           ORDER BY seq ASC`,
        )
        .all(...channelIds)) {
        const channelId = str(row, 'channel_id');
        const botId = str(row, 'bot_id');
        const role: ChannelWorkerRole = str(row, 'role') === 'bearer' ? 'bearer' : 'delegate';
        let list = workingByChannel.get(channelId);
        if (list === undefined) {
          list = [];
          workingByChannel.set(channelId, list);
        }
        if (!list.some((entry) => entry.botId === botId)) {
          list.push({ botId, role });
        }
      }

      const cardTitles = new Map<string, string>();
      const cardIds = [
        ...new Set(
          rows.flatMap((row) => {
            const boardId = maybe(row, 'board_id');
            const cardId = maybe(row, 'card_id');
            return boardId !== null && cardId !== null ? [cardId] : [];
          }),
        ),
      ];
      if (cardIds.length > 0) {
        const cardPlaceholders = cardIds.map(() => '?').join(', ');
        for (const row of db
          .prepare(`SELECT board_id, id, title FROM board_cards WHERE id IN (${cardPlaceholders})`)
          .all(...cardIds)) {
          cardTitles.set(`${str(row, 'board_id')}:${str(row, 'id')}`, str(row, 'title'));
        }
      }

      return rows.map((row) => {
        const id = str(row, 'id');
        const boardId = maybe(row, 'board_id');
        const cardId = maybe(row, 'card_id');
        const stats = countsByChannel.get(id);
        const working = workingByChannel.get(id) ?? [];
        const orderedWorking =
          working.length > 1
            ? [
                ...working.filter((w) => w.role === 'bearer'),
                ...working.filter((w) => w.role !== 'bearer'),
              ]
            : working;
        const cardTitle =
          boardId !== null && cardId !== null
            ? (cardTitles.get(`${boardId}:${cardId}`) ?? null)
            : null;
        return buildSummary(
          row,
          participantsByChannel.get(id) ?? [],
          cardTitle,
          stats?.running ?? false,
          orderedWorking,
          stats?.total ?? 0,
        );
      });
    },
    getChannel(id) {
      const head = summary(id);
      if (head === null) {
        return null;
      }
      return { ...head, messages: selectMessages.all(id, channelMessagesMax).map(toMessage) };
    },
    setChannelProgress(channelId, messageId, step) {
      if (!step) {
        progress.delete(messageId);
      } else if (progress.get(messageId)?.text !== step.text) {
        progress.set(messageId, step);
        channelChanged(channelId);
      }
    },
    getChannelSummary: summary,
    transferChannel(destination, rows, nowIso) {
      if (typeof destination !== 'string') return this.createChannel(destination, nowIso, rows);
      const result = inTransaction((): ChannelSummary | ChannelRefusal => {
        const current = summary(destination);
        if (!current) return 'not_found';
        if (current.state === 'archived') return 'archived';
        if (current.running) return 'running';
        if (full(destination, rows.length + 2)) return 'full';
        for (const row of rows) insert(destination, row, nowIso);
        return summary(destination) ?? 'not_found';
      });
      return after(destination, result);
    },
    createChannel(channel, nowIso, rows = []) {
      if (rows.length + 2 > channelMessagesMax) return 'full';
      const created = guarded((): ChannelSummary | ChannelRefusal => {
        if (num(countChannels.get() ?? { n: 0 }, 'n') >= channelsMax) {
          return 'limit';
        }
        const bearerRefused = golemRefusal(channel.bearerId);
        if (bearerRefused !== null) {
          return bearerRefused;
        }
        insertChannel.run(
          channel.id,
          channel.title,
          channel.bearerId,
          channel.boardId,
          channel.cardId,
          nowIso,
          nowIso,
        );
        const refused = writeParticipants(channel.id, channel.bearerId, channel.participants);
        if (refused !== null) {
          throw new ChannelAbort(refused);
        }
        for (const row of rows) insert(channel.id, row, nowIso);
        if (channel.threadFrom) {
          const linked = linkThread.run(channel.id, channel.bearerId, channel.threadFrom);
          if (!linked.changes) throw new ChannelAbort('message_not_found');
          mark.run(nowIso, channel.bearerId, channel.threadFrom);
        }
        return summary(channel.id) ?? 'not_found';
      });
      return after(channel.id, created);
    },
    renameChannel(id, title, nowIso) {
      const current = summary(id);
      if (current === null) {
        return 'not_found';
      }
      if (current.state === 'archived') {
        return 'archived';
      }
      setTitle.run(title, nowIso, id);
      return after(id, summary(id) ?? 'not_found');
    },
    editChannel(id, edit, noticeId, nowIso) {
      const apply = (): ChannelSummary | ChannelRefusal => {
        const current = summary(id);
        if (current === null) {
          return 'not_found';
        }
        if (current.state === 'archived') {
          return 'archived';
        }
        let steering = edit.steering;
        if (
          typeof steering === 'object' &&
          steering.steerTo !== current.bearerId &&
          !(edit.participants ?? current.participants).includes(steering.steerTo)
        ) {
          return 'not_participant';
        }
        if (edit.participants !== undefined) {
          const bearerId = current.bearerId;
          if (bearerId === null) {
            return 'no_bearer';
          }
          const all = [bearerId, ...edit.participants.filter((botId) => botId !== bearerId)];
          if (all.length > channelParticipantsMax) {
            return 'participants_limit';
          }
          const added = all.filter((botId) => !current.participants.includes(botId));
          const removed = current.participants.filter((botId) => !all.includes(botId));
          for (const botId of added) {
            const refused = golemRefusal(botId);
            if (refused !== null) {
              return refused;
            }
          }
          if (
            steering === undefined &&
            typeof current.steering === 'object' &&
            removed.includes(current.steering.steerTo)
          ) {
            steering = 'auto';
          }
          clearParticipants.run(id);
          all.forEach((botId, index) => insertParticipant.run(id, botId, index));
          added.forEach((botId) => deleteLeft.run(id, botId));
          removed.forEach((botId) => insertLeft.run(id, botId));
          const notice = membershipNotice(added.map(nameOf), removed.map(nameOf));
          if (notice !== null && !full(id, 1)) {
            insert(
              id,
              {
                id: noticeId,
                authorKind: 'owner',
                botId: null,
                authorName: 'Owner',
                role: 'notice',
                text: notice,
                status: 'done',
              },
              nowIso,
            );
          }
        }
        if (steering !== undefined) {
          setSteering.run(
            steering === 'queue' ? 1 : 0,
            typeof steering === 'object' ? steering.steerTo : null,
            id,
          );
        }
        if (edit.title !== undefined) {
          setTitle.run(edit.title, nowIso, id);
        }
        touch.run(nowIso, id);
        return summary(id) ?? 'not_found';
      };
      // Medic creates the golem and enrolls it in one transaction.
      return after(id, db.isTransaction ? apply() : guarded(apply));
    },
    openChannelTurn(id, owner, bearerRowId, nowIso) {
      const outcome = inTransaction((): OpenedTurn | ChannelRefusal => {
        const current = summary(id);
        if (current === null) {
          return 'not_found';
        }
        if (current.state === 'archived') {
          return 'archived';
        }
        if (current.running) {
          return 'running';
        }
        const bearerId = current.bearerId;
        if (bearerId === null || !current.participants.includes(bearerId)) {
          return 'no_bearer';
        }
        const refused = golemRefusal(bearerId);
        if (refused !== null) {
          return refused;
        }
        if (full(id, owner === null ? 1 : 2)) {
          return 'full';
        }
        if (
          owner?.replyToId !== undefined &&
          selectMessage.get(id, owner.replyToId) === undefined
        ) {
          return 'message_not_found';
        }
        const ownerMessage = owner === null ? null : insert(id, owner, nowIso);
        const name = selectBotName.get(bearerId);
        const bearerMessage = insert(
          id,
          {
            id: bearerRowId,
            authorKind: 'golem',
            botId: bearerId,
            authorName: name === undefined ? 'Agent' : str(name, 'name'),
            role: 'bearer',
            text: '',
            status: 'running',
          },
          nowIso,
        );
        setState.run('active', nowIso, id);
        return { channel: summary(id) ?? current, ownerMessage, bearerMessage };
      });
      return after(id, outcome);
    },
    postOwnerMessage(id, owner, nowIso) {
      const outcome = inTransaction((): ChannelMessage | ChannelRefusal => {
        const current = summary(id);
        if (current === null) {
          return 'not_found';
        }
        if (current.state === 'archived') {
          return 'archived';
        }
        if (current.bearerId === null) {
          return 'no_bearer';
        }
        if (full(id, 1)) {
          return 'full';
        }
        if (owner.replyToId !== undefined && selectMessage.get(id, owner.replyToId) === undefined) {
          return 'message_not_found';
        }
        return insert(id, { ...owner, delivery: owner.delivery ?? 'queued' }, nowIso);
      });
      return after(id, outcome);
    },
    setChannelMessageDelivery(channelId, messageIds, delivery, nowIso) {
      inTransaction(() => {
        for (const messageId of messageIds) {
          writeDelivery.run(
            delivery?.delivery ?? null,
            delivery?.to ?? null,
            nowIso,
            channelId,
            messageId,
          );
        }
      });
      channelChanged(channelId);
    },
    channelOfMessage(messageId) {
      const row = selectMessageChannel.get(messageId);
      return row === undefined ? null : str(row, 'channel_id');
    },
    appendChannelMessage(channelId, message, nowIso) {
      const outcome = inTransaction((): ChannelMessage | ChannelRefusal => {
        if (selectChannel.get(channelId) === undefined) {
          return 'not_found';
        }
        if (full(channelId, 1)) {
          return 'full';
        }
        return insert(channelId, message, nowIso);
      });
      return after(channelId, outcome);
    },
    clearChannelSignIns(agent) {
      db.prepare(
        'UPDATE channel_messages SET signed_out_agent = NULL WHERE signed_out_agent = ?',
      ).run(agent);
    },
    updateChannelMessage(channelId, messageId, patch, nowIso) {
      const row = selectMessage.get(channelId, messageId);
      if (row === undefined) {
        return null;
      }
      const current = toMessage(row);
      const status =
        current.status !== 'running' ? current.status : (patch.status ?? current.status);
      writeMessage.run(
        cutText(patch.text ?? current.text, channelMessageMaxLength),
        status,
        status === 'failed' && current.authorKind === 'golem'
          ? (patch.signedOutAgent ?? null)
          : null,
        nowIso,
        messageId,
      );
      if (patch.attachments !== undefined) {
        writeAttachments.run(
          patch.attachments.length > 0 ? JSON.stringify(patch.attachments) : null,
          channelId,
          messageId,
        );
      }
      touch.run(nowIso, channelId);
      const updated = selectMessage.get(channelId, messageId);
      return after(channelId, updated === undefined ? null : toMessage(updated));
    },
    setChannelMessageReactions(channelId, messageId, reactions) {
      const outcome = inTransaction((): ChannelMessage | ChannelRefusal => {
        const current = summary(channelId);
        if (current === null) {
          return 'not_found';
        }
        if (current.state === 'archived') {
          return 'archived';
        }
        if (selectMessage.get(channelId, messageId) === undefined) {
          return 'message_not_found';
        }
        const kept = [...new Set(reactions)];
        writeReactions.run(kept.length > 0 ? JSON.stringify(kept) : null, channelId, messageId);
        const row = selectMessage.get(channelId, messageId);
        return row === undefined ? 'message_not_found' : toMessage(row);
      });
      return after(channelId, outcome);
    },
    moveChannelMessageLast(channelId, messageId, nowIso) {
      inTransaction(() => {
        const counted = countMessages.get(channelId);
        if (counted === undefined || counted['last'] === null || counted['last'] === undefined) {
          return;
        }
        setSeq.run(num(counted, 'last') + 1, messageId, channelId);
        touch.run(nowIso, channelId);
      });
      channelChanged(channelId);
    },
    stopChannel(id, nowIso) {
      const outcome = inTransaction((): ChannelSummary | null => {
        const current = summary(id);
        if (current === null) {
          return null;
        }
        stopRunning.run(nowIso, id);
        clearQueued.run(nowIso, id);
        if (current.state !== 'archived') {
          setState.run('stopped', nowIso, id);
        }
        return summary(id);
      });
      return after(id, outcome);
    },
    reassignChannel(id, bearerId, notice, nowIso) {
      const outcome = inTransaction((): ChannelSummary | ChannelRefusal => {
        const current = summary(id);
        if (current === null) {
          return 'not_found';
        }
        if (current.state === 'archived') {
          return 'archived';
        }
        if (current.running) {
          return 'running';
        }
        const enroll = channelNeedsParticipant(current);
        if (!enroll && !current.participants.includes(bearerId)) {
          return 'not_participant';
        }
        const refused = golemRefusal(bearerId);
        if (refused !== null) {
          return refused;
        }
        if (current.bearerId === bearerId) {
          return current;
        }
        if (full(id, 1)) {
          return 'full';
        }
        if (enroll) {
          insertParticipant.run(id, bearerId, 0);
          deleteLeft.run(id, bearerId);
        }
        setBearer.run(bearerId, nowIso, id);
        insert(id, notice, nowIso);
        return summary(id) ?? 'not_found';
      });
      return after(id, outcome);
    },
    deleteChannel(id) {
      const files = inTransaction(() => {
        const channel = summary(id);
        if (!channel) return null;
        if (
          channel.project &&
          channel.boardId &&
          (channel.state !== 'archived' || !selectProjectChannel.get(channel.boardId))
        ) {
          db.prepare(
            `INSERT OR IGNORE INTO suppressed_project_channels (board_id)
            SELECT id FROM boards WHERE id = ?`,
          ).run(channel.boardId);
        }
        const attachments = db
          .prepare(
            'SELECT attachments FROM channel_messages WHERE channel_id = ? AND attachments IS NOT NULL',
          )
          .all(id)
          .flatMap((row) => attachmentsOf(maybe(row, 'attachments')));
        db.prepare('DELETE FROM channels WHERE id = ?').run(id);
        return attachments;
      });
      if (files) channelChanged(id);
      return files;
    },
    archiveChannel(id, nowIso) {
      const outcome = inTransaction((): ChannelSummary | null => {
        const current = summary(id);
        if (current === null) {
          return null;
        }
        stopRunning.run(nowIso, id);
        clearQueued.run(nowIso, id);
        setState.run('archived', nowIso, id);
        return summary(id);
      });
      return after(id, outcome);
    },
    failInterruptedChannelTurns(nowIso) {
      const ids = selectInterrupted.all().map((row) => str(row, 'channel_id'));
      for (const channelId of ids) {
        failRunning.run(nowIso, channelId);
        channelChanged(channelId);
      }
      for (const row of selectQueuedChannels.all()) {
        const channelId = str(row, 'channel_id');
        clearQueued.run(nowIso, channelId);
        channelChanged(channelId);
      }
      return ids.length;
    },
    onChannelChange(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    projectChannel(boardId) {
      const row = selectProjectChannel.get(boardId);
      return row === undefined ? null : toSummary(row);
    },
    syncProjectChannel(sync, nowIso) {
      let wrote = false;
      const outcome = inTransaction((): ProjectChannelOutcome | 'limit' | null => {
        const golems = sync.golemIds.filter((botId) => golemRefusal(botId) === null);
        const row = selectProjectChannel.get(sync.boardId);
        if (row === undefined) {
          if (
            sync.automatic &&
            db
              .prepare('SELECT 1 FROM suppressed_project_channels WHERE board_id = ?')
              .get(sync.boardId)
          )
            return null;
          const bearerId = projectChannelBearer(golems, sync.defaultGolemId);
          if (bearerId === null) {
            return null;
          }
          if (num(countChannels.get() ?? { n: 0 }, 'n') >= channelsMax) {
            return 'limit';
          }
          db.prepare('DELETE FROM suppressed_project_channels WHERE board_id = ?').run(
            sync.boardId,
          );
          insertProjectChannel.run(sync.newId, sync.title, bearerId, sync.boardId, nowIso, nowIso);
          projectParticipants(sync.newId, bearerId, projectChannelParticipants([bearerId], golems));
          wrote = true;
          const created = summary(sync.newId);
          return created === null ? null : { channel: created, created: true };
        }
        const current = toSummary(row);
        const left = new Set(selectLeft.all(current.id).map((entry) => str(entry, 'bot_id')));
        const participants = projectChannelParticipants(
          current.participants,
          golems.filter((botId) => !left.has(botId)),
        );
        const bearerId =
          current.bearerId ?? projectChannelBearer(participants, sync.defaultGolemId);
        const unchanged =
          bearerId === current.bearerId && participants.length === current.participants.length;
        if (unchanged || bearerId === null) {
          return { channel: current, created: false };
        }
        if (bearerId !== current.bearerId) {
          setBearer.run(bearerId, nowIso, current.id);
        }
        projectParticipants(current.id, bearerId, participants);
        touch.run(nowIso, current.id);
        wrote = true;
        return { channel: summary(current.id) ?? current, created: false };
      });
      if (wrote && outcome !== null && outcome !== 'limit') {
        channelChanged(outcome.channel.id);
      }
      return outcome;
    },
  };
}

function names(list: readonly string[]): string {
  return list.length <= 1
    ? (list[0] ?? '')
    : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1] ?? ''}`;
}

export function membershipNotice(
  added: readonly string[],
  removed: readonly string[],
): string | null {
  const parts: string[] = [];
  if (added.length > 0) {
    parts.push(
      `The owner added ${names(added)} to the channel; ${added.length === 1 ? 'it reads' : 'they read'} this thread from ${added.length === 1 ? 'its' : 'their'} next turn.`,
    );
  }
  if (removed.length > 0) {
    parts.push(
      `The owner took ${names(removed)} out of the channel; ${removed.length === 1 ? 'it gets' : 'they get'} no more messages here.`,
    );
  }
  return parts.length === 0 ? null : parts.join(' ');
}

class ChannelAbort extends Error {
  constructor(readonly refusal: ChannelRefusal) {
    super(refusal);
  }
}
