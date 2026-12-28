import { z } from 'zod';
import { skillNamePattern } from './protocol.js';

const limit = z.number().int().min(0).max(1_000_000_000);
export const golemPolicy = z.strictObject({
  dailyTokens: limit,
  nightlyReview: z.boolean(),
  deferredSkills: z.array(z.string().regex(skillNamePattern)).max(200),
});
export type GolemPolicy = z.infer<typeof golemPolicy>;
export const checkScriptName = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/);
export const routinePolicy = z.strictObject({
  check: z
    .union([z.literal('new-messages'), z.strictObject({ script: checkScriptName })])
    .optional(),
  dailyTokens: limit,
  goal: z
    .strictObject({
      objective: z.string().trim().min(1).max(500),
      metric: z.string().trim().min(1).max(100),
      comparison: z.enum(['atMost', 'atLeast']),
      target: z.number().min(-1e12).max(1e12),
      adaptive: z.boolean(),
    })
    .nullable(),
});
export type RoutinePolicy = z.infer<typeof routinePolicy>;
const rating = z.enum(['useful', 'correction']).nullable();
export const autonomyEdit = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('golem'), policy: golemPolicy }),
  z.strictObject({ kind: z.literal('routine'), routineId: z.uuid(), policy: routinePolicy }),
  z.strictObject({ kind: z.literal('rate'), routineId: z.uuid(), runId: z.uuid(), rating }),
  z.strictObject({ kind: z.literal('resume'), routineId: z.uuid(), runId: z.uuid() }),
]);
export type AutonomyEdit = z.infer<typeof autonomyEdit>;

const spending = z.object({ tokens: z.number(), missing: z.number() });
export const autonomyView = z.object({
  policy: golemPolicy,
  spending,
  skills: z.array(z.string()),
  routines: z.array(
    z.object({
      id: z.string(),
      policy: routinePolicy,
      spending,
      queued: z.boolean(),
      review: z
        .object({
          day: z.string(),
          runs: z.number(),
          failed: z.number(),
          met: z.number(),
          missed: z.number(),
          useful: z.number(),
          corrections: z.number(),
        })
        .nullable(),
      results: z.array(
        z.object({
          id: z.string(),
          value: z.number().nullable(),
          met: z.boolean().nullable(),
          rating,
          checkpoint: z.string().nullable(),
          interrupted: z.boolean(),
        }),
      ),
    }),
  ),
});
export type AutonomyView = z.infer<typeof autonomyView>;
