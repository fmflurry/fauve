import { TestBed } from '@angular/core/testing';
import type { SearchResult } from '@fauve/shared';
import { type Observable, Subject, of, throwError } from 'rxjs';
import { SearchFacade } from '@/modules/bots/application/facades/search.facade';
import { InsightUseCase } from '@/modules/bots/application/use-cases/insight.use-case';

const result = (id: string): SearchResult => ({
  hits: [
    {
      kind: 'chat',
      id,
      placeId: 'golem',
      placeName: 'Nimbus',
      author: null,
      excerpt: { before: '', match: id, after: '' },
      createdAt: '2026-12-22T10:00:00.000Z',
    },
  ],
  partial: false,
});

describe('SearchFacade', () => {
  const asked: string[] = [];
  let answer: (query: string) => Observable<SearchResult>;
  let facade: SearchFacade;

  beforeEach(() => {
    vi.useFakeTimers();
    asked.length = 0;
    answer = (query) => of(result(query));
    TestBed.configureTestingModule({
      providers: [
        SearchFacade,
        {
          provide: InsightUseCase,
          useValue: {
            search: (query: string) => {
              asked.push(query);
              return answer(query);
            },
          },
        },
      ],
    });
    facade = TestBed.inject(SearchFacade);
  });

  afterEach(() => vi.useRealTimers());

  const type = (query: string): void => {
    facade.type(query);
    vi.advanceTimersByTime(300);
  };

  it('asks once typing pauses, and needs two characters', () => {
    type('d');
    facade.type('de');
    facade.type('devis');
    vi.advanceTimersByTime(300);
    expect(asked).toEqual(['devis']);
    expect(facade.answered()).toBe(true);
  });

  it('answers a second search', () => {
    type('devis');
    type('plombier');
    expect(facade.hits().map((hit) => hit.id)).toEqual(['plombier']);
  });

  it('drops the answer to an older query', () => {
    const slow = new Subject<SearchResult>();
    answer = (query) => (query === 'old' ? slow : of(result(query)));
    type('old');
    type('new');
    slow.next(result('old'));
    expect(facade.hits().map((hit) => hit.id)).toEqual(['new']);
  });

  it('shows a failure and searches again after it', () => {
    answer = () => throwError(() => new Error('The gateway is busy'));
    type('devis');
    expect(facade.error()).toBe('The gateway is busy');
    expect(facade.hits()).toEqual([]);
    answer = (query) => of(result(query));
    type('carreleur');
    expect(facade.error()).toBeNull();
    expect(facade.hits()).toHaveLength(1);
  });

  it('starts empty each time it opens', () => {
    facade.show('devis');
    vi.advanceTimersByTime(300);
    facade.hide();
    facade.show();
    expect(facade.query()).toBe('');
    expect(facade.hits()).toEqual([]);
  });
});
