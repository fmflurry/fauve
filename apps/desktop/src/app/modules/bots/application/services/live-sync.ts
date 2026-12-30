import { PluginChanges } from './plugin-changes';
import { ShoppingChanges } from '@/modules/bots/application/services/shopping-changes';
import { DOCUMENT, DestroyRef, Injectable, effect, inject, untracked } from '@angular/core';
import type { Subscription } from 'rxjs';
import { GatewayConnection } from '@/connection/gateway-connection';
import { HostSetup } from '@/connection/host-setup';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { ActivityStore } from '@/modules/bots/application/store/activity.store';
import { ComputerControlStore } from '@/modules/bots/application/store/computer-control.store';
import { ContextGaugeFacade } from '@/modules/bots/application/facades/context-gauge.facade';
import { BoardChanges } from '@/modules/bots/application/services/board-changes';
import { ChannelChanges } from '@/modules/bots/application/services/channel-changes';
import { PlaceRoute } from '@/modules/bots/application/services/place-route';
import { SessionChanges } from '@/modules/bots/application/services/session-changes';
import { SketchChanges } from '@/modules/bots/application/services/sketch-changes';
import { BotEventsPort } from '@/modules/bots/core/ports/bot-events.port';

@Injectable()
export class LiveSync {
  private readonly port = inject(BotEventsPort);
  private readonly facade = inject(BotsFacade);
  private readonly gauges = inject(ContextGaugeFacade);
  private readonly machineControl = inject(ComputerControlStore);
  private readonly activity = inject(ActivityStore);
  private readonly boards = inject(BoardChanges);
  private readonly channels = inject(ChannelChanges);
  private readonly sessions = inject(SessionChanges);
  private readonly plugins = inject(PluginChanges);
  private readonly shopping = inject(ShoppingChanges);
  private readonly sketches = inject(SketchChanges);
  private readonly places = inject(PlaceRoute);
  private readonly connection = inject(GatewayConnection);
  private readonly host = inject(HostSetup);
  private readonly document = inject(DOCUMENT);
  private subscription: Subscription | null = null;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private run = 0;
  private open = false;
  private connecting = false;
  private failures = 0;
  private lastSync = Number.NEGATIVE_INFINITY;

  constructor() {
    effect(() => {
      this.connection.activeId();
      if (this.host.wizard()) {
        untracked(() => this.stop());
        return;
      }
      untracked(() => {
        this.failures = 0;
        this.restart();
      });
    });
    const visible = (): void => {
      const now = Date.now();
      if (this.document.visibilityState !== 'visible' || now - this.lastSync < syncGapMs) {
        return;
      }
      this.lastSync = now;
      if (this.host.wizard()) {
        return;
      }
      this.facade.syncOpen();
      this.shopping.next();
      this.plugins.next();
      if (!this.open && !this.connecting) {
        this.restart();
      }
    };
    const online = (): void => {
      if (!this.host.wizard()) {
        this.restart();
      }
    };
    const view = this.document.defaultView;
    this.document.addEventListener('visibilitychange', visible);
    view?.addEventListener('focus', visible);
    view?.addEventListener('online', online);
    inject(DestroyRef).onDestroy(() => {
      this.document.removeEventListener('visibilitychange', visible);
      view?.removeEventListener('focus', visible);
      view?.removeEventListener('online', online);
      this.stop();
    });
  }

  private stop(): void {
    this.facade.forgetWorking();
    this.run += 1;
    this.open = false;
    this.connecting = false;
    this.subscription?.unsubscribe();
    this.subscription = null;
    if (this.retry !== null) {
      clearTimeout(this.retry);
      this.retry = null;
    }
  }

  private restart(): void {
    this.stop();
    const run = this.run;
    this.connecting = true;
    void Promise.all([
      this.host.wizardPending().catch(() => false),
      this.connection.prepare().catch(() => undefined),
    ]).then(([wizard]) => {
      if (run !== this.run) {
        return;
      }
      if (wizard) {
        this.connecting = false;
        return;
      }
      // The companion can be waiting for its first golem before it mounts the chat.
      // A stalled event stream must not prevent the initial connection check.
      if (this.connection.activeId() && this.facade.connectionStatus() === null) {
        this.facade.loadBots();
      }
      this.subscription = this.port.events().subscribe({
        next: (event) => {
          if (event.type === 'open') {
            this.open = true;
            this.connecting = false;
            this.failures = 0;
            this.lastSync = Date.now();
            this.facade.forgetWorking();
            this.machineControl.clear('CONTROLS');
            this.activity.clear('COUNTS');
            this.facade.syncOpen();
            this.boards.tell(null);
            this.sessions.tell(null);
            this.sketches.tell();
            this.shopping.next();
            this.plugins.next();
            this.channels.tell(null);
          } else if (event.type === 'plugins') {
            this.plugins.next();
          } else if (event.type === 'shopping') {
            this.shopping.next();
          } else if (event.type === 'sketches') {
            this.sketches.tell();
          } else if (event.type === 'channel') {
            this.channels.tell(event.channelId);
          } else if (event.type === 'board') {
            this.boards.tell(event.boardId);
          } else if (event.type === 'sessions') {
            this.sessions.tell(event.botId);
          } else if (event.type === 'working') {
            this.facade.markWorking(event.botId, event.working);
          } else if (event.type === 'turns') {
            this.facade.markTurns(event.botId, event.turns, event.reply);
            if (event.approvalId) this.facade.announceApproval(event.botId, event.approvalId);
          } else if (event.type === 'approval') {
            this.facade.applyApprovalChange(event.botId, event.approvalId, event.status);
          } else if (event.type === 'context') {
            this.gauges.apply(event.botId, event.context);
          } else if (event.type === 'computer') {
            this.machineControl.updateKeyedOne('CONTROLS', event.botId, event.control);
          } else if (event.type === 'activity') {
            this.activity.update('COUNTS', { data: event.counts });
          } else if (event.type === 'show') {
            this.places.show(event.place);
          } else {
            this.facade.syncBot(event.botId);
          }
        },
        error: () => this.retryLater(run),
        complete: () => this.retryLater(run),
      });
    });
  }

  private retryLater(run: number): void {
    if (run !== this.run) {
      return;
    }
    this.open = false;
    this.connecting = false;
    this.facade.forgetWorking();
    this.activity.clear('COUNTS');
    const delay = Math.min(retryFirstMs * 2 ** this.failures, retryMaxMs);
    this.failures += 1;
    this.retry = setTimeout(() => {
      this.retry = null;
      if (run === this.run) {
        this.restart();
      }
    }, delay);
  }
}

const retryFirstMs = 5_000;
const retryMaxMs = 60_000;
const syncGapMs = 1_000;
