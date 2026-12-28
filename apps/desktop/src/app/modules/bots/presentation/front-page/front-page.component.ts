import { NgComponentOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  InjectionToken,
  PendingTasks,
  computed,
  effect,
  inject,
  signal,
  type Type,
} from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { GatewayConnection } from '@/connection/gateway-connection';
import { translate } from '@/core/i18n';
import { CompanionFacade } from '@/modules/bots/application/facades/companion.facade';
import { PlaceRoute } from '@/modules/bots/application/services/place-route';
import { HomeViewState } from '@/modules/bots/core/rules/home-view';

export const companionPage = new InjectionToken<() => Promise<Type<unknown>>>('CompanionPage', {
  factory: () => () =>
    import('@/modules/bots/presentation/companion/companion-home.component').then(
      (module) => module.CompanionHome,
    ),
});

/**
 * The companion is the front door, and the boards, channels, sketches and plugins open beside it.
 * It holds their outlet itself, so the golem stays on screen from one to the next. Without a
 * companion in front, the same addresses open the workshop.
 */
@Component({
  selector: 'fauve-front-page',
  imports: [NgComponentOutlet, RouterOutlet],
  template: `
    @if (!met()) {
      <router-outlet />
    } @else if (page(); as companion) {
      <ng-container *ngComponentOutlet="companion" />
    } @else {
      <div class="startup-skeleton" role="status" [attr.aria-label]="tr('Loading…')"></div>
    }
  `,
  styles: `
    :host {
      display: contents;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FrontPage {
  protected readonly tr = translate;
  private readonly home = inject(HomeViewState);
  private readonly companion = inject(CompanionFacade, { optional: true });
  private readonly connection = inject(GatewayConnection, { optional: true });
  private readonly open = inject(PlaceRoute);
  private readonly load = inject(companionPage);
  private readonly tasks = inject(PendingTasks);
  protected readonly page = signal<Type<unknown> | null>(null);
  protected readonly met = computed(
    () =>
      this.home.met() &&
      this.companion !== null &&
      this.companion.stage() !== 'unavailable' &&
      (this.connection?.connections().length ?? 0) > 0 &&
      // Before the first golem is shaped, nobody is there to present a board.
      (this.open.place() === null || this.companion.face() !== null),
  );

  constructor() {
    let asked = false;
    effect(() => {
      if (asked || !this.met()) return;
      asked = true;
      const loading = this.tasks.add();
      void this.load()
        .then((page) => this.page.set(page))
        .catch(() => {
          asked = false;
          this.home.select('golems');
        })
        .finally(loading);
    });
  }
}
