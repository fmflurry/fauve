import './browser-validation.js';
import { z } from 'zod';

export const tokenUsagePeriods = ['7d', '30d', 'all'] as const;
export type TokenUsagePeriod = (typeof tokenUsagePeriods)[number];

export const tokenUsageKinds = ['chat', 'session', 'routine', 'asked', 'channel', 'other'] as const;
export type TokenUsageKind = (typeof tokenUsageKinds)[number];

export const tokenUsageTypes = ['all', 'sessions', 'routines'] as const;
export type TokenUsageType = (typeof tokenUsageTypes)[number];

export function isTokenUsageType(value: unknown): value is TokenUsageType {
  return tokenUsageTypes.some((type) => type === value);
}

export function tokenUsageTypeKinds(type: TokenUsageType): readonly TokenUsageKind[] | null {
  switch (type) {
    case 'all':
      return null;
    case 'routines':
      return ['routine'];
    case 'sessions':
      return tokenUsageKinds.filter((kind) => kind !== 'routine');
  }
}

export type TokenUsageFilter = {
  readonly type: TokenUsageType;
  readonly golems: readonly string[];
};

export const tokenUsageNoFilter: TokenUsageFilter = { type: 'all', golems: [] };

export const tokenUsageFilterGolemsMax = 50;

export function tokenUsageReportParams(
  period: TokenUsagePeriod,
  filter: TokenUsageFilter = tokenUsageNoFilter,
): string {
  const params = new URLSearchParams({ period });
  if (filter.type !== 'all') {
    params.set('type', filter.type);
  }
  for (const golem of filter.golems) {
    params.append('golem', golem);
  }
  return params.toString();
}

const count = z.number().int().nonnegative().nullable();

const tokenUsageTotalsSchema = z.object({
  turns: z.number().int().nonnegative(),
  unknownTurns: z.number().int().nonnegative(),
  inputTokens: count,
  outputTokens: count,
  cacheReadTokens: count,
  cacheWriteTokens: count,
  totalTokens: count,
});

const tokenUsageProviderSchema = tokenUsageTotalsSchema.extend({
  provider: z.string().min(1).max(80),
});

const tokenUsageGolemSchema = tokenUsageTotalsSchema.extend({
  botId: z.string().min(1).max(200),
  name: z.string().max(200),
});

const tokenUsageSessionSchema = tokenUsageTotalsSchema.extend({
  key: z.string().min(1).max(300),
  botId: z.string().min(1).max(200),
  golemName: z.string().max(200),
  kind: z.enum(tokenUsageKinds),
  title: z.string().max(120),
  provider: z.string().min(1).max(80),
  model: z.string().max(200).nullable(),
  firstAt: z.string(),
  lastAt: z.string(),
});

const tokenUsageDaySchema = tokenUsageTotalsSchema.extend({
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

const tokenUsageHourSchema = tokenUsageTotalsSchema.extend({
  hour: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}$/),
});

const tokenUsageKindSchema = tokenUsageTotalsSchema.extend({
  kind: z.enum(tokenUsageKinds),
  sessions: z.number().int().nonnegative(),
});

export const tokenUsageReportSchema = z.object({
  period: z.enum(tokenUsagePeriods),
  from: z.string().nullable(),
  to: z.string(),
  totals: tokenUsageTotalsSchema,
  byProvider: z.array(tokenUsageProviderSchema),
  byGolem: z.array(tokenUsageGolemSchema),
  sessions: z.array(tokenUsageSessionSchema),
  daily: z.array(tokenUsageDaySchema),
  hourly: z.array(tokenUsageHourSchema).default([]),
  byKind: z.array(tokenUsageKindSchema).default([]),
  sessionCount: z.number().int().nonnegative().nullable().default(null),
});

export const tokenUsageSessionSorts = ['tokens', 'date', 'golem', 'title', 'provider'] as const;
export type TokenUsageSessionSort = (typeof tokenUsageSessionSorts)[number];

export const tokenUsageSessionPageMax = 500;

export const tokenUsageSessionPageSchema = z.object({
  period: z.enum(tokenUsagePeriods),
  total: z.number().int().nonnegative(),
  offset: z.number().int().nonnegative(),
  snapshot: z.number().int().nonnegative(),
  sessions: z.array(tokenUsageSessionSchema),
});

export type TokenUsageSessionQuery = {
  readonly period: TokenUsagePeriod;
  readonly sort: TokenUsageSessionSort;
  readonly descending: boolean;
  readonly offset: number;
  readonly limit: number;
  readonly since?: string | null;
  readonly search?: string;
  readonly botId?: string | null;
  readonly provider?: string | null;
  readonly type?: TokenUsageType;
  readonly golems?: readonly string[];
  readonly snapshot?: number | null;
};

export type TokenUsageTotals = z.infer<typeof tokenUsageTotalsSchema>;
export type TokenUsageProvider = z.infer<typeof tokenUsageProviderSchema>;
export type TokenUsageGolem = z.infer<typeof tokenUsageGolemSchema>;
export type TokenUsageSession = z.infer<typeof tokenUsageSessionSchema>;
export type TokenUsageDay = z.infer<typeof tokenUsageDaySchema>;
export type TokenUsageHour = z.infer<typeof tokenUsageHourSchema>;
export type TokenUsageKindTotals = z.infer<typeof tokenUsageKindSchema>;
export type TokenUsageReport = z.infer<typeof tokenUsageReportSchema>;
export type TokenUsageSessionPage = z.infer<typeof tokenUsageSessionPageSchema>;

export function isTokenUsageSessionSort(value: unknown): value is TokenUsageSessionSort {
  return tokenUsageSessionSorts.some((sort) => sort === value);
}

export function tokenUsageSessionParams(query: TokenUsageSessionQuery): string {
  const params = new URLSearchParams({
    period: query.period,
    sort: query.sort,
    order: query.descending ? 'desc' : 'asc',
    offset: String(query.offset),
    limit: String(query.limit),
  });
  if (query.since != null) {
    params.set('since', query.since);
  }
  if (query.search !== undefined && query.search.trim().length > 0) {
    params.set('q', query.search.trim());
  }
  for (const golem of query.botId != null ? [query.botId] : (query.golems ?? [])) {
    params.append('golem', golem);
  }
  if (query.type !== undefined && query.type !== 'all') {
    params.set('type', query.type);
  }
  if (query.provider != null) {
    params.set('provider', query.provider);
  }
  if (query.snapshot != null) {
    params.set('upTo', String(query.snapshot));
  }
  return params.toString();
}

export function parseTokenUsageSessionPage(
  input: unknown,
): { success: true; data: TokenUsageSessionPage } | { success: false } {
  const result = tokenUsageSessionPageSchema.safeParse(input);
  return result.success ? { success: true, data: result.data } : { success: false };
}

export function isTokenUsagePeriod(value: unknown): value is TokenUsagePeriod {
  return tokenUsagePeriods.some((period) => period === value);
}

export function parseTokenUsageReport(
  input: unknown,
): { success: true; data: TokenUsageReport } | { success: false } {
  const result = tokenUsageReportSchema.safeParse(input);
  return result.success ? { success: true, data: result.data } : { success: false };
}

export function tokenUsagePeriodStart(period: TokenUsagePeriod, now: Date): string | null {
  if (period === 'all') {
    return null;
  }
  const days = period === '7d' ? 7 : 30;
  return new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString();
}

export function cacheHitRatio(parts: {
  readonly input: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
  readonly output: number;
}): number | null {
  const prompt = parts.input + parts.cacheRead + parts.cacheWrite;
  return prompt <= 0 ? null : parts.cacheRead / prompt;
}

export function cacheHitOf(totals: TokenUsageTotals): number | null {
  return totals.cacheReadTokens === null
    ? null
    : cacheHitRatio({
        input: totals.inputTokens ?? 0,
        output: totals.outputTokens ?? 0,
        cacheRead: totals.cacheReadTokens,
        cacheWrite: totals.cacheWriteTokens ?? 0,
      });
}
