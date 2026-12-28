import { DestroyRef, Injectable, computed, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import type { BoardSummary } from '@fauve/shared';
import { CACHE_NO_TIMEOUT, Loading, SkipIfCached, syncToStore } from 'flurryx';
import { EMPTY, catchError } from 'rxjs';
import { SketchesFacade } from '@/modules/bots/application/facades/sketches.facade';
import { BoardChanges } from '@/modules/bots/application/services/board-changes';
import { TagsStore } from '@/modules/bots/application/store/tags.store';
import { BoardsUseCase } from '@/modules/bots/application/use-cases/boards.use-case';
import { Untracked } from '@/modules/bots/application/store/untracked';

const noBoards: readonly BoardSummary[] = [];

@Injectable()
export class TagsFacade {
  readonly store = inject(TagsStore);
  private readonly boardsUseCase = inject(BoardsUseCase);
  private readonly sketchesFacade = inject(SketchesFacade);
  private readonly destroyRef = inject(DestroyRef);
  private read = false;

  constructor() {
    this.store.clearAll();
    inject(BoardChanges)
      .changes.pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        if (this.read) {
          this.readBoards();
        }
      });
  }

  readonly boards = computed(() => this.store.get('BOARDS')().data ?? noBoards);
  readonly projects = computed<readonly BoardSummary[] | null>(
    () => this.store.get('BOARDS')().data ?? null,
  );
  readonly sketches = this.sketchesFacade.sketches;
  readonly titles = this.sketchesFacade.titles;
  readonly boardTitles = computed(() => this.boards().map((board) => board.name));

  @Untracked()
  ensure(): void {
    this.sketchesFacade.ensure();
    this.loadBoards();
  }

  @SkipIfCached('BOARDS', (facade: TagsFacade) => facade.store, false, CACHE_NO_TIMEOUT)
  @Loading('BOARDS', (facade: TagsFacade) => facade.store)
  private loadBoards(): void {
    this.read = true;
    this.boardsUseCase
      .list()
      .pipe(takeUntilDestroyed(this.destroyRef), syncToStore(this.store, 'BOARDS'))
      .subscribe({
        error: () => (this.read = false),
      });
  }

  private readBoards(): void {
    this.boardsUseCase
      .list()
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        catchError(() => {
          this.read = false;
          this.store.update('BOARDS', { status: undefined, isLoading: false });
          return EMPTY;
        }),
        syncToStore(this.store, 'BOARDS'),
      )
      .subscribe();
  }
}
