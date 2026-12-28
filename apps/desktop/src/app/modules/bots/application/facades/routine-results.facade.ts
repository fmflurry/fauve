import { DOCUMENT, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { toObservable } from '@angular/core/rxjs-interop';
import type { CompanionInbox, CompanionReadChange } from '@fauve/shared';
import {
  EMPTY,
  Subject,
  catchError,
  filter,
  finalize,
  fromEvent,
  interval,
  map,
  merge,
  pairwise,
  startWith,
  switchMap,
} from 'rxjs';
import { GatewayConnection } from '@/connection/gateway-connection';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { CompanionFacade } from '@/modules/bots/application/facades/companion.facade';
import { CompanionUseCase } from '@/modules/bots/application/use-cases/companion.use-case';

/** Lives only while the companion is at home. No reports or file tokens in device storage. */
@Injectable()
export class RoutineResultsFacade {
  private readonly companion = inject(CompanionFacade);
  private readonly bots = inject(BotsFacade);
  private readonly connection = inject(GatewayConnection);
  private readonly port = inject(CompanionUseCase).port;
  private readonly document = inject(DOCUMENT);
  private readonly state = signal<CompanionInbox>({ results: [] });
  readonly results = computed(() => this.state().results);
  readonly read = computed(() => this.state().read ?? []);
  private readonly marks = new Subject<string | CompanionReadChange>();
  readonly saving = signal(false);
  readonly failed = signal<string | CompanionReadChange | null>(null);

  clearFailure(): void {
    this.failed.set(null);
  }

  markRead(id: string): void {
    if (!this.saving() && this.results().some((item) => item.id === id)) this.marks.next(id);
  }

  setRead(ids: string[], read: boolean): void {
    const source = read ? this.results() : this.read();
    if (this.saving() || !ids.length || !ids.every((id) => source.some((item) => item.id === id)))
      return;
    this.marks.next({ ids, read });
  }

  // The full connection label changes whenever a golem joins or leaves the crew.
  private readonly connected = computed(
    () => this.bots.connectionStatus()?.startsWith('Connected to ') === true,
  );
  private readonly running = computed(
    () =>
      new Set(
        [...this.bots.turns().values()].flatMap((turns) =>
          turns.filter((turn) => turn.kind === 'routine').map((turn) => turn.id),
        ),
      ),
  );

  constructor() {
    const finished = toObservable(this.running).pipe(
      pairwise(),
      filter(([before, after]) => [...before].some((id) => !after.has(id))),
    );
    effect((cleanup) => {
      this.companion.server();
      this.connection.token();
      this.state.set({ results: [] });
      this.failed.set(null);
      if (this.companion.stage() !== 'ready' || !this.connected()) {
        return;
      }

      // A quick run may start and finish between two live updates.
      const refresh = merge(
        finished,
        fromEvent(this.document, 'visibilitychange'),
        interval(5 * 60_000),
      ).pipe(
        startWith(null),
        filter(() => this.document.visibilityState !== 'hidden' && !untracked(this.saving)),
        map(() => null),
      );
      const reading = merge(refresh, this.marks)
        .pipe(
          switchMap((change) => {
            if (change === null) return this.port.results().pipe(catchError(() => EMPTY));
            this.saving.set(true);
            this.failed.set(null);
            const request =
              typeof change === 'string' ? this.port.markRead(change) : this.port.setRead(change);
            return request.pipe(
              catchError(() => {
                this.failed.set(change);
                return EMPTY;
              }),
              finalize(() => this.saving.set(false)),
            );
          }),
        )
        .subscribe((results) => this.state.set(results));
      cleanup(() => reading.unsubscribe());
    });
  }
}
