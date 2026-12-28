import { translate } from '@/core/i18n';
import { Injectable, inject, signal } from '@angular/core';
import type { BrowserCopyResult, BrowserInput } from '@fauve/shared';
import {
  EMPTY,
  Subject,
  catchError,
  concatMap,
  defer,
  finalize,
  tap,
  type Observable,
  type Subscription,
} from 'rxjs';
import {
  BrowserLivePort,
  type LiveEvent,
  type LiveTab,
} from '@/modules/bots/core/ports/browser-live.port';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';
import { pasteParts } from '@/modules/bots/core/rules/browser-clipboard';

export type LiveState = 'connecting' | 'live' | 'reconnecting' | 'unavailable';

const retryMs = 2_000;
const gatherMs = 120;
const pendingTabMs = 2_000;

@Injectable()
export class BrowserLiveFacade {
  private readonly port = inject(BrowserLivePort);
  private botId: string | null = null;
  private stream: Subscription | null = null;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private typed = '';
  private typeTimer: ReturnType<typeof setTimeout> | null = null;
  private typedTabId: string | null = null;
  private wheel: { x: number; y: number; dx: number; dy: number } | null = null;
  private wheelTimer: ReturnType<typeof setTimeout> | null = null;
  private wheelTabId: string | null = null;
  private shownFrameTabId: string | null = null;
  private pendingTabId: string | null = null;
  private pendingTimer: ReturnType<typeof setTimeout> | null = null;
  private queue = new Subject<{ request: Observable<unknown>; counts: boolean }>();
  private sending: Subscription | null = null;

  readonly frame = signal<string | null>(null);
  readonly url = signal<string | null>(null);
  readonly tabs = signal<readonly LiveTab[]>([]);
  readonly activeTabId = signal<string | null>(null);
  readonly state = signal<LiveState>('connecting');
  readonly reason = signal<string | null>(null);
  readonly pending = signal(0);
  readonly error = signal<string | null>(null);

  watch(botId: string): void {
    this.stop();
    this.botId = botId;
    this.connect(botId);
  }

  stop(): void {
    this.sending?.unsubscribe();
    this.sending = null;
    this.queue = new Subject();
    this.pending.set(0);
    this.typed = '';
    this.typedTabId = null;
    this.wheelTabId = null;
    this.shownFrameTabId = null;
    this.aimAtNextView(null);
    this.stream?.unsubscribe();
    this.stream = null;
    for (const timer of [this.retry, this.typeTimer, this.wheelTimer]) {
      if (timer !== null) {
        clearTimeout(timer);
      }
    }
    this.retry = this.typeTimer = this.wheelTimer = null;
    this.wheel = null;
    this.showFrame(null);
    this.url.set(null);
    this.tabs.set([]);
    this.activeTabId.set(null);
    this.botId = null;
    this.state.set('connecting');
    this.reason.set(null);
    this.error.set(null);
  }

  send(input: BrowserInput): void {
    this.flushText();
    this.post(input);
  }

  type(text: string): void {
    this.typedTabId ??= this.aimedAt();
    this.typed += text;
    if (this.typeTimer !== null) {
      clearTimeout(this.typeTimer);
    }
    if (this.typed.length >= 400) {
      this.flushText();
      return;
    }
    this.typeTimer = setTimeout(() => this.flushText(), gatherMs);
  }

  paste(text: string): boolean {
    const parts = pasteParts(text);
    if (parts === null) {
      return false;
    }
    this.flushText();
    const tabId = this.aimedAt();
    for (const part of parts) {
      this.post(
        tabId === null ? { kind: 'paste', text: part } : { kind: 'paste', text: part, tabId },
      );
    }
    return true;
  }

  copy(cut = false): Promise<BrowserCopyResult> {
    const botId = this.botId;
    if (botId === null) {
      return Promise.reject(new Error(translate('The golem browser is not open')));
    }
    this.flushText();
    const tabId = this.aimedAt();
    const body = tabId === null ? { cut } : { cut, tabId };
    return new Promise((resolve, reject) => {
      this.enqueue(
        defer(() => this.port.copy(botId, body)).pipe(
          tap({ next: resolve, error: (error: unknown) => reject(new Error(message(error))) }),
        ),
        true,
      );
    });
  }

  scroll(x: number, y: number, dx: number, dy: number): void {
    this.wheelTabId ??= this.aimedAt();
    const add = (left: number, right: number): number =>
      Math.max(-2000, Math.min(2000, left + right));
    this.wheel =
      this.wheel === null
        ? { x, y, dx: add(0, dx), dy: add(0, dy) }
        : { x, y, dx: add(this.wheel.dx, dx), dy: add(this.wheel.dy, dy) };
    this.wheelTimer ??= setTimeout(() => this.flushWheel(), gatherMs);
  }

  fit(width: number, height: number): void {
    this.post({ kind: 'viewport', width, height }, false);
  }

  selectTab(tabId: string): void {
    this.aimAtNextView(tabId);
    this.post({ kind: 'tab-select', tabId });
  }

  closeTab(tabId: string): void {
    if (tabId === this.activeTabId()) {
      const tabs = this.tabs();
      const at = tabs.findIndex((tab) => tab.id === tabId);
      this.aimAtNextView((tabs[at + 1] ?? tabs[at - 1])?.id ?? null);
    }
    this.post({ kind: 'tab-close', tabId });
  }

  openTab(): void {
    this.aimAtNextView(null);
    this.post({ kind: 'tab-open' });
  }

  private aimedAt(): string | null {
    return this.pendingTabId ?? this.shownFrameTabId ?? this.activeTabId();
  }

  private aimAtNextView(tabId: string | null): void {
    if (this.pendingTimer !== null) {
      clearTimeout(this.pendingTimer);
      this.pendingTimer = null;
    }
    this.pendingTabId = tabId;
    if (tabId !== null) {
      this.pendingTimer = setTimeout(() => {
        this.pendingTabId = null;
        this.pendingTimer = null;
      }, pendingTabMs);
    }
  }

  private connect(botId: string): void {
    this.retry = null;
    this.stream = this.port.live(botId).subscribe({
      next: (event: LiveEvent) => {
        this.apply(event);
      },
      error: (error: unknown) => {
        if (error instanceof GatewayRequestError && error.code === 'browser_live_unsupported') {
          this.state.set('unavailable');
          this.reason.set(message(error));
          return;
        }
        this.drop(botId, message(error));
      },
      complete: () => this.drop(botId, null),
    });
  }

  private apply(event: LiveEvent): void {
    if (event.type === 'frame') {
      const shown = this.activeTabId();
      if (
        this.state() === 'live' &&
        event.tabId !== null &&
        shown !== null &&
        event.tabId !== shown
      ) {
        return;
      }
      this.showFrame(event.jpeg);
      if (event.tabId !== null) {
        this.shownFrameTabId = event.tabId;
        if (event.tabId === this.pendingTabId) {
          this.aimAtNextView(null);
        }
      }
      this.url.set(event.url);
      this.state.set('live');
      this.reason.set(null);
      return;
    }
    this.tabs.set(event.tabs);
    this.activeTabId.set(event.activeId);
    if (
      this.pendingTabId !== null &&
      (event.activeId !== this.pendingTabId ||
        !event.tabs.some((tab) => tab.id === this.pendingTabId))
    ) {
      this.aimAtNextView(null);
    }
    const active = event.tabs.find((tab) => tab.id === event.activeId);
    if (active !== undefined) {
      this.url.set(active.url.length > 0 ? active.url : null);
    }
    this.state.set('live');
    this.reason.set(null);
  }

  private drop(botId: string, reason: string | null): void {
    if (this.botId !== botId) {
      return;
    }
    this.stream = null;
    this.state.set('reconnecting');
    this.reason.set(reason);
    this.retry = setTimeout(() => this.connect(botId), retryMs);
  }

  private flushText(): void {
    if (this.typeTimer !== null) {
      clearTimeout(this.typeTimer);
      this.typeTimer = null;
    }
    if (this.typed.length > 0) {
      const text = this.typed;
      const tabId = this.typedTabId;
      this.typed = '';
      this.typedTabId = null;
      this.post(tabId === null ? { kind: 'text', text } : { kind: 'text', text, tabId });
    }
  }

  private flushWheel(): void {
    if (this.wheelTimer !== null) {
      clearTimeout(this.wheelTimer);
      this.wheelTimer = null;
    }
    if (this.wheel !== null) {
      const { x, y, dx: rawX, dy: rawY } = this.wheel;
      const tabId = this.wheelTabId;
      this.wheel = null;
      this.wheelTabId = null;
      const cap = (value: number): number => Math.max(-2000, Math.min(2000, value));
      const dx = cap(Math.round(rawX));
      const dy = cap(Math.round(rawY));
      if (!Number.isInteger(dx) || !Number.isInteger(dy) || (dx === 0 && dy === 0)) {
        return;
      }
      this.post(
        tabId === null ? { kind: 'scroll', x, y, dx, dy } : { kind: 'scroll', x, y, dx, dy, tabId },
      );
    }
  }

  private post(input: BrowserInput, counts = true): void {
    const botId = this.botId;
    if (botId === null) {
      return;
    }
    const aimed = this.forShownTab(input);
    this.enqueue(
      defer(() => this.port.send(botId, aimed)),
      counts,
    );
  }

  private enqueue(request: Observable<unknown>, counts: boolean): void {
    if (counts) {
      this.pending.update((count) => count + 1);
      this.error.set(null);
    }
    this.sending ??= this.drain();
    this.queue.next({ request, counts });
  }

  private forShownTab(input: BrowserInput): BrowserInput {
    if ('tabId' in input && input.tabId !== undefined) {
      return input;
    }
    const tabId = this.aimedAt();
    if (tabId === null) {
      return input;
    }
    switch (input.kind) {
      case 'click':
      case 'key':
      case 'text':
      case 'paste':
      case 'scroll':
      case 'navigate':
      case 'back':
      case 'forward':
      case 'reload':
        return { ...input, tabId };
      case 'viewport':
      case 'tab-open':
      case 'tab-select':
      case 'tab-close':
        return input;
    }
  }

  private drain(): Subscription {
    return this.queue
      .pipe(
        concatMap(({ request, counts }) =>
          request.pipe(
            catchError((error: unknown) => {
              this.error.set(message(error));
              return EMPTY;
            }),
            finalize(() => {
              if (counts) {
                this.pending.update((count) => Math.max(0, count - 1));
              }
            }),
          ),
        ),
      )
      .subscribe();
  }

  private showFrame(jpeg: string | null): void {
    const before = this.frame();
    if (before !== null) {
      URL.revokeObjectURL(before);
    }
    this.frame.set(jpeg === null ? null : URL.createObjectURL(jpegBlob(jpeg)));
  }
}

function jpegBlob(base64: string): Blob {
  return new Blob([Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))], {
    type: 'image/jpeg',
  });
}

function message(error: unknown): string {
  return error instanceof Error && error.message.length > 0
    ? error.message
    : translate('The golem browser did not answer');
}
