import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { Place } from '@fauve/shared';
import { Subject, type Observable } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GatewayConnection } from '@/connection/gateway-connection';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { ContextGaugeFacade } from '@/modules/bots/application/facades/context-gauge.facade';
import { ComputerControlStore } from '@/modules/bots/application/store/computer-control.store';
import { BoardChanges } from '@/modules/bots/application/services/board-changes';
import { ChannelChanges } from '@/modules/bots/application/services/channel-changes';
import { PlaceRoute } from '@/modules/bots/application/services/place-route';
import { SessionChanges } from '@/modules/bots/application/services/session-changes';
import { SketchChanges } from '@/modules/bots/application/services/sketch-changes';
import { LiveSync } from '@/modules/bots/application/services/live-sync';
import { BotEventsPort, type BotEvent } from '@/modules/bots/core/ports/bot-events.port';

class FakeEvents extends BotEventsPort {
  readonly streams: Subject<BotEvent>[] = [];

  get latest(): Subject<BotEvent> {
    const stream = this.streams.at(-1);
    if (stream === undefined) {
      throw new Error('no stream was opened');
    }
    return stream;
  }

  events(): Observable<BotEvent> {
    const stream = new Subject<BotEvent>();
    this.streams.push(stream);
    return stream.asObservable();
  }
}

class FakeFacade {
  readonly connectionStatus = signal<string | null>(null);
  readonly loadBots = vi.fn();
  readonly synced: string[] = [];
  readonly working = new Set<string>();
  readonly approvals: [string, string, string][] = [];
  opened = 0;

  applyApprovalChange(botId: string, approvalId: string, status: string): void {
    this.approvals.push([botId, approvalId, status]);
  }

  markWorking(botId: string, working: boolean): void {
    if (working) {
      this.working.add(botId);
    } else {
      this.working.delete(botId);
    }
  }

  forgetWorking(): void {
    this.working.clear();
  }

  syncBot(botId: string): void {
    this.synced.push(botId);
  }

  syncOpen(): void {
    this.opened += 1;
  }
}

let events: FakeEvents;
let facade: FakeFacade;
let shown: Place[];
let gauges: { applied: [string, unknown][]; apply(botId: string, context: unknown): void };
const activeId = signal<string | null>('host');

async function settle(): Promise<void> {
  for (let index = 0; index < 5; index += 1) {
    await Promise.resolve();
  }
  TestBed.tick();
  for (let index = 0; index < 5; index += 1) {
    await Promise.resolve();
  }
}

function start(): LiveSync {
  return TestBed.inject(LiveSync);
}

beforeEach(() => {
  events = new FakeEvents();
  facade = new FakeFacade();
  shown = [];
  gauges = {
    applied: [],
    apply(botId, context) {
      this.applied.push([botId, context]);
    },
  };
  activeId.set('host');
  TestBed.configureTestingModule({
    providers: [
      LiveSync,
      BoardChanges,
      ChannelChanges,
      SessionChanges,
      SketchChanges,
      { provide: BotEventsPort, useValue: events },
      { provide: BotsFacade, useValue: facade },
      { provide: ContextGaugeFacade, useValue: gauges },
      { provide: PlaceRoute, useValue: { show: (place: Place) => shown.push(place) } },
      {
        provide: GatewayConnection,
        useValue: { activeId, prepare: () => Promise.resolve() },
      },
    ],
  });
});

afterEach(() => {
  vi.useRealTimers();
  TestBed.resetTestingModule();
});

describe('LiveSync', () => {
  it('reads each golem the gateway names, and the open one once the stream opens', async () => {
    start();
    await settle();
    expect(events.streams).toHaveLength(1);
    expect(facade.loadBots).toHaveBeenCalledOnce();

    events.latest.next({ type: 'open' });
    events.latest.next({ type: 'changed', botId: 'bot-a' });
    events.latest.next({ type: 'changed', botId: 'bot-b' });

    expect(facade.opened).toBe(1);
    expect(facade.synced).toEqual(['bot-a', 'bot-b']);
  });

  it('opens what the companion shows', async () => {
    start();
    await settle();
    const place = { kind: 'boards', id: 'web' } as const;
    events.latest.next({ type: 'show', place });
    expect(shown).toEqual([place]);
  });

  it('writes a golem machine control for its emergency stop, cleared when the stream reopens', async () => {
    start();
    await settle();
    const store = TestBed.inject(ComputerControlStore);
    const control = { computer: { id: 'mac-1', name: 'MacBook' }, active: true, stopped: false };
    store.updateKeyedOne('CONTROLS', 'bot-old', control);
    events.latest.next({ type: 'open' });
    expect(store.get('CONTROLS')().data?.['bot-old']).toBeUndefined();
    events.latest.next({ type: 'computer', botId: 'bot-a', control });
    expect(store.get('CONTROLS')().data?.['bot-a']?.data).toEqual(control);
    expect(facade.synced).toEqual([]);
  });

  it('hands a golem context gauge to the gauge, not as a change to read again', async () => {
    start();
    await settle();
    events.latest.next({ type: 'open' });
    const context = {
      usedTokens: 48_000,
      budgetTokens: 50_000,
      windowTokens: null,
      threshold: 80,
      autoCompact: true,
      compacting: false,
      lastCompactedAt: null,
      lastError: null,
      canCompact: true,
    };
    events.latest.next({ type: 'context', botId: 'bot-a', context });

    expect(gauges.applied).toEqual([['bot-a', context]]);
    expect(facade.synced).toEqual([]);
  });

  it('hands session changes to the open chat, and a reopened stream as a change to any', async () => {
    const told: (string | null)[] = [];
    TestBed.inject(SessionChanges).changes.subscribe((botId) => told.push(botId));
    start();
    await settle();
    events.latest.next({ type: 'open' });
    events.latest.next({ type: 'sessions', botId: 'bot-a' });

    expect(told).toEqual([null, 'bot-a']);
    expect(facade.synced).toEqual([]);
  });

  it('hands board changes to the board page, and a reopened stream as a change to any', async () => {
    const told: (string | null)[] = [];
    TestBed.inject(BoardChanges).changes.subscribe((boardId) => told.push(boardId));
    start();
    await settle();
    events.latest.next({ type: 'open' });
    events.latest.next({ type: 'board', boardId: 'shop' });

    expect(told).toEqual([null, 'shop']);
    expect(facade.synced).toEqual([]);
  });

  it('hands channel changes to the channels page, and a reopened stream as a change to any', async () => {
    const told: (string | null)[] = [];
    TestBed.inject(ChannelChanges).changes.subscribe((channelId) => told.push(channelId));
    start();
    await settle();
    events.latest.next({ type: 'open' });
    events.latest.next({ type: 'channel', channelId: 'c1' });

    expect(told).toEqual([null, 'c1']);
    expect(facade.synced).toEqual([]);
  });

  it('hands a sketch change, and a reopened stream, to whichever page shows sketches', async () => {
    let told = 0;
    TestBed.inject(SketchChanges).changes.subscribe(() => (told += 1));
    start();
    await settle();
    events.latest.next({ type: 'open' });
    expect(told).toBe(1);
    events.latest.next({ type: 'sketches' });

    expect(told).toBe(2);
    expect(facade.synced).toEqual([]);
  });

  it('shows the golems the gateway says work, and forgets them when the stream drops', async () => {
    start();
    await settle();
    events.latest.next({ type: 'open' });
    events.latest.next({ type: 'working', botId: 'bot-a', working: true });
    events.latest.next({ type: 'working', botId: 'bot-b', working: true });
    events.latest.next({ type: 'working', botId: 'bot-b', working: false });
    events.latest.next({
      type: 'approval',
      botId: 'bot-a',
      approvalId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      status: 'approved',
    });
    expect([...facade.working]).toEqual(['bot-a']);
    expect(facade.approvals).toEqual([
      ['bot-a', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', 'approved'],
    ]);
    expect(facade.synced).toEqual([]);

    events.latest.error(new Error('Gateway unavailable'));
    expect(facade.working.size).toBe(0);
  });

  it('forgets the working golems of the old server on a switch', async () => {
    start();
    await settle();
    events.latest.next({ type: 'open' });
    events.latest.next({ type: 'working', botId: 'bot-a', working: true });

    activeId.set('laptop');
    await settle();

    expect(facade.working.size).toBe(0);
  });

  it('forgets what an earlier stream said once a new one opens', async () => {
    start();
    await settle();
    events.latest.next({ type: 'open' });
    events.latest.next({ type: 'working', botId: 'bot-a', working: true });
    facade.working.add('stale');

    events.latest.next({ type: 'open' });

    expect(facade.working.size).toBe(0);
  });

  it('opens the stream again after it drops, asking less often while it keeps failing', async () => {
    vi.useFakeTimers();
    start();
    await settle();
    events.latest.next({ type: 'open' });
    events.latest.error(new Error('Gateway unavailable'));

    await vi.advanceTimersByTimeAsync(4_999);
    expect(events.streams).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    await settle();
    expect(events.streams).toHaveLength(2);

    events.latest.error(new Error('Unauthorized'));
    await vi.advanceTimersByTimeAsync(9_999);
    expect(events.streams).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    await settle();
    expect(events.streams).toHaveLength(3);

    events.latest.next({ type: 'open' });
    expect(facade.opened).toBe(2);
    events.latest.complete();
    await vi.advanceTimersByTimeAsync(5_000);
    await settle();
    expect(events.streams).toHaveLength(4);
  });

  it('follows a switch to another server and drops the old stream', async () => {
    start();
    await settle();
    const old = events.latest;

    activeId.set('laptop');
    await settle();

    expect(events.streams).toHaveLength(2);
    expect(old.observed).toBe(false);
    old.next({ type: 'changed', botId: 'stale' });
    expect(facade.synced).toEqual([]);
  });

  it('reads the open golem once when the window comes back, and reopens a cut stream', async () => {
    vi.useFakeTimers();
    start();
    await settle();
    events.latest.next({ type: 'open' });
    const opened = facade.opened;
    await vi.advanceTimersByTimeAsync(2_000);

    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('focus'));
    expect(facade.opened).toBe(opened + 1);
    expect(events.streams).toHaveLength(1);

    events.latest.complete();
    await vi.advanceTimersByTimeAsync(2_000);
    window.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(2_000);
    window.dispatchEvent(new Event('focus'));
    await settle();
    expect(facade.opened).toBe(opened + 3);
    expect(events.streams).toHaveLength(2);
  });

  it('stops listening and drops a waiting retry once destroyed', async () => {
    vi.useFakeTimers();
    start();
    await settle();
    events.latest.error(new Error('Gateway unavailable'));
    const before = facade.opened;

    TestBed.resetTestingModule();
    await vi.advanceTimersByTimeAsync(60_000);
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange'));
    await settle();

    expect(events.streams).toHaveLength(1);
    expect(facade.opened).toBe(before);
  });
});
