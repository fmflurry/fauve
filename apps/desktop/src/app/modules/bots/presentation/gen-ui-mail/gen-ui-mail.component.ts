import { translate } from '@/core/i18n';
import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import type { UiMail } from '@fauve/shared';
import { isTauriRuntime } from '@/connection/gateway-connection';
import { Preferences } from '@/core/preferences';
import { MailOpenFacade } from '@/modules/bots/application/facades/mail-open.facade';
import { MailOpenUseCase } from '@/modules/bots/application/use-cases/mail-open.use-case';
import { MailOpenPort } from '@/modules/bots/core/ports/mail-open.port';
import {
  canOpenMail,
  mailOpenKey,
  mailOpenLine,
  mailOpenPlace,
  mailOpenTitle,
} from '@/modules/bots/core/rules/mail-open';
import { MailOpenAdapter } from '@/modules/bots/infrastructure/adapters/mail-open.adapter';

@Component({
  selector: 'fauve-gen-ui-mail',
  templateUrl: './gen-ui-mail.component.html',
  styleUrl: './gen-ui-mail.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [
    MailOpenFacade,
    MailOpenUseCase,
    { provide: MailOpenPort, useClass: MailOpenAdapter },
  ],
})
export class GenUiMail {
  protected readonly tr = translate;

  private readonly facade = inject(MailOpenFacade);
  private readonly preferences = inject(Preferences);
  private readonly place = computed(() =>
    mailOpenPlace(
      isTauriRuntime(),
      typeof navigator === 'undefined' ? '' : navigator.userAgent,
      typeof navigator === 'undefined' ? 0 : navigator.maxTouchPoints,
      this.preferences.mailApp(),
    ),
  );

  readonly mail = input.required<UiMail>();

  private readonly key = computed(() => mailOpenKey(this.mail()));
  readonly enabled = computed(() => canOpenMail(this.mail(), this.place()));
  readonly title = computed(() => mailOpenTitle(this.mail(), this.place()));
  readonly opening = computed(() => this.facade.opening(this.key()));
  readonly line = computed(() =>
    mailOpenLine(this.facade.outcome(this.key()), this.facade.failed(this.key())),
  );
  readonly failed = computed(() => this.facade.failed(this.key()));

  open(): void {
    if (this.enabled() && !this.opening()) {
      this.facade.open(this.mail());
    }
  }
}
