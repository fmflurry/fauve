import { translate } from '@/core/i18n';
import { Injectable, inject } from '@angular/core';
import type { BrowserCard } from '@fauve/shared/browser-card';
import { Loading, syncToKeyedStore } from 'flurryx';
import { BrowserCardStore } from '@/modules/bots/application/store/browser-card.store';
import { Untracked } from '@/modules/bots/application/store/untracked';
import { BrowserCardUseCase } from '@/modules/bots/application/use-cases/browser-card.use-case';

@Injectable()
export class BrowserCardFacade {
  readonly store = inject(BrowserCardStore);
  private readonly useCase = inject(BrowserCardUseCase);

  private data() {
    return this.store.get('CARDS')().data;
  }

  card(botId: string): BrowserCard | null {
    return this.data()?.entities[botId] ?? null;
  }

  loading(botId: string): boolean {
    return this.data()?.isLoading[botId] === true;
  }

  error(botId: string): string | null {
    const errors = this.data()?.errors[botId];
    return errors !== undefined && errors.length > 0
      ? (errors[0]?.message ?? translate('Could not read the browser'))
      : null;
  }

  @Untracked()
  @Loading('CARDS', (facade: BrowserCardFacade) => facade.store)
  load(botId: string): void {
    this.useCase
      .read(botId)
      .pipe(syncToKeyedStore(this.store, 'CARDS', botId))
      .subscribe({ error: () => undefined });
  }
}
