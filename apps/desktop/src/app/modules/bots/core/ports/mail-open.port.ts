import type { UiMail } from '@fauve/shared';
import type { Observable } from 'rxjs';
import type { MailOpenOutcome } from '@/modules/bots/core/rules/mail-open';

export abstract class MailOpenPort {
  abstract open(mail: UiMail): Observable<MailOpenOutcome>;
}
