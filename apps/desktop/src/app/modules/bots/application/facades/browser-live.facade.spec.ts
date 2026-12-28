import { TestBed } from '@angular/core/testing';
import { browserPasteMaxLength, type BrowserCopyResult, type BrowserInput } from '@fauve/shared';
import { Observable, Subject } from 'rxjs';
import { BrowserLiveFacade } from '@/modules/bots/application/facades/browser-live.facade';
import {
  BrowserLivePort,
  type LiveEvent,
  type LiveTab,
} from '@/modules/bots/core/ports/browser-live.port';

class HeldLive extends BrowserLivePort {
  readonly sent: { botId: string; input: BrowserInput }[] = [];
  readonly replies: Subject<void>[] = [];
  readonly streams: Subject<LiveEvent>[] = [];

  live(): Observable<LiveEvent> {
    const stream = new Subject<LiveEvent>();
    this.streams.push(stream);
    return stream;
  }

  send(botId: string, input: BrowserInput): Observable<void> {
    this.sent.push({ botId, input });
    const reply = new Subject<void>();
    this.replies.push(reply);
    return reply;
  }

  readonly copies: { botId: string; request: { cut?: boolean; tabId?: string } }[] = [];
  readonly copied: Subject<BrowserCopyResult>[] = [];

  copy(botId: string, request: { cut?: boolean; tabId?: string }): Observable<BrowserCopyResult> {
    return new Observable<BrowserCopyResult>((subscriber) => {
      this.copies.push({ botId, request });
      const reply = new Subject<BrowserCopyResult>();
      this.copied.push(reply);
      return reply.subscribe(subscriber);
    });
  }
}

function setup() {
  const live = new HeldLive();
  TestBed.configureTestingModule({
    providers: [BrowserLiveFacade, { provide: BrowserLivePort, useValue: live }],
  });
  const facade = TestBed.inject(BrowserLiveFacade);
  facade.watch('bot-a');
  return { live, facade };
}

// The next spec file of the same process would wait for ever on a clock that stands still.
afterEach(() => {
  vi.useRealTimers();
});

describe('BrowserLiveFacade clipboard (ADR 0237)', () => {
  beforeEach(() => {
    URL.createObjectURL ??= () => 'blob:frame';
    URL.revokeObjectURL ??= () => undefined;
  });

  it('pastes after what was typed, in parts, aimed at the tab in view', () => {
    const { live, facade } = setup();
    live.streams[0]?.next({
      type: 'tabs',
      tabs: [{ id: 'tab-1', title: 'X', url: 'https://x.com/' }],
      activeId: 'tab-1',
    });
    facade.type('ab');
    const long = 'x'.repeat(browserPasteMaxLength) + 'tail\r\nend';
    expect(facade.paste(long)).toBe(true);
    expect(facade.pending()).toBe(3);
    live.replies[0]?.complete();
    live.replies[1]?.complete();
    expect(live.sent.map((sent) => sent.input)).toEqual([
      { kind: 'text', text: 'ab', tabId: 'tab-1' },
      { kind: 'paste', text: 'x'.repeat(browserPasteMaxLength), tabId: 'tab-1' },
      { kind: 'paste', text: 'tail\nend', tabId: 'tab-1' },
    ]);
  });

  it('refuses a paste over the whole limit and sends nothing', () => {
    const { live, facade } = setup();
    expect(facade.paste('x'.repeat(100_001))).toBe(false);
    expect(live.sent).toEqual([]);
  });

  it('copies only once the inputs before it reached the page', async () => {
    const { live, facade } = setup();
    facade.send({ kind: 'click', x: 0.5, y: 0.5 });
    const copied = facade.copy(true);
    expect(live.copies).toEqual([]);
    live.replies[0]?.complete();
    expect(live.copies).toEqual([{ botId: 'bot-a', request: { cut: true } }]);
    live.copied[0]?.next({ text: 'hello', truncated: false });
    live.copied[0]?.complete();
    await expect(copied).resolves.toEqual({ text: 'hello', truncated: false });
    expect(facade.pending()).toBe(0);
  });

  it("rejects a refused copy with the gateway's reason, also shown as the error", async () => {
    const { live, facade } = setup();
    const copied = facade.copy();
    live.copied[0]?.error(new Error('The browser is not taken over'));
    await expect(copied).rejects.toThrow('The browser is not taken over');
    expect(facade.error()).toBe('The browser is not taken over');
  });
});

describe('BrowserLiveFacade', () => {
  beforeEach(() => {
    URL.createObjectURL ??= () => 'blob:frame';
    URL.revokeObjectURL ??= () => undefined;
  });

  it("keeps the page's address from the newest frame, and asks for the owner's own window", () => {
    const { live, facade } = setup();
    live.streams[0]?.next({
      type: 'frame',
      jpeg: '/9j/',
      url: 'https://example.com/',
      tabId: null,
    });
    expect(facade.url()).toBe('https://example.com/');
    facade.fit(1440, 900);
    expect(live.sent).toEqual([
      { botId: 'bot-a', input: { kind: 'viewport', width: 1440, height: 900 } },
    ]);
    expect(facade.pending()).toBe(0);
    facade.send({ kind: 'click', x: 0.1, y: 0.1 });
    expect(facade.pending()).toBe(1);
    facade.fit(1200, 800);
    expect(facade.pending()).toBe(1);
    facade.watch('bot-b');
    expect(facade.url()).toBeNull();
  });

  it('follows the browser tabs, and sends the owner switches, closes, and new tabs', () => {
    const { live, facade } = setup();
    const tabs: LiveTab[] = [
      { id: 'tab-1', title: 'Happening now.', url: 'https://x.com/i/flow/login' },
      { id: 'tab-2', title: 'Sign in - Google Accounts', url: 'https://accounts.google.com/' },
    ];
    live.streams[0]?.next({ type: 'tabs', tabs, activeId: 'tab-2' });
    expect(facade.tabs().map((tab) => tab.id)).toEqual(['tab-1', 'tab-2']);
    expect(facade.activeTabId()).toBe('tab-2');
    expect(facade.url()).toBe('https://accounts.google.com/');
    expect(facade.state()).toBe('live');

    facade.selectTab('tab-1');
    live.replies[0]?.complete();
    facade.closeTab('tab-2');
    live.replies[1]?.complete();
    facade.openTab();
    live.replies[2]?.complete();
    expect(live.sent.map((sent) => sent.input)).toEqual([
      { kind: 'tab-select', tabId: 'tab-1' },
      { kind: 'tab-close', tabId: 'tab-2' },
      { kind: 'tab-open' },
    ]);

    facade.watch('bot-b');
    expect(facade.tabs()).toEqual([]);
    expect(facade.activeTabId()).toBeNull();
  });

  it('aims a page action at the tab in view', () => {
    const { live, facade } = setup();
    live.streams[0]?.next({
      type: 'tabs',
      tabs: [
        { id: 'tab-1', title: 'X', url: 'https://x.com/' },
        { id: 'tab-2', title: 'Google', url: 'https://accounts.google.com/' },
      ],
      activeId: 'tab-2',
    });
    facade.send({ kind: 'key', key: 'Enter' });
    live.replies.at(-1)?.complete();
    expect(live.sent.at(-1)?.input).toEqual({ kind: 'key', key: 'Enter', tabId: 'tab-2' });
  });

  it('keeps gathered typing on the tab the batch began on', () => {
    vi.useFakeTimers();
    const { live, facade } = setup();
    const tabs: LiveTab[] = [
      { id: 'tab-1', title: 'X', url: 'https://x.com/' },
      { id: 'tab-2', title: 'Google', url: 'https://accounts.google.com/' },
    ];
    live.streams[0]?.next({ type: 'tabs', tabs, activeId: 'tab-1' });
    facade.type('secret');
    live.streams[0]?.next({ type: 'tabs', tabs, activeId: 'tab-2' });
    vi.advanceTimersByTime(200);
    live.replies.at(-1)?.complete();
    expect(live.sent.at(-1)?.input).toEqual({ kind: 'text', text: 'secret', tabId: 'tab-1' });
  });

  it('aims the first input after a tab switch at the tab the owner chose', () => {
    const { live, facade } = setup();
    live.streams[0]?.next({
      type: 'tabs',
      tabs: [
        { id: 'tab-1', title: 'X', url: 'https://x.com/' },
        { id: 'tab-2', title: 'Google', url: 'https://accounts.google.com/' },
      ],
      activeId: 'tab-1',
    });
    facade.selectTab('tab-2');
    facade.send({ kind: 'key', key: 'Enter' });
    live.replies[0]?.complete();
    live.replies[1]?.complete();
    expect(live.sent.at(-1)?.input).toEqual({ kind: 'key', key: 'Enter', tabId: 'tab-2' });
  });

  it('keeps the owner on the tab he chose until that tab is drawn', () => {
    const { live, facade } = setup();
    const tabs: LiveTab[] = [
      { id: 'tab-1', title: 'X', url: 'https://x.com/' },
      { id: 'tab-2', title: 'Google', url: 'https://accounts.google.com/' },
    ];
    live.streams[0]?.next({ type: 'frame', jpeg: '/9j/', url: 'https://x.com/', tabId: 'tab-1' });
    live.streams[0]?.next({ type: 'tabs', tabs, activeId: 'tab-1' });
    facade.selectTab('tab-2');
    live.streams[0]?.next({ type: 'tabs', tabs, activeId: 'tab-2' });
    facade.send({ kind: 'key', key: 'Enter' });
    live.replies.at(-1)?.complete();
    expect(live.sent.at(-1)?.input).toEqual({ kind: 'key', key: 'Enter', tabId: 'tab-2' });

    live.streams[0]?.next({
      type: 'frame',
      jpeg: '/9j/',
      url: 'https://accounts.google.com/',
      tabId: 'tab-2',
    });
    facade.send({ kind: 'key', key: 'Tab' });
    live.replies.at(-1)?.complete();
    expect(live.sent.at(-1)?.input).toEqual({ kind: 'key', key: 'Tab', tabId: 'tab-2' });
  });

  it('keeps a page-opened tab from receiving typing until its own frame is drawn', () => {
    vi.useFakeTimers();
    const { live, facade } = setup();
    const tabs: LiveTab[] = [
      { id: 'tab-1', title: 'X', url: 'https://x.com/' },
      { id: 'tab-2', title: 'Google', url: 'https://accounts.google.com/' },
    ];
    live.streams[0]?.next({ type: 'frame', jpeg: '/9j/', url: 'https://x.com/', tabId: 'tab-1' });
    live.streams[0]?.next({ type: 'tabs', tabs, activeId: 'tab-1' });
    live.streams[0]?.next({ type: 'tabs', tabs, activeId: 'tab-2' });
    facade.type('secret');
    vi.advanceTimersByTime(200);
    live.replies.at(-1)?.complete();
    expect(live.sent.at(-1)?.input).toEqual({ kind: 'text', text: 'secret', tabId: 'tab-1' });
  });

  it('keeps a gathered scroll on the tab the gesture began on', () => {
    vi.useFakeTimers();
    const { live, facade } = setup();
    const tabs: LiveTab[] = [
      { id: 'tab-1', title: 'X', url: 'https://x.com/' },
      { id: 'tab-2', title: 'Google', url: 'https://accounts.google.com/' },
    ];
    live.streams[0]?.next({ type: 'frame', jpeg: '/9j/', url: 'https://x.com/', tabId: 'tab-1' });
    live.streams[0]?.next({ type: 'tabs', tabs, activeId: 'tab-1' });
    facade.scroll(0.5, 0.5, 0, 60);
    live.streams[0]?.next({ type: 'tabs', tabs, activeId: 'tab-2' });
    live.streams[0]?.next({
      type: 'frame',
      jpeg: '/9j/',
      url: 'https://accounts.google.com/',
      tabId: 'tab-2',
    });
    vi.advanceTimersByTime(200);
    live.replies.at(-1)?.complete();
    expect(live.sent.at(-1)?.input).toEqual({
      kind: 'scroll',
      x: 0.5,
      y: 0.5,
      dx: 0,
      dy: 60,
      tabId: 'tab-1',
    });
  });

  it('ignores a frame from a tab that is no longer in view', () => {
    const { live, facade } = setup();
    live.streams[0]?.next({
      type: 'tabs',
      tabs: [
        { id: 'tab-1', title: 'X', url: 'https://x.com/' },
        { id: 'tab-2', title: 'Google', url: 'https://accounts.google.com/' },
      ],
      activeId: 'tab-2',
    });
    live.streams[0]?.next({ type: 'frame', jpeg: '/9j/', url: 'https://x.com/', tabId: 'tab-1' });
    expect(facade.url()).toBe('https://accounts.google.com/');
    live.streams[0]?.next({
      type: 'frame',
      jpeg: '/9j/',
      url: 'https://x.com/next',
      tabId: null,
    });
    expect(facade.url()).toBe('https://x.com/next');
  });

  it('sends the owner inputs one after another, so text arrives before the Enter after it', () => {
    const { live, facade } = setup();
    facade.send({ kind: 'click', x: 0.1, y: 0.1 });
    facade.send({ kind: 'key', key: 'Enter' });
    expect(live.sent.map((each) => each.input.kind)).toEqual(['click']);
    expect(facade.pending()).toBe(2);
    live.replies[0]?.complete();
    expect(live.sent.map((each) => each.input.kind)).toEqual(['click', 'key']);
    live.replies[1]?.complete();
    expect(facade.pending()).toBe(0);
  });

  it('keeps sending after an input fails, and shows why', () => {
    const { live, facade } = setup();
    facade.send({ kind: 'key', key: 'Tab' });
    facade.send({ kind: 'key', key: 'Enter' });
    live.replies[0]?.error(new Error('The browser is not taken over'));
    expect(facade.error()).toBe('The browser is not taken over');
    expect(live.sent).toHaveLength(2);
  });

  it('adds wheel fractions across the gather window and sends one whole step', () => {
    vi.useFakeTimers();
    const { live, facade } = setup();
    facade.scroll(0.5, 0.4, 0.4, 0.4);
    facade.scroll(0.25, 0.8, 0.4, -0.2);
    expect(live.sent).toEqual([]);
    vi.advanceTimersByTime(200);
    expect(live.sent).toEqual([
      { botId: 'bot-a', input: { kind: 'scroll', x: 0.25, y: 0.8, dx: 1, dy: 0 } },
    ]);
    facade.scroll(0.1, 0.1, 0.2, -0.2);
    vi.advanceTimersByTime(200);
    expect(live.sent).toHaveLength(1);
    facade.scroll(0.1, 0.1, 1500, 0);
    facade.scroll(0.1, 0.1, 1500, 0);
    vi.advanceTimersByTime(200);
    live.replies[0]?.complete();
    expect(live.sent.at(-1)?.input).toEqual({ kind: 'scroll', x: 0.1, y: 0.1, dx: 2000, dy: 0 });
  });

  it('caps one oversized scroll so the gateway still accepts it', () => {
    vi.useFakeTimers();
    const { live, facade } = setup();
    facade.scroll(0.2, 0.3, 2500, -2500);
    vi.advanceTimersByTime(200);
    expect(live.sent.at(-1)?.input).toEqual({
      kind: 'scroll',
      x: 0.2,
      y: 0.3,
      dx: 2000,
      dy: -2000,
    });
    live.replies[0]?.complete();
    facade.scroll(0.2, 0.3, 2000.6, 0);
    vi.advanceTimersByTime(200);
    expect(live.sent.at(-1)?.input).toEqual({ kind: 'scroll', x: 0.2, y: 0.3, dx: 2000, dy: 0 });
  });

  it('drops what was waiting and clears the pending count when another bot is watched', () => {
    const { live, facade } = setup();
    facade.send({ kind: 'key', key: 'Tab' });
    facade.send({ kind: 'key', key: 'Enter' });
    facade.watch('bot-b');
    expect(facade.pending()).toBe(0);
    live.replies[0]?.complete();
    expect(live.sent.map((each) => each.botId)).toEqual(['bot-a']);
    facade.send({ kind: 'key', key: 'Escape' });
    expect(live.sent.at(-1)).toEqual({ botId: 'bot-b', input: { kind: 'key', key: 'Escape' } });
    expect(facade.pending()).toBe(1);
  });
});
