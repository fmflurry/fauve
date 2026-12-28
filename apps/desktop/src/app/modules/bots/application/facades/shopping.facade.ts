import { translate } from '@/core/i18n';
import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  type ShoppingChange,
  type ShoppingList,
  shoppingArticle,
  needsShoppingAisle,
} from '@fauve/shared';
import { syncToStore } from 'flurryx';
import { catchError, EMPTY, filter, finalize, tap, type Observable } from 'rxjs';
import { ShoppingChanges } from '@/modules/bots/application/services/shopping-changes';
import { ShoppingStore } from '@/modules/bots/application/store/shopping.store';
import { Untracked } from '@/modules/bots/application/store/untracked';
import { ShoppingPort } from '@/modules/bots/core/ports/shopping.port';

export type ShoppingView = 'list' | 'store' | 'delegate';

@Injectable()
export class ShoppingFacade {
  private readonly store = inject(ShoppingStore);
  private readonly port = inject(ShoppingPort);
  private readonly destroy = inject(DestroyRef);
  private server = '';
  private generation = 0;
  readonly connected = signal(false);
  readonly view = signal<ShoppingView | null>(null);
  readonly error = signal('');
  private readonly writes = signal(new Map<string, boolean | null>());
  readonly pending = computed(() => [...this.writes().keys()]);
  readonly list = computed(() => this.store.get('LIST')().data ?? null);
  readonly items = computed(() =>
    (this.list()?.items ?? []).map((item) => ({
      ...item,
      checked: this.writes().get(item.id) ?? item.checked,
      ...shoppingArticle(item.label, item.aisle),
      needsAisle: needsShoppingAisle(item),
    })),
  );
  readonly listIds = computed(() => {
    const list = this.list();
    return new Set(list ? [list.listId, ...list.others.map((other) => other.listId)] : []);
  });
  readonly opening = signal<string | null>(null);
  readonly remaining = computed(() => this.items().filter((item) => !item.checked));

  constructor() {
    inject(ShoppingChanges)
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.refresh());
  }

  @Untracked()
  follow(server: string, connected: boolean) {
    if (server !== this.server) {
      this.generation++;
      this.server = server;
      this.view.set(null);
      this.opening.set(null);
      this.writes.set(new Map());
      this.store.clear('LIST');
      this.error.set('');
    }
    this.connected.set(connected);
    if (connected) this.refresh();
  }

  @Untracked()
  refresh() {
    if (!this.connected()) return;
    this.receive(this.port.list());
  }

  openList(listId: string, messageId: string) {
    const list = this.list();
    if (!list?.enabled || !this.listIds().has(listId) || this.pending().includes('select')) return;
    this.opening.set(null);
    if (list.listId === listId) {
      this.view.set('list');
      // The confirmation may arrive before the shopping.changed refresh.
      this.refresh();
      return;
    }
    this.opening.set(messageId);
    this.change({ type: 'select', listId, revision: list.revision }, () => {
      const current = this.list();
      if (current && current.revision > list.revision && current.listId !== listId) {
        this.error.set(translate('The active list has changed. Try again.'));
        return;
      }
      this.opening.set(null);
      this.view.set('list');
    });
  }

  @Untracked()
  change(change: ShoppingChange, success?: () => void) {
    const key = 'id' in change ? change.id : change.type;
    if (this.pending().includes(key)) return;
    if (!this.connected()) {
      this.error.set(translate('Reconnect to the server to edit the list.'));
      return;
    }
    this.error.set('');
    this.writes.update((values) =>
      new Map(values).set(key, change.type === 'check' ? change.checked : null),
    );
    this.receive(this.port.change(change), key, success);
  }

  private receive(source: Observable<ShoppingList>, key?: string, success?: () => void) {
    const current = this.generation;
    source
      .pipe(
        takeUntilDestroyed(this.destroy),
        filter(() => current === this.generation),
        catchError((error: unknown) => {
          if (current === this.generation) {
            if (key) {
              this.error.set(
                error instanceof Error ? error.message : translate('Could not edit the list.'),
              );
              this.refresh();
            } else {
              this.store.clear('LIST');
              this.error.set(translate('Could not load the list.'));
            }
          }
          return EMPTY;
        }),
        tap(() => success?.()),
        filter((list) => list.revision >= (this.list()?.revision ?? 0)),
        syncToStore(this.store, 'LIST'),
        finalize(() => {
          if (key && current === this.generation)
            this.writes.update((values) => {
              const next = new Map(values);
              next.delete(key);
              return next;
            });
        }),
      )
      .subscribe();
  }
}
