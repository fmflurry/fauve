import { agendaId } from '@fauve/shared';
import { DestroyRef, Injectable, inject } from '@angular/core';
import { Router } from '@angular/router';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { CompanionFacade } from '@/modules/bots/application/facades/companion.facade';
import { SessionsFacade } from '@/modules/bots/application/facades/sessions.facade';
import { BoardChanges } from '@/modules/bots/application/services/board-changes';
import { ChannelChanges } from '@/modules/bots/application/services/channel-changes';
import { BrowserPushPort } from '@/modules/bots/core/ports/browser-push.port';
import { GatewayUrlPort } from '@/modules/bots/core/ports/gateway-url.port';
import { SidebarState } from '@/modules/bots/core/rules/sidebar-state';
import { HomeViewState } from '@/modules/bots/core/rules/home-view';

@Injectable()
export class NotificationTaps {
  private readonly push = inject(BrowserPushPort);
  private readonly bots = inject(BotsFacade);
  private readonly companion = inject(CompanionFacade, { optional: true });
  private readonly destroyRef = inject(DestroyRef);
  private readonly router = inject(Router);
  private readonly gateway = inject(GatewayUrlPort);
  private readonly sidebar = inject(SidebarState);
  private readonly home = inject(HomeViewState);
  private readonly sessions = inject(SessionsFacade);
  private readonly boards = inject(BoardChanges);
  private readonly channels = inject(ChannelChanges);

  follow(): void {
    let latest = 0;
    const launched = this.push.launchBot();
    if (launched !== null) {
      this.showChat(launched);
      void this.gateway.prepare().then(() => {
        if (latest === 0 && !this.destroyRef.destroyed) this.bots.selectBot(launched);
      });
    }
    this.destroyRef.onDestroy(
      this.push.onTap((botId, target) => {
        const tap = ++latest;
        if (!target && botId !== null) this.showChat(botId);
        void this.gateway.prepare().then(() => {
          if (tap !== latest || this.destroyRef.destroyed) return;
          if (target?.kind === 'agenda') {
            void this.router.navigate(['/plugins'], {
              queryParams: { plugin: agendaId, day: target.day },
            });
          } else if (target?.kind === 'channel') {
            this.channels.tell(target.channelId);
            void this.router.navigate(['/channels', target.channelId]);
          } else if (target?.kind === 'card') {
            this.boards.tell(target.boardId);
            void this.router.navigate(['/boards', target.boardId], {
              queryParams: { cardId: target.cardId },
            });
          } else if (botId !== null) {
            this.sessions.clearFilter();
            this.bots.selectBot(botId);
            this.bots.syncBot(botId);
            void this.router.navigate(['/']);
          }
        });
      }),
    );
  }

  private showChat(botId: string): void {
    if (this.companion?.greets(botId) === true) return;
    if (this.sidebar.phone() && this.sidebar.panelOpen()) this.sidebar.togglePanel();
    this.sidebar.showChat();
    this.home.select('golems');
  }
}
