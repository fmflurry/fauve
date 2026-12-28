import { z } from 'zod';

export const recapOutcomes = ['waiting', 'failed', 'finished'] as const;
export type RecapOutcome = (typeof recapOutcomes)[number];

export const recapItemsMax = 60;

const recapItemSchema = z.object({
  outcome: z.enum(recapOutcomes),
  source: z.enum(['chat', 'channel', 'routine', 'card', 'approval']),
  id: z.string().min(1),
  placeId: z.string().min(1),
  title: z.string(),
  detail: z.string(),
  count: z.number().int().positive(),
  at: z.string(),
});

const recapSchema = z.object({
  since: z.iso.datetime(),
  items: z.array(recapItemSchema),
  counts: z.object({
    waiting: z.number().int().nonnegative(),
    failed: z.number().int().nonnegative(),
    finished: z.number().int().nonnegative(),
  }),
});

export type RecapItem = z.infer<typeof recapItemSchema>;
export type Recap = z.infer<typeof recapSchema>;

export const parseRecap = (value: unknown) => recapSchema.safeParse(value);
export const parseRecapSince = (value: unknown) => z.iso.datetime().safeParse(value);
