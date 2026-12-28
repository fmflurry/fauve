import { TestBed } from '@angular/core/testing';
import type { BrowserCard } from '@fauve/shared/browser-card';
import { Subject, type Observable } from 'rxjs';
import { describe, expect, it } from 'vitest';
import { BrowserCardFacade } from '@/modules/bots/application/facades/browser-card.facade';
import { BrowserCardUseCase } from '@/modules/bots/application/use-cases/browser-card.use-case';

const card: BrowserCard = {
  open: true,
  url: 'https://example.com/',
  title: 'Example',
  thumbnail: null,
  noThumbnail: 'unavailable',
};

class FakeCards {
  replies = new Map<string, Subject<BrowserCard>>();
  read(botId: string): Observable<BrowserCard> {
    const reply = new Subject<BrowserCard>();
    this.replies.set(botId, reply);
    return reply;
  }
}

function setup() {
  const useCase = new FakeCards();
  TestBed.configureTestingModule({
    providers: [BrowserCardFacade, { provide: BrowserCardUseCase, useValue: useCase }],
  });
  return { facade: TestBed.inject(BrowserCardFacade), useCase };
}

describe('BrowserCardFacade (ADR 0256)', () => {
  it('keeps each golem card in the keyed store, loading until it answers', () => {
    const { facade, useCase } = setup();
    expect(facade.card('a')).toBeNull();
    facade.load('a');
    expect(facade.loading('a')).toBe(true);
    useCase.replies.get('a')?.next(card);
    useCase.replies.get('a')?.complete();
    expect(facade.loading('a')).toBe(false);
    expect(facade.card('a')).toEqual(card);
    expect(facade.card('b')).toBeNull();
    expect(facade.error('a')).toBeNull();
  });

  it('keeps the page it had while it reads again, and says why a read failed', () => {
    const { facade, useCase } = setup();
    facade.load('a');
    useCase.replies.get('a')?.next(card);
    useCase.replies.get('a')?.complete();
    facade.load('a');
    useCase.replies.get('a')?.error(new Error('Forbidden'));
    expect(facade.error('a')).toBe('Forbidden');
    expect(facade.loading('a')).toBe(false);
  });
});
