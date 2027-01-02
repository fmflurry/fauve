import { z } from 'zod';
import { computerControlSchema, type ComputerControl } from './computers.js';
import { activityChangedSchema, type ActivityChanged } from './activity.js';
import { botContextSchema, type BotContext } from './context.js';
import { placeSchema } from './places.js';
import type { ChatMessage, ParseResult, ServerEvent } from './protocol.js';
import { stripHiddenText } from './hidden-text.js';

const botChangedSchema = z.object({
  type: z.literal('bot.changed'),
  botId: z.string().min(1).max(200),
});

export type BotChanged = z.infer<typeof botChangedSchema>;

export function parseBotChanged(input: unknown): ParseResult<BotChanged> {
  const result = botChangedSchema.safeParse(input);
  return result.success ? { success: true, data: result.data } : { success: false };
}

const botWorkingSchema = z.object({
  type: z.literal('bot.working'),
  botId: z.string().min(1).max(200),
  working: z.boolean(),
});

export type BotWorking = z.infer<typeof botWorkingSchema>;

export const botTurnKinds = ['chat', 'resume', 'routine', 'ask', 'tag', 'other'] as const;

const receiptLimit = 32;
const receiptSchema = z.object({
  messageId: z.string().min(1).max(200),
  intent: z.string().min(1).max(200).optional(),
});
export type RequestReceipt = z.infer<typeof receiptSchema>;

export function acceptMessage(receipts: RequestReceipt[], message: ChatMessage): RequestReceipt[] {
  if (
    message.role !== 'user' ||
    message.spoken ||
    message.origin === 'routine' ||
    receipts.some((row) => row.messageId === message.id)
  )
    return receipts;
  return [...receipts, { messageId: message.id }].slice(-receiptLimit);
}

export function nextReceipts(receipts: RequestReceipt[], event: ServerEvent): RequestReceipt[] {
  if (event.type === 'chat.ack') return acceptMessage(receipts, event.userMessage);
  if (event.type === 'chat.message') return acceptMessage(receipts, event.message);
  const last = receipts.at(-1);
  if (!last || last.intent || event.type !== 'chat.status' || event.kind !== 'intent')
    return receipts;
  const intent = stripHiddenText(event.status).trim();
  return intent && intent.length <= 200
    ? [...receipts.slice(0, -1), { ...last, intent }]
    : receipts;
}

const botTurnSchema = z.object({
  id: z.string().min(1).max(100),
  kind: z.enum(botTurnKinds),
  label: z.string().min(1).max(200),
  startedAt: z.string().min(1).max(40),
  sessionId: z.string().min(1).max(100).optional(),
  boardId: z.string().min(1).max(100).optional(),
  status: z.string().min(1).max(200).optional(),
  preview: z.string().min(1).max(200).optional(),
  receipts: z.array(receiptSchema).max(receiptLimit).optional(),
});

export type BotTurn = z.infer<typeof botTurnSchema>;
export type BotTurnKind = BotTurn['kind'];

const botTurnListSchema = z.object({
  turns: z.array(botTurnSchema).max(50),
});

export function parseBotTurnList(input: unknown): ParseResult<readonly BotTurn[]> {
  const result = botTurnListSchema.safeParse(input);
  return result.success ? { success: true, data: result.data.turns } : { success: false };
}

const sessionReplySchema = z.object({
  turnId: z.string().min(1).max(100),
  messageId: z.string().min(1).max(200),
  notify: z.boolean(),
});

export type SessionReply = z.infer<typeof sessionReplySchema>;

const botTurnsSchema = z.object({
  reply: sessionReplySchema.optional(),
  approvalId: z.string().min(1).max(200).optional(),
  type: z.literal('bot.turns'),
  botId: z.string().min(1).max(200),
  turns: z.array(botTurnSchema).max(50),
});

export type BotTurnsEvent = {
  readonly type: 'bot.turns';
  readonly reply?: SessionReply;
  readonly approvalId?: string;
  readonly botId: string;
  readonly turns: readonly BotTurn[];
};

const boardChangedSchema = z.object({
  type: z.literal('board.changed'),
  boardId: z.string().min(1).max(200),
});

export type BoardChanged = z.infer<typeof boardChangedSchema>;

const botSessionsSchema = z.object({
  type: z.literal('bot.sessions'),
  botId: z.string().min(1).max(200),
});

export type BotSessionsChanged = z.infer<typeof botSessionsSchema>;

const sketchChangedSchema = z.object({ type: z.literal('sketch.changed') });

export type SketchChanged = z.infer<typeof sketchChangedSchema>;

const channelChangedSchema = z.object({
  type: z.literal('channel.changed'),
  channelId: z.string().min(1).max(200),
});

export type ChannelChanged = z.infer<typeof channelChangedSchema>;
const botContextEventSchema = z.object({
  type: z.literal('bot.context'),
  botId: z.string().min(1).max(200),
  context: botContextSchema,
});

export type BotContextEvent = {
  readonly type: 'bot.context';
  readonly botId: string;
  readonly context: BotContext;
};

const botComputerSchema = z.object({
  type: z.literal('bot.computer'),
  botId: z.string().min(1).max(200),
  control: computerControlSchema,
});

export type BotComputerEvent = {
  readonly type: 'bot.computer';
  readonly botId: string;
  readonly control: ComputerControl;
};

const botShowSchema = z.object({
  type: z.literal('bot.show'),
  botId: z.string().min(1).max(200),
  place: placeSchema,
});

/** A golem opens a part of the app on the client the owner wrote from. */
export type BotShowEvent = z.infer<typeof botShowSchema>;

export const approvalStatuses = ['pending', 'approved', 'denied', 'expired'] as const;
export type ApprovalEventStatus = (typeof approvalStatuses)[number];

const approvalChangedSchema = z.object({
  type: z.literal('approval.changed'),
  botId: z.string().min(1).max(200),
  approvalId: z.uuid(),
  status: z.enum(approvalStatuses),
});

export type ApprovalChanged = z.infer<typeof approvalChangedSchema>;

export type BotStreamEvent =
  | BotChanged
  | BotWorking
  | BotTurnsEvent
  | BoardChanged
  | BotSessionsChanged
  | SketchChanged
  | { type: 'plugins.changed' }
  | { type: 'shopping.changed' }
  | ChannelChanged
  | BotContextEvent
  | BotComputerEvent
  | BotShowEvent
  | ActivityChanged
  | ApprovalChanged;

const botStreamEventSchema = z.discriminatedUnion('type', [
  botChangedSchema,
  botWorkingSchema,
  botTurnsSchema,
  boardChangedSchema,
  botSessionsSchema,
  sketchChangedSchema,
  z.object({ type: z.literal('plugins.changed') }),
  z.object({ type: z.literal('shopping.changed') }),
  channelChangedSchema,
  botContextEventSchema,
  botComputerSchema,
  botShowSchema,
  activityChangedSchema,
  approvalChangedSchema,
]);

export function parseBotStreamEvent(input: unknown): ParseResult<BotStreamEvent> {
  const result = botStreamEventSchema.safeParse(input);
  return result.success ? { success: true, data: result.data } : { success: false };
}
