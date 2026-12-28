import { TestBed } from '@angular/core/testing';
import { Subject, of, type Observable } from 'rxjs';
import {
  NotchWindowFacade,
  notchLingerMs,
} from '@/modules/bots/application/facades/notch-window.facade';
import { NotchWindowPort } from '@/modules/bots/core/ports/notch.port';
import type { NotchNotice } from '@/modules/bots/core/rules/notch-notice';

const notice: NotchNotice = {
  botId: '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6',
  name: 'Bug Fixer',
  appearance: null,
  kind: 'reply',
  text: 'Fixed it.',
};

class FakeWindow extends NotchWindowPort {
  first: unknown = notice;
  readonly incoming = new Subject<unknown>();
  readonly calls: string[] = [];

  current(): Observable<{ notice: unknown; topInset: number }> {
    return of({ notice: this.first, topInset: 32 });
  }

  notices(): Observable<unknown> {
    return this.incoming.asObservable();
  }

  reply(botId: string, text: string): Observable<void> {
    this.calls.push(`reply ${botId} ${text}`);
    return of(undefined);
  }

  open(botId: string): Observable<void> {
    this.calls.push(`open ${botId}`);
    return of(undefined);
  }

  dismiss(): Observable<void> {
    this.calls.push('dismiss');
    return of(undefined);
  }

  layout(body: number): Observable<void> {
    this.calls.push(`layout ${body}`);
    return of(undefined);
  }
}

describe('NotchWindowFacade', () => {
  let port: FakeWindow;

  beforeEach(() => {
    vi.useFakeTimers();
    port = new FakeWindow();
    TestBed.configureTestingModule({
      providers: [NotchWindowFacade, { provide: NotchWindowPort, useValue: port }],
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows the notice the shell held when the window loaded, under the notch', () => {
    const facade = TestBed.inject(NotchWindowFacade);
    facade.start();
    expect(facade.notice()).toEqual(notice);
    expect(facade.topInset()).toBe(32);
  });

  it('replaces the notice with each new one and drops one it cannot read', () => {
    const facade = TestBed.inject(NotchWindowFacade);
    facade.start();
    port.incoming.next({ ...notice, name: 'Scout', kind: 'approval' });
    expect(facade.notice()?.name).toBe('Scout');
    port.incoming.next({ kind: 'nonsense' });
    expect(facade.notice()?.name).toBe('Scout');
  });

  it('goes away by itself unless the pointer rests on it', () => {
    const facade = TestBed.inject(NotchWindowFacade);
    facade.start();
    facade.hover(true);
    vi.advanceTimersByTime(notchLingerMs * 2);
    expect(port.calls).toEqual([]);
    facade.hover(false);
    vi.advanceTimersByTime(notchLingerMs);
    expect(port.calls).toEqual(['dismiss']);
    expect(facade.notice()).toBeNull();
  });

  it('a new notice starts the wait again', () => {
    const facade = TestBed.inject(NotchWindowFacade);
    facade.start();
    vi.advanceTimersByTime(notchLingerMs - 1000);
    port.incoming.next(notice);
    vi.advanceTimersByTime(notchLingerMs - 1000);
    expect(port.calls).toEqual([]);
  });

  it('stays open while a reply is typed, and sends it to the golem it names', () => {
    const facade = TestBed.inject(NotchWindowFacade);
    facade.start();
    facade.openReply();
    expect(facade.expanded()).toBe(true);
    vi.advanceTimersByTime(notchLingerMs * 3);
    facade.send('  ');
    facade.send(' on it ');
    expect(port.calls).toEqual([`reply ${notice.botId} on it`]);
    expect(facade.notice()).toBeNull();
    expect(facade.expanded()).toBe(false);
  });

  it('does not swap a reply being typed for a newer notice', () => {
    const facade = TestBed.inject(NotchWindowFacade);
    facade.start();
    facade.openReply();
    port.incoming.next({ ...notice, name: 'Scout' });
    expect(facade.notice()?.name).toBe('Bug Fixer');
    expect(facade.expanded()).toBe(true);
  });

  it('folds the reply back into the pill and lets it go after the wait', () => {
    const facade = TestBed.inject(NotchWindowFacade);
    facade.start();
    facade.openReply();
    facade.closeReply();
    vi.advanceTimersByTime(notchLingerMs);
    expect(port.calls).toEqual(['dismiss']);
  });

  it('sizes the window to the pill once per height, and again after it is dismissed', () => {
    const facade = TestBed.inject(NotchWindowFacade);
    facade.start();
    facade.resize(63.2);
    facade.resize(64);
    facade.resize(0);
    facade.resize(Number.NaN);
    facade.resize(210);
    facade.dismiss();
    facade.resize(210);
    expect(port.calls).toEqual(['layout 64', 'layout 210', 'dismiss', 'layout 210']);
  });

  it('opens the golem in the app, or is dismissed', () => {
    const facade = TestBed.inject(NotchWindowFacade);
    facade.start();
    facade.open();
    expect(port.calls).toEqual([`open ${notice.botId}`]);
    expect(facade.notice()).toBeNull();

    port.incoming.next(notice);
    facade.dismiss();
    expect(port.calls.at(-1)).toBe('dismiss');
    vi.advanceTimersByTime(notchLingerMs);
    expect(port.calls.filter((call) => call === 'dismiss')).toHaveLength(1);
  });

  it('shows nothing when the shell held no notice', () => {
    port.first = null;
    const facade = TestBed.inject(NotchWindowFacade);
    facade.start();
    expect(facade.notice()).toBeNull();
  });
});
