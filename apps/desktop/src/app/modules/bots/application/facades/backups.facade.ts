import { translate } from '@/core/i18n';
import { Injectable, computed, inject, signal } from '@angular/core';
import type { BackupState } from '@fauve/shared';
import { syncToStore } from 'flurryx';
import { EMPTY, catchError, filter, finalize, type Observable } from 'rxjs';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';
import { InsightStore } from '@/modules/bots/application/store/insight.store';
import { BackupsUseCase } from '@/modules/bots/application/use-cases/backups.use-case';
import { Untracked } from '@/modules/bots/application/store/untracked';

@Injectable()
export class BackupsFacade {
  readonly store = inject(InsightStore);
  private readonly useCase = inject(BackupsUseCase);
  private readonly errorState = signal<string | null>(null);
  private readonly busyState = signal(false);
  private readonly forbiddenState = signal(false);
  private ticket = 0;

  readonly state = computed<BackupState | null>(() => this.store.get('BACKUPS')().data ?? null);
  readonly error = this.errorState.asReadonly();
  readonly busy = this.busyState.asReadonly();
  readonly forbidden = this.forbiddenState.asReadonly();

  @Untracked()
  reload(): void {
    this.store.clear('BACKUPS');
    this.forbiddenState.set(false);
    this.run(this.useCase.read());
  }

  @Untracked()
  refresh(): void {
    if (!this.busyState()) {
      this.run(this.useCase.read());
    }
  }

  @Untracked()
  create(): void {
    this.run(this.useCase.create());
  }

  @Untracked()
  remove(id: string): void {
    this.run(this.useCase.remove(id));
  }

  @Untracked()
  restore(id: string): void {
    this.run(this.useCase.restore(id));
  }

  @Untracked()
  cancelRestore(): void {
    this.run(this.useCase.cancelRestore());
  }

  private run(request: Observable<BackupState>): void {
    const ticket = ++this.ticket;
    this.errorState.set(null);
    this.busyState.set(true);
    request
      .pipe(
        catchError((error: unknown) => {
          if (ticket === this.ticket) {
            if (error instanceof GatewayRequestError && error.code === 'forbidden') {
              this.forbiddenState.set(true);
            } else {
              this.errorState.set(
                error instanceof Error ? error.message : translate('Could not reach the backups'),
              );
            }
          }
          return EMPTY;
        }),
        finalize(() => {
          if (ticket === this.ticket) {
            this.busyState.set(false);
          }
        }),
        filter(() => ticket === this.ticket),
        syncToStore(this.store, 'BACKUPS'),
      )
      .subscribe();
  }
}
