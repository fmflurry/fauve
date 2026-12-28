import { messageTime, rowTime } from '@/modules/bots/core/rules/row-time';

describe('rowTime', () => {
  const now = new Date(2026, 10, 5, 18, 30);

  it('shows the hour for today and the day for an older message', () => {
    expect(rowTime(new Date(2026, 10, 5, 17, 0).toISOString(), now)).toBe('17:00');
    expect(rowTime(new Date(2026, 9, 31, 9, 15).toISOString(), now)).toBe('31 Oct');
  });

  it('shows nothing without a valid time', () => {
    expect(rowTime(null, now)).toBe('');
    expect(rowTime('not a date', now)).toBe('');
  });
});

describe('messageTime', () => {
  const now = new Date(2026, 10, 5, 18, 30);

  it('shows the hour for today, and the day and the hour for an older message', () => {
    expect(messageTime(new Date(2026, 10, 5, 17, 0).toISOString(), now)).toBe('17:00');
    expect(messageTime(new Date(2026, 9, 31, 9, 15).toISOString(), now)).toBe('31 Oct, 09:15');
  });

  it('shows nothing without a valid time', () => {
    expect(messageTime('not a date', now)).toBe('');
  });
});
