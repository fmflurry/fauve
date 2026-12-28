import { TestBed } from '@angular/core/testing';
import type { Board, BoardCard, CardActivity, ChatMessage } from '@fauve/shared';
import { firstValueFrom, Observable, of, Subject, throwError } from 'rxjs';
import { describe, expect, it } from 'vitest';
import { BoardsFacade } from '@/modules/bots/application/facades/boards.facade';
import { BoardChanges } from '@/modules/bots/application/services/board-changes';
import { BoardsUseCase } from '@/modules/bots/application/use-cases/boards.use-case';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';

const at = '2026-11-27T10:00:00.000Z';

const shop: Board = {
  id: 'shop',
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
  counts: { backlog: 0, todo: 0, running: 1, review: 0, done: 0, failed: 0 },
  blockedCount: 0,
  cards: [],
};

const row: ChatMessage = {
  id: 'm1',
  botId: 'builder',
  role: 'user',
  content: 'Use the v2 table',
  createdAt: at,
  sourceDeviceId: null,
  screenshotId: null,
};

const card: BoardCard = {
  ...({} as BoardCard),
  id: 'c1',
  boardId: 'shop',
  title: 'Ship it',
  column: 'todo',
  position: 0,
};

class FakeBoards {
  sent: [string, string, string][] = [];
  refuse: Error | null = null;
  board: Board = shop;
  failReads = false;
  get(): Observable<Board> {
    const board = this.board;
    return this.failReads ? throwError(() => new Error('Gateway unavailable')) : of(board);
  }
  failList = false;
  list(): Observable<[]> {
    return this.failList ? throwError(() => new Error('Gateway unavailable')) : of([]);
  }
  created = 0;
  answer: Observable<Board> = of(shop);
  create(): Observable<Board> {
    this.created += 1;
    return this.answer;
  }
  /** Null while every move is refused. */
  moved: BoardCard[] | null = null;
  moveCard(_boardId: string, cardId: string): Observable<BoardCard> {
    if (this.moved === null || cardId === 'locked') {
      return throwError(() => new Error('The card is locked'));
    }
    this.moved.push({ ...card, id: cardId });
    return of({ ...card, id: cardId });
  }
  readonly tagged: { cardId: string; tags: unknown; answer: Subject<BoardCard> }[] = [];
  updateCard(_boardId: string, cardId: string, patch: { tags?: unknown }): Observable<BoardCard> {
    const answer = new Subject<BoardCard>();
    this.tagged.push({ cardId, tags: patch.tags, answer });
    return answer;
  }
  activity(): Observable<CardActivity[]> {
    return this.failReads ? throwError(() => new Error('Gateway unavailable')) : of([]);
  }
  messageCard(boardId: string, cardId: string, content: string): Observable<ChatMessage> {
    this.sent.push([boardId, cardId, content]);
    const refused = this.refuse;
    return refused === null ? of(row) : throwError(() => refused);
  }
}

function setup(): { facade: BoardsFacade; boards: FakeBoards } {
  const boards = new FakeBoards();
  TestBed.configureTestingModule({
    providers: [BoardsFacade, BoardChanges, { provide: BoardsUseCase, useValue: boards }],
  });
  return { facade: TestBed.inject(BoardsFacade), boards };
}

describe('BoardsFacade.messageCard', () => {
  it('sends the message to the open board’s card and gives back the row it left', async () => {
    const { facade, boards } = setup();
    facade.open('shop');

    expect(await firstValueFrom(facade.messageCard('c1', 'Use the v2 table'))).toEqual(row);
    expect(boards.sent).toEqual([['shop', 'c1', 'Use the v2 table']]);
    expect(facade.error()).toBeNull();
  });

  it('hands a refusal to the dialog and keeps the board’s error line clear', async () => {
    const { facade, boards } = setup();
    facade.open('shop');
    boards.refuse = new GatewayRequestError('card_not_running', 'The card is not running');

    await expect(firstValueFrom(facade.messageCard('c1', 'Hi'))).rejects.toThrow(
      'The card is not running',
    );
    expect(facade.error()).toBeNull();
  });

  it('refuses when no board is open, without calling the gateway', async () => {
    const { facade, boards } = setup();

    await expect(firstValueFrom(facade.messageCard('c1', 'Hi'))).rejects.toThrow(
      'No board is open',
    );
    expect(boards.sent).toEqual([]);
  });
});

describe('BoardsFacade store', () => {
  it('holds the open board, and its loading flag ends with the read', () => {
    const { facade } = setup();
    expect(facade.loading()).toBe(false);

    facade.open('shop');

    expect(facade.board()).toEqual(shop);
    expect(facade.loading()).toBe(false);
    expect(facade.store.get('BOARD')().status).toBe('Success');
  });

  it('puts the board back when a move is refused, and keeps it when it cannot be read', () => {
    const { facade, boards } = setup();
    boards.board = { ...shop, cards: [card] };
    facade.open('shop');
    boards.failReads = true;

    facade.moveCard('c1', 'review', 0);

    expect(facade.board()?.cards[0]?.column).toBe('todo');
    expect(facade.error()).toBe('The card is locked');
  });

  it('keeps the journal when a read fails and ends its loading flag', () => {
    const { facade, boards } = setup();
    boards.failReads = true;

    facade.loadJournal('2026-11-01', '2026-11-30');

    expect(facade.journalLoading()).toBe(false);
    expect(facade.journal()).toEqual([]);
    expect(facade.error()).toBe('Gateway unavailable');
  });

  it('starts empty on the next page', () => {
    const { facade } = setup();
    facade.open('shop');

    const next = TestBed.runInInjectionContext(() => new BoardsFacade());

    expect(next.board()).toBeNull();
    expect(next.boards()).toEqual([]);
  });
});

describe('BoardsFacade.tagCard', () => {
  function tagging() {
    const { facade, boards } = setup();
    boards.board = { ...shop, cards: [{ ...card, tags: ['idea'] }] };
    facade.open('shop');
    const saved: (readonly string[])[] = [];
    return {
      facade,
      boards,
      saved,
      tag: (...tags: string[]) => facade.tagCard('c1', tags, (landed) => saved.push(landed)),
      shown: () => facade.board()?.cards[0]?.tags,
    };
  }

  it('shows the tags at once, and says when they are saved', () => {
    const { facade, boards, saved, tag, shown } = tagging();
    tag('idea', 'ready');
    expect(shown()).toEqual(['idea', 'ready']);
    expect(saved).toEqual([]);

    const written = { ...card, tags: ['idea', 'ready'] };
    boards.board = { ...shop, cards: [written] };
    boards.tagged[0]?.answer.next(written);
    expect(saved).toEqual([['idea', 'ready']]);
    expect(shown()).toEqual(['idea', 'ready']);
    expect(facade.error()).toBeNull();
  });

  it('puts the saved tags back when the gateway refuses', () => {
    const { facade, boards, saved, tag, shown } = tagging();
    tag('idea', 'ready');
    boards.tagged[0]?.answer.error(new Error('The card is running'));
    expect(shown()).toEqual(['idea']);
    expect(saved).toEqual([]);
    expect(facade.error()).toBe('The card is running');

    tag('bug');
    expect(shown()).toEqual(['bug']);
    expect(boards.tagged).toHaveLength(2);
  });

  it('writes one change at a time, and ends on the last tags picked', () => {
    const { boards, saved, tag, shown } = tagging();
    tag('ready');
    tag('ready', 'bug');
    tag('bug');
    expect(boards.tagged.map(({ tags }) => tags)).toEqual([['ready']]);

    boards.tagged[0]?.answer.next({ ...card, tags: ['ready'] });
    expect(boards.tagged.map(({ tags }) => tags)).toEqual([['ready'], ['bug']]);
    expect(shown()).toEqual(['bug']);

    boards.board = { ...shop, cards: [{ ...card, tags: ['bug'] }] };
    boards.tagged[1]?.answer.next({ ...card, tags: ['bug'] });
    expect(saved).toEqual([['bug']]);
    expect(shown()).toEqual(['bug']);
  });

  it('leaves a card moved during the save where it is, and drops its tags if they are refused', () => {
    const { facade, boards, tag, shown } = tagging();
    const column = () => facade.board()?.cards[0]?.column;
    boards.moved = [];
    boards.failReads = true;
    tag('ready');
    facade.moveCard('c1', 'backlog', 0);
    boards.tagged[0]?.answer.next({ ...card, tags: ['ready'] });
    expect([column(), shown()]).toEqual(['backlog', ['ready']]);

    tag('bug');
    facade.moveCard('c1', 'todo', 0);
    boards.tagged[1]?.answer.error(new Error('The card is running'));
    expect([column(), shown()]).toEqual(['todo', ['ready']]);
  });
});

describe('BoardsFacade.sendToTodo', () => {
  function backlog(moved: BoardCard[] | null) {
    const { facade, boards } = setup();
    const cards = ['first', 'locked', 'last'].map((id, position): BoardCard => ({
      ...card,
      id,
      position,
      column: 'backlog',
      tags: [],
    }));
    boards.board = { ...shop, cards: [...cards, { ...card, tags: [] }] };
    boards.moved = moved;
    facade.open('shop');
    const landed: number[] = [];
    const waiting = () =>
      facade
        .board()
        ?.cards.filter(({ column }) => column === 'backlog')
        .map(({ id }) => id);
    return { facade, boards, landed, waiting };
  }

  it('leaves each refused card in Backlog when the board cannot be read again', () => {
    const { facade, boards, waiting } = backlog([]);
    boards.failReads = true;
    facade.sendToTodo(['first', 'locked', 'last'], () => undefined);
    expect(waiting()).toEqual(['locked']);
    boards.moved = null;
    facade.sendToTodo(['locked'], () => undefined);
    expect(waiting()).toEqual(['locked']);
    expect(facade.error()).toBe('The card is locked');
  });

  it('moves the other cards when one is refused, and tells how many went', () => {
    const { facade, boards, landed } = backlog([]);

    facade.sendToTodo(['first', 'locked', 'last'], (moved) => landed.push(moved));

    expect(boards.moved?.map(({ id }) => id)).toEqual(['first', 'last']);
    expect(landed).toEqual([2]);
    expect(facade.error()).toBe('The card is locked');
  });
});

describe('BoardsFacade and its list', () => {
  it('says that the list could not be read, until it is', () => {
    const { facade, boards } = setup();
    boards.failList = true;
    facade.loadList();
    expect(facade.unlisted()).toBe(true);
    facade.dismissError();
    expect(facade.unlisted()).toBe(true);
    boards.failList = false;
    facade.loadList();
    expect(facade.unlisted()).toBe(false);
    expect(facade.listed()).toBe(true);
    boards.failList = true;
    facade.loadList();
    expect(facade.unlisted()).toBe(false);
  });

  it('makes one board at a time, and another one after a refusal', () => {
    const { facade, boards } = setup();
    const answer = new Subject<Board>();
    boards.answer = answer;
    const opened: string[] = [];
    const make = (): void => facade.createBoard({ name: 'Shop' }, (board) => opened.push(board.id));
    make();
    make();
    expect(boards.created).toBe(1);
    expect(facade.creating()).toBe(true);
    answer.error(new Error('Too many boards'));
    expect(facade.creating()).toBe(false);
    boards.answer = of(shop);
    make();
    expect(opened).toEqual(['shop']);
    expect(facade.creating()).toBe(false);
  });
});
