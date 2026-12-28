import { translate } from '@/core/i18n';
import { ChangeDetectionStrategy, Component, inject, InjectionToken, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import {
  GatewayConnection,
  hostedGatewayUrl,
  isTauriRuntime,
} from '@/connection/gateway-connection';

export const PAIRING_ORIGIN = new InjectionToken<string | null>('Hosted gateway origin', {
  factory: hostedGatewayUrl,
});

@Component({
  selector: 'fauve-pair-phone',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: ` <main>
    <img src="icon-192.png" alt="" width="58" height="58" />
    <h1>Fauve</h1>
    <p role="status">{{ message() || tr('Connecting your phone…') }}</p>
    @if (message()) {
      <a routerLink="/">{{ tr('Open Fauve') }}</a>
    }
  </main>`,
  styles: `
    :host {
      display: grid;
      place-items: center;
      min-height: 100dvh;
      background: radial-gradient(ellipse at center, #ff993c15, transparent 65%), var(--bg);
      color: var(--text);
    }
    main {
      max-width: 22rem;
      text-align: center;
      padding: 1.5rem;
      line-height: 1.5;
    }
    img {
      border-radius: 1rem;
    }
    p {
      color: var(--muted);
      margin: 1rem 0;
    }
    a {
      display: inline-block;
      background: var(--stone-ember);
      box-shadow: var(--stone-glow);
      color: var(--on-accent);
      padding: 0.7rem 1rem;
      border-radius: var(--pebble);
      font-weight: 650;
      text-decoration: none;
    }
  `,
})
export class PairPhone {
  protected readonly tr = translate;

  private readonly connection = inject(GatewayConnection);
  private readonly router = inject(Router);
  readonly message = signal('');
  constructor() {
    const code = window.location.hash.slice(1);
    window.history.replaceState(window.history.state, '', '/pair');
    void this.connect(code, inject(PAIRING_ORIGIN));
  }

  private async connect(code: string, origin: string | null): Promise<void> {
    if (isTauriRuntime() || !origin?.startsWith('https://') || !/^[A-Z2-9]{8}$/.test(code)) {
      this.message.set(translate('Scan a new QR code from your gateway to connect this phone.'));
      return;
    }
    try {
      await this.connection.prepare();
      if (this.connection.connections().length) {
        this.message.set(
          translate('Fauve is already set up in this browser. Your connections are unchanged.'),
        );
        return;
      }
      await this.connection.pair(origin, code);
    } catch {
      this.message.set(
        translate(
          'Could not connect. Check your private network and scan a new code. Each code works only once.',
        ),
      );
      return;
    }
    const id = this.connection.activeId();
    if (!id || !this.connection.tokenKept(id)) {
      this.message.set(
        translate(
          'Connected for this session. Allow site storage to stay connected on this phone.',
        ),
      );
      return;
    }
    await this.router.navigateByUrl('/', { replaceUrl: true });
  }
}
