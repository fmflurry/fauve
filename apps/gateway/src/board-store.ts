import type { Worktree } from './coder-worktrees.js';
import type { DatabaseSync, SQLOutputValue } from 'node:sqlite';
import {
  boardCoderDefaults,
  boardActivityMax,
  codeCommand,
  boardCardsMax,
  boardColumns,
  boardGolemsMax,
  boardScopes,
  boardsMax,
  cardActivityDetailMaxLength,
  cardHistoryPageSize,
  cardAttachmentsMax,
  cardPriorities,
  cardResultMaxLength,
  cardWaitingMaxLength,
  dependencyCycle,
  inferWorkItemUrl,
  parseCardTags,
  readCardDependencies,
  parseCardAttachment,
  parseCreateBoardRequest,
  parseCreateCardRequest,
  parseUpdateBoardRequest,
  parseUpdateCardRequest,
  parseBoard,
  parseBoardCard,
  pullResolutions,
  workItemUrlSchema,
  workItemSyncSchema,
  resolutionDefaults,
  projectGolemIds,
  type WorkItemChoice,
  type Board,
  type BoardCard,
  type BoardCoderDefaults,
  type BoardColumn,
  type BoardScope,
  type BoardSummary,
  type CardActivity,
  type CardHistory,
  type CardAttachment,
  type CardActivityKind,
  type CardPriority,
  type UpdateCardRequest,
} from '@fauve/shared';
import {
  expectsPullRequest,
  ownPulls,
  pullRequests,
  resolveOwnPulls,
  singlePullRequest,
} from './board-prs.js';

export type NewBoard = {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly context: string;
  readonly autoRun: boolean;
  readonly coderDefaults?: Board['coderDefaults'];
  readonly requirePrMerge?: boolean;
  readonly azureProjectUrl?: string | null | undefined;
  readonly syncWorkItemStates?: boolean;
  readonly resolutionDefaults?: Board['resolutionDefaults'];
  readonly defaultGolemId?: string | null;
  readonly scope?: BoardScope;
  readonly color?: string | null;
  readonly golemIds?: readonly string[];
};

export type BoardRefusal = 'invalid' | 'unknown_golem' | 'sealed_golem';

export type BoardPatch = Partial<Omit<NewBoard, 'id'>>;

export type NewCard = {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly workItemUrl?: string | null | undefined;
  readonly addPullRequests?: readonly string[] | undefined;
  readonly column: 'backlog' | 'todo';
  readonly reason?: string | undefined;
  readonly priority: CardPriority;
  readonly tags?: readonly string[];
  readonly golemId?: string | null;
  readonly dependsOn: readonly string[];
};

export type CardPatch = Partial<
  Pick<
    NewCard,
    | 'title'
    | 'description'
    | 'reason'
    | 'workItemUrl'
    | 'priority'
    | 'tags'
    | 'golemId'
    | 'dependsOn'
  > & {
    readonly repairDependencies: true;
    readonly linkPr: string;
    readonly addPullRequests: readonly string[];
    readonly repairPullRequests: NonNullable<UpdateCardRequest['repairPullRequests']>;
    readonly workItemChoice: WorkItemChoice;
  }
>;

export type CardRefusal =
  | 'invalid'
  | 'unknown_golem'
  | 'sealed_golem'
  | 'unknown_dependency'
  | 'cycle'
  | 'running'
  | 'limit';

export type AttachRefusal = 'running' | 'limit';

export type CardOutcome = {
  readonly column: 'review' | 'done' | 'failed' | 'todo' | 'backlog' | 'blocked';
  readonly result: string | null;
  readonly error: string | null;
  readonly assistantMessageId: string | null;
};

export type CardHold = {
  readonly checkReport?: string | null;
  readonly result: string | null;
  readonly waitingFor: string;
  readonly assistantMessageId: string | null;
};

/**
 * `own` is set for a run that ships: its card closes only on a merge, made after the run started, of
 * one of the pull requests its report named.
 */
type AwaitingMerge = {
  readonly card: BoardCard;
  readonly own: { readonly since: string; readonly pulls: readonly string[] } | null;
};

export type BoardStore = {
  listBoards(): BoardSummary[];
  getBoard(id: string): Board | null;
  createBoard(board: NewBoard, nowIso: string): Board | 'limit' | BoardRefusal;
  updateBoard(
    id: string,
    patch: BoardPatch,
    nowIso: string,
    saveDestination?: () => void,
  ): Board | BoardRefusal | null;
  deleteBoard(id: string): boolean;
  hasWorkItemTasks(boardId: string): boolean;
  workItemSyncBoards(retry: boolean): string[];
  markWorkItemSync(card: BoardCard, status: NonNullable<BoardCard['workItemSync']>): void;
  resolveWorkItem(
    card: BoardCard,
    status: string | null,
    url: string | null,
    nowIso: string,
  ): boolean;
  getCard(boardId: string, cardId: string): BoardCard | null;
  createCard(boardId: string, card: NewCard, nowIso: string): BoardCard | CardRefusal | null;
  updateCard(
    boardId: string,
    cardId: string,
    patch: CardPatch,
    nowIso: string,
  ): BoardCard | CardRefusal | null;
  cardsAwaitingMerge(): AwaitingMerge[];
  moveCard(
    boardId: string,
    cardId: string,
    column: BoardColumn,
    position: number,
    nowIso: string,
    evidence?: {
      report?: string;
      verified?: BoardCard;
      ownerDone?: BoardCard;
      reason?: string | undefined;
    },
  ): BoardCard | 'running' | null;
  deleteCard(boardId: string, cardId: string, nowIso: string): 'deleted' | 'running' | null;
  archiveCard(boardId: string, cardId: string, nowIso: string): BoardCard | 'running' | null;
  restoreCard(boardId: string, cardId: string, nowIso: string): BoardCard | null;
  archivedCards(boardId: string): BoardCard[];
  attachToCard(
    boardId: string,
    cardId: string,
    attachment: CardAttachment,
    nowIso: string,
  ): BoardCard | AttachRefusal | null;
  detachFromCard(
    boardId: string,
    cardId: string,
    attachmentId: string,
    nowIso: string,
  ): { readonly card: BoardCard; readonly removed: CardAttachment } | 'running' | null;
  cardActivity(fromIso: string, toIso: string, boardId?: string): CardActivity[];
  cardHistory(boardId: string, cardId: string, before: string | null): CardHistory | null;
  startCardRun(boardId: string, cardId: string, nowIso: string): BoardCard | 'running' | null;
  finishCardRun(cardId: string, outcome: CardOutcome, nowIso: string): BoardCard | null;
  queueCheckout(cardId: string, queued: boolean, nowIso: string): void;
  shipCardRun(cardId: string): void;
  cardWorktrees(cardId: string): Worktree[];
  /** The branches other cards have in this project, kept even once Git has lost them. */
  savedBranches(root: string, exceptCardId: string): string[];
  /** `repo` is the GitHub repository of the checkout, null when it is unknown. */
  bindWorktree(cardId: string, tree: Worktree, repo: string | null): void;
  checkoutsWithoutRepo(): string[];
  saveCheckoutRepo(root: string, repo: string): void;
  holdCardRun(cardId: string, hold: CardHold, nowIso: string): BoardCard | null;
  waitingCards(): { readonly id: string; readonly boardId: string }[];
  runningGolems(): Set<string>;
  failInterruptedRuns(nowIso: string): number;
  boardsWithGolem(golemId: string): string[];
  announceBoards(boardIds: readonly string[]): void;
  onBoardChange(listener: (boardId: string) => void): () => void;
};

type Row = Record<string, SQLOutputValue>;

const priorityRank: Record<CardPriority, number> = { urgent: 0, high: 1, normal: 2, low: 3 };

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
  // SQLite can hold text in a legacy integer column. Never enable
  // automation or waive a merge check because of a damaged flag.
  return 0;
}

function columnOf(value: string): BoardColumn {
  return (boardColumns as readonly string[]).includes(value) ? (value as BoardColumn) : 'backlog';
}

function scopeOf(value: string | null): BoardScope {
  return value !== null && (boardScopes as readonly string[]).includes(value)
    ? (value as BoardScope)
    : 'personal';
}

function priorityOf(value: string): CardPriority {
  return (cardPriorities as readonly string[]).includes(value) ? (value as CardPriority) : 'normal';
}

function readJson(value: string | null): unknown {
  if (value === null) return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function attachmentsOf(value: string): CardAttachment[] {
  const entries = readJson(value);
  return Array.isArray(entries)
    ? entries.flatMap((entry) => parseCardAttachment(entry).data ?? []).slice(0, cardAttachmentsMax)
    : [];
}

function idsOf(value: string): string[] {
  const parsed = readJson(value);
  return Array.isArray(parsed)
    ? parsed.filter((entry): entry is string => typeof entry === 'string')
    : [];
}

function tagsOf(value: string): string[] {
  return idsOf(value).reduce<string[]>(
    (kept, tag) => parseCardTags([...kept, tag]).data ?? kept,
    [],
  );
}

export function prepareBoardSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS boards (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      context TEXT NOT NULL DEFAULT '',
      auto_run INTEGER NOT NULL DEFAULT 0,
      default_golem_id TEXT REFERENCES bots(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS board_cards (
      id TEXT PRIMARY KEY,
      board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      column_name TEXT NOT NULL,
      priority TEXT NOT NULL DEFAULT 'normal',
      golem_id TEXT REFERENCES bots(id) ON DELETE SET NULL,
      depends_on TEXT NOT NULL DEFAULT '[]',
      position INTEGER NOT NULL DEFAULT 0,
      run_count INTEGER NOT NULL DEFAULT 0,
      run_started_at TEXT,
      run_finished_at TEXT,
      run_result TEXT,
      run_error TEXT,
      run_assistant_id TEXT,
      run_waiting TEXT,
      archived_at TEXT,
      attachments_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS coder_card_worktrees (
      card_id TEXT NOT NULL REFERENCES board_cards(id) ON DELETE CASCADE,
      root TEXT NOT NULL, directory TEXT NOT NULL, branch TEXT NOT NULL, managed INTEGER NOT NULL,
      repo TEXT,
      PRIMARY KEY(card_id, root)
    );
    CREATE INDEX IF NOT EXISTS board_cards_board ON board_cards(board_id, column_name, position);
    CREATE TABLE IF NOT EXISTS board_card_events (
      id TEXT PRIMARY KEY,
      board_id TEXT NOT NULL,
      board_name TEXT NOT NULL,
      card_id TEXT NOT NULL,
      card_title TEXT NOT NULL,
      kind TEXT NOT NULL,
      detail TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS board_card_events_time ON board_card_events(created_at, id);
    CREATE INDEX IF NOT EXISTS board_card_events_board ON board_card_events(board_id, created_at);
    CREATE INDEX IF NOT EXISTS board_card_events_card ON board_card_events(board_id, card_id);
  `);
  const boardColumnNames = new Set(
    db
      .prepare('PRAGMA table_info(boards)')
      .all()
      .map((row) => row['name']),
  );
  if (!boardColumnNames.has('default_golem_id')) {
    db.exec(
      'ALTER TABLE boards ADD COLUMN default_golem_id TEXT REFERENCES bots(id) ON DELETE SET NULL',
    );
  }
  if (!boardColumnNames.has('coder_defaults'))
    db.exec('ALTER TABLE boards ADD COLUMN coder_defaults TEXT');
  if (!boardColumnNames.has('require_pr_merge')) {
    db.exec('ALTER TABLE boards ADD COLUMN require_pr_merge INTEGER NOT NULL DEFAULT 1');
  }
  if (!boardColumnNames.has('scope')) {
    db.exec("ALTER TABLE boards ADD COLUMN scope TEXT NOT NULL DEFAULT 'personal'");
  }
  if (!boardColumnNames.has('color')) {
    db.exec('ALTER TABLE boards ADD COLUMN color TEXT');
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS board_golems (
      board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
      bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
      position INTEGER NOT NULL,
      PRIMARY KEY (board_id, bot_id)
    );
  `);
  const columns = new Set(
    db
      .prepare('PRAGMA table_info(board_cards)')
      .all()
      .map((row) => row['name']),
  );
  if (!columns.has('reason')) {
    db.exec('ALTER TABLE board_cards ADD COLUMN reason TEXT');
  }
  if (
    !db
      .prepare('PRAGMA table_info(board_card_events)')
      .all()
      .some((row) => row['name'] === 'reason')
  ) {
    db.exec('ALTER TABLE board_card_events ADD COLUMN reason TEXT');
  }
  if (!columns.has('archived_at')) {
    db.exec('ALTER TABLE board_cards ADD COLUMN archived_at TEXT');
  }
  if (!columns.has('attachments_json')) {
    db.exec("ALTER TABLE board_cards ADD COLUMN attachments_json TEXT NOT NULL DEFAULT '[]'");
  }
  if (!columns.has('pull_requests')) {
    db.exec('ALTER TABLE board_cards ADD COLUMN pull_requests TEXT');
  }
  if (!columns.has('work_item_url')) {
    db.exec('SAVEPOINT work_items');
    try {
      db.exec('ALTER TABLE board_cards ADD COLUMN work_item_url TEXT');
      const save = db.prepare('UPDATE board_cards SET work_item_url = ? WHERE id = ?');
      const old = db.prepare(
        "SELECT id, title, description FROM board_cards WHERE title LIKE '%workitems/edit/%' OR description LIKE '%workitems/edit/%'",
      );
      for (const row of old.all()) {
        const link = inferWorkItemUrl(str(row, 'title') + '\n' + str(row, 'description'));
        if (link) save.run(link, str(row, 'id'));
      }
      db.exec('RELEASE work_items');
    } catch (error) {
      db.exec('ROLLBACK TO work_items; RELEASE work_items');
      throw error;
    }
  }
  if (!columns.has('work_item_review')) {
    db.exec('ALTER TABLE board_cards ADD COLUMN work_item_review TEXT');
  }
  if (!columns.has('work_item_sync')) {
    db.exec('ALTER TABLE board_cards ADD COLUMN work_item_sync TEXT');
  }
  if (!boardColumnNames.has('sync_work_item_states')) {
    db.exec('ALTER TABLE boards ADD COLUMN sync_work_item_states INTEGER NOT NULL DEFAULT 1');
  }
  if (!boardColumnNames.has('resolution_defaults')) {
    db.exec('ALTER TABLE boards ADD COLUMN resolution_defaults TEXT');
  }
  if (!columns.has('checkout_queued')) {
    db.exec('ALTER TABLE board_cards ADD COLUMN checkout_queued INTEGER NOT NULL DEFAULT 0');
  }
  if (!columns.has('tags')) {
    db.exec("ALTER TABLE board_cards ADD COLUMN tags TEXT NOT NULL DEFAULT '[]'");
  }
  if (!columns.has('run_waiting')) {
    db.exec('ALTER TABLE board_cards ADD COLUMN run_waiting TEXT');
  }
  if (!columns.has('run_ships')) {
    db.exec('ALTER TABLE board_cards ADD COLUMN run_ships INTEGER NOT NULL DEFAULT 0');
  }
  if (!columns.has('run_pulls')) {
    db.exec("ALTER TABLE board_cards ADD COLUMN run_pulls TEXT NOT NULL DEFAULT '[]'");
  }
  if (!columns.has('pull_review')) {
    db.exec('ALTER TABLE board_cards ADD COLUMN pull_review TEXT');
  }
  if (!boardColumnNames.has('azure_project_url')) {
    db.exec('ALTER TABLE boards ADD COLUMN azure_project_url TEXT');
  }
  if (!boardColumnNames.has('ship_binding')) {
    db.exec('ALTER TABLE boards ADD COLUMN ship_binding TEXT');
  }
  const worktreeColumns = db.prepare('PRAGMA table_info(coder_card_worktrees)').all();
  if (!worktreeColumns.some((row) => row['name'] === 'repo')) {
    db.exec('ALTER TABLE coder_card_worktrees ADD COLUMN repo TEXT');
  }
}

/**
 * An older gateway refuses `ship` in the JSON and could then read no board, so it has a column. That
 * gateway can also change the destination alone: the column names the one the owner granted.
 */
function coderColumns(
  defaults: BoardCoderDefaults | null | undefined,
): [options: string | null, shipBinding: string | null] {
  if (!defaults) return [null, null];
  const { ship, ...options } = defaults;
  return [JSON.stringify(options), ship ? options.binding : null];
}

function coderDefaultsOf(row: Row): BoardCoderDefaults | null {
  const parsed = boardCoderDefaults.safeParse(readJson(maybe(row, 'coder_defaults')));
  if (!parsed.success) return null;
  const { ship: _ship, ...options } = parsed.data;
  return maybe(row, 'ship_binding') === options.binding ? { ...options, ship: true } : options;
}

// An editor may echo a bounded preview while changing another field. The
// underlying text stays intact until that field is explicitly changed.
function edited(patch: string | undefined, shown: string | undefined, original: string): string {
  return patch === undefined || patch === shown ? original : patch;
}

export function createBoardStore(db: DatabaseSync): BoardStore {
  const boardFields =
    'id, name, description, context, auto_run, require_pr_merge, coder_defaults, ship_binding, azure_project_url, sync_work_item_states, resolution_defaults, default_golem_id, scope, color, created_at, updated_at';
  const cardFields = `id, board_id, title, description, column_name, reason, priority, tags, golem_id,
    depends_on, position, run_count, run_started_at, run_finished_at, run_result, run_error,
    run_assistant_id, run_waiting, run_ships, run_pulls, checkout_queued, pull_requests, pull_review, work_item_url, work_item_review, work_item_sync, archived_at, attachments_json, created_at, updated_at,
    (SELECT json_group_array(DISTINCT COALESCE(repo, '')) FROM coder_card_worktrees
       WHERE card_id = board_cards.id) AS checkouts`;
  const selectBoards = db.prepare(
    `SELECT ${boardFields} FROM boards ORDER BY created_at ASC, id ASC`,
  );
  const selectBoard = db.prepare(`SELECT ${boardFields} FROM boards WHERE id = ?`);
  const countBoards = db.prepare('SELECT COUNT(*) AS n FROM boards');
  const insertBoard = db.prepare(
    `INSERT INTO boards (id, name, description, context, auto_run, require_pr_merge, coder_defaults, ship_binding, azure_project_url, sync_work_item_states, resolution_defaults, default_golem_id, scope, color,
       created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const writeBoard = db.prepare(
    `UPDATE boards SET name = ?, description = ?, context = ?, auto_run = ?, require_pr_merge = ?, coder_defaults = ?, ship_binding = ?, azure_project_url = ?, sync_work_item_states = ?, resolution_defaults = ?, default_golem_id = ?,
       scope = ?, color = ?, updated_at = ?
     WHERE id = ?`,
  );
  const touchBoard = db.prepare('UPDATE boards SET updated_at = ? WHERE id = ?');
  const removeBoard = db.prepare('DELETE FROM boards WHERE id = ?');
  const selectCounts = db.prepare(
    'SELECT column_name, COUNT(*) AS n FROM board_cards WHERE board_id = ? AND archived_at IS NULL GROUP BY column_name',
  );
  const selectCards = db.prepare(
    `SELECT ${cardFields} FROM board_cards WHERE board_id = ? AND archived_at IS NULL
     ORDER BY position ASC, created_at ASC, id ASC`,
  );
  const selectArchived = db.prepare(
    `SELECT ${cardFields} FROM board_cards WHERE board_id = ? AND archived_at IS NOT NULL
     ORDER BY archived_at DESC, id ASC`,
  );
  const selectCard = db.prepare(
    `SELECT ${cardFields} FROM board_cards WHERE board_id = ? AND id = ?`,
  );
  const selectCardById = db.prepare(`SELECT ${cardFields} FROM board_cards WHERE id = ?`);
  const selectColumn = db.prepare(
    `SELECT id FROM board_cards WHERE board_id = ? AND column_name = ? AND id != ?
       AND archived_at IS NULL
     ORDER BY position ASC, created_at ASC, id ASC`,
  );
  const countCards = db.prepare(
    'SELECT COUNT(*) AS n FROM board_cards WHERE board_id = ? AND archived_at IS NULL',
  );
  const countColumn = db.prepare(
    'SELECT COUNT(*) AS n FROM board_cards WHERE board_id = ? AND column_name = ? AND archived_at IS NULL',
  );
  const insertCard = db.prepare(
    `INSERT INTO board_cards (id, board_id, title, description, column_name, priority, golem_id,
       depends_on, position, created_at, updated_at, pull_requests, work_item_url, work_item_review, tags, reason)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const writeCard = db.prepare(
    `UPDATE board_cards SET title = ?, description = ?, priority = ?, golem_id = ?,
       depends_on = ?, work_item_sync = CASE WHEN work_item_url IS ? THEN work_item_sync END,
       work_item_url = ?, work_item_review = ?, tags = ?, reason = ?, updated_at = ?
     WHERE id = ?`,
  );
  const placeCard = db.prepare(
    `UPDATE board_cards SET work_item_sync = CASE WHEN column_name = ? THEN work_item_sync END,
       column_name = ?, reason = ?, position = ?, updated_at = ? WHERE id = ?`,
  );
  const writePulls = db.prepare('UPDATE board_cards SET pull_requests = ? WHERE id = ?');
  const writeRunPulls = db.prepare('UPDATE board_cards SET run_pulls = ? WHERE id = ?');
  const writeReviewed = db.prepare(`UPDATE board_cards SET pull_review = ?,
    work_item_sync = CASE WHEN work_item_sync IN ('retry', 'merge') THEN NULL ELSE work_item_sync END
    WHERE id = ?`);
  const reviewing = db.prepare(`SELECT ${cardFields} FROM board_cards
    WHERE column_name = 'review' AND archived_at IS NULL
      AND board_id IN (SELECT id FROM boards WHERE require_pr_merge = 1)`);
  const setPosition = db.prepare('UPDATE board_cards SET position = ? WHERE id = ?');
  const removeCard = db.prepare('DELETE FROM board_cards WHERE id = ?');
  const setArchived = db.prepare(
    'UPDATE board_cards SET archived_at = ?, work_item_sync = NULL, updated_at = ? WHERE id = ?',
  );
  const insertEvent = db.prepare(
    `INSERT INTO board_card_events (id, board_id, board_name, card_id, card_title, kind, detail,
       created_at, reason)
     VALUES (lower(hex(randomblob(16))), ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const selectHistory = db.prepare(
    `SELECT id, board_id, board_name, card_id, card_title, kind, detail, created_at, reason
       FROM board_card_events
      WHERE board_id = ? AND card_id = ?
        AND (? IS NULL OR rowid < (
          SELECT rowid FROM board_card_events WHERE id = ? AND board_id = ? AND card_id = ?
        ))
      ORDER BY rowid DESC LIMIT ?`,
  );
  const selectEvents = db.prepare(
    `SELECT id, board_id, board_name, card_id, card_title, kind, detail, created_at
       FROM board_card_events
      WHERE created_at >= ? AND created_at < ?
      ORDER BY rowid ASC LIMIT ?`,
  );
  const selectBoardEvents = db.prepare(
    `SELECT id, board_id, board_name, card_id, card_title, kind, detail, created_at
       FROM board_card_events
      WHERE board_id = ? AND created_at >= ? AND created_at < ?
      ORDER BY rowid ASC LIMIT ?`,
  );
  const writeDependencies = db.prepare('UPDATE board_cards SET depends_on = ? WHERE id = ?');
  const writeAttachments = db.prepare(
    'UPDATE board_cards SET attachments_json = ?, updated_at = ? WHERE id = ?',
  );
  const beginRun = db.prepare(
    `UPDATE board_cards SET column_name = 'running', reason = NULL, work_item_sync = NULL, run_count = run_count + 1,
       run_started_at = ?, run_finished_at = NULL, run_result = NULL, run_error = NULL,
       run_assistant_id = NULL, run_waiting = NULL, run_ships = 0, run_pulls = '[]',
       checkout_queued = 0, updated_at = ?
     WHERE id = ? AND column_name != 'running'`,
  );
  const endRun = db.prepare(
    `UPDATE board_cards SET column_name = ?, work_item_sync = NULL, run_finished_at = ?, run_result = ?, run_error = ?,
       run_assistant_id = ?, run_waiting = NULL, checkout_queued = 0, position = ?, updated_at = ?
     WHERE id = ? AND column_name = 'running'`,
  );
  const holdRun = db.prepare(
    `UPDATE board_cards SET run_result = ?, run_assistant_id = ?, run_waiting = ?, checkout_queued = 0, updated_at = ?
     WHERE id = ? AND column_name = 'running'`,
  );
  const selectWaiting = db.prepare(
    `SELECT id, board_id FROM board_cards
      WHERE column_name = 'running' AND run_waiting IS NOT NULL AND archived_at IS NULL`,
  );
  const selectRunning = db.prepare(
    "SELECT DISTINCT golem_id FROM board_cards WHERE column_name = 'running' AND golem_id IS NOT NULL",
  );
  const selectInterrupted = db.prepare(
    "SELECT id, board_id FROM board_cards WHERE column_name = 'running' AND run_waiting IS NULL",
  );
  const selectBot = db.prepare('SELECT id FROM bots WHERE id = ?');
  const selectGolemBoards = db.prepare(
    `SELECT board_id FROM board_cards WHERE golem_id = ?
     UNION SELECT id AS board_id FROM boards WHERE default_golem_id = ?
     UNION SELECT board_id FROM board_golems WHERE bot_id = ?`,
  );
  const selectManualGolems = db.prepare(
    'SELECT bot_id FROM board_golems WHERE board_id = ? ORDER BY position ASC, bot_id ASC',
  );
  const selectAllManualGolems = db.prepare(
    'SELECT board_id, bot_id FROM board_golems ORDER BY board_id ASC, position ASC, bot_id ASC',
  );
  const clearManualGolems = db.prepare('DELETE FROM board_golems WHERE board_id = ?');
  const insertManualGolem = db.prepare(
    'INSERT INTO board_golems (board_id, bot_id, position) VALUES (?, ?, ?)',
  );
  const selectCardGolems = db.prepare(
    `SELECT golem_id FROM board_cards WHERE board_id = ? AND archived_at IS NULL
     ORDER BY position ASC, created_at ASC, id ASC`,
  );
  const selectAllActiveCardMeta = db.prepare(
    `SELECT board_id, column_name, golem_id FROM board_cards WHERE archived_at IS NULL
     ORDER BY board_id ASC, position ASC, created_at ASC, id ASC`,
  );
  const selectShared = db.prepare('SELECT 1 AS shared FROM member_golems WHERE bot_id = ? LIMIT 1');

  const listeners = new Set<(boardId: string) => void>();
  const changed = new Set<string>();
  function boardChanged(boardId: string): void {
    if (listeners.size === 0) {
      return;
    }
    if (changed.size === 0) {
      queueMicrotask(tell);
    }
    changed.add(boardId);
  }
  function tell(): void {
    const ids = [...changed];
    changed.clear();
    for (const boardId of ids) {
      for (const listener of [...listeners]) {
        try {
          listener(boardId);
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

  function ships(row: Row): boolean {
    return row['run_ships'] === 1;
  }

  function pullContext(row: Row) {
    const review = maybe(row, 'pull_review');
    return {
      text: str(row, 'title') + '\n' + str(row, 'description'),
      reviewed: review === null ? null : (pullResolutions.safeParse(readJson(review)).data ?? {}),
    };
  }

  function toCard(row: Row): BoardCard {
    const startedAt = maybe(row, 'run_started_at');
    const sync = maybe(row, 'work_item_sync');
    const checkouts = idsOf(str(row, 'checkouts'));
    const context = pullContext(row);
    return {
      id: str(row, 'id'),
      boardId: str(row, 'board_id'),
      title: str(row, 'title'),
      description: str(row, 'description'),
      workItemUrl: maybe(row, 'work_item_url'),
      workItemReview: maybe(row, 'work_item_review') || null,
      workItemSync: sync
        ? workItemSyncSchema.safeParse(sync.startsWith('{') ? readJson(sync) : sync).data
        : null,
      column: columnOf(str(row, 'column_name')),
      reason: maybe(row, 'reason') ?? undefined,
      priority: priorityOf(str(row, 'priority')),
      tags: tagsOf(str(row, 'tags')),
      golemId: maybe(row, 'golem_id'),
      ...readCardDependencies(readJson(str(row, 'depends_on'))),
      position: num(row, 'position'),
      pullRequests: pullRequests(
        context,
        idsOf(maybe(row, 'pull_requests') ?? '[]'),
        ships(row) && !context.reviewed ? [] : undefined,
        checkouts,
      ),
      ...(checkouts.length > 0 ? { checkedOut: true } : {}),
      runCount: num(row, 'run_count'),
      lastRun:
        startedAt === null
          ? null
          : {
              startedAt,
              finishedAt: maybe(row, 'run_finished_at'),
              result: maybe(row, 'run_result'),
              error: maybe(row, 'run_error'),
              assistantMessageId: maybe(row, 'run_assistant_id'),
              waitingFor: maybe(row, 'run_waiting'),
              ...(row['checkout_queued'] === 1 ? { checkoutQueued: true } : {}),
            },
      archivedAt: maybe(row, 'archived_at'),
      attachments: attachmentsOf(maybe(row, 'attachments_json') ?? '[]'),
      createdAt: str(row, 'created_at'),
      updatedAt: str(row, 'updated_at'),
    };
  }

  function emptyCounts(): Record<BoardColumn, number> {
    return Object.fromEntries(boardColumns.map((column) => [column, 0])) as Record<
      BoardColumn,
      number
    >;
  }

  function counts(boardId: string): Record<BoardColumn, number> {
    const result = emptyCounts();
    for (const row of selectCounts.all(boardId)) {
      result[columnOf(str(row, 'column_name'))] = num(row, 'n');
    }
    return result;
  }

  function manualGolems(boardId: string): string[] {
    return selectManualGolems
      .all(boardId)
      .map((row) => str(row, 'bot_id'))
      .slice(0, boardGolemsMax);
  }

  function buildSummary(
    row: Row,
    manual: string[],
    cardGolems: { readonly golemId: string | null }[],
    boardCounts: Record<BoardColumn, number>,
  ): BoardSummary {
    const { blocked, ...others } = boardCounts;
    return {
      id: str(row, 'id'),
      name: str(row, 'name'),
      description: str(row, 'description'),
      coderDefaults: coderDefaultsOf(row),
      requirePrMerge: row['require_pr_merge'] !== 0,
      azureProjectUrl: maybe(row, 'azure_project_url'),
      syncWorkItemStates: row['sync_work_item_states'] === 1,
      resolutionDefaults: resolutionDefaults.safeParse(readJson(maybe(row, 'resolution_defaults')))
        .data,
      autoRun: num(row, 'auto_run') === 1,
      defaultGolemId: maybe(row, 'default_golem_id'),
      scope: scopeOf(maybe(row, 'scope')),
      color: maybe(row, 'color'),
      manualGolemIds: manual,
      golemIds: projectGolemIds(manual, cardGolems),
      channelId: null,
      createdAt: str(row, 'created_at'),
      updatedAt: str(row, 'updated_at'),
      counts: others,
      blockedCount: blocked,
    };
  }

  function toSummary(row: Row): BoardSummary {
    const id = str(row, 'id');
    const manual = manualGolems(id);
    const cardGolems = selectCardGolems
      .all(id)
      .map((entry) => ({ golemId: maybe(entry, 'golem_id') }));
    return buildSummary(row, manual, cardGolems, counts(id));
  }

  function cardsOf(boardId: string): BoardCard[] {
    return selectCards.all(boardId).map(toCard);
  }

  function boardNameOf(boardId: string): string {
    const row = selectBoard.get(boardId);
    return row === undefined ? 'Board' : str(row, 'name');
  }

  function record(
    boardId: string,
    card: Pick<BoardCard, 'id' | 'title'>,
    kind: CardActivityKind,
    detail: string | null,
    nowIso: string,
    reason?: string,
  ): void {
    insertEvent.run(
      boardId,
      boardNameOf(boardId),
      card.id,
      card.title,
      kind,
      detail === null ? null : detail.slice(0, cardActivityDetailMaxLength),
      nowIso,
      reason || null,
    );
  }

  function toActivity(row: Row): CardActivity {
    return {
      id: str(row, 'id'),
      boardId: str(row, 'board_id'),
      boardName: str(row, 'board_name'),
      cardId: str(row, 'card_id'),
      cardTitle: str(row, 'card_title'),
      kind: str(row, 'kind') as CardActivityKind,
      detail: maybe(row, 'detail'),
      createdAt: str(row, 'created_at'),
    };
  }

  function getBoard(id: string): Board | null {
    const row = selectBoard.get(id);
    if (row === undefined) {
      return null;
    }
    return { ...toSummary(row), context: str(row, 'context'), cards: cardsOf(id) };
  }

  function getCard(boardId: string, cardId: string): BoardCard | null {
    const row = selectCard.get(boardId, cardId);
    return row === undefined ? null : toCard(row);
  }

  function renumber(
    boardId: string,
    column: BoardColumn,
    cardId: string,
    position: number | null,
  ): number {
    const others = selectColumn.all(boardId, column, cardId).map((row) => str(row, 'id'));
    const at = position === null ? others.length : Math.min(position, others.length);
    const order =
      position === null ? others : [...others.slice(0, at), cardId, ...others.slice(at)];
    order.forEach((id, index) => setPosition.run(index, id));
    return at;
  }

  function golemRefusal(golemId: string | null | undefined): BoardRefusal | null {
    if (golemId === undefined || golemId === null) {
      return null;
    }
    if (selectBot.get(golemId) === undefined) {
      return 'unknown_golem';
    }
    return selectShared.get(golemId) === undefined ? null : 'sealed_golem';
  }

  function golemsRefusal(
    golemIds: readonly string[],
    kept: readonly string[],
  ): BoardRefusal | null {
    for (const golemId of golemIds) {
      const refused = kept.includes(golemId) ? null : golemRefusal(golemId);
      if (refused !== null) {
        return refused;
      }
    }
    return null;
  }

  function writeManualGolems(boardId: string, golemIds: readonly string[]): void {
    clearManualGolems.run(boardId);
    golemIds
      .slice(0, boardGolemsMax)
      .forEach((golemId, index) => insertManualGolem.run(boardId, golemId, index));
  }

  function golemOfNewCard(boardId: string, golemId: string | null | undefined): string | null {
    if (golemId !== undefined) {
      return golemId;
    }
    const row = selectBoard.get(boardId);
    const fallback = row === undefined ? null : maybe(row, 'default_golem_id');
    return golemRefusal(fallback) === null ? fallback : null;
  }

  function checkLinks(
    boardId: string,
    cardId: string,
    golemId: string | null | undefined,
    dependsOn: readonly string[] | undefined,
  ): CardRefusal | null {
    const refused = golemRefusal(golemId);
    if (refused !== null) {
      return refused;
    }
    if (dependsOn === undefined) {
      return null;
    }
    const cards = cardsOf(boardId);
    const known = new Set(cards.map((card) => card.id));
    if (dependsOn.some((dependency) => !known.has(dependency) || dependency === cardId)) {
      return dependsOn.includes(cardId) ? 'cycle' : 'unknown_dependency';
    }
    return dependencyCycle(cards, cardId, dependsOn) ? 'cycle' : null;
  }

  function requiresMerge(boardId: string): boolean {
    return selectBoard.get(boardId)?.['require_pr_merge'] !== 0;
  }

  function editPulls(
    row: Row,
    current: BoardCard,
    patch: CardPatch,
    taskChanged: boolean,
  ): string[] | null {
    const repair = patch.repairPullRequests;
    const fixes = repair?.resolutions ?? {};
    const numbers = Object.keys(fixes);
    if (
      repair &&
      (repair.runCount !== current.runCount ||
        repair.updatedAt !== current.updatedAt ||
        numbers.some((number) => !current.pullRequests?.includes(number)))
    )
      return null;

    const additions = patch.linkPr ? [patch.linkPr] : (patch.addPullRequests ?? []);
    const context = pullContext(row);
    const unresolved = current.pullRequests?.some((link) => link.startsWith('#'));
    if (repair || (patch.addPullRequests && unresolved) || (taskChanged && context.reviewed)) {
      const reviewed = { ...(taskChanged ? {} : context.reviewed), ...fixes };
      writeReviewed.run(JSON.stringify(reviewed), current.id);
    }
    if (!repair && !additions.length) return [];

    const changes: string[] = [];
    const checkouts = idsOf(str(row, 'checkouts'));
    const saved = pullRequests(
      '',
      idsOf(maybe(row, 'pull_requests') ?? '[]'),
      undefined,
      checkouts,
    );
    const corrected = saved.flatMap((link) =>
      Object.hasOwn(fixes, link) ? (fixes[link] ?? []) : link,
    );
    const targets = Object.values(fixes).filter((link) => link !== null);
    const links = pullRequests('', [...corrected, ...targets, ...additions], undefined, checkouts);
    if (links.join(',') !== saved.join(',')) {
      writePulls.run(JSON.stringify(links), current.id);
      if (additions.length) changes.push(`linked ${additions.join(', ')}`);
    }
    if (repair) {
      const given = pullRequests(context);
      const own = idsOf(str(row, 'run_pulls')).flatMap((link) => {
        if (!Object.hasOwn(fixes, link)) return link;
        const target = fixes[link];
        return target && !given.includes(target) && !given.includes(link) ? target : [];
      });
      writeRunPulls.run(JSON.stringify([...new Set(own)]), current.id);
      for (const number of numbers)
        changes.push(fixes[number] ? `linked ${fixes[number]}` : `dismissed ${number}`);
    }
    return changes;
  }

  function savePulls(row: Row, report: string, ofRun = false): string[] {
    const text = pullContext(row);
    const saved = idsOf(maybe(row, 'pull_requests') ?? '[]');
    const checkouts = idsOf(str(row, 'checkouts'));
    const shipping = ships(row);
    const infer = shipping && !text.reviewed;
    const links = pullRequests(report, saved, infer ? pullRequests(text) : undefined, checkouts);
    writePulls.run(JSON.stringify(links), str(row, 'id'));
    const all = pullRequests(text, links, infer ? [] : undefined, checkouts);
    if (ofRun && shipping) {
      const own = [...idsOf(str(row, 'run_pulls')), ...ownPulls(report, text, saved, checkouts)];
      // Resolved here, so a link added after the run cannot choose the repository of a bare number.
      writeRunPulls.run(JSON.stringify(resolveOwnPulls(own, text, all, checkouts)), str(row, 'id'));
    }
    return all;
  }

  function place(
    current: BoardCard,
    column: BoardColumn,
    position: number,
    nowIso: string,
    reason?: string,
  ): void {
    const { boardId, id: cardId } = current;
    const at = renumber(boardId, column, cardId, position);
    const nextReason = reason ?? (current.column === column ? current.reason : undefined);
    placeCard.run(column, column, nextReason || null, at, nowIso, cardId);
    if (current.column !== column) {
      renumber(boardId, current.column, cardId, null);
    }
    touchBoard.run(nowIso, boardId);
    record(
      boardId,
      current,
      'moved',
      current.column === column ? `${column} position ${at + 1}` : `${current.column} → ${column}`,
      nowIso,
      reason,
    );
  }

  function reviewIfLinked(card: BoardCard, nowIso: string): void {
    if (
      card.column === 'done' &&
      card.archivedAt === null &&
      card.pullRequests?.length &&
      requiresMerge(card.boardId)
    ) {
      place(card, 'review', boardCardsMax, nowIso);
    }
  }

  const legacy = db
    .prepare(`SELECT ${cardFields} FROM board_cards WHERE pull_requests IS NULL`)
    .all();
  if (legacy.length) {
    inTransaction(() => {
      const nowIso = new Date().toISOString();
      for (const row of legacy) {
        const links = savePulls(row, maybe(row, 'run_result') ?? '');
        reviewIfLinked({ ...toCard(row), pullRequests: links }, nowIso);
      }
    });
  }

  function finishCardRun(cardId: string, outcome: CardOutcome, nowIso: string): BoardCard | null {
    const row = selectCardById.get(cardId);
    if (row === undefined) {
      return null;
    }
    const boardId = str(row, 'board_id');
    const finished = inTransaction(() => {
      if (row['column_name'] !== 'running') return false;
      const links = savePulls(row, outcome.result ?? '', true);
      const column =
        outcome.column === 'done' && (links.length > 0 || ships(row)) && requiresMerge(boardId)
          ? 'review'
          : outcome.column;
      const position = num(countColumn.get(boardId, column) ?? { n: 0 }, 'n');
      const changes = endRun.run(
        column,
        nowIso,
        outcome.result === null ? null : outcome.result.slice(0, cardResultMaxLength),
        outcome.error === null ? null : outcome.error.slice(0, 500),
        outcome.assistantMessageId,
        position,
        nowIso,
        cardId,
      ).changes;
      if (changes > 0) {
        record(
          boardId,
          { id: cardId, title: maybe(row, 'title') ?? 'Card' },
          'run_finished',
          column,
          nowIso,
        );
      }
      return changes > 0;
    });
    if (!finished) {
      return null;
    }
    boardChanged(boardId);
    return getCard(boardId, cardId);
  }

  return {
    listBoards() {
      const rows = selectBoards.all();
      if (rows.length === 0) {
        return [];
      }
      const manualByBoard = new Map<string, string[]>();
      for (const row of selectAllManualGolems.all()) {
        const boardId = str(row, 'board_id');
        let list = manualByBoard.get(boardId);
        if (list === undefined) {
          list = [];
          manualByBoard.set(boardId, list);
        }
        if (list.length < boardGolemsMax) {
          list.push(str(row, 'bot_id'));
        }
      }
      const countsByBoard = new Map<string, Record<BoardColumn, number>>();
      const cardGolemsByBoard = new Map<string, { readonly golemId: string | null }[]>();
      for (const row of selectAllActiveCardMeta.all()) {
        const boardId = str(row, 'board_id');
        let boardCounts = countsByBoard.get(boardId);
        if (boardCounts === undefined) {
          boardCounts = emptyCounts();
          countsByBoard.set(boardId, boardCounts);
        }
        boardCounts[columnOf(str(row, 'column_name'))] += 1;
        let golems = cardGolemsByBoard.get(boardId);
        if (golems === undefined) {
          golems = [];
          cardGolemsByBoard.set(boardId, golems);
        }
        golems.push({ golemId: maybe(row, 'golem_id') });
      }
      return rows.map((row) => {
        const id = str(row, 'id');
        return buildSummary(
          row,
          manualByBoard.get(id) ?? [],
          cardGolemsByBoard.get(id) ?? [],
          countsByBoard.get(id) ?? emptyCounts(),
        );
      });
    },
    getBoard,
    createBoard(board, nowIso) {
      const { id, ...fields } = board;
      const parsed = parseCreateBoardRequest({
        ...fields,
        azureProjectUrl: fields.azureProjectUrl === '' ? null : fields.azureProjectUrl,
      });
      if (!parsed.success || !id.trim() || id.length > 100) return 'invalid';
      board = { ...board, ...parsed.data };
      const created = inTransaction(() => {
        if (num(countBoards.get() ?? { n: 0 }, 'n') >= boardsMax) {
          return 'limit' as const;
        }
        const refused =
          golemRefusal(board.defaultGolemId) ?? golemsRefusal(board.golemIds ?? [], []);
        if (refused !== null) {
          return refused;
        }
        insertBoard.run(
          board.id,
          board.name,
          board.description,
          board.context,
          board.autoRun ? 1 : 0,
          board.requirePrMerge === false ? 0 : 1,
          ...coderColumns(board.coderDefaults),
          board.azureProjectUrl ?? null,
          Number(board.syncWorkItemStates !== false),
          JSON.stringify(board.resolutionDefaults ?? []),
          board.defaultGolemId ?? null,
          board.scope ?? 'personal',
          board.color ?? null,
          nowIso,
          nowIso,
        );
        writeManualGolems(board.id, board.golemIds ?? []);
        return getBoard(board.id);
      });
      if (created === null) {
        throw new Error(`Board was not stored: ${board.id}`);
      }
      if (typeof created === 'object') {
        boardChanged(created.id);
      }
      return created;
    },
    updateBoard(id, patch, nowIso, saveDestination) {
      const parsed = parseUpdateBoardRequest(patch);
      if (!parsed.success) return 'invalid';
      patch = parsed.data;
      const current = getBoard(id);
      if (current === null) {
        return null;
      }
      const refused =
        (patch.defaultGolemId === current.defaultGolemId
          ? null
          : golemRefusal(patch.defaultGolemId)) ??
        golemsRefusal(patch.golemIds ?? [], current.manualGolemIds);
      if (refused !== null) {
        return refused;
      }
      inTransaction(() => {
        const shown = parseBoard({ ...current, cards: [] }).data;
        const row = selectBoard.get(id)!;
        const projectChanged =
          patch.azureProjectUrl !== undefined && patch.azureProjectUrl !== current.azureProjectUrl;
        const defaults =
          patch.coderDefaults === undefined
            ? ([maybe(row, 'coder_defaults'), maybe(row, 'ship_binding')] as const)
            : coderColumns(patch.coderDefaults);
        writeBoard.run(
          edited(patch.name, shown?.name, current.name),
          edited(patch.description, shown?.description, current.description),
          edited(patch.context, shown?.context, current.context),
          (patch.autoRun ?? current.autoRun) ? 1 : 0,
          (patch.requirePrMerge ?? current.requirePrMerge) ? 1 : 0,
          ...defaults,
          patch.azureProjectUrl === undefined
            ? (current.azureProjectUrl ?? null)
            : patch.azureProjectUrl,
          Number(patch.syncWorkItemStates ?? current.syncWorkItemStates),
          JSON.stringify(
            patch.resolutionDefaults ?? (projectChanged ? [] : (current.resolutionDefaults ?? [])),
          ),
          patch.defaultGolemId === undefined ? current.defaultGolemId : patch.defaultGolemId,
          patch.scope ?? current.scope,
          patch.color === undefined ? current.color : patch.color,
          nowIso,
          id,
        );
        if (projectChanged) {
          db.prepare(
            "UPDATE board_cards SET work_item_review = ? WHERE board_id = ? AND work_item_url IS NULL AND archived_at IS NULL AND (work_item_review IS NULL OR work_item_review NOT IN ('creating','') AND work_item_review NOT LIKE 'Creation was interrupted.%')",
          ).run('pending', id);
        }
        if (
          projectChanged ||
          (patch.syncWorkItemStates !== undefined &&
            patch.syncWorkItemStates !== current.syncWorkItemStates)
        ) {
          db.prepare('UPDATE board_cards SET work_item_sync = NULL WHERE board_id = ?').run(id);
        } else if (patch.resolutionDefaults || patch.requirePrMerge === false) {
          db.prepare(
            "UPDATE board_cards SET work_item_sync = NULL WHERE board_id = ? AND (work_item_sync LIKE '{%' OR work_item_sync = 'merge')",
          ).run(id);
        }
        if (patch.requirePrMerge && !current.requirePrMerge) {
          for (const card of current.cards) reviewIfLinked(card, nowIso);
        }
        if (patch.golemIds !== undefined) {
          writeManualGolems(id, patch.golemIds);
        }
        // A newly created destination and its first board binding must commit together.
        saveDestination?.();
      });
      boardChanged(id);
      return getBoard(id);
    },
    deleteBoard(id) {
      const removed = removeBoard.run(id).changes > 0;
      if (removed) {
        boardChanged(id);
      }
      return removed;
    },
    getCard,
    workItemSyncBoards(retry) {
      return db
        .prepare(
          `SELECT DISTINCT board_id FROM board_cards JOIN boards ON boards.id = board_id
        WHERE sync_work_item_states = 1 AND azure_project_url IS NOT NULL
          AND archived_at IS NULL AND work_item_url IS NOT NULL
          AND (work_item_sync IS NULL OR (? AND (work_item_sync IN ('retry', 'merge', 'shared') OR work_item_sync LIKE '{%')))`,
        )
        .all(Number(retry))
        .map((row) => str(row, 'board_id'));
    },
    markWorkItemSync(card, status) {
      // Sync metadata must not invalidate an in-flight PR check or a card edit.
      const value = typeof status === 'string' ? status : JSON.stringify(status);
      const { changes } = db
        .prepare(
          `UPDATE board_cards SET work_item_sync = ?
          WHERE id = ? AND board_id = ? AND archived_at IS NULL
            AND work_item_url = ? AND column_name = ? AND work_item_sync IS NOT ?`,
        )
        .run(value, card.id, card.boardId, card.workItemUrl ?? null, card.column, value);
      if (changes) boardChanged(card.boardId);
    },
    hasWorkItemTasks(boardId) {
      return (
        db
          .prepare(
            "SELECT 1 FROM board_cards WHERE board_id = ? AND archived_at IS NULL AND (work_item_review IN ('pending','creating') OR work_item_review LIKE 'choice:%') LIMIT 1",
          )
          .get(boardId) !== undefined
      );
    },
    resolveWorkItem(card, status, url, nowIso) {
      if (url !== null && !workItemUrlSchema.safeParse(url).success) return false;
      const result = db
        .prepare(
          `UPDATE board_cards SET work_item_review = ?, work_item_url = ?, work_item_sync = NULL, updated_at = ?
        WHERE board_id = ? AND id = ? AND work_item_url IS NULL AND work_item_review = ? AND archived_at IS NULL`,
        )
        .run(status, url, nowIso, card.boardId, card.id, card.workItemReview ?? null);
      if (!result.changes) return false;
      if (url) record(card.boardId, card, 'updated', 'work item', nowIso);
      touchBoard.run(nowIso, card.boardId);
      boardChanged(card.boardId);
      return true;
    },
    createCard(boardId, card, nowIso) {
      const { id, ...fields } = card;
      const parsed = parseCreateCardRequest({ ...fields, priority: priorityOf(fields.priority) });
      if (!parsed.success || !id.trim() || id.length > 100) return 'invalid';
      card = { ...card, ...parsed.data };
      const created = inTransaction((): BoardCard | CardRefusal | null => {
        const boardRow = selectBoard.get(boardId);
        if (!boardRow) {
          return null;
        }
        if (num(countCards.get(boardId) ?? { n: 0 }, 'n') >= boardCardsMax) {
          return 'limit';
        }
        let golemId = golemOfNewCard(boardId, card.golemId);
        if (
          card.golemId === undefined &&
          golemId === null &&
          (codeCommand(card.title) || codeCommand(card.description))
        ) {
          const coders = db
            .prepare("SELECT id FROM bots WHERE template_id = 'coder'")
            .all()
            .map((row) => str(row, 'id'))
            .filter((id) => golemRefusal(id) === null);
          if (coders.length === 1) golemId = coders[0]!;
        }
        const refused = checkLinks(boardId, card.id, golemId, card.dependsOn);
        if (refused !== null) {
          return refused;
        }
        const url =
          card.workItemUrl === undefined
            ? inferWorkItemUrl(card.title + '\n' + card.description)
            : (card.workItemUrl ?? null);
        insertCard.run(
          card.id,
          boardId,
          card.title,
          card.description,
          card.column,
          card.priority,
          golemId,
          JSON.stringify(card.dependsOn),
          num(countColumn.get(boardId, card.column) ?? { n: 0 }, 'n'),
          nowIso,
          nowIso,
          JSON.stringify(card.addPullRequests ?? []),
          url,
          card.workItemUrl === null ? '' : !url ? 'pending' : null,
          JSON.stringify(card.tags ?? []),
          card.reason || null,
        );
        touchBoard.run(nowIso, boardId);
        record(boardId, card, 'created', `${card.column} · ${card.priority}`, nowIso, card.reason);
        return getCard(boardId, card.id);
      });
      if (typeof created === 'object' && created !== null) {
        boardChanged(boardId);
      }
      return created;
    },
    updateCard(boardId, cardId, patch, nowIso) {
      const { linkPr, ...fields } = patch;
      if (linkPr !== undefined && !singlePullRequest(linkPr)) return 'invalid';
      if (linkPr === undefined || Object.keys(fields).length) {
        const parsed = parseUpdateCardRequest(fields);
        if (!parsed.success) return 'invalid';
        patch = { ...parsed.data, linkPr };
      }
      const updated = inTransaction((): BoardCard | CardRefusal | null => {
        const row = selectCard.get(boardId, cardId);
        if (!row) return null;
        const current = toCard(row);
        if (current.archivedAt !== null) {
          return null;
        }
        if (current.column === 'running' || current.workItemReview === 'creating') {
          return 'running';
        }
        // Older forms echo the recovered list on every save. Only a reviewed
        // replacement can unblock a task with unreadable dependencies.
        const preserveDependencies = current.dependenciesInvalid && !patch.repairDependencies;
        if (
          preserveDependencies &&
          patch.dependsOn !== undefined &&
          JSON.stringify(patch.dependsOn) !== JSON.stringify(current.dependsOn)
        )
          return 'invalid';
        const dependsOn = preserveDependencies ? undefined : patch.dependsOn;
        const refused = checkLinks(boardId, cardId, patch.golemId, dependsOn);
        if (refused !== null) {
          return refused;
        }
        const shown = parseBoardCard(current).data;
        const title = edited(patch.title, shown?.title, current.title);
        const description = edited(patch.description, shown?.description, current.description);
        const changed: string[] = [];
        const reason = patch.reason ?? current.reason ?? '';
        const reasonChanged = reason !== (current.reason ?? '');
        if (reasonChanged)
          changed.push(`${current.column} reason ${reason ? 'edited' : 'cleared'}`);
        if (title !== current.title) {
          changed.push('title');
        }
        if (description !== current.description) {
          changed.push('task');
        }
        const workItemUrl =
          patch.workItemUrl === undefined ? (current.workItemUrl ?? null) : patch.workItemUrl;
        if (workItemUrl !== current.workItemUrl) changed.push('work item');
        if (patch.priority !== undefined && patch.priority !== current.priority) {
          changed.push(`priority ${current.priority} → ${patch.priority}`);
        }
        if (patch.tags !== undefined && patch.tags.join('\n') !== current.tags.join('\n')) {
          changed.push(patch.tags.length === 0 ? 'no tags' : `tagged ${patch.tags.join(', ')}`);
        }
        if (patch.golemId !== undefined && patch.golemId !== current.golemId) {
          changed.push('agent');
        }
        if (
          dependsOn !== undefined &&
          (current.dependenciesInvalid || dependsOn.join('\n') !== current.dependsOn.join('\n'))
        ) {
          changed.push('waits for');
        }
        const pulls = editPulls(
          row,
          current,
          patch,
          title !== current.title || description !== current.description,
        );
        if (!pulls) return 'invalid';
        changed.push(...pulls);
        if (patch.linkPr && !Object.keys(fields).length && !changed.length) return current;
        writeCard.run(
          title,
          description,
          patch.priority ?? current.priority,
          patch.golemId === undefined ? current.golemId : patch.golemId,
          dependsOn === undefined ? str(row, 'depends_on') : JSON.stringify(dependsOn),
          workItemUrl,
          workItemUrl,
          patch.workItemChoice && current.workItemReview && !workItemUrl
            ? 'choice:' + JSON.stringify(patch.workItemChoice)
            : patch.workItemUrl === undefined
              ? maybe(row, 'work_item_review')
              : patch.workItemUrl === null
                ? ''
                : null,
          patch.tags === undefined ? str(row, 'tags') : JSON.stringify(patch.tags),
          reason || null,
          nowIso,
          cardId,
        );
        touchBoard.run(nowIso, boardId);
        if (changed.length > 0) {
          record(
            boardId,
            current,
            'updated',
            changed.join(', '),
            nowIso,
            reasonChanged ? reason : undefined,
          );
          if (current.column === 'done') {
            const edited = getCard(boardId, cardId);
            if (edited?.pullRequests?.some((link) => !current.pullRequests?.includes(link)))
              reviewIfLinked(edited, nowIso);
          }
        }
        return getCard(boardId, cardId);
      });
      if (typeof updated === 'object' && updated !== null) {
        boardChanged(boardId);
      }
      return updated;
    },
    cardsAwaitingMerge() {
      return reviewing.all().flatMap((row): AwaitingMerge[] => {
        const card = toCard(row);
        const links = card.pullRequests ?? [];
        if (!ships(row)) return links.length > 0 ? [{ card, own: null }] : [];
        if (links.some((link) => link.startsWith('#'))) return [];
        // Not completed from the other links of the card: one added after the run proves nothing about it.
        const pulls = resolveOwnPulls(
          idsOf(str(row, 'run_pulls')),
          pullContext(row),
          undefined,
          idsOf(str(row, 'checkouts')),
        );
        return pulls.length > 0
          ? [{ card, own: { since: str(row, 'run_started_at'), pulls } }]
          : [];
      });
    },
    moveCard(boardId, cardId, column, position, nowIso, evidence) {
      const moved = inTransaction((): BoardCard | 'running' | null => {
        const current = getCard(boardId, cardId);
        if (current === null || current.archivedAt !== null) {
          return null;
        }
        if (current.column === 'running' || column === 'running') {
          return 'running';
        }
        const requestedColumn = column;
        const verified = evidence?.verified ?? evidence?.ownerDone;
        if (verified) {
          if (
            column !== 'done' ||
            current.column !== (evidence?.ownerDone ? verified.column : 'review') ||
            current.id !== verified.id ||
            !requiresMerge(boardId) ||
            current.runCount !== verified.runCount ||
            current.updatedAt !== verified.updatedAt ||
            current.pullRequests?.join(',') !== verified.pullRequests?.join(',')
          )
            return null;
        } else {
          const row = selectCardById.get(cardId)!;
          const links = evidence?.report
            ? savePulls(row, evidence.report)
            : (current.pullRequests ?? []);
          if (
            column === 'done' &&
            (links.length > 0 ||
              (evidence?.report !== undefined &&
                (ships(row) ||
                  expectsPullRequest(
                    current,
                    [current.lastRun?.result, evidence.report].join('\n'),
                  )))) &&
            requiresMerge(boardId) &&
            (current.column !== 'done' || links.join(',') !== current.pullRequests?.join(','))
          ) {
            column = 'review';
          }
        }
        place(
          current,
          column,
          position,
          nowIso,
          column === requestedColumn ? evidence?.reason : undefined,
        );
        return getCard(boardId, cardId);
      });
      if (typeof moved === 'object' && moved !== null) {
        boardChanged(boardId);
      }
      return moved;
    },
    deleteCard(boardId, cardId, nowIso) {
      const outcome = inTransaction((): 'deleted' | 'running' | null => {
        const current = getCard(boardId, cardId);
        if (current === null || current.archivedAt !== null) {
          return null;
        }
        if (current.column === 'running' || current.workItemReview === 'creating') {
          return 'running';
        }
        removeCard.run(cardId);
        for (const card of cardsOf(boardId)) {
          if (!card.dependenciesInvalid && card.dependsOn.includes(cardId)) {
            writeDependencies.run(
              JSON.stringify(card.dependsOn.filter((dependency) => dependency !== cardId)),
              card.id,
            );
          }
        }
        renumber(boardId, current.column, cardId, null);
        touchBoard.run(nowIso, boardId);
        record(boardId, current, 'deleted', null, nowIso);
        return 'deleted';
      });
      if (outcome === 'deleted') {
        boardChanged(boardId);
      }
      return outcome;
    },
    startCardRun(boardId, cardId, nowIso) {
      const current = getCard(boardId, cardId);
      if (current === null || current.archivedAt !== null) {
        return null;
      }
      if (beginRun.run(nowIso, nowIso, cardId).changes === 0) {
        return 'running';
      }
      record(boardId, current, 'run_started', null, nowIso);
      boardChanged(boardId);
      return getCard(boardId, cardId);
    },
    archiveCard(boardId, cardId, nowIso) {
      const archived = inTransaction((): BoardCard | 'running' | null => {
        const current = getCard(boardId, cardId);
        if (current === null) {
          return null;
        }
        if (current.column === 'running' || current.workItemReview === 'creating') {
          return 'running';
        }
        if (current.archivedAt !== null) {
          return current;
        }
        setArchived.run(nowIso, nowIso, cardId);
        for (const card of cardsOf(boardId)) {
          if (!card.dependenciesInvalid && card.dependsOn.includes(cardId)) {
            writeDependencies.run(
              JSON.stringify(card.dependsOn.filter((dependency) => dependency !== cardId)),
              card.id,
            );
          }
        }
        renumber(boardId, current.column, cardId, null);
        touchBoard.run(nowIso, boardId);
        record(boardId, current, 'archived', current.column, nowIso);
        return getCard(boardId, cardId);
      });
      if (typeof archived === 'object' && archived !== null) {
        boardChanged(boardId);
      }
      return archived;
    },
    restoreCard(boardId, cardId, nowIso) {
      const restored = inTransaction((): BoardCard | null => {
        const current = getCard(boardId, cardId);
        if (current === null || current.archivedAt === null) {
          return current;
        }
        const position = num(countColumn.get(boardId, current.column) ?? { n: 0 }, 'n');
        setArchived.run(null, nowIso, cardId);
        setPosition.run(position, cardId);
        touchBoard.run(nowIso, boardId);
        record(boardId, current, 'restored', current.column, nowIso);
        reviewIfLinked({ ...current, archivedAt: null }, nowIso);
        return getCard(boardId, cardId);
      });
      if (restored !== null) {
        boardChanged(boardId);
      }
      return restored;
    },
    archivedCards(boardId) {
      return selectArchived.all(boardId).map(toCard);
    },
    attachToCard(boardId, cardId, attachment, nowIso) {
      if (!parseCardAttachment(attachment).success) return null;
      const attached = inTransaction((): BoardCard | AttachRefusal | null => {
        const current = getCard(boardId, cardId);
        if (current === null || current.archivedAt !== null) {
          return null;
        }
        if (current.column === 'running') {
          return 'running';
        }
        if (current.attachments.length >= cardAttachmentsMax) {
          return 'limit';
        }
        writeAttachments.run(JSON.stringify([...current.attachments, attachment]), nowIso, cardId);
        touchBoard.run(nowIso, boardId);
        record(boardId, current, 'updated', `attached ${attachment.name}`, nowIso);
        return getCard(boardId, cardId);
      });
      if (typeof attached === 'object' && attached !== null) {
        boardChanged(boardId);
      }
      return attached;
    },
    detachFromCard(boardId, cardId, attachmentId, nowIso) {
      const detached = inTransaction(
        (): { card: BoardCard; removed: CardAttachment } | 'running' | null => {
          const current = getCard(boardId, cardId);
          if (current === null || current.archivedAt !== null) {
            return null;
          }
          const removed = current.attachments.find((entry) => entry.id === attachmentId);
          if (removed === undefined) {
            return null;
          }
          if (current.column === 'running') {
            return 'running';
          }
          writeAttachments.run(
            JSON.stringify(current.attachments.filter((entry) => entry.id !== attachmentId)),
            nowIso,
            cardId,
          );
          touchBoard.run(nowIso, boardId);
          record(boardId, current, 'updated', `removed ${removed.name}`, nowIso);
          const card = getCard(boardId, cardId);
          return card === null ? null : { card, removed };
        },
      );
      if (typeof detached === 'object' && detached !== null) {
        boardChanged(boardId);
      }
      return detached;
    },
    cardActivity(fromIso, toIso, boardId) {
      const rows =
        boardId === undefined
          ? selectEvents.all(fromIso, toIso, boardActivityMax)
          : selectBoardEvents.all(boardId, fromIso, toIso, boardActivityMax);
      return rows.map(toActivity);
    },
    cardHistory(boardId, cardId, before) {
      if (!selectCard.get(boardId, cardId)) return null;
      const rows = selectHistory.all(
        boardId,
        cardId,
        before,
        before,
        boardId,
        cardId,
        cardHistoryPageSize + 1,
      );
      const events = rows.slice(0, cardHistoryPageSize).map((row) => ({
        ...toActivity(row),
        reason: maybe(row, 'reason') ?? undefined,
      }));
      return { events, before: rows.length > cardHistoryPageSize ? events.at(-1)!.id : null };
    },
    finishCardRun,
    shipCardRun(cardId) {
      db.prepare(
        "UPDATE board_cards SET run_ships = 1 WHERE id = ? AND column_name = 'running'",
      ).run(cardId);
    },
    cardWorktrees(cardId) {
      return db
        .prepare('SELECT * FROM coder_card_worktrees WHERE card_id = ?')
        .all(cardId)
        .map((row) => ({
          root: str(row, 'root'),
          directory: str(row, 'directory'),
          branch: str(row, 'branch'),
          managed: row['managed'] === 1,
        }));
    },
    savedBranches(root, exceptCardId) {
      return db
        .prepare('SELECT branch FROM coder_card_worktrees WHERE root = ? AND card_id <> ?')
        .all(root, exceptCardId)
        .map((row) => str(row, 'branch'));
    },
    bindWorktree(cardId, tree, repo) {
      const row = db
        .prepare(
          `INSERT INTO coder_card_worktrees(card_id, root, directory, branch, managed, repo)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(card_id, root) DO UPDATE SET repo = excluded.repo
         WHERE repo IS NOT excluded.repo
         RETURNING (SELECT board_id FROM board_cards WHERE id = card_id) AS board_id`,
        )
        .get(cardId, tree.root, tree.directory, tree.branch, Number(tree.managed), repo);
      if (row) boardChanged(str(row, 'board_id'));
    },
    checkoutsWithoutRepo() {
      return db
        .prepare('SELECT DISTINCT root FROM coder_card_worktrees WHERE repo IS NULL')
        .all()
        .map((row) => str(row, 'root'));
    },
    saveCheckoutRepo(root, repo) {
      const rows = db
        .prepare(
          `UPDATE coder_card_worktrees SET repo = ? WHERE root = ? AND repo IS NULL
         RETURNING (SELECT board_id FROM board_cards WHERE id = card_id) AS board_id`,
        )
        .all(repo, root);
      new Set(rows.map((row) => str(row, 'board_id'))).forEach(boardChanged);
    },
    queueCheckout(cardId, queued, nowIso) {
      const row = db
        .prepare(
          `UPDATE board_cards SET checkout_queued = ?, updated_at = ?
        WHERE id = ? AND column_name = 'running' AND run_waiting IS NULL RETURNING board_id`,
        )
        .get(Number(queued), nowIso, cardId);
      if (row) boardChanged(str(row, 'board_id'));
    },
    holdCardRun(cardId, hold, nowIso) {
      const boardId = inTransaction(() => {
        const row = selectCardById.get(cardId);
        if (row?.['column_name'] !== 'running') return null;
        savePulls(row, [hold.result, hold.checkReport, hold.waitingFor].join('\n'), true);
        holdRun.run(
          hold.result === null ? null : hold.result.slice(0, cardResultMaxLength),
          hold.assistantMessageId,
          hold.waitingFor.slice(0, cardWaitingMaxLength),
          nowIso,
          cardId,
        );
        return str(row, 'board_id');
      });
      if (boardId === null) return null;
      boardChanged(boardId);
      return getCard(boardId, cardId);
    },
    waitingCards() {
      return selectWaiting
        .all()
        .map((row) => ({ id: str(row, 'id'), boardId: str(row, 'board_id') }));
    },
    runningGolems() {
      return new Set(selectRunning.all().map((row) => str(row, 'golem_id')));
    },
    failInterruptedRuns(nowIso) {
      // A checkout waiter had no worker to interrupt. Let the board schedule
      // it again without replaying an entire chat turn at startup.
      for (const row of db
        .prepare("SELECT id FROM board_cards WHERE column_name = 'running' AND checkout_queued = 1")
        .all()) {
        finishCardRun(
          str(row, 'id'),
          { column: 'todo', result: null, error: null, assistantMessageId: null },
          nowIso,
        );
      }
      const rows = selectInterrupted.all();
      for (const row of rows) {
        finishCardRun(
          str(row, 'id'),
          {
            column: 'failed',
            result: null,
            error: 'The gateway stopped during the run.',
            assistantMessageId: null,
          },
          nowIso,
        );
      }
      return rows.length;
    },
    boardsWithGolem(golemId) {
      return selectGolemBoards.all(golemId, golemId, golemId).map((row) => str(row, 'board_id'));
    },
    announceBoards(boardIds) {
      for (const boardId of boardIds) {
        boardChanged(boardId);
      }
    },
    onBoardChange(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export function readyCards(
  cards: readonly BoardCard[],
  skipGolems: ReadonlySet<string> = new Set(),
): BoardCard[] {
  const columns = new Map(cards.map((card) => [card.id, card.column]));
  return cards
    .filter(
      (card) =>
        card.column === 'todo' &&
        !card.dependenciesInvalid &&
        card.golemId !== null &&
        !skipGolems.has(card.golemId) &&
        card.dependsOn.every((dependency) => columns.get(dependency) === 'done'),
    )
    .sort(
      (left, right) =>
        priorityRank[left.priority] - priorityRank[right.priority] ||
        left.position - right.position,
    );
}
