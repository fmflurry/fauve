import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { Recap } from '@fauve/shared';
import { type Observable, of, throwError } from 'rxjs';
import { GatewayConnection } from '@/connection/gateway-connection';
import { RecapFacade } from '@/modules/bots/application/facades/recap.facade';
import { InsightUseCase } from '@/modules/bots/application/use-cases/insight.use-case';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';

const hour = 3_600_000;
const now = new Date('2026-12-22T18:00:00.000Z').getTime();

const recap = (since: string, items = 1): Recap => ({
  since,
  items: Array.from({ length: items }, (_, index) => ({
    outcome: 'finished' as const,
    source: 'chat' as const,
    id: `m${index}`,
    placeId: 'golem',
    title: 'Nimbus',
    detail: 'Ready',
    count: 1,
    at: since,
  })),
  counts: { waiting: 0, failed: 0, finished: items },
});

describe('RecapFacade', () => {
  let asked: string[];
  let answer: (since: string) => Observable<Recap>;
  const server = signal<string | null>('home');

  const start = (): RecapFacade => {
    TestBed.configureTestingModule({
      providers: [
        RecapFacade,
        { provide: GatewayConnection, useValue: { activeId: server } },
        {
          provide: InsightUseCase,
          useValue: {
            recap: (since: string) => {
              asked.push(since);
              return answer(since);
            },
          },
        },
      ],
    });
    const facade = TestBed.inject(RecapFacade);
    facade.start();
    TestBed.tick();
    return facade;
  };

  beforeEach(() => {
    vi.useFakeTimers({ now });
    localStorage.clear();
    server.set('home');
    asked = [];
    answer = (since) => of(recap(since));
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    vi.useRealTimers();
  });

  const lastSeen = (at: number): void => localStorage.setItem('fauve.lastActive.home', String(at));

  it('asks nothing on a first visit', () => {
    expect(start().recap()).toBeNull();
    expect(asked).toEqual([]);
  });

  it('asks once from the last time the app was open, until dismissed', () => {
    lastSeen(now - 2 * hour);
    const facade = start();
    vi.advanceTimersByTime(5 * 60_000);
    expect(asked).toEqual([new Date(now - 2 * hour).toISOString()]);
    expect(facade.recap()?.items).toHaveLength(1);
    facade.dismiss();
    vi.advanceTimersByTime(5 * 60_000);
    expect(facade.recap()).toBeNull();
    expect(asked).toHaveLength(1);
  });

  it('shows nothing when nothing happened', () => {
    lastSeen(now - 2 * hour);
    answer = (since) => of(recap(since, 0));
    expect(start().recap()).toBeNull();
    expect(localStorage.getItem('fauve.awaySince.home')).toBeNull();
  });

  it('asks again while the gateway is away, but not after a refusal', () => {
    lastSeen(now - 2 * hour);
    answer = () => throwError(() => new GatewayRequestError('unavailable', 'Offline'));
    start();
    vi.advanceTimersByTime(60_000);
    expect(asked).toHaveLength(2);
    answer = () => throwError(() => new GatewayRequestError('forbidden', 'No'));
    vi.advanceTimersByTime(5 * 60_000);
    expect(asked).toHaveLength(3);
  });

  it('drops the recap of a server the app left', () => {
    lastSeen(now - 2 * hour);
    const facade = start();
    server.set('work');
    TestBed.tick();
    expect(facade.recap()).toBeNull();
    expect(asked).toHaveLength(1);
  });
  it('refreshes an unread recap after a second absence', () => {
    lastSeen(now - 2 * hour);
    start();
    vi.setSystemTime(now + 2 * hour);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(asked).toEqual(Array(2).fill(new Date(now - 2 * hour).toISOString()));
  });
});
