import { translate } from '@/core/i18n';
import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import type { ComputerActionInput, ComputerView } from '@fauve/shared';
import { syncToStore } from 'flurryx';
import { EMPTY, catchError, filter } from 'rxjs';
import { GatewayConnection } from '@/connection/gateway-connection';
import { queueInput } from '@/modules/bots/core/rules/computer-input';
import { ComputersStore } from '@/modules/bots/application/store/computers.store';
import { ComputersUseCase } from '@/modules/bots/application/use-cases/computers.use-case';
import { Untracked } from '@/modules/bots/application/store/untracked';

export type ComputerScreen = {
  readonly url: string;
  readonly width: number;
  readonly height: number;
};

const noComputers: ComputerView[] = [];

@Injectable()
export class ComputersFacade {
  readonly store = inject(ComputersStore);
  private readonly useCase = inject(ComputersUseCase);
  private readonly connection = inject(GatewayConnection);
  private readonly errorState = signal<string | null>(null);
  private readonly selectedIdState = signal<string | null>(null);
  private readonly screenState = signal<ComputerScreen | null>(null);
  private readonly busyState = signal(false);
  private readonly messageState = signal<string | null>(null);
  private readonly failedState = signal(false);
  private ticket = 0;
  private readonly pending: ComputerActionInput[] = [];
  private actTicket = 0;
  private connectionId = this.connection.activeId();

  readonly computers = computed<ComputerView[]>(
    () => this.store.get('COMPUTERS')().data ?? noComputers,
  );
  readonly loading = computed(() => this.store.get('COMPUTERS')().isLoading === true);
  readonly error = this.errorState.asReadonly();
  readonly selected = computed(
    () => this.computers().find((computer) => computer.id === this.selectedIdState()) ?? null,
  );
  readonly screen = this.screenState.asReadonly();
  readonly busy = this.busyState.asReadonly();
  readonly message = this.messageState.asReadonly();
  readonly failed = this.failedState.asReadonly();

  constructor() {
    effect(() => {
      const id = this.connection.activeId();
      if (id === this.connectionId) {
        return;
      }
      this.connectionId = id;
      untracked(() => {
        this.close();
        this.store.clear('COMPUTERS');
        this.load();
      });
    });
  }

  @Untracked()
  load(): void {
    const ticket = ++this.ticket;
    this.store.startLoading('COMPUTERS');
    this.errorState.set(null);
    const read = (): void => {
      if (ticket !== this.ticket) {
        return;
      }
      this.useCase
        .list()
        .pipe(
          catchError((error: unknown) => {
            if (ticket === this.ticket) {
              this.store.stopLoading('COMPUTERS');
              this.errorState.set(
                error instanceof Error ? error.message : translate('Could not read the computers'),
              );
            }
            return EMPTY;
          }),
          filter(() => ticket === this.ticket),
          syncToStore(this.store, 'COMPUTERS'),
        )
        .subscribe();
    };
    void this.connection.prepare().then(read, read);
  }

  open(id: string): void {
    this.close();
    this.selectedIdState.set(id);
    if (!this.selected()?.liveDesktop) this.act({ kind: 'screenshot' });
  }

  live(jpeg: boolean, signal: AbortSignal): Promise<WebSocket> {
    const computer = this.selected();
    if (!computer?.liveDesktop || this.connection.activeId() !== this.connectionId) {
      return Promise.reject(new Error(translate('Live desktop unavailable.')));
    }
    return this.useCase.live(computer.id, jpeg, signal);
  }

  close(): void {
    this.pending.length = 0;
    this.actTicket += 1;
    this.selectedIdState.set(null);
    this.screenState.set(null);
    this.messageState.set(null);
    this.failedState.set(false);
    this.busyState.set(false);
  }

  act(action: ComputerActionInput): boolean {
    const id = this.selectedIdState();
    if (id === null || this.connection.activeId() !== this.connectionId) return false;
    if (this.busyState()) {
      return (
        this.screenState() !== null &&
        action.kind !== 'screenshot' &&
        queueInput(this.pending, action)
      );
    }
    const ticket = ++this.actTicket;
    this.busyState.set(true);
    this.messageState.set(translate('Sending…'));
    this.failedState.set(false);
    this.useCase.act(id, action).subscribe({
      next: (answer) => {
        if (ticket !== this.actTicket) {
          return;
        }
        this.busyState.set(false);
        this.messageState.set(answer.message);
        this.failedState.set(!answer.ok);
        if (answer.screenshotPng !== null && answer.width !== null && answer.height !== null) {
          this.screenState.set({
            url: `data:image/png;base64,${answer.screenshotPng}`,
            width: answer.width,
            height: answer.height,
          });
        }
        if (!answer.ok) {
          this.pending.length = 0;
        } else {
          const next = this.pending.shift();
          if (next) this.act(next);
        }
      },
      error: (error: unknown) => {
        if (ticket !== this.actTicket) {
          return;
        }
        this.busyState.set(false);
        this.pending.length = 0;
        this.failedState.set(true);
        this.messageState.set(
          error instanceof Error ? error.message : translate('The action failed'),
        );
      },
    });
    return true;
  }
}
