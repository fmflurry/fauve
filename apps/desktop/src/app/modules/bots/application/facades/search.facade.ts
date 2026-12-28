import { translate } from '@/core/i18n';
import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { searchQueryMinLength, type SearchHit } from '@fauve/shared';
import { syncToStore } from 'flurryx';
import { EMPTY, Subject, catchError, switchMap, tap, timer } from 'rxjs';
import { InsightStore } from '@/modules/bots/application/store/insight.store';
import { InsightUseCase } from '@/modules/bots/application/use-cases/insight.use-case';
import { Untracked } from '@/modules/bots/application/store/untracked';

const typingPauseMs = 250;
const noHits: readonly SearchHit[] = [];

@Injectable()
export class SearchFacade {
  readonly store = inject(InsightStore);
  private readonly useCase = inject(InsightUseCase);
  private readonly queries = new Subject<string>();
  private readonly openState = signal(false);
  private readonly queryState = signal('');
  private readonly answeredState = signal<string | null>(null);
  private readonly errorState = signal<string | null>(null);

  readonly open = this.openState.asReadonly();
  readonly query = this.queryState.asReadonly();
  readonly error = this.errorState.asReadonly();
  readonly longEnough = computed(() => this.queryState().trim().length >= searchQueryMinLength);
  readonly answered = computed(
    () => this.answeredState() !== null && this.answeredState() === this.queryState().trim(),
  );
  readonly hits = computed(() =>
    this.longEnough() ? (this.store.get('RESULT')().data?.hits ?? noHits) : noHits,
  );
  readonly partial = computed(() => this.store.get('RESULT')().data?.partial === true);

  constructor() {
    const running = this.queries
      .pipe(
        switchMap((query) =>
          query.length < searchQueryMinLength
            ? EMPTY
            : timer(typingPauseMs).pipe(
                switchMap(() => this.useCase.search(query)),
                tap(() => {
                  this.answeredState.set(query);
                  this.errorState.set(null);
                }),
                syncToStore(this.store, 'RESULT'),
                catchError((error: unknown) => {
                  this.store.clear('RESULT');
                  this.answeredState.set(query);
                  this.errorState.set(
                    error instanceof Error ? error.message : translate('The search did not finish'),
                  );
                  return EMPTY;
                }),
              ),
        ),
      )
      .subscribe();
    inject(DestroyRef).onDestroy(() => running.unsubscribe());
  }

  @Untracked()
  show(query = ''): void {
    this.openState.set(true);
    this.type(query);
  }

  @Untracked()
  hide(): void {
    this.openState.set(false);
    this.type('');
    this.store.clear('RESULT');
  }

  @Untracked()
  type(query: string): void {
    this.queryState.set(query);
    this.answeredState.set(null);
    this.errorState.set(null);
    this.queries.next(query.trim());
  }
}
