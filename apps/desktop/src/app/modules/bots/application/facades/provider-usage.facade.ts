import { translate } from '@/core/i18n';
import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import type { ProviderUsage } from '@fauve/shared';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { syncToStore } from 'flurryx';
import { EMPTY, catchError, filter } from 'rxjs';
import { GatewayConnection } from '@/connection/gateway-connection';
import { ProviderUsageStore } from '@/modules/bots/application/store/provider-usage.store';
import { LoadProviderUsageUseCase } from '@/modules/bots/application/use-cases/load-provider-usage.use-case';
import { ProviderSignInFacade } from '@/modules/bots/application/facades/provider-sign-in.facade';
import { Untracked } from '@/modules/bots/application/store/untracked';

export type { ProviderSignIn } from '@/modules/bots/application/facades/provider-sign-in.facade';

const noProviders: ProviderUsage[] = [];

@Injectable()
export class ProviderUsageFacade {
  readonly store = inject(ProviderUsageStore);
  private readonly useCase = inject(LoadProviderUsageUseCase);
  private readonly signIns = inject(ProviderSignInFacade);
  private readonly connection = inject(GatewayConnection);
  private readonly errorState = signal<string | null>(null);
  private ticket = 0;
  private settled = false;
  private connectionId = this.connection.activeId();

  readonly providers = computed<ProviderUsage[]>(
    () => this.store.get('PROVIDERS')().data ?? noProviders,
  );
  readonly loading = computed(() => this.store.get('PROVIDERS')().isLoading === true);
  readonly error = this.errorState.asReadonly();
  readonly signIn = this.signIns.signIn;

  startSignIn(agent: string): void {
    this.signIns.start(agent);
  }

  submitCode(code: string): void {
    this.signIns.submitCode(code);
  }

  confirmSignIn(): void {
    this.signIns.confirm();
  }

  cancelSignIn(): void {
    this.signIns.cancel();
  }

  constructor() {
    this.signIns.signedIn.pipe(takeUntilDestroyed()).subscribe(() => this.refresh());
    effect(() => {
      const id = this.connection.activeId();
      if (id === this.connectionId) {
        return;
      }
      this.connectionId = id;
      this.reset();
      untracked(() => this.load());
    });
  }

  @Untracked()
  load(): void {
    if (this.loading() || this.settled) {
      return;
    }
    const ticket = ++this.ticket;
    this.store.startLoading('PROVIDERS');
    this.errorState.set(null);
    const read = (): void => {
      if (ticket === this.ticket) {
        this.read(false);
      }
    };
    void this.connection.prepare().then(read, read);
  }

  @Untracked()
  reload(): void {
    if (!this.settled) {
      this.load();
      return;
    }
    if (!this.loading()) {
      this.read(false);
    }
  }

  @Untracked()
  refresh(): void {
    if (this.loading()) {
      return;
    }
    this.read(true);
  }

  @Untracked()
  reset(): void {
    this.ticket += 1;
    this.settled = false;
    this.signIns.reset();
    this.store.clear('PROVIDERS');
    this.errorState.set(null);
  }

  private read(fresh: boolean): void {
    const ticket = ++this.ticket;
    this.store.startLoading('PROVIDERS');
    this.errorState.set(null);
    this.useCase
      .execute(fresh)
      .pipe(
        catchError((error: unknown) => {
          if (ticket === this.ticket) {
            this.store.stopLoading('PROVIDERS');
            this.errorState.set(
              error instanceof Error ? error.message : translate('Could not read provider usage'),
            );
          }
          return EMPTY;
        }),
        filter(() => ticket === this.ticket),
        syncToStore(this.store, 'PROVIDERS'),
      )
      .subscribe(() => (this.settled = true));
  }
}
