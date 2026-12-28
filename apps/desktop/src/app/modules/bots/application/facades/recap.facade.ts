import {
  DOCUMENT,
  DestroyRef,
  Injectable,
  computed,
  effect,
  inject,
  untracked,
} from '@angular/core';
import type { Recap } from '@fauve/shared';
import { syncToStore } from 'flurryx';
import { EMPTY, catchError, filter, tap } from 'rxjs';
import { GatewayConnection } from '@/connection/gateway-connection';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';
import { InsightStore } from '@/modules/bots/application/store/insight.store';
import { InsightUseCase } from '@/modules/bots/application/use-cases/insight.use-case';
import { Untracked } from '@/modules/bots/application/store/untracked';
import { forgetAbsence, noteActive } from '@/modules/bots/core/rules/away';

const tickMs = 60_000;

@Injectable()
export class RecapFacade {
  readonly store = inject(InsightStore);
  private readonly useCase = inject(InsightUseCase);
  private readonly connection = inject(GatewayConnection);
  private readonly document = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);
  private generation = 0;
  private told: string | null = null;

  readonly recap = computed<Recap | null>(() => {
    const recap = this.store.get('RECAP')().data ?? null;
    return recap !== null && recap.items.length > 0 ? recap : null;
  });

  constructor() {
    effect(() => {
      this.connection.activeId();
      untracked(() => {
        this.told = null;
        this.store.clear('RECAP');
        this.check();
      });
    });
  }

  start(): void {
    const check = (): void => this.check();
    const timer = setInterval(check, tickMs);
    this.document.addEventListener('visibilitychange', check);
    this.destroyRef.onDestroy(() => {
      clearInterval(timer);
      this.document.removeEventListener('visibilitychange', check);
    });
  }

  @Untracked()
  dismiss(): void {
    const server = this.connection.activeId();
    if (server !== null) {
      forgetAbsence(server);
    }
    this.told = null;
    this.store.clear('RECAP');
  }

  @Untracked()
  private check(): void {
    const server = this.connection.activeId();
    if (server === null || this.document.visibilityState !== 'visible') {
      return;
    }
    const now = Date.now();
    const since = noteActive(server, now, () => {
      this.generation++;
    });
    // A return from another absence asks again; staying on the page does not.
    const absence = since === null ? null : `${server}|${since}|${this.generation}`;
    if (absence === null || since === null || absence === this.told) {
      return;
    }
    this.told = absence;
    this.useCase
      .recap(new Date(since).toISOString())
      .pipe(
        catchError((error: unknown) => {
          const offline = error instanceof GatewayRequestError && error.code === 'unavailable';
          if (offline && this.told === absence) {
            this.told = null;
          }
          return EMPTY;
        }),
        filter(() => this.told === absence),
        tap((recap) => {
          if (recap.items.length === 0) {
            forgetAbsence(server);
          }
        }),
        syncToStore(this.store, 'RECAP'),
      )
      .subscribe();
  }
}
