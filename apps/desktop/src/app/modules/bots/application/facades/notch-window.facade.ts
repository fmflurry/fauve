import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import { EMPTY, Subscription, catchError, type Observable } from 'rxjs';
import { NotchWindowPort } from '@/modules/bots/core/ports/notch.port';
import { parseNotchNotice, type NotchNotice } from '@/modules/bots/core/rules/notch-notice';

export const notchLingerMs = 8000;

@Injectable()
export class NotchWindowFacade {
  private readonly port = inject(NotchWindowPort);
  private readonly noticeState = signal<NotchNotice | null>(null);
  private readonly expandedState = signal(false);
  private readonly topInsetState = signal(0);
  private readonly subscription = new Subscription();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private hovered = false;
  private body = 0;

  readonly notice = this.noticeState.asReadonly();
  readonly expanded = this.expandedState.asReadonly();
  readonly topInset = this.topInsetState.asReadonly();

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.subscription.unsubscribe();
      this.stopTimer();
    });
  }

  start(): void {
    this.subscription.add(
      this.port.current().subscribe(({ notice, topInset }) => {
        this.topInsetState.set(Number.isFinite(topInset) && topInset > 0 ? topInset : 0);
        this.present(notice);
      }),
    );
    this.subscription.add(this.port.notices().subscribe((notice) => this.present(notice)));
  }

  hover(inside: boolean): void {
    this.hovered = inside;
    this.restartTimer();
  }

  openReply(): void {
    if (this.noticeState() === null) {
      return;
    }
    this.expandedState.set(true);
    this.stopTimer();
  }

  closeReply(): void {
    this.expandedState.set(false);
    this.restartTimer();
  }

  resize(body: number): void {
    const rounded = Math.ceil(body);
    if (!Number.isFinite(rounded) || rounded <= 0 || rounded === this.body) {
      return;
    }
    this.body = rounded;
    this.fire(this.port.layout(rounded));
  }

  send(text: string): void {
    const notice = this.noticeState();
    const trimmed = text.trim();
    if (notice === null || trimmed.length === 0) {
      return;
    }
    this.clear();
    this.fire(this.port.reply(notice.botId, trimmed));
  }

  open(): void {
    const notice = this.noticeState();
    if (notice === null) {
      return;
    }
    this.clear();
    this.fire(this.port.open(notice.botId));
  }

  dismiss(): void {
    this.clear();
    this.fire(this.port.dismiss());
  }

  private present(value: unknown): void {
    const notice = parseNotchNotice(value);
    if (notice === null || this.expandedState()) {
      return;
    }
    this.noticeState.set(notice);
    this.expandedState.set(false);
    this.restartTimer();
  }

  private clear(): void {
    this.stopTimer();
    this.body = 0;
    this.noticeState.set(null);
    this.expandedState.set(false);
  }

  private restartTimer(): void {
    this.stopTimer();
    if (this.hovered || this.expandedState() || this.noticeState() === null) {
      return;
    }
    this.timer = setTimeout(() => this.dismiss(), notchLingerMs);
  }

  private stopTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private fire(call: Observable<void>): void {
    call.pipe(catchError(() => EMPTY)).subscribe();
  }
}
