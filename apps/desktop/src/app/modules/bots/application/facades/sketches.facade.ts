import { translate } from '@/core/i18n';
import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import type {
  CreateSketchRequest,
  SendSketchRequest,
  Sketch,
  SketchSummary,
  UpdateSketchRequest,
} from '@fauve/shared';
import { syncToKeyedStore, syncToStore } from 'flurryx';
import { EMPTY, catchError, filter, map, of } from 'rxjs';
import { SketchChanges } from '@/modules/bots/application/services/sketch-changes';
import { SketchesStore } from '@/modules/bots/application/store/sketches.store';
import { SketchesUseCase } from '@/modules/bots/application/use-cases/sketches.use-case';
import { Untracked } from '@/modules/bots/application/store/untracked';

type Failed = (message: string) => void;

const quiet: Failed = () => undefined;

const noSketches: readonly SketchSummary[] = [];

@Injectable()
export class SketchesFacade {
  readonly store = inject(SketchesStore);
  private readonly useCase = inject(SketchesUseCase);
  private readonly destroyRef = inject(DestroyRef);
  private readonly errorState = signal<string | null>(null);
  private readonly asked = new Set<string>();
  private readonly made = new Set<string>();
  private wanted = false;
  private reads = 0;
  private loading = false;

  readonly sketches = computed(() => this.store.get('SKETCHES')().data ?? noSketches);
  readonly listed = computed(() => this.store.get('SKETCHES')().data !== undefined);
  readonly error = this.errorState.asReadonly();
  readonly pictures = computed<Readonly<Record<string, string>>>(() => {
    const shown: Record<string, string> = {};
    for (const [id, picture] of Object.entries(this.store.get('PICTURES')().data ?? {})) {
      if (picture?.data !== undefined) {
        shown[id] = picture.data;
      }
    }
    return shown;
  });
  readonly titles = computed(() => this.sketches().map((sketch) => sketch.title), {
    equal: (a, b) => a.length === b.length && a.every((title, index) => title === b[index]),
  });

  constructor() {
    this.store.clearAll();
    this.destroyRef.onDestroy(() => {
      for (const url of this.made) {
        if (typeof URL.revokeObjectURL === 'function') {
          URL.revokeObjectURL(url);
        }
      }
    });
    inject(SketchChanges)
      .changes.pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        if (this.wanted) {
          this.load();
        }
      });
  }

  @Untracked()
  ensure(): void {
    if (!this.wanted) {
      this.load();
    }
  }

  @Untracked()
  load(): void {
    if (this.wanted && this.loading) {
      return;
    }
    this.wanted = true;
    this.loading = true;
    const read = ++this.reads;
    this.useCase
      .list()
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        catchError((error: unknown) => {
          if (read === this.reads) {
            this.loading = false;
            this.errorState.set(reason(error, translate('Could not read the sketches')));
          }
          return EMPTY;
        }),
        filter(() => read === this.reads),
        syncToStore(this.store, 'SKETCHES'),
      )
      .subscribe(() => (this.loading = false));
  }

  read(sketchId: string, opened: (sketch: Sketch) => void, failed: Failed = quiet): void {
    this.useCase
      .get(sketchId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: opened,
        error: (error: unknown) => failed(reason(error, translate('Could not open the sketch'))),
      });
  }

  @Untracked()
  save(
    sketchId: string | null,
    draft: CreateSketchRequest,
    saved: (sketch: Sketch) => void,
    failed: Failed = quiet,
  ): void {
    const task =
      sketchId === null ? this.useCase.create(draft) : this.useCase.update(sketchId, draft);
    task.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (sketch) => {
        this.load();
        saved(sketch);
      },
      error: (error: unknown) => failed(reason(error, translate('The sketch did not save'))),
    });
  }

  @Untracked()
  change(sketchId: string, patch: UpdateSketchRequest, failed: Failed = quiet): void {
    this.useCase
      .update(sketchId, patch)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => this.load(),
        error: (error: unknown) => failed(reason(error, translate('The sketch did not save'))),
      });
  }

  @Untracked()
  remove(sketchId: string, removed: () => void, failed: Failed = quiet): void {
    this.useCase
      .remove(sketchId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.store.update('SKETCHES', {
            data: this.sketches().filter((sketch) => sketch.id !== sketchId),
          });
          this.load();
          removed();
        },
        error: (error: unknown) => failed(reason(error, translate('The sketch was not deleted'))),
      });
  }

  send(
    sketchId: string,
    request: SendSketchRequest,
    taken: () => void,
    failed: Failed = quiet,
  ): void {
    this.useCase
      .send(sketchId, request)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: taken,
        error: (error: unknown) =>
          failed(reason(error, translate('The sketch did not reach the golem'))),
      });
  }

  @Untracked()
  drawDiagram(sketchId: string, started: (sketch: Sketch) => void, failed: Failed = quiet): void {
    this.useCase
      .diagram(sketchId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (sketch) => {
          this.store.update('SKETCHES', {
            data: this.sketches().map((entry) =>
              entry.id === sketch.id
                ? {
                    ...entry,
                    diagramStatus: sketch.diagramStatus,
                    diagramError: sketch.diagramError,
                  }
                : entry,
            ),
          });
          this.load();
          started(sketch);
        },
        error: (error: unknown) =>
          failed(reason(error, translate('The diagram could not be started'))),
      });
  }

  @Untracked()
  wantPictures(screenshotIds: readonly (string | null)[]): void {
    for (const id of screenshotIds) {
      if (id === null || this.asked.has(id)) {
        continue;
      }
      this.asked.add(id);
      this.useCase
        .picture(id)
        .pipe(
          takeUntilDestroyed(this.destroyRef),
          map((url) => {
            if (url !== null && url.length > 0) {
              this.made.add(url);
            }
            return url ?? '';
          }),
          catchError(() => of('')),
          syncToKeyedStore(this.store, 'PICTURES', id),
        )
        .subscribe();
    }
  }

  dismissError(): void {
    this.errorState.set(null);
  }
}

function reason(error: unknown, fallback: string): string {
  return error instanceof Error && error.message.length > 0 ? error.message : fallback;
}
