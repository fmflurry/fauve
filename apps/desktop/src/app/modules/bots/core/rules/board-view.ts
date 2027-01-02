import { translate } from '@/core/i18n';
import {
  boardColumns,
  cardWaves,
  ownerColumns,
  type Board,
  type BoardCard,
  type BoardColumn,
  type CardActivityKind,
} from '@fauve/shared';
import { hasTag } from '@/modules/bots/core/rules/card-tags';

export function awaitingMerge(card: BoardCard, requirePrMerge = true): boolean {
  return requirePrMerge && card.column !== 'done' && !!card.pullRequests?.length;
}

export const columnLabels: Readonly<Record<BoardColumn, string>> = {
  backlog: 'Backlog',
  blocked: 'Blocked',
  todo: 'To do',
  running: 'Running',
  review: 'Review',
  done: 'Done',
  failed: 'Failed',
};

export const activityLabels: Readonly<Record<CardActivityKind, string>> = {
  get created() {
    return translate('Created');
  },
  get updated() {
    return translate('Edited');
  },
  get moved() {
    return translate('Moved');
  },
  get run_started() {
    return translate('Started a run');
  },
  get run_finished() {
    return translate('Finished a run');
  },
  get archived() {
    return translate('Archived');
  },
  get restored() {
    return translate('Restored');
  },
  get deleted() {
    return translate('Deleted');
  },
};

export function dayBounds(day: string): { from: string; to: string } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (match === null) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const date = Number(match[3]);
  const start = new Date(year, month - 1, date);
  if (start.getFullYear() !== year || start.getMonth() !== month - 1 || start.getDate() !== date) {
    return null;
  }
  const end = new Date(year, month - 1, date + 1);
  return { from: start.toISOString(), to: end.toISOString() };
}

export function todayValue(now = new Date()): string {
  const month = `${now.getMonth() + 1}`.padStart(2, '0');
  const day = `${now.getDate()}`.padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

export type ColumnView = {
  readonly column: BoardColumn;
  readonly label: string;
  readonly droppable: boolean;
  readonly cards: readonly BoardCard[];
};

export function columnViews(cards: readonly BoardCard[]): ColumnView[] {
  return boardColumns.map((column) => ({
    column,
    label: columnLabels[column],
    droppable: (ownerColumns as readonly BoardColumn[]).includes(column),
    cards: cards
      .filter((card) => card.column === column)
      .sort((left, right) => left.position - right.position),
  }));
}

/**
 * The lanes as they stand side by side. What a golem holds and what it brought back share a track,
 * and so do the two ways a card ends, a failure first since a pile of done cards only grows.
 */
export const boardTracks: readonly (readonly BoardColumn[])[] = [
  ['backlog'],
  ['blocked'],
  ['todo'],
  ['running', 'review'],
  ['failed', 'done'],
];

export function trackViews(columns: readonly ColumnView[]): (readonly ColumnView[])[] {
  return boardTracks.map((track) =>
    track.flatMap((column) => columns.find((view) => view.column === column) ?? []),
  );
}

/** The backlog cards called ready, less the ones that another tag holds back. */
export function readyForTodo(columns: readonly ColumnView[]): BoardCard[] {
  const backlog = columns.find((view) => view.column === 'backlog')?.cards ?? [];
  return backlog.filter(
    ({ tags }) => hasTag(tags, 'ready') && !hasTag(tags, 'frozen') && !hasTag(tags, 'waiting'),
  );
}

export function waitingFor(cards: readonly BoardCard[], card: BoardCard): string[] {
  const byId = new Map(cards.map((entry) => [entry.id, entry]));
  return card.dependsOn
    .map((id) => byId.get(id))
    .filter((entry): entry is BoardCard => entry !== undefined && entry.column !== 'done')
    .map((entry) => entry.title);
}

export function waveLabels(cards: readonly BoardCard[]): ReadonlyMap<string, string> {
  if (!cards.some((card) => card.dependsOn.length > 0)) {
    return new Map();
  }
  const waves = cardWaves(cards);
  return new Map(
    [...waves].flatMap(([id, wave]) => (wave === 0 ? [] : [[id, translate('Wave {0}', wave)]])),
  );
}

export function dependencyChoices(cards: readonly BoardCard[], cardId: string): BoardCard[] {
  const dependents = new Set<string>([cardId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const card of cards) {
      if (!dependents.has(card.id) && card.dependsOn.some((id) => dependents.has(id))) {
        dependents.add(card.id);
        grew = true;
      }
    }
  }
  return cards.filter((card) => !dependents.has(card.id));
}

export function movedBoard(
  board: Board,
  cardId: string,
  column: BoardColumn,
  position: number,
): Board {
  const moving = board.cards.find((card) => card.id === cardId);
  if (moving === undefined) {
    return board;
  }
  const target = board.cards
    .filter((card) => card.column === column && card.id !== cardId)
    .sort((left, right) => left.position - right.position);
  const at = Math.min(Math.max(position, 0), target.length);
  const placedCard = moving.column === column ? moving : { ...moving, column, reason: undefined };
  const ordered = [...target.slice(0, at), placedCard, ...target.slice(at)];
  const placed = new Map(ordered.map((card, index) => [card.id, { ...card, position: index }]));
  const source = board.cards
    .filter((card) => card.column === moving.column && card.id !== cardId)
    .sort((left, right) => left.position - right.position);
  const renumbered =
    moving.column === column
      ? new Map<string, BoardCard>()
      : new Map(source.map((card, index) => [card.id, { ...card, position: index }]));
  return {
    ...board,
    cards: board.cards.map((card) => placed.get(card.id) ?? renumbered.get(card.id) ?? card),
  };
}

export const newCardId = 'new';

export function newCardDraft(boardId: string, column: BoardColumn = 'backlog'): BoardCard {
  const now = new Date(0).toISOString();
  return {
    id: newCardId,
    boardId,
    title: '',
    description: '',
    column,
    priority: 'normal',
    tags: [],
    golemId: null,
    dependsOn: [],
    position: 0,
    runCount: 0,
    lastRun: null,
    archivedAt: null,
    attachments: [],
    createdAt: now,
    updatedAt: now,
  };
}
