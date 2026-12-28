import { describe, expect, it } from 'vitest';
import {
  parseUsageRecordsQuery,
  parseUsageSummaryQuery,
  usageTaskLabel,
  usageTaskMaxLength,
} from './usage.js';

const now = new Date('2026-12-08T12:00:00.000Z');
const params = (query: string) => new URLSearchParams(query);

describe('a usage query', () => {
  it('reads the last 30 days by provider when it names nothing', () => {
    expect(parseUsageSummaryQuery(params(''), now)).toEqual({
      success: true,
      data: {
        from: '2026-11-08T12:00:00.000Z',
        to: '2026-12-08T12:00:00.000Z',
        groupBy: 'provider',
      },
    });
  });

  it('reads a date as UTC, and a `to` date as the end of that day', () => {
    const parsed = parseUsageSummaryQuery(
      params('from=2026-12-01&to=2026-12-01&groupBy=day&golem=g1&trigger=ask_bot'),
      now,
    );
    expect(parsed).toEqual({
      success: true,
      data: {
        from: '2026-12-01T00:00:00.000Z',
        to: '2026-12-02T00:00:00.000Z',
        groupBy: 'day',
        golemId: 'g1',
        trigger: 'ask_bot',
      },
    });
  });

  it('takes ISO instants with an offset', () => {
    const parsed = parseUsageRecordsQuery(
      params('from=2026-12-01T10:00:00%2B02:00&to=2026-12-02T00:00:00Z&limit=20&session=s1'),
      now,
    );
    expect(parsed).toEqual({
      success: true,
      data: {
        from: '2026-12-01T08:00:00.000Z',
        to: '2026-12-02T00:00:00.000Z',
        limit: 20,
        sessionId: 's1',
      },
    });
  });

  it('refuses an unknown name, a repeated one, a reversed window, and a bad limit', () => {
    for (const query of [
      'groupBy=week',
      'token=abc',
      'golem=a&golem=b',
      'from=2026-12-05&to=2026-12-01',
      'from=last%20week',
      'trigger=cron',
    ]) {
      expect(parseUsageSummaryQuery(params(query), now).success).toBe(false);
    }
    for (const query of ['limit=0', 'limit=501', 'limit=ten', 'cursor=']) {
      expect(parseUsageRecordsQuery(params(query), now).success).toBe(false);
    }
    expect(parseUsageRecordsQuery(params(''), now)).toMatchObject({ data: { limit: 100 } });
  });
});

describe('a usage task label', () => {
  it('keeps the first 80 characters on one line, with no secret reference', () => {
    expect(
      usageTaskLabel('  Type {{ secrets.PIN }} then\n\nopen {{secrets.SITE_PASSWORD}}  '),
    ).toBe('Type then open');
    const long = usageTaskLabel('é'.repeat(200)) ?? '';
    expect([...long]).toHaveLength(usageTaskMaxLength);
    expect(long.endsWith('…')).toBe(true);
    expect(usageTaskLabel('{{secrets.ONLY}}')).toBeNull();
  });
});
