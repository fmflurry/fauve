import { describe, expect, it } from 'vitest';
import { cronMatches, isCronExpression, nextCron } from './cron.js';

describe('cron', () => {
  it('accepts a five-field expression and rejects anything else', () => {
    expect(isCronExpression('0 * * * *')).toBe(true);
    expect(isCronExpression('*/15 0-6 * * 1,2')).toBe(true);
    expect(isCronExpression('* * * *')).toBe(false);
    expect(isCronExpression('60 * * * *')).toBe(false);
    expect(isCronExpression('*/0 * * * *')).toBe(false);
  });

  it('matches in UTC and finds the next minute', () => {
    const hour = new Date('2026-11-04T13:00:00.000Z');
    expect(cronMatches('0 * * * *', hour)).toBe(true);
    expect(cronMatches('0 * * * *', new Date('2026-11-04T13:01:00.000Z'))).toBe(false);
    expect(cronMatches('0 * * * 3', hour)).toBe(true);
    expect(nextCron('*/15 * * * *', new Date('2026-11-04T13:00:10.000Z'))?.toISOString()).toBe(
      '2026-11-04T13:15:00.000Z',
    );
    expect(nextCron('not a cron', hour)).toBeNull();
    expect(nextCron('0 0 31 2 *', hour)).toBeNull();
  });
});
