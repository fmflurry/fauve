import { Injectable, inject } from '@angular/core';
import type { UiMail } from '@fauve/shared';
import { Loading, syncToKeyedStore } from 'flurryx';
import { MailOpenStore } from '@/modules/bots/application/store/mail-open.store';
import { Untracked } from '@/modules/bots/application/store/untracked';
import { MailOpenUseCase } from '@/modules/bots/application/use-cases/mail-open.use-case';
import { mailOpenKey, type MailOpenOutcome } from '@/modules/bots/core/rules/mail-open';

@Injectable()
export class MailOpenFacade {
  readonly store = inject(MailOpenStore);
  private readonly useCase = inject(MailOpenUseCase);

  private data() {
    return this.store.get('OPENS')().data;
  }

  outcome(key: string): MailOpenOutcome | null {
    return this.data()?.entities[key] ?? null;
  }

  opening(key: string): boolean {
    return this.data()?.isLoading[key] === true;
  }

  failed(key: string): boolean {
    const errors = this.data()?.errors[key];
    return errors !== undefined && errors.length > 0;
  }

  open(mail: UiMail): void {
    this.openKeyed(mailOpenKey(mail), mail);
  }

  @Untracked()
  @Loading('OPENS', (facade: MailOpenFacade) => facade.store)
  openKeyed(key: string, mail: UiMail): void {
    this.useCase
      .open(mail)
      .pipe(syncToKeyedStore(this.store, 'OPENS', key))
      .subscribe({ error: () => undefined });
  }
}
