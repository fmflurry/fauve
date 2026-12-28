import { translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  output,
  signal,
  untracked,
} from '@angular/core';
import { looksLikeEmail } from '@fauve/shared';
import {
  browserCardFieldMax,
  browserCardMessage,
  browserCardTextMax,
  type BrowserCardAction,
  type BrowserCardSecret,
} from '@fauve/shared/browser-card';
import { BrowserCardFacade } from '@/modules/bots/application/facades/browser-card.facade';
import { BrowserControlFacade } from '@/modules/bots/application/facades/browser-control.facade';
import { BrowserCardUseCase } from '@/modules/bots/application/use-cases/browser-card.use-case';
import { BrowserCardPort } from '@/modules/bots/core/ports/browser-card.port';
import { BrowserCardGatewayAdapter } from '@/modules/bots/infrastructure/adapters/browser-card-gateway.adapter';
import type { KeepSecret } from '@/modules/bots/presentation/gen-ui/gen-ui.component';

export const browserCardRefreshMs = [5_000, 15_000] as const;

const quotedSecretMinLength = 4;

const noThumbnailText = {
  get no_page() {
    return translate('No page open yet');
  },
  get secret_site() {
    return translate('No preview on a site with a vault secret');
  },
  get unavailable() {
    return translate('No preview from this browser');
  },
} as const;

@Component({
  selector: 'fauve-gen-ui-browser',
  templateUrl: './gen-ui-browser.component.html',
  styleUrl: './gen-ui-browser.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [
    BrowserCardFacade,
    BrowserControlFacade,
    BrowserCardUseCase,
    { provide: BrowserCardPort, useClass: BrowserCardGatewayAdapter },
  ],
})
export class GenUiBrowser {
  protected readonly tr = translate;

  private readonly facade = inject(BrowserCardFacade);
  private readonly control = inject(BrowserControlFacade);

  readonly botId = input.required<string>();
  readonly url = input('');
  readonly secrets = input<readonly BrowserCardSecret[]>([]);
  readonly hosts = input<readonly string[] | null>(null);
  readonly draft = input(false);
  readonly keepSecret = input<KeepSecret | null>(null);
  readonly send = output<string>();

  readonly fieldMax = browserCardFieldMax;
  readonly textMax = browserCardTextMax;

  readonly card = computed(() => this.facade.card(this.botId()));
  readonly loading = computed(() => this.facade.loading(this.botId()));
  readonly readError = computed(() => this.facade.error(this.botId()));
  readonly placeholder = computed(() => {
    const card = this.card();
    if (card === null) {
      return this.loading() ? translate('Reading the browser…') : translate('No page open yet');
    }
    return noThumbnailText[card.noThumbnail ?? 'unavailable'];
  });

  readonly controlled = computed(() => this.control.phase(this.botId()) === 'taken_over');
  readonly controlChanging = computed(() => this.control.changing(this.botId()));
  readonly controlError = computed(() => this.control.error(this.botId()));

  readonly address = linkedSignal(() => this.url());
  readonly typeField = signal('');
  readonly typeText = signal('');
  readonly clickTarget = signal('');
  readonly secretName = linkedSignal(() => this.secrets()[0]?.name ?? '');
  readonly secretField = signal('');
  private readonly secretValue = signal('');
  readonly revealed = signal(false);
  readonly storing = signal(false);
  readonly stored = signal<string | null>(null);
  readonly error = signal<string | null>(null);

  readonly chosen = computed(
    () => this.secrets().find((secret) => secret.name === this.secretName()) ?? null,
  );
  readonly secretType = computed(() => {
    const kind = this.chosen()?.kind ?? 'password';
    return kind === 'password' && !this.revealed()
      ? 'password'
      : kind === 'email'
        ? 'email'
        : 'text';
  });
  readonly secretTarget = computed(() => {
    const hosts = this.hosts() ?? [];
    return hosts.length > 0
      ? translate('For {0}', hosts.join(', '))
      : translate("For the page this agent's browser has open");
  });

  private timers: ReturnType<typeof setTimeout>[] = [];

  constructor() {
    effect(() => {
      const botId = this.botId();
      untracked(() => this.facade.load(botId));
    });
    let shown: string | null = null;
    effect(() => {
      const now = this.control.shown();
      const back = shown !== null && now === null && shown === untracked(this.botId);
      shown = now;
      if (back) {
        untracked(() => this.refresh());
      }
    });
    inject(DestroyRef).onDestroy(() => this.clearTimers());
  }

  takeControl(): void {
    if (this.draft() || this.controlChanging()) {
      return;
    }
    if (this.controlled()) {
      this.control.show(this.botId());
      return;
    }
    this.control.takeControl(this.botId());
  }

  release(): void {
    if (this.draft()) {
      return;
    }
    this.control.release(this.botId());
    this.clearTimers();
    this.timers = browserCardRefreshMs.map((delay) => setTimeout(() => this.refresh(), delay));
  }

  value(): string {
    return this.secretValue();
  }

  onText(
    target: 'address' | 'typeField' | 'typeText' | 'clickTarget' | 'secretField',
    event: Event,
  ): void {
    this[target].set((event.target as HTMLInputElement).value);
    this.error.set(null);
  }

  onSecret(event: Event): void {
    this.secretValue.set((event.target as HTMLInputElement).value.slice(0, browserCardTextMax));
    this.stored.set(null);
    this.error.set(null);
  }

  onPick(event: Event): void {
    this.secretName.set((event.target as HTMLSelectElement).value);
    this.secretValue.set('');
    this.revealed.set(false);
    this.stored.set(null);
    this.error.set(null);
  }

  refresh(): void {
    this.facade.load(this.botId());
  }

  open(event: Event): void {
    event.preventDefault();
    const url = this.address().trim();
    if (url.length > 0) {
      this.dispatch({ kind: 'open', url });
    }
  }

  read(): void {
    this.dispatch({ kind: 'read' });
  }

  type(event: Event): void {
    event.preventDefault();
    const text = this.typeText();
    if (text.length === 0) {
      return;
    }
    const pending = this.secretValue();
    if (pending.length >= quotedSecretMinLength && text.includes(pending)) {
      this.error.set(
        translate('This text holds the secret below, so it was not sent. Use Fill instead.'),
      );
      return;
    }
    this.dispatch({ kind: 'type', field: this.typeField(), text });
    this.typeText.set('');
  }

  click(event: Event): void {
    event.preventDefault();
    const target = this.clickTarget().trim();
    if (target.length > 0) {
      this.dispatch({ kind: 'click', target });
    }
  }

  fill(event: Event): void {
    event.preventDefault();
    const secret = this.chosen();
    if (secret === null || this.storing() || this.draft()) {
      return;
    }
    const action: BrowserCardAction = {
      kind: 'secret',
      field: this.secretField(),
      name: secret.name,
    };
    const value = this.secretValue();
    if (value.length === 0) {
      this.dispatch(action);
      return;
    }
    if (secret.kind === 'email' && !looksLikeEmail(value)) {
      this.error.set(translate('This does not look like an email, so nothing was stored or sent.'));
      return;
    }
    const keep = this.keepSecret();
    if (keep === null) {
      this.error.set(translate('This chat cannot store a secret, so nothing was sent.'));
      return;
    }
    this.storing.set(true);
    this.error.set(null);
    const hosts = this.hosts();
    keep(secret.name, value, hosts !== null && hosts.length > 0 ? { hosts } : null).then(
      () => {
        this.storing.set(false);
        this.secretValue.set('');
        this.revealed.set(false);
        this.stored.set(secret.name);
        this.dispatch(action);
      },
      (error: unknown) => {
        this.storing.set(false);
        const reason =
          error instanceof Error && error.message.length > 0 ? ` ${error.message}` : '';
        this.error.set(translate('The secret was not stored, so nothing was sent.{0}', reason));
      },
    );
  }

  private dispatch(action: BrowserCardAction): void {
    if (this.draft()) {
      return;
    }
    this.error.set(null);
    this.send.emit(browserCardMessage(action));
    this.clearTimers();
    this.timers = browserCardRefreshMs.map((delay) => setTimeout(() => this.refresh(), delay));
  }

  private clearTimers(): void {
    for (const timer of this.timers) {
      clearTimeout(timer);
    }
    this.timers = [];
  }
}
