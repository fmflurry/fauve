import { translate } from '@/core/i18n';
import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import type { HostMcpHttpServer, HostMcpStatus } from '@fauve/shared';
import { syncToStore } from 'flurryx';
import { EMPTY, catchError, filter, tap } from 'rxjs';
import { GatewayConnection } from '@/connection/gateway-connection';
import { HostMcpStore } from '@/modules/bots/application/store/host-mcp.store';
import { HostMcpUseCase } from '@/modules/bots/application/use-cases/host-mcp.use-case';
import { Untracked } from '@/modules/bots/application/store/untracked';

const noServers: HostMcpStatus[] = [];

@Injectable()
export class HostMcpFacade {
  readonly store = inject(HostMcpStore);
  private readonly useCase = inject(HostMcpUseCase);
  private readonly connection = inject(GatewayConnection);
  private readonly savingState = signal(false);
  private readonly errorState = signal<string | null>(null);
  private readonly loadedState = signal(false);
  private loadTicket = 0;
  private saveTicket = 0;
  private connectionId = this.connection.activeId();

  readonly servers = computed<HostMcpStatus[]>(() => this.store.get('SERVERS')().data ?? noServers);
  readonly loading = computed(() => this.store.get('SERVERS')().isLoading === true);
  readonly saving = this.savingState.asReadonly();
  readonly error = this.errorState.asReadonly();
  readonly loaded = this.loadedState.asReadonly();

  constructor() {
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
    if (this.loading() || this.savingState()) {
      return;
    }
    const ticket = ++this.loadTicket;
    this.store.startLoading('SERVERS');
    this.useCase
      .list()
      .pipe(
        catchError((error: unknown) => {
          if (ticket === this.loadTicket) {
            this.store.stopLoading('SERVERS');
            this.errorState.set(
              error instanceof Error ? error.message : translate('Could not read MCP servers'),
            );
          }
          return EMPTY;
        }),
        filter(() => ticket === this.loadTicket),
        syncToStore(this.store, 'SERVERS'),
        tap(() => {
          this.loadedState.set(true);
          this.errorState.set(null);
        }),
      )
      .subscribe();
  }

  @Untracked()
  save(servers: readonly HostMcpHttpServer[], done: (message: string | null) => void): void {
    if (this.savingState()) {
      return;
    }
    const ticket = ++this.saveTicket;
    this.savingState.set(true);
    this.useCase.save(servers).subscribe({
      next: (list) => {
        if (ticket !== this.saveTicket) {
          return;
        }
        this.store.update('SERVERS', { data: list });
        this.savingState.set(false);
        this.errorState.set(null);
        done(null);
      },
      error: (error: unknown) => {
        if (ticket !== this.saveTicket) {
          return;
        }
        this.savingState.set(false);
        done(error instanceof Error ? error.message : translate('Could not save MCP servers'));
      },
    });
  }

  @Untracked()
  reset(): void {
    this.loadTicket += 1;
    this.saveTicket += 1;
    this.store.clear('SERVERS');
    this.savingState.set(false);
    this.loadedState.set(false);
    this.errorState.set(null);
  }
}
