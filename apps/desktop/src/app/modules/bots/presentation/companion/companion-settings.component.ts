import { translate } from '@/core/i18n';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { CompanionFacade } from '@/modules/bots/application/facades/companion.facade';
import { HomeViewState, type Entry } from '@/modules/bots/core/rules/home-view';
import { ConfirmDialog } from '@/modules/bots/presentation/confirm-dialog/confirm-dialog.component';
import { CompanionPortrait } from './companion-portrait.component';

const doors: readonly { readonly id: Entry; readonly name: string; readonly about: string }[] = [
  {
    id: 'companion',
    get name() {
      return translate('Your golem');
    },
    get about() {
      return translate('One golem to talk to. The others work behind it.');
    },
  },
  {
    id: 'workshop',
    get name() {
      return translate('The golem list');
    },
    get about() {
      return translate('Every golem, with its own chat.');
    },
  },
];

@Component({
  selector: 'fauve-companion-settings',
  imports: [CompanionPortrait, ConfirmDialog],
  templateUrl: './companion-settings.component.html',
  styleUrl: './companion-settings.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CompanionSettings {
  protected readonly tr = translate;

  protected readonly companion = inject(CompanionFacade);
  protected readonly home = inject(HomeViewState);
  private readonly router = inject(Router);
  protected readonly doors = doors;
  protected readonly retiring = signal(false);
  protected readonly unavailable = computed(() => this.companion.stage() === 'unavailable');

  protected open(reshape: boolean): void {
    this.companion.reshaping.set(reshape);
    this.home.meet();
    void this.router.navigateByUrl('/');
  }

  protected retire(): void {
    this.retiring.set(false);
    this.companion.retire();
  }
}
