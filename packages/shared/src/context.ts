import { z } from 'zod';
import type { ParseResult } from './protocol.js';

export const contextBudgetMaxTokens = 50_000;

export const contextCompactDefault = 80;
export const contextCompactMin = 50;
export const contextCompactMax = 95;

export const contextCompactSchema = z.number().int().min(contextCompactMin).max(contextCompactMax);

export function contextBudget(windowTokens: number | null): number {
  return windowTokens === null || !Number.isFinite(windowTokens) || windowTokens <= 0
    ? contextBudgetMaxTokens
    : Math.min(Math.round(windowTokens), contextBudgetMaxTokens);
}

export function contextThresholdTokens(budgetTokens: number, percent: number | null): number {
  return Math.floor((budgetTokens * (percent ?? contextCompactDefault)) / 100);
}

export const contextErrorMaxLength = 300;

const botContextSchema = z.object({
  usedTokens: z.number().int().min(0).nullable().default(null),
  budgetTokens: z.number().int().positive().default(contextBudgetMaxTokens),
  windowTokens: z.number().int().positive().nullable().default(null),
  threshold: contextCompactSchema.catch(contextCompactDefault),
  autoCompact: z.boolean().default(true),
  compacting: z.boolean().default(false),
  lastCompactedAt: z.string().min(1).max(40).nullable().default(null),
  lastError: z.string().min(1).max(contextErrorMaxLength).nullable().default(null),
  canCompact: z.boolean().default(true),
});

export type BotContext = z.infer<typeof botContextSchema>;

export { botContextSchema };

export function parseBotContext(input: unknown): ParseResult<BotContext> {
  const result = botContextSchema.safeParse(input);
  return result.success ? { success: true, data: result.data } : { success: false };
}
