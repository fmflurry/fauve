import { translate } from '@/core/i18n';
import { Injectable, computed, inject, signal } from '@angular/core';
import {
  tokenUsageNoFilter,
  type TokenUsageFilter,
  type TokenUsagePeriod,
  type TokenUsageType,
  type TokenUsageReport,
  type TokenUsageSessionPage,
  type TokenUsageSessionQuery,
} from '@fauve/shared/token-usage';
import { syncToStore } from 'flurryx';
import { EMPTY, catchError, filter, type Observable } from 'rxjs';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';
import { TokenUsageStore } from '@/modules/bots/application/store/token-usage.store';
import { LoadTokenUsageSessionsUseCase } from '@/modules/bots/application/use-cases/load-token-usage-sessions.use-case';
import { LoadTokenUsageUseCase } from '@/modules/bots/application/use-cases/load-token-usage.use-case';
import { Untracked } from '@/modules/bots/application/store/untracked';
import { localDayStart } from '@/modules/bots/core/rules/token-usage-charts';
import type { UsageSort } from '@/modules/bots/core/rules/token-usage-view';
import {
  readUsageFilter,
  toggleUsageGolem,
  writeUsageFilter,
} from '@/modules/bots/core/rules/usage-filter';

export const todaySessionLimit = 100;

@Injectable()
export class TokenUsageFacade {
  readonly store = inject(TokenUsageStore);
  private readonly useCase = inject(LoadTokenUsageUseCase);
  private readonly sessionsUseCase = inject(LoadTokenUsageSessionsUseCase);
  private readonly periodState = signal<TokenUsagePeriod>('30d');
  private readonly filterState = signal<TokenUsageFilter>(tokenUsageNoFilter);
  private server: string | null = null;
  private readonly todaySortState = signal<UsageSort>({ key: 'tokens', descending: true });
  private readonly todayErrorState = signal<string | null>(null);
  private todayTicket = 0;
  private readonly errorState = signal<string | null>(null);
  private readonly forbiddenState = signal(false);
  private ticket = 0;

  readonly period = this.periodState.asReadonly();
  readonly filter = this.filterState.asReadonly();
  readonly report = computed<TokenUsageReport | null>(
    () => this.store.get('REPORT')().data ?? null,
  );
  readonly loading = computed(() => this.store.get('REPORT')().isLoading === true);
  readonly error = this.errorState.asReadonly();
  readonly forbidden = this.forbiddenState.asReadonly();
  readonly todaySort = this.todaySortState.asReadonly();
  readonly today = computed<TokenUsageSessionPage | null>(
    () => this.store.get('TODAY')().data ?? null,
  );
  readonly todayLoading = computed(() => this.store.get('TODAY')().isLoading === true);
  readonly todayError = this.todayErrorState.asReadonly();

  @Untracked()
  choose(period: TokenUsagePeriod): void {
    if (period === this.periodState()) {
      return;
    }
    this.periodState.set(period);
    this.reload();
  }

  @Untracked()
  useServer(server: string | null): void {
    this.server = server;
    this.filterState.set(readUsageFilter(server));
  }

  @Untracked()
  chooseType(type: TokenUsageType): void {
    if (type !== this.filterState().type) {
      this.setFilter({ ...this.filterState(), type });
    }
  }

  @Untracked()
  toggleGolem(id: string): void {
    const current = this.filterState();
    this.setFilter({ ...current, golems: toggleUsageGolem(current.golems, id) });
  }

  @Untracked()
  allGolems(): void {
    if (this.filterState().golems.length > 0) {
      this.setFilter({ ...this.filterState(), golems: [] });
    }
  }

  @Untracked()
  clearFilter(): void {
    this.setFilter(tokenUsageNoFilter);
  }

  private setFilter(filter: TokenUsageFilter): void {
    this.filterState.set(filter);
    writeUsageFilter(this.server, filter);
    this.reload();
  }

  @Untracked()
  reload(): void {
    const ticket = ++this.ticket;
    this.forbiddenState.set(false);
    this.errorState.set(null);
    this.store.startLoading('REPORT');
    this.useCase
      .execute(this.periodState(), this.filterState())
      .pipe(
        catchError((error: unknown) => {
          if (ticket !== this.ticket) {
            return EMPTY;
          }
          this.store.stopLoading('REPORT');
          if (error instanceof GatewayRequestError && error.code === 'forbidden') {
            this.forbiddenState.set(true);
          } else {
            this.errorState.set(
              error instanceof Error ? error.message : translate('Could not read usage'),
            );
          }
          return EMPTY;
        }),
        filter(() => ticket === this.ticket),
        syncToStore(this.store, 'REPORT'),
      )
      .subscribe();
    this.reloadToday();
  }

  @Untracked()
  sortToday(sort: UsageSort): void {
    this.todaySortState.set(sort);
    this.reloadToday();
  }

  @Untracked()
  reloadToday(): void {
    const ticket = ++this.todayTicket;
    const sort = this.todaySortState();
    const scope = this.filterState();
    this.todayErrorState.set(null);
    this.store.startLoading('TODAY');
    this.sessionsUseCase
      .execute({
        period: 'all',
        since: localDayStart(new Date()).toISOString(),
        sort: sort.key,
        descending: sort.descending,
        offset: 0,
        limit: todaySessionLimit,
        type: scope.type,
        golems: scope.golems,
      })
      .pipe(
        catchError((error: unknown) => {
          if (ticket === this.todayTicket) {
            this.store.stopLoading('TODAY');
            if (!(error instanceof GatewayRequestError && error.code === 'forbidden')) {
              this.todayErrorState.set(
                error instanceof Error
                  ? error.message
                  : translate('Could not read today’s sessions'),
              );
            }
          }
          return EMPTY;
        }),
        filter(() => ticket === this.todayTicket),
        syncToStore(this.store, 'TODAY'),
      )
      .subscribe();
  }

  sessions(query: TokenUsageSessionQuery): Observable<TokenUsageSessionPage> {
    return this.sessionsUseCase.execute(query);
  }

  @Untracked()
  reset(): void {
    this.ticket += 1;
    this.todayTicket += 1;
    this.store.clear('REPORT');
    this.store.clear('TODAY');
    this.todayErrorState.set(null);
    this.errorState.set(null);
    this.forbiddenState.set(false);
  }
}
