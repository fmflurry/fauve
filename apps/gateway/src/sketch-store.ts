import type { DatabaseSync, SQLOutputValue } from 'node:sqlite';
import {
  emptyInk,
  parseSketchInk,
  sketchTitleMaxLength,
  sketchesMax,
  type Sketch,
  type SketchDiagramStatus,
  type SketchInk,
  type SketchMode,
  type SketchSummary,
} from '@fauve/shared';

export type NewSketch = {
  readonly id: string;
  readonly title: string;
  readonly boardId: string | null;
  readonly cardId: string | null;
  readonly ink: SketchInk;
  readonly screenshotId: string | null;
};

export type SketchPatch = {
  readonly title?: string;
  readonly boardId?: string | null;
  readonly cardId?: string | null;
  readonly drawn?: { readonly ink: SketchInk; readonly screenshotId: string };
};

export type SketchRefusal = 'limit' | 'unknown_board' | 'unknown_card';

export type SketchAnswer = {
  readonly mode: SketchMode;
  readonly golemId: string | null;
  readonly diagram: string;
};

export const sketchDiagramErrorMaxLength = 300;

export const sketchDiagramLost = 'The gateway restarted before the diagram was drawn';

export type SketchStore = {
  listSketches(): SketchSummary[];
  getSketch(id: string): Sketch | null;
  createSketch(sketch: NewSketch, nowIso: string): Sketch | SketchRefusal;
  updateSketch(id: string, patch: SketchPatch, nowIso: string): Sketch | SketchRefusal | null;
  deleteSketch(id: string): Sketch | null;
  recordSketchAnswer(id: string, answer: SketchAnswer, nowIso: string): Sketch | null;
  beginSketchDiagram(id: string, nowIso: string): Sketch | 'pending' | null;
  failSketchDiagram(id: string, reason: string, nowIso: string): Sketch | null;
  sketchPictureInUse(screenshotId: string): boolean;
  sketchBoardsChanged(): void;
  onSketchChange(listener: () => void): () => void;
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

function statusOf(value: string | null): SketchDiagramStatus | null {
  return value === 'pending' || value === 'done' || value === 'failed' ? value : null;
}

function modeOf(value: string | null): SketchMode | null {
  return value === 'cards' || value === 'diagram' ? value : null;
}

function inkOf(value: string): SketchInk {
  try {
    const parsed = parseSketchInk(JSON.parse(value));
    return parsed.success ? parsed.data : emptyInk;
  } catch {
    return emptyInk;
  }
}

export function prepareSketchSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS sketches (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      board_id TEXT REFERENCES boards(id) ON DELETE SET NULL,
      card_id TEXT REFERENCES board_cards(id) ON DELETE SET NULL,
      ink TEXT NOT NULL,
      screenshot_id TEXT,
      base_screenshot_id TEXT,
      mode TEXT,
      golem_id TEXT REFERENCES bots(id) ON DELETE SET NULL,
      diagram TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS sketches_board ON sketches(board_id);
  `);
  const columns = new Set(
    db
      .prepare('PRAGMA table_info(sketches)')
      .all()
      .map((row) => String(row['name'])),
  );
  if (!columns.has('diagram_status')) {
    db.exec('ALTER TABLE sketches ADD COLUMN diagram_status TEXT');
  }
  if (!columns.has('diagram_error')) {
    db.exec('ALTER TABLE sketches ADD COLUMN diagram_error TEXT');
  }
  db.prepare(
    "UPDATE sketches SET diagram_status = 'failed', diagram_error = ? WHERE diagram_status = 'pending'",
  ).run(sketchDiagramLost);
  const pages = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'board_pages'")
    .get();
  if (pages === undefined) {
    return;
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(
      `INSERT INTO sketches (id, title, board_id, card_id, ink, screenshot_id, base_screenshot_id,
         mode, golem_id, diagram, created_at, updated_at)
       SELECT id,
         CASE mode WHEN 'diagram' THEN 'Diagram ' ELSE 'Notes ' END
           || replace(substr(created_at, 1, 19), 'T', ' '),
         board_id, NULL, ?, screenshot_id, screenshot_id, mode, golem_id, diagram, created_at,
         created_at
       FROM board_pages WHERE id NOT IN (SELECT id FROM sketches)`,
    ).run(JSON.stringify(emptyInk));
    db.exec('DROP TABLE board_pages');
    db.exec('COMMIT');
  } catch (error) {
    if (db.isTransaction) {
      db.exec('ROLLBACK');
    }
    throw error;
  }
}

export function createSketchStore(db: DatabaseSync): SketchStore {
  const summaryFields = `s.id, s.title, s.board_id, b.name AS board_name, s.card_id,
    c.title AS card_title, s.screenshot_id, s.mode, s.golem_id, s.diagram, s.diagram_status,
    s.diagram_error, s.created_at, s.updated_at`;
  const named = `sketches s LEFT JOIN boards b ON b.id = s.board_id
    LEFT JOIN board_cards c ON c.id = s.card_id`;
  const selectSummaries = db.prepare(
    `SELECT ${summaryFields} FROM ${named}
     ORDER BY s.updated_at DESC, s.id DESC LIMIT ${sketchesMax}`,
  );
  const selectSketch = db.prepare(
    `SELECT ${summaryFields}, s.ink, s.base_screenshot_id FROM ${named} WHERE s.id = ?`,
  );
  const countSketches = db.prepare('SELECT COUNT(*) AS n FROM sketches');
  const selectTitles = db.prepare('SELECT title FROM sketches WHERE id != ?');
  const insertSketch = db.prepare(
    `INSERT INTO sketches (id, title, board_id, card_id, ink, screenshot_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const writeSketch = db.prepare(
    `UPDATE sketches SET title = ?, board_id = ?, card_id = ?, ink = ?, screenshot_id = ?,
       updated_at = ?
     WHERE id = ?`,
  );
  const writeAnswer = db.prepare(
    `UPDATE sketches SET mode = ?, golem_id = ?, diagram = ?, diagram_status = ?,
       diagram_error = NULL, updated_at = ?
     WHERE id = ?`,
  );
  const startRun = db.prepare(
    `UPDATE sketches SET diagram_status = 'pending', diagram_error = NULL, updated_at = ?
     WHERE id = ? AND (diagram_status IS NULL OR diagram_status != 'pending')`,
  );
  const failRun = db.prepare(
    `UPDATE sketches SET diagram_status = 'failed', diagram_error = ?, updated_at = ?
     WHERE id = ?`,
  );
  const removeSketch = db.prepare('DELETE FROM sketches WHERE id = ?');
  const selectBoard = db.prepare('SELECT id FROM boards WHERE id = ?');
  const selectCardBoard = db.prepare('SELECT board_id FROM board_cards WHERE id = ?');
  const selectPicture = db.prepare(
    'SELECT 1 AS used FROM sketches WHERE screenshot_id = ? OR base_screenshot_id = ? LIMIT 1',
  );

  const selectPlaces = db.prepare(
    `SELECT s.id, s.board_id, b.name AS board_name, s.card_id, c.title AS card_title
     FROM ${named} ORDER BY s.id`,
  );

  function readPlaces(): string {
    return JSON.stringify(selectPlaces.all());
  }
  let places = readPlaces();

  const listeners = new Set<() => void>();
  let telling = false;
  function sketchChanged(): void {
    places = readPlaces();
    if (listeners.size === 0 || telling) {
      return;
    }
    telling = true;
    queueMicrotask(() => {
      telling = false;
      for (const listener of [...listeners]) {
        try {
          listener();
        } catch {
          // One broken client stream must not keep the others from hearing it.
        }
      }
    });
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

  function toSummary(row: Row): SketchSummary {
    return {
      id: str(row, 'id'),
      title: str(row, 'title'),
      boardId: maybe(row, 'board_id'),
      boardName: maybe(row, 'board_name'),
      cardId: maybe(row, 'card_id'),
      cardTitle: maybe(row, 'card_title'),
      screenshotId: maybe(row, 'screenshot_id'),
      mode: modeOf(maybe(row, 'mode')),
      golemId: maybe(row, 'golem_id'),
      diagram: str(row, 'diagram'),
      diagramStatus: statusOf(maybe(row, 'diagram_status')),
      diagramError: maybe(row, 'diagram_error'),
      createdAt: str(row, 'created_at'),
      updatedAt: str(row, 'updated_at'),
    };
  }

  function getSketch(id: string): Sketch | null {
    const row = selectSketch.get(id);
    return row === undefined
      ? null
      : {
          ...toSummary(row),
          ink: inkOf(str(row, 'ink')),
          baseScreenshotId: maybe(row, 'base_screenshot_id'),
        };
  }

  function freeTitle(title: string, sketchId: string): string {
    const taken = new Set(selectTitles.all(sketchId).map((row) => str(row, 'title').toLowerCase()));
    if (!taken.has(title.toLowerCase())) {
      return title;
    }
    for (let number = 2; ; number += 1) {
      const suffix = ` ${number}`;
      const candidate = `${title.slice(0, sketchTitleMaxLength - suffix.length).trimEnd()}${suffix}`;
      if (!taken.has(candidate.toLowerCase())) {
        return candidate;
      }
    }
  }

  function links(
    boardId: string | null,
    cardId: string | null,
  ): { boardId: string | null; cardId: string | null } | SketchRefusal {
    if (cardId !== null) {
      const card = selectCardBoard.get(cardId);
      if (card === undefined || (boardId !== null && boardId !== str(card, 'board_id'))) {
        return 'unknown_card';
      }
      return { boardId: str(card, 'board_id'), cardId };
    }
    if (boardId !== null && selectBoard.get(boardId) === undefined) {
      return 'unknown_board';
    }
    return { boardId, cardId: null };
  }

  return {
    listSketches() {
      return selectSummaries.all().map(toSummary);
    },
    getSketch,
    createSketch(sketch, nowIso) {
      const created = inTransaction((): Sketch | SketchRefusal => {
        const count = countSketches.get()?.['n'];
        if (Number(count ?? 0) >= sketchesMax) {
          return 'limit';
        }
        const linked = links(sketch.boardId, sketch.cardId);
        if (typeof linked === 'string') {
          return linked;
        }
        insertSketch.run(
          sketch.id,
          freeTitle(sketch.title, sketch.id),
          linked.boardId,
          linked.cardId,
          JSON.stringify(sketch.ink),
          sketch.screenshotId,
          nowIso,
          nowIso,
        );
        const stored = getSketch(sketch.id);
        if (stored === null) {
          throw new Error(`Sketch was not stored: ${sketch.id}`);
        }
        return stored;
      });
      if (typeof created !== 'string') {
        sketchChanged();
      }
      return created;
    },
    updateSketch(id, patch, nowIso) {
      const updated = inTransaction((): Sketch | SketchRefusal | null => {
        const current = getSketch(id);
        if (current === null) {
          return null;
        }
        const boardId = patch.boardId === undefined ? current.boardId : patch.boardId;
        const cardId =
          patch.cardId !== undefined
            ? patch.cardId
            : boardId === current.boardId
              ? current.cardId
              : null;
        const cardDecides = patch.boardId === undefined && typeof patch.cardId === 'string';
        const linked = links(cardDecides ? null : boardId, cardId);
        if (typeof linked === 'string') {
          return linked;
        }
        writeSketch.run(
          patch.title === undefined ? current.title : freeTitle(patch.title, id),
          linked.boardId,
          linked.cardId,
          JSON.stringify(patch.drawn?.ink ?? current.ink),
          patch.drawn?.screenshotId ?? current.screenshotId,
          nowIso,
          id,
        );
        return getSketch(id);
      });
      if (updated !== null && typeof updated !== 'string') {
        sketchChanged();
      }
      return updated;
    },
    deleteSketch(id) {
      const gone = getSketch(id);
      if (gone === null || removeSketch.run(id).changes === 0) {
        return null;
      }
      sketchChanged();
      return gone;
    },
    recordSketchAnswer(id, answer, nowIso) {
      const current = getSketch(id);
      if (current === null) {
        return null;
      }
      writeAnswer.run(
        answer.mode,
        answer.golemId,
        answer.diagram.length > 0 ? answer.diagram : current.diagram,
        answer.golemId === null ? 'done' : null,
        nowIso,
        id,
      );
      sketchChanged();
      return getSketch(id);
    },
    beginSketchDiagram(id, nowIso) {
      if (startRun.run(nowIso, id).changes === 0) {
        return getSketch(id) === null ? null : 'pending';
      }
      sketchChanged();
      return getSketch(id);
    },
    failSketchDiagram(id, reason, nowIso) {
      const line = reason.replace(/\s+/g, ' ').trim() || 'The diagram could not be drawn';
      const cut =
        line.length > sketchDiagramErrorMaxLength
          ? `${line.slice(0, sketchDiagramErrorMaxLength - 1)}…`
          : line;
      if (failRun.run(cut, nowIso, id).changes === 0) {
        return null;
      }
      sketchChanged();
      return getSketch(id);
    },
    sketchPictureInUse(screenshotId) {
      return selectPicture.get(screenshotId, screenshotId) !== undefined;
    },
    sketchBoardsChanged() {
      if (readPlaces() !== places) {
        sketchChanged();
      }
    },
    onSketchChange(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
