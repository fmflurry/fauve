import type { BoardCard } from '@fauve/shared';
import { describe, expect, it } from 'vitest';
import { columnLabels } from '@/modules/bots/core/rules/board-view';
import {
  applyWaitPicks,
  filterWaitChoices,
  waitChoices,
  waitedCards,
} from '@/modules/bots/core/rules/waits-for';

const at = '2026-12-01T10:00:00.000Z';

function card(id: string, patch: Partial<BoardCard> = {}): BoardCard {
  return {
    id,
    boardId: 'b',
    title: id,
    description: '',
    column: 'todo',
    priority: 'normal',
    tags: [],
    golemId: null,
    dependsOn: [],
    position: 0,
    runCount: 0,
    lastRun: null,
    archivedAt: null,
    attachments: [],
    createdAt: at,
    updatedAt: at,
    ...patch,
  };
}

describe('waits for', () => {
  it('reads each waited card from the board, then the archive, in the card’s own order', () => {
    const cards = [card('a', { title: 'Schema' }), card('b', { title: 'Seed', column: 'done' })];
    const archived = [card('c', { title: 'Old spike', column: 'review', archivedAt: at })];
    expect(waitedCards(['c', 'a', 'gone', 'b'], cards, archived)).toEqual([
      { id: 'c', title: 'Old spike', column: 'review', state: 'archived' },
      { id: 'a', title: 'Schema', column: 'todo', state: 'open' },
      { id: 'gone', title: 'A card no longer on the board', column: null, state: 'missing' },
      { id: 'b', title: 'Seed', column: 'done', state: 'done' },
    ]);
  });

  it('offers the other cards that are not done and do not wait on this one, in board order', () => {
    const cards = [
      card('shown', { column: 'review', position: 0 }),
      card('done', { column: 'done' }),
      card('later', { column: 'todo', position: 1 }),
      card('first', { column: 'todo', position: 0 }),
      card('idea', { column: 'backlog' }),
      card('loop', { dependsOn: ['shown'] }),
      card('failed', { column: 'failed' }),
    ];
    expect(waitChoices(cards, 'shown').map((entry) => entry.id)).toEqual([
      'idea',
      'first',
      'later',
      'failed',
    ]);
  });

  it('searches the title and the column, every word, without case or accents', () => {
    const choices = [
      card('a', { title: 'Écrire le schéma' }),
      card('b', { title: 'Seed data', column: 'backlog' }),
      card('c', { title: 'Seed schema', column: 'review' }),
    ];
    const find = (query: string): string[] =>
      filterWaitChoices(choices, query, (column) => columnLabels[column]).map((entry) => entry.id);
    expect(find('')).toEqual(['a', 'b', 'c']);
    expect(find('ecrire SCHEMA')).toEqual(['a']);
    expect(find('seed review')).toEqual(['c']);
    expect(find('backlog')).toEqual(['b']);
    expect(find('nothing')).toEqual([]);
  });

  it('applies the picks and keeps a done or archived card the picker did not offer', () => {
    expect(applyWaitPicks(['done', 'a', 'b', 'archived'], ['a', 'b', 'c'], ['b', 'c'])).toEqual([
      'done',
      'b',
      'archived',
      'c',
    ]);
    expect(applyWaitPicks([], ['a', 'b'], [])).toEqual([]);
  });
});
