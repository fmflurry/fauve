import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { BotContext } from '@fauve/shared';
import { Observable, Subject, of, throwError } from 'rxjs';
import { describe, expect, it } from 'vitest';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { ContextGaugeFacade } from '@/modules/bots/application/facades/context-gauge.facade';
import { ContextGaugeUseCase } from '@/modules/bots/application/use-cases/context-gauge.use-case';

const gauge = (usedTokens: number, compacting = false): BotContext => ({
  usedTokens,
  budgetTokens: 200_000,
  windowTokens: null,
  threshold: 0.8,
  autoCompact: true,
  compacting,
  lastCompactedAt: null,
  lastError: null,
  canCompact: true,
});

class FakeGauge {
  reads: string[] = [];
  replies: Subject<BotContext>[] = [];
  compactReply: Observable<BotContext> = of(gauge(1000));
  read(botId: string): Observable<BotContext> {
    this.reads.push(botId);
    const reply = new Subject<BotContext>();
    this.replies.push(reply);
    return reply;
  }
  compact(): Observable<BotContext> {
    return this.compactReply;
  }
}

function setup(): {
  facade: ContextGaugeFacade;
  useCase: FakeGauge;
  selected: ReturnType<typeof signal<string | null>>;
} {
  const useCase = new FakeGauge();
  const selected = signal<string | null>('a');
  TestBed.configureTestingModule({
    providers: [
      ContextGaugeFacade,
      { provide: ContextGaugeUseCase, useValue: useCase },
      { provide: BotsFacade, useValue: { selectedBotId: selected, openTurns: signal([]) } },
    ],
  });
  const facade = TestBed.inject(ContextGaugeFacade);
  TestBed.tick();
  return { facade, useCase, selected };
}

describe('ContextGaugeFacade', () => {
  it("reads the open golem's gauge into its store, by golem", () => {
    const { facade, useCase, selected } = setup();
    expect(useCase.reads).toEqual(['a']);
    useCase.replies[0]?.next(gauge(5000));
    expect(facade.context()?.usedTokens).toBe(5000);

    selected.set('b');
    TestBed.tick();
    expect(facade.context()).toBeNull();
    useCase.replies[1]?.next(gauge(7000));

    expect(facade.store.get('GAUGES')().data?.entities['a']?.usedTokens).toBe(5000);
    expect(facade.context()?.usedTokens).toBe(7000);
  });

  it('drops a read that a newer one made old, and takes what the live stream says', () => {
    const { facade, useCase } = setup();
    facade.load('a');
    useCase.replies[1]?.next(gauge(2000));
    useCase.replies[0]?.next(gauge(1000));
    expect(facade.context()?.usedTokens).toBe(2000);

    facade.apply('a', gauge(3000));
    expect(facade.context()?.usedTokens).toBe(3000);
  });

  it('compacts and shows the answer, or says why it could not', () => {
    const { facade, useCase } = setup();
    facade.compact();
    expect(facade.context()?.usedTokens).toBe(1000);
    expect(facade.compacting()).toBe(false);

    useCase.compactReply = throwError(() => new Error('Nothing to compact'));
    facade.compact();
    expect(facade.error()).toBe('Nothing to compact');
  });
});
