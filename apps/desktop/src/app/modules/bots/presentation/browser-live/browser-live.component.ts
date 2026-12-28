import { locale, translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  type ElementRef,
  inject,
  input,
  NgZone,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import type { Subscription } from 'rxjs';
import { BrowserLiveFacade } from '@/modules/bots/application/facades/browser-live.facade';
import { FullscreenPort } from '@/modules/bots/core/ports/fullscreen.port';
import { tabLabel as browserTabLabel } from '@/modules/bots/core/rules/browser-tab-label';
import { browserCommand } from '@/modules/bots/core/rules/browser-command';
import {
  browserPasteTotalMax,
  clipboardShortcut,
  copiedNotice,
  firstStringItem,
  pasteEventText,
} from '@/modules/bots/core/rules/browser-clipboard';
import {
  beginScrollDrag,
  keyInput,
  legacyWheelDelta,
  moveScrollDrag,
  type ScrollDrag,
  softKeyInput,
  viewportPoint,
  viewportPointClamped,
  wheelDelta,
} from '@/modules/bots/core/rules/browser-pointer';
import { windowViewport } from '@/modules/bots/core/rules/window-viewport';
import { inputValue } from '@/modules/bots/presentation/input-value';
import { copyTextLater, readClipboardText } from '@/context-menu/clipboard';

const fitDelayMs = 200;
const clickAfterDragMs = 400;
const clipNoticeMs = 2_500;
const pasteEventWaitMs = 150;
const nativePasteWaitMs = 400;
const pasteHintMs = 8_000;

@Component({
  selector: 'fauve-browser-live',
  templateUrl: './browser-live.component.html',
  styleUrls: ['./browser-live.component.css', './browser-live.theatre.css'],
  imports: [NgTemplateOutlet],
  providers: [BrowserLiveFacade],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BrowserLive {
  protected readonly tr = translate;

  private readonly live = inject(BrowserLiveFacade);
  private readonly screen = inject(FullscreenPort);
  private readonly zone = inject(NgZone);
  private readonly destroyRef = inject(DestroyRef);
  private readonly shot = viewChild<ElementRef<HTMLImageElement>>('shot');
  private readonly stage = viewChild<ElementRef<HTMLDivElement>>('stage');
  private readonly addressField = viewChild<ElementRef<HTMLInputElement>>('addressField');
  private readonly softKeys = viewChild<ElementRef<HTMLTextAreaElement>>('softKeys');
  private fingerPress = false;
  private tapTimer: ReturnType<typeof setTimeout> | null = null;
  private fitTimer: ReturnType<typeof setTimeout> | null = null;
  private observer: ResizeObserver | null = null;
  private fitted: { width: number; height: number } | null = null;
  private returnFocus: HTMLElement | null = null;
  private focusAfterClose: { readonly closed: string; readonly next: string } | null = null;
  private screenChanges: Subscription | null = null;
  private repeatAt = 0;
  private drag: ScrollDrag | null = null;
  private ignoreClick = false;
  private ignoreTimer: ReturnType<typeof setTimeout> | null = null;
  private clipTimer: ReturnType<typeof setTimeout> | null = null;
  private pasteWait: ReturnType<typeof setTimeout> | null = null;
  private nativePaste: { done: boolean; timer: ReturnType<typeof setTimeout> } | null = null;

  readonly botId = input.required<string>();
  readonly takenOver = input.required<boolean>();
  readonly released = output<void>();
  readonly exited = output<void>();

  readonly frame = this.live.frame;
  readonly error = this.live.error;
  readonly tabs = this.live.tabs;
  readonly activeTabId = this.live.activeTabId;
  readonly labels = computed(
    () => new Map(this.tabs().map((tab) => [tab.id, browserTabLabel(tab)])),
  );
  readonly showTabs = computed(
    () => this.tabs().length > 0 && (this.takenOver() || this.tabs().length > 1),
  );
  readonly theatre = signal(false);
  readonly visible = signal<{ readonly top: number; readonly height: number } | null>(null);
  readonly pending = computed(() => this.live.pending() > 0);
  readonly loading = computed(
    () => this.live.state() === 'connecting' || this.live.state() === 'reconnecting',
  );
  readonly address = signal('');
  readonly clipNotice = signal<string | null>(null);
  readonly tap = signal<{ x: number; y: number } | null>(null);
  readonly status = computed(() => {
    const reason = this.live.reason();
    switch (this.live.state()) {
      case 'connecting':
        return translate("Connecting to the golem's browser…");
      case 'reconnecting':
        return reason === null
          ? translate('Reconnecting…')
          : translate('Reconnecting… {0}', reason);
      case 'unavailable':
        return reason === null
          ? translate('Live view unavailable')
          : translate('Live view unavailable. {0}', reason);
      case 'live':
        if (!this.takenOver()) {
          return translate('Live. Take over to click and type in this page.');
        }
        return this.pending()
          ? translate('Sending…')
          : translate('Live. You are driving: click, type, or scroll.');
    }
  });
  readonly theatreNotice = computed(() => {
    const quiet = this.live.state() === 'live' && this.takenOver() && !this.pending();
    return quiet ? null : this.status();
  });
  private typingAddress = false;
  private typedAddress = '';
  private addressWasFocused = false;

  constructor() {
    effect(() => {
      const botId = this.botId();
      untracked(() => this.live.watch(botId));
    });
    effect(() => {
      const url = this.live.url();
      if (!this.typingAddress) {
        untracked(() => this.address.set(url ?? ''));
      }
    });
    effect(() => {
      const tabs = this.tabs();
      const aim = this.focusAfterClose;
      if (aim === null || tabs.some((tab) => tab.id === aim.closed)) {
        return;
      }
      this.focusAfterClose = null;
      if (tabs.some((tab) => tab.id === aim.next)) {
        untracked(() => this.focusTab(aim.next));
      }
    });
    let shownPage: string | null = null;
    effect(() => {
      const page = pageOf(this.live.url());
      const moved = shownPage !== null && page !== shownPage;
      shownPage = page;
      const field = this.softKeys()?.nativeElement;
      if (moved && field !== undefined && document.activeElement === field) {
        untracked(() => this.stage()?.nativeElement.focus({ preventScroll: true }));
      }
    });
    effect((onCleanup) => {
      const viewport = typeof window === 'undefined' ? undefined : window.visualViewport;
      if (!this.theatre() || viewport === null || viewport === undefined) {
        untracked(() => this.visible.set(null));
        return;
      }
      const follow = (): void => {
        const now = untracked(this.visible);
        if (now?.top === viewport.offsetTop && now.height === viewport.height) {
          return;
        }
        this.zone.run(() => this.visible.set({ top: viewport.offsetTop, height: viewport.height }));
      };
      untracked(follow);
      viewport.addEventListener('resize', follow);
      viewport.addEventListener('scroll', follow);
      onCleanup(() => {
        viewport.removeEventListener('resize', follow);
        viewport.removeEventListener('scroll', follow);
      });
    });
    effect(() => {
      const stage = this.stage()?.nativeElement;
      const showing = this.theatre() && this.takenOver() && this.live.state() === 'live';
      if (!showing || stage === undefined) {
        untracked(() => this.stopObserving());
        return;
      }
      untracked(() => this.observe());
    });
    effect(() => {
      const stage = this.stage()?.nativeElement;
      if (this.theatre() && stage !== undefined) {
        untracked(() => stage.focus({ preventScroll: true }));
      }
    });
    effect((onCleanup) => {
      const stage = this.stage()?.nativeElement;
      if (stage === undefined) {
        return;
      }
      const start = (event: TouchEvent): void => {
        this.zone.run(() => this.touchStart(event));
      };
      const move = (event: TouchEvent): void => {
        this.zone.run(() => this.touchMove(event));
      };
      const end = (event: TouchEvent): void => {
        this.zone.run(() => this.touchEnd(event));
      };
      stage.addEventListener('touchstart', start, { passive: true });
      stage.addEventListener('touchmove', move, { passive: false });
      stage.addEventListener('touchend', end);
      stage.addEventListener('touchcancel', end);
      onCleanup(() => {
        stage.removeEventListener('touchstart', start);
        stage.removeEventListener('touchmove', move);
        stage.removeEventListener('touchend', end);
        stage.removeEventListener('touchcancel', end);
      });
    });
    this.destroyRef.onDestroy(() => {
      this.live.stop();
      this.stopObserving();
      this.screenChanges?.unsubscribe();
      if (this.tapTimer !== null) {
        clearTimeout(this.tapTimer);
      }
      if (this.ignoreTimer !== null) {
        clearTimeout(this.ignoreTimer);
      }
      for (const timer of [this.clipTimer, this.pasteWait, this.nativePaste?.timer ?? null]) {
        if (timer !== null) {
          clearTimeout(timer);
        }
      }
      if (this.theatre()) {
        this.screen.exit();
      }
    });
  }

  enterTheatre(): void {
    if (this.theatre()) {
      return;
    }
    this.returnFocus =
      document.activeElement instanceof HTMLElement && document.activeElement !== document.body
        ? document.activeElement
        : null;
    this.theatre.set(true);
    this.screenChanges?.unsubscribe();
    this.screenChanges = this.screen.changes().subscribe((full) => {
      if (!full && this.theatre()) {
        untracked(() => this.exitTheatre());
      }
    });
    this.screen.enter();
  }

  exitTheatre(): void {
    this.closeTheatre(true);
  }

  keepFocus(event: MouseEvent): void {
    if (event.target instanceof Element && event.target.closest('button, input') !== null) {
      return;
    }
    event.preventDefault();
    this.stage()?.nativeElement.focus({ preventScroll: true });
  }

  release(): void {
    this.closeTheatre(false);
    this.released.emit();
    this.exited.emit();
  }

  private closeTheatre(askPanel: boolean): void {
    if (!this.theatre()) {
      return;
    }
    this.theatre.set(false);
    this.screenChanges?.unsubscribe();
    this.screenChanges = null;
    this.typingAddress = false;
    this.typedAddress = '';
    this.address.set(this.live.url() ?? '');
    this.stopObserving();
    this.screen.exit();
    const back = this.returnFocus;
    this.returnFocus = null;
    if (back?.isConnected === true) {
      back.focus({ preventScroll: true });
    } else if (askPanel) {
      this.exited.emit();
    }
  }

  back(): void {
    this.live.send({ kind: 'back' });
  }

  forward(): void {
    this.live.send({ kind: 'forward' });
  }

  reload(): void {
    this.live.send({ kind: 'reload' });
  }

  selectTab(tabId: string): void {
    if (this.takenOver()) {
      this.live.selectTab(tabId);
    }
  }

  closeTab(tabId: string): void {
    if (this.takenOver()) {
      const tabs = this.tabs();
      const at = tabs.findIndex((tab) => tab.id === tabId);
      const next = (tabs[at + 1] ?? tabs[at - 1])?.id;
      this.focusAfterClose = next === undefined ? null : { closed: tabId, next };
      this.live.closeTab(tabId);
    }
  }

  openTab(): void {
    if (this.takenOver()) {
      this.live.openTab();
    }
  }

  tabKey(event: KeyboardEvent): void {
    if (!this.takenOver() || event.altKey || event.ctrlKey || event.metaKey) {
      return;
    }
    const tabs = this.tabs();
    if (tabs.length < 2) {
      return;
    }
    const focused = document.activeElement;
    const focusedId = focused instanceof HTMLElement ? focused.dataset['tabId'] : undefined;
    const at = tabs.findIndex((tab) => tab.id === (focusedId ?? this.activeTabId()));
    const from = at < 0 ? 0 : at;
    let index: number;
    switch (event.key) {
      case 'ArrowLeft':
        index = (from - 1 + tabs.length) % tabs.length;
        break;
      case 'ArrowRight':
        index = (from + 1) % tabs.length;
        break;
      case 'Home':
        index = 0;
        break;
      case 'End':
        index = tabs.length - 1;
        break;
      default:
        return;
    }
    const target = tabs[index];
    if (target === undefined) {
      return;
    }
    event.preventDefault();
    this.live.selectTab(target.id);
    this.focusTab(target.id);
  }

  private focusTab(tabId: string): void {
    document.getElementById(`fauve-browser-tab-${tabId}`)?.focus({ preventScroll: true });
  }

  click(event: MouseEvent): void {
    if (this.ignoreClick) {
      this.ignoreClick = false;
      this.clearIgnoreTimer();
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const point = this.point(event);
    if (point === null) {
      return;
    }
    this.tap.set(point);
    if (this.tapTimer !== null) {
      clearTimeout(this.tapTimer);
    }
    this.tapTimer = setTimeout(() => this.tap.set(null), 400);
    this.live.send({ kind: 'click', ...point });
    const field = this.fingerPress ? this.softKeys()?.nativeElement : undefined;
    (field ?? this.stage()?.nativeElement)?.focus({ preventScroll: true });
  }

  notePointer(event: PointerEvent): void {
    this.fingerPress = event.pointerType === 'touch' || event.pointerType === 'pen';
  }

  softKey(event: InputEvent): void {
    if (!this.takenOver() || event.isComposing) {
      return;
    }
    const input = softKeyInput(event.inputType);
    if (input === null) {
      return;
    }
    event.preventDefault();
    this.live.send(input);
  }

  softText(event: Event): void {
    if (event instanceof InputEvent && event.isComposing) {
      return;
    }
    const field = event.target;
    if (!(field instanceof HTMLTextAreaElement) || field.value.length === 0) {
      return;
    }
    const text = field.value;
    field.value = '';
    if (!this.takenOver()) {
      return;
    }
    if (this.nativePaste !== null || (event instanceof InputEvent && isPasteInput(event))) {
      this.nativePasted(text);
      return;
    }
    this.live.type(text);
  }

  key(event: KeyboardEvent): void {
    if (!this.takenOver() || event.isComposing || event.keyCode === 229) {
      return;
    }
    if (this.theatre() && browserCommand(event) !== null) {
      return;
    }
    const shortcut = clipboardShortcut(event);
    if (shortcut === 'copy' || shortcut === 'cut') {
      event.preventDefault();
      this.copySelection(shortcut === 'cut');
      return;
    }
    if (shortcut === 'paste') {
      if (this.pasteWait !== null) {
        clearTimeout(this.pasteWait);
      }
      this.pasteWait = setTimeout(() => {
        this.pasteWait = null;
        this.pasteClipboard();
      }, pasteEventWaitMs);
      return;
    }
    const input = keyInput(event);
    if (input === null) {
      return;
    }
    if (input.kind === 'text' && event.target === this.softKeys()?.nativeElement) {
      return;
    }
    event.preventDefault();
    if (event.repeat && Date.now() - this.repeatAt < 150) {
      return;
    }
    this.repeatAt = Date.now();
    if (input.kind === 'text') {
      this.live.type(input.text);
    } else {
      this.live.send(input);
    }
  }

  copySelection(cut = false): void {
    if (!this.takenOver()) {
      return;
    }
    const copied = this.live.copy(cut);
    const text = copied.then((result) => {
      if (result.text.length === 0) {
        throw new Error(translate('Nothing is selected in the page'));
      }
      return result.text;
    });
    copyTextLater(text).then(
      () => copied.then((result) => this.notify(copiedNotice(cut ? 'cut' : 'copy', result))),
      async () => {
        const result = await copied.catch(() => null);
        if (result !== null) {
          this.notify(
            result.text.length === 0
              ? copiedNotice('copy', result)
              : translate('The clipboard did not take the text'),
          );
        }
      },
    );
  }

  pasteClipboard(): void {
    if (!this.takenOver()) {
      return;
    }
    readClipboardText().then(
      (text) => this.pasteInto(text),
      () => {
        this.softKeys()?.nativeElement.focus({ preventScroll: true });
        this.notify(
          translate(
            'The clipboard could not be read here. Pinch in with three fingers, or press Cmd or Ctrl+V, to paste.',
          ),
          pasteHintMs,
        );
      },
    );
  }

  pasted(event: ClipboardEvent): void {
    if (!this.takenOver()) {
      return;
    }
    if (this.pasteWait !== null) {
      clearTimeout(this.pasteWait);
      this.pasteWait = null;
    }
    const data = event.clipboardData;
    const text = pasteEventText(data);
    if (text.length > 0) {
      event.preventDefault();
      this.pasteInto(text);
      return;
    }
    const field = this.softKeys()?.nativeElement;
    const intoField = field !== undefined && event.target === field;
    if (!intoField) {
      event.preventDefault();
    }
    if (this.nativePaste !== null) {
      clearTimeout(this.nativePaste.timer);
    }
    const wait = {
      done: false,
      timer: setTimeout(() => {
        if (this.nativePaste === wait) {
          this.nativePaste = null;
        }
        if (field !== undefined) {
          field.value = '';
        }
        if (!wait.done) {
          this.notify(translate('The clipboard holds no text'));
        }
      }, nativePasteWaitMs),
    };
    this.nativePaste = wait;
    const index = firstStringItem(data);
    const item = index >= 0 ? data?.items[index] : undefined;
    if (item !== undefined) {
      item.getAsString((value) => this.nativePasted(value, wait));
    } else if (!intoField) {
      clearTimeout(wait.timer);
      this.nativePaste = null;
      this.notify(translate('The clipboard holds no text'));
    }
  }

  private nativePasted(text: string, wait = this.nativePaste): void {
    if (!this.takenOver() || text.length === 0) {
      return;
    }
    if (wait === null) {
      this.pasteInto(text);
      return;
    }
    if (wait.done || wait !== this.nativePaste) {
      return;
    }
    wait.done = true;
    this.pasteInto(text);
  }

  private pasteInto(text: string): void {
    if (text.length === 0) {
      this.notify(translate('The clipboard holds no text'));
      return;
    }
    if (!this.live.paste(text)) {
      this.notify(
        translate(
          'That is too long to paste: at most {0} characters',
          browserPasteTotalMax.toLocaleString(locale()),
        ),
      );
      return;
    }
    this.notify(translate('Pasted'));
  }

  private notify(text: string, ms = clipNoticeMs): void {
    this.clipNotice.set(text);
    if (this.clipTimer !== null) {
      clearTimeout(this.clipTimer);
    }
    this.clipTimer = setTimeout(() => {
      this.clipTimer = null;
      this.clipNotice.set(null);
    }, ms);
  }

  theatreKey(event: KeyboardEvent): void {
    const command = browserCommand(event);
    if (command === null) {
      this.trapTab(event);
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    switch (command) {
      case 'exit':
        this.exitTheatre();
        return;
      case 'reload':
        this.reload();
        return;
      case 'back':
        this.back();
        return;
      case 'forward':
        this.forward();
        return;
      case 'focusAddress':
        this.focusAddress();
        return;
      default: {
        const unhandled: never = command;
        return unhandled;
      }
    }
  }

  trapTab(event: Event): void {
    if (!(event instanceof KeyboardEvent) || event.key !== 'Tab' || event.defaultPrevented) {
      return;
    }
    const root = event.currentTarget;
    if (!(root instanceof HTMLElement)) {
      return;
    }
    const stops = [
      ...root.querySelectorAll<HTMLElement>('button:enabled, input:enabled, [tabindex="0"]'),
    ];
    const first = stops[0];
    const last = stops.at(-1);
    if (first === undefined || last === undefined) {
      return;
    }
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || !stops.includes(active)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
      return;
    }
    if (event.shiftKey && active === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }

  wheel(event: WheelEvent): void {
    const shot = this.shot()?.nativeElement;
    const point = this.point(event);
    if (point === null || shot === undefined) {
      return;
    }
    event.preventDefault();
    const box = shot.getBoundingClientRect();
    this.live.scroll(
      point.x,
      point.y,
      wheelDelta(event.deltaX, event.deltaMode, box.width, legacyWheelDelta(event, 'wheelDeltaX')),
      wheelDelta(event.deltaY, event.deltaMode, box.height, legacyWheelDelta(event, 'wheelDeltaY')),
    );
  }

  private touchStart(event: TouchEvent): void {
    const touch = event.touches[0];
    if (event.touches.length !== 1 || touch === undefined) {
      this.drag = null;
      return;
    }
    this.drag = beginScrollDrag(touch.clientX, touch.clientY);
  }

  private touchMove(event: TouchEvent): void {
    const touch = event.touches[0];
    if (this.drag === null || event.touches.length !== 1 || touch === undefined) {
      this.drag = null;
      return;
    }
    const moved = moveScrollDrag(this.drag, touch.clientX, touch.clientY);
    this.drag = moved.drag;
    if (moved.scroll === null || !this.takenOver()) {
      return;
    }
    event.preventDefault();
    const shot = this.shot()?.nativeElement;
    if (shot === undefined) {
      return;
    }
    const point = viewportPointClamped(touch.clientX, touch.clientY, shot.getBoundingClientRect());
    if (point === null) {
      return;
    }
    this.live.scroll(point.x, point.y, moved.scroll.dx, moved.scroll.dy);
  }

  private touchEnd(event: TouchEvent): void {
    const scrolling = this.drag?.scrolling === true;
    this.drag = null;
    if (!scrolling) {
      return;
    }
    event.preventDefault();
    this.ignoreClick = true;
    this.clearIgnoreTimer();
    this.ignoreTimer = setTimeout(() => {
      this.ignoreClick = false;
      this.ignoreTimer = null;
    }, clickAfterDragMs);
  }

  private clearIgnoreTimer(): void {
    if (this.ignoreTimer !== null) {
      clearTimeout(this.ignoreTimer);
      this.ignoreTimer = null;
    }
  }

  setAddress(event: Event): void {
    const typed = inputValue(event);
    this.typingAddress = true;
    this.typedAddress = typed;
    this.address.set(typed);
  }

  selectAddress(event: FocusEvent): void {
    const field = event.target;
    if (field instanceof HTMLInputElement) {
      this.typingAddress = true;
      field.select();
    }
  }

  selectAddressOnClick(event: MouseEvent): void {
    const field = event.target;
    if (!(field instanceof HTMLInputElement)) {
      return;
    }
    if (!this.addressWasFocused && field.selectionStart === field.selectionEnd) {
      field.select();
    }
  }

  noteAddressPointer(event: MouseEvent): void {
    this.addressWasFocused = event.target === document.activeElement;
  }

  blurAddress(): void {
    this.typingAddress = false;
    this.address.set(this.live.url() ?? '');
  }

  go(event: Event): void {
    event.preventDefault();
    const url = (this.typedAddress.length > 0 ? this.typedAddress : this.address()).trim();
    if (url.length === 0) {
      return;
    }
    this.typedAddress = '';
    this.typingAddress = false;
    this.address.set(url);
    this.live.send({ kind: 'navigate', url });
    this.stage()?.nativeElement.focus({ preventScroll: true });
  }

  private point(event: MouseEvent): { x: number; y: number } | null {
    const shot = this.shot()?.nativeElement;
    if (!this.takenOver() || shot === undefined) {
      return null;
    }
    return viewportPoint(event.clientX, event.clientY, shot.getBoundingClientRect());
  }

  private focusAddress(): void {
    const field = this.addressField()?.nativeElement;
    if (field === undefined) {
      return;
    }
    field.focus();
    field.select();
  }

  private observe(): void {
    if (typeof ResizeObserver !== 'undefined') {
      this.observer ??= new ResizeObserver(() => {
        const stage = this.stage()?.nativeElement;
        if (stage !== undefined) {
          this.scheduleFit(stage);
        }
      });
      const stage = this.stage()?.nativeElement;
      if (stage !== undefined) {
        this.observer.observe(stage);
        this.scheduleFit(stage);
      }
    }
  }

  private stopObserving(): void {
    this.observer?.disconnect();
    this.observer = null;
    this.fitted = null;
    if (this.fitTimer !== null) {
      clearTimeout(this.fitTimer);
      this.fitTimer = null;
    }
  }

  private scheduleFit(stage: HTMLDivElement): void {
    if (this.fitTimer !== null) {
      clearTimeout(this.fitTimer);
    }
    this.fitTimer = setTimeout(() => {
      this.fitTimer = null;
      const box = stage.getBoundingClientRect();
      const viewport = windowViewport(box.width, box.height);
      if (viewport === null || !this.takenOver()) {
        return;
      }
      if (
        this.fitted !== null &&
        this.fitted.width === viewport.width &&
        this.fitted.height === viewport.height
      ) {
        return;
      }
      this.fitted = viewport;
      this.live.fit(viewport.width, viewport.height);
    }, fitDelayMs);
  }
}

function pageOf(url: string | null): string | null {
  if (url === null) {
    return null;
  }
  try {
    const parsed = new URL(url);
    return parsed.origin + parsed.pathname;
  } catch {
    return url;
  }
}

function isPasteInput(event: InputEvent): boolean {
  return event.inputType === 'insertFromPaste';
}
