import { Injectable, inject } from '@angular/core';
import { Router } from '@angular/router';
import { ScreenHistory } from '@/core/screen-history';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { CompanionFacade } from '@/modules/bots/application/facades/companion.facade';
import { SessionsFacade } from '@/modules/bots/application/facades/sessions.facade';
import { HomeViewState } from '@/modules/bots/core/rules/home-view';
import { MessageTarget } from '@/modules/bots/core/rules/message-target';
import { placeAt } from '@/modules/bots/core/rules/places';
import { SidebarState } from '@/modules/bots/core/rules/sidebar-state';

export type Place = {
  readonly kind: 'chat' | 'channel' | 'card';
  readonly placeId: string;
  readonly id: string | null;
};

@Injectable()
export class PlaceOpener {
  private readonly router = inject(Router);
  private readonly bots = inject(BotsFacade);
  private readonly companion = inject(CompanionFacade, { optional: true });
  private readonly sessions = inject(SessionsFacade);
  private readonly home = inject(HomeViewState);
  private readonly sidebar = inject(SidebarState);
  private readonly target = inject(MessageTarget);
  private readonly screens = inject(ScreenHistory);

  // The dialog that asks is on the history stack: it has to leave it first.
  openAfterDialog(place: Place): void {
    setTimeout(() => this.screens.navigateAfterClose(() => this.open(place)));
  }

  open({ kind, placeId, id }: Place): void {
    this.target.want(null);
    if (kind === 'card') {
      void this.router.navigate(['/boards', placeId], { queryParams: { cardId: id } });
      return;
    }
    if (id !== null) {
      this.target.want({ kind, placeId, id });
    }
    if (kind === 'channel') {
      const here = placeAt(this.router.url);
      if (here?.kind === 'threads' && here.id === placeId) return;
      void this.router.navigate(['/channels', placeId]);
      return;
    }
    void this.router.navigate(['/']).then(() => {
      this.sessions.clearFilter();
      if (this.companion?.greets(placeId) === true) {
        return;
      }
      this.home.select('golems');
      if (this.sidebar.phone() && this.sidebar.panelOpen()) {
        this.sidebar.togglePanel();
      }
      this.sidebar.showChat();
      this.bots.selectBot(placeId);
    });
  }
}
