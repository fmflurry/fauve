import { afterEach, describe, expect, it } from 'vitest';
import { chooseLanguage } from '@/core/i18n';
import {
  meterLabels,
  resetLabel,
  windowLabel,
} from '@/modules/bots/core/rules/provider-usage-view';

const now = Date.UTC(2026, 10, 13, 12, 0, 0);
const inHours = (hours: number): string => new Date(now + hours * 3_600_000).toISOString();

describe('provider usage labels', () => {
  afterEach(async () => {
    await chooseLanguage('en');
  });

  it('names the three windows', () => {
    expect([windowLabel('5h'), windowLabel('week'), windowLabel('month')]).toEqual([
      '5h',
      'Week',
      'Month',
    ]);
  });

  it('shows only reported reset times, with the appropriate unit', () => {
    const reset = (resetsAt: string | null) =>
      resetLabel({ id: '5h', usedPercent: 1, resetsAt }, now);
    expect(reset(null)).toBe('');
    expect(reset('invalid')).toBe('');
    expect(reset(inHours(-1))).toBe('Resetting…');
    expect(reset(inHours(0.5))).toMatch(/^Resets in 30 min/);
    expect(reset(inHours(5))).toMatch(/^Resets in 5 h/);
    expect(reset(inHours(50))).toBe('Resets in 2 days');
  });

  it('keeps the last fraction, including at the endpoints', () => {
    const value = (usedPercent: number) =>
      meterLabels({ id: 'week', usedPercent, resetsAt: null }, now).valueText;
    expect(value(0)).toBe('0% used, 100% left');
    expect(value(99.6)).toBe('99.6% used, 0.4% left');
    expect(value(100)).toBe('100% used, 0% left');
  });

  it('localizes the percentage, remainder and reset together', async () => {
    await chooseLanguage('fr');
    const labels = meterLabels({ id: 'week', usedPercent: 97.4, resetsAt: inHours(5) }, now);
    expect(labels.valueText.replace(/\s/g, ' ')).toBe(
      '97,4 % consommés, 2,6 % restants, Réinitialisation dans 5 h',
    );
    expect(labels.resetAt).toBeTruthy();
  });
});
