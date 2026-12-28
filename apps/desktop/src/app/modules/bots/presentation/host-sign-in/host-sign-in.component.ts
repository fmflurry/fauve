import { HarnessLogo } from '../harness-logo.directive';
import { translate } from '@/core/i18n';
import { ChangeDetectionStrategy, Component, inject, input, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { openExternal } from '@/context-menu/clipboard';
import { ProviderSignInFacade } from '@/modules/bots/application/facades/provider-sign-in.facade';

@Component({
  imports: [HarnessLogo],
  selector: 'fauve-host-sign-in',
  templateUrl: './host-sign-in.component.html',
  styleUrl: './host-sign-in.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    role: 'group',
    '[attr.aria-label]': "label() ? 'Sign in to ' + label() : 'Sign in on the host'",
  },
})
export class HostSignIn {
  protected readonly tr = translate;

  private static nextId = 0;
  readonly agent = input.required<string>();
  readonly label = input<string>();
  protected readonly codeId = 'host-sign-in-code-' + HostSignIn.nextId++;
  protected readonly login = inject(ProviderSignInFacade);
  protected readonly complete = signal(false);

  constructor() {
    this.login.signedIn.pipe(takeUntilDestroyed()).subscribe((agent) => {
      if (agent === this.agent()) this.complete.set(true);
    });
  }

  openSignInPage(event: Event, url: string): void {
    event.preventDefault();
    if (URL.canParse(url) && new URL(url).protocol === 'https:') {
      openExternal(url).catch(() => undefined);
    }
  }

  submitSignInCode(event: Event): void {
    event.preventDefault();
    const form = event.target instanceof HTMLFormElement ? event.target : null;
    const field = form?.elements.namedItem('code');
    if (!(field instanceof HTMLInputElement) || field.value.trim() === '') {
      return;
    }
    this.login.submitCode(field.value);
    field.value = '';
  }
}
