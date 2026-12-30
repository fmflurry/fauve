import { TestBed } from '@angular/core/testing';
import { NavigationEnd, Router, type Event } from '@angular/router';
import { Subject } from 'rxjs';
import { BrowserPushAdapter } from '@/modules/bots/infrastructure/adapters/browser-push.adapter';

const serverKey = 'AQID';

function held(keyBytes: number[], endpoint: string) {
  return {
    options: { applicationServerKey: new Uint8Array(keyBytes).buffer },
    unsubscribe: vi.fn(() => Promise.resolve(true)),
    toJSON: () => ({ endpoint, keys: { p256dh: 'p', auth: 'a' } }),
  };
}

function install(current: ReturnType<typeof held> | null) {
  const fresh = held([1, 2, 3], 'https://web.push.apple.com/new');
  const pushManager = {
    getSubscription: vi.fn(() => Promise.resolve(current)),
    subscribe: vi.fn((_options: PushSubscriptionOptionsInit) => Promise.resolve(fresh)),
  };
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: {
      register: vi.fn(() => Promise.resolve()),
      ready: Promise.resolve({ pushManager }),
    },
  });
  return pushManager;
}

const stripped: unknown[] = [];

const routerEvents = new Subject<Event>();
let navigated = true;

function adapter(): BrowserPushAdapter {
  TestBed.configureTestingModule({
    providers: [
      BrowserPushAdapter,
      {
        provide: Router,
        useValue: {
          get navigated() {
            return navigated;
          },
          events: routerEvents,
          navigate: (commands: unknown, extras: unknown) => stripped.push([commands, extras]),
        },
      },
    ],
  });
  return TestBed.inject(BrowserPushAdapter);
}

const botId = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';

describe('BrowserPushAdapter', () => {
  afterEach(() => {
    Reflect.deleteProperty(navigator, 'serviceWorker');
    stripped.length = 0;
    navigated = true;
    window.history.replaceState(null, '', '/');
  });

  it('waits for the first navigation to end before dropping ?bot=, so the router cannot restore it', () => {
    navigated = false;
    window.history.replaceState(null, '', `/?bot=${botId}`);
    expect(adapter().launchBot()).toBe(botId);
    expect(stripped).toEqual([]);
    routerEvents.next(new NavigationEnd(1, `/?bot=${botId}`, `/?bot=${botId}`));
    expect(stripped).toEqual([
      [[], { queryParams: { bot: null }, queryParamsHandling: 'merge', replaceUrl: true }],
    ]);
    routerEvents.next(new NavigationEnd(2, '/settings', '/settings'));
    expect(stripped).toHaveLength(1);
  });

  it('reads the golem a tapped notification opened the app on, once, and drops it from the address', () => {
    window.history.replaceState(null, '', `/?bot=${botId}&x=1`);
    expect(adapter().launchBot()).toBe(botId);
    expect(stripped).toEqual([
      [[], { queryParams: { bot: null }, queryParamsHandling: 'merge', replaceUrl: true }],
    ]);
    window.history.replaceState(null, '', '/?bot=not-a-uuid');
    expect(TestBed.inject(BrowserPushAdapter).launchBot()).toBeNull();
    expect(stripped[1]).toEqual([
      [],
      { queryParams: { bot: null }, queryParamsHandling: 'merge', replaceUrl: true },
    ]);
    window.history.replaceState(null, '', '/');
    expect(TestBed.inject(BrowserPushAdapter).launchBot()).toBeNull();
  });

  it('passes on the golem of each tap the service worker posts, and ignores other messages', () => {
    const target = new EventTarget();
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: target });
    const opened: { id: string | null; target: unknown }[] = [];
    const stop = adapter().onTap((id, pushTarget) => opened.push({ id, target: pushTarget }));
    const post = (data: unknown) => target.dispatchEvent(new MessageEvent('message', { data }));
    post({ type: 'fauve.open-bot', botId });
    post({ type: 'fauve.open-bot', target: { kind: 'agenda', day: '2026-12-30' } });
    post({ type: 'fauve.open-bot', botId: 'javascript:alert(1)' });
    post({ type: 'other', botId });
    post(null);
    stop();
    post({ type: 'fauve.open-bot', botId });
    expect(opened).toEqual([
      { id: botId, target: undefined },
      { id: null, target: { kind: 'agenda', day: '2026-12-30' } },
    ]);
  });

  it('keeps a subscription made with the server key', async () => {
    const same = held([1, 2, 3], 'https://web.push.apple.com/kept');
    const pushManager = install(same);
    const result = await adapter().subscribe(serverKey);
    expect(result.endpoint).toBe('https://web.push.apple.com/kept');
    expect(same.unsubscribe).not.toHaveBeenCalled();
    expect(pushManager.subscribe).not.toHaveBeenCalled();
  });

  it('replaces a subscription made with another key', async () => {
    const stale = held([4, 5, 6], 'https://web.push.apple.com/stale');
    const pushManager = install(stale);
    const result = await adapter().subscribe(serverKey);
    expect(stale.unsubscribe).toHaveBeenCalledTimes(1);
    expect(result.endpoint).toBe('https://web.push.apple.com/new');
    const options = pushManager.subscribe.mock.calls[0]?.[0];
    expect(options?.userVisibleOnly).toBe(true);
    expect([...new Uint8Array(options?.applicationServerKey as Uint8Array)]).toEqual([1, 2, 3]);
  });

  it('subscribes when the browser holds none', async () => {
    const pushManager = install(null);
    const result = await adapter().subscribe(serverKey);
    expect(pushManager.subscribe).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      endpoint: 'https://web.push.apple.com/new',
      keys: { p256dh: 'p', auth: 'a' },
    });
  });
});
