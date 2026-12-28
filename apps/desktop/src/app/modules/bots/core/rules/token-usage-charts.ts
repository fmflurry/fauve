import { computed } from '@angular/core';
import { locale, translate } from '@/core/i18n';
import type {
  TokenUsageHour,
  TokenUsageKindTotals,
  TokenUsagePeriod,
  TokenUsageTotals,
} from '@fauve/shared/token-usage';

export type UsageParts = {
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
};

export type UsageBucket = UsageParts & {
  readonly key: string;
  readonly label: string;
  readonly total: number;
  readonly turns: number;
};

export type TimelineMode = 'day' | 'hour';

const dayMs = 24 * 60 * 60 * 1000;
const weeklyAfterDays = 92;

export function partsOf(totals: TokenUsageTotals): UsageParts {
  return {
    input: totals.inputTokens ?? 0,
    output: totals.outputTokens ?? 0,
    cacheRead: totals.cacheReadTokens ?? 0,
    cacheWrite: totals.cacheWriteTokens ?? 0,
  };
}

function sumParts(parts: UsageParts): number {
  return parts.input + parts.output + parts.cacheRead + parts.cacheWrite;
}

export function hourStart(hour: string): Date {
  return new Date(`${hour}:00:00.000Z`);
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

export function localDay(at: Date): string {
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}

export function localDayStart(at: Date): Date {
  return new Date(at.getFullYear(), at.getMonth(), at.getDate());
}

const dayLabel = computed(
  () => new Intl.DateTimeFormat(locale(), { month: 'short', day: 'numeric' }),
);

type Accumulator = {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  turns: number;
};

function emptyAccumulator(): Accumulator {
  return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, turns: 0 };
}

function add(into: Accumulator, hour: TokenUsageHour): void {
  into.input += hour.inputTokens ?? 0;
  into.output += hour.outputTokens ?? 0;
  into.cacheRead += hour.cacheReadTokens ?? 0;
  into.cacheWrite += hour.cacheWriteTokens ?? 0;
  into.turns += hour.turns;
}

function bucket(key: string, label: string, sum: Accumulator): UsageBucket {
  return { key, label, ...sum, total: sumParts(sum) };
}

function firstDay(
  hours: readonly TokenUsageHour[],
  period: TokenUsagePeriod,
  from: string | null,
  now: Date,
): Date {
  if (period !== 'all' && from !== null) {
    return localDayStart(new Date(from));
  }
  const first = hours[0];
  return localDayStart(first === undefined ? now : hourStart(first.hour));
}

export function usageTimeline(
  hours: readonly TokenUsageHour[],
  period: TokenUsagePeriod,
  from: string | null,
  now: Date,
  mode: TimelineMode,
): UsageBucket[] {
  if (mode === 'hour') {
    const start = localDayStart(now);
    const sums = Array.from({ length: 24 }, emptyAccumulator);
    for (const hour of hours) {
      const at = hourStart(hour.hour);
      if (localDay(at) === localDay(start)) {
        const slot = sums[at.getHours()];
        if (slot !== undefined) {
          add(slot, hour);
        }
      }
    }
    return sums.map((sum, index) => bucket(`h${index}`, `${pad(index)}:00`, sum));
  }
  const start = firstDay(hours, period, from, now);
  const days: Date[] = [];
  for (
    let day = start;
    day.getTime() <= now.getTime();
    day = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1)
  ) {
    days.push(day);
  }
  const weekly = days.length > weeklyAfterDays;
  const keyOf = (at: Date): string => {
    const day = localDayStart(at);
    if (!weekly) {
      return localDay(day);
    }
    const index = Math.floor((day.getTime() - start.getTime()) / (7 * dayMs));
    const weekStart = new Date(start.getFullYear(), start.getMonth(), start.getDate() + index * 7);
    return localDay(weekStart);
  };
  const order: string[] = [];
  const labels = new Map<string, string>();
  for (const day of days) {
    const key = keyOf(day);
    if (!labels.has(key)) {
      order.push(key);
      labels.set(
        key,
        weekly ? translate('Week of {0}', dayLabel().format(day)) : dayLabel().format(day),
      );
    }
  }
  const sums = new Map(order.map((key) => [key, emptyAccumulator()]));
  for (const hour of hours) {
    const sum = sums.get(keyOf(hourStart(hour.hour)));
    if (sum !== undefined) {
      add(sum, hour);
    }
  }
  return order.map((key) =>
    bucket(key, labels.get(key) ?? key, sums.get(key) ?? emptyAccumulator()),
  );
}

export function defaultTimelineMode(hours: readonly TokenUsageHour[], now: Date): TimelineMode {
  if (hours.length === 0) {
    return 'day';
  }
  const today = localDay(now);
  return hours.every((hour) => localDay(hourStart(hour.hour)) === today) ? 'hour' : 'day';
}

export const usageParts: readonly { readonly part: keyof UsageParts; readonly label: string }[] = [
  {
    part: 'input',
    get label() {
      return translate('Input');
    },
  },
  {
    part: 'output',
    get label() {
      return translate('Output');
    },
  },
  {
    part: 'cacheRead',
    get label() {
      return translate('Cache read');
    },
  },
  {
    part: 'cacheWrite',
    get label() {
      return translate('Cache write');
    },
  },
];

export function niceCeiling(value: number): number {
  if (value <= 0) {
    return 0;
  }
  const power = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 5, 10].find((factor) => factor * power >= value) ?? 10;
  return step * power;
}

export function sparkline(values: readonly number[], width: number, height: number): string {
  if (values.length === 0) {
    return '';
  }
  const largest = Math.max(...values);
  const step = values.length === 1 ? 0 : width / (values.length - 1);
  const points = values.map((value, index) => {
    const x = values.length === 1 ? width / 2 : index * step;
    const y = largest <= 0 ? height - 1 : height - 1 - (value / largest) * (height - 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  return values.length === 1 ? `M0,${points[0]?.split(',')[1]}H${width}` : `M${points.join('L')}`;
}

export { cacheHitOf, cacheHitRatio } from '@fauve/shared/token-usage';

export function percent(share: number | null): string {
  if (share === null) {
    return '—';
  }
  const value = share * 100;
  if (value > 0 && value < 1) {
    return '<1%';
  }
  return `${Math.round(value)}%`;
}

export type DonutArc = {
  readonly part: keyof UsageParts;
  readonly label: string;
  readonly value: number;
  readonly share: number;
  readonly dash: string;
  readonly offset: number;
};

export function donutArcs(parts: UsageParts, length: number): DonutArc[] {
  const total = sumParts(parts);
  if (total <= 0) {
    return [];
  }
  const shown = usageParts.filter(({ part }) => parts[part] > 0);
  const gap = shown.length > 1 ? Math.min(2, length / 100) : 0;
  let start = 0;
  return shown.map(({ part, label }) => {
    const share = parts[part] / total;
    const size = share * length;
    const visible = Math.max(0.5, size - gap);
    const arc: DonutArc = {
      part,
      label,
      value: parts[part],
      share,
      dash: `${visible.toFixed(2)} ${(length - visible).toFixed(2)}`,
      offset: -start,
    };
    start += size;
    return arc;
  });
}

export type HeatCell = {
  readonly weekday: number;
  readonly hour: number;
  readonly total: number;
  readonly turns: number;
  readonly level: number;
};

export const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

export function usageHeatmap(hours: readonly TokenUsageHour[]): HeatCell[][] {
  const totals = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => [0, 0]));
  for (const hour of hours) {
    const at = hourStart(hour.hour);
    const weekday = (at.getDay() + 6) % 7;
    const cell = totals[weekday]?.[at.getHours()];
    if (cell !== undefined) {
      cell[0] = (cell[0] ?? 0) + sumParts(partsOfHour(hour));
      cell[1] = (cell[1] ?? 0) + hour.turns;
    }
  }
  const largest = Math.max(0, ...totals.flat().map((cell) => cell[0] ?? 0));
  return totals.map((row, weekday) =>
    row.map(([total = 0, turns = 0], hour) => ({
      weekday,
      hour,
      total,
      turns,
      level: total <= 0 || largest <= 0 ? 0 : Math.min(4, Math.ceil((total / largest) * 4)),
    })),
  );
}

function partsOfHour(hour: TokenUsageHour): UsageParts {
  return partsOf(hour);
}

export type ShareRow = {
  readonly id: string;
  readonly label: string;
  readonly detail: string;
  readonly total: number | null;
  readonly share: number | null;
  readonly slot: number;
};

const providerSlots: Readonly<Record<string, number>> = {
  claude: 2,
  'claude-code': 2,
  codex: 1,
  opencode: 3,
  antigravity: 5,
  vibe: 6,
  ollama: 4,
  echo: 6,
  'openai-compatible': 5,
};

export function slotFor(name: string, slots = 6): number {
  const known = providerSlots[name];
  if (known !== undefined) {
    return known;
  }
  let hash = 0;
  for (const char of name) {
    hash = (hash * 31 + (char.codePointAt(0) ?? 0)) >>> 0;
  }
  return (hash % slots) + 1;
}

const kindSlots: Record<TokenUsageKindTotals['kind'], number> = {
  chat: 1,
  session: 2,
  routine: 3,
  asked: 4,
  channel: 5,
  other: 6,
};

export function kindSlot(kind: TokenUsageKindTotals['kind']): number {
  return kindSlots[kind];
}

export function shareRows(
  rows: readonly Omit<ShareRow, 'share'>[],
  whole: number | null = rows.reduce((sum, row) => sum + (row.total ?? 0), 0),
): ShareRow[] {
  return rows.map((row) => ({
    ...row,
    share: row.total === null || whole === null || whole <= 0 ? null : row.total / whole,
  }));
}
