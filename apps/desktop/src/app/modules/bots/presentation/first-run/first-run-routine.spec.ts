import { describe, expect, it } from 'vitest';
import { routineOptionLabel, routineScheduleLabel } from './first-run-routine';

describe('first-run routine formatting', () => {
  it('formats weekday UTC cron schedules in the requested timezone', () => {
    expect(routineScheduleLabel('0 8 * * 1-5', 'UTC')).toContain('Weekdays');
    expect(routineScheduleLabel('0 8 * * 1-5', 'UTC')).toMatch(/08:00/);
    expect(routineScheduleLabel('30 9 * * *', 'UTC')).toContain('Daily');
  });

  it('falls back to the raw cron string for custom expressions', () => {
    expect(routineScheduleLabel('*/15 * * * *', 'UTC')).toBe('*/15 * * * *');
  });

  it('combines the template prompt and schedule without trailing punctuation duplication', () => {
    const label = routineOptionLabel(
      { schedule: '0 8 * * 1-5', prompt: 'Summarize urgent unread mail.' },
      'UTC',
    );
    expect(label).toContain('Summarize urgent unread mail (Weekdays');
  });
});
