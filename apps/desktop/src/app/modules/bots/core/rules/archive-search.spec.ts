import type { BoardCard } from '@fauve/shared';
import { describe, expect, it } from 'vitest';
import { filterArchive, searchKey } from '@/modules/bots/core/rules/archive-search';

const at = '2026-11-25T10:00:00.000Z';
const builder = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';
const writer = '7a2d2f4b-8c3e-4d9f-8b21-22c3d4e5f607';

function card(id: string, patch: Partial<BoardCard> = {}): BoardCard {
  return {
    id,
    boardId: 'b',
    title: id,
    description: '',
    column: 'done',
    priority: 'normal',
    tags: [],
    golemId: null,
    dependsOn: [],
    position: 0,
    runCount: 1,
    lastRun: null,
    archivedAt: at,
    attachments: [],
    createdAt: at,
    updatedAt: at,
    ...patch,
  };
}

const names = new Map([
  [builder, 'Builder'],
  [writer, 'Écrivain'],
]);
const golemName = (id: string): string | null => names.get(id) ?? null;

const cards = [
  card('Fix the sink', { description: 'Call the plumber', golemId: builder, priority: 'urgent' }),
  card('Write the newsletter', {
    golemId: writer,
    priority: 'low',
    lastRun: {
      startedAt: at,
      finishedAt: at,
      result: 'Draft sent to **Marie** for proofreading',
      error: null,
      assistantMessageId: null,
      waitingFor: null,
    },
  }),
  card('Café order', { description: 'Two kilos of beans', tags: ['frozen', 'Épicerie'] }),
];

function titles(query: string): string[] {
  return filterArchive(cards, query, golemName).map((entry) => entry.title);
}

describe('archive search', () => {
  it('drops accents, case, and extra spaces', () => {
    expect(searchKey('  Écrivain   CAFÉ ')).toBe('ecrivain cafe');
  });

  it('finds every card for an empty or blank query', () => {
    expect(titles('')).toEqual(['Fix the sink', 'Write the newsletter', 'Café order']);
    expect(titles('   ')).toHaveLength(3);
  });

  it('finds a card by its title, without case or accents', () => {
    expect(titles('SINK')).toEqual(['Fix the sink']);
    expect(titles('cafe')).toEqual(['Café order']);
  });

  it('finds a card by its task', () => {
    expect(titles('plumber')).toEqual(['Fix the sink']);
  });

  it('finds a card by its golem', () => {
    expect(titles('builder')).toEqual(['Fix the sink']);
    expect(titles('ecrivain')).toEqual(['Write the newsletter']);
  });

  it('finds a card by its priority', () => {
    expect(titles('urgent')).toEqual(['Fix the sink']);
    expect(titles('low')).toEqual(['Write the newsletter']);
  });

  it('finds a card by one of its tags', () => {
    expect(titles('frozen')).toEqual(['Café order']);
    expect(titles('epicerie')).toEqual(['Café order']);
  });

  it('finds a card by its last report', () => {
    expect(titles('proofreading')).toEqual(['Write the newsletter']);
  });

  it('wants every word, each in any field', () => {
    expect(titles('builder plumber')).toEqual(['Fix the sink']);
    expect(titles('builder newsletter')).toEqual([]);
  });

  it('finds nothing for a word no card holds', () => {
    expect(titles('invoice')).toEqual([]);
  });

  it('does not match a deleted golem by a name it no longer has', () => {
    const orphan = card('Orphan', { golemId: 'gone' });
    expect(filterArchive([orphan], 'gone', golemName)).toEqual([]);
  });
});
