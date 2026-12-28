import { z } from 'zod';
export const specialistRoles = [
  'researcher',
  'analyst',
  'writer',
  'reviewer',
  'planner',
  'coder',
] as const;
export type SpecialistRole = (typeof specialistRoles)[number];
export const isSpecialist = (bot: { templateId?: string }) =>
  bot.templateId?.startsWith('mascot:') === true;
const clean = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => [...value].every((c) => c === '\n' || c === '\t' || c.charCodeAt(0) >= 32));
const base = {
  name: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .regex(/^[^\n\r]+$/),
  prompt: clean(2000),
};
const schedule = z.string().trim().min(1).max(80);
const step = z.strictObject({
  role: z.enum(specialistRoles),
  task: clean(500),
  filter: z.boolean().optional(),
});
export const automationDraft = z.discriminatedUnion('kind', [
  z.strictObject({
    ...base,
    kind: z.literal('watch'),
    schedule,
    until: z.iso.datetime({ offset: true }),
  }),
  z.strictObject({
    ...base,
    kind: z.literal('workflow'),
    steps: z.array(step).min(1).max(6),
    schedule: schedule.optional(),
  }),
  z.strictObject({
    kind: z.literal('skill'),
    name: z.string().regex(/^[a-z][a-z0-9_]{0,40}$/),
    prompt: clean(4000),
  }),
]);
export type AutomationDraft = z.infer<typeof automationDraft>;
const row = z.object({
  id: z.uuid(),
  draft: automationDraft,
  status: z.enum(['pending', 'active', 'done', 'expired', 'stopped', 'failed']),
  stage: z.number().int(),
  last: z.string().nullable(),
});
export type AutomationRow = z.infer<typeof row>;
const idea = z.object({
  key: z.string(),
  title: z.string(),
  draft: z.string(),
  reason: z.string(),
});
export type Preparation = z.infer<typeof idea>;
export const automationView = z.object({
  owner: z.string(),
  plans: z.array(row),
  anticipate: z.boolean(),
  suggestions: z.array(idea),
  savings: z.array(
    z.object({
      id: z.uuid(),
      name: z.string(),
      checked: z.int(),
      skips: z.int(),
      script: z.string(),
      prompt: z.string(),
    }),
  ),
});
export type AutomationView = z.infer<typeof automationView>;
const id = z.uuid();
export const automationDecision = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('approve'),
    id,
    prompt: clean(4000).optional(),
    schedule: schedule.optional(),
  }),
  z.strictObject({ kind: z.literal('stop'), id }),
  z.strictObject({ kind: z.literal('attention'), enabled: z.boolean() }),
  z.strictObject({ kind: z.literal('hide'), key: z.string().min(1).max(100) }),
  z.strictObject({ kind: z.literal('optimize'), id, prompt: clean(2000) }),
]);
export type AutomationDecision = z.infer<typeof automationDecision>;
export const automationChange = z.strictObject({ owner: z.uuid(), change: automationDecision });
