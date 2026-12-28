import { z } from 'zod';
import type { ParseResult } from './protocol.js';

export const activityKinds = ['tmux', 'job', 'queued', 'pr', 'cloud', 'agent'] as const;
export type ActivityKind = (typeof activityKinds)[number];

export const activityStates = [
  'detected',
  'running',
  'idle',
  'waiting',
  'ended',
  'unknown',
] as const;
export type ActivityState = (typeof activityStates)[number];

export const activityIdleMs = 60_000;
export const activityEndedKeptMs = 10 * 60_000;
export const activityItemsMax = 200;
export const activityLineMax = 300;
export const tmuxFrameMaxBytes = 64_000;

const text = (max: number) => z.string().max(max);
const isoTime = z.string().min(1).max(40);

const tmuxDetailSchema = z.object({
  turnId: text(100).optional(),
  name: text(200),
  windows: z.number().int().min(0).max(10_000),
  attached: z.boolean(),
  mappedBy: z.enum(['tool-call', 'turn-diff', 'none']),
});

const jobDetailSchema = z.object({
  command: text(400),
  pid: z.number().int().min(0),
  outputTail: text(2_000).nullable(),
  signal: z.number().int().nullable(),
});

const queuedDetailSchema = z.object({
  run: z.enum(['routine', 'watch', 'handoff']),
  position: z.number().int().min(0).max(1_000),
  reason: text(300),
});

const prDetailSchema = z.object({
  number: z.number().int().min(0).nullable(),
  branch: text(300).nullable(),
  url: text(500).nullable(),
  reason: text(300),
  note: text(500).nullable(),
});

export const cloudSessionStatuses = ['finished', 'unknown'] as const;
export type CloudSessionStatus = (typeof cloudSessionStatuses)[number];

export const cloudPrStates = ['open', 'merged', 'closed'] as const;
export type CloudPrState = (typeof cloudPrStates)[number];

export const cloudSessionIdPattern = /^session_[\w-]{6,100}$/;

const cloudDetailSchema = z.object({
  sessionId: z.string().regex(cloudSessionIdPattern),
  repo: text(200).nullable(),
  status: z.enum(['finished', 'unknown']),
  pr: z
    .object({
      number: z.number(),
      url: text(500),
      state: z.enum(['open', 'merged', 'closed']),
      title: text(300),
    })
    .nullable(),
});

export type CloudDetail = z.infer<typeof cloudDetailSchema>;

export const activityItemSchema = z.object({
  id: text(300).min(1),
  kind: z.enum(activityKinds),
  botId: text(200).nullable(),
  label: text(300).min(1),
  state: z.enum(activityStates),
  startedAt: isoTime,
  endedAt: isoTime.nullable(),
  lastOutputAt: isoTime.nullable(),
  exitCode: z.number().int().nullable(),
  lastLine: text(activityLineMax).nullable(),
  tmux: tmuxDetailSchema.optional(),
  job: jobDetailSchema.optional(),
  queued: queuedDetailSchema.optional(),
  pr: prDetailSchema.optional(),
  cloud: cloudDetailSchema.optional(),
});

export type ActivityItem = z.infer<typeof activityItemSchema>;

const activityListSchema = z.object({
  items: z.array(activityItemSchema).max(activityItemsMax),
  at: isoTime,
  tmux: z.boolean(),
});

export type ActivityList = z.infer<typeof activityListSchema>;

export function parseActivityList(input: unknown): ParseResult<ActivityList> {
  const result = activityListSchema.safeParse(input);
  return result.success ? { success: true, data: result.data } : { success: false };
}

export const activityChangedSchema = z.object({
  type: z.literal('activity.changed'),
  golems: z
    .array(z.object({ botId: text(200).min(1), running: z.number().int().min(1).max(10_000) }))
    .max(1_000),
  other: z.number().int().min(0).max(10_000),
});

export type ActivityChanged = z.infer<typeof activityChangedSchema>;

const tmuxFrameSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('frame'),
    text: z.string().max(tmuxFrameMaxBytes),
    at: isoTime,
    truncated: z.boolean(),
  }),
  z.object({ type: z.literal('ended'), at: isoTime }),
]);

export type TmuxFrame = z.infer<typeof tmuxFrameSchema>;

export function parseTmuxFrame(input: unknown): ParseResult<TmuxFrame> {
  const result = tmuxFrameSchema.safeParse(input);
  return result.success ? { success: true, data: result.data } : { success: false };
}

export function activityStateOf(input: {
  readonly startedAt: number;
  readonly lastOutputAt: number | null;
  readonly endedAt: number | null;
  readonly now: number;
}): ActivityState {
  if (input.endedAt !== null) {
    return 'ended';
  }
  const last = input.lastOutputAt;
  if (last === null || last <= input.startedAt) {
    return input.now - input.startedAt < activityIdleMs ? 'detected' : 'idle';
  }
  return input.now - last < activityIdleMs ? 'running' : 'idle';
}

export function activityLive(state: ActivityState): boolean {
  return state === 'detected' || state === 'running' || state === 'idle';
}

export function activityActive(state: ActivityState): boolean {
  return state === 'running';
}

export function tmuxSteerable(state: ActivityState): boolean {
  return state === 'running' || state === 'idle';
}

export const tmuxNamedKeys = [
  'Enter',
  'Escape',
  'Tab',
  'BTab',
  'BSpace',
  'DC',
  'Up',
  'Down',
  'Left',
  'Right',
  'Home',
  'End',
  'PPage',
  'NPage',
  'M-Enter',
] as const;
export type TmuxNamedKey = (typeof tmuxNamedKeys)[number];

export const tmuxTextMax = 1_000;
export const tmuxPasteMax = 20_000;
export const tmuxInputPartsMax = 64;

export function tmuxKeyAllowed(key: string): boolean {
  return (tmuxNamedKeys as readonly string[]).includes(key) || /^C-[a-z]$/.test(key);
}

// eslint-disable-next-line no-control-regex -- rejects ASCII control characters in typed tmux key input
const typedControl = /[\u0000-\u001f\u007f]/;
// eslint-disable-next-line no-control-regex -- rejects control bytes other than tab/newline in pasted tmux input
const pastedControl = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

function makeTmuxInputSchema() {
  const part = z.discriminatedUnion('type', [
    z.object({
      type: z.literal('text'),
      text: z
        .string()
        .min(1)
        .max(tmuxTextMax)
        .refine((value) => !typedControl.test(value)),
    }),
    z.object({
      type: z.literal('paste'),
      text: z
        .string()
        .min(1)
        .max(tmuxPasteMax)
        .refine((value) => !pastedControl.test(value)),
    }),
    z.object({ type: z.literal('key'), key: z.string().max(20).refine(tmuxKeyAllowed) }),
  ]);
  return z.object({ input: z.array(part).min(1).max(tmuxInputPartsMax) }).strict();
}

let tmuxInputSchema: ReturnType<typeof makeTmuxInputSchema> | null = null;

export type TmuxInputPart =
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'paste'; readonly text: string }
  | { readonly type: 'key'; readonly key: string };

export type TmuxInput = { readonly input: TmuxInputPart[] };

export function parseTmuxInput(input: unknown): ParseResult<TmuxInput> {
  tmuxInputSchema ??= makeTmuxInputSchema();
  const result = tmuxInputSchema.safeParse(input);
  return result.success ? { success: true, data: result.data } : { success: false };
}

export function activityExpired(endedAt: number | null, now: number): boolean {
  return endedAt !== null && now - endedAt >= activityEndedKeptMs;
}

export function tmuxAttachCommand(name: string): string {
  const quoted = /^[A-Za-z0-9_.:@%+=,/-]+$/.test(name) ? name : `'${name.replace(/'/g, `'\\''`)}'`;
  return `tmux attach -t ${quoted}`;
}

export const cloudUnknownShownMs = 24 * 60 * 60_000;

export function cloudSessionStatus(
  pr: { readonly state: CloudPrState } | null,
): CloudSessionStatus {
  return pr !== null && pr.state !== 'open' ? 'finished' : 'unknown';
}

export function cloudActivityState(status: CloudSessionStatus): ActivityState {
  return status === 'finished' ? 'ended' : 'unknown';
}
