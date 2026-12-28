import { mascotAppearance } from '@fauve/shared';
import type { TokenUsageGolem } from '@fauve/shared/token-usage';
import { describe, expect, it } from 'vitest';
import {
  isUsageFiltered,
  readUsageFilter,
  toggleUsageGolem,
  usageFilterKey,
  usageFilterSummary,
  usageGolemChoices,
  writeUsageFilter,
} from './usage-filter';

class MemoryStorage {
  readonly items = new Map<string, string>();
  getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.items.set(key, value);
  }
}

function golem(botId: string, name: string, totalTokens: number | null): TokenUsageGolem {
  return {
    botId,
    name,
    turns: 2,
    unknownTurns: 0,
    inputTokens: totalTokens,
    outputTokens: null,
    cacheReadTokens: null,
    cacheWriteTokens: null,
    totalTokens,
  };
}

describe('the usage filter (ADR 0268)', () => {
  it('picks a golem, then drops it on a second click, and keeps several', () => {
    expect(toggleUsageGolem([], 'a')).toEqual(['a']);
    expect(toggleUsageGolem(['a'], 'b')).toEqual(['a', 'b']);
    expect(toggleUsageGolem(['a', 'b'], 'a')).toEqual(['b']);
    expect(toggleUsageGolem(['b'], 'b')).toEqual([]);
  });

  it('is on for a type other than both, or for any golem', () => {
    expect(isUsageFiltered({ type: 'all', golems: [] })).toBe(false);
    expect(isUsageFiltered({ type: 'routines', golems: [] })).toBe(true);
    expect(isUsageFiltered({ type: 'all', golems: ['a'] })).toBe(true);
    expect(isUsageFiltered({ type: 'sessions', golems: ['a'] })).toBe(true);
  });

  it('keeps the type for every server and the golems for each server', () => {
    const storage = new MemoryStorage();
    writeUsageFilter('home', { type: 'routines', golems: ['a', 'b'] }, storage);
    writeUsageFilter('work', { type: 'routines', golems: ['z'] }, storage);
    expect(readUsageFilter('home', storage)).toEqual({ type: 'routines', golems: ['a', 'b'] });
    expect(readUsageFilter('work', storage)).toEqual({ type: 'routines', golems: ['z'] });
    expect(readUsageFilter('new', storage)).toEqual({ type: 'routines', golems: [] });

    writeUsageFilter('home', { type: 'sessions', golems: [] }, storage);
    expect(readUsageFilter('home', storage)).toEqual({ type: 'sessions', golems: [] });
    expect(readUsageFilter('work', storage)).toEqual({ type: 'sessions', golems: ['z'] });
    expect(JSON.parse(storage.getItem(usageFilterKey) ?? '{}')).toEqual({
      type: 'sessions',
      golems: { work: ['z'] },
    });
  });

  it('reads nothing kept, or anything unreadable, as no filter', () => {
    const storage = new MemoryStorage();
    expect(readUsageFilter('home', storage)).toEqual({ type: 'all', golems: [] });
    storage.setItem(usageFilterKey, 'not json');
    expect(readUsageFilter('home', storage)).toEqual({ type: 'all', golems: [] });
    storage.setItem(
      usageFilterKey,
      JSON.stringify({ type: 'chats', golems: { home: [1, '', 'a', 'a'] } }),
    );
    expect(readUsageFilter('home', storage)).toEqual({ type: 'all', golems: ['a'] });
    expect(readUsageFilter(null, storage)).toEqual({ type: 'all', golems: [] });
    expect(readUsageFilter('home', null)).toEqual({ type: 'all', golems: [] });
    const broken = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    };
    expect(readUsageFilter('home', broken)).toEqual({ type: 'all', golems: [] });
    expect(() => writeUsageFilter('home', { type: 'routines', golems: [] }, broken)).not.toThrow();
  });

  it('lists each golem with its share, its look and its glow, and a picked golem with no turns', () => {
    const saved = {
      shape: 'round',
      color: '#123456',
      moss: '#abcdef',
      eyes: '#5ee0c8',
      sprout: 'leaf',
    } as const;
    const choices = usageGolemChoices(
      [golem('a', 'Old name', 300), golem('b', 'Pebble', 100)],
      ['b', 'gone'],
      [{ id: 'a', name: 'Nimbus', appearance: saved }],
    );
    expect(choices.map((choice) => [choice.id, choice.name, choice.share, choice.picked])).toEqual([
      ['a', 'Nimbus', 0.75, false],
      ['b', 'Pebble', 0.25, true],
      ['gone', 'An agent gone from this server', 0, true],
    ]);
    expect(choices[0]?.color).toBe('#5ee0c8');
    expect(choices[0]?.appearance).toBe(saved);
    expect(choices[1]?.color).toBe(mascotAppearance('b').eyes);
    expect(choices[2]?.total).toBe(0);
  });

  it('says in words what the dashboard shows', () => {
    const choices = [
      { id: 'a', name: 'Nimbus' },
      { id: 'b', name: 'Pebble' },
    ];
    expect(usageFilterSummary({ type: 'all', golems: [] }, choices)).toBeNull();
    expect(usageFilterSummary({ type: 'routines', golems: [] }, choices)).toBe(
      'Routines · All agents',
    );
    expect(usageFilterSummary({ type: 'all', golems: ['b', 'a'] }, choices)).toBe(
      'Sessions and routines · Pebble, Nimbus',
    );
    expect(usageFilterSummary({ type: 'sessions', golems: ['x'] }, choices)).toBe(
      'Sessions · an agent',
    );
  });
});
