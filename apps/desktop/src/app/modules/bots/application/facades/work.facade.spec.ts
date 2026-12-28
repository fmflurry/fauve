import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { Bot } from '@fauve/shared';
import { Subject } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { CompanionFacade } from '@/modules/bots/application/facades/companion.facade';
import { WorkFacade } from '@/modules/bots/application/facades/work.facade';
import { LoadMessagesUseCase } from '@/modules/bots/application/use-cases/load-messages.use-case';
import type { ChatMessage } from '@/modules/bots/core/models/bot.model';
import type { Job } from '@/modules/bots/core/rules/companion';

const said = (id: string, role: 'user' | 'assistant'): ChatMessage => ({ id, role }) as ChatMessage;

describe('WorkFacade', () => {
  const jobs = signal<readonly Job[]>([]);
  const bots = signal<readonly Bot[]>([]);
  const server = signal('a http://a');
  const connectionStatus = signal<string | null>('Connected to http://a');
  let readings: Subject<ChatMessage[]>[];
  let facade: WorkFacade;

  beforeEach(() => {
    jobs.set([]);
    bots.set([]);
    server.set('a http://a');
    connectionStatus.set('Connected to http://a');
    readings = [];
    const execute = vi.fn(() => {
      const reading = new Subject<ChatMessage[]>();
      readings.push(reading);
      return reading;
    });
    TestBed.configureTestingModule({
      providers: [
        WorkFacade,
        { provide: CompanionFacade, useValue: { jobs, server, id: () => 'moss' } },
        { provide: BotsFacade, useValue: { bots, connectionStatus } },
        { provide: LoadMessagesUseCase, useValue: { execute } },
      ],
    });
    facade = TestBed.inject(WorkFacade);
  });

  it('follows the steps of a job while nobody looks', () => {
    const job = { id: 't1', botId: 'coder', status: 'Reading' } as Job;
    jobs.set([job]);
    TestBed.tick();
    jobs.set([{ ...job, status: 'Testing' }]);
    TestBed.tick();
    expect(
      facade
        .steps()
        .get('t1')
        ?.map((step) => step.text),
    ).toEqual(['Reading', 'Testing']);
  });

  it('names the golems of the day, without the companion and without who works', () => {
    const lastMessageAt = new Date().toISOString();
    bots.set(['moss', 'coder', 'scout'].map((id) => ({ id, lastMessageAt }) as Bot));
    jobs.set([{ id: 't1', botId: 'coder', status: null } as Job]);
    expect(facade.lately().map((bot) => bot.id)).toEqual(['scout']);
  });

  it('reads what a golem was asked and what it answered', () => {
    facade.read('coder');
    expect(facade.toldBy('coder')?.state).toBe('reading');
    readings[0]?.next([said('q1', 'user'), said('a1', 'assistant')]);
    expect(facade.toldBy('coder')).toMatchObject({ state: 'read', answer: { id: 'a1' } });

    facade.read('coder');
    // The last answer stays in view while a newer one is on its way, and when it does not come.
    expect(facade.toldBy('coder')).toMatchObject({ state: 'reading', answer: { id: 'a1' } });
    readings[1]?.error(new Error('offline'));
    expect(facade.toldBy('coder')).toMatchObject({ state: 'failed', answer: { id: 'a1' } });
  });

  it('keeps the newest of two readings', () => {
    facade.read('coder');
    facade.read('coder');
    readings[1]?.next([said('q2', 'user'), said('a2', 'assistant')]);
    readings[0]?.next([said('q1', 'user'), said('a1', 'assistant')]);
    expect(facade.toldBy('coder')?.answer?.id).toBe('a2');
  });

  it('shows nothing of one server under another, where a built-in golem has the same id', () => {
    TestBed.tick();
    facade.read('doctor');
    readings[0]?.next([said('q1', 'user'), said('a1', 'assistant')]);
    facade.read('coder');
    server.set('b http://b');
    TestBed.tick();
    expect(facade.toldBy('doctor')).toBeNull();
    readings[1]?.next([said('q2', 'user')]);
    expect(facade.toldBy('coder')).toBeNull();

    facade.read('doctor');
    readings[2]?.next([said('q3', 'user')]);
    connectionStatus.set(null);
    TestBed.tick();
    expect(facade.toldBy('doctor')).toBeNull();
  });

  it('keeps two sessions of one golem apart', () => {
    facade.read('coder', 's1');
    facade.read('coder', 's2');
    const rows = [
      { ...said('q1', 'user'), sessionId: 's1' },
      { ...said('q2', 'user'), sessionId: 's2' },
    ];
    readings.forEach((reading) => reading.next(rows));
    expect(facade.toldBy('coder', 's1')?.asked?.id).toBe('q1');
    expect(facade.toldBy('coder', 's2')?.asked?.id).toBe('q2');
    expect(facade.toldBy('coder')).toBeNull();
  });
});
