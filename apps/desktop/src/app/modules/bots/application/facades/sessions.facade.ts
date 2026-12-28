import { translate } from '@/core/i18n';
import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import type {
  GolemSession,
  RouteChoice,
  RouteTarget,
  SessionList,
  UpdateSessionRequest,
} from '@fauve/shared';
import { syncToStore } from 'flurryx';
import { catchError, filter, map, of, type Observable } from 'rxjs';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { SessionChanges } from '@/modules/bots/application/services/session-changes';
import { SessionsStore } from '@/modules/bots/application/store/sessions.store';
import { SessionsUseCase } from '@/modules/bots/application/use-cases/sessions.use-case';
import { Untracked } from '@/modules/bots/application/store/untracked';

@Injectable()
export class SessionsFacade {
  readonly store = inject(SessionsStore);
  private readonly useCase = inject(SessionsUseCase);
  private readonly bots = inject(BotsFacade);
  private readonly destroyRef = inject(DestroyRef);
  private readonly listState = computed(() => this.store.get('SESSIONS')().data ?? null);
  private readonly targetState = signal<{ botId: string; to: RouteTarget } | null>(null);
  private readonly filterState = signal<{ botId: string; session: GolemSession } | null>(null);
  private readonly foundState = computed(() => this.store.get('FOUND')().data ?? null);
  private readonly errorState = signal<string | null>(null);
  private readonly expandedState = signal<ReadonlySet<string>>(new Set());
  private readonly pending = signal(0);
  private reads = 0;

  private readonly own = <T extends { botId: string }>(state: T | null): T | null =>
    state !== null && state.botId === this.bots.selectedBotId() ? state : null;

  readonly sessions = computed<readonly GolemSession[]>(
    () => this.own(this.listState())?.list.sessions ?? [],
  );
  readonly open = computed(() => this.sessions().filter((session) => session.state !== 'closed'));
  readonly closed = computed(() => this.sessions().filter((session) => session.state === 'closed'));
  readonly atCapacity = computed(() => this.own(this.listState())?.list.atCapacity);
  readonly queued = computed(
    () =>
      new Map(this.own(this.listState())?.list.queued?.map((row) => [row.messageId, row] as const)),
  );
  readonly choices = computed<readonly RouteChoice[]>(
    () => this.own(this.listState())?.list.choices ?? [],
  );
  readonly byId = computed(
    () => new Map(this.sessions().map((session) => [session.id, session] as const)),
  );
  readonly target = computed<RouteTarget | null>(() => {
    const picked = this.own(this.targetState())?.to ?? null;
    return picked === null || picked === 'new' || this.byId().has(picked) ? picked : null;
  });
  readonly filtered = computed<GolemSession | null>(() => {
    const session = this.own(this.filterState())?.session ?? null;
    return session === null ? null : (this.byId().get(session.id) ?? session);
  });
  readonly filter = computed<string | null>(() => this.filtered()?.id ?? null);
  readonly found = computed<readonly GolemSession[] | null>(
    () => this.own(this.foundState())?.sessions ?? null,
  );
  readonly error = this.errorState.asReadonly();
  readonly busy = computed(() => this.pending() > 0);
  readonly expanded = computed(() => {
    const botId = this.bots.selectedBotId();
    return botId !== null && this.expandedState().has(botId);
  });

  constructor() {
    effect(() => {
      const botId = this.bots.selectedBotId();
      untracked(() => {
        this.errorState.set(null);
        this.store.clear('FOUND');
        this.load(botId, true);
      });
    });
    inject(SessionChanges)
      .changes.pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((botId) => {
        const open = this.bots.selectedBotId();
        if (open === null || (botId !== null && botId !== open)) {
          return;
        }
        this.load(open);
        this.bots.syncBot(open);
        this.bots.loadPending(open);
      });
  }

  @Untracked()
  load(botId: string | null = this.bots.selectedBotId(), prepare = false): void {
    this.reads += 1;
    const read = this.reads;
    if (botId === null) {
      this.store.clear('SESSIONS');
      return;
    }
    this.useCase
      .list(botId, prepare)
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        catchError(() => of<SessionList>({ sessions: [], choices: [] })),
        filter(() => read === this.reads),
        map((list) => ({ botId, list })),
        syncToStore(this.store, 'SESSIONS'),
      )
      .subscribe();
  }

  // The spare may have expired or been consumed since selection. No draft
  // content leaves the composer and a late response cannot replace the list.
  prepareDraft(): void {
    const botId = this.bots.selectedBotId();
    if (!botId) return;
    this.useCase
      .list(botId, true)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({ error: () => undefined });
  }

  setTarget(to: RouteTarget | null): void {
    const botId = this.bots.selectedBotId();
    this.targetState.set(botId === null || to === null ? null : { botId, to });
  }

  // Recognition can finish after a switch, a typed send, or another phrase.
  // Only the first successful send can consume this particular selection.
  captureTarget(botId: string) {
    const picked = this.targetState();
    if (picked?.botId !== botId || this.target() === null) return null;
    return {
      current: () => (this.targetState() === picked ? picked.to : undefined),
      consume: () => {
        if (this.targetState() === picked) this.targetState.set(null);
      },
    };
  }

  takeTarget(): RouteTarget | null {
    const target = this.target();
    this.targetState.set(null);
    return target;
  }

  toggleFilter(sessionId: string): void {
    const botId = this.bots.selectedBotId();
    const session =
      this.byId().get(sessionId) ?? this.found()?.find((row) => row.id === sessionId) ?? null;
    this.filterState.set(
      botId === null || session === null || this.filter() === sessionId ? null : { botId, session },
    );
  }

  toggleExpanded(): void {
    const botId = this.bots.selectedBotId();
    if (botId === null) {
      return;
    }
    this.expandedState.update((open) => {
      const next = new Set(open);
      if (!next.delete(botId)) {
        next.add(botId);
      }
      return next;
    });
  }

  clearFilter(): void {
    this.filterState.set(null);
  }

  @Untracked()
  pick(messageId: string, to: RouteTarget | null, cancelled?: () => void): void {
    const botId = this.bots.selectedBotId();
    if (botId === null) {
      return;
    }
    this.run(
      botId,
      this.useCase.route(botId, messageId, to),
      translate('Could not send the message there'),
      (list) => {
        if (to === null) {
          this.bots.syncBot(botId);
          cancelled?.();
        }
        this.store.update('SESSIONS', { data: { botId, list } });
        this.load(botId);
      },
    );
  }

  @Untracked()
  rename(sessionId: string, title: string): void {
    this.update(sessionId, { title }, translate('Could not rename the session'));
  }

  @Untracked()
  close(sessionId: string): void {
    if (this.filter() === sessionId) {
      this.clearFilter();
    }
    this.update(sessionId, { state: 'closed' }, translate('Could not close the session'));
  }

  @Untracked()
  reopen(sessionId: string): void {
    this.update(sessionId, { state: 'open' }, translate('Could not reopen the session'));
  }

  @Untracked()
  forget(sessionId: string): void {
    const botId = this.bots.selectedBotId();
    if (botId === null) {
      return;
    }
    if (this.filter() === sessionId) {
      this.clearFilter();
    }
    this.run(
      botId,
      this.useCase.forget(botId, sessionId),
      translate('Could not delete the session record'),
      () => {
        const found = this.foundState();
        if (found !== null) {
          this.store.update('FOUND', {
            data: {
              ...found,
              sessions: found.sessions.filter((session) => session.id !== sessionId),
            },
          });
        }
        this.load(botId);
      },
    );
  }

  @Untracked()
  search(query: string): void {
    const botId = this.bots.selectedBotId();
    const words = query.trim();
    if (botId === null || words.length === 0) {
      this.store.clear('FOUND');
      return;
    }
    this.run(
      botId,
      this.useCase.search(botId, words),
      translate('Could not search the sessions'),
      (sessions) => this.store.update('FOUND', { data: { botId, sessions } }),
    );
  }

  private update(sessionId: string, patch: UpdateSessionRequest, failure: string): void {
    const botId = this.bots.selectedBotId();
    if (botId === null) {
      return;
    }
    this.run(botId, this.useCase.update(botId, sessionId, patch), failure, () => this.load(botId));
  }

  private run<T>(
    botId: string,
    request: Observable<T>,
    failure: string,
    done: (value: T) => void,
  ): void {
    this.errorState.set(null);
    this.pending.update((count) => count + 1);
    let settled = false;
    const settle = (): boolean => {
      if (!settled) {
        settled = true;
        this.pending.update((count) => Math.max(0, count - 1));
      }
      return botId === this.bots.selectedBotId();
    };
    request.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (value) => {
        if (settle()) {
          done(value);
        }
      },
      error: (error: unknown) => {
        if (settle()) {
          this.errorState.set(
            error instanceof Error && error.message.length > 0 ? error.message : failure,
          );
        }
      },
      complete: () => {
        settle();
      },
    });
  }
}
