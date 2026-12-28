import { TestBed } from '@angular/core/testing';
import type { BoardSummary, SketchSummary } from '@fauve/shared';
import { Observable, of, throwError } from 'rxjs';
import { describe, expect, it } from 'vitest';
import { SketchesFacade } from '@/modules/bots/application/facades/sketches.facade';
import { TagsFacade } from '@/modules/bots/application/facades/tags.facade';
import { BoardChanges } from '@/modules/bots/application/services/board-changes';
import { BoardsUseCase } from '@/modules/bots/application/use-cases/boards.use-case';

const at = '2026-11-26T10:00:00.000Z';

function board(id: string, name: string): BoardSummary {
  return {
    id,
    name,
    description: '',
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
  };
}

const sketch = (id: string, title: string): SketchSummary => ({
  id,
  title,
  boardId: null,
  boardName: null,
  cardId: null,
  cardTitle: null,
  screenshotId: null,
  mode: null,
  golemId: null,
  diagram: '',
  diagramStatus: null,
  diagramError: null,
  createdAt: at,
  updatedAt: at,
});

class FakeSketches {
  listed: SketchSummary[] = [sketch('s1', 'Checkout flow')];
  ensures = 0;
  listCalls = 0;
  readonly titles = (): readonly string[] => this.listed.map((entry) => entry.title);
  readonly sketches = (): readonly SketchSummary[] => this.listed;
  ensure(): void {
    this.ensures += 1;
  }
  load(): void {
    this.listCalls += 1;
  }
}

class FakeBoards {
  listed: BoardSummary[] = [board('b1', 'Shop')];
  fail = false;
  reads = 0;
  list(): Observable<BoardSummary[]> {
    this.reads += 1;
    return this.fail ? throwError(() => new Error('Gateway unavailable')) : of(this.listed);
  }
}

function setup(): {
  tags: TagsFacade;
  boards: FakeBoards;
  sketches: FakeSketches;
  changes: BoardChanges;
} {
  const boards = new FakeBoards();
  const sketches = new FakeSketches();
  TestBed.configureTestingModule({
    providers: [
      TagsFacade,
      BoardChanges,
      { provide: BoardsUseCase, useValue: boards },
      { provide: SketchesFacade, useValue: sketches },
    ],
  });
  return {
    tags: TestBed.inject(TagsFacade),
    boards,
    sketches,
    changes: TestBed.inject(BoardChanges),
  };
}

describe('TagsFacade', () => {
  it('asks the sketches for their list and reads the boards once', () => {
    const { tags, boards, sketches } = setup();

    tags.ensure();
    tags.ensure();

    expect(sketches.ensures).toBe(2);
    expect(boards.reads).toBe(1);
    expect(tags.boards()).toEqual(boards.listed);
    expect(tags.sketches()).toEqual(sketches.listed);
    expect(tags.titles()).toEqual(['Checkout flow']);
    expect(tags.boardTitles()).toEqual(['Shop']);
  });

  it('reads the boards again when a board changed, once it has read them', () => {
    const { tags, boards, changes } = setup();
    boards.listed = [board('b1', 'Shop')];
    tags.ensure();
    boards.listed = [board('b1', 'Shop'), board('b2', 'Blog')];

    changes.tell('b2');

    expect(tags.boardTitles()).toEqual(['Shop', 'Blog']);
    expect(boards.reads).toBe(2);
  });

  it('keeps the sketches when the boards cannot be read', () => {
    const { tags, boards, sketches } = setup();
    boards.fail = true;

    tags.ensure();

    expect(tags.boards()).toEqual([]);
    expect(tags.sketches()).toEqual(sketches.listed);
  });

  it('keeps the boards when a live read fails, and reads them again at the next @', () => {
    const { tags, boards, changes } = setup();
    tags.ensure();
    expect(tags.store.get('BOARDS')().status).toBe('Success');

    boards.fail = true;
    changes.tell('b1');
    expect(tags.boards()).toEqual(boards.listed);

    boards.fail = false;
    tags.ensure();
    expect(boards.reads).toBe(3);
    tags.ensure();
    expect(boards.reads).toBe(3);
  });

  it('reads the boards again at the next @ once a first read failed', () => {
    const { tags, boards } = setup();
    boards.fail = true;
    tags.ensure();
    boards.fail = false;

    tags.ensure();

    expect(boards.reads).toBe(2);
    expect(tags.boards()).toEqual(boards.listed);
  });

  it('starts empty on the next page, which reads its own boards', () => {
    const { tags, boards } = setup();
    tags.ensure();

    const next = TestBed.runInInjectionContext(() => new TagsFacade());

    expect(next.boards()).toEqual([]);
    next.ensure();
    expect(boards.reads).toBe(2);
    expect(next.boards()).toEqual(boards.listed);
    expect(next.store).toBe(tags.store);
  });
});
