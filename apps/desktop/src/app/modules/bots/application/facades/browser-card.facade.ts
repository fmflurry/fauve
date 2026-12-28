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

  private slot(botId: string) {
    return this.store.get('CARDS')().data?.[botId];
  }

  card(botId: string): BrowserCard | null {
    return this.slot(botId)?.data ?? null;
  }

  loading(botId: string): boolean {
    return this.slot(botId)?.isLoading === true;
  }

  error(botId: string): string | null {
    const errors = this.slot(botId)?.errors;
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
