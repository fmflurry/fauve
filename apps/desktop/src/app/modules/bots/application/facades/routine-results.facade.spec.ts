import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { BotTurn, CompanionInbox, CompanionResult } from '@fauve/shared';
import { Subject, of, throwError, type Observable } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GatewayConnection } from '@/connection/gateway-connection';
import { CompanionUseCase } from '@/modules/bots/application/use-cases/companion.use-case';
import { BotsFacade } from './bots.facade';
import { CompanionFacade } from './companion.facade';
import { RoutineResultsFacade } from './routine-results.facade';

const result: CompanionResult = {
  id: 'run',
  routineId: 'routine',
  name: 'Morning brief',
  golem: 'Chef',
  botId: 'chef',
  finishedAt: '2026-12-24T07:00:00Z',
  output: 'The bridge is open.',
  attachments: [],
};

describe('RoutineResultsFacade', () => {
  const turns = signal(new Map<string, BotTurn[]>());
  const token = signal('owner');
  const connectionStatus = signal<string | null>(null);
  const server = signal('mini');
  const stage = signal('ready');
  const results = vi.fn<() => Observable<CompanionInbox>>();
  const markRead = vi.fn<(id: string) => Observable<CompanionInbox>>();

  beforeEach(() => {
    markRead.mockReset();
    turns.set(new Map());
    token.set('owner');
    connectionStatus.set('Connected to mini (2 golems)');
    server.set('mini');
    stage.set('ready');
    results.mockReset().mockReturnValue(of({ results: [result] }));
    TestBed.configureTestingModule({
      providers: [
        RoutineResultsFacade,
        { provide: CompanionFacade, useValue: { server, stage } },
        { provide: BotsFacade, useValue: { turns, connectionStatus } },
        { provide: GatewayConnection, useValue: { token } },
        { provide: CompanionUseCase, useValue: { port: { results, markRead } } },
      ],
    });
  });

  function open() {
    const facade = TestBed.inject(RoutineResultsFacade);
    TestBed.tick();
    return facade;
  }

  it('reads on arrival, on completion and on return, skipping progress updates', () => {
    const facade = open();
    expect(facade.results()).toEqual([result]);
    const turn: BotTurn = {
      kind: 'routine',
      label: 'Brief',
      id: 'turn',
      startedAt: result.finishedAt,
    };
    turns.set(new Map([['chef', [turn]]]));
    TestBed.tick();
    turns.set(new Map([['chef', [{ ...turn, status: 'Working' }]]]));
    TestBed.tick();
    expect(results).toHaveBeenCalledTimes(1);
    results.mockReturnValueOnce(of({ results: [] }));
    turns.set(new Map());
    TestBed.tick();
    expect(facade.results()).toEqual([]);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(facade.results()).toEqual([result]);
    expect(results).toHaveBeenCalledTimes(3);
  });

  it('drops previous reports and late answers on a new pairing or server', () => {
    const facade = open();
    const pending = new Subject<CompanionInbox>();
    results.mockReturnValueOnce(pending);
    token.set('new pairing');
    TestBed.tick();
    expect(facade.results()).toEqual([]);
    server.set('work');
    results.mockReturnValueOnce(of({ results: [] }));
    TestBed.tick();
    pending.next({ results: [result] });
    expect(facade.results()).toEqual([]);
  });

  it('keeps a failed mark visible, retries once and ignores late replies after re-pairing', () => {
    const facade = open();
    const pending = new Subject<CompanionInbox>();
    markRead
      .mockReturnValueOnce(throwError(() => new Error('Offline')))
      .mockReturnValueOnce(pending);
    facade.markRead(result.id);
    expect(facade.failed()).toBe(result.id);
    expect(facade.results()).toEqual([result]);
    facade.markRead(result.id);
    facade.markRead(result.id);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(markRead).toHaveBeenCalledTimes(2);
    expect(results).toHaveBeenCalledTimes(1);
    expect(facade.saving()).toBe(true);
    token.set('new pairing');
    TestBed.tick();
    pending.next({ results: [], read: [result] });
    expect(facade.read()).toEqual([]);
    expect(facade.saving()).toBe(false);
    expect(facade.failed()).toBeNull();
  });

  it('keeps the player when the crew changes on the same connection', () => {
    const facade = open();
    connectionStatus.set('Connected to mini (3 golems)');
    TestBed.tick();
    expect(results).toHaveBeenCalledTimes(1);
    expect(facade.results()).toEqual([result]);
    connectionStatus.set(null);
    TestBed.tick();
    expect(facade.results()).toEqual([]);
  });

  it('waits for the companion and can recover after a gateway update', () => {
    stage.set('loading');
    const facade = open();
    expect(results).not.toHaveBeenCalled();
    results.mockReturnValueOnce(throwError(() => new Error('Older gateway')));
    stage.set('ready');
    TestBed.tick();
    expect(facade.results()).toEqual([]);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(facade.results()).toEqual([result]);
    results.mockReturnValueOnce(throwError(() => new Error('Refresh failed')));
    document.dispatchEvent(new Event('visibilitychange'));
    expect(facade.results()).toEqual([result]);
  });
});
