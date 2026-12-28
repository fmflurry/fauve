import type { TokenUsageSession } from '@fauve/shared/token-usage';
import { describe, expect, it } from 'vitest';
import {
  barShare,
  exactTokens,
  formatTokens,
  kindLabel,
  largestTotal,
  nextSort,
  periodShare,
  sessionFacts,
  sessionId,
  sessionLine,
  sessionSorts,
  shortDate,
  sortArrow,
  toggleSession,
  unknownNote,
} from '@/modules/bots/core/rules/token-usage-view';

describe('token usage view', () => {
  it('formats a count, and never shows an unreported one as zero', () => {
    expect(formatTokens(null)).toBe('unknown');
    expect(formatTokens(0)).toBe('0');
    expect(formatTokens(950)).toBe('950');
    expect(formatTokens(1000)).toBe('1k');
    expect(formatTokens(12_345)).toBe('12.3k');
    expect(formatTokens(123_456)).toBe('123k');
    expect(formatTokens(2_500_000)).toBe('2.5M');
    expect(exactTokens(null)).toBe('Not reported by the provider');
    expect(exactTokens(1234)).toBe('1,234 tokens');
  });

  it('draws bars against the largest known value', () => {
    expect(largestTotal([{ totalTokens: 5 }, { totalTokens: null }, { totalTokens: 20 }])).toBe(20);
    expect(barShare(10, 20)).toBe(50);
    expect(barShare(0, 20)).toBe(1);
    expect(barShare(null, 20)).toBe(0);
    expect(barShare(5, 0)).toBe(0);
  });

  it('explains unknown turns only when there are some', () => {
    const base = {
      turns: 3,
      unknownTurns: 0,
      inputTokens: 1,
      outputTokens: 1,
      cacheReadTokens: null,
      cacheWriteTokens: null,
      totalTokens: 2,
    };
    expect(unknownNote(base)).toBeNull();
    expect(unknownNote({ ...base, unknownTurns: 2 })).toContain('2 turns of 3');
  });

  it('flips a header clicked again, and starts tokens and dates from the top', () => {
    expect(nextSort({ key: 'tokens', descending: true }, 'tokens')).toEqual({
      key: 'tokens',
      descending: false,
    });
    expect(nextSort({ key: 'tokens', descending: true }, 'date')).toEqual({
      key: 'date',
      descending: true,
    });
    expect(nextSort({ key: 'tokens', descending: true }, 'golem')).toEqual({
      key: 'golem',
      descending: false,
    });
  });

  it('marks the active sort with its direction', () => {
    expect(sortArrow({ key: 'tokens', descending: true }, 'tokens')).toBe('↓');
    expect(sortArrow({ key: 'title', descending: false }, 'title')).toBe('↑');
    expect(sortArrow({ key: 'title', descending: false }, 'tokens')).toBe('');
  });

  it('names each kind of session', () => {
    expect(
      (['chat', 'session', 'routine', 'asked', 'channel', 'other'] as const).map(kindLabel),
    ).toEqual(['Chat', 'Session', 'Routine', 'Asked', 'Channel', 'Other']);
  });

  it('shows a short date, and leaves an unreadable one as it is', () => {
    expect(shortDate('2026-12-01T11:00:00.000Z')).toMatch(/^Dec \d{1,2}, \d{2}:\d{2}$/);
    expect(shortDate('not a date')).toBe('not a date');
  });

  it('opens one session at a time, and closes it on a second click', () => {
    expect(toggleSession(null, 'a')).toBe('a');
    expect(toggleSession('a', 'b')).toBe('b');
    expect(toggleSession('b', 'b')).toBeNull();
  });

  it('gives each session a DOM-safe id from its golem and key', () => {
    expect(sessionId({ botId: 'b1', key: 'agent:x y/1' })).toBe('b1-agent_x_y_1');
    expect(sessionSorts.map((sort) => sort.key)).toEqual([
      'tokens',
      'date',
      'golem',
      'title',
      'provider',
    ]);
  });

  it('sums a session up on one line, and lists its details when open', () => {
    const session: TokenUsageSession = {
      key: 'agent:a',
      botId: 'b1',
      golemName: 'Nimbus',
      kind: 'chat',
      title: 'Plan the trip',
      provider: 'claude',
      model: null,
      firstAt: '2026-12-01T10:00:00.000Z',
      lastAt: '2026-12-01T11:00:00.000Z',
      turns: 3,
      unknownTurns: 1,
      inputTokens: 2_000,
      outputTokens: 400,
      cacheReadTokens: null,
      cacheWriteTokens: null,
      totalTokens: 2_400,
    };
    expect(sessionLine(session)).toMatch(/^Nimbus · Dec \d{1,2}, \d{2}:\d{2}$/);
    const facts = sessionFacts(session, 9_600);
    expect(facts.map((fact) => fact.label)).toEqual([
      'Golem',
      'Provider',
      'Model',
      'Total',
      'Of the period',
      'Input',
      'Output',
      'Cache read',
      'Cache write',
      'Turns',
      'First turn',
      'Last turn',
    ]);
    const value = (label: string): string | undefined =>
      facts.find((fact) => fact.label === label)?.value;
    expect(value('Model')).toBe('—');
    expect(value('Of the period')).toBe('25%');
    expect(value('Cache read')).toBe('unknown');
    expect(value('Turns')).toBe('3 (1 unknown)');
    expect(facts.find((fact) => fact.label === 'Total')?.title).toBe('2,400 tokens');
    expect(sessionFacts(session, null).some((fact) => fact.label === 'Of the period')).toBe(false);
  });

  it('gives a session’s share of the period only when both are known', () => {
    expect(periodShare(25, 100)).toBe('25%');
    expect(periodShare(1, 1000)).toBe('<1%');
    expect(periodShare(0, 1000)).toBe('0%');
    expect(periodShare(null, 100)).toBeNull();
    expect(periodShare(5, null)).toBeNull();
    expect(periodShare(5, 0)).toBeNull();
  });
});
