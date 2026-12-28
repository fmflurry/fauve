import { describe, expect, it } from 'vitest';
import {
  meterLabel,
  percentLabel,
  resetLabel,
  valueLabel,
  windowLabel,
} from '@/modules/bots/core/rules/provider-usage-view';

const now = Date.UTC(2026, 10, 13, 12, 0, 0);
const inHours = (hours: number): string => new Date(now + hours * 3_600_000).toISOString();

describe('provider usage labels', () => {
  it('names the three windows', () => {
    expect([windowLabel('5h'), windowLabel('week'), windowLabel('month')]).toEqual([
      '5h',
      'Week',
      'Month',
    ]);
  });

  it('rounds a percentage and writes a short reset time', () => {
    expect(percentLabel({ id: 'week', usedPercent: 97.4, resetsAt: null })).toBe('97%');
    expect(resetLabel({ id: '5h', usedPercent: 1, resetsAt: null }, now)).toBe('');
    expect(resetLabel({ id: '5h', usedPercent: 1, resetsAt: inHours(-1) }, now)).toBe('resetting');
    expect(resetLabel({ id: '5h', usedPercent: 1, resetsAt: inHours(0.5) }, now)).toBe('in 30m');
    expect(resetLabel({ id: 'week', usedPercent: 1, resetsAt: inHours(5) }, now)).toBe('in 5h');
    expect(resetLabel({ id: 'week', usedPercent: 1, resetsAt: inHours(50) }, now)).toBe('in 3d');
  });

  it('reads a meter as its value, and as a named sentence for a screen reader', () => {
    const week = { id: 'week' as const, usedPercent: 1, resetsAt: inHours(5) };
    expect(valueLabel(week, now)).toBe('1% used, in 5h');
    expect(meterLabel('Claude Code', week, now)).toBe('Claude Code Week: 1% used, in 5h');
  });
});
