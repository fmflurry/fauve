import { z } from 'zod';

const action = { id: z.uuid(), revision: z.int().positive() };
export const followUpCommand = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('enable'), botId: z.uuid(), enabled: z.boolean() }),
  z.strictObject({ kind: z.enum(['done', 'dismiss', 'snooze', 'undo', 'reopen']), ...action }),
  z.strictObject({ kind: z.literal('date'), ...action, due: z.iso.date().nullable() }),
  z.strictObject({
    kind: z.literal('automate'),
    ...action,
    name: z.string().trim().min(1).max(40),
    prompt: z.string().trim().min(1).max(2000),
    schedule: z.string().trim().min(1).max(80),
    quiet: z.boolean(),
  }),
]);
export type FollowUpCommand = z.infer<typeof followUpCommand>;

export const followUpStatus = z.enum([
  'open',
  'waiting',
  'done',
  'dismissed',
  'suggested',
  'automated',
]);
export const followUpView = z.object({
  chats: z.array(z.object({ id: z.string(), name: z.string(), enabled: z.boolean() })),
  today: z.iso.date(),
  items: z.array(
    z.object({
      ...action,
      botId: z.string(),
      title: z.string(),
      original: z.string(),
      status: followUpStatus,
      due: z.iso.date().nullable(),
      snoozedUntil: z.iso.date().nullable(),
      source: z.string(),
      evidence: z.string(),
      previous: z.string().nullable(),
      days: z.int(),
    }),
  ),
});
export type FollowUpView = z.infer<typeof followUpView>;
export type FollowUp = FollowUpView['items'][number];
