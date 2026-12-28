import { boardColumns, type Board, type BoardCard } from '@fauve/shared';
import {
  columnViews,
  dayBounds,
  dependencyChoices,
  movedBoard,
  readyForTodo,
  todayValue,
  trackViews,
  waitingFor,
  waveLabels,
} from '@/modules/bots/core/rules/board-view';

const at = '2026-11-25T10:00:00.000Z';

function card(id: string, patch: Partial<BoardCard> = {}): BoardCard {
  return {
    id,
    boardId: 'b',
    title: id,
    description: '',
    column: 'todo',
    priority: 'normal',
    tags: [],
    golemId: null,
    dependsOn: [],
    position: 0,
    runCount: 0,
    lastRun: null,
    archivedAt: null,
    attachments: [],
    createdAt: at,
    updatedAt: at,
    ...patch,
  };
}

function board(cards: BoardCard[]): Board {
  return {
    id: 'b',
    name: 'Shop',
    description: '',
    context: '',
    autoRun: false,
    defaultGolemId: null,
    scope: 'personal',
    color: null,
    manualGolemIds: [],
    golemIds: [],
    channelId: null,
    createdAt: at,
    updatedAt: at,
    counts: { backlog: 0, todo: 0, running: 0, review: 0, done: 0, failed: 0 },
    blockedCount: 0,
    cards,
  };
}

describe('board view', () => {
  it('lists every column in order and keeps Running closed to drops', () => {
    const views = columnViews([card('b', { position: 1 }), card('a', { position: 0 })]);
    expect(views.map((view) => view.label)).toEqual([
      'Backlog',
      'Blocked',
      'To do',
      'Running',
      'Review',
      'Done',
      'Failed',
    ]);
    expect(views[2]?.cards.map((entry) => entry.id)).toEqual(['a', 'b']);
    expect(views.filter((view) => !view.droppable).map((view) => view.column)).toEqual(['running']);
  });

  it('stands the lanes in five tracks that hold every column once', () => {
    const tracks = trackViews(columnViews([card('a')]));
    expect(tracks.map((track) => track.map((view) => view.column))).toEqual([
      ['backlog'],
      ['blocked'],
      ['todo'],
      ['running', 'review'],
      ['failed', 'done'],
    ]);
    expect(new Set(tracks.flat().map((view) => view.column))).toEqual(new Set(boardColumns));
  });

  it('counts a backlog card as ready unless another tag holds it back', () => {
    const cards = [
      card('b', { column: 'backlog', position: 1, tags: ['idea', 'Ready'] }),
      card('a', { column: 'backlog', position: 0, tags: ['ready'] }),
      card('cold', { column: 'backlog', position: 2, tags: ['ready', 'frozen'] }),
      card('held', { column: 'backlog', position: 3, tags: ['Waiting', 'ready'] }),
      card('plain', { column: 'backlog', position: 4 }),
      card('there', { tags: ['ready'] }),
    ];
    expect(readyForTodo(columnViews(cards)).map((entry) => entry.id)).toEqual(['a', 'b']);
  });

  it('names the dependencies not done yet', () => {
    const cards = [
      card('schema', { title: 'Schema', column: 'done' }),
      card('tests', { title: 'Tests', column: 'review' }),
      card('auth', { dependsOn: ['schema', 'tests'] }),
    ];
    expect(waitingFor(cards, cards[2] as BoardCard)).toEqual(['Tests']);
  });

  it('names a wave only for a card that comes after another one', () => {
    expect(waveLabels([card('a'), card('b')]).size).toBe(0);
    const labels = waveLabels([card('a'), card('b', { dependsOn: ['a'] })]);
    expect([labels.get('a'), labels.get('b')]).toEqual([undefined, 'Wave 1']);
  });

  it('never offers a card that already waits on this one', () => {
    const cards = [
      card('a'),
      card('b', { dependsOn: ['a'] }),
      card('c', { dependsOn: ['b'] }),
      card('d'),
    ];
    expect(dependencyChoices(cards, 'a').map((entry) => entry.id)).toEqual(['d']);
    expect(dependencyChoices(cards, 'c').map((entry) => entry.id)).toEqual(['a', 'b', 'd']);
  });

  it('moves a card across columns and numbers both again without touching the input', () => {
    const before = board([
      card('a', { position: 0 }),
      card('b', { position: 1 }),
      card('c', { column: 'done', position: 0 }),
    ]);
    const after = movedBoard(before, 'a', 'done', 0);
    const where = Object.fromEntries(
      after.cards.map((entry) => [entry.id, `${entry.column}:${entry.position}`]),
    );
    expect(where).toEqual({ a: 'done:0', b: 'todo:0', c: 'done:1' });
    expect(before.cards[0]?.column).toBe('todo');
  });

  it('turns a date input into the local day the journal asks for', () => {
    const bounds = dayBounds('2026-11-25');
    expect(bounds).not.toBeNull();
    const from = new Date(bounds?.from ?? '');
    const to = new Date(bounds?.to ?? '');
    expect([from.getFullYear(), from.getMonth(), from.getDate()]).toEqual([2026, 10, 25]);
    expect([to.getFullYear(), to.getMonth(), to.getDate()]).toEqual([2026, 10, 26]);
    expect(dayBounds('2026-02-30')).toBeNull();
    expect(dayBounds('25/11/2026')).toBeNull();
    expect(todayValue(new Date(2026, 10, 5))).toBe('2026-11-05');
  });
});
