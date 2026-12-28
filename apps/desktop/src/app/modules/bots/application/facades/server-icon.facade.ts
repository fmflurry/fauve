import { Injectable, computed, inject } from '@angular/core';
import { syncToStore } from 'flurryx';
import { EMPTY, catchError, filter, map } from 'rxjs';
import {
  ServerIconStore,
  type ServerBadge,
} from '@/modules/bots/application/store/server-icon.store';
import { ServerSettingsUseCase } from '@/modules/bots/application/use-cases/server-settings.use-case';
import { Untracked } from '@/modules/bots/application/store/untracked';

export type { ServerBadge } from '@/modules/bots/application/store/server-icon.store';

@Injectable()
export class ServerIconFacade {
  readonly store = inject(ServerIconStore);
  private readonly port = inject(ServerSettingsUseCase).port;
  private generation = 0;
  private server: string | null = null;

  readonly icon = computed(() => this.store.get('BADGE')().data?.icon ?? null);
  readonly name = computed(() => this.store.get('BADGE')().data?.name ?? null);

  @Untracked()
  follow(server: string, connected: boolean): void {
    const generation = ++this.generation;
    if (server !== this.server) {
      this.server = server;
      this.store.clear('BADGE');
    }
    if (!connected) {
      return;
    }
    this.port
      .settings()
      .pipe(
        catchError(() => EMPTY),
        filter(() => generation === this.generation),
        map(badgeOf),
        syncToStore(this.store, 'BADGE'),
      )
      .subscribe();
  }

  @Untracked()
  show(badge: ServerBadge): void {
    this.generation += 1;
    this.store.update('BADGE', { data: badgeOf(badge) });
  }
}

function badgeOf(badge: ServerBadge): ServerBadge {
  return { icon: badge.icon, name: badge.name };
}
