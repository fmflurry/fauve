import { z } from 'zod';
import {
  agentIdSchema,
  messageAttachmentsSchema,
  messageMaxLength,
  messageReactions,
  ownerFileSchema,
  ownerFilesSchema,
} from './protocol.js';
import { isVisibleLine, isVisibleText, stripHiddenText } from './hidden-text.js';
import { deviceDescriptorSchema, deviceHintSchema } from './device-origin.js';

export const channelStates = ['active', 'stopped', 'archived'] as const;
export type ChannelState = (typeof channelStates)[number];

export const channelMessageRoles = ['owner', 'bearer', 'delegation', 'delegate', 'notice'] as const;
export type ChannelMessageRole = (typeof channelMessageRoles)[number];

export const channelMessageStatuses = ['running', 'done', 'stopped', 'failed'] as const;
export type ChannelMessageStatus = (typeof channelMessageStatuses)[number];

export const channelMessageDeliveries = ['steered', 'queued'] as const;
export type ChannelMessageDelivery = (typeof channelMessageDeliveries)[number];

export const channelWorkerRoles = ['bearer', 'delegate'] as const;
export type ChannelWorkerRole = (typeof channelWorkerRoles)[number];

export const channelTitleMaxLength = 120;
export const channelParticipantsMax = 8;
export const channelsMax = 200;
export const channelMessagesMax = 400;
export const channelMessageMaxLength = messageMaxLength;
export const channelAuthorNameMaxLength = 200;

const line = (max: number) =>
  z
    .string()
    .overwrite(stripHiddenText)
    .trim()
    .min(1)
    .max(max)
    .refine(isVisibleLine, 'hidden character');

const text = (max: number) =>
  z
    .string()
    .overwrite(stripHiddenText)
    .trim()
    .min(1)
    .max(max)
    .refine(isVisibleText, 'hidden character');

const id = z.string().min(1).max(100);
const instant = z.iso.datetime({ offset: true });

const participants = z
  .array(id)
  .max(channelParticipantsMax)
  .refine((list) => new Set(list).size === list.length, 'duplicate participant');

const channelRoutingSchema = z.union([z.literal('queue'), z.strictObject({ steerTo: id })]);
const channelSteeringSchema = z.union([z.literal('auto'), channelRoutingSchema]);
export type ChannelSteering = z.infer<typeof channelSteeringSchema>;

const channelSummarySchema = z.object({
  id,
  title: z.string().min(1).max(channelTitleMaxLength),
  state: z.enum(channelStates),
  bearerId: id.nullable(),
  participants: z.array(id).max(channelParticipantsMax),
  boardId: id.nullable(),
  cardId: id.nullable(),
  project: z.boolean().default(false),
  messageThread: z.boolean().optional(),
  cardTitle: z.string().max(200).nullable(),
  steering: channelSteeringSchema.optional(),
  running: z.boolean(),
  working: z
    .array(z.object({ botId: id, role: z.enum(channelWorkerRoles) }))
    .max(channelMessagesMax)
    .default([]),
  messageCount: z.number().int().min(0),
  createdAt: instant,
  updatedAt: instant,
});

const channelMessageSchema = z.object({
  id,
  channelId: id,
  seq: z.number().int().min(1),
  authorKind: z.enum(['owner', 'golem']),
  botId: id.nullable(),
  authorName: z.string().min(1).max(channelAuthorNameMaxLength),
  role: z.enum(channelMessageRoles),
  text: z.string().max(channelMessageMaxLength),
  attachments: messageAttachmentsSchema.optional(),
  replyToId: id.optional(),
  reactions: z.array(z.enum(messageReactions)).max(messageReactions.length).optional(),
  delivery: z.enum(channelMessageDeliveries).optional(),
  deliveredTo: id.nullable().optional(),
  device: deviceDescriptorSchema.optional(),
  spoken: z.literal(true).optional(),
  status: z.enum(channelMessageStatuses),
  progress: z.object({ turnId: id, startedAt: instant, text: line(200) }).optional(),
  signedOutAgent: agentIdSchema.optional(),
  createdAt: instant,
  updatedAt: instant,
});

const channelSchema = channelSummarySchema.extend({
  messages: z.array(channelMessageSchema).max(channelMessagesMax),
});

const channelListSchema = z.object({ channels: z.array(channelSummarySchema).max(channelsMax) });

const createChannelRequestSchema = z.strictObject({
  title: line(channelTitleMaxLength),
  bearerId: id,
  participants: participants.optional(),
  message: text(channelMessageMaxLength).optional(),
});

const startCardChannelRequestSchema = z.strictObject({
  boardId: id,
  cardId: id,
  participants: participants.optional(),
});

const updateChannelRequestSchema = z
  .strictObject({
    steering: channelSteeringSchema.optional(),
    title: line(channelTitleMaxLength).optional(),
    participants: participants.optional(),
  })
  .refine((patch) => Object.keys(patch).length > 0, 'empty patch');

const postChannelMessageRequestSchema = z
  .strictObject({
    id: z.uuid().optional(),
    text: text(channelMessageMaxLength),
    routing: channelRoutingSchema.optional(),
    attachment: ownerFileSchema.optional(),
    attachments: ownerFilesSchema.optional(),
    replyToId: id.optional(),
    device: deviceHintSchema.optional(),
    spoken: z.literal(true).optional(),
  })
  .refine((value) => value.attachment === undefined || value.attachments === undefined, {
    message: 'Send the file or the list of files, not both',
  });

const updateChannelMessageRequestSchema = z.strictObject({
  reactions: z.array(z.enum(messageReactions)).max(messageReactions.length),
});

const reassignChannelRequestSchema = z.strictObject({ bearerId: id });

const stopChannelRequestSchema = z.strictObject({ golemId: id.optional() });

export type ChannelSummary = z.infer<typeof channelSummarySchema>;
export type ChannelMessage = z.infer<typeof channelMessageSchema>;
export type Channel = z.infer<typeof channelSchema>;
export type ChannelList = z.infer<typeof channelListSchema>;
export const bookmarkChange = z.strictObject({ messageId: id, saved: z.boolean() });
export type BookmarkChange = z.infer<typeof bookmarkChange>;
export const messageBookmarks = z.array(
  z.object({
    messageId: id,
    savedAt: instant.nullable(),
    thread: channelSummarySchema.pick({ id: true, title: true }).nullable(),
  }),
);
export type MessageBookmark = z.infer<typeof messageBookmarks>[number];

export const transferChannelSchema = z.strictObject({
  botId: id,
  source: z.union([
    z.strictObject({ threadFrom: id }),
    z.strictObject({ sessionId: id }),
    z.strictObject({ messageIds: z.array(id).min(1).max(channelMessagesMax) }),
  ]),
  destination: z.union([id, createChannelRequestSchema.omit({ message: true })]),
});
export type TransferChannelRequest = z.infer<typeof transferChannelSchema>;
export type CreateChannelRequest = z.infer<typeof createChannelRequestSchema>;
export type StartCardChannelRequest = z.infer<typeof startCardChannelRequestSchema>;
export type UpdateChannelRequest = z.infer<typeof updateChannelRequestSchema>;
export type PostChannelMessageRequest = z.infer<typeof postChannelMessageRequestSchema>;
export type ReassignChannelRequest = z.infer<typeof reassignChannelRequestSchema>;
export type StopChannelRequest = z.infer<typeof stopChannelRequestSchema>;
export type ChannelRouting = NonNullable<PostChannelMessageRequest['routing']>;
export type ChannelWorker = ChannelSummary['working'][number];
export type UpdateChannelMessageRequest = z.infer<typeof updateChannelMessageRequestSchema>;

export const parseChannel = (value: unknown) => channelSchema.safeParse(value);
export const parseChannelSummary = (value: unknown) => channelSummarySchema.safeParse(value);
export const parseChannelList = (value: unknown) => channelListSchema.safeParse(value);
export const parseChannelMessage = (value: unknown) => channelMessageSchema.safeParse(value);
export const parseCreateChannelRequest = (value: unknown) =>
  createChannelRequestSchema.safeParse(value);
export const parseStartCardChannelRequest = (value: unknown) =>
  startCardChannelRequestSchema.safeParse(value);
export const parseUpdateChannelRequest = (value: unknown) =>
  updateChannelRequestSchema.safeParse(value);
export const parsePostChannelMessageRequest = (value: unknown) =>
  postChannelMessageRequestSchema.safeParse(value);
export const parseUpdateChannelMessageRequest = (value: unknown) =>
  updateChannelMessageRequestSchema.safeParse(value);
export const parseReassignChannelRequest = (value: unknown) =>
  reassignChannelRequestSchema.safeParse(value);
export const parseStopChannelRequest = (value: unknown) =>
  stopChannelRequestSchema.safeParse(value);

export function channelNeedsParticipant(
  channel: Pick<ChannelSummary, 'bearerId' | 'participants'>,
): boolean {
  return channel.bearerId === null && channel.participants.length === 0;
}

export function channelActions(channel: Pick<ChannelSummary, 'state' | 'running' | 'bearerId'>): {
  readonly post: boolean;
  readonly stop: boolean;
  readonly resume: boolean;
  readonly reassign: boolean;
  readonly archive: boolean;
  readonly edit: boolean;
} {
  const open = channel.state !== 'archived';
  const idle = open && !channel.running;
  return {
    post: open && channel.bearerId !== null,
    stop: open && channel.running,
    resume: idle && channel.bearerId !== null,
    reassign: idle,
    archive: open,
    edit: open && channel.bearerId !== null,
  };
}
