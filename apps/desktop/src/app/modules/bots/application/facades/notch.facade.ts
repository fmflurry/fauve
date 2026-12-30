import { DestroyRef, Injectable, inject } from '@angular/core';
import { Router } from '@angular/router';
import { EMPTY, Subscription, catchError, filter, mergeMap } from 'rxjs';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { CompanionFacade } from '@/modules/bots/application/facades/companion.facade';
import { HomeViewState } from '@/modules/bots/core/rules/home-view';
import { NotchPort, type NotchEvent } from '@/modules/bots/core/ports/notch.port';
import {
  attentionNotifies,
  notchNotice,
  parseNotchReply,
  type Attention,
} from '@/modules/bots/core/rules/notch-notice';

@Injectable()
export class NotchFacade {
  private readonly notch = inject(NotchPort);
  private readonly bots = inject(BotsFacade);
  private readonly companion = inject(CompanionFacade, { optional: true });
  private readonly router = inject(Router);
  private readonly home = inject(HomeViewState);
  private subscription: Subscription | null = null;
  private shownApprovalId: string | null = null;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.subscription?.unsubscribe());
  }

  start(): void {
    if (this.subscription !== null || !this.notch.available()) {
      return;
    }
    const subscription = new Subscription();
    subscription.add(
      this.bots.attention
        .pipe(
          mergeMap((attention) =>
            this.notch.windowFocused().pipe(
              filter((focused) => !focused),
              mergeMap(() => this.show(attention)),
              catchError(() => EMPTY),
            ),
          ),
        )
        .subscribe(),
    );
    subscription.add(this.notch.events().subscribe((event) => this.handle(event)));
    if (this.bots.approvalSettled) {
      subscription.add(
        this.bots.approvalSettled
          .pipe(
            filter((id) => id === this.shownApprovalId),
            mergeMap(() => {
              this.shownApprovalId = null;
              return this.notch.hide().pipe(catchError(() => EMPTY));
            }),
          )
          .subscribe(),
      );
    }
    this.subscription = subscription;
  }

  private show(attention: Attention) {
    const own = this.bots.bots().find((entry) => entry.id === attention.botId);
    const companion = this.companion?.golem() ?? null;
    const behind = companion !== null && companion.id !== attention.botId;
    // The companion asks on behalf of the others, and passes on what they send unasked. A golem
    // that the owner wrote to answers in its own name.
    if (behind && attention.kind === 'reply' && attention.direct !== true) return EMPTY;
    const bot = behind && attention.kind === 'approval' ? companion : own;
    if (bot === undefined || !attentionNotifies(bot, attention)) {
      return EMPTY;
    }
    this.shownApprovalId = attention.kind === 'approval' ? attention.approval.id : null;
    return this.notch.show(notchNotice(bot, attention));
  }

  private handle(event: NotchEvent): void {
    if (event.type === 'focus') {
      this.shownApprovalId = null;
      this.notch
        .hide()
        .pipe(catchError(() => EMPTY))
        .subscribe();
      return;
    }
    if (event.type === 'reply') {
      const reply = parseNotchReply(event.payload, this.knownIds());
      if (reply === null) {
        return;
      }
      this.openIfNeeded(reply.botId);
      this.bots.replyTo(null);
      this.bots.send(reply.text);
      return;
    }
    const botId = openedBotId(event.payload);
    if (botId === null || !this.knownIds().has(botId)) {
      return;
    }
    if (this.companion?.greets(botId) !== true) this.home.select('golems');
    if (this.router.url === '/') {
      this.openIfNeeded(botId);
      return;
    }
    void this.router.navigateByUrl('/').then(() => this.openIfNeeded(botId));
  }

  private openIfNeeded(botId: string): void {
    if (this.bots.selectedBotId() !== botId) {
      this.bots.selectBot(botId);
    }
  }

  private knownIds(): ReadonlySet<string> {
    return new Set(this.bots.bots().map((bot) => bot.id));
  }
}

function openedBotId(payload: unknown): string | null {
  if (typeof payload !== 'object' || payload === null) {
    return null;
  }
  const botId = (payload as Record<string, unknown>)['botId'];
  return typeof botId === 'string' ? botId : null;
}
