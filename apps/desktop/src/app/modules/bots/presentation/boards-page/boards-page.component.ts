import { locale, translate } from '@/core/i18n';
import { ScreenHistory } from '@/core/screen-history';
import { CdkDrag, CdkDragDrop, CdkDropList, CdkDropListGroup } from '@angular/cdk/drag-drop';
import { CdkScrollable } from '@angular/cdk/scrolling';
import { DOCUMENT, NgTemplateOutlet } from '@angular/common';
import { BoardCoderWizard } from '@/modules/bots/presentation/board-settings-form/board-coder-wizard.component';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
  viewChildren,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, NavigationEnd, Router, RouterLink } from '@angular/router';
import {
  activeColumns,
  boardNameMaxLength,
  cardTagKey,
  newCardColumns,
  projectColor,
  ownerColumns,
  type BoardCard,
  type BoardColumn,
  type BoardSummary,
  type BoardCoderDefaults,
  type Bot,
  type CardActivity,
  type CardActivityKind,
  type ChatMessage,
  type SketchSummary,
} from '@fauve/shared';
import { filter, map, startWith, type Observable } from 'rxjs';
import { copyText } from '@/context-menu/clipboard';
import { ContextMenu, type ContextMenuItem } from '@/context-menu/context-menu';
import { BoardsFacade } from '@/modules/bots/application/facades/boards.facade';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { CompanionFacade } from '@/modules/bots/application/facades/companion.facade';
import { ChannelsFacade } from '@/modules/bots/application/facades/channels.facade';
import { SketchesFacade } from '@/modules/bots/application/facades/sketches.facade';
import {
  boardChoices,
  cardChoices,
  columnChoices,
  sketchChoices,
  type BoardAction,
  type CardAction,
  type ColumnAction,
  type MenuChoice,
  type SketchAction,
} from '@/modules/bots/core/rules/board-menu';
import {
  activityLabels,
  columnLabels,
  dayBounds,
  newCardDraft,
  readyForTodo,
  todayValue,
  trackViews,
  waitingFor,
  waveLabels,
} from '@/modules/bots/core/rules/board-view';
import { filterArchive } from '@/modules/bots/core/rules/archive-search';
import { boardTags, hasTag, tagLook } from '@/modules/bots/core/rules/card-tags';
import { nameKey } from '@/modules/bots/core/rules/name-key';
import { PlaceStage, boardTalk, boardsTalk } from '@/modules/bots/core/rules/places';
import { SidebarState } from '@/modules/bots/core/rules/sidebar-state';
import { messageTime } from '@/modules/bots/core/rules/row-time';
import { sketchesIn, type SketchView } from '@/modules/bots/core/rules/sketch-view';
import { channelsProviders } from '@/modules/bots/channels.providers';
import { sketchesProviders } from '@/modules/bots/sketches.providers';
import { ArchivedCardDialog } from '@/modules/bots/presentation/archived-card-dialog/archived-card-dialog.component';
import {
  BoardCardDialog,
  type CardCreate,
  type CardMove,
} from '@/modules/bots/presentation/board-card-dialog/board-card-dialog.component';
import { BoardStone } from '@/modules/bots/presentation/board-stone/board-stone.component';
import { TagLights } from '@/modules/bots/presentation/card-tags/tag-lights.component';
import { TagPicker } from '@/modules/bots/presentation/card-tags/tag-picker.component';
import { TagSigil } from '@/modules/bots/presentation/card-tags/tag-sigil.component';
import { BoardSettingsForm } from '@/modules/bots/presentation/board-settings-form/board-settings-form.component';
import { BoardPullRequests } from '@/modules/bots/presentation/board-pull-requests/board-pull-requests.component';
import { ConfirmDialog } from '@/modules/bots/presentation/confirm-dialog/confirm-dialog.component';
import { inputValue } from '@/modules/bots/presentation/input-value';
import { LongPressDrag } from '@/modules/bots/presentation/long-press-drag.directive';
import { SketchEditor } from '@/modules/bots/presentation/sketch-editor/sketch-editor.component';
import { HomeViewState, InHome } from '@/modules/bots/core/rules/home-view';
import { ProjectFocusState, focusedBoards } from '@/modules/bots/core/rules/project-focus';
import { ConstellationView } from '@/modules/bots/presentation/constellation/constellation.component';
import { BoardShelf } from '@/modules/bots/presentation/places/board-shelf.component';
import { ProjectFocusPicker } from '@/modules/bots/presentation/project-focus/project-focus.component';
import { ProjectPanel } from '@/modules/bots/presentation/project-panel/project-panel.component';
import {
  SidePanelGrid,
  SidePanelResize,
  SidePanelToggle,
} from '@/modules/bots/presentation/side-panel/side-panel';
import { WorkspaceSwitch } from '@/modules/bots/presentation/workspace-switch/workspace-switch.component';

type PendingDelete = {
  readonly heading: string;
  readonly body: string;
  readonly confirmLabel: string;
  readonly boardId: string | null;
  readonly opener: HTMLElement | null;
  readonly run: () => void;
};

@Component({
  selector: 'fauve-boards-page',
  imports: [
    RouterLink,
    NgTemplateOutlet,
    CdkDropListGroup,
    CdkDropList,
    CdkDrag,
    CdkScrollable,
    LongPressDrag,
    BoardStone,
    TagLights,
    TagPicker,
    TagSigil,
    BoardCardDialog,
    ArchivedCardDialog,
    BoardSettingsForm,
    BoardCoderWizard,
    BoardShelf,
    ConfirmDialog,
    BoardPullRequests,
    SketchEditor,
    WorkspaceSwitch,
    ProjectFocusPicker,
    ConstellationView,
    ProjectPanel,
    SidePanelGrid,
    SidePanelResize,
    SidePanelToggle,
  ],
  providers: [BoardsFacade, sketchesProviders(), channelsProviders()],
  templateUrl: './boards-page.component.html',
  styleUrls: [
    './boards-page.component.css',
    './boards-page.head.css',
    './boards-page.views.css',
    './boards-page.lanes.css',
    './boards-page.cards.css',
    './boards-page.phone.css',
    './boards-page.staged.css',
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.staged]': 'staged !== null' },
})
export class BoardsPage {
  protected readonly tr = translate;

  protected readonly inHome = inject(InHome);
  protected readonly staged = inject(PlaceStage, { optional: true });
  /** The constellation, in place of the boards laid out one by one. */
  protected readonly sky = signal(false);
  protected readonly homeView = inject(HomeViewState);
  private readonly companion = inject(CompanionFacade, { optional: true });
  protected readonly facade = inject(BoardsFacade);
  private readonly bots = inject(BotsFacade);
  private readonly sketches = inject(SketchesFacade);
  protected readonly channels = inject(ChannelsFacade);
  private readonly router = inject(Router);
  private readonly screens = inject(ScreenHistory);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly route = inject(ActivatedRoute);
  private readonly routedBoardId = toSignal(
    this.router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      startWith(null),
      map(() => this.route.firstChild?.snapshot?.paramMap.get('boardId') ?? null),
    ),
    { initialValue: null },
  );
  private readonly contextMenu = inject(ContextMenu);
  private readonly document = inject(DOCUMENT);
  protected readonly sidebar = inject(SidebarState);
  private readonly newBoardField = viewChild<ElementRef<HTMLInputElement>>('newBoard');
  private readonly addCardButton = viewChild<ElementRef<HTMLButtonElement>>('addCard');

  private readonly focus = inject(ProjectFocusState);
  protected readonly shownBoards = computed(() =>
    focusedBoards(this.facade.boards(), this.focus.focus()),
  );
  protected readonly peekId = signal<string | null>(null);
  protected readonly peekCards = computed(() => {
    const board = this.facade.peeked();
    if (board === null || board.id !== this.peekId()) {
      return null;
    }
    const active: readonly string[] = activeColumns;
    return board.cards.filter((card) => active.includes(card.column));
  });
  protected readonly peekSummary = computed(
    () => this.facade.boards().find((board) => board.id === this.peekId()) ?? null,
  );
  protected readonly nameMaxLength = boardNameMaxLength;
  protected readonly draftBoard = signal('');
  protected readonly newCard = signal<BoardCard | null>(null);
  protected readonly phoneColumn = signal<BoardColumn>('backlog');
  protected readonly moveMenu = signal<string | null>(null);
  protected readonly boardTags = computed(() => boardTags(this.facade.board()?.cards ?? []));
  protected readonly usedTags = computed(() => this.boardTags().map(({ tag }) => tag));
  private readonly calledTag = signal<string | null>(null);
  /** The key of the tag whose cards stay in the light, while a card still has it. */
  protected readonly litTag = computed(() => {
    const called = this.calledTag();
    return called !== null && hasTag(this.usedTags(), called) ? called : null;
  });
  protected readonly tagging = signal<string | null>(null);
  protected readonly tagged = computed(
    () => this.facade.board()?.cards.find((card) => card.id === this.tagging()) ?? null,
  );
  private readonly stones = viewChildren(BoardStone);
  protected readonly taggedStone = computed(
    () => this.stones().find((stone) => stone.card().id === this.tagging())?.element ?? null,
  );
  protected readonly readyLook = tagLook('ready');
  protected readonly readyCards = computed(() => readyForTodo(this.facade.columns()));
  protected readonly tracks = computed(() => trackViews(this.facade.columns()));
  /** One column shows at a time on a phone, so a card out of the light would only be in the way. */
  protected readonly phoneColumns = computed(() =>
    this.facade
      .columns()
      .map((column) => ({ ...column, cards: column.cards.filter((card) => this.inLight(card)) })),
  );
  protected readonly phoneView = computed(
    () => this.phoneColumns().find((column) => column.column === this.phoneColumn()) ?? null,
  );
  protected readonly editing = signal(false);
  protected readonly view = signal<'board' | 'archive' | 'journal'>('board');
  protected readonly journalDay = signal(todayValue());
  protected readonly archiveQuery = signal('');
  protected readonly shownArchive = computed(() =>
    filterArchive(
      this.facade.archived(),
      this.archiveQuery(),
      (golemId) => this.golemsById().get(golemId)?.name ?? null,
    ),
  );
  protected readonly archiveCount = computed(() => {
    const all = this.facade.archived().length;
    const shown = this.shownArchive().length;
    const noun = all === 1 ? translate('archived card') : translate('archived cards');
    return shown === all ? `${all} ${noun}` : `${shown} of ${all} ${noun}`;
  });
  protected readonly archivedOpen = signal<string | null>(null);
  protected readonly archivedCard = computed(() => {
    const id = this.archivedOpen();
    return id === null ? null : (this.facade.archived().find((card) => card.id === id) ?? null);
  });
  protected readonly activityLabels = activityLabels;
  protected readonly golems = computed(() => this.bots.bots());
  protected readonly golemsById = computed(
    () => new Map(this.golems().map((golem) => [golem.id, golem])),
  );
  protected readonly waves = computed(() => waveLabels(this.facade.board()?.cards ?? []));
  protected readonly waits = computed(() => {
    const cards = this.facade.board()?.cards ?? [];
    return new Map(cards.map((card) => [card.id, waitingFor(cards, card)]));
  });
  protected readonly announcement = signal('');
  protected readonly messageCard = (cardId: string, content: string): Observable<ChatMessage> =>
    this.facade.messageCard(cardId, content);
  protected readonly boardSketches = computed(() => {
    const board = this.facade.board();
    return board === null ? [] : sketchesIn(this.sketches.sketches(), board.id);
  });
  protected readonly cardSketches = computed(() => {
    const card = this.facade.selectedCard();
    return card === null ? [] : this.boardSketches().filter((sketch) => sketch.cardId === card.id);
  });
  protected readonly notesOpen = signal(true);
  protected readonly sketchPad = signal<{
    readonly id: string | null;
    readonly view: SketchView;
    readonly boardId: string | null;
    readonly cardId: string | null;
  } | null>(null);
  private returnCardId: string | null = null;
  protected readonly pendingDelete = signal<PendingDelete | null>(null);
  private readonly openBoardId = computed(() => this.facade.board()?.id ?? null);

  constructor() {
    effect(() => {
      const board = this.facade.board();
      const id = this.routedBoardId();
      this.staged?.talk.set(
        board !== null && board.id === id
          ? boardTalk(board)
          : id === null && this.facade.listed()
            ? boardsTalk(this.facade.boards())
            : null,
      );
    });
    effect(() => {
      if (this.archivedOpen() !== null && this.archivedCard() === null) {
        untracked(() => this.archivedOpen.set(null));
      }
    });
    effect(() => {
      if (this.tagging() !== null && this.tagged() === null) {
        untracked(() => {
          this.closeTags();
          this.announcement.set(translate('The card left the board'));
        });
      }
    });
    effect(() => {
      const card = this.facade.selectedCard();
      untracked(() => this.channels.watchCard(card?.boardId ?? null, card?.id ?? null));
    });
    let readFor: string | null = null;
    effect(() => {
      const card = this.facade.selectedCard();
      const board = this.facade.board();
      if (card === null || board === null || card.id === readFor) {
        return;
      }
      const onBoard = new Set(board.cards.map((entry) => entry.id));
      if (card.dependsOn.some((id) => !onBoard.has(id))) {
        readFor = card.id;
        untracked(() => this.facade.loadArchive());
      }
    });
    const query = toSignal(this.route.queryParamMap, { initialValue: null });
    this.facade.loadList();
    if (this.bots.bots().length === 0) {
      this.bots.loadBots();
    }
    effect(() => {
      const id = this.routedBoardId();
      untracked(() => {
        this.view.set('board');
        this.calledTag.set(null);
        this.tagging.set(null);
        this.archiveQuery.set('');
        this.archivedOpen.set(null);
        this.facade.open(id);
      });
    });
    effect(() => {
      const params = query();
      if (params === null) {
        return;
      }
      const cardId = params.get('cardId');
      if (cardId !== null) {
        const board = this.facade.board();
        if (board && board.id === this.routedBoardId() && !this.facade.loading()) {
          if (board.cards.some((card) => card.id === cardId)) {
            this.facade.selectCard(cardId);
          } else {
            this.announcement.set(translate('This card is no longer on the board.'));
          }
          void this.router.navigate(['/boards', board.id], { replaceUrl: true });
        }
        return;
      }
      const title = params.get('card');
      if (title === null) {
        return;
      }
      const project = params.get('project');
      untracked(() => this.revealCard(project, title));
    });
    this.sketches.load();
    effect(() => {
      const open = this.openBoardId();
      untracked(() => {
        const pending = this.pendingDelete();
        if (pending !== null && pending.boardId !== null && pending.boardId !== open) {
          this.pendingDelete.set(null);
        }
      });
    });
    effect(() => {
      const wanted = this.boardSketches().map((sketch) => sketch.screenshotId);
      untracked(() => this.sketches.wantPictures(wanted));
    });
  }

  private revealCard(project: string | null, title: string): void {
    const boards = this.facade.boards();
    if (project !== null) {
      const target = boards.find((entry) => nameKey(entry.name) === nameKey(project));
      if (target === undefined) {
        if (boards.length > 0) {
          this.announcement.set(translate('No board is named {0}.', project));
        }
        return;
      }
      if (this.facade.board()?.id !== target.id) {
        void this.router.navigate(['/boards', target.id], {
          queryParams: { card: title },
          replaceUrl: true,
        });
        return;
      }
    }
    const board = this.facade.board();
    if (board === null) {
      return;
    }
    const card = board.cards.find((entry) => nameKey(entry.title) === nameKey(title));
    if (card === undefined) {
      this.announcement.set(translate('No card is named {0} in {1}.', title, board.name));
    } else {
      this.facade.selectCard(card.id);
    }
    void this.router.navigate(['/boards', board.id], { replaceUrl: true });
  }

  protected boardColor(board: BoardSummary): string {
    return projectColor(board);
  }

  protected peekProject(boardId: string | null): void {
    this.peekId.set(boardId);
    this.facade.peek(boardId);
  }

  private comeTo(botId: string): void {
    if (this.companion?.greets(botId) !== true) {
      this.bots.selectBot(botId);
      this.homeView.select('golems');
    }
  }

  protected openGolem(golemId: string): void {
    this.comeTo(golemId);
    void this.router.navigate(['/']);
  }

  protected openProjectChannel(boardId: string): void {
    this.facade.openProjectChannel(boardId, (channelId) => {
      void this.router.navigate(['/channels', channelId]);
    });
  }

  protected showView(view: 'board' | 'archive' | 'journal'): void {
    this.view.set(view);
    this.archivedOpen.set(null);
    if (view === 'archive') {
      this.facade.loadArchive();
    } else if (view === 'journal') {
      this.loadJournal();
    }
  }

  protected onJournalDay(event: Event): void {
    this.journalDay.set(inputValue(event));
    this.loadJournal();
  }

  protected loadJournal(): void {
    const bounds = dayBounds(this.journalDay());
    if (bounds !== null) {
      this.facade.loadJournal(bounds.from, bounds.to);
    }
  }

  protected activityLabel(kind: CardActivityKind): string {
    return activityLabels[kind];
  }

  protected onArchiveQuery(event: Event): void {
    this.archiveQuery.set(inputValue(event));
  }

  protected clearArchiveQuery(event: Event): void {
    if (this.archiveQuery().length > 0) {
      event.preventDefault();
      this.archiveQuery.set('');
    }
  }

  protected openArchived(card: BoardCard): void {
    this.archivedOpen.set(card.id);
  }

  protected archivedGolem(card: BoardCard): string {
    if (card.golemId === null) {
      return translate('No agent');
    }
    return this.golemsById().get(card.golemId)?.name ?? translate('Deleted agent');
  }

  protected archivedTime(card: BoardCard): string {
    return card.archivedAt === null ? '' : new Date(card.archivedAt).toLocaleString(locale());
  }

  protected activityTime(event: CardActivity): string {
    return new Date(event.createdAt).toLocaleTimeString(locale(), {
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  protected onDraftBoard(event: Event): void {
    this.draftBoard.set(inputValue(event));
  }

  protected createBoard(event: Event): void {
    event.preventDefault();
    const name = this.draftBoard().trim();
    if (name.length > 0) {
      this.addBoard(name);
    }
  }

  protected readonly pendingBoard = signal('');
  protected addBoard(name: string): void {
    this.pendingBoard.set(name);
  }
  protected finishBoard(
    defaults: BoardCoderDefaults | null,
    golemId: string,
    autoRun: boolean,
  ): void {
    this.facade.createBoard(
      {
        name: this.pendingBoard(),
        ...(defaults ? { coderDefaults: defaults } : {}),
        ...(golemId ? { defaultGolemId: golemId } : {}),
        ...(autoRun ? { autoRun } : {}),
      },
      (board) => {
        this.pendingBoard.set('');
        this.draftBoard.set('');
        void this.router.navigate(['/boards', board.id]);
      },
    );
  }

  protected openNewCard(): void {
    const board = this.facade.board();
    if (board === null) {
      return;
    }
    const shown = this.phoneColumn();
    const column = this.sidebar.phone()
      ? (newCardColumns.find((entry) => entry === shown) ?? 'backlog')
      : 'backlog';
    this.facade.selectCard(null);
    this.newCard.set({ ...newCardDraft(board.id, column), golemId: board.defaultGolemId ?? null });
  }

  protected closeNewCard(): void {
    this.newCard.set(null);
  }

  protected createCard(created: CardCreate): void {
    this.facade.addCard(created.request, created.add);
    this.announcement.set(`${created.request.title.trim()} added`);
    this.newCard.set(null);
    this.addCardButton()?.nativeElement.focus();
  }

  protected golemOf(card: BoardCard): Bot | null {
    return card.golemId === null ? null : (this.golemsById().get(card.golemId) ?? null);
  }

  /** The card being tagged stays in the light, or it would go away under the hand of the owner. */
  protected inLight(card: BoardCard): boolean {
    const lit = this.litTag();
    return lit === null || card.id === this.tagging() || hasTag(card.tags, lit);
  }

  protected lightTag(key: string | null): void {
    this.calledTag.set(key);
    const lit = this.boardTags().find(({ tag }) => cardTagKey(tag) === key);
    this.announcement.set(
      lit === undefined
        ? translate('Every card shown')
        : `${lit.cards} ${lit.cards === 1 ? 'card' : 'cards'} tagged ${lit.tag}`,
    );
  }

  protected openTags(card: BoardCard): void {
    this.facade.dismissError();
    this.tagging.set(card.id);
  }

  protected closeTags(): void {
    this.facade.dismissError();
    this.tagging.set(null);
    afterNextRender(() => this.keepFocus(), { injector: this.injector });
  }

  /** The card can go with its buttons. The keyboard then takes the column's tab, or Add a card. */
  private keepFocus(): void {
    if (this.document.activeElement === this.document.body) {
      const tab = this.document.getElementById(`column-tab-${this.phoneColumn()}`);
      (tab ?? this.addCardButton()?.nativeElement)?.focus();
    }
  }

  protected saveTags(card: BoardCard, tags: readonly string[]): void {
    this.facade.tagCard(card.id, tags, (saved) =>
      this.announcement.set(
        saved.length === 0
          ? translate('{0} has no tag', card.title)
          : `${card.title} tagged ${saved.join(', ')}`,
      ),
    );
  }

  /** The button goes with the last ready card, so the keyboard stays on the lane it was in. */
  protected sendReadyCards(): void {
    const cards = this.readyCards();
    this.document.querySelector<HTMLElement>('.column.backlog h3, .tab.backlog')?.focus();
    this.facade.sendToTodo(
      cards.map((card) => card.id),
      (moved) => {
        const sent = moved === cards.length ? `${moved}` : `${moved} of ${cards.length}`;
        this.announcement.set(
          translate('{0} ready {1} moved to To do', sent, cards.length === 1 ? 'card' : 'cards'),
        );
      },
    );
  }

  protected columnLabel(column: BoardColumn): string {
    return columnLabels[column];
  }

  protected moveTargets(card: BoardCard): BoardColumn[] {
    return ownerColumns.filter((column) => column !== card.column);
  }

  protected toggleMoveMenu(cardId: string): void {
    const opening = this.moveMenu() !== cardId;
    this.moveMenu.set(opening ? cardId : null);
    if (opening) {
      queueMicrotask(() =>
        this.document
          .querySelector<HTMLElement>('.move-menu [role="menuitem"]')
          ?.focus({ preventScroll: true }),
      );
    }
  }

  protected moveTo(card: BoardCard, column: BoardColumn): void {
    this.moveMenu.set(null);
    const cards = this.facade.board()?.cards ?? [];
    const end = cards.filter((entry) => entry.column === column).length;
    this.move(card, { column, position: end });
  }

  protected onMoveMenuKey(event: KeyboardEvent, card: BoardCard): void {
    if (this.moveMenu() !== card.id) {
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      this.moveMenu.set(null);
      this.document.getElementById(`move-${card.id}`)?.focus();
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') {
      return;
    }
    event.preventDefault();
    const items = [...this.document.querySelectorAll<HTMLElement>('.move-menu [role="menuitem"]')];
    const at = items.indexOf(this.document.activeElement as HTMLElement);
    const next = (at + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    items[next]?.focus();
  }

  protected onSwitchKey(event: KeyboardEvent): void {
    const order = this.facade.columns().map((column) => column.column);
    const at = order.indexOf(this.phoneColumn());
    const step =
      event.key === 'ArrowRight'
        ? 1
        : event.key === 'ArrowLeft'
          ? -1
          : event.key === 'Home'
            ? -at
            : 0;
    const target =
      event.key === 'End' ? order.at(-1) : order[(at + step + order.length) % order.length];
    if ((step === 0 && event.key !== 'End') || target === undefined) {
      return;
    }
    event.preventDefault();
    this.phoneColumn.set(target);
    this.document.getElementById(`column-tab-${target}`)?.focus();
  }

  protected drop(event: CdkDragDrop<BoardColumn, BoardColumn, BoardCard>): void {
    this.facade.moveCard(event.item.data.id, event.container.data, event.currentIndex);
  }

  protected move(card: BoardCard, move: CardMove): void {
    this.facade.moveCard(
      card.id,
      move.column,
      move.position,
      () =>
        this.announcement.set(
          translate(
            '{0} moved to {1}, position {2}',
            card.title,
            columnLabels[move.column],
            move.position + 1,
          ),
        ),
      move.reason,
    );
  }

  protected archive(card: BoardCard): void {
    this.facade.archiveCard(card.id);
    this.announcement.set(`${card.title} archived`);
  }

  protected restore(card: BoardCard): void {
    this.facade.restoreCard(card.id);
    this.announcement.set(translate('{0} restored to the board', card.title));
  }

  protected newSketch(): void {
    const board = this.facade.board();
    if (board !== null) {
      this.sketchPad.set({ id: null, view: 'sketch', boardId: board.id, cardId: null });
    }
  }

  protected openSketch(sketchId: string): void {
    this.sketchPad.set({ id: sketchId, view: 'sketch', boardId: null, cardId: null });
  }

  protected openDiagram(sketchId: string): void {
    this.sketchPad.set({ id: sketchId, view: 'diagram', boardId: null, cardId: null });
  }

  protected sketchFromCard(card: BoardCard, sketchId: string | null): void {
    this.returnCardId = card.id;
    this.facade.selectCard(null);
    this.sketchPad.set({
      id: sketchId,
      view: 'sketch',
      boardId: card.boardId,
      cardId: card.id,
    });
  }

  protected closeSketch(said: string | null): void {
    this.sketchPad.set(null);
    if (said !== null) {
      this.announcement.set(said);
    }
    if (this.returnCardId !== null) {
      this.facade.selectCard(this.returnCardId);
      this.returnCardId = null;
    }
  }

  protected toggleNotes(): void {
    this.notesOpen.update((open) => !open);
  }

  protected sketchPicture(sketch: SketchSummary): string | null {
    const url = sketch.screenshotId === null ? '' : this.sketches.pictures()[sketch.screenshotId];
    return url === undefined || url.length === 0 ? null : url;
  }

  protected sketchWhen(sketch: SketchSummary): string {
    return messageTime(sketch.updatedAt, new Date());
  }

  protected openChannel(channelId: string): void {
    void this.router.navigate(['/channels', channelId]);
  }

  protected startChannel(card: BoardCard): void {
    this.channels.startFromCard(
      card.boardId,
      card.id,
      (channel) => this.openChannel(channel.id),
      (problem) => this.announcement.set(problem),
    );
  }

  protected openChat(golemId: string): void {
    this.comeTo(golemId);
    void this.router.navigateByUrl('/');
  }

  protected deleteBoard(): void {
    this.editing.set(false);
    this.facade.deleteBoard(() => void this.router.navigate(['/boards']));
  }

  protected readonly closeSettings = (): void => this.editing.set(false);

  protected toggleEditing(): void {
    this.editing.update((open) => !open);
  }

  protected cardMenu(event: MouseEvent, card: BoardCard): void {
    const board = this.facade.board();
    const opener = openerOf(event);
    this.offer(event, cardChoices(board?.cards ?? [], card, board?.requirePrMerge), (action) =>
      this.actOnCard(card, action, opener),
    );
  }

  protected columnMenu(event: MouseEvent, column: BoardColumn): void {
    const cards = this.facade.board()?.cards ?? [];
    this.offer(event, columnChoices(column, cards), (action) => this.actOnColumn(column, action));
  }

  protected boardMenu(event: MouseEvent, entry: BoardSummary): void {
    const isOpen = this.facade.board()?.id === entry.id;
    const hasRunningCard = entry.counts.running > 0 || (isOpen && this.facade.running());
    const opener = openerOf(event);
    this.offer(event, boardChoices(isOpen, hasRunningCard), (action) =>
      this.actOnBoard(entry, action, opener),
    );
  }

  protected notesMenu(event: MouseEvent): void {
    this.sketchMenu(event, null);
  }

  protected sketchMenu(event: MouseEvent, sketch: SketchSummary | null): void {
    event.stopPropagation();
    const opener = openerOf(event);
    this.offer(event, sketchChoices(sketch, this.notesOpen()), (action) =>
      this.actOnSketch(sketch, action, opener),
    );
  }

  protected confirmDelete(pending: PendingDelete): void {
    this.pendingDelete.set(null);
    if (pending.opener?.isConnected === true) {
      pending.opener.focus();
    }
    pending.run();
  }

  protected async copyDiagram(sketch: SketchSummary): Promise<void> {
    let copied = true;
    try {
      await copyText(sketch.diagram);
    } catch {
      copied = false;
    }
    this.announcement.set(
      copied ? translate('Diagram source copied') : translate('Could not copy the diagram source'),
    );
  }

  private offer<Action>(
    event: MouseEvent,
    choices: readonly MenuChoice<Action>[],
    act: (action: Action) => void | Promise<void>,
  ): void {
    const items: ContextMenuItem[] = choices.map(({ label, action }) => ({
      label,
      run: () => act(action),
    }));
    this.contextMenu.offer(event, items);
  }

  private actOnCard(card: BoardCard, action: CardAction, opener: HTMLElement | null): void {
    switch (action.kind) {
      case 'open':
        this.facade.selectCard(card.id);
        return;
      case 'run':
        this.facade.runCard(card.id);
        return;
      case 'stop':
        this.facade.stopCard(card.id);
        return;
      case 'approve':
        this.facade.approve(card);
        return;
      case 'tags':
        this.openTags(card);
        return;
      case 'move': {
        const cards = this.facade.board()?.cards ?? [];
        const end = cards.filter((entry) => entry.column === action.column).length;
        this.move(card, { column: action.column, position: end });
        return;
      }
      case 'archive':
        this.facade.archiveCard(card.id, () => {
          this.announcement.set(`${card.title} archived`);
          this.focusAfterDelete(opener, this.addCardButton());
        });
        return;
      case 'delete':
        this.pendingDelete.set({
          heading: translate('Delete {0}?', card.title),
          body: translate('Cards that wait for it stop waiting. This cannot be undone.'),
          confirmLabel: translate('Delete card'),
          boardId: card.boardId,
          opener,
          run: () =>
            this.facade.removeCard(card.id, () => {
              this.announcement.set(`${card.title} deleted`);
              this.focusAfterDelete(opener, this.addCardButton());
            }),
        });
        return;
      default: {
        const unreachable: never = action;
        return unreachable;
      }
    }
  }

  private actOnColumn(column: BoardColumn, action: ColumnAction): void {
    switch (action) {
      case 'archiveAll': {
        const ids = (this.facade.board()?.cards ?? [])
          .filter((card) => card.column === column)
          .map((card) => card.id);
        this.facade.archiveCards(ids, (count) =>
          this.announcement.set(
            translate(
              '{0} {1} archived from {2}',
              count,
              count === 1 ? 'card' : 'cards',
              columnLabels[column],
            ),
          ),
        );
        return;
      }
      default: {
        const unreachable: never = action;
        return unreachable;
      }
    }
  }

  private actOnBoard(entry: BoardSummary, action: BoardAction, opener: HTMLElement | null): void {
    const isOpen = this.facade.board()?.id === entry.id;
    switch (action) {
      case 'open':
        void this.router.navigate(['/boards', entry.id]);
        return;
      case 'edit':
        this.editing.set(true);
        this.announcement.set(translate('Settings of {0} open', entry.name));
        if (!isOpen) {
          void this.router.navigate(['/boards', entry.id]);
        }
        return;
      case 'delete':
        this.pendingDelete.set({
          heading: translate('Delete {0}?', entry.name),
          body: translate(
            'Its cards go with it. The agents keep their chats. This cannot be undone.',
          ),
          confirmLabel: translate('Delete board'),
          boardId: null,
          opener,
          run: () =>
            this.facade.removeBoard(entry.id, () => {
              this.announcement.set(`${entry.name} deleted`);
              this.focusAfterDelete(opener, this.newBoardField());
              this.screens.navigateAfterClose(() => {
                if (this.destroyRef.destroyed || this.routedBoardId() !== entry.id) return;
                this.editing.set(false);
                void this.router.navigate(['/boards']);
              });
            }),
        });
        return;
      default: {
        const unreachable: never = action;
        return unreachable;
      }
    }
  }

  private actOnSketch(
    sketch: SketchSummary | null,
    action: SketchAction,
    opener: HTMLElement | null,
  ): void | Promise<void> {
    if (action === 'toggleNotes') {
      this.toggleNotes();
      return;
    }
    if (sketch === null) {
      return;
    }
    switch (action) {
      case 'open':
        this.openSketch(sketch.id);
        return;
      case 'chat':
        if (sketch.golemId !== null) {
          this.openChat(sketch.golemId);
        }
        return;
      case 'copyDiagram':
        return this.copyDiagram(sketch);
      case 'delete':
        this.pendingDelete.set({
          heading: translate('Delete {0}?', sketch.title),
          body: translate(
            'The page and its ink are deleted for good. A chat that was sent it keeps its picture.',
          ),
          confirmLabel: translate('Delete sketch'),
          boardId: sketch.boardId,
          opener,
          run: () =>
            this.sketches.remove(
              sketch.id,
              () => this.announcement.set(`${sketch.title} deleted`),
              (message) => this.announcement.set(message),
            ),
        });
        return;
      default: {
        const unreachable: never = action;
        return unreachable;
      }
    }
  }

  private focusAfterDelete(
    opener: HTMLElement | null,
    field: ElementRef<HTMLElement> | undefined,
  ): void {
    const active = this.document.activeElement;
    if (active === null || active === this.document.body || active === opener) {
      field?.nativeElement.focus();
    }
  }
}

function openerOf(event: MouseEvent): HTMLElement | null {
  return event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
}
