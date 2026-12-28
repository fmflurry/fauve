import { describe, expect, it } from 'vitest';
import {
  isTokenUsagePeriod,
  isTokenUsageSessionSort,
  isTokenUsageType,
  parseTokenUsageReport,
  parseTokenUsageSessionPage,
  tokenUsagePeriodStart,
  tokenUsageReportParams,
  tokenUsageSessionParams,
  tokenUsageTypeKinds,
  type TokenUsageReport,
} from './token-usage.js';

const empty = {
  turns: 0,
  unknownTurns: 0,
  inputTokens: null,
  outputTokens: null,
  cacheReadTokens: null,
  cacheWriteTokens: null,
  totalTokens: null,
};

describe('token usage protocol', () => {
  it('reads a report whose counts are unknown as null', () => {
    const report: TokenUsageReport = {
      period: '7d',
      from: '2026-12-01T00:00:00.000Z',
      to: '2026-12-08T00:00:00.000Z',
      totals: { ...empty, turns: 1, unknownTurns: 1 },
      byProvider: [{ ...empty, provider: 'echo', turns: 1, unknownTurns: 1 }],
      byGolem: [{ ...empty, botId: 'b1', name: 'Ada', turns: 1, unknownTurns: 1 }],
      sessions: [
        {
          ...empty,
          key: 'chat:b1',
          botId: 'b1',
          golemName: 'Ada',
          kind: 'chat',
          title: 'Hello',
          provider: 'echo',
          model: null,
          firstAt: '2026-12-02T00:00:00.000Z',
          lastAt: '2026-12-02T00:00:00.000Z',
          turns: 1,
          unknownTurns: 1,
        },
      ],
      daily: [{ ...empty, day: '2026-12-02', turns: 1, unknownTurns: 1 }],
      hourly: [{ ...empty, hour: '2026-12-02T09', turns: 1, unknownTurns: 1 }],
      byKind: [{ ...empty, kind: 'chat', sessions: 1, turns: 1, unknownTurns: 1 }],
      sessionCount: 1,
    };
    expect(parseTokenUsageReport(report)).toEqual({ success: true, data: report });
  });

  it('reads a report from an older host, with no hours, kinds or session count', () => {
    const parsed = parseTokenUsageReport({
      period: 'all',
      from: null,
      to: '2026-12-08T00:00:00.000Z',
      totals: empty,
      byProvider: [],
      byGolem: [],
      sessions: [],
      daily: [],
    });
    expect(parsed.success && parsed.data.hourly).toEqual([]);
    expect(parsed.success && parsed.data.byKind).toEqual([]);
    expect(parsed.success && parsed.data.sessionCount).toBeNull();
  });

  it('refuses an hour that is not a UTC hour', () => {
    const parsed = parseTokenUsageReport({
      period: 'all',
      from: null,
      to: 'now',
      totals: empty,
      byProvider: [],
      byGolem: [],
      sessions: [],
      daily: [],
      hourly: [{ ...empty, hour: '2026-12-02 09:00' }],
    });
    expect(parsed).toEqual({ success: false });
  });

  it('writes a session page query and reads a page', () => {
    expect(
      tokenUsageSessionParams({
        period: '7d',
        sort: 'date',
        descending: true,
        offset: 400,
        limit: 200,
      }),
    ).toBe('period=7d&sort=date&order=desc&offset=400&limit=200');
    expect(
      tokenUsageSessionParams({
        period: 'all',
        sort: 'golem',
        descending: false,
        offset: 0,
        limit: 50,
        since: '2026-12-07T23:00:00.000Z',
        search: '  trip ',
        botId: 'b1',
        provider: 'claude',
        snapshot: 42,
      }),
    ).toBe(
      'period=all&sort=golem&order=asc&offset=0&limit=50&since=2026-12-07T23%3A00%3A00.000Z&q=trip&golem=b1&provider=claude&upTo=42',
    );
    expect(isTokenUsageSessionSort('title')).toBe(true);
    expect(isTokenUsageSessionSort('cost')).toBe(false);
    const page = { period: '7d', total: 3, offset: 0, snapshot: 9, sessions: [] };
    expect(parseTokenUsageSessionPage(page)).toEqual({ success: true, data: page });
    expect(parseTokenUsageSessionPage({ ...page, total: -1 })).toEqual({ success: false });
  });

  it('refuses a negative count or an unknown period', () => {
    expect(
      parseTokenUsageReport({
        period: '1y',
        from: null,
        to: 'now',
        totals: empty,
        byProvider: [],
        byGolem: [],
        sessions: [],
        daily: [],
      }),
    ).toEqual({ success: false });
    expect(
      parseTokenUsageReport({
        period: 'all',
        from: null,
        to: 'now',
        totals: { ...empty, inputTokens: -1 },
        byProvider: [],
        byGolem: [],
        sessions: [],
        daily: [],
      }),
    ).toEqual({ success: false });
  });

  it('knows its periods and where each starts', () => {
    expect(isTokenUsagePeriod('30d')).toBe(true);
    expect(isTokenUsagePeriod('90d')).toBe(false);
    const now = new Date('2026-12-08T12:00:00.000Z');
    expect(tokenUsagePeriodStart('7d', now)).toBe('2026-12-01T12:00:00.000Z');
    expect(tokenUsagePeriodStart('30d', now)).toBe('2026-11-08T12:00:00.000Z');
    expect(tokenUsagePeriodStart('all', now)).toBeNull();
  });
});

describe('the dashboard filter (ADR 0268)', () => {
  it('names the kinds each type keeps', () => {
    expect(tokenUsageTypeKinds('all')).toBeNull();
    expect(tokenUsageTypeKinds('routines')).toEqual(['routine']);
    expect(tokenUsageTypeKinds('sessions')).toEqual([
      'chat',
      'session',
      'asked',
      'channel',
      'other',
    ]);
    expect(isTokenUsageType('routines')).toBe(true);
    expect(isTokenUsageType('chats')).toBe(false);
  });

  it('puts the type and each golem in the report query, and nothing for no filter', () => {
    expect(tokenUsageReportParams('30d')).toBe('period=30d');
    expect(tokenUsageReportParams('7d', { type: 'all', golems: [] })).toBe('period=7d');
    expect(tokenUsageReportParams('all', { type: 'routines', golems: ['a', 'b'] })).toBe(
      'period=all&type=routines&golem=a&golem=b',
    );
  });

  it('puts the filter in a session page query; a golem picked in the list stands for them', () => {
    const base = { period: '7d', sort: 'tokens', descending: true, offset: 0, limit: 10 } as const;
    expect(tokenUsageSessionParams({ ...base, type: 'sessions', golems: ['a', 'b'] })).toBe(
      'period=7d&sort=tokens&order=desc&offset=0&limit=10&golem=a&golem=b&type=sessions',
    );
    expect(tokenUsageSessionParams({ ...base, golems: ['a', 'b'], botId: 'b' })).toBe(
      'period=7d&sort=tokens&order=desc&offset=0&limit=10&golem=b',
    );
  });
});
