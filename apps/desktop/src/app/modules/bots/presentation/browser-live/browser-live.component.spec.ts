import { TestBed } from '@angular/core/testing';
import type { BrowserCopyResult, BrowserInput } from '@fauve/shared';
import { Observable, Subject } from 'rxjs';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';
import {
  BrowserLivePort,
  type LiveEvent,
  type LiveTab,
} from '@/modules/bots/core/ports/browser-live.port';
import { FullscreenPort } from '@/modules/bots/core/ports/fullscreen.port';
import { BrowserLive } from '@/modules/bots/presentation/browser-live/browser-live.component';
const botId = '11111111-1111-4111-8111-111111111111';

class FakeLive extends BrowserLivePort {
  streams: Subject<LiveEvent>[] = [];
  sent: BrowserInput[] = [];
  replies: Subject<void>[] = [];

  live(): Observable<LiveEvent> {
    const stream = new Subject<LiveEvent>();
    this.streams.push(stream);
    return stream;
  }

  send(_botId: string, input: BrowserInput): Observable<void> {
    this.sent.push(input);
    const reply = new Subject<void>();
    this.replies.push(reply);
    return reply;
  }

  copies: { cut?: boolean; tabId?: string }[] = [];
  copied: Subject<BrowserCopyResult>[] = [];

  copy(_botId: string, request: { cut?: boolean; tabId?: string }): Observable<BrowserCopyResult> {
    return new Observable<BrowserCopyResult>((subscriber) => {
      this.copies.push(request);
      const reply = new Subject<BrowserCopyResult>();
      this.copied.push(reply);
      return reply.subscribe(subscriber);
    });
  }
}

function stubClipboard(contents = '') {
  const written: string[] = [];
  const clipboard = {
    writeText: vi.fn(async (text: string) => {
      written.push(text);
    }),
    readText: vi.fn(async () => contents),
  };
  Object.defineProperty(navigator, 'clipboard', { value: clipboard, configurable: true });
  return { written, clipboard };
}

function pasteEvent(text: string): Event {
  return pasteEventWith({ 'text/plain': text });
}

function pasteEventWith(
  formats: Record<string, string>,
  items: { kind: string; type: string; text?: string }[] = [],
): Event {
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', {
    value: {
      getData: (type: string) => formats[type] ?? '',
      items: items.map((item) => ({
        kind: item.kind,
        type: item.type,
        getAsString: (callback: (value: string) => void) => {
          queueMicrotask(() => callback(item.text ?? ''));
        },
      })),
    },
  });
  return event;
}

function nativePaste(field: HTMLTextAreaElement, text: string): void {
  field.value = text;
  field.dispatchEvent(
    new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste', data: text }),
  );
}

async function settle(): Promise<void> {
  for (let round = 0; round < 6; round += 1) {
    await Promise.resolve();
  }
}

class FakeScreen extends FullscreenPort {
  enters = 0;
  exits = 0;
  readonly leftFullScreen = new Subject<boolean>();

  enter(): void {
    this.enters += 1;
  }

  exit(): void {
    this.exits += 1;
  }

  changes(): Observable<boolean> {
    return this.leftFullScreen;
  }
}

function finger(type: string, x: number, y: number, count = 1): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const points = Array.from({ length: count }, (_, index) => ({
    clientX: x + index,
    clientY: y,
    identifier: index,
  }));
  Object.defineProperty(event, 'touches', {
    value: type === 'touchend' || type === 'touchcancel' ? [] : points,
  });
  Object.defineProperty(event, 'changedTouches', { value: points });
  return event;
}

function tappedField(url = 'https://example.com/') {
  const view = render(true);
  const image = view.showFrame(url);
  image.dispatchEvent(pointer('pointerdown', 'touch'));
  image.dispatchEvent(new MouseEvent('click', { clientX: 50, clientY: 75, bubbles: true }));
  view.live.replies[0]?.complete();
  const field = view.host.querySelector<HTMLTextAreaElement>('textarea.soft-keys');
  if (field === null) {
    throw new Error('no keyboard field');
  }
  return { ...view, field };
}

function pointer(type: string, pointerType: string): Event {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'pointerType', { value: pointerType });
  return event;
}

function edit(inputType: string, isComposing = false): InputEvent {
  return new InputEvent('beforeinput', { inputType, isComposing, bubbles: true, cancelable: true });
}

function render(takenOver: boolean) {
  const live = new FakeLive();
  const screen = new FakeScreen();
  TestBed.configureTestingModule({
    providers: [
      { provide: BrowserLivePort, useValue: live },
      { provide: FullscreenPort, useValue: screen },
    ],
  });
  const fixture = TestBed.createComponent(BrowserLive);
  fixture.componentRef.setInput('botId', botId);
  fixture.componentRef.setInput('takenOver', takenOver);
  fixture.detectChanges();
  const host: HTMLElement = fixture.nativeElement;
  const showFrame = (url = 'https://example.com/'): HTMLImageElement => {
    live.streams.at(-1)?.next({ type: 'frame', jpeg: '/9j/', url, tabId: null });
    fixture.detectChanges();
    const image = host.querySelector('img');
    if (image === null) {
      throw new Error('no frame shown');
    }
    image.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 100 }) as DOMRect;
    return image;
  };
  const showTabs = (tabs: LiveTab[], activeId: string | null): void => {
    live.streams.at(-1)?.next({ type: 'tabs', tabs, activeId });
    fixture.detectChanges();
  };
  const refresh = (): void => fixture.detectChanges();
  const openTheatre = (): void => {
    fixture.componentInstance.enterTheatre();
    refresh();
  };
  return { live, screen, fixture, host, showFrame, showTabs, refresh, openTheatre };
}

beforeEach(() => {
  URL.createObjectURL ??= () => 'blob:frame';
  URL.revokeObjectURL ??= () => undefined;
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('BrowserLive', () => {
  it('shows a loading skeleton until the first frame, then the live page', () => {
    const { host, showFrame } = render(false);
    const skeleton = host.querySelector('.skeleton');
    expect(skeleton?.getAttribute('aria-busy')).toBe('true');
    expect(host.querySelector('[role="status"]')?.textContent).toContain('Connecting');
    const image = showFrame();
    expect(image.alt).toBe("Live view of the agent's browser");
    expect(host.querySelector('.skeleton')).toBeNull();
    expect(host.querySelector('[role="status"]')?.textContent).toContain('Take over');
  });

  it('sends nothing and offers no address field until the owner takes over', () => {
    const { live, host, showFrame } = render(false);
    showFrame().dispatchEvent(new MouseEvent('click', { clientX: 50, clientY: 50, bubbles: true }));
    expect(live.sent).toEqual([]);
    expect(host.querySelector('input[aria-label="Address"]')).toBeNull();
  });

  it('sends a wheel at the cursor, scaling a line-mode notch to pixels', () => {
    vi.useFakeTimers();
    const { live, host, showFrame } = render(true);
    showFrame();
    host.querySelector('.stage')?.dispatchEvent(
      new WheelEvent('wheel', {
        clientX: 40,
        clientY: 25,
        deltaX: 0,
        deltaY: 3,
        deltaMode: 1,
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(live.sent).toEqual([]);
    vi.advanceTimersByTime(200);
    expect(live.sent).toEqual([{ kind: 'scroll', x: 0.2, y: 0.25, dx: 0, dy: 48 }]);
  });

  it('scrolls the page with a finger so the content follows it, and a drag is not a tap', () => {
    vi.useFakeTimers();
    const { live, host, showFrame } = render(true);
    const image = showFrame();
    const stage = host.querySelector('.stage');
    stage?.dispatchEvent(finger('touchstart', 100, 50));
    const drag = finger('touchmove', 100, 20);
    stage?.dispatchEvent(drag);
    expect(drag.defaultPrevented).toBe(true);
    vi.advanceTimersByTime(200);
    expect(live.sent).toEqual([{ kind: 'scroll', x: 0.5, y: 0.2, dx: 0, dy: 30 }]);
    stage?.dispatchEvent(finger('touchend', 100, 20));
    image.dispatchEvent(new MouseEvent('click', { clientX: 100, clientY: 20, bubbles: true }));
    expect(live.sent).toHaveLength(1);
    vi.advanceTimersByTime(800);
    image.dispatchEvent(new MouseEvent('click', { clientX: 80, clientY: 40, bubbles: true }));
    live.replies[0]?.complete();
    expect(live.sent.at(-1)).toEqual({ kind: 'click', x: 0.4, y: 0.4 });
  });

  it('keeps a short finger move as a tap and ignores a second finger', () => {
    vi.useFakeTimers();
    const { live, host, showFrame } = render(true);
    const image = showFrame();
    const stage = host.querySelector('.stage');
    stage?.dispatchEvent(finger('touchstart', 40, 40));
    stage?.dispatchEvent(finger('touchmove', 40, 44));
    stage?.dispatchEvent(finger('touchend', 40, 44));
    image.dispatchEvent(new MouseEvent('click', { clientX: 40, clientY: 44, bubbles: true }));
    vi.advanceTimersByTime(200);
    expect(live.sent).toEqual([{ kind: 'click', x: 0.2, y: 0.44 }]);
    stage?.dispatchEvent(finger('touchstart', 40, 40, 2));
    stage?.dispatchEvent(finger('touchmove', 40, 5, 2));
    vi.advanceTimersByTime(200);
    expect(live.sent).toHaveLength(1);
  });

  it('maps a click to page fractions and shows it pending at once', () => {
    const { live, fixture, host, showFrame } = render(true);
    showFrame().dispatchEvent(new MouseEvent('click', { clientX: 50, clientY: 75, bubbles: true }));
    fixture.detectChanges();
    expect(live.sent).toEqual([{ kind: 'click', x: 0.25, y: 0.75 }]);
    expect(host.querySelector('.tap')).not.toBeNull();
    expect(host.querySelector('[role="status"]')?.textContent).toContain('Sending');
    live.replies[0]?.complete();
    fixture.detectChanges();
    expect(host.querySelector('[role="status"]')?.textContent).toContain('You are driving');
  });

  it("opens the phone's keyboard on a finger tap and sends what it types to the page", () => {
    vi.useFakeTimers();
    const { live, host, showFrame } = render(true);
    const image = showFrame();
    image.dispatchEvent(pointer('pointerdown', 'touch'));
    image.dispatchEvent(new MouseEvent('click', { clientX: 50, clientY: 75, bubbles: true }));
    const field = host.querySelector<HTMLTextAreaElement>('textarea.soft-keys');
    expect(document.activeElement).toBe(field);
    expect(live.sent).toEqual([{ kind: 'click', x: 0.25, y: 0.75 }]);
    live.replies[0]?.complete();
    if (field === null) {
      throw new Error('no keyboard field');
    }
    field.value = 'hé';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    expect(field.value).toBe('');
    const backspace = edit('deleteContentBackward');
    field.dispatchEvent(backspace);
    expect(backspace.defaultPrevented).toBe(true);
    expect(live.sent.slice(1)).toEqual([{ kind: 'text', text: 'hé' }]);
    live.replies[1]?.complete();
    expect(live.sent.slice(2)).toEqual([{ kind: 'key', key: 'Backspace' }]);
  });

  it('sends a word the phone keyboard composes once, when it is done', () => {
    vi.useFakeTimers();
    const { live, host, showFrame } = render(true);
    const image = showFrame();
    image.dispatchEvent(pointer('pointerdown', 'touch'));
    image.dispatchEvent(new MouseEvent('click', { clientX: 50, clientY: 75, bubbles: true }));
    live.replies[0]?.complete();
    const field = host.querySelector<HTMLTextAreaElement>('textarea.soft-keys');
    if (field === null) {
      throw new Error('no keyboard field');
    }
    field.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    field.value = 'hel';
    field.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true }));
    const enter = edit('insertLineBreak', true);
    field.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(false);
    field.value = 'hello';
    field.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: 'hello' }));
    expect(field.value).toBe('');
    vi.advanceTimersByTime(200);
    expect(live.sent.slice(1)).toEqual([{ kind: 'text', text: 'hello' }]);
  });

  it('keeps a mouse click on the stage, and opens no keyboard before a takeover', () => {
    const taken = render(true);
    const image = taken.showFrame();
    image.dispatchEvent(pointer('pointerdown', 'mouse'));
    image.dispatchEvent(new MouseEvent('click', { clientX: 50, clientY: 75, bubbles: true }));
    expect(document.activeElement).toBe(taken.host.querySelector('.stage'));
    TestBed.resetTestingModule();
    const watching = render(false);
    watching.showFrame().dispatchEvent(pointer('pointerdown', 'touch'));
    expect(watching.host.querySelector('textarea.soft-keys')).toBeNull();
  });

  it("closes the phone's keyboard when the page goes to another address", () => {
    const { host, showFrame } = render(true);
    const image = showFrame('https://example.com/');
    image.dispatchEvent(pointer('pointerdown', 'touch'));
    image.dispatchEvent(new MouseEvent('click', { clientX: 50, clientY: 75, bubbles: true }));
    expect(document.activeElement?.classList.contains('soft-keys')).toBe(true);
    showFrame('https://example.com/');
    expect(document.activeElement?.classList.contains('soft-keys')).toBe(true);
    showFrame('https://example.com/results');
    expect(document.activeElement).toBe(host.querySelector('.stage'));
  });

  it("fits the full-screen window above the phone's keyboard", () => {
    const viewport = Object.assign(new EventTarget(), { height: 800, offsetTop: 0 });
    vi.stubGlobal('visualViewport', viewport);
    const { host, refresh, openTheatre } = render(true);
    openTheatre();
    const theatre = host.querySelector<HTMLElement>('.theatre');
    expect(theatre?.style.height).toBe('800px');
    viewport.height = 450;
    viewport.offsetTop = 30;
    viewport.dispatchEvent(new Event('resize'));
    refresh();
    expect(theatre?.style.height).toBe('450px');
    expect(theatre?.style.top).toBe('30px');
  });

  it('sends a word an input method confirms with Enter once, without the Enter', () => {
    vi.useFakeTimers();
    const { live, field } = tappedField();
    field.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    field.value = 'こんにちは';
    field.dispatchEvent(
      new CompositionEvent('compositionend', { bubbles: true, data: 'こんにちは' }),
    );
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    Object.defineProperty(enter, 'keyCode', { value: 229 });
    field.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(false);
    vi.advanceTimersByTime(200);
    expect(live.sent.slice(1)).toEqual([{ kind: 'text', text: 'こんにちは' }]);
    live.replies[1]?.complete();
    expect(live.sent.slice(1)).toEqual([{ kind: 'text', text: 'こんにちは' }]);
  });

  it("sends a character the field's keyboard reports as a key once, through the field", () => {
    vi.useFakeTimers();
    const { live, field } = tappedField();
    const press = new KeyboardEvent('keydown', { key: 'a', bubbles: true, cancelable: true });
    field.dispatchEvent(press);
    expect(press.defaultPrevented).toBe(false);
    field.value = 'a';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    field.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(true);
    expect(live.sent.slice(1)).toEqual([{ kind: 'text', text: 'a' }]);
    live.replies[1]?.complete();
    expect(live.sent.slice(2)).toEqual([{ kind: 'key', key: 'Tab' }]);
  });

  it("keeps the phone's keyboard open when the page only rewrites its query", () => {
    const { showFrame } = tappedField('https://example.com/list');
    showFrame('https://example.com/list?q=a');
    expect(document.activeElement?.classList.contains('soft-keys')).toBe(true);
  });

  it('gathers typed characters into one text input, then sends a key after them', () => {
    vi.useFakeTimers();
    const { live, host, showFrame } = render(true);
    showFrame();
    const stage = host.querySelector<HTMLElement>('.stage');
    for (const key of ['h', 'i']) {
      stage?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    }
    stage?.dispatchEvent(new KeyboardEvent('keydown', { key: 'q', metaKey: true, bubbles: true }));
    expect(live.sent).toEqual([]);
    stage?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(live.sent).toEqual([{ kind: 'text', text: 'hi' }]);
    live.replies[0]?.complete();
    expect(live.sent).toEqual([
      { kind: 'text', text: 'hi' },
      { kind: 'key', key: 'Enter' },
    ]);
  });

  it('lets a held key repeat at most every 150 ms, under the gateway limit', () => {
    vi.useFakeTimers();
    const { live, host, showFrame } = render(true);
    showFrame();
    const stage = host.querySelector<HTMLElement>('.stage');
    const press = (repeat: boolean): void => {
      stage?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowDown', repeat, bubbles: true }),
      );
      live.replies.at(-1)?.complete();
    };
    press(false);
    press(true);
    press(true);
    expect(live.sent).toHaveLength(1);
    vi.advanceTimersByTime(150);
    press(true);
    expect(live.sent).toHaveLength(2);
  });

  it('goes to an address from the address field', () => {
    const { live, fixture, host } = render(true);
    const field = host.querySelector<HTMLInputElement>('input[aria-label="Address"]');
    if (field === null) {
      throw new Error('no address field');
    }
    field.value = 'https://example.com/';
    field.dispatchEvent(new Event('input'));
    host.querySelector('form')?.dispatchEvent(new Event('submit'));
    fixture.detectChanges();
    expect(live.sent).toEqual([{ kind: 'navigate', url: 'https://example.com/' }]);
    expect(host.querySelector<HTMLButtonElement>('form button')?.disabled).toBe(true);
  });

  it('goes to a bare address like x.com through the form, with no https typed', () => {
    const { live, host } = render(true);
    const field = host.querySelector<HTMLInputElement>('input[aria-label="Address"]');
    if (field === null) {
      throw new Error('no address field');
    }
    field.value = 'x.com';
    field.dispatchEvent(new Event('input'));
    expect(field.checkValidity()).toBe(true);
    host.querySelector('form')?.requestSubmit();
    expect(live.sent).toEqual([{ kind: 'navigate', url: 'x.com' }]);
  });

  it('goes to what the owner typed even though clicking Go blurs the field first', () => {
    const { live, host, showFrame, refresh } = render(true);
    showFrame('https://example.com/current');
    const field = host.querySelector<HTMLInputElement>('input[aria-label="Address"]');
    if (field === null) {
      throw new Error('no address field');
    }
    field.value = 'https://example.org/';
    field.dispatchEvent(new Event('input'));
    refresh();
    field.dispatchEvent(new Event('blur'));
    refresh();
    expect(field.value).toBe('https://example.com/current');
    host.querySelector('form')?.dispatchEvent(new Event('submit'));
    refresh();
    expect(live.sent).toEqual([{ kind: 'navigate', url: 'https://example.org/' }]);
    expect(field.value).toBe('https://example.org/');
    live.replies.at(-1)?.complete();
    host.querySelector('form')?.dispatchEvent(new Event('submit'));
    refresh();
    expect(live.sent).toEqual([
      { kind: 'navigate', url: 'https://example.org/' },
      { kind: 'navigate', url: 'https://example.org/' },
    ]);
  });

  it('follows the page again as soon as the owner leaves the panel address field', () => {
    const { host, showFrame, refresh } = render(true);
    showFrame('https://example.com/one');
    const field = host.querySelector<HTMLInputElement>('input[aria-label="Address"]');
    if (field === null) {
      throw new Error('no address field');
    }
    field.value = 'https://typed.example/';
    field.dispatchEvent(new Event('input'));
    refresh();
    field.dispatchEvent(new Event('blur'));
    refresh();
    expect(field.value).toBe('https://example.com/one');
    showFrame('https://example.com/two');
    refresh();
    expect(field.value).toBe('https://example.com/two');
  });

  it('shows why an input failed', () => {
    const { live, fixture, host, showFrame } = render(true);
    showFrame().dispatchEvent(new MouseEvent('click', { clientX: 1, clientY: 1, bubbles: true }));
    live.replies[0]?.error(
      new GatewayRequestError('browser_not_taken_over', 'The browser is not taken over'),
    );
    fixture.detectChanges();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      'The browser is not taken over',
    );
  });

  it('says it is reconnecting when the stream drops, and connects again', () => {
    vi.useFakeTimers();
    const { live, fixture, host, showFrame } = render(false);
    showFrame();
    live.streams[0]?.error(new GatewayRequestError('browser_closed', 'The browser is closed'));
    fixture.detectChanges();
    expect(host.querySelector('[role="status"]')?.textContent).toContain('Reconnecting');
    expect(host.querySelector('[role="status"]')?.textContent).toContain('The browser is closed');
    vi.advanceTimersByTime(2_000);
    expect(live.streams).toHaveLength(2);
  });

  it('shows the remedy without a loading skeleton or retries when live view is unsupported', () => {
    vi.useFakeTimers();
    const { live, fixture, host } = render(false);
    live.streams[0]?.error(
      new GatewayRequestError(
        'browser_live_unsupported',
        'Set FAUVE_BROWSER_DRIVER=playwright on the gateway host',
      ),
    );
    fixture.detectChanges();
    expect(host.querySelector('[role="status"]')?.textContent).toContain('Live view unavailable');
    expect(host.querySelector('[role="status"]')?.textContent).toContain(
      'Set FAUVE_BROWSER_DRIVER=playwright on the gateway host',
    );
    expect(host.querySelector('.skeleton')).toBeNull();
    vi.advanceTimersByTime(10_000);
    expect(live.streams).toHaveLength(1);
  });

  it('opens the owner his own window, with a browser chrome, on take over', () => {
    const { screen, host, refresh, openTheatre } = render(true);
    expect(screen.enters).toBe(0);
    openTheatre();
    const dialog = host.querySelector('[role="dialog"]');
    expect(dialog?.getAttribute('aria-label')).toBe('Agent browser');
    expect(screen.enters).toBe(1);
    for (const label of ['Back', 'Forward', 'Reload', 'Exit full screen']) {
      expect(dialog?.querySelector(`[aria-label="${label}"]`), label).not.toBeNull();
    }
    expect(dialog?.querySelector('input[aria-label="Address"]')).not.toBeNull();
    openTheatre();
    expect(screen.enters).toBe(1);
    refresh();
  });

  it('drives the page back, forward, and over a reload from the window', () => {
    const { live, host, openTheatre } = render(true);
    openTheatre();
    const click = (label: string): void => {
      host.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)?.click();
      live.replies.at(-1)?.complete();
    };
    click('Back');
    click('Forward');
    click('Reload');
    expect(live.sent).toEqual([{ kind: 'back' }, { kind: 'forward' }, { kind: 'reload' }]);
  });

  it('leaves the window on Escape, and takes reload and back from a Mac or a PC', () => {
    const { live, screen, host, openTheatre, refresh } = render(true);
    openTheatre();
    const dialog = host.querySelector<HTMLElement>('[role="dialog"]');
    dialog?.dispatchEvent(new KeyboardEvent('keydown', { key: 'r', metaKey: true, bubbles: true }));
    live.replies.at(-1)?.complete();
    dialog?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowLeft', altKey: true, bubbles: true }),
    );
    live.replies.at(-1)?.complete();
    expect(live.sent).toEqual([{ kind: 'reload' }, { kind: 'back' }]);
    dialog?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    refresh();
    expect(screen.exits).toBe(1);
    expect(host.querySelector('[role="dialog"]')).toBeNull();
  });

  it('keeps Escape for the page while the owner is not in the window', () => {
    const { live, host, showFrame, refresh } = render(true);
    showFrame();
    host
      .querySelector('.stage')
      ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    refresh();
    expect(live.sent).toEqual([{ kind: 'key', key: 'Escape' }]);
  });

  it("shows the page's own address, and goes where the owner types instead", () => {
    const { live, host, showFrame, refresh, openTheatre } = render(true);
    openTheatre();
    showFrame('https://example.com/docs');
    const field = host.querySelector<HTMLInputElement>(
      '[role="dialog"] input[aria-label="Address"]',
    );
    expect(field?.value).toBe('https://example.com/docs');
    if (field === null) {
      throw new Error('no address field');
    }
    field.value = 'https://example.org/';
    field.dispatchEvent(new Event('input'));
    field.form?.dispatchEvent(new Event('submit'));
    refresh();
    expect(live.sent).toEqual([{ kind: 'navigate', url: 'https://example.org/' }]);
  });

  it('asks the gateway to lay the page out for the window it fills', () => {
    vi.useFakeTimers();
    const hooks: { resized?: () => void } = {};
    class FakeObserver {
      constructor(callback: () => void) {
        hooks.resized = callback;
      }
      observe(): void {}
      disconnect(): void {}
    }
    vi.stubGlobal('ResizeObserver', FakeObserver);
    const { live, host, showFrame, openTheatre } = render(true);
    showFrame();
    openTheatre();
    const stage = host.querySelector<HTMLElement>('.stage');
    if (stage === null) {
      throw new Error('no stage');
    }
    const rect =
      (width: number, height: number): (() => DOMRect) =>
      () =>
        ({ left: 0, top: 0, width, height }) as DOMRect;
    stage.getBoundingClientRect = rect(1440, 900);
    vi.advanceTimersByTime(200);
    expect(live.sent).toEqual([{ kind: 'viewport', width: 1440, height: 900 }]);
    live.replies.at(-1)?.complete();
    stage.getBoundingClientRect = rect(1200, 800);
    hooks.resized?.();
    vi.advanceTimersByTime(200);
    expect(live.sent).toEqual([
      { kind: 'viewport', width: 1440, height: 900 },
      { kind: 'viewport', width: 1200, height: 800 },
    ]);
    live.replies.at(-1)?.complete();
    hooks.resized?.();
    vi.advanceTimersByTime(200);
    expect(live.sent).toHaveLength(2);
    vi.unstubAllGlobals();
  });

  it('puts the focus on the control that opened the window when it is still there', () => {
    const { host, fixture, refresh, openTheatre, showFrame } = render(true);
    const takeOver = document.createElement('button');
    document.body.append(takeOver);
    takeOver.focus();
    openTheatre();
    expect(document.activeElement).toBe(host.querySelector('.stage'));
    showFrame();
    fixture.componentRef.setInput('takenOver', true);
    refresh();
    expect(document.activeElement).toBe(host.querySelector('.stage'));
    host.querySelector<HTMLButtonElement>('[aria-label="Exit full screen"]')?.click();
    refresh();
    expect(document.activeElement).toBe(takeOver);
    takeOver.remove();
  });

  it('tells the panel to put the focus back when the control that opened the window is gone', () => {
    const { host, fixture, openTheatre } = render(true);
    const takeOver = document.createElement('button');
    document.body.append(takeOver);
    takeOver.focus();
    openTheatre();
    takeOver.remove();
    let exited = 0;
    fixture.componentInstance.exited.subscribe(() => (exited += 1));
    host.querySelector<HTMLButtonElement>('[aria-label="Exit full screen"]')?.click();
    expect(exited).toBe(1);
  });

  it('keeps Tab inside the window, even before the takeover lands', () => {
    const { host, openTheatre } = render(false);
    openTheatre();
    const dialog = host.querySelector<HTMLElement>('[role="dialog"]');
    const stage = host.querySelector<HTMLElement>('.stage');
    stage?.focus();
    dialog?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    expect(document.activeElement).toBe(host.querySelector('[aria-label="Exit full screen"]'));
    dialog?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true }),
    );
    expect(document.activeElement).toBe(stage);
  });

  it('sends Tab to the page, and Shift+Tab from the first control back to it', () => {
    const { live, host, showFrame, openTheatre } = render(true);
    showFrame();
    openTheatre();
    const dialog = host.querySelector<HTMLElement>('[role="dialog"]');
    const stage = host.querySelector<HTMLElement>('.stage');
    stage?.focus();
    stage?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    expect(live.sent).toEqual([{ kind: 'key', key: 'Tab' }]);
    live.replies.at(-1)?.complete();
    host.querySelector<HTMLElement>('[aria-label="Back"]')?.focus();
    dialog?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true }),
    );
    expect(document.activeElement).toBe(stage);
  });

  it('takes the whole address on a click, and leaves a dragged range alone', () => {
    const { host, showFrame, openTheatre } = render(true);
    showFrame('https://example.com/docs');
    openTheatre();
    const field = host.querySelector<HTMLInputElement>(
      '[role="dialog"] input[aria-label="Address"]',
    );
    if (field === null) {
      throw new Error('no address field');
    }
    const press = (): void => {
      field.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      field.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    };
    field.setSelectionRange(4, 4);
    press();
    expect(field.selectionStart).toBe(0);
    expect(field.selectionEnd).toBe('https://example.com/docs'.length);
    field.focus();
    field.setSelectionRange(8, 8);
    press();
    expect(field.selectionStart).toBe(8);
    expect(field.selectionEnd).toBe(8);
    field.setSelectionRange(8, 20);
    press();
    expect(field.selectionStart).toBe(8);
    expect(field.selectionEnd).toBe(20);
  });

  it('brings the keyboard back into the window when a press lands on its background', () => {
    const { host, openTheatre } = render(true);
    openTheatre();
    const dialog = host.querySelector<HTMLElement>('[role="dialog"]');
    (document.activeElement as HTMLElement | null)?.blur();
    const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    dialog?.dispatchEvent(press);
    expect(press.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(host.querySelector('.stage'));
  });

  it('never rewrites the address while the owner is in the field', () => {
    const { host, showFrame, openTheatre, refresh } = render(true);
    showFrame('https://example.com/');
    openTheatre();
    const field = host.querySelector<HTMLInputElement>(
      '[role="dialog"] input[aria-label="Address"]',
    );
    if (field === null) {
      throw new Error('no address field');
    }
    field.focus();
    showFrame('https://example.com/moved');
    refresh();
    expect(field.value).toBe('https://example.com/');
  });

  it('leaves the window when the page leaves full screen on its own', () => {
    const { screen, host, openTheatre, refresh } = render(true);
    openTheatre();
    expect(host.querySelector('[role="dialog"]')).not.toBeNull();
    screen.leftFullScreen.next(false);
    refresh();
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(screen.exits).toBe(1);
  });

  it('releases the browser from the window, and tells the panel', () => {
    const { screen, fixture, host, openTheatre } = render(true);
    openTheatre();
    let released = 0;
    fixture.componentInstance.released.subscribe(() => (released += 1));
    const release = [...host.querySelectorAll('button')].find(
      (button) => button.textContent?.trim() === 'Release',
    );
    release?.click();
    fixture.detectChanges();
    expect(released).toBe(1);
    expect(screen.exits).toBe(1);
    expect(host.querySelector('[role="dialog"]')).toBeNull();
  });

  it('shows a tab per browser tab, and switches, closes, and opens them while taken over', () => {
    const { live, host, showTabs, showFrame, refresh } = render(true);
    showFrame();
    showTabs(
      [
        { id: 'tab-1', title: 'Happening now. / X', url: 'https://x.com/i/flow/login' },
        { id: 'tab-2', title: 'Sign in - Google Accounts', url: 'https://accounts.google.com/' },
      ],
      'tab-2',
    );
    const strip = host.querySelector('[role="tablist"]');
    expect(strip?.getAttribute('aria-label')).toBe('Browser tabs');
    const tabs = [...host.querySelectorAll<HTMLElement>('[role="tab"]')];
    expect(tabs.map((tab) => tab.textContent?.trim())).toEqual([
      'Happening now. / X',
      'Sign in - Google Accounts',
    ]);
    expect(tabs[0]?.getAttribute('aria-selected')).toBe('false');
    expect(tabs[1]?.getAttribute('aria-selected')).toBe('true');
    expect(tabs[1]?.getAttribute('tabindex')).toBe('0');
    expect(tabs[0]?.getAttribute('tabindex')).toBe('-1');
    expect(host.querySelector<HTMLInputElement>('input[aria-label="Address"]')?.value).toBe(
      'https://accounts.google.com/',
    );

    tabs[0]?.click();
    live.replies.at(-1)?.complete();
    expect(live.sent).toEqual([{ kind: 'tab-select', tabId: 'tab-1' }]);
    host.querySelector<HTMLElement>('[aria-label="Close Happening now. / X"]')?.click();
    live.replies.at(-1)?.complete();
    host.querySelector<HTMLElement>('[aria-label="New tab"]')?.click();
    live.replies.at(-1)?.complete();
    expect(live.sent.slice(1)).toEqual([
      { kind: 'tab-close', tabId: 'tab-1' },
      { kind: 'tab-open' },
    ]);
    refresh();
  });

  it('keeps the tab strip in the window’s top bar, so the page cannot squeeze it out', () => {
    const { live, host, showTabs, showFrame, openTheatre, refresh } = render(true);
    openTheatre();
    showFrame();
    showTabs(
      [
        { id: 'tab-1', title: 'Happening now. / X', url: 'https://x.com/i/flow/login' },
        { id: 'tab-2', title: 'Sign in - Google Accounts', url: 'https://accounts.google.com/' },
      ],
      'tab-2',
    );
    const dialog = host.querySelector('[role="dialog"]');
    const bar = dialog?.querySelector('.bar');
    const inFlow = [...(dialog?.children ?? [])].filter(
      (child) => !child.classList.contains('clip-bar'),
    );
    expect(inFlow.slice(0, 2).map((child) => child.className)).toEqual([
      'bar',
      expect.stringContaining('stage'),
    ]);
    expect(bar?.querySelector('[role="tablist"]')).not.toBeNull();
    expect(bar?.querySelector('input[aria-label="Address"]')).not.toBeNull();

    bar?.querySelector<HTMLElement>('[role="tab"][data-tab-id="tab-1"]')?.click();
    live.replies.at(-1)?.complete();
    expect(live.sent.at(-1)).toEqual({ kind: 'tab-select', tabId: 'tab-1' });
    refresh();
  });

  it('moves the focus to the tab that takes a closed one’s place', () => {
    const { live, host, showTabs } = render(true);
    showTabs(
      [
        { id: 'tab-1', title: 'One', url: 'https://one.example/' },
        { id: 'tab-2', title: 'Two', url: 'https://two.example/' },
        { id: 'tab-3', title: 'Three', url: 'https://three.example/' },
      ],
      'tab-2',
    );
    host.querySelector<HTMLElement>('[aria-label="Close Two"]')?.click();
    live.replies.at(-1)?.complete();
    showTabs(
      [
        { id: 'tab-1', title: 'One', url: 'https://one.example/' },
        { id: 'tab-3', title: 'Three', url: 'https://three.example/' },
      ],
      'tab-3',
    );
    expect(document.activeElement?.getAttribute('data-tab-id')).toBe('tab-3');
  });

  it('leaves the focus alone when a close never lands', () => {
    const { live, host, showTabs } = render(true);
    const tabs = [
      { id: 'tab-1', title: 'One', url: 'https://one.example/' },
      { id: 'tab-2', title: 'Two', url: 'https://two.example/' },
    ];
    showTabs(tabs, 'tab-1');
    host.querySelector<HTMLElement>('[aria-label="Close One"]')?.click();
    live.replies.at(-1)?.complete();
    showTabs(tabs, 'tab-1');
    showTabs([{ ...tabs[0]!, title: 'One, updated' }, tabs[1]!], 'tab-1');
    expect(document.activeElement?.getAttribute('data-tab-id')).not.toBe('tab-2');
  });

  it('shows a single tab read-only until the owner takes over, and no strip for one page', () => {
    const { host, showTabs, showFrame } = render(false);
    showFrame();
    showTabs([{ id: 'tab-1', title: 'Happening now.', url: 'https://x.com/' }], 'tab-1');
    expect(host.querySelector('[role="tablist"]')).toBeNull();

    showTabs(
      [
        { id: 'tab-1', title: 'Happening now.', url: 'https://x.com/' },
        { id: 'tab-2', title: '', url: 'https://accounts.google.com/signin' },
      ],
      'tab-2',
    );
    const tabs = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    expect(tabs).toHaveLength(2);
    expect(tabs[1]?.textContent?.trim()).toBe('accounts.google.com');
    expect(tabs.every((tab) => tab.getAttribute('aria-disabled') === 'true')).toBe(true);
    expect(host.querySelector('[aria-label="New tab"]')).toBeNull();
    expect(host.querySelector('[aria-label^="Close "]')).toBeNull();

    showTabs(
      [
        { id: 'tab-1', title: 'One', url: 'https://one.example/' },
        { id: 'tab-2', title: 'Two', url: 'https://two.example/' },
      ],
      null,
    );
    const fallback = [...host.querySelectorAll<HTMLElement>('[role="tab"]')];
    expect(fallback[0]?.getAttribute('tabindex')).toBe('0');
    expect(fallback[1]?.getAttribute('tabindex')).toBe('-1');
  });

  it('moves between tabs with the arrows and Home/End, and puts the focus on the new one', () => {
    const { live, host, showTabs } = render(true);
    const tabs: LiveTab[] = [
      { id: 'tab-1', title: 'One', url: 'https://one.example/' },
      { id: 'tab-2', title: 'Two', url: 'https://two.example/' },
      { id: 'tab-3', title: 'Three', url: 'https://three.example/' },
    ];
    showTabs(tabs, 'tab-1');
    const strip = host.querySelector<HTMLElement>('[role="tablist"]');
    const focusTab = (id: string): void => {
      host.querySelector<HTMLElement>(`[data-tab-id="${id}"]`)?.focus();
    };
    focusTab('tab-1');
    strip?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }),
    );
    live.replies.at(-1)?.complete();
    expect(live.sent).toEqual([{ kind: 'tab-select', tabId: 'tab-2' }]);

    showTabs(tabs, 'tab-1');
    focusTab('tab-1');
    strip?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }),
    );
    live.replies.at(-1)?.complete();
    expect(live.sent.at(-1)).toEqual({ kind: 'tab-select', tabId: 'tab-3' });

    showTabs(tabs, 'tab-2');
    focusTab('tab-2');
    strip?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }),
    );
    live.replies.at(-1)?.complete();
    expect(live.sent.at(-1)).toEqual({ kind: 'tab-select', tabId: 'tab-1' });
    expect(document.activeElement?.getAttribute('data-tab-id')).toBe('tab-1');
  });

  it('leaves a modified arrow to the window, so Alt+← goes back instead of switching tabs', () => {
    const { live, host, showTabs, openTheatre } = render(true);
    openTheatre();
    showTabs(
      [
        { id: 'tab-1', title: 'One', url: 'https://one.example/' },
        { id: 'tab-2', title: 'Two', url: 'https://two.example/' },
      ],
      'tab-1',
    );
    host.querySelector<HTMLElement>('[role="tablist"]')?.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'ArrowLeft',
        altKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    live.replies.at(-1)?.complete();
    expect(live.sent).toEqual([{ kind: 'back', tabId: 'tab-1' }]);
  });
});

describe('BrowserLive clipboard (ADR 0237)', () => {
  it('has no Copy or Paste until the owner takes the browser over', () => {
    const { host } = render(false);
    expect(host.querySelector('button[aria-label="Copy from the page"]')).toBeNull();
    expect(host.querySelector('button[aria-label="Paste into the page"]')).toBeNull();
  });

  it("copies the page's selection into the clipboard and says how much, never what", async () => {
    const { written } = stubClipboard();
    const { live, host, refresh, showFrame } = render(true);
    showFrame();
    host.querySelector<HTMLButtonElement>('button[aria-label="Copy from the page"]')?.click();
    expect(live.copies).toEqual([{ cut: false }]);
    live.copied[0]?.next({ text: 'Bonjour 🙂', truncated: false });
    live.copied[0]?.complete();
    await settle();
    refresh();
    expect(written).toEqual(['Bonjour 🙂']);
    const notice = host.querySelector('.clip-notice.shown');
    expect(notice?.textContent?.trim()).toBe('Copied 9 characters');
    expect(notice?.textContent).not.toContain('Bonjour');
  });

  it('leaves the clipboard alone when nothing is selected', async () => {
    const { written } = stubClipboard();
    const { live, host, refresh, showFrame } = render(true);
    showFrame();
    host.querySelector<HTMLButtonElement>('button[aria-label="Copy from the page"]')?.click();
    live.copied[0]?.next({ text: '', truncated: false });
    live.copied[0]?.complete();
    await settle();
    refresh();
    expect(written).toEqual([]);
    expect(host.querySelector('.clip-notice.shown')?.textContent?.trim()).toBe(
      'Nothing is selected in the page',
    );
  });

  it('copies on Ctrl+C and cuts on Cmd+X, and neither reaches the page as a key', () => {
    stubClipboard();
    const { live, host, showFrame } = render(true);
    showFrame();
    const stage = host.querySelector<HTMLElement>('.stage');
    const copyKey = new KeyboardEvent('keydown', {
      key: 'c',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    stage?.dispatchEvent(copyKey);
    stage?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'x', metaKey: true, bubbles: true, cancelable: true }),
    );
    expect(copyKey.defaultPrevented).toBe(true);
    expect(live.copies).toEqual([{ cut: false }]);
    live.copied[0]?.next({ text: 'a', truncated: false });
    live.copied[0]?.complete();
    expect(live.copies).toEqual([{ cut: false }, { cut: true }]);
    expect(live.sent).toEqual([]);
  });

  it("pastes the phone's own Paste on its keyboard field as one paste, lines included", () => {
    const { live, host, refresh } = tappedField();
    const field = host.querySelector<HTMLTextAreaElement>('textarea.soft-keys');
    const event = pasteEvent('first line\r\nsecond line');
    field?.dispatchEvent(event);
    refresh();
    expect(event.defaultPrevented).toBe(true);
    expect(field?.value).toBe('');
    expect(live.sent.at(-1)).toEqual({ kind: 'paste', text: 'first line\nsecond line' });
    expect(host.querySelector('.clip-notice.shown')?.textContent?.trim()).toBe('Pasted');
  });

  it('reads the clipboard for the Paste button and sends it to the page', async () => {
    const { clipboard } = stubClipboard('from the phone');
    const { live, host, refresh, showFrame } = render(true);
    showFrame();
    host.querySelector<HTMLButtonElement>('button[aria-label="Paste into the page"]')?.click();
    await settle();
    refresh();
    expect(clipboard.readText).toHaveBeenCalledTimes(1);
    expect(live.sent).toEqual([{ kind: 'paste', text: 'from the phone' }]);
  });

  it('says so when the clipboard holds no text or cannot be read', async () => {
    const { clipboard } = stubClipboard('');
    const { live, host, refresh, showFrame } = render(true);
    showFrame();
    const paste = host.querySelector<HTMLButtonElement>('button[aria-label="Paste into the page"]');
    paste?.click();
    await settle();
    refresh();
    expect(host.querySelector('.clip-notice.shown')?.textContent?.trim()).toBe(
      'The clipboard holds no text',
    );
    clipboard.readText.mockRejectedValueOnce(new Error('NotAllowedError'));
    paste?.click();
    await settle();
    refresh();
    expect(host.querySelector('.clip-notice.shown')?.textContent).toContain(
      'The clipboard could not be read',
    );
    expect(live.sent).toEqual([]);
  });

  it('reads the clipboard itself after Ctrl+V only when no paste event follows', async () => {
    vi.useFakeTimers();
    const { clipboard } = stubClipboard('shell text');
    const { live, host, showFrame } = render(true);
    showFrame();
    const stage = host.querySelector<HTMLElement>('.stage');
    const ctrlV = (): void => {
      stage?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'v', ctrlKey: true, bubbles: true, cancelable: true }),
      );
    };
    ctrlV();
    stage?.dispatchEvent(pasteEvent('event text'));
    await vi.advanceTimersByTimeAsync(300);
    expect(clipboard.readText).not.toHaveBeenCalled();
    live.replies.at(-1)?.complete();
    ctrlV();
    await vi.advanceTimersByTimeAsync(300);
    expect(clipboard.readText).toHaveBeenCalledTimes(1);
    expect(live.sent).toEqual([
      { kind: 'paste', text: 'event text' },
      { kind: 'paste', text: 'shell text' },
    ]);
  });

  it('pastes from text when iOS leaves text/plain empty', () => {
    const { live, field, host, refresh } = tappedField();
    const event = pasteEventWith({ 'text/plain': '', text: 'pinched text' });
    field.dispatchEvent(event);
    refresh();
    expect(event.defaultPrevented).toBe(true);
    expect(live.sent.at(-1)).toEqual({ kind: 'paste', text: 'pinched text' });
    expect(host.querySelector('.clip-notice.shown')?.textContent?.trim()).toBe('Pasted');
  });

  it("pastes the paste event's first string item when no format answers", async () => {
    vi.useFakeTimers();
    const { live, field, host, refresh } = tappedField();
    field.dispatchEvent(
      pasteEventWith({}, [
        { kind: 'file', type: 'image/png' },
        { kind: 'string', type: 'text/html', text: 'from an item' },
      ]),
    );
    await vi.advanceTimersByTimeAsync(1_000);
    refresh();
    expect(live.sent.filter((input) => input.kind === 'paste')).toEqual([
      { kind: 'paste', text: 'from an item' },
    ]);
    expect(host.querySelector('.clip-notice.shown')?.textContent?.trim()).toBe('Pasted');
  });

  it("lets an empty paste land in the hidden field and sends the field's text as one paste", async () => {
    vi.useFakeTimers();
    const { live, field, host, refresh } = tappedField();
    const event = pasteEventWith({ 'text/plain': '' });
    field.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    nativePaste(field, 'line one\r\nline two');
    refresh();
    expect(field.value).toBe('');
    expect(live.sent.filter((input) => input.kind === 'text')).toEqual([]);
    expect(live.sent.at(-1)).toEqual({ kind: 'paste', text: 'line one\nline two' });
    await vi.advanceTimersByTimeAsync(1_000);
    refresh();
    expect(host.querySelector('.clip-notice')?.textContent).not.toContain('holds no text');
  });

  it('sends one paste when the item and the hidden field both bring the text', async () => {
    vi.useFakeTimers();
    const { live, field } = tappedField();
    field.dispatchEvent(pasteEventWith({}, [{ kind: 'string', type: 'text/plain', text: 'once' }]));
    await vi.advanceTimersByTimeAsync(0);
    nativePaste(field, 'once');
    await vi.advanceTimersByTimeAsync(1_000);
    expect(live.sent.filter((input) => input.kind === 'paste' || input.kind === 'text')).toEqual([
      { kind: 'paste', text: 'once' },
    ]);
    expect(field.value).toBe('');
  });

  it('says the clipboard holds no text only when every path came back empty', async () => {
    vi.useFakeTimers();
    const { live, field, host, refresh } = tappedField();
    field.dispatchEvent(pasteEventWith({}, [{ kind: 'string', type: 'text/plain', text: '' }]));
    await vi.advanceTimersByTimeAsync(100);
    refresh();
    expect(host.querySelector('.clip-notice.shown')).toBeNull();
    await vi.advanceTimersByTimeAsync(1_000);
    refresh();
    expect(host.querySelector('.clip-notice.shown')?.textContent?.trim()).toBe(
      'The clipboard holds no text',
    );
    expect(live.sent.filter((input) => input.kind === 'paste')).toEqual([]);
  });

  it('calls readText in the tap itself, before anything is awaited', () => {
    const { clipboard } = stubClipboard('from the phone');
    const { host, showFrame } = render(true);
    showFrame();
    host.querySelector<HTMLButtonElement>('button[aria-label="Paste into the page"]')?.click();
    expect(clipboard.readText).toHaveBeenCalledTimes(1);
  });

  it('focuses the hidden field with a hint when iOS refuses the read', async () => {
    const { clipboard } = stubClipboard('secret words');
    clipboard.readText.mockRejectedValueOnce(new DOMException('denied', 'NotAllowedError'));
    const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((name) =>
      vi.spyOn(console, name),
    );
    const { live, host, refresh, showFrame } = render(true);
    showFrame();
    host.querySelector<HTMLButtonElement>('button[aria-label="Paste into the page"]')?.click();
    await settle();
    refresh();
    const field = host.querySelector<HTMLTextAreaElement>('textarea.soft-keys');
    expect(document.activeElement).toBe(field);
    expect(host.querySelector('.clip-notice.shown')?.textContent).toContain(
      'Pinch in with three fingers',
    );
    expect(live.sent).toEqual([]);
    if (field !== null) {
      field.dispatchEvent(pasteEventWith({ 'text/plain': 'secret words' }));
    }
    expect(live.sent.at(-1)).toEqual({ kind: 'paste', text: 'secret words' });
    for (const log of logs) {
      expect(JSON.stringify(log.mock.calls)).not.toContain('secret words');
    }
  });

  it('falls back the same way when the browser has no clipboard read at all', async () => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    const { host, refresh, showFrame } = render(true);
    showFrame();
    host.querySelector<HTMLButtonElement>('button[aria-label="Paste into the page"]')?.click();
    await settle();
    refresh();
    expect(document.activeElement).toBe(host.querySelector('textarea.soft-keys'));
    expect(host.querySelector('.clip-notice.shown')?.textContent).toContain(
      'The clipboard could not be read here',
    );
  });

  it('puts Copy and Paste over the page in the full-screen window', () => {
    const { host, openTheatre, showFrame } = render(true);
    showFrame();
    openTheatre();
    const bar = host.querySelector('.theatre .clip-bar');
    expect(bar?.getAttribute('aria-label')).toBe('Clipboard');
    expect([...(bar?.querySelectorAll('button') ?? [])].map((b) => b.ariaLabel)).toEqual([
      'Copy from the page',
      'Paste into the page',
    ]);
  });
});
