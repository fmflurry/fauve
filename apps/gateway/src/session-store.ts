import type { DatabaseSync, SQLOutputValue } from 'node:sqlite';
import {
  sessionDigestMaxLength,
  sessionEntitiesMax,
  sessionEntityMaxLength,
  sessionIntentMaxLength,
  sessionLine,
  sessionListClosedMax,
  sessionNoteMaxLength,
  sessionNotesKept,
  sessionProgressMaxLength,
  sessionQuestionMaxLength,
  sessionStates,
  sessionTitleMaxLength,
  type GolemSession,
  type RouteChoice,
  type RouteDecider,
  type RouteTarget,
  type SessionState,
} from '@fauve/shared';
import { nearDuplicate } from './near-duplicate.js';
import type { AgentSession } from './store.js';
import { parseContextHashes, type ContextHashes } from './turn-context.js';

function hashesText(hashes: ContextHashes | null | undefined): string | null {
  return hashes === undefined || hashes === null ? null : JSON.stringify(hashes);
}

export type SessionKind = 'worker' | 'orchestrator';

export type SessionRow = GolemSession & {
  readonly kind: SessionKind;
  readonly lastOwner: string;
};

export type CleanCard = {
  readonly progress: string | null;
  readonly question: string | null;
  readonly entities: readonly string[];
  readonly notes: readonly string[];
  readonly done: boolean;
};

export type RouteRecord = {
  readonly id: string;
  readonly botId: string;
  readonly messageId: string;
  readonly sessionId: string | null;
  readonly mode: 'new' | 'resumed' | 'steered' | 'queued' | 'answered' | 'asked';
  readonly by: RouteDecider;
  readonly evidence: string;
  readonly choices?: RouteChoice['choices'];
};

export type RouteRow = RouteRecord & {
  readonly correctedTo: string | null;
  readonly createdAt: string;
  readonly message: string;
};

export type ArchiveEntry = {
  readonly sessionId: string;
  readonly title: string;
  readonly intent: string;
  readonly digest: string;
  readonly entities: readonly string[];
  readonly closedAt: string;
};

export type SessionStore = {
  openSession(
    session: {
      readonly id: string;
      readonly botId: string;
      readonly kind: SessionKind;
      readonly title: string;
      readonly intent: string;
      readonly adopt?: {
        readonly agent: string | null;
        readonly generation: number;
        readonly session: AgentSession;
      };
    },
    nowIso: string,
  ): SessionRow;
  getSession(id: string): SessionRow | null;
  listSessions(botId: string): SessionRow[];
  listOpenSessions(botId: string): SessionRow[];
  listAllOpenSessions(): SessionRow[];
  orchestratorSession(botId: string): SessionRow | null;
  hasSessions(botId: string): boolean;
  sessionAgent(id: string, agent: string | null, generation: number): AgentSession | null;
  saveSessionAgent(
    id: string,
    agent: string | null,
    generation: number,
    session: AgentSession,
  ): void;
  clearSessionAgent(id: string): void;
  setSessionState(id: string, state: Exclude<SessionState, 'closed'>, nowIso: string): void;
  ownerWrote(id: string, text: string, nowIso: string): void;
  updateSessionCard(id: string, card: CleanCard, nowIso: string): void;
  addSessionEntities(id: string, entities: readonly string[]): void;
  renameSession(id: string, title: string): void;
  closeSession(id: string, nowIso: string): boolean;
  reopenSession(id: string, nowIso: string): void;
  dropOldAgentSessions(beforeIso: string): number;
  sessionNotes(id: string): string[];
  setSessionDigest(id: string, digest: string): void;
  sessionArchive(id: string): ArchiveEntry | null;
  recentSessionArchives(botId: string, sinceIso: string, limit: number): ArchiveEntry[];
  searchSessionArchive(
    botId: string,
    query: string,
    limit: number,
    sinceIso?: string,
  ): ArchiveEntry[];
  deleteSessionArchive(id: string): boolean;
  setMessageSession(messageId: string, sessionId: string | null): void;
  recordRoute(route: RouteRecord, nowIso: string): void;
  correctRoute(messageId: string, to: RouteTarget): void;
  routeOf(messageId: string): RouteRow | null;
  pendingChoices(botId: string): RouteChoice[];
  recentRoutes(botId: string, limit: number): RouteRow[];
  onSessionsChange(listener: (botId: string) => void): () => void;
  touchSessions(botId: string): void;
};

type Row = Record<string, SQLOutputValue>;

export const routesKept = 200;

function text(row: Row, key: string): string {
  const value = row[key];
  return typeof value === 'string' ? value : '';
}

function nullable(row: Row, key: string): string | null {
  const value = row[key];
  return typeof value === 'string' ? value : null;
}

function integer(row: Row, key: string): number | null {
  const value = row[key];
  return typeof value === 'number' ? value : typeof value === 'bigint' ? Number(value) : null;
}

function stringList(raw: string | null): string[] {
  if (raw === null) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((entry): entry is string => typeof entry === 'string')
      : [];
  } catch {
    return [];
  }
}

function isState(value: string): value is SessionState {
  return sessionStates.some((state) => state === value);
}

function toSession(row: Row): SessionRow {
  const state = text(row, 'state');
  const question = nullable(row, 'open_question');
  const digest = nullable(row, 'digest');
  return {
    id: text(row, 'id'),
    botId: text(row, 'bot_id'),
    kind: text(row, 'kind') === 'orchestrator' ? 'orchestrator' : 'worker',
    title: text(row, 'title'),
    intent: text(row, 'intent'),
    progress: text(row, 'progress'),
    entities: stringList(nullable(row, 'entities')),
    openQuestion: question !== null && question.length > 0 ? question : null,
    state: isState(state) ? state : 'idle',
    done: integer(row, 'done') === 1,
    createdAt: text(row, 'created_at'),
    lastActivityAt: text(row, 'last_activity_at'),
    closedAt: nullable(row, 'closed_at'),
    digest: digest !== null && digest.length > 0 ? digest : null,
    notes: integer(row, 'note_count') ?? 0,
    lastOwner: text(row, 'last_owner'),
  };
}

export function mergeEntities(known: readonly string[], added: readonly string[]): string[] {
  const all = [...known, ...added]
    .map((entry) => sessionLine(entry, sessionEntityMaxLength))
    .filter((entry) => entry.length > 0);
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const entry of all.reverse()) {
    const key = entry.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(entry);
    }
  }
  return merged.slice(0, sessionEntitiesMax).reverse();
}

export function plainDigest(
  session: Pick<GolemSession, 'progress' | 'openQuestion'>,
  notes: readonly string[],
): string {
  const lines = [
    session.progress,
    session.openQuestion === null ? '' : `Open question: ${session.openQuestion}`,
    ...notes.slice(-digestNotes).map((note) => `- ${note}`),
  ].filter((line) => line.length > 0);
  return cutDigest(lines.join('\n'));
}

export const digestNotes = 12;

export function sameFact(a: string, b: string): boolean {
  const numbers = (text: string): string => (text.match(/\d+/g) ?? []).join(' ');
  return nearDuplicate(a, b) && numbers(a) === numbers(b);
}

export function cutDigest(text: string): string {
  const points = Array.from(text.trim());
  return points.length > sessionDigestMaxLength
    ? `${points.slice(0, sessionDigestMaxLength - 1).join('')}…`
    : points.join('');
}

const stopWords = new Set(
  (
    'the and for with that this from have has was were are but not you your about into what when ' +
    'which them they their there here then than also just can could would should will its our out ' +
    'les des une pour avec dans que qui sur pas est sont mais cette ces ses mes nos vos leur leurs ' +
    'aux par plus tout tous faire fait ete etre avoir comme elle ils elles nous vous'
  ).split(' '),
);

export function searchWords(query: string): string[] {
  const words = query
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}#-]+/u)
    .map((word) => word.replace(/^[#-]+|[#-]+$/g, ''))
    .filter((word) => word.length >= 3 && !stopWords.has(word));
  return [...new Set(words)].slice(0, 12);
}

export function prepareSessionSchema(db: DatabaseSync): boolean {
  db.exec(`
    CREATE TABLE IF NOT EXISTS golem_sessions (
      id TEXT PRIMARY KEY,
      bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      intent TEXT NOT NULL DEFAULT '',
      progress TEXT NOT NULL DEFAULT '',
      entities TEXT NOT NULL DEFAULT '[]',
      open_question TEXT,
      state TEXT NOT NULL,
      done INTEGER NOT NULL DEFAULT 0,
      last_owner TEXT NOT NULL DEFAULT '',
      agent TEXT,
      acp_session_id TEXT,
      generation INTEGER NOT NULL DEFAULT 0,
      seen_seq INTEGER,
      reply_seq INTEGER,
      started_seq INTEGER,
      used_tokens INTEGER,
      instructions_hash TEXT,
      context_hashes TEXT,
      last_turn_at TEXT,
      created_at TEXT NOT NULL,
      last_activity_at TEXT NOT NULL,
      closed_at TEXT
    );
    CREATE INDEX IF NOT EXISTS golem_sessions_bot ON golem_sessions(bot_id, kind, state);
    CREATE TABLE IF NOT EXISTS session_notes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT NOT NULL REFERENCES golem_sessions(id) ON DELETE CASCADE,
      at TEXT NOT NULL,
      text TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS session_notes_session ON session_notes(session_id, id);
    CREATE TABLE IF NOT EXISTS session_archive (
      session_id TEXT PRIMARY KEY REFERENCES golem_sessions(id) ON DELETE CASCADE,
      bot_id TEXT NOT NULL,
      title TEXT NOT NULL,
      intent TEXT NOT NULL,
      digest TEXT NOT NULL,
      entities TEXT NOT NULL,
      closed_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS session_archive_bot ON session_archive(bot_id, closed_at);
    CREATE TABLE IF NOT EXISTS routing_decisions (
      id TEXT PRIMARY KEY,
      bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
      message_id TEXT NOT NULL UNIQUE,
      session_id TEXT,
      mode TEXT NOT NULL,
      decided_by TEXT NOT NULL,
      evidence TEXT NOT NULL,
      choices TEXT,
      corrected_to TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS routing_decisions_bot ON routing_decisions(bot_id, created_at);
  `);
  const columns = db.prepare('PRAGMA table_info(golem_sessions)').all();
  if (!columns.some((row) => row['name'] === 'context_hashes')) {
    db.exec('ALTER TABLE golem_sessions ADD COLUMN context_hashes TEXT');
  }
  try {
    db.exec(
      `CREATE VIRTUAL TABLE IF NOT EXISTS session_archive_fts USING fts5(
         session_id UNINDEXED, bot_id UNINDEXED, title, intent, digest, entities,
         tokenize = 'unicode61 remove_diacritics 2'
       )`,
    );
    return true;
  } catch {
    return false;
  }
}

export function createSessionStore(db: DatabaseSync, fullText: boolean): SessionStore {
  const fields = `s.id, s.bot_id, s.kind, s.title, s.intent, s.progress, s.entities,
    s.open_question, s.state, s.done, s.last_owner, s.created_at, s.last_activity_at, s.closed_at,
    (SELECT COUNT(*) FROM session_notes n WHERE n.session_id = s.id) AS note_count,
    (SELECT a.digest FROM session_archive a
      WHERE a.session_id = s.id AND s.state = 'closed') AS digest`;
  const selectSession = db.prepare(`SELECT ${fields} FROM golem_sessions s WHERE s.id = ?`);
  const selectOpen = db.prepare(
    `SELECT ${fields} FROM golem_sessions s
     WHERE s.bot_id = ? AND s.kind = 'worker' AND s.state != 'closed'
     ORDER BY s.last_activity_at DESC, s.id ASC`,
  );
  const selectAllOpen = db.prepare(
    `SELECT ${fields} FROM golem_sessions s WHERE s.kind = 'worker' AND s.state != 'closed'
     ORDER BY s.last_activity_at ASC, s.id ASC`,
  );
  const selectClosed = db.prepare(
    `SELECT ${fields} FROM golem_sessions s
     WHERE s.bot_id = ? AND s.kind = 'worker' AND s.state = 'closed'
     ORDER BY s.closed_at DESC, s.id ASC LIMIT ?`,
  );
  const selectOrchestrator = db.prepare(
    `SELECT ${fields} FROM golem_sessions s WHERE s.bot_id = ? AND s.kind = 'orchestrator'
     ORDER BY s.created_at ASC LIMIT 1`,
  );
  const countSessions = db.prepare(
    "SELECT COUNT(*) AS n FROM golem_sessions WHERE bot_id = ? AND kind = 'worker'",
  );
  const insertSession = db.prepare(
    `INSERT INTO golem_sessions (id, bot_id, kind, title, intent, state, agent, acp_session_id,
       generation, seen_seq, reply_seq, started_seq, used_tokens, instructions_hash, context_hashes,
       last_turn_at, created_at, last_activity_at)
     VALUES (?, ?, ?, ?, ?, 'idle', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const selectAgent = db.prepare(
    `SELECT agent, acp_session_id, generation, seen_seq, reply_seq, started_seq, used_tokens,
       instructions_hash, context_hashes, last_turn_at FROM golem_sessions WHERE id = ?`,
  );
  const saveAgent = db.prepare(
    `UPDATE golem_sessions SET agent = ?, acp_session_id = ?, generation = ?, seen_seq = ?,
       reply_seq = ?, started_seq = ?, used_tokens = ?, instructions_hash = ?, context_hashes = ?,
       last_turn_at = ?
     WHERE id = ?`,
  );
  const clearAgent = db.prepare(
    `UPDATE golem_sessions SET acp_session_id = NULL, seen_seq = NULL, reply_seq = NULL,
       started_seq = NULL, used_tokens = NULL, instructions_hash = NULL,
       context_hashes = NULL WHERE id = ?`,
  );
  const writeState = db.prepare(
    "UPDATE golem_sessions SET state = ?, last_activity_at = ? WHERE id = ? AND state != 'closed'",
  );
  const writeOwner = db.prepare(
    `UPDATE golem_sessions SET last_owner = ?, done = 0, last_activity_at = ?
     WHERE id = ? AND state != 'closed'`,
  );
  const writeCard = db.prepare(
    `UPDATE golem_sessions SET progress = ?, open_question = ?, entities = ?, done = ?,
       last_activity_at = ? WHERE id = ? AND state != 'closed'`,
  );
  const writeEntities = db.prepare('UPDATE golem_sessions SET entities = ? WHERE id = ?');
  const writeTitle = db.prepare('UPDATE golem_sessions SET title = ? WHERE id = ?');
  const writeClosed = db.prepare(
    "UPDATE golem_sessions SET state = 'closed', closed_at = ? WHERE id = ? AND state != 'closed'",
  );
  const writeReopened = db.prepare(
    `UPDATE golem_sessions SET state = 'idle', closed_at = NULL, done = 0, last_activity_at = ?
     WHERE id = ? AND state = 'closed'`,
  );
  const dropOld = db.prepare(
    `UPDATE golem_sessions SET acp_session_id = NULL, seen_seq = NULL, reply_seq = NULL,
       started_seq = NULL, used_tokens = NULL, instructions_hash = NULL,
       context_hashes = NULL
     WHERE state = 'closed' AND closed_at < ? AND acp_session_id IS NOT NULL`,
  );
  const selectNotes = db.prepare(
    'SELECT text FROM session_notes WHERE session_id = ? ORDER BY id ASC',
  );
  const insertNote = db.prepare(
    'INSERT INTO session_notes (session_id, at, text) VALUES (?, ?, ?)',
  );
  const trimNotes = db.prepare(
    `DELETE FROM session_notes WHERE session_id = ? AND id NOT IN
       (SELECT id FROM session_notes WHERE session_id = ? ORDER BY id DESC LIMIT ?)`,
  );
  const deleteNotes = db.prepare('DELETE FROM session_notes WHERE session_id = ?');
  const upsertArchive = db.prepare(
    `INSERT INTO session_archive (session_id, bot_id, title, intent, digest, entities, closed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(session_id) DO UPDATE SET title = excluded.title, intent = excluded.intent,
       digest = excluded.digest, entities = excluded.entities, closed_at = excluded.closed_at`,
  );
  const selectArchive = db.prepare(
    `SELECT session_id, title, intent, digest, entities, closed_at FROM session_archive
     WHERE session_id = ?`,
  );
  const selectArchives = db.prepare(
    `SELECT a.session_id, a.title, a.intent, a.digest, a.entities, a.closed_at
     FROM session_archive a JOIN golem_sessions s ON s.id = a.session_id
     WHERE a.bot_id = ? AND s.state = 'closed' AND a.closed_at >= ?
     ORDER BY a.closed_at DESC LIMIT 200`,
  );
  const recentArchives = db.prepare(
    `SELECT a.session_id, a.title, a.intent, a.digest, a.entities, a.closed_at
     FROM session_archive a JOIN golem_sessions s ON s.id = a.session_id
     WHERE a.bot_id = ? AND s.state = 'closed' AND a.closed_at >= ? AND s.last_activity_at >= ?
     ORDER BY s.last_activity_at DESC, a.session_id LIMIT ?`,
  );
  const writeDigest = db.prepare('UPDATE session_archive SET digest = ? WHERE session_id = ?');
  const deleteArchiveStmt = db.prepare('DELETE FROM session_archive WHERE session_id = ?');
  const deleteFts = fullText
    ? db.prepare('DELETE FROM session_archive_fts WHERE session_id = ?')
    : null;
  const insertFts = fullText
    ? db.prepare(
        `INSERT INTO session_archive_fts (session_id, bot_id, title, intent, digest, entities)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
    : null;
  const searchFts = fullText
    ? db.prepare(
        `SELECT a.session_id, a.title, a.intent, a.digest, a.entities, a.closed_at
         FROM session_archive_fts f
         JOIN session_archive a ON a.session_id = f.session_id
         JOIN golem_sessions s ON s.id = a.session_id
         WHERE session_archive_fts MATCH ? AND f.bot_id = ? AND s.state = 'closed'
           AND a.closed_at >= ?
         ORDER BY bm25(session_archive_fts, 0.0, 0.0, 8.0, 4.0, 1.0, 2.0) ASC, a.closed_at DESC
         LIMIT ?`,
      )
    : null;
  const writeMessageSession = db.prepare('UPDATE messages SET session_id = ? WHERE id = ?');
  const selectMessageBot = db.prepare('SELECT bot_id FROM messages WHERE id = ?');
  const upsertRoute = db.prepare(
    `INSERT INTO routing_decisions (id, bot_id, message_id, session_id, mode, decided_by, evidence,
       choices, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(message_id) DO UPDATE SET session_id = excluded.session_id, mode = excluded.mode,
       decided_by = excluded.decided_by, evidence = excluded.evidence, choices = excluded.choices`,
  );
  const trimRoutes = db.prepare(
    `DELETE FROM routing_decisions WHERE bot_id = ? AND (
       (mode != 'asked' AND id NOT IN
         (SELECT id FROM routing_decisions WHERE bot_id = ? ORDER BY created_at DESC, id DESC LIMIT ?))
       OR (mode = 'asked' AND NOT EXISTS
         (SELECT 1 FROM messages m WHERE m.id = routing_decisions.message_id)))`,
  );
  const writeCorrection = db.prepare(
    'UPDATE routing_decisions SET corrected_to = ? WHERE message_id = ?',
  );
  const routeFields = `r.id, r.bot_id, r.message_id, r.session_id, r.mode, r.decided_by,
    r.evidence, r.choices, r.corrected_to, r.created_at,
    (SELECT m.content FROM messages m WHERE m.id = r.message_id) AS message`;
  const selectRoute = db.prepare(
    `SELECT ${routeFields} FROM routing_decisions r WHERE r.message_id = ?`,
  );
  const selectPending = db.prepare(
    `SELECT ${routeFields} FROM routing_decisions r
     WHERE r.bot_id = ? AND r.mode = 'asked' AND r.session_id IS NULL
       AND EXISTS (SELECT 1 FROM messages m WHERE m.id = r.message_id)
     ORDER BY r.created_at DESC, r.id DESC LIMIT 50`,
  );
  const selectRoutes = db.prepare(
    `SELECT ${routeFields} FROM routing_decisions r WHERE r.bot_id = ? AND r.mode != 'asked'
     ORDER BY r.created_at DESC, r.id DESC LIMIT ?`,
  );

  const listeners = new Set<(botId: string) => void>();
  const pending = new Set<string>();
  const changed = (botId: string): void => {
    if (pending.size === 0) {
      queueMicrotask(() => {
        const ids = [...pending];
        pending.clear();
        for (const id of ids) {
          for (const listener of [...listeners]) {
            try {
              listener(id);
            } catch {
              // A broken listener must not stop a write or the other listeners.
            }
          }
        }
      });
    }
    pending.add(botId);
  };

  const inTransaction = (work: () => void): void => {
    if (db.isTransaction) {
      work();
      return;
    }
    db.exec('BEGIN IMMEDIATE');
    try {
      work();
      db.exec('COMMIT');
    } catch (error) {
      if (db.isTransaction) {
        db.exec('ROLLBACK');
      }
      throw error;
    }
  };

  const get = (id: string): SessionRow | null => {
    const row = selectSession.get(id);
    return row ? toSession(row) : null;
  };

  const notesOf = (id: string): string[] => selectNotes.all(id).map((row) => text(row, 'text'));

  const toArchive = (row: Row): ArchiveEntry => ({
    sessionId: text(row, 'session_id'),
    title: text(row, 'title'),
    intent: text(row, 'intent'),
    digest: text(row, 'digest'),
    entities: stringList(nullable(row, 'entities')),
    closedAt: text(row, 'closed_at'),
  });

  const index = (entry: ArchiveEntry, botId: string): void => {
    deleteFts?.run(entry.sessionId);
    insertFts?.run(
      entry.sessionId,
      botId,
      entry.title,
      entry.intent,
      entry.digest,
      entry.entities.join(' '),
    );
  };

  const toRoute = (row: Row): RouteRow => {
    const mode = text(row, 'mode');
    const by = text(row, 'decided_by');
    let choices: RouteChoice['choices'] | undefined;
    try {
      const raw = nullable(row, 'choices');
      const parsed: unknown = raw === null ? null : JSON.parse(raw);
      choices = Array.isArray(parsed) ? (parsed as RouteChoice['choices']) : undefined;
    } catch {
      choices = undefined;
    }
    return {
      id: text(row, 'id'),
      botId: text(row, 'bot_id'),
      messageId: text(row, 'message_id'),
      sessionId: nullable(row, 'session_id'),
      mode:
        mode === 'new' ||
        mode === 'steered' ||
        mode === 'queued' ||
        mode === 'answered' ||
        mode === 'asked'
          ? mode
          : 'resumed',
      by: by === 'orchestrator' || by === 'owner' ? by : 'rule',
      evidence: text(row, 'evidence'),
      ...(choices === undefined ? {} : { choices }),
      correctedTo: nullable(row, 'corrected_to'),
      createdAt: text(row, 'created_at'),
      message: text(row, 'message'),
    };
  };

  return {
    openSession(session, nowIso) {
      const adopt = session.adopt;
      insertSession.run(
        session.id,
        session.botId,
        session.kind,
        sessionLine(session.title, sessionTitleMaxLength) || 'Untitled',
        sessionLine(session.intent, sessionIntentMaxLength),
        adopt?.agent ?? null,
        adopt?.session.id ?? null,
        adopt?.generation ?? 0,
        adopt?.session.seenSeq ?? null,
        adopt?.session.replySeq ?? null,
        adopt?.session.startedSeq ?? null,
        adopt?.session.usedTokens ?? null,
        adopt?.session.instructionsHash ?? null,
        hashesText(adopt?.session.contextHashes),
        adopt?.session.lastTurnAt ?? null,
        nowIso,
        nowIso,
      );
      changed(session.botId);
      const stored = get(session.id);
      if (stored === null) {
        throw new Error(`Session ${session.id} was not stored`);
      }
      return stored;
    },
    getSession: get,
    listSessions(botId) {
      return [
        ...selectOpen.all(botId).map(toSession),
        ...selectClosed.all(botId, sessionListClosedMax).map(toSession),
      ];
    },
    listOpenSessions(botId) {
      return selectOpen.all(botId).map(toSession);
    },
    listAllOpenSessions() {
      return selectAllOpen.all().map(toSession);
    },
    orchestratorSession(botId) {
      const row = selectOrchestrator.get(botId);
      return row ? toSession(row) : null;
    },
    hasSessions(botId) {
      return (integer(countSessions.get(botId) ?? {}, 'n') ?? 0) > 0;
    },
    sessionAgent(id, agent, generation) {
      const row = selectAgent.get(id);
      const stored = row ? nullable(row, 'acp_session_id') : null;
      if (
        !row ||
        stored === null ||
        nullable(row, 'agent') !== agent ||
        integer(row, 'generation') !== generation
      ) {
        return null;
      }
      return {
        id: stored,
        seenSeq: integer(row, 'seen_seq'),
        replySeq: integer(row, 'reply_seq'),
        startedSeq: integer(row, 'started_seq'),
        usedTokens: integer(row, 'used_tokens'),
        lastTurnAt: nullable(row, 'last_turn_at'),
        instructionsHash: nullable(row, 'instructions_hash'),
        contextHashes: parseContextHashes(nullable(row, 'context_hashes')),
      };
    },
    saveSessionAgent(id, agent, generation, session) {
      saveAgent.run(
        agent,
        session.id,
        generation,
        session.seenSeq,
        session.replySeq,
        session.startedSeq ?? null,
        session.usedTokens ?? null,
        session.instructionsHash ?? null,
        hashesText(session.contextHashes),
        session.lastTurnAt ?? null,
        id,
      );
    },
    clearSessionAgent(id) {
      clearAgent.run(id);
    },
    setSessionState(id, state, nowIso) {
      const session = get(id);
      if (session !== null && Number(writeState.run(state, nowIso, id).changes) > 0) {
        changed(session.botId);
      }
    },
    ownerWrote(id, words, nowIso) {
      const session = get(id);
      if (
        session !== null &&
        Number(writeOwner.run(sessionLine(words, 80), nowIso, id).changes) > 0
      ) {
        changed(session.botId);
      }
    },
    updateSessionCard(id, card, nowIso) {
      const session = get(id);
      if (session === null || session.state === 'closed') {
        return;
      }
      inTransaction(() => {
        writeCard.run(
          card.progress === null
            ? session.progress
            : sessionLine(card.progress, sessionProgressMaxLength),
          card.question === null
            ? null
            : sessionLine(card.question, sessionQuestionMaxLength) || null,
          JSON.stringify(mergeEntities(session.entities, card.entities)),
          card.done ? 1 : 0,
          nowIso,
          id,
        );
        const known = notesOf(id);
        for (const raw of card.notes) {
          const note = sessionLine(raw, sessionNoteMaxLength);
          if (note.length > 0 && !known.some((earlier) => sameFact(note, earlier))) {
            insertNote.run(id, nowIso, note);
            known.push(note);
          }
        }
        trimNotes.run(id, id, sessionNotesKept);
      });
      changed(session.botId);
    },
    addSessionEntities(id, entities) {
      const session = get(id);
      if (session === null || entities.length === 0) {
        return;
      }
      const merged = mergeEntities(session.entities, entities);
      if (merged.join('\n') !== session.entities.join('\n')) {
        writeEntities.run(JSON.stringify(merged), id);
        changed(session.botId);
      }
    },
    renameSession(id, title) {
      const session = get(id);
      const clean = sessionLine(title, sessionTitleMaxLength);
      if (session !== null && clean.length > 0) {
        writeTitle.run(clean, id);
        changed(session.botId);
      }
    },
    closeSession(id, nowIso) {
      const session = get(id);
      if (session === null || session.state === 'closed') {
        return false;
      }
      let closed = false;
      inTransaction(() => {
        if (Number(writeClosed.run(nowIso, id).changes) === 0) {
          return;
        }
        closed = true;
        if (session.kind !== 'worker') {
          return;
        }
        const entry: ArchiveEntry = {
          sessionId: id,
          title: session.title,
          intent: session.intent,
          digest: plainDigest(session, notesOf(id)),
          entities: session.entities,
          closedAt: nowIso,
        };
        upsertArchive.run(
          id,
          session.botId,
          entry.title,
          entry.intent,
          entry.digest,
          JSON.stringify(entry.entities),
          nowIso,
        );
        index(entry, session.botId);
      });
      if (closed) {
        changed(session.botId);
      }
      return closed;
    },
    reopenSession(id, nowIso) {
      const session = get(id);
      if (session !== null && Number(writeReopened.run(nowIso, id).changes) > 0) {
        changed(session.botId);
      }
    },
    dropOldAgentSessions(beforeIso) {
      return Number(dropOld.run(beforeIso).changes);
    },
    sessionNotes: notesOf,
    setSessionDigest(id, digest) {
      const session = get(id);
      const clean = cutDigest(digest);
      if (session === null || clean.length === 0) {
        return;
      }
      inTransaction(() => {
        if (Number(writeDigest.run(clean, id).changes) === 0) {
          return;
        }
        const row = selectArchive.get(id);
        if (row) {
          index(toArchive(row), session.botId);
        }
      });
      changed(session.botId);
    },
    sessionArchive(id) {
      const row = selectArchive.get(id);
      return row ? toArchive(row) : null;
    },
    recentSessionArchives(botId, sinceIso, limit) {
      return recentArchives.all(botId, sinceIso, sinceIso, limit).map(toArchive);
    },
    searchSessionArchive(botId, query, limit, sinceIso = '') {
      const words = searchWords(query);
      if (words.length === 0 || limit <= 0) {
        return [];
      }
      if (searchFts !== null) {
        const match = words.map((word) => `"${word.replace(/"/g, '')}"*`).join(' OR ');
        return searchFts.all(match, botId, sinceIso, limit).map(toArchive);
      }
      const plain = (value: string): string =>
        value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
      return selectArchives
        .all(botId, sinceIso)
        .map(toArchive)
        .map((entry) => {
          const hay = plain(
            `${entry.title} ${entry.intent} ${entry.digest} ${entry.entities.join(' ')}`,
          );
          return { entry, hits: words.filter((word) => hay.includes(word)).length };
        })
        .filter((scored) => scored.hits > 0)
        .sort((a, b) => b.hits - a.hits)
        .slice(0, limit)
        .map((scored) => scored.entry);
    },
    deleteSessionArchive(id) {
      const session = get(id);
      if (session === null || session.state !== 'closed') {
        return false;
      }
      let removed = false;
      inTransaction(() => {
        removed = Number(deleteArchiveStmt.run(id).changes) > 0;
        deleteFts?.run(id);
        deleteNotes.run(id);
      });
      if (removed) {
        changed(session.botId);
      }
      return removed;
    },
    setMessageSession(messageId, sessionId) {
      const row = selectMessageBot.get(messageId);
      if (row && Number(writeMessageSession.run(sessionId, messageId).changes) > 0) {
        changed(text(row, 'bot_id'));
      }
    },
    recordRoute(route, nowIso) {
      inTransaction(() => {
        upsertRoute.run(
          route.id,
          route.botId,
          route.messageId,
          route.sessionId,
          route.mode,
          route.by,
          sessionLine(route.evidence, 120),
          route.choices === undefined ? null : JSON.stringify(route.choices),
          nowIso,
        );
        trimRoutes.run(route.botId, route.botId, routesKept);
      });
      changed(route.botId);
    },
    correctRoute(messageId, to) {
      writeCorrection.run(to, messageId);
    },
    routeOf(messageId) {
      const row = selectRoute.get(messageId);
      return row ? toRoute(row) : null;
    },
    pendingChoices(botId) {
      return selectPending
        .all(botId)
        .map(toRoute)
        .reverse()
        .flatMap((route) =>
          route.choices === undefined || route.choices.length === 0
            ? []
            : [{ messageId: route.messageId, choices: route.choices }],
        );
    },
    recentRoutes(botId, limit) {
      return selectRoutes.all(botId, limit).map(toRoute).reverse();
    },
    touchSessions: changed,
    onSessionsChange(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
