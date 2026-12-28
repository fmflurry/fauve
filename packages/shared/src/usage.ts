import './browser-validation.js';
import { z } from 'zod';
import type { ParseResult } from './protocol.js';

export const usageTriggers = [
  'owner',
  'routine',
  'ask_bot',
  'card',
  'watcher',
  'channel',
  'reaction',
  'sketch',
  'command',
] as const;
export type UsageTrigger = (typeof usageTriggers)[number];

export const usageOutcomes = ['completed', 'failed', 'cancelled'] as const;
export type UsageOutcome = (typeof usageOutcomes)[number];

export const usageGroupBys = ['provider', 'golem', 'session', 'model', 'trigger', 'day'] as const;
export type UsageGroupBy = (typeof usageGroupBys)[number];

export const usageTaskMaxLength = 80;

export const usageRecordsDefaultLimit = 100;
export const usageRecordsMaxLimit = 500;
export const usageDefaultWindowDays = 30;

const tokens = z.number().int().min(0).nullable();
const id = z.string().min(1).max(200);

const usageRecordSchema = z.object({
  id: z.string().min(1),
  at: z.string(),
  provider: z.string(),
  model: z.string().nullable(),
  golemId: z.string(),
  golemName: z.string().nullable(),
  sessionId: id.nullable(),
  roomId: id.nullable(),
  trigger: z.enum(usageTriggers),
  cardId: id.nullable(),
  routineId: id.nullable(),
  task: z
    .string()
    .max(usageTaskMaxLength + 1)
    .nullable(),
  outcome: z.enum(usageOutcomes),
  inputTokens: tokens,
  outputTokens: tokens,
  cacheReadTokens: tokens,
  cacheWriteTokens: tokens,
  totalTokens: tokens,
  cost: z.number().min(0).nullable(),
  costCurrency: z.string().max(8).nullable(),
  durationMs: z.number().int().min(0).nullable(),
});

const usageRecordPageSchema = z.object({
  records: z.array(usageRecordSchema),
  nextCursor: z.string().nullable(),
});

const usageTotalsSchema = z.object({
  turns: z.number().int().min(0),
  unreported: z.number().int().min(0),
  failed: z.number().int().min(0),
  cancelled: z.number().int().min(0),
  inputTokens: tokens,
  outputTokens: tokens,
  cacheReadTokens: tokens,
  cacheWriteTokens: tokens,
  totalTokens: tokens,
  cost: z.number().min(0).nullable(),
  costCurrency: z.string().nullable(),
  durationMs: z.number().int().min(0),
});

const usageGroupSchema = usageTotalsSchema.extend({
  key: z.string().nullable(),
  label: z.string().nullable(),
  golemId: z.string().nullable(),
});

const usageSummarySchema = z.object({
  from: z.string(),
  to: z.string(),
  groupBy: z.enum(usageGroupBys),
  groups: z.array(usageGroupSchema),
  totals: usageTotalsSchema,
});

export type UsageRecord = z.infer<typeof usageRecordSchema>;
export type UsageRecordPage = z.infer<typeof usageRecordPageSchema>;
export type UsageTotals = z.infer<typeof usageTotalsSchema>;
export type UsageGroup = z.infer<typeof usageGroupSchema>;
export type UsageSummary = z.infer<typeof usageSummarySchema>;

export function parseUsageRecordPage(input: unknown): ParseResult<UsageRecordPage> {
  const result = usageRecordPageSchema.safeParse(input);
  return result.success ? { success: true, data: result.data } : { success: false };
}

export function parseUsageSummary(input: unknown): ParseResult<UsageSummary> {
  const result = usageSummarySchema.safeParse(input);
  return result.success ? { success: true, data: result.data } : { success: false };
}

export type UsageFilter = {
  readonly from: string;
  readonly to: string;
  readonly golemId?: string;
  readonly provider?: string;
  readonly sessionId?: string;
  readonly model?: string;
  readonly trigger?: UsageTrigger;
};

export type UsageSummaryQuery = UsageFilter & { readonly groupBy: UsageGroupBy };

export type UsageRecordsQuery = UsageFilter & {
  readonly limit: number;
  readonly cursor?: string;
};

const instant = z.iso.datetime({ offset: true }).transform((value) => new Date(value));
const dateOnly = z.iso.date().transform((value) => new Date(`${value}T00:00:00.000Z`));
const when = z.union([instant, dateOnly]);
const filterValue = z.string().trim().min(1).max(200);

const filterSchema = z.strictObject({
  from: when.optional(),
  to: when.optional(),
  golem: filterValue.optional(),
  provider: filterValue.optional(),
  session: filterValue.optional(),
  model: filterValue.optional(),
  trigger: z.enum(usageTriggers).optional(),
});

const summaryQuerySchema = filterSchema.extend({
  groupBy: z.enum(usageGroupBys).default('provider'),
});

const recordsQuerySchema = filterSchema.extend({
  limit: z.coerce.number().int().min(1).max(usageRecordsMaxLimit).default(usageRecordsDefaultLimit),
  cursor: z.string().min(1).max(400).optional(),
});

type Params = Iterable<readonly [string, string]>;

function single(params: Params): Record<string, string> | null {
  const out: Record<string, string> = {};
  for (const [name, value] of params) {
    if (Object.hasOwn(out, name)) {
      return null;
    }
    out[name] = value;
  }
  return out;
}

function usageWindow(
  from: Date | undefined,
  to: Date | undefined,
  toIsDate: boolean,
  now: Date,
): { from: string; to: string } | null {
  const end = to === undefined ? now : toIsDate ? new Date(to.getTime() + 86_400_000) : to;
  const start = from ?? new Date(end.getTime() - usageDefaultWindowDays * 86_400_000);
  if (start.getTime() > end.getTime()) {
    return null;
  }
  return { from: start.toISOString(), to: end.toISOString() };
}

function filterOf(
  data: z.infer<typeof filterSchema>,
  raw: Record<string, string>,
  now: Date,
): UsageFilter | null {
  const span = usageWindow(data.from, data.to, /^\d{4}-\d{2}-\d{2}$/.test(raw['to'] ?? ''), now);
  if (span === null) {
    return null;
  }
  return {
    ...span,
    ...(data.golem === undefined ? {} : { golemId: data.golem }),
    ...(data.provider === undefined ? {} : { provider: data.provider }),
    ...(data.session === undefined ? {} : { sessionId: data.session }),
    ...(data.model === undefined ? {} : { model: data.model }),
    ...(data.trigger === undefined ? {} : { trigger: data.trigger }),
  };
}

export function parseUsageSummaryQuery(params: Params, now: Date): ParseResult<UsageSummaryQuery> {
  const raw = single(params);
  const parsed = raw === null ? null : summaryQuerySchema.safeParse(raw);
  if (raw === null || parsed === null || !parsed.success) {
    return { success: false };
  }
  const filter = filterOf(parsed.data, raw, now);
  return filter === null
    ? { success: false }
    : { success: true, data: { ...filter, groupBy: parsed.data.groupBy } };
}

export function parseUsageRecordsQuery(params: Params, now: Date): ParseResult<UsageRecordsQuery> {
  const raw = single(params);
  const parsed = raw === null ? null : recordsQuerySchema.safeParse(raw);
  if (raw === null || parsed === null || !parsed.success) {
    return { success: false };
  }
  const filter = filterOf(parsed.data, raw, now);
  return filter === null
    ? { success: false }
    : {
        success: true,
        data: {
          ...filter,
          limit: parsed.data.limit,
          ...(parsed.data.cursor === undefined ? {} : { cursor: parsed.data.cursor }),
        },
      };
}

const secretReference = /\{\{\s*secrets\.[^}]*\}\}/g;

export function usageTaskLabel(text: string): string | null {
  const flat = text.replace(secretReference, ' ').replace(/\s+/g, ' ').trim();
  if (flat.length === 0) {
    return null;
  }
  const chars = [...flat];
  return chars.length <= usageTaskMaxLength
    ? flat
    : `${chars
        .slice(0, usageTaskMaxLength - 1)
        .join('')
        .trimEnd()}…`;
}
