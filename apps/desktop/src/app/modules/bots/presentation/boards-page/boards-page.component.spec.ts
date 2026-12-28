import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type {
  Board,
  BoardCard,
  BoardSummary,
  CardActivity,
  CreateBoardRequest,
  CreateCardRequest,
  MoveCardRequest,
  Sketch,
  SketchSummary,
  UpdateCardRequest,
} from '@fauve/shared';
import { Subject, of, throwError, type Observable } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ContextMenu, type ContextMenuItem } from '@/context-menu/context-menu';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';
import { BoardsFacade } from '@/modules/bots/application/facades/boards.facade';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { movedBoard } from '@/modules/bots/core/rules/board-view';
import { BoardChanges } from '@/modules/bots/application/services/board-changes';
import { ChannelChanges } from '@/modules/bots/application/services/channel-changes';
import { ChannelsPort } from '@/modules/bots/core/ports/channels.port';
import { SketchChanges } from '@/modules/bots/application/services/sketch-changes';
import { BoardsUseCase } from '@/modules/bots/application/use-cases/boards.use-case';
import { SketchesPort } from '@/modules/bots/core/ports/sketches.port';
import { GatewayConnection } from '@/connection/gateway-connection';
import { SidebarState } from '@/modules/bots/core/rules/sidebar-state';
import { BoardsPage } from '@/modules/bots/presentation/boards-page/boards-page.component';
import { PlaceStage } from '@/modules/bots/core/rules/places';
import { ProjectFocusState, projectFocusKey } from '@/modules/bots/core/rules/project-focus';

const at = '2026-11-25T10:00:00.000Z';
const builder = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';

function card(id: string, patch: Partial<BoardCard> = {}): BoardCard {
  return {
    id,
    boardId: 'shop',
    title: id,
    description: '',
    column: 'todo',
    priority: 'normal',
    tags: [],
    golemId: builder,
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
    id: 'shop',
    name: 'Shop',
    description: 'Online shop',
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
    counts: {
      backlog: 0,
      todo: cards.length,
      running: 0,
      review: 0,
      done: 0,
      failed: 0,
    },
    blockedCount: 0,
    cards,
  };
}

function sketch(id: string, patch: Partial<SketchSummary> = {}): SketchSummary {
  return {
    id,
    title: id,
    boardId: 'shop',
    boardName: 'Shop',
    cardId: null,
    cardTitle: null,
    screenshotId: `shot-${id}`,
    mode: null,
    golemId: null,
    diagram: '',
    diagramStatus: null,
    diagramError: null,
    createdAt: at,
    updatedAt: at,
    ...patch,
  };
}

class FakeSketches {
  listed: SketchSummary[] = [];
  list(): Observable<SketchSummary[]> {
    return of(this.listed);
  }
  get(id: string): Observable<Sketch> {
    const found = this.listed.find((entry) => entry.id === id) ?? sketch(id);
    return of({
      ...found,
      baseScreenshotId: null,
      ink: {
        width: 640,
        height: 480,
        strokes: [{ colour: '#1f2937', erase: false, points: [[10, 10, 2]] }],
      },
    });
  }
  picture(screenshotId: string): Observable<string | null> {
    return of(`blob:${screenshotId}`);
  }
}

class FakeBoards {
  current: Board = board([]);
  reads = 0;
  failMove = false;
  refuseMove: string | null = null;
  failRemove = false;
  slowRemoval: Subject<void> | null = null;
  offline = false;
  readonly created: CreateBoardRequest[] = [];
  readonly moves: MoveCardRequest[] = [];
  readonly runs: { cardId: string; feedback: string | null }[] = [];
  archivedCards: BoardCard[] = [];
  events: CardActivity[] = [];
  archiveReads = 0;
  refuseArchive: string | null = null;
  readonly archived: string[] = [];
  readonly restored: string[] = [];
  readonly stops: string[] = [];
  readonly removedCards: string[] = [];
  readonly removedBoards: string[] = [];
  others: BoardSummary[] = [];
  readonly createdCards: string[] = [];
  readonly createRequests: CreateCardRequest[] = [];
  readonly attached: { cardId: string; name: string }[] = [];

  readonly updates: { cardId: string; patch: UpdateCardRequest }[] = [];
  refuseUpdate = false;

  updateCard(_boardId: string, cardId: string, patch: UpdateCardRequest): Observable<BoardCard> {
    this.updates.push({ cardId, patch });
    if (this.refuseUpdate) {
      return throwError(() => new Error('The card is running; stop it first'));
    }
    this.current = {
      ...this.current,
      cards: this.current.cards.map((entry) =>
        entry.id === cardId ? { ...entry, tags: patch.tags ?? entry.tags } : entry,
      ),
    };
    return of(this.current.cards.find((entry) => entry.id === cardId) ?? card(cardId));
  }
  createCard(_boardId: string, request: CreateCardRequest): Observable<BoardCard> {
    this.createdCards.push(request.title);
    this.createRequests.push(request);
    return of(card('fresh', { title: request.title }));
  }
  attachFile(_boardId: string, cardId: string, file: File): Observable<BoardCard> {
    this.attached.push({ cardId, name: file.name });
    return of(card(cardId));
  }

  list(): Observable<BoardSummary[]> {
    return of([this.current, ...this.others]);
  }
  remove(boardId: string): Observable<void> {
    if (this.failRemove) {
      return throwError(() => new Error('The card is running; stop it first'));
    }
    this.removedBoards.push(boardId);
    return of(undefined);
  }
  removeCard(_boardId: string, cardId: string): Observable<void> {
    if (this.failRemove) {
      return throwError(() => new Error('The card is running; stop it first'));
    }
    this.removedCards.push(cardId);
    return this.slowRemoval ?? of(undefined);
  }
  stopCard(_boardId: string, cardId: string): Observable<void> {
    this.stops.push(cardId);
    return of(undefined);
  }
  get(): Observable<Board> {
    this.reads += 1;
    return this.offline ? throwError(() => new Error('Gateway unavailable')) : of(this.current);
  }
  create(request: CreateBoardRequest): Observable<Board> {
    this.created.push(request);
    return of({ ...board([]), id: 'new', name: request.name });
  }
  moveCard(_boardId: string, cardId: string, move: MoveCardRequest): Observable<BoardCard> {
    this.moves.push(move);
    if (this.failMove || this.refuseMove === cardId) {
      return throwError(() => new Error('The card is running; stop it first'));
    }
    this.current = movedBoard(this.current, cardId, move.column, move.position);
    return of(card(cardId, { column: move.column }));
  }
  runCard(_boardId: string, cardId: string, feedback: string | null): Observable<BoardCard> {
    this.runs.push({ cardId, feedback });
    return of(card(cardId, { column: 'running', runCount: 1 }));
  }
  archiveCard(_boardId: string, cardId: string): Observable<BoardCard> {
    if (this.refuseArchive === cardId) {
      return throwError(() => new Error('The card is running; stop it first'));
    }
    this.archived.push(cardId);
    this.current = {
      ...this.current,
      cards: this.current.cards.filter((entry: BoardCard) => entry.id !== cardId),
    };
    return of(card(cardId, { archivedAt: at }));
  }
  restoreCard(_boardId: string, cardId: string): Observable<BoardCard> {
    this.restored.push(cardId);
    return of(card(cardId, { archivedAt: null }));
  }
  archive(): Observable<BoardCard[]> {
    this.archiveReads += 1;
    return of(this.archivedCards);
  }
  activity(): Observable<CardActivity[]> {
    return of(this.events);
  }
  readonly channelOpens: string[] = [];
  openChannel(boardId: string): Observable<{ id: string }> {
    this.channelOpens.push(boardId);
    return of({ id: `channel-of-${boardId}` });
  }
}

let offered: readonly ContextMenuItem[] = [];

const noChannels = { list: () => of([]) };

function render(
  fake: FakeBoards,
  boardId: string | null,
  sketches = new FakeSketches(),
): { fixture: ComponentFixture<BoardsPage>; facade: BoardsFacade; router: Router } {
  offered = [];
  TestBed.configureTestingModule({
    imports: [BoardsPage],
    providers: [
      provideRouter([]),
      BoardChanges,
      ChannelChanges,
      SketchChanges,
      {
        provide: ContextMenu,
        useValue: {
          offer: (_event: MouseEvent, items: readonly ContextMenuItem[]) => {
            offered = items;
          },
        },
      },
      { provide: BoardsUseCase, useValue: fake },
      { provide: GatewayConnection, useValue: { url: () => 'http://gateway.test' } },
      {
        provide: ActivatedRoute,
        useValue: {
          firstChild: { snapshot: { paramMap: convertToParamMap(boardId ? { boardId } : {}) } },
          queryParamMap: of(convertToParamMap({})),
        },
      },
      {
        provide: BotsFacade,
        useValue: {
          bots: signal([{ id: builder, name: 'Builder', appearance: null }]),
          loadBots: vi.fn(),
          selectBot: vi.fn(),
        },
      },
    ],
  });
  TestBed.overrideProvider(SketchesPort, { useValue: sketches });
  TestBed.overrideProvider(ChannelsPort, { useValue: noChannels });
  const fixture = TestBed.createComponent(BoardsPage);
  fixture.detectChanges();
  return {
    fixture,
    facade: fixture.debugElement.injector.get(BoardsFacade),
    router: TestBed.inject(Router),
  };
}

function text(fixture: ComponentFixture<BoardsPage>): string {
  return (fixture.nativeElement as HTMLElement).textContent?.replace(/\s+/g, ' ') ?? '';
}

function button(fixture: ComponentFixture<BoardsPage>, label: string): HTMLButtonElement {
  const found = [...(fixture.nativeElement as HTMLElement).querySelectorAll('button')].find(
    (entry) => entry.textContent?.trim() === label,
  );
  if (found === undefined) {
    throw new Error(`No button ${label}`);
  }
  return found;
}

function rightClick(target: Element | null | undefined): void {
  if (target === null || target === undefined) {
    throw new Error('nothing to right click');
  }
  target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
}

function offeredLabels(): string[] {
  return offered.map((item) => item.label);
}

async function choose(label: string): Promise<void> {
  const item = offered.find((entry) => entry.label === label);
  if (item === undefined) {
    throw new Error(`No menu item ${label}`);
  }
  await item.run();
}

function cardButton(fixture: ComponentFixture<BoardsPage>, title: string): HTMLButtonElement {
  const found = [
    ...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('button.card'),
  ].find((entry) => entry.querySelector('.card-title')?.textContent?.trim() === title);
  if (found === undefined) {
    throw new Error(`No card ${title}`);
  }
  return found;
}

function boardLink(fixture: ComponentFixture<BoardsPage>, name: string): HTMLAnchorElement {
  const found = [
    ...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLAnchorElement>(
      'nav.boards li a',
    ),
  ].find((entry) => entry.querySelector('.name')?.textContent?.trim() === name);
  if (found === undefined) {
    throw new Error(`No board ${name}`);
  }
  return found;
}

function pickOption(fixture: ComponentFixture<BoardsPage>, name: string, label: string): void {
  const host = fixture.nativeElement as HTMLElement;
  host.querySelector<HTMLElement>(`[role="combobox"][aria-label="${name}"]`)?.click();
  fixture.detectChanges();
  const option = [...host.querySelectorAll<HTMLElement>('[role="option"]')].find(
    (entry) => entry.textContent?.trim() === label,
  );
  if (option === undefined) {
    throw new Error(`No ${label} in ${name}`);
  }
  option.click();
  fixture.detectChanges();
}

function status(fixture: ComponentFixture<BoardsPage>): string | undefined {
  return (fixture.nativeElement as HTMLElement)
    .querySelector('[role="status"]')
    ?.textContent?.trim();
}

function summary(id: string, name: string): BoardSummary {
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

const diagramSketch = sketch('Flow', {
  golemId: builder,
  mode: 'diagram',
  diagram: 'flowchart LR\n  Notes --> Cards',
});

function withSketches(...listed: SketchSummary[]): FakeSketches {
  const sketches = new FakeSketches();
  sketches.listed = listed;
  return sketches;
}

describe('BoardsPage', () => {
  afterEach(() => {
    Reflect.deleteProperty(navigator, 'clipboard');
    vi.useRealTimers();
  });

  it('invites the owner to pick a board and creates one, then opens it', async () => {
    const fake = new FakeBoards();
    const { fixture, router } = render(fake, null);
    const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    expect(text(fixture)).toContain('Constellation');
    expect(
      (fixture.nativeElement as HTMLElement).querySelector('fauve-constellation'),
    ).not.toBeNull();

    const input = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>(
      'input[aria-label="New board name"]',
    );
    if (input === null) {
      throw new Error('no board name field');
    }
    input.value = 'Payments';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    button(fixture, 'Add').click();

    fixture.detectChanges();
    expect(fake.created).toEqual([]);
    button(fixture, 'Create board').click();
    expect(fake.created).toEqual([{ name: 'Payments' }]);
    expect(navigate).toHaveBeenCalledWith(['/boards', 'new']);
  });

  it('creates a board that starts its next cards by itself', () => {
    const fake = new FakeBoards();
    const { fixture, router } = render(fake, null);
    vi.spyOn(router, 'navigate').mockResolvedValue(true);
    const root = fixture.nativeElement as HTMLElement;
    const name = root.querySelector<HTMLInputElement>('input[aria-label="New board name"]')!;
    name.value = 'Payments';
    name.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    button(fixture, 'Add').click();
    fixture.detectChanges();
    root.querySelector<HTMLInputElement>('fauve-board-coder-wizard .run input')!.click();
    button(fixture, 'Create board').click();
    expect(fake.created).toEqual([{ name: 'Payments', autoRun: true }]);
  });

  it('shows each column, the golem of a card, and what it still waits for', () => {
    const fake = new FakeBoards();
    fake.current = board([
      card('Schema', { column: 'review' }),
      card('Auth', { dependsOn: ['Schema'] }),
    ]);
    const { fixture } = render(fake, 'shop');

    const columns = [
      ...(fixture.nativeElement as HTMLElement).querySelectorAll('section.column h3'),
    ].map((heading) => heading.textContent?.replace(/\s+/g, ' ').trim());
    expect(columns).toEqual([
      'Backlog 0',
      'Blocked 0',
      'To do 1',
      'Running 0',
      'Review 1',
      'Failed 0',
      'Done 0',
    ]);
    expect(text(fixture)).toContain('Waits for Schema');
    expect(text(fixture)).toContain('Builder');
    const cards = (fixture.nativeElement as HTMLElement).querySelectorAll('button.card');
    expect(cards.length).toBe(2);
    expect([...cards].every((each) => each.classList.contains('long-press-drag'))).toBe(true);
  });

  it('reads the archive for a card that waits for an archived card, so it can be taken off', () => {
    const fake = new FakeBoards();
    fake.current = board([card('Ship', { dependsOn: ['Old spike', 'Schema'] }), card('Schema')]);
    fake.archivedCards = [card('Old spike', { column: 'review', archivedAt: at })];
    const { fixture } = render(fake, 'shop');
    const host = fixture.nativeElement as HTMLElement;
    expect(fake.archiveReads).toBe(0);

    [...host.querySelectorAll<HTMLButtonElement>('button.card')]
      .find((entry) => entry.textContent?.includes('Ship'))
      ?.click();
    fixture.detectChanges();

    expect(fake.archiveReads).toBe(1);
    const rows = [...host.querySelectorAll('fauve-board-card-dialog .waits .wait')].map((row) =>
      [...row.querySelectorAll('.wait-title, .wait-state')]
        .map((part) => part.textContent?.trim())
        .join(' '),
    );
    expect(rows).toEqual(['Old spike Archived', 'Schema']);
  });

  it('switches to the Golems, Sketches and Channels views from the side of the boards', () => {
    const { fixture } = render(new FakeBoards(), null);

    const views = [
      ...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLAnchorElement>(
        'fauve-workspace-switch a',
      ),
    ];
    expect(views.map((view) => [view.textContent?.trim(), view.getAttribute('href')])).toEqual([
      ['Agents', '/'],
      ['Boards', '/boards'],
      ['Sketches', '/sketches'],
      ['Channels', '/channels'],
      ['Plugins', '/plugins'],
    ]);
    expect(views[1]?.getAttribute('aria-current')).toBe('page');
    expect((fixture.nativeElement as HTMLElement).querySelector('a.back')).toBeNull();
  });

  it('shows the sketches of the board, each a page, and a Diagram button only on a redrawn one', () => {
    const fake = new FakeBoards();
    fake.current = board([card('Payment')]);
    const sketches = new FakeSketches();
    sketches.listed = [
      sketch('Notes', { cardId: 'Payment', cardTitle: 'Payment' }),
      sketch('Flow', { golemId: builder, mode: 'diagram', diagram: 'flowchart LR\n  A --> B' }),
      sketch('Elsewhere', { boardId: 'blog', boardName: 'Blog' }),
      sketch('Loose', { boardId: null, boardName: null }),
    ];
    const { fixture } = render(fake, 'shop', sketches);
    const host = fixture.nativeElement as HTMLElement;

    expect(text(fixture)).toContain('Sketches on this board');
    expect(
      [...host.querySelectorAll('.page-name')].map((name) => name.textContent?.trim()),
    ).toEqual(['Notes', 'Flow']);
    expect(host.querySelector<HTMLImageElement>('.page-button img')?.src).toBe('blob:shot-Notes');
    expect(host.querySelector('fauve-mermaid')).toBeNull();
    const diagrams = [...host.querySelectorAll<HTMLButtonElement>('.page-tile .diagram')];
    expect(diagrams.map((button) => button.getAttribute('aria-haspopup'))).toEqual(['dialog']);
  });

  it('opens the diagram of a sketch in its pad, where the sketch is a click away', () => {
    const fake = new FakeBoards();
    const { fixture } = render(fake, 'shop', withSketches(sketch('Plain'), diagramSketch));
    const host = fixture.nativeElement as HTMLElement;
    const pad = (): HTMLElement | null => host.querySelector('fauve-sketch-dialog');
    const view = (label: string): HTMLButtonElement | undefined =>
      [...(pad()?.querySelectorAll<HTMLButtonElement>('.views button') ?? [])].find(
        (entry) => entry.textContent?.trim() === label,
      );

    host.querySelector<HTMLButtonElement>('.page-tile .diagram')?.click();
    fixture.detectChanges();

    expect(host.querySelector('.notes fauve-mermaid')).toBeNull();
    expect(pad()?.querySelector('fauve-mermaid')).not.toBeNull();
    expect(pad()?.textContent).toContain('redrawn by Builder');

    view('Sketch')?.click();
    fixture.detectChanges();
    expect(pad()?.querySelector('fauve-mermaid')).toBeNull();
    expect(pad()?.querySelector('.ink')).not.toBeNull();
  });

  it('shows no sketch panel on a board with no sketch', () => {
    const fake = new FakeBoards();
    fake.current = board([]);
    const { fixture } = render(fake, 'shop');

    expect(text(fixture)).not.toContain('Sketches on this board');
  });

  it('opens a sketch of the board in the pad, and a new page that starts on the board', () => {
    const fake = new FakeBoards();
    fake.current = board([]);
    const sketches = new FakeSketches();
    sketches.listed = [sketch('Notes')];
    const { fixture } = render(fake, 'shop', sketches);
    const host = fixture.nativeElement as HTMLElement;
    const pad = (): HTMLElement | null => host.querySelector('fauve-sketch-dialog');
    const value = (label: string): string | undefined =>
      [...(pad()?.querySelectorAll('label') ?? [])]
        .find((entry) => entry.textContent?.trim().startsWith(label))
        ?.querySelector<HTMLInputElement | HTMLSelectElement>('input, select')?.value;

    host.querySelector<HTMLButtonElement>('.page-button')?.click();
    fixture.detectChanges();
    expect(value('Title')).toBe('Notes');

    button(fixture, 'Cancel').click();
    fixture.detectChanges();
    expect(pad()).toBeNull();

    button(fixture, 'Sketch').click();
    fixture.detectChanges();
    expect(value('Board')).toBe('shop');
  });

  it('lists the sketches of a card in its dialog and gives the dialog back when the pad closes', () => {
    const fake = new FakeBoards();
    fake.current = board([card('Payment')]);
    const sketches = new FakeSketches();
    sketches.listed = [
      sketch('States', { cardId: 'Payment', cardTitle: 'Payment' }),
      sketch('Board only'),
    ];
    const { fixture, facade } = render(fake, 'shop', sketches);
    const host = fixture.nativeElement as HTMLElement;
    facade.selectCard('Payment');
    fixture.detectChanges();

    const links = [...host.querySelectorAll<HTMLButtonElement>('.sketch-link')];
    expect(links.map((link) => link.textContent?.trim())).toEqual(['States']);
    links[0]?.click();
    fixture.detectChanges();
    expect(host.querySelector('fauve-board-card-dialog')).toBeNull();
    expect(host.querySelector('fauve-sketch-dialog')).not.toBeNull();

    button(fixture, 'Cancel').click();
    fixture.detectChanges();
    expect(host.querySelector('fauve-sketch-dialog')).toBeNull();
    expect(host.querySelector('fauve-board-card-dialog')).not.toBeNull();
  });

  it('keeps Run off for a card that waits, and runs a ready one', () => {
    const fake = new FakeBoards();
    fake.current = board([
      card('Schema', { column: 'backlog', golemId: null }),
      card('Docs', { position: 1 }),
    ]);
    const { fixture, facade } = render(fake, 'shop');

    facade.selectCard('Schema');
    fixture.detectChanges();
    expect(button(fixture, 'Run').disabled).toBe(true);
    expect(text(fixture)).toContain('Pick an agent and save to run this card.');

    facade.selectCard('Docs');
    fixture.detectChanges();
    button(fixture, 'Run').click();
    expect(fake.runs).toEqual([{ cardId: 'Docs', feedback: null }]);
  });

  it('approves a card under review, or sends it back with the feedback', () => {
    const fake = new FakeBoards();
    fake.current = board([card('Schema', { column: 'review', runCount: 1 })]);
    const { fixture, facade } = render(fake, 'shop');
    facade.selectCard('Schema');
    fixture.detectChanges();

    const area = (fixture.nativeElement as HTMLElement).querySelector<HTMLTextAreaElement>(
      'form.feedback textarea',
    );
    if (area === null) {
      throw new Error('no feedback field');
    }
    area.value = 'Add an index';
    area.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    button(fixture, 'Send back').click();
    expect(fake.runs).toEqual([{ cardId: 'Schema', feedback: 'Add an index' }]);

    fake.current = board([card('Schema', { column: 'review', runCount: 2 })]);
    TestBed.inject(BoardChanges).tell('shop');
    fixture.detectChanges();
    button(fixture, 'Approve').click();
    expect(fake.moves).toEqual([{ column: 'done', position: 0 }]);
  });

  it('waits for GitHub and only forces the original move after explicit confirmation', () => {
    const fake = new FakeBoards();
    const item = card('Schema', { column: 'review', pullRequests: ['#12', '#13'] });
    fake.current = board([item]);
    const { fixture, facade } = render(fake, 'shop');
    const pending = new Subject<BoardCard>();
    const refused = new GatewayRequestError('pr_unmerged', 'PR #13 has not merged yet.');
    const move = vi
      .spyOn(fake, 'moveCard')
      .mockReturnValueOnce(pending)
      .mockReturnValueOnce(throwError(() => refused));
    const landed = vi.fn();
    facade.moveCard(item.id, 'done', 1, landed);
    facade.moveCard(item.id, 'done', 1, landed);
    fixture.detectChanges();
    expect(move).toHaveBeenCalledTimes(1);
    expect(move.mock.calls[0]?.[2]).toMatchObject({
      mergeCheck: { pullRequests: item.pullRequests },
    });
    expect(text(fixture)).toContain('Checking pull requests');
    expect(facade.board()?.cards[0]?.column).toBe('review');
    pending.error(refused);
    fixture.detectChanges();
    expect(text(fixture)).not.toContain('Checking pull requests');
    expect(text(fixture)).toContain('PR #13 has not merged yet');
    expect(button(fixture, 'Merge PRs then move')).toBeTruthy();
    expect(button(fixture, 'Try again')).toBeTruthy();
    expect(facade.error()).toBeNull();
    expect(button(fixture, 'Yes, force').classList.contains('danger')).toBe(true);
    button(fixture, "Don't").click();
    fixture.detectChanges();
    expect(move).toHaveBeenCalledTimes(1);
    expect(landed).not.toHaveBeenCalled();
    expect(text(fixture)).not.toContain('Yes, force');
    facade.moveCard(item.id, 'done', 1, landed);
    fixture.detectChanges();
    button(fixture, 'Yes, force').click();
    fixture.detectChanges();
    expect(move.mock.calls[2]).toMatchObject([
      'shop',
      item.id,
      { column: 'done', position: 1, mergeCheck: { force: true, pullRequests: item.pullRequests } },
    ]);
    expect(landed).toHaveBeenCalledTimes(1);
    expect(text(fixture)).not.toContain('Yes, force');
  });

  it('merges the pull request first when asked, and says why GitHub refused before a new try', () => {
    const fake = new FakeBoards();
    const item = card('Schema', { column: 'review', pullRequests: ['team/api#622'] });
    fake.current = board([item]);
    const { fixture, facade } = render(fake, 'shop');
    const merging = new Subject<BoardCard>();
    const move = vi
      .spyOn(fake, 'moveCard')
      .mockReturnValueOnce(
        throwError(() => new GatewayRequestError('pr_unmerged', 'PR #622 has not merged yet.')),
      )
      .mockReturnValueOnce(merging);
    const landed = vi.fn();
    facade.moveCard(item.id, 'done', 1, landed);
    fixture.detectChanges();
    const labels = [
      ...(fixture.nativeElement as HTMLElement).querySelectorAll('[role="alertdialog"] button'),
    ].map((entry) => entry.textContent?.trim());
    expect(labels).toEqual(["Don't", 'Try again', 'Merge PR then move', 'Yes, force']);
    button(fixture, 'Merge PR then move').click();
    fixture.detectChanges();
    expect(text(fixture)).toContain('Merging pull request…');
    expect(text(fixture)).not.toContain('Yes, force');
    expect(move.mock.calls[1]?.[2]).toMatchObject({
      column: 'done',
      position: 1,
      mergeCheck: { merge: true, force: false, pullRequests: item.pullRequests },
    });
    const reason = 'PR team/api#622 failed its checks (backend-unit).';
    merging.error(new GatewayRequestError('pr_merge_refused', reason));
    fixture.detectChanges();
    expect(text(fixture)).toContain(reason);
    expect(facade.error()).toBeNull();
    expect(landed).not.toHaveBeenCalled();
    expect(button(fixture, 'Merge PR then move')).toBeTruthy();
    button(fixture, 'Yes, force').click();
    fixture.detectChanges();
    expect(move.mock.calls[2]?.[2].mergeCheck).toMatchObject({ force: true });
    expect(move.mock.calls[2]?.[2].mergeCheck?.merge).toBeUndefined();
    expect(landed).toHaveBeenCalledTimes(1);
  });

  it('offers no merge and links no repository for a number that could be in several', () => {
    const fake = new FakeBoards();
    const item = card('Schema', { column: 'review', pullRequests: ['#622'], checkedOut: true });
    fake.current = { ...board([item]), pullRequestRepo: 'acme/shop' };
    const { fixture, facade } = render(fake, 'shop');
    const reason = 'Fauve does not know which repository PR #622 is in.';
    vi.spyOn(fake, 'moveCard').mockReturnValueOnce(
      throwError(() => new GatewayRequestError('pr_merge_refused', reason)),
    );
    facade.moveCard(item.id, 'done', 1);
    fixture.detectChanges();
    const dialog = (fixture.nativeElement as HTMLElement).querySelector('[role="alertdialog"]')!;
    const labels = [...dialog.querySelectorAll('button')].map((entry) => entry.textContent?.trim());
    expect(labels).toEqual(["Don't", 'Try again', 'Yes, force']);
    expect(dialog.textContent).toContain(reason);
    expect(dialog.querySelectorAll('a')).toHaveLength(0);
    expect(dialog.textContent).not.toContain('acme/shop#622');
  });

  it('offers retry on a failed lookup and moves after confirmation from GitHub', () => {
    const fake = new FakeBoards();
    const item = card('Schema', { column: 'review', pullRequests: ['#23'] });
    fake.current = board([item]);
    const { fixture, facade } = render(fake, 'shop');
    vi.spyOn(fake, 'moveCard').mockReturnValueOnce(
      throwError(() => new GatewayRequestError('pr_unavailable', 'GitHub unavailable')),
    );
    facade.selectCard(item.id);
    fixture.detectChanges();
    button(fixture, 'Move to Done').click();
    fixture.detectChanges();
    expect(button(fixture, 'Yes, force').classList.contains('danger')).toBe(true);
    expect(button(fixture, "Don't")).toBeTruthy();
    expect(facade.error()).toBeNull();
    fake.current = board([{ ...item, column: 'done' }]);
    button(fixture, 'Try again').click();
    fixture.detectChanges();
    expect(fake.moves).toHaveLength(1);
    expect(fake.moves[0]?.mergeCheck?.force).not.toBe(true);
    expect(facade.selectedCard()?.column).toBe('done');
  });

  it('keeps links and cancellation separate from an explicit force when GitHub is unavailable', () => {
    const fake = new FakeBoards();
    const item = card('Schema', { column: 'review', pullRequests: ['#23', 'acme/shop#42'] });
    fake.current = { ...board([item]), pullRequestRepo: 'acme/shop' };
    const { fixture, facade } = render(fake, 'shop');
    const offline = throwError(
      () => new GatewayRequestError('pr_unavailable', 'GitHub could not confirm the merge status.'),
    );
    const move = vi
      .spyOn(fake, 'moveCard')
      .mockReturnValueOnce(offline)
      .mockReturnValueOnce(offline);
    const opened = vi.spyOn(window, 'open').mockReturnValue(null);
    const landed = vi.fn();
    facade.moveCard(item.id, 'done', 2, landed);
    fixture.detectChanges();
    const dialog = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(
      '[role="alertdialog"]',
    )!;
    expect(dialog.textContent).toContain('GitHub');
    expect(dialog.textContent).toContain('dependent work');
    expect(dialog.textContent).not.toContain('then move');
    const links = [...dialog.querySelectorAll('a')];
    expect(links.map((a) => a.href)).toEqual([
      'https://github.com/acme/shop/pull/23',
      'https://github.com/acme/shop/pull/42',
    ]);
    links[0]!.click();
    expect(opened).toHaveBeenCalledWith(links[0]!.href, '_blank', 'noopener');
    expect(move).toHaveBeenCalledTimes(1);
    expect(landed).not.toHaveBeenCalled();
    button(fixture, "Don't").click();
    fixture.detectChanges();
    expect(facade.board()?.cards[0]?.column).toBe('review');
    expect(move).toHaveBeenCalledTimes(1);
    facade.moveCard(item.id, 'done', 2, landed);
    fixture.detectChanges();
    button(fixture, 'Yes, force').click();
    fixture.detectChanges();
    expect(fake.moves).toEqual([
      {
        column: 'done',
        position: 2,
        mergeCheck: {
          column: 'review',
          pullRequests: item.pullRequests,
          runCount: 0,
          updatedAt: at,
          force: true,
        },
      },
    ]);
    expect(landed).toHaveBeenCalledTimes(1);
  });

  it('puts a refused move back from the gateway and says why', () => {
    const fake = new FakeBoards();
    fake.current = board([card('Schema')]);
    fake.failMove = true;
    const { fixture, facade } = render(fake, 'shop');
    const reads = fake.reads;

    facade.moveCard('Schema', 'done', 0);
    fixture.detectChanges();
    expect(fake.reads).toBe(reads + 1);
    expect(facade.board()?.cards[0]?.column).toBe('todo');
    expect(text(fixture)).toContain('The card is running; stop it first');
  });

  it('puts a card back at once when the gateway cannot be reached at all', () => {
    const fake = new FakeBoards();
    fake.current = board([card('Schema')]);
    const { fixture, facade } = render(fake, 'shop');
    fake.failMove = true;
    fake.offline = true;

    facade.moveCard('Schema', 'done', 0);
    fixture.detectChanges();
    expect(facade.board()?.cards[0]?.column).toBe('todo');
    expect(text(fixture)).toContain('The card is running; stop it first');
  });

  it('says a keyboard move in the polite status line', () => {
    const fake = new FakeBoards();
    fake.current = board([card('Schema'), card('Docs', { position: 1 })]);
    const { fixture, facade } = render(fake, 'shop');
    facade.selectCard('Docs');
    fixture.detectChanges();

    button(fixture, 'Move up').click();
    fixture.detectChanges();
    expect(fake.moves).toEqual([{ column: 'todo', position: 0 }]);
    expect(
      (fixture.nativeElement as HTMLElement).querySelector('[role="status"]')?.textContent?.trim(),
    ).toBe('Docs moved to To do, position 1');
  });

  it('reads the open board again when the live stream says it changed', () => {
    const fake = new FakeBoards();
    fake.current = board([card('Schema')]);
    const { fixture } = render(fake, 'shop');
    const reads = fake.reads;

    TestBed.inject(BoardChanges).tell('other');
    expect(fake.reads).toBe(reads);
    fake.current = board([card('Schema', { column: 'running' })]);
    TestBed.inject(BoardChanges).tell('shop');
    fixture.detectChanges();
    expect(fake.reads).toBe(reads + 1);
    expect(text(fixture)).toContain('Running…');
  });

  it('browses the archive, restores a card, and reads a day of the journal', () => {
    const fake = new FakeBoards();
    fake.current = board([card('Auth')]);
    fake.archivedCards = [card('Old checkout', { archivedAt: at, runCount: 1 })];
    fake.events = [
      {
        id: 'event-1',
        boardId: 'shop',
        boardName: 'Shop',
        cardId: 'schema',
        cardTitle: 'Schema',
        kind: 'created',
        detail: 'backlog · normal',
        createdAt: at,
      },
    ];
    const { fixture } = render(fake, 'shop');

    button(fixture, 'Archive').click();
    fixture.detectChanges();
    expect(fake.archiveReads).toBe(1);
    expect(text(fixture)).toContain('Old checkout');
    button(fixture, 'Restore').click();
    expect(fake.restored).toEqual(['Old checkout']);

    button(fixture, 'Journal').click();
    fixture.detectChanges();
    expect(text(fixture)).toContain('Schema');
    expect(text(fixture)).toContain('Created');
    expect(text(fixture)).toContain('backlog · normal');
  });

  it('searches the archive by title, task, golem, priority, and report', () => {
    const fake = new FakeBoards();
    fake.current = board([card('Auth')]);
    fake.archivedCards = [
      card('Old checkout', { archivedAt: at, description: 'Stripe flow', priority: 'urgent' }),
      card('Café menu', {
        archivedAt: at,
        golemId: null,
        priority: 'low',
        lastRun: {
          startedAt: at,
          finishedAt: at,
          result: 'Printed the **menus**',
          error: null,
          assistantMessageId: null,
          waitingFor: null,
        },
      }),
    ];
    const { fixture } = render(fake, 'shop');
    button(fixture, 'Archive').click();
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const field = root.querySelector<HTMLInputElement>('input[aria-label="Search archived cards"]');
    if (field === null) {
      throw new Error('No archive search');
    }
    const shown = (): string[] =>
      [...root.querySelectorAll('.archive .archive-what strong')].map(
        (entry) => entry.textContent?.trim() ?? '',
      );
    const search = (query: string): void => {
      field.value = query;
      field.dispatchEvent(new Event('input'));
      fixture.detectChanges();
    };

    expect(shown()).toEqual(['Old checkout', 'Café menu']);
    expect(text(fixture)).toContain('2 archived cards');
    expect(text(fixture)).toContain('Builder');
    search('cafe');
    expect(shown()).toEqual(['Café menu']);
    expect(text(fixture)).toContain('1 of 2 archived cards');
    search('stripe');
    expect(shown()).toEqual(['Old checkout']);
    search('builder');
    expect(shown()).toEqual(['Old checkout']);
    search('URGENT');
    expect(shown()).toEqual(['Old checkout']);
    search('menus');
    expect(shown()).toEqual(['Café menu']);
    search('invoice');
    expect(shown()).toEqual([]);
    expect(text(fixture)).toContain('No archived card matches “invoice”.');

    const escape = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
    field.dispatchEvent(escape);
    fixture.detectChanges();
    expect(escape.defaultPrevented).toBe(true);
    expect(field.value).toBe('');
    expect(shown()).toEqual(['Old checkout', 'Café menu']);
  });

  it('opens an archived card read only and closes it', () => {
    const fake = new FakeBoards();
    fake.current = board([card('Auth')]);
    fake.archivedCards = [
      card('Old checkout', {
        archivedAt: at,
        description: 'Move the checkout to Stripe',
        priority: 'high',
        runCount: 2,
        column: 'done',
        lastRun: {
          startedAt: at,
          finishedAt: at,
          result: 'Checkout **moved**',
          error: null,
          assistantMessageId: null,
          waitingFor: null,
        },
      }),
    ];
    const { fixture } = render(fake, 'shop');
    button(fixture, 'Archive').click();
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const row = root.querySelector<HTMLButtonElement>(
      'button[aria-label="Open Old checkout, read only"]',
    );
    row?.focus();
    row?.click();
    fixture.detectChanges();

    const dialog = root.querySelector<HTMLElement>('fauve-archived-card-dialog [role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain('Old checkout');
    expect(dialog?.textContent).toContain('Move the checkout to Stripe');
    expect(dialog?.querySelector('.report strong')?.textContent).toBe('moved');
    expect(dialog?.textContent).toContain('Builder');
    expect(dialog?.querySelectorAll('input, textarea, select, [role="combobox"]').length).toBe(0);
    const actions = [...(dialog?.querySelectorAll('button') ?? [])].map(
      (entry) => entry.getAttribute('aria-label') ?? entry.textContent?.trim(),
    );
    expect(actions).toEqual(['Close card', 'Close']);
    expect(root.querySelector('fauve-board-card-dialog')).toBeNull();

    button(fixture, 'Close').click();
    fixture.detectChanges();
    expect(root.querySelector('fauve-archived-card-dialog')).toBeNull();
    expect(document.activeElement).toBe(row);
    expect(fake.restored).toEqual([]);
  });

  it('closes an archived card that leaves the archive, and does not reopen it', () => {
    const fake = new FakeBoards();
    fake.current = board([card('Auth')]);
    const old = card('Old checkout', { archivedAt: at });
    fake.archivedCards = [old];
    const { fixture, facade } = render(fake, 'shop');
    button(fixture, 'Archive').click();
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    root
      .querySelector<HTMLButtonElement>('button[aria-label="Open Old checkout, read only"]')
      ?.click();
    fixture.detectChanges();
    expect(root.querySelector('fauve-archived-card-dialog')).not.toBeNull();

    fake.archivedCards = [];
    facade.loadArchive();
    fixture.detectChanges();
    expect(root.querySelector('fauve-archived-card-dialog')).toBeNull();

    fake.archivedCards = [old];
    facade.loadArchive();
    fixture.detectChanges();
    expect(root.querySelector('button[aria-label="Open Old checkout, read only"]')).not.toBeNull();
    expect(root.querySelector('fauve-archived-card-dialog')).toBeNull();
  });

  it('opens the board a link names, and the next one without leaving the page', async () => {
    const fake = new FakeBoards();
    fake.current = board([card('Schema')]);
    const opened: string[] = [];
    const get = fake.get.bind(fake);
    fake.get = (...args: unknown[]) => {
      opened.push(String(args[0]));
      return get();
    };
    TestBed.configureTestingModule({
      imports: [BoardsPage],
      providers: [
        provideRouter([
          {
            path: 'boards',
            component: BoardsPage,
            children: [
              { path: '', children: [] },
              { path: ':boardId', children: [] },
            ],
          },
        ]),
        BoardChanges,
        ChannelChanges,
        SketchChanges,
        { provide: BoardsUseCase, useValue: fake },
        { provide: GatewayConnection, useValue: { url: () => 'http://gateway.test' } },
        {
          provide: BotsFacade,
          useValue: { bots: signal([]), loadBots: vi.fn(), selectBot: vi.fn() },
        },
      ],
    });
    TestBed.overrideProvider(SketchesPort, { useValue: new FakeSketches() });
    TestBed.overrideProvider(ChannelsPort, { useValue: noChannels });
    const harness = await RouterTestingHarness.create();
    const page = await harness.navigateByUrl('/boards/shop', BoardsPage);
    harness.detectChanges();
    expect(harness.routeNativeElement?.textContent).toContain('Online shop');

    await harness.navigateByUrl('/boards/other');
    expect(await harness.navigateByUrl('/boards/other', BoardsPage)).toBe(page);
    expect(opened).toEqual(['shop', 'other']);
  });

  it('offers a right-clicked card its quick actions and runs it from there', async () => {
    const fake = new FakeBoards();
    fake.current = board([card('Schema')]);
    const { fixture } = render(fake, 'shop');

    rightClick(cardButton(fixture, 'Schema'));

    expect(offeredLabels()).toEqual([
      'Open',
      'Run',
      'Tags…',
      'Move to Backlog',
      'Move to Blocked',
      'Move to Review',
      'Move to Done',
      'Move to Failed',
      'Delete…',
    ]);
    await choose('Run');
    expect(fake.runs).toEqual([{ cardId: 'Schema', feedback: null }]);
  });

  it('opens a right-clicked card', async () => {
    const fake = new FakeBoards();
    fake.current = board([card('Schema')]);
    const { fixture, facade } = render(fake, 'shop');

    rightClick(cardButton(fixture, 'Schema'));
    await choose('Open');

    expect(facade.selectedCard()?.id).toBe('Schema');
  });

  it('moves a right-clicked card to the end of the picked column and says so', async () => {
    const fake = new FakeBoards();
    fake.current = board([card('Schema'), card('Docs', { column: 'done' })]);
    const { fixture } = render(fake, 'shop');

    rightClick(cardButton(fixture, 'Schema'));
    await choose('Move to Done');
    fixture.detectChanges();

    expect(fake.moves).toEqual([{ column: 'done', position: 1 }]);
    expect(status(fixture)).toBe('Schema moved to Done, position 2');
  });

  it('stops a running card from its menu', async () => {
    const fake = new FakeBoards();
    fake.current = board([card('Schema', { column: 'running', runCount: 1 })]);
    const { fixture } = render(fake, 'shop');

    rightClick(cardButton(fixture, 'Schema'));
    await choose('Stop');

    expect(fake.stops).toEqual(['Schema']);
  });

  it('approves a card under review from its menu', async () => {
    const fake = new FakeBoards();
    fake.current = board([card('Schema', { column: 'review', runCount: 1 })]);
    const { fixture } = render(fake, 'shop');

    rightClick(cardButton(fixture, 'Schema'));
    await choose('Approve');

    expect(fake.moves).toEqual([{ column: 'done', position: 0 }]);
  });

  it('archives a right-clicked done card, says so, and gives the focus to Add a card', async () => {
    const fake = new FakeBoards();
    fake.current = board([card('Schema', { column: 'done', runCount: 1 }), card('Docs')]);
    const { fixture } = render(fake, 'shop');

    rightClick(cardButton(fixture, 'Docs'));
    expect(offeredLabels()).not.toContain('Archive');

    const done = cardButton(fixture, 'Schema');
    done.focus();
    rightClick(done);
    expect(offeredLabels()).toContain('Archive');
    await choose('Archive');
    fixture.detectChanges();

    expect(fake.archived).toEqual(['Schema']);
    expect(status(fixture)).toBe('Schema archived');
    expect(() => cardButton(fixture, 'Schema')).toThrow();
    expect(document.activeElement?.textContent?.trim()).toBe('Add a card');
  });

  it('offers Archive all on the Done heading and archives every done card at once', async () => {
    const fake = new FakeBoards();
    fake.current = board([
      card('Schema', { column: 'done' }),
      card('Docs', { column: 'done' }),
      card('Auth'),
    ]);
    const { fixture } = render(fake, 'shop');
    const heading = (column: string): HTMLElement | null =>
      (fixture.nativeElement as HTMLElement).querySelector(`section.column.${column} h3`);

    expect(heading('done')?.getAttribute('tabindex')).toBe('0');
    rightClick(heading('todo'));
    expect(offeredLabels()).toEqual([]);

    rightClick(heading('done'));
    expect(offeredLabels()).toEqual(['Archive all']);
    await choose('Archive all');
    fixture.detectChanges();

    expect(fake.archived).toEqual(['Schema', 'Docs']);
    expect(status(fixture)).toBe('2 cards archived from Done');
    expect(text(fixture)).toContain('Auth');
    expect(() => cardButton(fixture, 'Docs')).toThrow();
    rightClick(heading('done'));
    expect(offeredLabels()).toEqual([]);
  });

  it('stops Archive all at a refused card and shows why, with the cards it did archive gone', async () => {
    const fake = new FakeBoards();
    fake.current = board([
      card('Schema', { column: 'done' }),
      card('Docs', { column: 'done' }),
      card('Notes', { column: 'done' }),
    ]);
    fake.refuseArchive = 'Docs';
    const { fixture } = render(fake, 'shop');

    rightClick((fixture.nativeElement as HTMLElement).querySelector('section.column.done h3'));
    await choose('Archive all');
    fixture.detectChanges();

    expect(fake.archived).toEqual(['Schema']);
    expect(text(fixture)).toContain('The card is running; stop it first');
    expect(() => cardButton(fixture, 'Schema')).toThrow();
    expect(cardButton(fixture, 'Notes')).toBeTruthy();
  });

  it('offers a phone column tab its Archive all too', async () => {
    const fake = new FakeBoards();
    fake.current = board([card('Schema', { column: 'done' })]);
    const fixture = phone(fake);

    rightClick((fixture.nativeElement as HTMLElement).querySelector('#column-tab-done'));
    expect(offeredLabels()).toEqual(['Archive all']);
    await choose('Archive all');

    expect(fake.archived).toEqual(['Schema']);
  });

  it('asks before a right-clicked card is deleted, then deletes it and says so', async () => {
    const fake = new FakeBoards();
    fake.current = board([card('Schema')]);
    const { fixture } = render(fake, 'shop');

    rightClick(cardButton(fixture, 'Schema'));
    await choose('Delete…');
    fixture.detectChanges();

    const confirm = (fixture.nativeElement as HTMLElement).querySelector('[role="alertdialog"]');
    expect(confirm?.textContent).toContain('Delete Schema?');
    expect(fake.removedCards).toEqual([]);

    button(fixture, 'Delete card').click();
    fixture.detectChanges();

    expect(fake.removedCards).toEqual(['Schema']);
    expect(status(fixture)).toBe('Schema deleted');
    expect((fixture.nativeElement as HTMLElement).querySelector('[role="alertdialog"]')).toBeNull();
    expect(document.activeElement?.textContent?.trim()).toBe('Add a card');
  });

  it('keeps a card whose delete is cancelled', async () => {
    const fake = new FakeBoards();
    fake.current = board([card('Schema')]);
    const { fixture } = render(fake, 'shop');

    rightClick(cardButton(fixture, 'Schema'));
    await choose('Delete…');
    fixture.detectChanges();
    button(fixture, 'Cancel').click();
    fixture.detectChanges();

    expect(fake.removedCards).toEqual([]);
    expect((fixture.nativeElement as HTMLElement).querySelector('[role="alertdialog"]')).toBeNull();
  });

  it('opens another board, or its settings, from its menu in the list', async () => {
    const fake = new FakeBoards();
    fake.others = [summary('other', 'Other')];
    const { fixture, router } = render(fake, 'shop');
    const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);

    rightClick(boardLink(fixture, 'Other'));
    expect(offeredLabels()).toEqual(['Open', 'Edit board', 'Delete board…']);
    await choose('Open');
    expect(navigate).toHaveBeenLastCalledWith(['/boards', 'other']);
    expect(
      (fixture.nativeElement as HTMLElement).querySelector('fauve-board-settings-form'),
    ).toBeNull();

    await choose('Edit board');
    fixture.detectChanges();
    expect(navigate).toHaveBeenCalledTimes(2);
    expect(navigate).toHaveBeenLastCalledWith(['/boards', 'other']);
    expect(status(fixture)).toBe('Settings of Other open');
    expect(
      (fixture.nativeElement as HTMLElement).querySelector('fauve-board-settings-form'),
    ).not.toBeNull();
  });

  it('shows the settings of the open board from its menu without leaving it', async () => {
    const fake = new FakeBoards();
    const { fixture, router } = render(fake, 'shop');
    const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);

    rightClick(boardLink(fixture, 'Shop'));
    await choose('Edit board');
    fixture.detectChanges();

    expect(navigate).not.toHaveBeenCalled();
    expect(
      (fixture.nativeElement as HTMLElement).querySelector('fauve-board-settings-form'),
    ).not.toBeNull();
    expect(status(fixture)).toBe('Settings of Shop open');
  });

  it('keeps focus on a card the gateway refused to delete, and says no delete', async () => {
    const fake = new FakeBoards();
    fake.current = board([card('Schema')]);
    fake.failRemove = true;
    const { fixture } = render(fake, 'shop');

    rightClick(cardButton(fixture, 'Schema'));
    await choose('Delete…');
    fixture.detectChanges();
    button(fixture, 'Delete card').click();
    fixture.detectChanges();

    expect(status(fixture)).toBe('');
    expect(text(fixture)).toContain('The card is running; stop it first');
    expect(document.activeElement).toBe(cardButton(fixture, 'Schema'));
  });

  it('keeps focus on a board the gateway refused to delete, and says no delete', async () => {
    const fake = new FakeBoards();
    fake.others = [summary('other', 'Other')];
    fake.failRemove = true;
    const { fixture } = render(fake, 'shop');

    rightClick(boardLink(fixture, 'Other'));
    await choose('Delete board…');
    fixture.detectChanges();
    button(fixture, 'Delete board').click();
    fixture.detectChanges();

    expect(status(fixture)).toBe('');
    expect(text(fixture)).toContain('The card is running; stop it first');
    expect(document.activeElement).toBe(boardLink(fixture, 'Other'));
  });

  it('drops a delete that waits for a yes once its board is no longer open', async () => {
    const fake = new FakeBoards();
    fake.current = board([card('Schema')]);
    const { fixture, facade } = render(fake, 'shop');

    rightClick(cardButton(fixture, 'Schema'));
    await choose('Delete…');
    fixture.detectChanges();
    facade.open(null);
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).querySelector('[role="alertdialog"]')).toBeNull();
    expect(fake.removedCards).toEqual([]);
  });

  it('keeps a board delete waiting for its yes when the open board changes', async () => {
    const fake = new FakeBoards();
    fake.others = [summary('other', 'Other')];
    const { fixture, facade } = render(fake, 'shop');

    rightClick(boardLink(fixture, 'Other'));
    await choose('Delete board…');
    fixture.detectChanges();
    facade.open(null);
    fixture.detectChanges();

    expect(
      (fixture.nativeElement as HTMLElement).querySelector('[role="alertdialog"]')?.textContent,
    ).toContain('Delete Other?');
  });

  it('leaves focus where the owner went while a slow delete was on its way', async () => {
    const fake = new FakeBoards();
    fake.current = board([card('Schema')]);
    fake.slowRemoval = new Subject<void>();
    const { fixture } = render(fake, 'shop');

    rightClick(cardButton(fixture, 'Schema'));
    await choose('Delete…');
    fixture.detectChanges();
    button(fixture, 'Delete card').click();
    fixture.detectChanges();
    const elsewhere = button(fixture, 'Run ready cards');
    elsewhere.focus();
    fake.slowRemoval.next();
    fixture.detectChanges();

    expect(status(fixture)).toBe('Schema deleted');
    expect(document.activeElement).toBe(elsewhere);
  });

  it('offers no delete for the open board once one of its cards runs, before the list knows', () => {
    const fake = new FakeBoards();
    fake.current = board([card('Schema', { column: 'running', runCount: 1 })]);
    const { fixture } = render(fake, 'shop');

    rightClick(boardLink(fixture, 'Shop'));

    expect(offeredLabels()).toEqual(['Edit board']);
  });

  it('says so when this page has no clipboard at all', async () => {
    const fake = new FakeBoards();
    const { fixture } = render(fake, 'shop', withSketches(diagramSketch));

    rightClick((fixture.nativeElement as HTMLElement).querySelector('.page-tile'));
    await choose('Copy diagram source');
    fixture.detectChanges();

    expect(status(fixture)).toBe('Could not copy the diagram source');
  });

  it('copies the diagram source of a sketch from its menu, and offers it only with one', async () => {
    const fake = new FakeBoards();
    const plain = sketch('Plain');
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const { fixture } = render(fake, 'shop', withSketches(diagramSketch, plain));
    const host = fixture.nativeElement as HTMLElement;

    rightClick(host.querySelectorAll('.page-tile')[0]);
    expect(offeredLabels()).toContain('Copy diagram source');
    await choose('Copy diagram source');
    await fixture.whenStable();
    fixture.detectChanges();

    expect(writeText).toHaveBeenLastCalledWith(diagramSketch.diagram);
    expect(status(fixture)).toBe('Diagram source copied');

    rightClick(host.querySelectorAll('.page-tile')[1]);
    expect(offeredLabels()).not.toContain('Copy diagram source');
  });

  it('says so when the diagram source could not be copied', async () => {
    const fake = new FakeBoards();
    const writeText = vi.fn().mockRejectedValue(new Error('denied'));
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const { fixture } = render(fake, 'shop', withSketches(diagramSketch));

    rightClick((fixture.nativeElement as HTMLElement).querySelector('.page-tile'));
    await choose('Copy diagram source');
    fixture.detectChanges();

    expect(status(fixture)).toBe('Could not copy the diagram source');
  });

  it('deletes another board from its menu behind a confirm, and stays on the open one', async () => {
    const fake = new FakeBoards();
    fake.others = [summary('other', 'Other')];
    const { fixture, router } = render(fake, 'shop');
    const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);

    rightClick(boardLink(fixture, 'Other'));
    await choose('Delete board…');
    fixture.detectChanges();
    expect(
      (fixture.nativeElement as HTMLElement).querySelector('[role="alertdialog"]')?.textContent,
    ).toContain('Delete Other?');
    button(fixture, 'Delete board').click();
    fixture.detectChanges();

    expect(fake.removedBoards).toEqual(['other']);
    expect(navigate).not.toHaveBeenCalled();
    expect(status(fixture)).toBe('Other deleted');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('New board name');
  });

  it('offers no delete for a board in the list while one of its cards runs', () => {
    const fake = new FakeBoards();
    const busy = summary('other', 'Other');
    fake.others = [{ ...busy, counts: { ...busy.counts, running: 1 } }];
    const { fixture } = render(fake, 'shop');

    rightClick(boardLink(fixture, 'Other'));

    expect(offeredLabels()).toEqual(['Open', 'Edit board']);
  });

  it('still deletes the open board from its settings form and leaves for the list', () => {
    const fake = new FakeBoards();
    const { fixture, router } = render(fake, 'shop');
    const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);

    button(fixture, 'Edit board').click();
    fixture.detectChanges();
    button(fixture, 'Delete board…').click();
    fixture.detectChanges();
    button(fixture, 'Delete board').click();
    fixture.detectChanges();

    expect(fake.removedBoards).toEqual(['shop']);
    expect(navigate).toHaveBeenCalledWith(['/boards']);
    expect(
      (fixture.nativeElement as HTMLElement).querySelector('fauve-board-settings-form'),
    ).toBeNull();
  });

  it('leaves the deleted board route if the store already cleared the board', async () => {
    const { fixture, router, facade } = render(new FakeBoards(), 'shop');
    const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    rightClick(boardLink(fixture, 'Shop'));
    await choose('Delete board…');
    facade.open(null);
    fixture.detectChanges();
    button(fixture, 'Delete board').click();
    expect(navigate).toHaveBeenCalledWith(['/boards']);
  });

  it('leaves for the board list once the open board is deleted from its menu', async () => {
    const fake = new FakeBoards();
    const { fixture, router } = render(fake, 'shop');
    const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);

    rightClick(boardLink(fixture, 'Shop'));
    expect(offeredLabels()).toEqual(['Edit board', 'Delete board…']);
    await choose('Delete board…');
    fixture.detectChanges();
    button(fixture, 'Delete board').click();

    expect(fake.removedBoards).toEqual(['shop']);
    expect(navigate).toHaveBeenCalledWith(['/boards']);
  });

  it('offers a sketch with a diagram its pad, its chat, and its diagram source, and the fold', async () => {
    const fake = new FakeBoards();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const { fixture, router } = render(fake, 'shop', withSketches(diagramSketch));
    const navigateByUrl = vi.spyOn(router, 'navigateByUrl').mockResolvedValue(true);

    rightClick((fixture.nativeElement as HTMLElement).querySelector('.page-tile'));
    expect(offeredLabels()).toEqual([
      'Open sketch',
      'Open in chat',
      'Copy diagram source',
      'Delete sketch…',
      'Hide sketches',
    ]);

    await choose('Copy diagram source');
    fixture.detectChanges();
    expect(writeText).toHaveBeenCalledWith(diagramSketch.diagram);
    expect(status(fixture)).toBe('Diagram source copied');

    await choose('Open in chat');
    expect(TestBed.inject(BotsFacade).selectBot).toHaveBeenCalledWith(builder);
    expect(navigateByUrl).toHaveBeenCalledWith('/');
  });

  it('offers a sketch of the strip its own choices: its pad, and its delete behind a confirm', async () => {
    const fake = new FakeBoards();
    const sketches = withSketches(sketch('Plain'), diagramSketch);
    const removed: string[] = [];
    Object.assign(sketches, {
      remove: (id: string) => {
        removed.push(id);
        sketches.listed = sketches.listed.filter((entry) => entry.id !== id);
        return of(undefined);
      },
    });
    const { fixture } = render(fake, 'shop', sketches);
    const host = fixture.nativeElement as HTMLElement;

    rightClick(host.querySelector('.page-tile'));
    expect(offeredLabels()).toEqual(['Open sketch', 'Delete sketch…', 'Hide sketches']);

    await choose('Delete sketch…');
    fixture.detectChanges();
    expect(text(fixture)).toContain('Delete Plain?');
    expect(removed).toEqual([]);
    button(fixture, 'Delete sketch').click();
    fixture.detectChanges();
    expect(removed).toEqual(['Plain']);
    expect(status(fixture)).toBe('Plain deleted');

    rightClick(host.querySelector('.page-tile'));
    await choose('Open sketch');
    fixture.detectChanges();
    expect(host.querySelector('fauve-sketch-dialog')).not.toBeNull();
  });

  it('offers folded sketches to be shown again', () => {
    const fake = new FakeBoards();
    const { fixture } = render(fake, 'shop', withSketches(diagramSketch));
    button(fixture, 'Hide').click();
    fixture.detectChanges();

    rightClick((fixture.nativeElement as HTMLElement).querySelector('.notes'));

    expect(offeredLabels()).toEqual(['Show sketches']);
  });
});

const photo = {
  id: '00000000-0000-4000-8000-0000000000aa',
  token: 'a'.repeat(32),
  name: 'wall.png',
  mime: 'image/png',
  size: 2048,
};

function phone(fake: FakeBoards): ComponentFixture<BoardsPage> {
  const { fixture } = render(fake, 'shop');
  TestBed.inject(SidebarState).phone.set(true);
  fixture.detectChanges();
  return fixture;
}

describe('BoardsPage card files and phone layout', () => {
  it('shows a thumbnail and a clip count on a card with files', () => {
    const fake = new FakeBoards();
    const pdf = {
      ...photo,
      id: '00000000-0000-4000-8000-0000000000bb',
      name: 'a.pdf',
      mime: 'application/pdf',
    };
    fake.current = board([card('Logo', { attachments: [photo, pdf] })]);
    const { fixture } = render(fake, 'shop');
    const tile = cardButton(fixture, 'Logo');
    expect(tile.querySelectorAll('.thumbs img')).toHaveLength(1);
    expect(tile.querySelector('.thumbs img')?.getAttribute('src')).toBe(
      `http://gateway.test/v1/attachments/${photo.id}?token=${photo.token}`,
    );
    expect(tile.querySelector('.clip')?.textContent).toContain('2 attachments');
  });

  it('shows one column at a time on a phone, with a tab and a count for each', () => {
    const fake = new FakeBoards();
    fake.current = board([card('Plan', { column: 'backlog' }), card('Ship')]);
    const fixture = phone(fake);
    const host = fixture.nativeElement as HTMLElement;
    const tabs = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    expect(tabs.map((tab) => tab.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
      'Backlog 1',
      'Blocked 0',
      'To do 1',
      'Running 0',
      'Review 0',
      'Done 0',
      'Failed 0',
    ]);
    expect(host.querySelector('.columns')).toBeNull();
    expect(tabs[0]?.getAttribute('aria-selected')).toBe('true');
    const panel = host.querySelector('[role="tabpanel"]');
    expect(panel?.textContent).toContain('Plan');
    expect(panel?.textContent).not.toContain('Ship');
    expect(host.querySelectorAll('button.add-card')).toHaveLength(1);
    expect(host.querySelector('header.head button.add-card')).not.toBeNull();
    expect(panel?.querySelector('button.add-card')).toBeNull();

    tabs[2]?.click();
    fixture.detectChanges();
    expect(host.querySelector('[role="tabpanel"]')?.textContent).toContain('Ship');
    expect(host.querySelectorAll('button.add-card')).toHaveLength(1);
    expect(host.querySelector('[role="tabpanel"] button.add-card')).toBeNull();

    tabs[2]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    fixture.detectChanges();
    expect(host.querySelectorAll('[role="tab"]')[3]?.getAttribute('aria-selected')).toBe('true');
  });

  it('moves a card from its Move to menu on a phone', () => {
    const fake = new FakeBoards();
    fake.current = board([card('Plan', { column: 'backlog' })]);
    const fixture = phone(fake);
    const host = fixture.nativeElement as HTMLElement;
    const opener = host.querySelector<HTMLButtonElement>('.move-button');
    expect(opener?.getAttribute('aria-label')).toBe('Move Plan to');
    opener?.click();
    fixture.detectChanges();
    expect(opener?.getAttribute('aria-expanded')).toBe('true');
    const items = [...host.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
    expect(items.map((item) => item.textContent?.trim())).toEqual([
      'Blocked',
      'To do',
      'Review',
      'Done',
      'Failed',
    ]);
    items[1]?.click();
    fixture.detectChanges();
    expect(fake.moves).toEqual([{ column: 'todo', position: 0 }]);
    expect(host.querySelector('[role="menu"]')).toBeNull();
  });

  it('puts Add a card once in the board header, as a button next to Run ready cards', () => {
    const fake = new FakeBoards();
    fake.current = board([card('Plan', { column: 'backlog' }), card('Ship')]);
    const { fixture } = render(fake, 'shop');
    const host = fixture.nativeElement as HTMLElement;
    expect(host.querySelectorAll('button.add-card')).toHaveLength(1);
    const add = host.querySelector('header.head button.add-card');
    expect(add?.textContent?.trim()).toBe('Add a card');
    expect(add?.getAttribute('aria-haspopup')).toBe('dialog');
    expect(add?.nextElementSibling?.textContent?.trim()).toBe('Run ready cards');
    expect(host.querySelector('form.add')).toBeNull();
    expect(host.querySelector('input[aria-label="New card title"]')).toBeNull();
    expect(host.querySelector('section.column button.add-card')).toBeNull();
  });

  it("starts a new card on the board's default golem", () => {
    const fake = new FakeBoards();
    fake.current = { ...board([]), defaultGolemId: builder };
    const { fixture } = render(fake, 'shop');
    const host = fixture.nativeElement as HTMLElement;
    button(fixture, 'Add a card').click();
    fixture.detectChanges();
    const dialog = host.querySelector('fauve-board-card-dialog [role="dialog"]');
    const title = dialog?.querySelector<HTMLInputElement>('form.edit input');
    if (title === null || title === undefined) {
      throw new Error('no title field');
    }
    title.value = 'Write the release notes';
    title.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    button(fixture, 'Add card').click();
    fixture.detectChanges();
    expect(fake.createRequests[0]?.golemId).toBe(builder);
  });

  it('offers the default golem in Edit board on a phone', () => {
    const fake = new FakeBoards();
    fake.current = { ...board([]), defaultGolemId: builder };
    const fixture = phone(fake);
    button(fixture, 'Edit board').click();
    fixture.detectChanges();
    const field = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>(
      'fauve-board-settings-form input[aria-label="Default agent"]',
    );
    expect(field?.value).toBe('Builder');
  });

  it('opens the card dialog empty, and adds the card with every field it was given', async () => {
    const fake = new FakeBoards();
    fake.current = board([card('Plan', { column: 'backlog' })]);
    const { fixture } = render(fake, 'shop');
    const host = fixture.nativeElement as HTMLElement;
    button(fixture, 'Add a card').click();
    fixture.detectChanges();

    const dialog = host.querySelector('fauve-board-card-dialog [role="dialog"]');
    expect(dialog?.querySelector('h2')?.textContent?.trim()).toBe('New card');
    expect(dialog?.querySelector('section.run')).toBeNull();
    expect(dialog?.textContent).not.toContain('Archive');
    expect(dialog?.textContent).not.toContain('Delete…');
    expect(dialog?.querySelector('section.sketches')).toBeNull();
    expect(dialog?.querySelector('section.channel')).toBeNull();
    expect(button(fixture, 'Add card').disabled).toBe(true);

    const title = dialog?.querySelector<HTMLInputElement>('form.edit input');
    const task = dialog?.querySelector<HTMLTextAreaElement>('form.edit textarea');
    if (title === null || title === undefined || task === null || task === undefined) {
      throw new Error('no title or task field');
    }
    title.value = 'Call the plumber';
    title.dispatchEvent(new Event('input'));
    task.value = 'Ask for a quote before Friday.';
    task.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    const picker = dialog?.querySelector<HTMLInputElement>('input[type="file"]:not([accept])');
    const file = new File(['quote'], 'quote.pdf', { type: 'application/pdf' });
    Object.defineProperty(picker, 'files', { value: [file], configurable: true });
    picker?.dispatchEvent(new Event('change'));
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(dialog?.querySelector('.file')?.textContent).toContain('quote.pdf');
    });
    pickOption(fixture, 'Agent', 'Builder');
    pickOption(fixture, 'Priority', 'High');
    pickOption(fixture, 'Column', 'To do');
    button(fixture, 'Choose cards…').click();
    fixture.detectChanges();
    host.querySelector<HTMLInputElement>('fauve-waits-for-picker input[type="checkbox"]')?.click();
    [...host.querySelectorAll<HTMLButtonElement>('fauve-waits-for-picker button')]
      .find((entry) => entry.textContent?.trim() === 'Apply')
      ?.click();
    fixture.detectChanges();
    expect(dialog?.querySelector('.waits .wait-title')?.textContent?.trim()).toBe('Plan');

    const tag = dialog?.querySelector<HTMLInputElement>('fauve-tag-tray input');
    if (tag === null || tag === undefined) {
      throw new Error('no tag field');
    }
    tag.value = 'waiting';
    tag.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    button(fixture, 'Add card').click();
    fixture.detectChanges();
    expect(fake.createRequests).toEqual([
      {
        title: 'Call the plumber',
        description: 'Ask for a quote before Friday.',
        column: 'todo',
        priority: 'high',
        tags: ['waiting'],
        golemId: builder,
        dependsOn: ['Plan'],
      },
    ]);
    expect(fake.attached).toEqual([{ cardId: 'fresh', name: 'quote.pdf' }]);
    expect(host.querySelector('fauve-board-card-dialog')).toBeNull();
    expect(status(fixture)).toBe('Call the plumber added');
    expect(document.activeElement?.textContent?.trim()).toBe('Add a card');
  });

  it('adds nothing when the new card dialog is closed', () => {
    const fake = new FakeBoards();
    const { fixture } = render(fake, 'shop');
    const host = fixture.nativeElement as HTMLElement;
    button(fixture, 'Add a card').click();
    fixture.detectChanges();
    host.querySelector<HTMLButtonElement>('button[aria-label="Close card"]')?.click();
    fixture.detectChanges();
    expect(host.querySelector('fauve-board-card-dialog')).toBeNull();
    expect(fake.createdCards).toEqual([]);
  });

  it('starts a new card in the column a phone shows, when a card can start there', () => {
    const fake = new FakeBoards();
    fake.current = board([card('Plan', { column: 'backlog' }), card('Ship')]);
    const fixture = phone(fake);
    const host = fixture.nativeElement as HTMLElement;
    host.querySelector<HTMLButtonElement>('#column-tab-todo')?.click();
    fixture.detectChanges();
    button(fixture, 'Add a card').click();
    fixture.detectChanges();
    const column = host.querySelector('[role="combobox"][aria-label="Column"]');
    expect(column?.textContent).toContain('To do');
    const title = host.querySelector<HTMLInputElement>('fauve-board-card-dialog form.edit input');
    if (title === null) {
      throw new Error('no title field');
    }
    title.value = 'Fix the sink';
    title.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    button(fixture, 'Add card').click();
    fixture.detectChanges();
    expect(fake.createRequests[0]?.column).toBe('todo');

    for (const closed of ['done', 'blocked']) {
      host.querySelector<HTMLButtonElement>(`#column-tab-${closed}`)?.click();
      fixture.detectChanges();
      button(fixture, 'Add a card').click();
      fixture.detectChanges();
      expect(host.querySelector('[role="combobox"][aria-label="Column"]')?.textContent).toContain(
        'Backlog',
      );
      host.querySelector<HTMLButtonElement>('button[aria-label="Close card"]')?.click();
      fixture.detectChanges();
    }
  });

  it('adds a card with a screenshot pasted in its dialog', async () => {
    const fake = new FakeBoards();
    const { fixture } = render(fake, 'shop');
    const host = fixture.nativeElement as HTMLElement;
    button(fixture, 'Add a card').click();
    fixture.detectChanges();
    const field = host.querySelector<HTMLInputElement>('fauve-board-card-dialog form.edit input');
    if (field === null) {
      throw new Error('no title field');
    }
    const event = new Event('paste', { bubbles: true, cancelable: true });
    const shot = new File(['png'], '', { type: 'image/png' });
    Object.defineProperty(event, 'clipboardData', {
      value: {
        items: [{ kind: 'file', type: shot.type, getAsFile: () => shot }],
        files: [shot],
        getData: () => '',
      },
    });
    field.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(host.querySelector('fauve-board-card-dialog .file .name')?.textContent).toMatch(
        /^pasted-image-\d{8}-\d{6}\.png$/,
      );
    });
    field.value = 'Fix the sink';
    field.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    button(fixture, 'Add card').click();
    fixture.detectChanges();
    expect(fake.createdCards).toEqual(['Fix the sink']);
    expect(fake.attached).toEqual([
      { cardId: 'fresh', name: expect.stringMatching(/^pasted-image-.*\.png$/) as string },
    ]);
  });
});

describe('BoardsPage projects (ADR 0201)', () => {
  afterEach(() => {
    localStorage.removeItem(projectFocusKey);
    TestBed.resetTestingModule();
  });

  it('opens the project channel from the board header', () => {
    const fake = new FakeBoards();
    fake.current = { ...board([card('Plan', { golemId: builder })]), golemIds: [builder] };
    const { fixture, router } = render(fake, 'shop');
    const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    button(fixture, 'Channel').click();
    expect(fake.channelOpens).toEqual(['shop']);
    expect(navigate).toHaveBeenCalledWith(['/channels', 'channel-of-shop']);
  });

  it('keeps the Channel button off while the project has no golem and no channel', () => {
    const fake = new FakeBoards();
    const { fixture } = render(fake, 'shop');
    expect(button(fixture, 'Channel').disabled).toBe(true);
  });

  it('lists only the boards in focus', () => {
    localStorage.removeItem(projectFocusKey);
    const fake = new FakeBoards();
    fake.others = [{ ...board([]), id: 'crm', name: 'CRM', scope: 'work' }];
    const { fixture } = render(fake, null);
    const names = () =>
      [...(fixture.nativeElement as HTMLElement).querySelectorAll('nav ul a .name')].map((entry) =>
        entry.textContent?.trim(),
      );
    expect(names()).toEqual(['Shop', 'CRM Work']);
    TestBed.inject(ProjectFocusState).set({ scope: 'work', boardIds: [] });
    fixture.detectChanges();
    expect(names()).toEqual(['CRM Work']);
    TestBed.inject(ProjectFocusState).set({ scope: 'personal', boardIds: ['crm'] });
    fixture.detectChanges();
    expect(text(fixture)).toContain('No project in focus.');
  });

  it('opens a project of the constellation in a panel with its active cards and its channel', () => {
    const fake = new FakeBoards();
    fake.current = {
      ...board([card('Ship', { column: 'running' }), card('Old', { column: 'done' })]),
      golemIds: [builder],
      counts: { backlog: 0, todo: 0, running: 1, review: 0, done: 1, failed: 0 },
      blockedCount: 0,
    };
    const { fixture, router } = render(fake, null);
    const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    const host = fixture.nativeElement as HTMLElement;
    host.querySelector('g.node.project')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    fixture.detectChanges();
    const panel = host.querySelector('aside.peek');
    expect(panel?.textContent).toContain('Ship');
    expect(panel?.textContent).not.toContain('Old');
    button(fixture, 'Open channel').click();
    expect(navigate).toHaveBeenCalledWith(['/channels', 'channel-of-shop']);
    button(fixture, '×').click();
    fixture.detectChanges();
    expect(host.querySelector('aside.peek')).toBeNull();
  });

  it('opens the chat of a golem picked in the constellation', () => {
    const fake = new FakeBoards();
    fake.current = { ...board([]), golemIds: [builder] };
    const { fixture, router } = render(fake, null);
    const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    (fixture.nativeElement as HTMLElement)
      .querySelector('g.node.golem')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(TestBed.inject(BotsFacade).selectBot).toHaveBeenCalledWith(builder);
    expect(navigate).toHaveBeenCalledWith(['/']);
  });
});

describe('BoardsPage beside the companion', () => {
  function beside(fake: FakeBoards, boardId: string | null): ReturnType<typeof render> {
    TestBed.configureTestingModule({ providers: [PlaceStage] });
    return render(fake, boardId);
  }
  const said = (): string | undefined => TestBed.inject(PlaceStage).talk()?.line;
  const golemsAtWork = (): FakeBoards => {
    const fake = new FakeBoards();
    fake.current = {
      ...board([]),
      description: 'The new shop',
      golemIds: [builder, 'gone'],
      counts: { backlog: 1, todo: 0, running: 1, review: 1, done: 1, failed: 0 },
      blockedCount: 0,
    };
    return fake;
  };

  it('lays the projects out as tiles, and lets the golem say what waits', () => {
    const { fixture } = beside(golemsAtWork(), null);
    const host = fixture.nativeElement as HTMLElement;
    expect(host.classList).toContain('staged');
    expect(host.querySelector('aside, #fauve-side-panel, fauve-side-panel-toggle')).toBeNull();
    const tile = host.querySelector('fauve-board-shelf a.tile');
    expect(tile?.getAttribute('href')).toBe('/boards/shop');
    expect(tile?.textContent).toContain('The new shop');
    expect(tile?.textContent).toContain('1 of 4 done · 1 at work · 1 to review');
    expect(tile?.querySelectorAll('.meter i')).toHaveLength(4);
    expect(tile?.querySelectorAll('fauve-golem-portrait')).toHaveLength(1);
    expect(said()).toBe('One card at work and one card for you to review.');
    tile?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    expect(offered.length).toBeGreaterThan(0);
  });

  it('starts a board from its name, and refuses an empty one', () => {
    const fake = golemsAtWork();
    const { fixture, router } = beside(fake, null);
    const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    const host = fixture.nativeElement as HTMLElement;
    const field = host.querySelector<HTMLInputElement>('fauve-board-shelf input');
    if (field === null) throw new Error('no field');
    expect(button(fixture, 'Add').disabled).toBe(true);
    host.querySelector('fauve-board-shelf form')?.dispatchEvent(new Event('submit'));
    expect(fake.created).toEqual([]);
    field.value = ' Garden ';
    field.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    button(fixture, 'Add').click();
    fixture.detectChanges();
    button(fixture, 'Create board').click();
    expect(fake.created.map((request) => request.name)).toEqual(['Garden']);
    expect(navigate).toHaveBeenCalledWith(['/boards', 'new']);
  });

  it('keeps the constellation one step away', () => {
    const { fixture } = beside(golemsAtWork(), null);
    const host = fixture.nativeElement as HTMLElement;
    button(fixture, 'Constellation').click();
    fixture.detectChanges();
    expect(host.querySelector('fauve-constellation')).not.toBeNull();
    button(fixture, 'Back to the boards').click();
    fixture.detectChanges();
    expect(host.querySelector('fauve-constellation')).toBeNull();
    expect(host.querySelector('fauve-board-shelf')).not.toBeNull();
  });

  it('opens one board with a way back to the others', () => {
    const fake = new FakeBoards();
    fake.current = board([card('Ship', { column: 'review' })]);
    const { fixture } = beside(fake, 'shop');
    const host = fixture.nativeElement as HTMLElement;
    expect(host.querySelector('a.to-shelf')?.getAttribute('href')).toBe('/boards');
    expect(host.querySelector('fauve-board-shelf')).toBeNull();
    expect(said()).toBe('0 of 1 done, one card for you to review.');
  });
});

describe('BoardsPage tags', () => {
  function tagged(): Board {
    return board([
      card('Voice', { column: 'backlog', tags: ['ready'] }),
      card('Widget', { column: 'backlog', position: 1, tags: ['frozen', 'design'] }),
      card('Export', { tags: ['Ready'] }),
      card('Signing', { column: 'blocked' }),
    ]);
  }

  function within(fixture: ComponentFixture<BoardsPage>, selector: string): HTMLElement[] {
    return [...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>(selector)];
  }

  function words(elements: readonly HTMLElement[]): string[] {
    return elements.map((entry) => entry.textContent?.replace(/\s+/g, ' ').trim() ?? '');
  }

  function light(fixture: ComponentFixture<BoardsPage>, tag: string): HTMLElement {
    const found = within(fixture, '[aria-label="Filter by tag"] button').find((entry) =>
      entry.textContent?.toLowerCase().includes(tag),
    );
    if (found === undefined) {
      throw new Error(`No light ${tag}`);
    }
    return found;
  }

  function choice(fixture: ComponentFixture<BoardsPage>, tag: string): HTMLElement {
    const found = within(fixture, 'fauve-tag-tray [role="option"]').find(
      (entry) => entry.querySelector('fauve-tag-sigil')?.textContent?.trim() === tag,
    );
    if (found === undefined) {
      throw new Error(`No tag ${tag}`);
    }
    return found;
  }

  function sigils(fixture: ComponentFixture<BoardsPage>, title: string): string[] {
    return words([...cardButton(fixture, title).querySelectorAll<HTMLElement>('fauve-tag-sigil')]);
  }

  it('keeps only selected tags when closing a card with other edits', () => {
    const fake = new FakeBoards();
    fake.current = tagged();
    const { fixture } = render(fake, 'shop');
    cardButton(fixture, 'Voice').click();
    fixture.detectChanges();
    const title = within(fixture, 'form.edit input')[0];
    if (!(title instanceof HTMLInputElement)) {
      throw new Error('No card title');
    }
    title.value = 'Draft';
    title.dispatchEvent(new Event('input'));
    choice(fixture, 'waiting').click();
    fixture.detectChanges();
    within(fixture, '[aria-label="Close card"]')[0]?.click();
    fixture.detectChanges();

    expect(fake.updates).toEqual([{ cardId: 'Voice', patch: { tags: ['ready', 'waiting'] } }]);
    expect(sigils(fixture, 'Voice')).toEqual(['ready', 'waiting']);
  });

  it('clears the last tag on backdrop dismissal and reports a refused change', () => {
    const fake = new FakeBoards();
    fake.current = tagged();
    const { fixture } = render(fake, 'shop');
    for (const tag of ['ready', 'idea']) {
      cardButton(fixture, 'Voice').click();
      fixture.detectChanges();
      choice(fixture, tag).click();
      fixture.detectChanges();
      within(fixture, 'fauve-board-card-dialog .backdrop')[0]?.click();
      fixture.detectChanges();
      expect(within(fixture, 'fauve-board-card-dialog')).toEqual([]);
      expect(sigils(fixture, 'Voice')).toEqual([]);
      fake.refuseUpdate = true;
    }
    expect(fake.updates).toEqual([
      { cardId: 'Voice', patch: { tags: [] } },
      { cardId: 'Voice', patch: { tags: ['idea'] } },
    ]);
    expect(words(within(fixture, '[role="alert"]'))).toEqual([
      'The card is running; stop it first Dismiss',
    ]);
  });

  it('does not send reverted tags or send them again after Save', () => {
    const fake = new FakeBoards();
    fake.current = tagged();
    const { fixture } = render(fake, 'shop');
    for (const save of [false, true]) {
      cardButton(fixture, 'Voice').click();
      fixture.detectChanges();
      choice(fixture, 'idea').click();
      fixture.detectChanges();
      if (save) {
        button(fixture, 'Save').click();
      } else {
        choice(fixture, 'idea').click();
      }
      within(fixture, '[aria-label="Close card"]')[0]?.click();
      fixture.detectChanges();
    }
    expect(fake.updates).toHaveLength(1);
    expect(fake.updates[0]?.patch.tags).toEqual(['ready', 'idea']);
  });

  it('tags a card from its menu at once, offering the tags of the board', async () => {
    const fake = new FakeBoards();
    fake.current = tagged();
    const { fixture } = render(fake, 'shop');
    cardButton(fixture, 'Signing').focus();

    rightClick(cardButton(fixture, 'Signing'));
    await choose('Tags…');
    fixture.detectChanges();
    expect(within(fixture, 'fauve-tag-picker [role="dialog"]')[0]?.textContent).toContain(
      'Signing',
    );
    expect(words(within(fixture, 'fauve-tag-picker fauve-tag-sigil'))).toEqual([
      'ready',
      'waiting',
      'frozen',
      'idea',
      'bug',
      'design',
    ]);
    choice(fixture, 'waiting').click();
    fixture.detectChanges();

    expect(fake.updates).toEqual([{ cardId: 'Signing', patch: { tags: ['waiting'] } }]);
    expect(sigils(fixture, 'Signing')).toEqual(['waiting']);
    expect(status(fixture)).toBe('Signing tagged waiting');
    button(fixture, 'Done').click();
    fixture.detectChanges();
    expect(within(fixture, 'fauve-tag-picker')).toEqual([]);
    expect(document.activeElement?.textContent).toContain('Signing');
  });

  it('takes back a tag that the gateway refuses, and says why beside the card', async () => {
    const fake = new FakeBoards();
    fake.current = tagged();
    fake.refuseUpdate = true;
    const { fixture } = render(fake, 'shop');
    rightClick(cardButton(fixture, 'Signing'));
    await choose('Tags…');
    fixture.detectChanges();
    choice(fixture, 'bug').click();
    fixture.detectChanges();

    expect(sigils(fixture, 'Signing')).toEqual([]);
    expect(choice(fixture, 'bug').getAttribute('aria-selected')).toBe('false');
    expect(words(within(fixture, '[role="alert"]'))).toEqual([
      'The card is running; stop it first',
    ]);
    button(fixture, 'Done').click();
    fixture.detectChanges();
    expect(within(fixture, '[role="alert"]')).toEqual([]);
  });

  it('puts a tag out and lights it again with Enter, though no other card has it', async () => {
    const fake = new FakeBoards();
    fake.current = board([
      card('Voice', { tags: ['design'] }),
      card('Widget', { tags: ['phone'] }),
    ]);
    const { fixture } = render(fake, 'shop');
    rightClick(cardButton(fixture, 'Voice'));
    await choose('Tags…');
    fixture.detectChanges();
    const field = within(fixture, 'fauve-tag-picker input')[0];
    const press = (key: string): void => {
      field?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      fixture.detectChanges();
    };
    for (let step = 0; step < 6; step += 1) {
      press('ArrowDown');
    }
    press('Enter');
    expect(sigils(fixture, 'Voice')).toEqual([]);
    press('Enter');
    expect(sigils(fixture, 'Voice')).toEqual(['design']);
  });

  it('closes the tags of a card that leaves the board, and does not open them again', async () => {
    const fake = new FakeBoards();
    fake.current = tagged();
    const { fixture, facade } = render(fake, 'shop');
    rightClick(cardButton(fixture, 'Signing'));
    await choose('Tags…');
    fixture.detectChanges();
    const all = fake.current;
    fake.current = { ...all, cards: all.cards.filter(({ id }) => id !== 'Signing') };
    facade.open('shop');
    fixture.detectChanges();
    expect(within(fixture, 'fauve-tag-picker')).toEqual([]);
    expect(status(fixture)).toBe('The card left the board');
    expect(document.activeElement).toBe(button(fixture, 'Add a card'));

    fake.current = all;
    facade.open('shop');
    fixture.detectChanges();
    expect(within(fixture, 'fauve-tag-picker')).toEqual([]);
  });

  it('keeps the card in the light while it is tagged, whatever the filter', async () => {
    const fake = new FakeBoards();
    fake.current = tagged();
    const { fixture } = render(fake, 'shop');
    light(fixture, 'design').click();
    fixture.detectChanges();
    expect(cardButton(fixture, 'Signing').classList.contains('unlit')).toBe(true);
    rightClick(cardButton(fixture, 'Signing'));
    await choose('Tags…');
    fixture.detectChanges();
    expect(cardButton(fixture, 'Signing').classList.contains('unlit')).toBe(false);
  });

  it('sends the ready cards of the backlog to the end of To do', () => {
    const fake = new FakeBoards();
    fake.current = board([
      card('Voice', { column: 'backlog', tags: ['ready'] }),
      card('Widget', { column: 'backlog', position: 1, tags: ['ready', 'frozen'] }),
      card('Search', { column: 'backlog', position: 2, tags: ['bug', 'Ready'] }),
      card('Export'),
    ]);
    const { fixture } = render(fake, 'shop');
    button(fixture, '2 ready for To do').click();
    fixture.detectChanges();

    expect(fake.moves).toEqual([
      { column: 'todo', position: 1 },
      { column: 'todo', position: 2 },
    ]);
    expect(words(within(fixture, '.column.todo .card-title'))).toEqual([
      'Export',
      'Voice',
      'Search',
    ]);
    expect(words(within(fixture, '.column.backlog .card-title'))).toEqual(['Widget']);
    expect(status(fixture)).toBe('2 ready cards moved to To do');
    expect(within(fixture, '.send')).toEqual([]);
    expect(document.activeElement?.textContent).toContain('Backlog');
  });

  it('sends the other ready cards when one is refused, and says how many went', () => {
    const fake = new FakeBoards();
    fake.current = board([
      card('Voice', { column: 'backlog', tags: ['ready'] }),
      card('Search', { column: 'backlog', position: 1, tags: ['ready'] }),
    ]);
    fake.refuseMove = 'Voice';
    const { fixture } = render(fake, 'shop');
    button(fixture, '2 ready for To do').click();
    fixture.detectChanges();

    expect(words(within(fixture, '.column.todo .card-title'))).toEqual(['Search']);
    expect(words(within(fixture, '.column.backlog .card-title'))).toEqual(['Voice']);
    expect(status(fixture)).toBe('1 of 2 ready cards moved to To do');
    expect(within(fixture, '.error')[0]?.textContent).toContain(
      'The card is running; stop it first',
    );
    expect(words(within(fixture, '.send'))).toEqual(['1 ready for To do']);
  });

  it('lights the cards of one tag and leaves the others in their place, in the dark', () => {
    const fake = new FakeBoards();
    fake.current = tagged();
    const { fixture } = render(fake, 'shop');
    expect(
      within(fixture, '[aria-label="Filter by tag"] button').map((entry) => entry.ariaLabel),
    ).toEqual(['ready, 2 cards', 'frozen, 1 card', 'design, 1 card']);

    light(fixture, 'ready').click();
    fixture.detectChanges();

    expect(light(fixture, 'ready').getAttribute('aria-pressed')).toBe('true');
    expect(status(fixture)).toBe('2 cards tagged ready');
    expect(within(fixture, 'button.card')).toHaveLength(4);
    expect(words(within(fixture, 'button.card.unlit .card-title'))).toEqual(['Widget', 'Signing']);

    light(fixture, 'ready').click();
    fixture.detectChanges();
    expect(within(fixture, 'button.card.unlit')).toEqual([]);
    expect(status(fixture)).toBe('Every card shown');
  });

  it('shows no filter on a board with no tag', () => {
    const fake = new FakeBoards();
    fake.current = board([card('Schema')]);
    const { fixture } = render(fake, 'shop');
    expect(within(fixture, '[aria-label="Filter by tag"]')).toEqual([]);
  });

  it('lights every card again once the last card with the called tag loses it', () => {
    const fake = new FakeBoards();
    fake.current = tagged();
    const { fixture, facade } = render(fake, 'shop');
    light(fixture, 'design').click();
    fixture.detectChanges();
    expect(within(fixture, 'button.card.unlit')).toHaveLength(3);

    facade.saveCard('Widget', { tags: [] });
    fixture.detectChanges();

    expect(within(fixture, 'button.card.unlit')).toEqual([]);
  });

  it('tags a card from its Tags button on a phone, and lists only the cards of a lit tag', () => {
    const fake = new FakeBoards();
    fake.current = tagged();
    const fixture = phone(fake);
    const opener = within(fixture, '.tag-button')[0];
    expect(opener?.getAttribute('aria-label')).toBe('Tags of Voice');
    opener?.click();
    fixture.detectChanges();
    choice(fixture, 'ready').click();
    fixture.detectChanges();
    button(fixture, 'Done').click();
    fixture.detectChanges();
    expect(fake.updates).toEqual([{ cardId: 'Voice', patch: { tags: [] } }]);
    expect(status(fixture)).toBe('Voice has no tag');

    light(fixture, 'frozen').click();
    fixture.detectChanges();
    expect(words(within(fixture, '#phone-column .card-title'))).toEqual(['Widget']);
    expect(words(within(fixture, '[role="tab"]')).slice(0, 3)).toEqual([
      'Backlog 1',
      'Blocked 0',
      'To do 0',
    ]);
    within(fixture, '#column-tab-todo')[0]?.click();
    fixture.detectChanges();
    expect(within(fixture, '#phone-column')[0]?.textContent).toContain(
      'No card with this tag in To do.',
    );
  });

  it('gives the keyboard to the column once a card on a phone leaves the light', () => {
    const fake = new FakeBoards();
    fake.current = tagged();
    const fixture = phone(fake);
    light(fixture, 'ready').click();
    fixture.detectChanges();
    const opener = within(fixture, '.tag-button')[0];
    opener?.focus();
    opener?.click();
    fixture.detectChanges();
    choice(fixture, 'ready').click();
    fixture.detectChanges();
    button(fixture, 'Done').click();
    fixture.detectChanges();
    expect(words(within(fixture, '#phone-column .card-title'))).toEqual([]);
    expect(document.activeElement?.id).toBe('column-tab-backlog');
  });
});
