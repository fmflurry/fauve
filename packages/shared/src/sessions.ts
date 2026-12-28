import { z } from 'zod';
import type { ParseResult } from './protocol.js';

export const sessionStates = ['running', 'waiting', 'idle', 'closed'] as const;
export type SessionState = (typeof sessionStates)[number];

export const sessionTitleMaxLength = 60;
export const sessionIntentMaxLength = 160;
export const sessionProgressMaxLength = 160;
export const sessionQuestionMaxLength = 200;
export const sessionEntityMaxLength = 80;
export const sessionEntitiesMax = 12;
export const sessionNoteMaxLength = 160;
export const sessionNotesPerReply = 3;
export const sessionNotesKept = 40;
export const sessionsOpenMax = 12;
export const sessionsRunningMax = 3;
export const sessionLimitSchema = z.number().int().min(1).max(sessionsOpenMax);
export const sessionDigestMaxLength = 1500;
export const sessionListClosedMax = 20;
export const sessionSearchMax = 20;
export const sessionQueryMaxLength = 200;

const sessionIdSchema = z.uuid();

const golemSessionSchema = z.object({
  id: sessionIdSchema,
  botId: z.uuid(),
  title: z.string().min(1).max(sessionTitleMaxLength),
  intent: z.string().max(sessionIntentMaxLength),
  progress: z.string().max(sessionProgressMaxLength),
  entities: z.array(z.string().min(1).max(sessionEntityMaxLength)).max(sessionEntitiesMax),
  openQuestion: z.string().min(1).max(sessionQuestionMaxLength).nullable(),
  state: z.enum(sessionStates),
  done: z.boolean(),
  createdAt: z.iso.datetime(),
  lastActivityAt: z.iso.datetime(),
  closedAt: z.iso.datetime().nullable(),
  digest: z.string().max(sessionDigestMaxLength).nullable(),
  notes: z.number().int().min(0),
});

export type GolemSession = z.infer<typeof golemSessionSchema>;

const routeTargetSchema = z.union([sessionIdSchema, z.literal('new')]);
export type RouteTarget = z.infer<typeof routeTargetSchema>;

const routeChoiceSchema = z.object({
  messageId: z.uuid(),
  choices: z
    .array(
      z.object({
        to: routeTargetSchema,
        title: z.string().min(1).max(sessionTitleMaxLength),
      }),
    )
    .min(1)
    .max(sessionsOpenMax + 1),
});

export type RouteChoice = z.infer<typeof routeChoiceSchema>;

const sessionListSchema = z.object({
  sessions: z.array(golemSessionSchema).max(sessionsOpenMax + sessionListClosedMax + 10),
  atCapacity: sessionLimitSchema.optional(),
  queued: z
    .array(
      z.discriminatedUnion('reason', [
        z.object({ messageId: z.uuid(), reason: z.literal('capacity'), limit: sessionLimitSchema }),
        z.object({ messageId: z.uuid(), reason: z.literal('busy') }),
      ]),
    )
    .optional(),
  choices: z.array(routeChoiceSchema).max(50).default([]),
});

export type SessionList = z.infer<typeof sessionListSchema>;

export function parseSessionList(input: unknown): ParseResult<SessionList> {
  const result = sessionListSchema.safeParse(input);
  return result.success ? { success: true, data: result.data } : { success: false };
}

export function parseGolemSession(input: unknown): ParseResult<GolemSession> {
  const result = golemSessionSchema.safeParse(input);
  return result.success ? { success: true, data: result.data } : { success: false };
}

const routeMessageRequestSchema = z.strictObject({ to: routeTargetSchema.nullable() });

export function parseRouteMessageRequest(input: unknown): ParseResult<{ to: RouteTarget | null }> {
  const result = routeMessageRequestSchema.safeParse(input);
  return result.success ? { success: true, data: result.data } : { success: false };
}

const updateSessionRequestSchema = z
  .strictObject({
    title: z.string().trim().min(1).max(sessionTitleMaxLength).optional(),
    state: z.enum(['closed', 'open']).optional(),
  })
  .refine((value) => value.title !== undefined || value.state !== undefined);

export type UpdateSessionRequest = z.infer<typeof updateSessionRequestSchema>;

export function parseUpdateSessionRequest(input: unknown): ParseResult<UpdateSessionRequest> {
  const result = updateSessionRequestSchema.safeParse(input);
  return result.success ? { success: true, data: result.data } : { success: false };
}

export const routeModes = ['new', 'resumed', 'steered', 'queued', 'answered'] as const;
export type RouteMode = (typeof routeModes)[number];
export const routeDeciders = ['rule', 'orchestrator', 'owner'] as const;
export type RouteDecider = (typeof routeDeciders)[number];

const sessionCardSchema = z.object({
  progress: z.string().optional(),
  question: z.string().nullable().optional(),
  entities: z.array(z.string()).optional(),
  notes: z.array(z.string()).optional(),
  done: z.boolean().optional(),
});

export type SessionCard = z.infer<typeof sessionCardSchema>;

export function parseSessionCard(input: unknown): ParseResult<SessionCard> {
  const result = sessionCardSchema.safeParse(input);
  return result.success ? { success: true, data: result.data } : { success: false };
}

export function sessionLine(text: string, max: number): string {
  const line = text.replace(/\s+/g, ' ').trim();
  const points = Array.from(line);
  return points.length > max ? `${points.slice(0, max - 1).join('')}…` : line;
}

const labelJoin = /^ ?[·:|—–-] ?/;

export function statusWithoutLabel(status: string, label: string): string {
  const text = status.replace(/\s+/g, ' ').trim();
  const head = label.replace(/\s+/g, ' ').trim();
  const cut = head.endsWith('…') ? head.slice(0, -1).trimEnd() : head;
  if (cut.length === 0) {
    return text;
  }
  let rest: string | null = null;
  if (text.startsWith(head)) {
    rest = text.slice(head.length);
  } else if (cut !== head && text.startsWith(cut)) {
    const join = text.indexOf(' · ', cut.length);
    rest = join === -1 ? null : text.slice(join);
  }
  if (rest === null || !labelJoin.test(rest)) {
    return text;
  }
  const shown = rest.replace(labelJoin, '').trim();
  return shown.length > 0 ? shown : text;
}

export function sessionStateLabel(session: Pick<GolemSession, 'state' | 'done'>): string {
  if (session.state === 'running') {
    return 'working';
  }
  if (session.state === 'waiting') {
    return 'waiting for you';
  }
  if (session.state === 'closed') {
    return 'closed';
  }
  return session.done ? 'done' : 'idle';
}
