import { translate } from '@/core/i18n';
import {
  DestroyRef,
  Injectable,
  Injector,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import type { ActivityItem, TmuxFrame, TmuxInputPart } from '@fauve/shared';
import type { Observable, Subscription } from 'rxjs';
import { ActivityStore } from '@/modules/bots/application/store/activity.store';
import { ActivityUseCase } from '@/modules/bots/application/use-cases/activity.use-case';
import { Untracked } from '@/modules/bots/application/store/untracked';
import { activityWorking, liveCount } from '@/modules/bots/core/rules/activity-view';
import { batchParts } from '@/modules/bots/core/rules/tmux-keys';

export const steerBatchMs = 30;

export const activityReadEveryMs = 3_000;

@Injectable()
export class ActivityFacade {
  private readonly store = inject(ActivityStore);
  private readonly injector = inject(Injector);
  private readonly destroyRef = inject(DestroyRef);
  private useCaseRef: ActivityUseCase | null = null;

  readonly counts = computed(() => this.store.get('COUNTS')().data ?? null);
  readonly known = computed(() => this.counts() !== null);
  readonly working = computed(() => activityWorking(this.counts()));
  readonly steerError = signal<string | null>(null);

  readonly items = signal<readonly ActivityItem[]>([]);
  readonly loaded = signal(false);
  readonly hasTmux = signal(true);
  readonly error = signal<string | null>(null);
  readonly skew = signal(0);

  private reading: Subscription | null = null;
  private steerQueue: { itemId: string; parts: TmuxInputPart[] }[] = [];
  private steerTimer: ReturnType<typeof setTimeout> | null = null;
  private steering: Promise<void> = Promise.resolve();
  private timer: ReturnType<typeof setInterval> | null = null;
  private watching = false;

  constructor() {
    effect(() => {
      this.counts();
      untracked(() => {
        if (this.watching) {
          this.read();
        }
      });
    });
    this.destroyRef.onDestroy(() => {
      this.unwatch();
      if (this.steerTimer !== null) {
        clearTimeout(this.steerTimer);
        this.flushSteer();
      }
    });
  }

  running(botIds: readonly string[] | null): number {
    return liveCount(this.counts(), botIds);
  }

  @Untracked()
  watch(): void {
    if (this.watching) {
      return;
    }
    this.watching = true;
    this.read();
    this.timer = setInterval(() => this.read(), activityReadEveryMs);
  }

  @Untracked()
  unwatch(): void {
    this.watching = false;
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.reading?.unsubscribe();
    this.reading = null;
  }

  live(itemId: string): Observable<TmuxFrame> {
    return this.useCase().live(itemId);
  }

  @Untracked()
  steer(itemId: string, parts: readonly TmuxInputPart[]): void {
    if (parts.length === 0) {
      return;
    }
    const last = this.steerQueue.at(-1);
    if (last !== undefined && last.itemId === itemId) {
      last.parts.push(...parts);
    } else {
      this.steerQueue.push({ itemId, parts: [...parts] });
    }
    this.steerTimer ??= setTimeout(() => this.flushSteer(), steerBatchMs);
  }

  private flushSteer(): void {
    this.steerTimer = null;
    const queued = this.steerQueue.splice(0);
    for (const entry of queued) {
      for (const batch of batchParts(entry.parts)) {
        this.steering = this.steering.then(
          () =>
            new Promise<void>((resolve) => {
              this.useCase()
                .send(entry.itemId, batch)
                .subscribe({
                  next: () => this.steerError.set(null),
                  error: (error: unknown) => {
                    this.steerError.set(
                      error instanceof Error && error.message.length > 0
                        ? error.message
                        : translate('The keys did not reach the session'),
                    );
                    resolve();
                  },
                  complete: () => resolve(),
                });
            }),
        );
      }
    }
  }

  private useCase(): ActivityUseCase {
    this.useCaseRef ??= this.injector.get(ActivityUseCase);
    return this.useCaseRef;
  }

  private read(): void {
    if (this.reading !== null) {
      return;
    }
    this.reading = this.useCase()
      .list()
      .subscribe({
        next: (list) => {
          this.items.set(list.items);
          this.hasTmux.set(list.tmux);
          this.skew.set(Date.parse(list.at) - Date.now());
          this.loaded.set(true);
          this.error.set(null);
        },
        error: (error: unknown) => {
          this.reading = null;
          this.loaded.set(true);
          this.error.set(
            error instanceof Error && error.message.length > 0
              ? error.message
              : translate('The background work could not be read'),
          );
        },
        complete: () => {
          this.reading = null;
        },
      });
  }
}
