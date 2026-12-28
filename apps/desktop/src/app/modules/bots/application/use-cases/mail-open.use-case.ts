import { Injectable, inject } from '@angular/core';
import type { UiMail } from '@fauve/shared';
import type { Observable } from 'rxjs';
import { MailOpenPort } from '@/modules/bots/core/ports/mail-open.port';
import type { MailOpenOutcome } from '@/modules/bots/core/rules/mail-open';

@Injectable()
export class MailOpenUseCase {
  private readonly port = inject(MailOpenPort);

  open(mail: UiMail): Observable<MailOpenOutcome> {
    return this.port.open(mail);
  }
}
