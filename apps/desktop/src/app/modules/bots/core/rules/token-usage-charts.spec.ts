import type { TokenUsageHour, TokenUsageTotals } from '@fauve/shared/token-usage';
import { describe, expect, it } from 'vitest';
import {
  cacheHitOf,
  cacheHitRatio,
  defaultTimelineMode,
  donutArcs,
  localDay,
  localDayStart,
  niceCeiling,
  percent,
  shareRows,
  slotFor,
  sparkline,
  usageHeatmap,
  usageTimeline,
} from '@/modules/bots/core/rules/token-usage-charts';

function totals(input: number, output = 0, cacheRead: number | null = null): TokenUsageTotals {
  return {
    turns: 1,
    unknownTurns: 0,
    inputTokens: input,
    outputTokens: output,
    cacheReadTokens: cacheRead,
    cacheWriteTokens: null,
    totalTokens: input + output + (cacheRead ?? 0),
  };
}

function hourAt(local: Date, input: number, output = 0): TokenUsageHour {
  return { hour: local.toISOString().slice(0, 13), ...totals(input, output) };
}

const now = new Date(2026, 11, 8, 15, 30);

describe('usage charts (ADR 0262)', () => {
  it('gives every local day of the period its bar, empty ones included', () => {
    const hours = [
      hourAt(new Date(2026, 11, 7, 9), 100, 10),
      hourAt(new Date(2026, 11, 7, 18), 50),
    ];
    const days = usageTimeline(
      hours,
      '7d',
      localDayStart(new Date(2026, 11, 1)).toISOString(),
      now,
      'day',
    );
    expect(days).toHaveLength(8);
    expect(days.at(-1)?.key).toBe(localDay(now));
    const busy = days.filter((day) => day.total > 0);
    expect(busy).toHaveLength(1);
    expect(busy[0]).toMatchObject({
      key: '2026-12-07',
      input: 150,
      output: 10,
      total: 160,
      turns: 2,
    });
  });

  it('starts an all-time timeline at the first hour, and goes weekly past three months', () => {
    const first = hourAt(new Date(2026, 11, 5, 9), 10);
    expect(usageTimeline([first], 'all', null, now, 'day').map((day) => day.key)).toEqual([
      '2026-12-05',
      '2026-12-06',
      '2026-12-07',
      '2026-12-08',
    ]);
    const old = hourAt(new Date(2026, 5, 1, 9), 10);
    const weeks = usageTimeline([old, first], 'all', null, now, 'day');
    expect(weeks.length).toBeLessThan(40);
    expect(weeks[0]?.label).toMatch(/^Week of /);
    expect(weeks.reduce((sum, week) => sum + week.total, 0)).toBe(20);
  });

  it('breaks today into its 24 local hours', () => {
    const hours = [hourAt(new Date(2026, 11, 8, 9), 5), hourAt(new Date(2026, 11, 7, 9), 99)];
    const today = usageTimeline(hours, '30d', null, now, 'hour');
    expect(today).toHaveLength(24);
    expect(today[9]).toMatchObject({ label: '09:00', total: 5 });
    expect(today.reduce((sum, hour) => sum + hour.total, 0)).toBe(5);
  });

  it('shows hours by default only when every turn ran today', () => {
    expect(defaultTimelineMode([], now)).toBe('day');
    expect(defaultTimelineMode([hourAt(new Date(2026, 11, 8, 1), 1)], now)).toBe('hour');
    expect(
      defaultTimelineMode(
        [hourAt(new Date(2026, 11, 8, 1), 1), hourAt(new Date(2026, 11, 2, 1), 1)],
        now,
      ),
    ).toBe('day');
  });

  it('rounds an axis top, and draws a sparkline', () => {
    expect(niceCeiling(0)).toBe(0);
    expect(niceCeiling(7)).toBe(10);
    expect(niceCeiling(1_300)).toBe(2_000);
    expect(niceCeiling(4_100_000)).toBe(5_000_000);
    expect(sparkline([], 100, 24)).toBe('');
    expect(sparkline([0, 10], 100, 24)).toBe('M0.0,23.0L100.0,1.0');
    expect(sparkline([3], 100, 24)).toBe('M0,1.0H100');
  });

  it('measures the cache hit over the prompt tokens', () => {
    expect(cacheHitRatio({ input: 10, output: 5, cacheRead: 80, cacheWrite: 10 })).toBe(0.8);
    expect(cacheHitRatio({ input: 0, output: 5, cacheRead: 0, cacheWrite: 0 })).toBeNull();
    expect(cacheHitOf(totals(10, 5))).toBeNull();
    expect(cacheHitOf(totals(20, 5, 80))).toBe(0.8);
    expect(percent(null)).toBe('—');
    expect(percent(0.004)).toBe('<1%');
    expect(percent(0.456)).toBe('46%');
  });

  it('splits the donut into arcs that fill the circle, the empty parts left out', () => {
    const arcs = donutArcs({ input: 25, output: 25, cacheRead: 50, cacheWrite: 0 }, 100);
    expect(arcs.map((arc) => [arc.part, arc.share, arc.offset])).toEqual([
      ['input', 0.25, -0],
      ['output', 0.25, -25],
      ['cacheRead', 0.5, -50],
    ]);
    expect(arcs[0]?.dash).toBe('24.00 76.00');
    expect(donutArcs({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, 100)).toEqual([]);
    expect(donutArcs({ input: 5, output: 0, cacheRead: 0, cacheWrite: 0 }, 100)[0]?.dash).toBe(
      '100.00 0.00',
    );
  });

  it('lays the period out by local weekday and hour, in four levels', () => {
    const monday = new Date(2026, 11, 7, 9);
    const sunday = new Date(2026, 11, 6, 22);
    const map = usageHeatmap([hourAt(monday, 100), hourAt(sunday, 10), hourAt(monday, 100)]);
    expect(map).toHaveLength(7);
    expect(map[0]).toHaveLength(24);
    expect(map[0]?.[9]).toMatchObject({ total: 200, turns: 2, level: 4 });
    expect(map[6]?.[22]).toMatchObject({ total: 10, level: 1 });
    expect(map[3]?.[3]?.level).toBe(0);
  });

  it('gives each row its share, and a provider the same colour every time', () => {
    const rows = shareRows([
      { id: 'a', label: 'a', detail: '', total: 300, slot: 1 },
      { id: 'b', label: 'b', detail: '', total: 100, slot: 2 },
      { id: 'c', label: 'c', detail: '', total: null, slot: 3 },
    ]);
    expect(rows.map((row) => row.share)).toEqual([0.75, 0.25, null]);
    expect(shareRows(rows.slice(0, 1), 1200)[0]?.share).toBe(0.25);
    expect(shareRows(rows, null)[0]?.share).toBeNull();
    expect(slotFor('claude')).not.toBe(slotFor('codex'));
    expect(slotFor('codex')).not.toBe(slotFor('opencode'));
    expect(slotFor('my-endpoint')).toBe(slotFor('my-endpoint'));
    expect(slotFor('my-endpoint')).toBeGreaterThanOrEqual(1);
    expect(slotFor('my-endpoint')).toBeLessThanOrEqual(6);
  });
});
