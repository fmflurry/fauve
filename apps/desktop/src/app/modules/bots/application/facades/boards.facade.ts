import { translate } from '@/core/i18n';
import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import type {
  Board,
  BoardCard,
  BoardColumn,
  BoardSummary,
  CardActivity,
  CardHistory,
  ChatMessage,
  CreateBoardRequest,
  CreateCardRequest,
  MoveCardRequest,
  UpdateBoardRequest,
  UpdateCardRequest,
} from '@fauve/shared';
import { syncToStore } from 'flurryx';
import {
  EMPTY,
  catchError,
  concat,
  defer,
  filter,
  last,
  map,
  mergeMap,
  of,
  throwError,
  toArray,
  type Observable,
} from 'rxjs';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';
import { BoardChanges } from '@/modules/bots/application/services/board-changes';
import { BoardsStore } from '@/modules/bots/application/store/boards.store';
import { BoardsUseCase } from '@/modules/bots/application/use-cases/boards.use-case';
import { awaitingMerge, columnViews, movedBoard } from '@/modules/bots/core/rules/board-view';
import { Untracked } from '@/modules/bots/application/store/untracked';

export type CardFileChanges = {
  readonly add: readonly File[];
  readonly remove: readonly string[];
};

const noFileChanges: CardFileChanges = { add: [], remove: [] };
const noBoards: BoardSummary[] = [];
const noCards: BoardCard[] = [];
const noActivity: CardActivity[] = [];

@Injectable()
export class BoardsFacade {
  readonly store = inject(BoardsStore);
  private readonly useCase = inject(BoardsUseCase);
  private readonly errorState = signal<string | null>(null);
  private readonly unlistedState = signal(false);
  private readonly creatingState = signal(false);
  private readonly mergeStatusState = signal<string | null>(null);
  private readonly mergePromptState = signal<{
    pullRequests: readonly string[];
    checkedOut: boolean | undefined;
    retry: () => void;
    message: string;
    merge: { label: string; start: () => void } | null;
    confirm: () => void;
  } | null>(null);
  readonly mergeStatus = this.mergeStatusState.asReadonly();
  readonly mergePrompt = this.mergePromptState.asReadonly();
  private readonly selectedCardState = signal<string | null>(null);
  /** The tags on their way to the gateway, by card. They show at once, and only while they wait. */
  private readonly sentTags = signal<ReadonlyMap<string, readonly string[]>>(new Map());
  private readonly destroyRef = inject(DestroyRef);
  private ticket = 0;
  private reads = 0;

  readonly boards = computed(() => this.store.get('BOARDS')().data ?? noBoards);
  readonly listed = computed(() => this.store.get('BOARDS')().data !== undefined);
  private readonly savedBoard = computed<Board | null>(
    () => this.store.get('BOARD')().data ?? null,
  );
  readonly board = computed<Board | null>(() => {
    const board = this.savedBoard();
    const sent = this.sentTags();
    if (board === null || sent.size === 0) {
      return board;
    }
    const cards = board.cards.map((card) => {
      const tags = sent.get(card.id);
      return tags === undefined ? card : { ...card, tags: [...tags] };
    });
    return { ...board, cards };
  });
  readonly archived = computed(() => this.store.get('ARCHIVE')().data ?? noCards);
  readonly peeked = computed<Board | null>(() => this.store.get('PEEK')().data ?? null);
  readonly journal = computed(() => this.store.get('JOURNAL')().data ?? noActivity);
  readonly journalLoading = computed(() => this.store.get('JOURNAL')().isLoading === true);
  readonly error = this.errorState.asReadonly();
  /** The list of boards could not be read, and none was read before. */
  readonly unlisted = this.unlistedState.asReadonly();
  readonly creating = this.creatingState.asReadonly();
  readonly loading = computed(() => this.store.get('BOARD')().isLoading === true);
  readonly columns = computed(() => columnViews(this.board()?.cards ?? []));
  readonly selectedCard = computed<BoardCard | null>(() => {
    const id = this.selectedCardState();
    return this.board()?.cards.find((card) => card.id === id) ?? null;
  });
  readonly running = computed(
    () => this.board()?.cards.some((card) => card.column === 'running') === true,
  );

  constructor() {
    this.store.clearAll();
    inject(BoardChanges)
      .changes.pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((boardId) => {
        const open = this.board()?.id ?? null;
        if (boardId === null || boardId === open) {
          this.refresh();
        } else {
          this.loadList();
        }
      });
  }

  @Untracked()
  loadList(): void {
    this.unlistedState.set(false);
    this.useCase
      .list()
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        catchError((error: unknown) => {
          this.unlistedState.set(!this.listed());
          this.fail(error, translate('Could not read the boards'));
          return EMPTY;
        }),
        syncToStore(this.store, 'BOARDS'),
      )
      .subscribe();
  }

  @Untracked()
  open(boardId: string | null): void {
    this.ticket += 1;
    this.mergeStatusState.set(null);
    this.mergePromptState.set(null);
    this.selectedCardState.set(null);
    this.errorState.set(null);
    this.store.update('ARCHIVE', { data: noCards });
    this.store.update('JOURNAL', { data: noActivity });
    if (boardId === null) {
      this.setBoard(undefined);
      return;
    }
    if (this.board()?.id !== boardId) {
      this.setBoard(undefined);
    }
    this.store.startLoading('BOARD');
    this.read(boardId);
  }

  selectCard(cardId: string | null): void {
    this.selectedCardState.set(cardId);
  }

  @Untracked()
  createBoard(request: CreateBoardRequest, opened: (board: Board) => void): void {
    if (this.creatingState()) return;
    this.creatingState.set(true);
    const settled = (): void => this.creatingState.set(false);
    this.run(
      this.useCase.create(request),
      (board) => {
        settled();
        this.loadList();
        opened(board);
      },
      { failed: settled },
    );
  }

  @Untracked()
  saveBoard(patch: UpdateBoardRequest, saved: () => void = () => undefined): void {
    this.withBoard((boardId) =>
      this.run(this.useCase.update(boardId, patch), (board) => {
        if (this.board()?.id === board.id) {
          this.setBoard(board);
          saved();
        }
        this.loadList();
      }),
    );
  }

  @Untracked()
  deleteBoard(deleted: () => void): void {
    this.withBoard((boardId) =>
      this.removeBoard(boardId, (wasOpen) => {
        if (wasOpen) {
          deleted();
        }
      }),
    );
  }

  @Untracked()
  removeBoard(boardId: string, removed: (wasOpen: boolean) => void): void {
    this.run(this.useCase.remove(boardId), () => {
      this.loadList();
      const wasOpen = this.board()?.id === boardId;
      if (wasOpen) {
        this.setBoard(undefined);
      }
      removed(wasOpen);
    });
  }

  @Untracked()
  addCard(request: CreateCardRequest, files: readonly File[] = []): void {
    const title = request.title.trim();
    if (title.length === 0) {
      return;
    }
    this.withBoard((boardId) =>
      this.run(
        this.useCase
          .createCard(boardId, { ...request, title })
          .pipe(
            mergeMap((card) => this.fileWrites(boardId, card.id, { add: files, remove: [] }, card)),
          ),
        () => this.refresh(),
        { failed: () => this.refresh(false) },
      ),
    );
  }

  @Untracked()
  saveCard(
    cardId: string,
    patch: UpdateCardRequest | null,
    files: CardFileChanges = noFileChanges,
  ): void {
    this.withBoard((boardId) => {
      const fields = patch === null ? [] : [this.useCase.updateCard(boardId, cardId, patch)];
      this.run(
        concat(...fields, this.fileWrites(boardId, cardId, files, null)).pipe(
          last(undefined, null),
        ),
        () => this.refresh(),
        { failed: () => this.refresh(false) },
      );
    });
  }

  @Untracked()
  tagCard(cardId: string, tags: readonly string[], saved: (tags: readonly string[]) => void): void {
    this.withBoard((boardId) => {
      const waiting = this.sentTags().has(cardId);
      this.sentTags.update((sent) => new Map(sent).set(cardId, tags));
      if (!waiting) {
        this.sendTags(boardId, cardId, tags, saved);
      }
    });
  }

  /** One request at a time for a card, so the last tags picked are the last ones written. */
  private sendTags(
    boardId: string,
    cardId: string,
    tags: readonly string[],
    saved: (tags: readonly string[]) => void,
  ): void {
    this.run(
      this.useCase.updateCard(boardId, cardId, { tags: [...tags] }),
      (card) => {
        const latest = this.sentTags().get(cardId) ?? tags;
        if (latest !== tags) {
          this.sendTags(boardId, cardId, latest, saved);
          return;
        }
        this.placeTags(card);
        this.dropSentTags(cardId);
        saved(tags);
        this.refresh();
      },
      {
        failed: () => {
          this.dropSentTags(cardId);
          this.refresh(false);
        },
      },
    );
  }

  private dropSentTags(cardId: string): void {
    this.sentTags.update((sent) => new Map([...sent].filter(([id]) => id !== cardId)));
  }

  private fileWrites(
    boardId: string,
    cardId: string,
    files: CardFileChanges,
    card: BoardCard | null,
  ): Observable<BoardCard | null> {
    return concat(
      ...files.remove.map((id) => this.useCase.detachFile(boardId, cardId, id)),
      ...files.add.map((file) => this.useCase.attachFile(boardId, cardId, file)),
    ).pipe(last(undefined, card));
  }

  @Untracked()
  moveCard(
    cardId: string,
    column: BoardColumn,
    position: number,
    landed: () => void = () => undefined,
    reason?: string,
  ): void {
    const board = this.savedBoard();
    if (board === null || column === 'running' || this.mergeStatus() || this.mergePrompt()) {
      return;
    }
    const card = board.cards.find((entry) => entry.id === cardId);
    if (column === 'done' && card && awaitingMerge(card, board.requirePrMerge)) {
      const { column: from, updatedAt, runCount, pullRequests } = card;
      if (from === 'running' || from === 'done' || !pullRequests) return;
      this.completeLinkedCard(
        card,
        position,
        { column: from, updatedAt, runCount, pullRequests },
        landed,
        reason,
      );
      return;
    }
    if (reason === undefined) this.setBoard(movedBoard(board, cardId, column, position));
    const moved = this.store.get('BOARD')();
    this.run(
      this.useCase.moveCard(board.id, cardId, { column, position, reason }),
      () => {
        landed();
        this.refresh();
      },
      {
        failed: () => {
          if (this.store.get('BOARD')() === moved) {
            this.setBoard(board);
          }
          this.refresh(false);
        },
      },
    );
  }

  /** Sends each card to the end of To do. A refused one stays, and the others still go. */
  @Untracked()
  sendToTodo(cardIds: readonly string[], landed: (moved: number) => void): void {
    const board = this.savedBoard();
    if (board === null || cardIds.length === 0 || this.mergeStatus() || this.mergePrompt()) {
      return;
    }
    const end = board.cards.filter((card) => card.column === 'todo').length;
    const moves = cardIds.map((cardId, index) => ({ cardId, position: end + index }));
    const sent = (taken: typeof moves): Board =>
      taken.reduce((next, move) => movedBoard(next, move.cardId, 'todo', move.position), board);
    this.setBoard(sent(moves));
    const moved = this.store.get('BOARD')();
    this.run(
      concat(
        ...moves.map(({ cardId, position }) =>
          defer(() => this.useCase.moveCard(board.id, cardId, { column: 'todo', position })).pipe(
            map(() => null),
            catchError((error: unknown) => of({ error })),
          ),
        ),
      ).pipe(toArray()),
      (answers) => {
        const refused = answers.filter((answer) => answer !== null);
        if (refused[0] !== undefined) {
          this.fail(refused[0].error, translate('A card could not move to To do'));
          if (this.store.get('BOARD')() === moved) {
            this.setBoard(sent(moves.filter((_, index) => answers[index] === null)));
          }
        }
        landed(cardIds.length - refused.length);
        this.refresh(refused.length === 0);
      },
    );
  }

  cancelMerge(): void {
    this.mergePromptState.set(null);
  }

  private completeLinkedCard(
    card: BoardCard,
    position: number,
    mergeCheck: NonNullable<MoveCardRequest['mergeCheck']>,
    landed: () => void,
    statusReason?: string,
  ): void {
    const ticket = this.ticket;
    this.errorState.set(null);
    this.mergePromptState.set(null);
    const single = mergeCheck.pullRequests.length === 1;
    this.mergeStatusState.set(
      mergeCheck.force
        ? translate('Moving card to Done…')
        : mergeCheck.merge
          ? translate('Merging pull request{0}…', single ? '' : 's')
          : translate('Checking pull requests…'),
    );
    this.useCase
      .moveCard(card.boardId, card.id, {
        column: 'done',
        position,
        mergeCheck,
        reason: statusReason,
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          if (ticket !== this.ticket) return;
          this.mergeStatusState.set(null);
          landed();
          this.refresh();
        },
        error: (error: unknown) => {
          if (ticket !== this.ticket) return;
          this.mergeStatusState.set(null);
          if (
            error instanceof GatewayRequestError &&
            (error.code === 'pr_unmerged' ||
              error.code === 'pr_unavailable' ||
              error.code === 'pr_merge_refused')
          ) {
            const submit = (force: boolean, merge?: true) =>
              this.completeLinkedCard(
                card,
                position,
                { ...mergeCheck, force, merge },
                landed,
                statusReason,
              );
            const unavailable = error.code === 'pr_unavailable';
            const reason = unavailable
              ? translate('We couldn’t verify the merge status with GitHub.')
              : single && error.code === 'pr_unmerged'
                ? translate('The pull request has not merged yet.')
                : error.message;
            this.mergePromptState.set({
              pullRequests: mergeCheck.pullRequests,
              checkedOut: card.checkedOut,
              message: translate(
                '{0} Moving “{1}” to Done now may start dependent work before the code is merged.',
                reason,
                card.title,
              ),
              merge:
                unavailable || (error.code === 'pr_merge_refused' && !mergeCheck.merge)
                  ? null
                  : {
                      label: translate('Merge PR{0} then move', single ? '' : 's'),
                      start: () => submit(false, true),
                    },
              confirm: () => submit(true),
              retry: () => submit(false),
            });
            return;
          }
          this.fail(error, translate('The card could not move to Done'));
          this.refresh(false);
        },
      });
  }

  @Untracked()
  approve(card: BoardCard): void {
    const done = this.board()?.cards.filter((entry) => entry.column === 'done').length ?? 0;
    this.moveCard(card.id, 'done', done);
  }

  @Untracked()
  removeCard(cardId: string, removed: () => void = () => undefined): void {
    this.withBoard((boardId) =>
      this.run(this.useCase.removeCard(boardId, cardId), () => {
        if (this.selectedCardState() === cardId) {
          this.selectedCardState.set(null);
        }
        removed();
        this.refresh();
      }),
    );
  }

  @Untracked()
  archiveCard(cardId: string, archived: () => void = () => undefined): void {
    this.withBoard((boardId) =>
      this.run(this.useCase.archiveCard(boardId, cardId), () => {
        if (this.selectedCardState() === cardId) {
          this.selectedCardState.set(null);
        }
        archived();
        this.refresh();
        this.loadArchive();
      }),
    );
  }

  @Untracked()
  archiveCards(cardIds: readonly string[], archived: (count: number) => void): void {
    if (cardIds.length === 0) {
      return;
    }
    this.withBoard((boardId) =>
      this.run(
        concat(
          ...cardIds.map((cardId) => defer(() => this.useCase.archiveCard(boardId, cardId))),
        ).pipe(last()),
        () => {
          if (cardIds.includes(this.selectedCardState() ?? '')) {
            this.selectedCardState.set(null);
          }
          archived(cardIds.length);
          this.refresh();
          this.loadArchive();
        },
        { failed: () => this.refresh(false) },
      ),
    );
  }

  @Untracked()
  restoreCard(cardId: string): void {
    this.withBoard((boardId) =>
      this.run(this.useCase.restoreCard(boardId, cardId), () => {
        this.refresh();
        this.loadArchive();
      }),
    );
  }

  @Untracked()
  loadArchive(): void {
    this.withBoard((boardId) =>
      this.useCase
        .archive(boardId)
        .pipe(
          takeUntilDestroyed(this.destroyRef),
          catchError((error: unknown) => {
            this.fail(error, translate('Could not read the archive'));
            return EMPTY;
          }),
          syncToStore(this.store, 'ARCHIVE'),
        )
        .subscribe(),
    );
  }

  @Untracked()
  loadJournal(from: string, to: string): void {
    this.store.startLoading('JOURNAL');
    this.useCase
      .activity(from, to)
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        catchError((error: unknown) => {
          this.store.stopLoading('JOURNAL');
          this.fail(error, translate('Could not read the board journal'));
          return EMPTY;
        }),
        syncToStore(this.store, 'JOURNAL'),
      )
      .subscribe();
  }

  @Untracked()
  runCard(cardId: string, feedback: string | null = null): void {
    this.withBoard((boardId) =>
      this.run(this.useCase.runCard(boardId, cardId, feedback), (card) => this.placeCard(card)),
    );
  }

  @Untracked()
  stopCard(cardId: string): void {
    this.withBoard((boardId) => this.run(this.useCase.stopCard(boardId, cardId), () => undefined));
  }

  cardHistory(card: BoardCard, before: string | null): Observable<CardHistory> {
    return this.useCase.cardHistory(card.boardId, card.id, before);
  }

  messageCard(cardId: string, content: string): Observable<ChatMessage> {
    const board = this.board();
    return board === null
      ? throwError(() => new GatewayRequestError('board_not_found', translate('No board is open')))
      : this.useCase.messageCard(board.id, cardId, content);
  }

  @Untracked()
  runReady(): void {
    this.withBoard((boardId) =>
      this.run(this.useCase.runReady(boardId), (started) => {
        if (started.length === 0) {
          this.errorState.set(
            translate('No card is ready: each needs an agent, To do, and its dependencies done'),
          );
        }
        this.refresh();
      }),
    );
  }

  @Untracked()
  peek(boardId: string | null): void {
    this.store.update('PEEK', { data: undefined });
    if (boardId === null) {
      return;
    }
    this.useCase
      .get(boardId)
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        catchError((error: unknown) => {
          this.fail(error, translate('Could not read the project'));
          return EMPTY;
        }),
        syncToStore(this.store, 'PEEK'),
      )
      .subscribe();
  }

  @Untracked()
  openProjectChannel(boardId: string, opened: (channelId: string) => void): void {
    this.run(this.useCase.openChannel(boardId), (channel) => {
      opened(channel.id);
      this.loadList();
    });
  }

  dismissError(): void {
    this.errorState.set(null);
  }

  private refresh(report = true): void {
    const board = this.board();
    if (board !== null) {
      this.read(board.id, report);
    }
    this.loadList();
  }

  private read(boardId: string, report = true): void {
    const ticket = this.ticket;
    const read = ++this.reads;
    const latest = (): boolean => ticket === this.ticket && read === this.reads;
    this.useCase
      .get(boardId)
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        catchError((error: unknown) => {
          if (latest()) {
            this.store.stopLoading('BOARD');
            if (report) {
              this.fail(error, translate('Could not read the board'));
            }
          }
          return EMPTY;
        }),
        filter(latest),
        syncToStore(this.store, 'BOARD'),
      )
      .subscribe();
  }

  private placeCard(card: BoardCard): void {
    const board = this.savedBoard();
    if (board !== null && board.id === card.boardId) {
      this.setBoard({
        ...board,
        cards: board.cards.map((entry) => (entry.id === card.id ? card : entry)),
      });
    }
  }

  /** Only the tags, for a card moved while they were on their way to stay where it is. */
  private placeTags({ id, tags, updatedAt }: BoardCard): void {
    const card = this.savedBoard()?.cards.find((entry) => entry.id === id);
    if (card !== undefined) {
      this.placeCard({ ...card, tags, updatedAt });
    }
  }

  private setBoard(board: Board | undefined): void {
    this.store.update('BOARD', { data: board });
  }

  private withBoard(work: (boardId: string) => void): void {
    const board = this.board();
    if (board !== null) {
      work(board.id);
    }
  }

  private run<T>(
    task: Observable<T>,
    done: (value: T) => void,
    handlers: { failed?: () => void } = {},
  ): void {
    this.errorState.set(null);
    task.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: done,
      error: (error: unknown) => {
        this.fail(error, translate('The change did not save'));
        handlers.failed?.();
      },
    });
  }

  private fail(error: unknown, fallback: string): void {
    this.errorState.set(
      error instanceof Error && error.message.length > 0 ? error.message : fallback,
    );
  }
}
