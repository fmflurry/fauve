import { tokenUsageTypes, tokenUsageFilterGolemsMax } from './token-usage.js';
import { callExcerptsSchema, speechSettingsSchema } from './voice.js';
import { z } from 'zod';
import { secretNamePattern } from './secrets.js';
import { contextCompactSchema } from './context.js';
import { pendingDoneFailed } from './sketches.js';
import { stripHiddenText } from './hidden-text.js';
import { describeBotUpdateIssues } from './bot-update-issues.js';
import { notificationGuidanceMaxLength, notificationLevels } from './notifications.js';
import { golemCapabilities, normalizeGolemCapabilities } from './golem-capabilities.js';
import {
  routeDeciders,
  routeModes,
  sessionTitleMaxLength,
  sessionsOpenMax,
  sessionLimitSchema,
  sessionsRunningMax,
} from './sessions.js';
import { browserBackendSchema } from './golem-browser.js';
import { deviceDescriptorSchema, deviceHintSchema } from './device-origin.js';
import { placeSchema } from './places.js';
import type { ComputerControl } from './computers.js';
import {
  auraKinds,
  botNameMaxLength,
  gazeKinds,
  felineKinds,
  earKinds,
  tailKinds,
  coatKinds,
  ruffKinds,
  mascotShapes,
  sigilKinds,
  sproutKinds,
  stoneKinds,
} from './mascot.js';

export { botNameMaxLength, mascotShapes, sproutKinds };
export const protocolVersion = 1;

export const messageMaxLength = 8000;
export const builtPromptMaxLength = 32_000;
export const memoryMaxLength = 8000;

const messageContentSchema = z
  .string()
  .overwrite(stripHiddenText)
  .trim()
  .min(1)
  .max(messageMaxLength);
const actionNameSchema = z
  .string()
  .regex(
    /^(?:[a-z][a-z0-9_]{0,63}|mcp:[A-Za-z0-9][A-Za-z0-9_-]{0,23}\.[A-Za-z][A-Za-z0-9_-]{0,63})$/,
  );
export const argsSummaryMaxLength = 32000;
const argsSummarySchema = z.string().trim().min(1).max(argsSummaryMaxLength);
const riskLevelSchema = z.enum(['low', 'medium', 'high']);
const approvalStatusSchema = z.enum(['pending', 'approved', 'denied', 'expired']);
const approvalDecisionSchema = z.enum(['approve_once', 'deny', 'always_allow']);
const auditKindSchema = z.enum([
  'requested',
  'approved',
  'denied',
  'expired',
  'allowed_by_rule',
  'allowed_autonomous',
]);

export const botGroupMaxLength = 40;
export const botDescriptionMaxLength = 80;

const botGroupSchema = z.string().trim().min(1).max(botGroupMaxLength);
export const botNameSchema = z.string().trim().min(1).max(botNameMaxLength);
const botDescriptionSchema = z.string().trim().min(1).max(botDescriptionMaxLength);
export const agentIdSchema = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/);
const modelIdSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/[\]-]{0,99}$/);
const effortIdSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/);
const notificationLevelSchema = z.enum(notificationLevels);
const botCapabilitiesSchema = z
  .array(z.unknown())
  .transform((values) => normalizeGolemCapabilities(values))
  .catch(() => [...golemCapabilities])
  .default(() => [...golemCapabilities]);
const capabilitiesRequestSchema = z
  .array(z.enum([...golemCapabilities, 'tab']))
  .max(golemCapabilities.length + 1)
  .transform((values) => normalizeGolemCapabilities(values));
const notificationGuidanceSchema = z.string().trim().min(1).max(notificationGuidanceMaxLength);
export const catalogAgentIds = [
  'claude',
  'opencode',
  'codex',
  'antigravity',
  'vibe',
  'grok',
] as const;
export const fallbackAgentIds = catalogAgentIds;
export const providerFallbacksMax = 6;
const fallbackEntryShape = {
  agent: z.enum(fallbackAgentIds),
  model: modelIdSchema.nullable(),
  effort: effortIdSchema.nullable(),
};
const fallbackListRequestSchema = z
  .array(z.strictObject(fallbackEntryShape))
  .max(providerFallbacksMax);
const fallbackListSchema = z
  .array(
    z.object({
      agent: agentIdSchema,
      model: modelIdSchema.nullable().default(null),
      effort: effortIdSchema.nullable().default(null),
    }),
  )
  .max(providerFallbacksMax);
const hiddenInGuidance = /[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Variation_Selector}\u2028\u2029]/gu;
const keptInGuidance: ReadonlySet<string> = new Set(['\t', '\n', '\r', '\uFE0E', '\uFE0F']);
const newGuidanceSchema = notificationGuidanceSchema.refine((value) =>
  Array.from(value.matchAll(hiddenInGuidance)).every((match) => keptInGuidance.has(match[0])),
);

const hexColorSchema = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/)
  .transform((value) => value.toLowerCase());

const sculptSchema = z.object({
  stone: z.enum(stoneKinds),
  sigil: z.enum(sigilKinds),
  gaze: z.enum(gazeKinds),
  aura: z.enum(auraKinds),
});

const botAppearanceShape = {
  species: z.enum(felineKinds).optional(),
  traits: z
    .strictObject({
      ears: z.enum(earKinds).optional(),
      tail: z.enum(tailKinds).optional(),
      coat: z.enum(coatKinds).optional(),
      ruff: z.enum(ruffKinds).optional(),
      accent: hexColorSchema.optional(),
    })
    .optional(),
  shape: z.enum(mascotShapes),
  color: hexColorSchema,
  moss: hexColorSchema,
  eyes: hexColorSchema,
  sprout: z.enum(sproutKinds),
  sculpt: sculptSchema.optional(),
};

export const botAppearanceSchema = z.strictObject(botAppearanceShape);

const botSchema = z.object({
  templateId: z.string().optional(),
  id: z.uuid(),
  name: botNameSchema,
  createdAt: z.iso.datetime(),
  pinned: z.boolean().default(false),
  group: botGroupSchema.nullable().default(null),
  description: botDescriptionSchema.nullable().default(null),
  appearance: z.object(botAppearanceShape).nullable().default(null),
  agent: agentIdSchema.nullable().default(null),
  model: modelIdSchema.nullable().default(null),
  effort: effortIdSchema.nullable().default(null),
  notificationLevel: notificationLevelSchema.catch('full'),
  notificationGuidance: notificationGuidanceSchema.nullable().default(null),
  providerFallback: z.boolean().nullable().default(null),
  providerFallbacks: fallbackListSchema.nullable().default(null),
  orchestration: z.boolean().nullable().default(null),
  contextCompactAt: contextCompactSchema.nullable().catch(null),
  contextAutoCompact: z.boolean().default(true),
  capabilities: botCapabilitiesSchema,
  lastMessage: z.string().min(1).max(80).nullable().default(null),
  unread: z.boolean().default(false),
  lastMessageAt: z.iso.datetime().nullable().default(null),
  position: z.number().int().min(0).default(0),
});

const updateBotRequestSchema = z
  .strictObject({
    name: botNameSchema.optional(),
    pinned: z.boolean().optional(),
    group: botGroupSchema.nullable().optional(),
    description: botDescriptionSchema.nullable().optional(),
    appearance: botAppearanceSchema.nullable().optional(),
    agent: agentIdSchema.nullable().optional(),
    model: modelIdSchema.nullable().optional(),
    effort: effortIdSchema.nullable().optional(),
    notificationLevel: notificationLevelSchema.optional(),
    notificationGuidance: newGuidanceSchema.nullable().optional(),
    providerFallback: z.boolean().nullable().optional(),
    providerFallbacks: fallbackListRequestSchema.nullable().optional(),
    orchestration: z.boolean().nullable().optional(),
    contextCompactAt: contextCompactSchema.nullable().optional(),
    contextAutoCompact: z.boolean().optional(),
    capabilities: capabilitiesRequestSchema.optional(),
    read: z.boolean().optional(),
  })
  .refine(
    (value) =>
      value.name !== undefined ||
      value.pinned !== undefined ||
      value.group !== undefined ||
      value.description !== undefined ||
      value.appearance !== undefined ||
      value.agent !== undefined ||
      value.model !== undefined ||
      value.effort !== undefined ||
      value.notificationLevel !== undefined ||
      value.notificationGuidance !== undefined ||
      value.providerFallback !== undefined ||
      value.providerFallbacks !== undefined ||
      value.orchestration !== undefined ||
      value.contextCompactAt !== undefined ||
      value.contextAutoCompact !== undefined ||
      value.capabilities !== undefined ||
      value.read !== undefined,
    { message: 'empty' },
  );

export const messageReactions = ['👍', '❤️', '😂', '😮', '😢', '🙏', '😠'] as const;
const reactionSchema = z.enum(messageReactions);

function isMessageReaction(value: unknown): value is (typeof messageReactions)[number] {
  return (messageReactions as readonly unknown[]).includes(value);
}

const storedReactionsSchema = z
  .array(z.string())
  .transform((reactions) => reactions.filter(isMessageReaction));

export const attachmentKinds = ['image', 'html', 'file'] as const;
export const attachmentMaxPerMessage = 3;
export const ownerAttachmentMaxPerMessage = 10;
export const attachmentMaxMegabytes = 50;
export const attachmentMaxBytes = attachmentMaxMegabytes * 1024 * 1024;
export const attachmentMaxLabel = `${attachmentMaxMegabytes} MB`;
export const attachmentNameMaxLength = 80;
const attachmentKindSchema = z.enum(attachmentKinds);
const messageAttachmentSchema = z.object({
  id: z.uuid(),
  token: z.string().regex(/^[0-9a-f]{32}$/),
  name: z.string().min(1).max(attachmentNameMaxLength),
  kind: attachmentKindSchema,
  size: z.number().int().min(0).max(attachmentMaxBytes),
});
export const messageAttachmentsSchema = z
  .array(messageAttachmentSchema)
  .min(1)
  .max(ownerAttachmentMaxPerMessage);

export const ownerFileBase64MaxLength = Math.ceil(attachmentMaxBytes / 3) * 4;
export const ownerFileBodyMaxBytes = ownerFileBase64MaxLength + 1024 * 1024;

const videoMimes: Readonly<Record<string, string>> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
};
export function attachmentVideoMime(name: string): string | null {
  const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase();
  return extension === undefined ? null : (videoMimes[extension] ?? null);
}

const audioMimes: Readonly<Record<string, string>> = {
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
};
export function attachmentAudioMime(name: string): string | null {
  const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase();
  return extension === undefined ? null : (audioMimes[extension] ?? null);
}

type AttachmentFileType = { readonly mime: string; readonly inline: boolean };
const attachmentFileTypes: Readonly<Record<string, AttachmentFileType>> = {
  pdf: { mime: 'application/pdf', inline: true },
  txt: { mime: 'text/plain', inline: true },
  log: { mime: 'text/plain', inline: true },
  md: { mime: 'text/markdown', inline: true },
  markdown: { mime: 'text/markdown', inline: true },
  csv: { mime: 'text/csv', inline: true },
  json: { mime: 'application/json', inline: true },
  svg: { mime: 'image/svg+xml', inline: true },
  ...Object.fromEntries(
    Object.entries(videoMimes).map(([extension, mime]) => [extension, { mime, inline: true }]),
  ),
  ...Object.fromEntries(
    Object.entries(audioMimes).map(([extension, mime]) => [extension, { mime, inline: true }]),
  ),
  zip: { mime: 'application/zip', inline: false },
  ics: { mime: 'text/calendar', inline: false },
  rtf: { mime: 'application/rtf', inline: false },
  epub: { mime: 'application/epub+zip', inline: false },
  doc: { mime: 'application/msword', inline: false },
  xls: { mime: 'application/vnd.ms-excel', inline: false },
  ppt: { mime: 'application/vnd.ms-powerpoint', inline: false },
  docx: {
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    inline: false,
  },
  xlsx: {
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    inline: false,
  },
  pptx: {
    mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    inline: false,
  },
  odt: { mime: 'application/vnd.oasis.opendocument.text', inline: false },
  ods: { mime: 'application/vnd.oasis.opendocument.spreadsheet', inline: false },
  odp: { mime: 'application/vnd.oasis.opendocument.presentation', inline: false },
  key: { mime: 'application/vnd.apple.keynote', inline: false },
  pages: { mime: 'application/vnd.apple.pages', inline: false },
  numbers: { mime: 'application/vnd.apple.numbers', inline: false },
};

function nameExtensionOf(name: string): string | undefined {
  return /\.([a-z0-9]{1,10})$/i.exec(name.trim())?.[1]?.toLowerCase();
}

export function attachmentFileMime(name: string): string | null {
  const extension = nameExtensionOf(name);
  return extension === undefined ? null : (attachmentFileTypes[extension]?.mime ?? null);
}

export const attachmentFileMimes: ReadonlySet<string> = new Set(
  Object.values(attachmentFileTypes).map((type) => type.mime),
);

export function attachmentFileInline(mime: string): boolean {
  return Object.values(attachmentFileTypes).some((type) => type.mime === mime && type.inline);
}

export function attachmentFileExtension(mime: string): string | null {
  const type = mime.split(';')[0]?.trim().toLowerCase() ?? '';
  return Object.entries(attachmentFileTypes).find(([, entry]) => entry.mime === type)?.[0] ?? null;
}
const ownerFileNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(attachmentNameMaxLength)
  // eslint-disable-next-line no-control-regex -- strips ASCII control characters from untrusted file names
  .refine((name) => !/[\u0000-\u001f\u007f/\\]/.test(name), 'A file name names no folder')
  .refine((name) => name !== '.' && name !== '..', 'A file name names no folder');
export const ownerFileSchema = z.strictObject({
  name: ownerFileNameSchema,
  mimeType: z
    .string()
    .max(120)
    .regex(/^[\w.+-]+\/[\w.+-]+$/),
  dataBase64: z
    .string()
    .min(1)
    .max(ownerFileBase64MaxLength)
    .regex(/^[A-Za-z0-9+/]+={0,2}$/)
    .refine((data) => data.length % 4 === 0, 'Base64 comes in groups of four')
    .refine((data) => base64Bytes(data) <= attachmentMaxBytes, `At most ${attachmentMaxLabel}`),
});

export const ownerFilesSchema = z
  .array(ownerFileSchema)
  .min(1)
  .max(ownerAttachmentMaxPerMessage)
  .refine(
    (files) =>
      files.reduce((sum, file) => sum + base64Bytes(file.dataBase64), 0) <= attachmentMaxBytes,
    `At most ${attachmentMaxLabel} in all`,
  );

export function base64Bytes(data: string): number {
  const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0;
  return (data.length / 4) * 3 - padding;
}

const chatMessageSchema = z.object({
  id: z.uuid(),
  botId: z.uuid(),
  role: z.enum(['user', 'assistant']),
  content: z.string().min(1),
  createdAt: z.iso.datetime(),
  sourceDeviceId: z.uuid().nullable(),
  screenshotId: z.uuid().nullable(),
  replyToId: z.uuid().nullable().optional(),
  reactions: storedReactionsSchema.optional(),
  attachments: messageAttachmentsSchema.optional(),
  origin: z.enum(['routine']).optional(),
  spoken: z.literal(true).optional(),
  shoppingListId: z.string().min(1).max(100).optional(),
  boardId: z.string().min(1).max(100).optional(),
  sessionId: z.uuid().optional(),
  device: deviceDescriptorSchema.optional(),
});

const updateMessageRequestSchema = z.strictObject({
  reactions: z.array(reactionSchema).max(messageReactions.length),
});

const approvalSchema = z.object({
  id: z.uuid(),
  botId: z.uuid(),
  action: actionNameSchema,
  riskLevel: riskLevelSchema,
  argsSummary: argsSummarySchema,
  status: approvalStatusSchema,
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  decidedAt: z.iso.datetime().nullable(),
});

const allowRuleSchema = z.object({
  id: z.uuid(),
  botId: z.uuid(),
  action: actionNameSchema,
  createdAt: z.iso.datetime(),
});

const workspaceFileSchema = z.object({
  path: z.string().min(1).max(200),
  bytes: z.number().int().nonnegative(),
});

const memoryDocumentSchema = z.object({
  botId: z.uuid(),
  text: z.string().max(memoryMaxLength),
  updatedAt: z.iso.datetime().nullable(),
  readsSharedMemory: z.boolean().optional(),
});

export const skillNamePattern = /^[a-z][a-z0-9_]{0,40}$/;
export const skillBodyMaxLength = 4000;
export const fileTextMaxLength = 15000;

const skillSchema = z.object({
  name: z.string().regex(skillNamePattern),
  body: z.string().min(1),
  learned: z.literal(true).optional(),
  learnedBy: z.uuid().optional(),
  global: z.literal(true).optional(),
  uses: z.number().int().positive().optional(),
  lastUsedAt: z.iso.datetime().optional(),
});

const updateMemoryRequestSchema = z.strictObject({
  text: z.string().max(memoryMaxLength),
  updatedAt: z.iso.datetime().nullable(),
});
const hiddenInLine = /[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Variation_Selector}\u2028\u2029]/u;
const hiddenInText =
  /[\p{Cf}\p{Co}\p{Cn}\p{Variation_Selector}\u2028\u2029]|[^\P{Cc}\n]|\n\s*\n\s*\n| {20}/u;
const visible = (pattern: RegExp) => (value: string) => !pattern.test(value);

const botDraftRoutineSchema = z.strictObject({
  schedule: z.string().trim().min(1).max(80).refine(visible(hiddenInLine)),
  prompt: z.string().trim().min(1).max(2000).refine(visible(hiddenInText)),
});
const routineRequestSchema = botDraftRoutineSchema.extend({
  quiet: z.boolean().optional(),
  once: z.boolean().optional(),
});
export const learnedSkillMaxPerReply = 1;
export const learnedSkillMaxPerBot = 20;
export const learnedSkillBodyMaxLength = 1000;
export const learnedSkillNamePattern = /^[a-z](?:[a-z0-9]|_(?!_)){0,23}$/;
const markerWords = /remember|add\s*mcp|create\s*bot|learn\s*skill|status\s*:/i;
const addressLike = /[a-z][a-z0-9+.-]*:\/\/|\bwww\.|[^\s@]+@[^\s@]+\.[a-z]{2,}/i;
const learnedSkillSchema = z.strictObject({
  name: z.string().regex(skillNamePattern),
  body: z
    .string()
    .trim()
    .min(1)
    .max(learnedSkillBodyMaxLength)
    .refine(visible(hiddenInLine))
    .refine(visible(markerWords))
    .refine(visible(addressLike)),
});

export const mcpServerMaxCount = 10;
const mcpTextSchema = z.string().min(1).max(300).refine(visible(hiddenInLine));
export const reservedMcpServerNames: readonly string[] = [
  'browser',
  'bots',
  'computer',
  'board',
  'plugins',
  'tab',
  'ui',
  'companion',
];
const mcpNameSchema = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,23}$/)
  .refine((name) => !reservedMcpServerNames.includes(name.toLowerCase()));
const botDraftSchema = z.strictObject({
  name: botNameSchema.refine(visible(hiddenInLine)),
  description: botDescriptionSchema.refine(visible(hiddenInLine)),
  instructions: z.string().trim().min(1).max(skillBodyMaxLength).refine(visible(hiddenInText)),
  routine: routineRequestSchema.optional(),
  group: botGroupSchema.refine(visible(hiddenInLine)).optional(),
  capabilities: z
    .array(z.enum(golemCapabilities))
    .max(golemCapabilities.length)
    .refine((values) => new Set(values).size === values.length)
    .optional(),
  servers: z
    .array(mcpNameSchema)
    .max(mcpServerMaxCount)
    .refine((values) => new Set(values).size === values.length)
    .optional(),
  channelIds: z
    .array(z.string().trim().min(1).max(100).refine(visible(hiddenInLine)))
    .max(10)
    .refine((values) => new Set(values).size === values.length)
    .optional(),
});

const askEachToolSchema = z.boolean().optional();
const mcpEnvSchema = z
  .array(
    z.strictObject({
      name: z.string().regex(secretNamePattern),
      value: z
        .string()
        .max(100)
        .regex(/^\{\{[ \t]*secrets\.[A-Za-z_][A-Za-z0-9_]{0,63}[ \t]*\}\}$/),
    }),
  )
  .min(1)
  .max(10)
  .refine(
    (entries) => new Set(entries.map((entry) => entry.name.toUpperCase())).size === entries.length,
  );

export function parseMcpEnv(lines: string): ParseResult<z.infer<typeof mcpEnvSchema>> {
  return accept(
    mcpEnvSchema.safeParse(
      lines
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => {
          const split = line.indexOf('=');
          return {
            name: line.slice(0, split).trim(),
            value: split < 0 ? '' : line.slice(split + 1).trim(),
          };
        }),
    ),
  );
}

const mcpStdioSchema = z.strictObject({
  name: mcpNameSchema,
  askEachTool: askEachToolSchema,
  command: mcpTextSchema,
  env: mcpEnvSchema.optional(),
  args: z.array(mcpTextSchema).max(20).default([]),
});
const mcpUrlSchema = z
  .url({ protocol: /^https?$/ })
  .max(500)
  .refine(visible(hiddenInLine))
  .refine((url) => {
    try {
      const parsed = new URL(url);
      return parsed.username === '' && parsed.password === '';
    } catch {
      return false;
    }
  });
const mcpHeaderSchema = z.strictObject({
  name: z.string().regex(/^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,100}$/),
  value: z
    .string()
    .min(1)
    .max(4000)
    .regex(/^[^\r\n\0]*$/),
});
const mcpRemoteFields = {
  name: mcpNameSchema,
  askEachTool: askEachToolSchema,
  type: z.enum(['http', 'sse']),
  url: mcpUrlSchema,
};
// An OAuth client the owner registered with the server's authorization server, for servers that
// do not let apps register (Google). The secret stays on the host: a view shows only that it is set.
const mcpOAuthClientSchema = z.strictObject({
  clientId: z
    .string()
    .min(1)
    .max(500)
    .regex(/^[\x21-\x7e]+$/),
  clientSecret: z
    .string()
    .min(1)
    .max(500)
    .regex(/^[\x21-\x7e]+$/)
    .optional(),
  scope: z
    .string()
    .trim()
    .min(1)
    .max(2000)
    .regex(/^[\x21-\x7e]+(?: [\x21-\x7e]+)*$/)
    .optional(),
});
const mcpRemoteSchema = z.strictObject({
  ...mcpRemoteFields,
  headers: z.array(mcpHeaderSchema).max(10).default([]),
  oauthClient: mcpOAuthClientSchema.optional(),
});
const mcpRemoteBridge = /^mcp-remote(@[\w.-]+)?$/;
function bridgedUrl(command: string, args: readonly string[]): string | null {
  const rest =
    command === 'mcp-remote'
      ? args
      : command === 'npx' || command === 'bunx'
        ? args.slice(args[0] === '-y' || args[0] === '--yes' ? 1 : 0)
        : null;
  if (rest?.length !== (command === 'mcp-remote' ? 1 : 2)) {
    return null;
  }
  const url = rest.at(-1) ?? '';
  const bridge = command === 'mcp-remote' || mcpRemoteBridge.test(rest[0] ?? '');
  return bridge && url.startsWith('https://') && mcpUrlSchema.safeParse(url).success ? url : null;
}
const mcpServerSchema = z
  .union([mcpStdioSchema, mcpRemoteSchema])
  .refine(
    (server) =>
      !('command' in server) || !server.env || bridgedUrl(server.command, server.args) === null,
  )
  .transform((server): z.infer<typeof mcpStdioSchema> | z.infer<typeof mcpRemoteSchema> => {
    const url = 'command' in server ? bridgedUrl(server.command, server.args) : null;
    if (url === null) {
      return server;
    }
    return {
      name: server.name,
      ...(server.askEachTool === undefined ? {} : { askEachTool: server.askEachTool }),
      type: new URL(url).pathname.replace(/\/$/, '').endsWith('/sse') ? 'sse' : 'http',
      url,
      headers: [],
    };
  });

const skillNamesSchema = z.array(z.string().regex(skillNamePattern)).min(1).max(10);
const workspacePathSchema = z.string().trim().min(1).max(200).refine(visible(hiddenInLine));
const botUpdateSchema = z
  .strictObject({
    bot: z.string().trim().min(1).max(botNameMaxLength).refine(visible(hiddenInLine)),
    name: botNameSchema.refine(visible(hiddenInLine)).optional(),
    description: botDescriptionSchema.refine(visible(hiddenInLine)).optional(),
    instructions: botDraftSchema.shape.instructions.optional(),
    agent: agentIdSchema.nullable().optional(),
    model: modelIdSchema.nullable().optional(),
    effort: effortIdSchema.nullable().optional(),
    enableSkills: skillNamesSchema.optional(),
    disableSkills: skillNamesSchema.optional(),
    remember: z.string().trim().min(1).max(300).refine(visible(hiddenInLine)).optional(),
    addMcp: mcpServerSchema.optional(),
    removeMcp: z.array(mcpNameSchema).min(1).max(mcpServerMaxCount).optional(),
    addRoutine: routineRequestSchema.optional(),
    removeRoutines: z.array(z.uuid()).min(1).max(10).optional(),
    writeFile: z
      .strictObject({
        path: workspacePathSchema,
        content: z.string().min(1).max(fileTextMaxLength).refine(visible(hiddenInText)),
      })
      .optional(),
    deleteFiles: z.array(workspacePathSchema).min(1).max(10).optional(),
    closeBrowser: z.literal(true).optional(),
  })
  .refine((update) => Object.keys(update).length > 1);
const mcpServerViewSchema = z.union([
  mcpStdioSchema,
  z.strictObject({
    ...mcpRemoteFields,
    headerNames: z.array(z.string()).max(10).default([]),
    oauthClient: z
      .strictObject({
        clientId: z.string().max(500),
        hasSecret: z.boolean(),
        scope: z.string().max(2000).nullable(),
      })
      .nullable()
      .default(null),
    signedIn: z.boolean().default(false),
    signInError: z.string().max(200).nullable().default(null),
  }),
]);
const httpsUrlSchema = z.url({ protocol: /^https$/ }).max(2000);
const mcpSignInStartSchema = z.discriminatedUnion('mode', [
  z.strictObject({
    mode: z.literal('device'),
    userCode: z.string().min(1).max(100).refine(visible(hiddenInLine)),
    verificationUri: httpsUrlSchema,
    verificationUriComplete: httpsUrlSchema.nullable(),
    expiresIn: z.number().int().positive(),
  }),
  z.strictObject({ mode: z.literal('browser'), authorizationUrl: httpsUrlSchema }),
]);
const mcpSignInRequestSchema = z.strictObject({
  gatewayUrl: z
    .url({ protocol: /^https?$/ })
    .max(500)
    .optional(),
  redirectUri: z
    .url({ protocol: /^https?$/ })
    .max(500)
    .refine(
      (value) =>
        value.startsWith('https:') ||
        (URL.canParse(value) &&
          ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(value).hostname)),
    )
    .optional(),
});
const mcpSignInCompleteSchema = z.strictObject({
  state: z.string().min(1).max(200),
  code: z.string().min(1).max(2000).optional(),
  error: z
    .string()
    .regex(/^[a-z_]{1,64}$/)
    .optional(),
});
const mcpServerFlagSchema = z.strictObject({ askEachTool: z.boolean() });
const mcpServerListSchema = z.object({ servers: z.array(mcpServerViewSchema) });
export const sharedMcpScope = 'shared';
const sharedMcpToggleSchema = z.strictObject({ enabled: z.boolean() });
const sharedMcpAccessSchema = z.object({
  servers: z.array(z.object({ name: z.string(), enabled: z.boolean() })),
});

const sectionNameSchema = botGroupSchema.refine(visible(hiddenInLine));
const layoutIdsSchema = z.array(z.uuid()).max(500);
const botLayoutRequestSchema = z
  .strictObject({
    pinned: layoutIdsSchema,
    ungrouped: layoutIdsSchema,
    sections: z.array(z.strictObject({ name: sectionNameSchema, botIds: layoutIdsSchema })).max(50),
    renames: z
      .array(z.strictObject({ from: botGroupSchema, to: sectionNameSchema }))
      .max(50)
      .optional(),
  })
  .refine((layout) => {
    const names = layout.sections.map((section) => section.name.toLowerCase());
    const ids = [
      ...layout.pinned,
      ...layout.ungrouped,
      ...layout.sections.flatMap((section) => section.botIds),
    ];
    return new Set(names).size === names.length && new Set(ids).size === ids.length;
  });
const sectionListSchema = z.object({ sections: z.array(botGroupSchema).max(500) });

export const doctorGolemId = 'd0c70601-6013-4b07-8000-000000000001';

export const tabPilotId = '7ab9170e-7ab9-4170-8000-000000000002';

const saveSkillRequestSchema = z.strictObject({
  body: z.string().trim().min(1).max(skillBodyMaxLength),
});
const setSkillGlobalRequestSchema = z.strictObject({ global: z.boolean() });
const writeFileRequestSchema = z.strictObject({ text: z.string().max(fileTextMaxLength) });
const fileTextSchema = z.object({
  path: z.string().min(1).max(200),
  text: z.string().max(fileTextMaxLength),
});

const mcpToolSchema = z.object({
  server: z.string().min(1).max(80),
  name: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/),
  description: z.string().max(300),
});

const hostMcpNameSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,23}$/);
const hostMcpTokenEnvSchema = z.string().regex(/^FAUVE_MCP_TOKEN_[A-Z0-9_]{1,32}$/);
const noControlChar = (value: string): boolean => {
  for (const char of value) {
    const code = char.charCodeAt(0);
    if (code <= 31 || code === 127) {
      return false;
    }
  }
  return true;
};
const hostMcpHttpServerSchema = z.strictObject({
  name: hostMcpNameSchema,
  transport: z.literal('http'),
  url: z.string().min(1).max(300).refine(noControlChar),
  tokenEnv: hostMcpTokenEnvSchema.nullable().optional(),
});
const hostMcpStdioServerSchema = z.strictObject({
  name: hostMcpNameSchema,
  transport: z.literal('stdio'),
  command: z.string().min(1).max(200).refine(noControlChar),
  args: z.array(z.string().min(1).max(300).refine(noControlChar)).max(20).default([]),
});
const hostMcpServerSchema = z.discriminatedUnion('transport', [
  hostMcpStdioServerSchema,
  hostMcpHttpServerSchema,
]);
const hostMcpSaveSchema = z.strictObject({
  servers: z.array(hostMcpHttpServerSchema).max(mcpServerMaxCount),
});
const hostMcpStatusSchema = z.object({
  name: hostMcpNameSchema,
  transport: z.enum(['stdio', 'http']),
  target: z.string().max(300),
  state: z.enum(['up', 'down']),
  detail: z.string().max(80),
  source: z.enum(['env', 'settings']),
  tokenEnv: hostMcpTokenEnvSchema.nullable(),
});
const hostMcpStatusListSchema = z.object({
  servers: z.array(hostMcpStatusSchema).max(mcpServerMaxCount),
});

export const browserFrameUrlMaxLength = 4000;

export const browserTabTitleMaxLength = 200;

export const browserTabMaxCount = 20;

const browserStatusSchema = z.object({
  botId: z.uuid(),
  phase: z.enum(['closed', 'running', 'taken_over', 'signing_in']),
  profilePath: z.string().min(1),
  lastUrl: z.string().max(browserFrameUrlMaxLength).nullable().catch(null),
});

const browserTabSchema = z.object({
  id: z.string().min(1).max(40),
  title: z.string().max(browserTabTitleMaxLength).catch(''),
  url: z.string().max(browserFrameUrlMaxLength).catch(''),
});

const browserTabsSchema = z.object({
  type: z.literal('browser.tabs'),
  tabs: z.array(browserTabSchema).max(browserTabMaxCount),
  activeId: z.string().min(1).max(40).nullable(),
});

export const browserKeys = [
  'Enter',
  'Tab',
  'Shift+Tab',
  'Backspace',
  'Delete',
  'Escape',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'PageUp',
  'PageDown',
] as const;

const viewportFraction = z.number().min(0).max(1);
const wheelDelta = z.number().int().min(-2000).max(2000);
export const browserViewportLimits = {
  minWidth: 320,
  minHeight: 240,
  maxWidth: 2560,
  maxHeight: 1600,
} as const;
const viewportWidth = z
  .number()
  .int()
  .min(browserViewportLimits.minWidth)
  .max(browserViewportLimits.maxWidth);
const viewportHeight = z
  .number()
  .int()
  .min(browserViewportLimits.minHeight)
  .max(browserViewportLimits.maxHeight);

const inputTabId = z.string().min(1).max(40).optional();

export const browserPasteMaxLength = 8_000;
const pasteText = z
  .string()
  .min(1)
  .max(browserPasteMaxLength)
  .regex(/^(?:[^\p{Cc}]|[\t\n])+$/u);

const browserInputSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('click'),
    x: viewportFraction,
    y: viewportFraction,
    tabId: inputTabId,
  }),
  z.strictObject({ kind: z.literal('key'), key: z.enum(browserKeys), tabId: inputTabId }),
  z.strictObject({ kind: z.literal('back'), tabId: inputTabId }),
  z.strictObject({ kind: z.literal('forward'), tabId: inputTabId }),
  z.strictObject({ kind: z.literal('reload'), tabId: inputTabId }),
  z.strictObject({ kind: z.literal('viewport'), width: viewportWidth, height: viewportHeight }),
  z.strictObject({
    kind: z.literal('text'),
    text: z
      .string()
      .min(1)
      .max(500)
      .regex(/^\P{Cc}+$/u),
    tabId: inputTabId,
  }),
  z.strictObject({ kind: z.literal('paste'), text: pasteText, tabId: inputTabId }),
  z.strictObject({
    kind: z.literal('scroll'),
    x: viewportFraction,
    y: viewportFraction,
    dx: wheelDelta,
    dy: wheelDelta,
    tabId: inputTabId,
  }),
  z.strictObject({
    kind: z.literal('navigate'),
    url: z.string().min(1).max(2000),
    tabId: inputTabId,
  }),
  z.strictObject({ kind: z.literal('tab-open'), url: z.string().min(1).max(2000).optional() }),
  z.strictObject({ kind: z.literal('tab-select'), tabId: z.string().min(1).max(40) }),
  z.strictObject({ kind: z.literal('tab-close'), tabId: z.string().min(1).max(40) }),
]);

const browserCopyRequestSchema = z.strictObject({
  cut: z.boolean().optional(),
  tabId: inputTabId,
});

export const browserCopyMaxLength = 100_000;
const browserCopyResultSchema = z.strictObject({
  text: z.string().max(browserCopyMaxLength),
  truncated: z.boolean(),
});

const browserOpenRequestSchema = z.strictObject({ url: z.string().min(1).max(2000).optional() });

const browserFrameSchema = z.object({
  type: z.literal('browser.frame'),
  jpeg: z.base64().max(4_000_000),
  url: z.string().max(browserFrameUrlMaxLength).optional().catch(undefined),
  tabId: z.string().min(1).max(40).optional().catch(undefined),
});

const routineSchema = z.object({
  id: z.uuid(),
  botId: z.uuid(),
  name: z.string().trim().min(1).max(40),
  kind: z.enum(['cron', 'webhook']),
  schedule: z.string().min(1).max(80).nullable(),
  prompt: z.string().min(1).max(2000),
  quiet: z.boolean(),
  once: z.boolean().optional(),
  hookPath: z.string().min(1).max(80).nullable(),
  signed: z.boolean().optional(),
  createdAt: z.iso.datetime(),
  nextRunAt: z.iso.datetime().nullable(),
});

export const hookSecretPattern = /^[\x21-\x7e]{24,256}$/;
const hookSecretSchema = z.string().regex(hookSecretPattern);

export const hookSignatureHeaders = {
  timestamp: 'x-fauve-timestamp',
  deliveryId: 'x-fauve-delivery-id',
  signature: 'x-fauve-signature',
} as const;

const createRoutineRequestSchema = z.strictObject({
  name: z.string().trim().min(1).max(40),
  kind: z.enum(['cron', 'webhook']),
  schedule: z.string().trim().min(1).max(80).optional(),
  prompt: z.string().trim().min(1).max(2000),
  quiet: z.boolean().optional(),
  secret: hookSecretSchema.optional(),
});

const createdRoutineSchema = routineSchema.extend({ secret: hookSecretSchema.optional() });

const rotateHookSecretRequestSchema = z.strictObject({ secret: hookSecretSchema.optional() });
const hookSecretIssuedSchema = z.object({ secret: hookSecretSchema });

const updateRoutineRequestSchema = z
  .strictObject({
    name: z.string().trim().min(1).max(40).optional(),
    schedule: z.string().trim().min(1).max(80).optional(),
    prompt: z.string().trim().min(1).max(2000).optional(),
    quiet: z.boolean().optional(),
  })
  .refine((patch) => Object.keys(patch).length > 0, { message: 'Nothing to change' });

const routineRunResultSchema = z.enum(['kept', 'quiet', 'failed']);

const routineRunSchema = z.object({
  id: z.uuid(),
  routineId: z.uuid(),
  startedAt: z.iso.datetime(),
  finishedAt: z.iso.datetime(),
  result: routineRunResultSchema,
  output: z.string().max(messageMaxLength),
});

const hookAcceptedSchema = z.object({
  ok: z.literal(true),
  accepted: z.literal(true),
  runId: z.uuid(),
});

const hookRunSchema = z.object({
  id: z.uuid(),
  routineId: z.uuid(),
  status: z.enum(['running', 'kept', 'quiet', 'failed']),
  startedAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().nullable(),
  output: z.string().max(messageMaxLength),
});

const routineViewSchema = routineSchema.extend({ runs: z.array(routineRunSchema) });

const devicePlatformSchema = z.enum(['host', 'darwin', 'linux', 'ios']);
const pairedPlatformSchema = z.enum(['darwin', 'linux', 'ios']);

const deviceSchema = z.object({
  id: z.uuid(),
  name: z.string().trim().min(1).max(40),
  platform: devicePlatformSchema,
  role: z.enum(['node', 'phone']),
  createdAt: z.iso.datetime(),
  revokedAt: z.iso.datetime().nullable(),
  lastSeenAt: z.iso.datetime().nullable(),
});

const createPairingRequestSchema = z.strictObject({
  name: z.string().trim().min(1).max(40),
  platform: pairedPlatformSchema,
});

const pairingCodeSchema = z.object({
  id: z.uuid().optional(),
  code: z.string().regex(/^[A-Z2-9]{8}$/),
  expiresAt: z.iso.datetime(),
  name: z.string().trim().min(1).max(40),
  platform: pairedPlatformSchema,
});

const base64Url = (max: number) =>
  z
    .string()
    .regex(/^[A-Za-z0-9_-]+=*$/)
    .max(max);
const pushSubscriptionRequestSchema = z.object({
  endpoint: z.url().max(1024),
  keys: z.object({ p256dh: base64Url(128), auth: base64Url(64) }),
});
const pushPublicKeySchema = z.object({ publicKey: base64Url(128) });

const redeemPairingRequestSchema = z.strictObject({
  code: z.string().regex(/^[A-Z2-9]{8}$/),
});

const deviceSessionSchema = z.object({
  device: deviceSchema,
  token: z.string().regex(/^[a-f0-9]{64}$/),
});

const tailscaleStatusSchema = z.object({
  mode: z.enum(['off', 'mock', 'serve']),
  hostname: z.string().min(1).max(120).nullable(),
  url: z.string().min(1).max(200).nullable(),
  command: z.string().min(1).max(80),
});

const localCommandSchema = z.object({
  id: z.uuid(),
  deviceId: z.uuid(),
  botId: z.uuid(),
  content: z.string().min(1).max(messageMaxLength),
  status: pendingDoneFailed,
  result: z.string().max(2000).nullable(),
  createdAt: z.iso.datetime(),
});

const completeLocalCommandRequestSchema = z.strictObject({
  result: z.string().trim().min(1).max(2000),
  screenshotPng: z.string().min(1).max(8_000_000).optional(),
});

const approvalAuditSchema = z.object({
  id: z.uuid(),
  approvalId: z.uuid(),
  botId: z.uuid(),
  kind: auditKindSchema,
  detail: argsSummarySchema,
  createdAt: z.iso.datetime(),
});

export const usageGolemIdsSchema = z.array(z.uuid()).max(tokenUsageFilterGolemsMax);

// Only these device preferences can cross a chat stream. Never serialize a connection record.
export const preferenceReplySchema = z.discriminatedUnion('area', [
  z.strictObject({
    area: z.literal('general'),
    data: z.strictObject({
      theme: z.string().regex(/^[a-z0-9-]{1,40}$/),
      interfaceSize: z.union([z.literal(90), z.literal(100), z.literal(110), z.literal(125)]),
      sendShortcut: z.enum(['enter', 'mod-enter']),
      showTimes: z.boolean(),
      codeLines: z.enum(['wrap', 'scroll']),
      imageSize: z.enum(['small', 'full', 'hidden']),
      discreetGolems: z.boolean(),
      vimKeys: z.boolean(),
      mailApp: z.enum(['outlook', 'apple-mail', 'web']),
      automaticUpdates: z.boolean().nullable(),
    }),
  }),
  z.strictObject({
    area: z.literal('companion'),
    data: z.strictObject({ entry: z.enum(['companion', 'workshop']) }),
  }),
  z.strictObject({
    area: z.literal('servers'),
    data: z.strictObject({
      alias: z
        .string()
        .regex(/^[\p{L}\p{N} _-]{1,40}$/u)
        .nullable(),
    }),
  }),
  z.strictObject({
    area: z.literal('usage'),
    data: z.strictObject({
      type: z.enum(tokenUsageTypes),
      golems: usageGolemIdsSchema,
      timeZone: z.string().min(1).max(80),
    }),
  }),
]);
export type PreferenceReply = z.infer<typeof preferenceReplySchema>;
export type PreferenceArea = PreferenceReply['area'];

const serverEventSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('chat.preferences'),
    requestId: z.string().min(1),
    nonce: z.uuid(),
    area: z.enum(['general', 'companion', 'servers', 'usage']),
  }),
  z.object({
    type: z.literal('chat.ack'),
    requestId: z.string().min(1),
    userMessage: chatMessageSchema,
  }),
  z.object({
    type: z.literal('chat.delta'),
    requestId: z.string().min(1),
    delta: z.string(),
  }),
  z.object({
    type: z.literal('chat.status'),
    requestId: z.string().min(1),
    status: z.string().min(1).max(200),
    kind: z.enum(['intent', 'tool', 'reasoning']).optional(),
  }),
  z.object({
    type: z.literal('chat.done'),
    requestId: z.string().min(1),
    assistantMessage: chatMessageSchema,
    notify: z.boolean().optional(),
    waitingFor: z.string().min(1).optional(),
    taskStatus: z
      .object({ status: z.enum(['done', 'failed']), reason: z.string().max(300).nullable() })
      .optional(),
  }),
  z.object({
    type: z.literal('chat.message'),
    requestId: z.string().min(1),
    message: chatMessageSchema,
  }),
  z.object({
    type: z.literal('chat.error'),
    requestId: z.string().min(1),
    message: z.string().min(1),
    agent: z.string().min(1).optional(),
  }),
  z.object({
    type: z.literal('approval.required'),
    requestId: z.string().min(1),
    approval: approvalSchema,
  }),
  z.object({
    type: z.literal('approval.settled'),
    requestId: z.string().min(1),
    approvalId: z.uuid(),
    botId: z.uuid(),
    status: z.enum(['approved', 'denied', 'expired']),
    decidedAt: z.iso.datetime(),
  }),
  z.object({
    type: z.literal('chat.routed'),
    requestId: z.string().min(1),
    sessionId: z.uuid().nullable(),
    title: z.string().max(sessionTitleMaxLength),
    mode: z.enum(routeModes),
    by: z.enum(routeDeciders),
    ack: z.string().max(200).optional(),
  }),
  z.object({
    type: z.literal('chat.route_choice'),
    requestId: z.string().min(1),
    messageId: z.uuid(),
    choices: z
      .array(
        z.object({
          to: z.union([z.uuid(), z.literal('new')]),
          title: z.string().min(1).max(sessionTitleMaxLength),
        }),
      )
      .min(1)
      .max(sessionsOpenMax + 1),
    ack: z.string().max(200).optional(),
  }),
]);

const createBotRequestSchema = z.strictObject({
  template: z
    .strictObject({ id: z.string().min(1).max(40), routine: z.boolean().optional() })
    .optional(),
  name: botNameSchema,
  description: botDescriptionSchema.optional(),
  contextCompactAt: contextCompactSchema.nullable().optional(),
  contextAutoCompact: z.boolean().optional(),
});

const agentListSchema = z.object({
  agents: z.array(
    z.object({
      id: agentIdSchema,
      label: z.string().min(1).max(80),
      installed: z.boolean(),
      installHint: z.string().min(1).max(200).nullable(),
      installable: z.boolean().optional(),
      installMethod: z.enum(['npm', 'uv-tool', 'script']).optional(),
    }),
  ),
});

export const agentVersionPattern = /^\d+\.\d+\.\d+[0-9A-Za-z.+-]{0,40}$/;
const agentVersionSchema = z.string().regex(agentVersionPattern);
const agentVersionListSchema = z.object({
  versions: z.array(
    z.object({
      id: agentIdSchema,
      version: agentVersionSchema.nullable(),
      latest: agentVersionSchema.nullable(),
    }),
  ),
});

const agentSignInListSchema = z.object({
  signIns: z.array(
    z.object({
      id: agentIdSchema,
      label: z.string().min(1).max(80),
      signedIn: z.boolean(),
      keyUrl: httpsUrlSchema,
    }),
  ),
});

export const appleAppsServerName = 'apple-apps';

const macAutomationAccessSchema = z.object({
  apps: z.array(
    z.object({
      app: z.string().min(1).max(40),
      access: z.enum(['granted', 'denied', 'failed']),
    }),
  ),
});

const appleAppsStatusSchema = z.object({
  connected: z.boolean(),
  macHost: z.boolean(),
  hostDevice: z.boolean(),
  access: macAutomationAccessSchema.nullable(),
  lastCheckedAt: z.string().nullable(),
});

const agentSignInRequestSchema = z.strictObject({
  key: z
    .string()
    .min(8)
    .max(512)
    .regex(/^[\x21-\x7e]+$/),
});

const modelListSchema = z.object({
  provider: z.string().min(1).max(40),
  models: z.array(
    z.object({
      id: modelIdSchema,
      label: z.string().min(1).max(80),
      description: z.string().max(200).optional(),
    }),
  ),
  defaultId: modelIdSchema.nullable(),
  efforts: z.array(z.object({ id: effortIdSchema, label: z.string().min(1).max(80) })).default([]),
  defaultEffort: effortIdSchema.nullable().default(null),
});

export const providerUsageWindowIds = ['5h', 'week', 'month'] as const;

const providerUsageWindowSchema = z.object({
  id: z.enum(providerUsageWindowIds),
  usedPercent: z.number().min(0).max(100),
  resetsAt: z.iso.datetime().nullable().default(null),
});

const providerUsageWindows = z.array(providerUsageWindowSchema).max(providerUsageWindowIds.length);
const providerUsageSchema = z.object({
  id: agentIdSchema,
  label: z.string().min(1).max(80),
  state: z.enum(['ok', 'signed-out', 'unavailable']),
  windows: providerUsageWindows,
  // Some plans have separate allowances for each family of models.
  groups: z
    .array(z.object({ label: z.string().min(1).max(80), windows: providerUsageWindows }))
    .max(16)
    .optional(),
  message: z.string().min(1).max(160).nullable().default(null),
  canSignIn: z.boolean().default(false),
  signedIn: z.boolean().optional(),
});

export const agentSignedOutCode = 'agent_signed_out';

const agentLoginSchema = z.object({
  url: httpsUrlSchema,
  needsCode: z.boolean().default(true),
  userCode: z
    .string()
    .regex(/^[A-Za-z0-9-]{1,100}$/)
    .optional(),
});
const agentLoginCodeRequestSchema = z.strictObject({
  code: z
    .string()
    .min(8)
    .max(2048)
    .regex(/^[\x21-\x7e]+$/),
});

const providerUsageListSchema = z.object({
  providers: z.array(providerUsageSchema),
});

export const hostUpdateStates = [
  'idle',
  'fetching',
  'installing',
  'building',
  'restarting',
  'done',
  'failed',
] as const;

const hostUpdateStatusSchema = z.object({
  supported: z.boolean(),
  state: z.enum(hostUpdateStates),
  step: z.string().max(240).nullable().default(null),
  error: z.string().max(400).nullable().default(null),
  recovery: z.string().max(500).optional(),
  detail: z.string().max(600).optional(),
  stashSha: z
    .string()
    .regex(/^[a-f0-9]{40}$/)
    .optional(),
  fromSha: z.string().max(40).nullable().default(null),
  toSha: z.string().max(40).nullable().default(null),
  startedAt: z.iso.datetime().nullable().default(null),
  finishedAt: z.iso.datetime().nullable().default(null),
});

export const approvalTimeoutMinMs = 5_000;
export const approvalTimeoutMaxMs = 24 * 60 * 60 * 1000;
const serverNameSchema = z.string().trim().min(1).max(botNameMaxLength);
const preferredNameSchema = serverNameSchema.refine(visible(hiddenInLine)).nullable().optional();

export const companionMannerMaxLength = 280;
export const companionMannerSchema = z
  .string()
  .trim()
  .min(1)
  .max(companionMannerMaxLength)
  .refine(visible(hiddenInLine));

const approvalTimeoutSchema = z.number().int().min(approvalTimeoutMinMs).max(approvalTimeoutMaxMs);

export const serverIconMaxLength = 48_000;
export const serverIconPattern = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
const serverIconSchema = z.string().max(serverIconMaxLength).regex(serverIconPattern);

export const defaultAgents = catalogAgentIds;
const defaultAgentSchema = z.enum(defaultAgents);

export const usageRetentionDefaultDays = 90;
export const usageRetentionMinDays = 90;
export const usageRetentionMaxDays = 3650;
const usageRetentionSchema = z.number().int().min(usageRetentionMinDays).max(usageRetentionMaxDays);

const serverSettingsSchema = z.object({
  name: serverNameSchema.nullable(),
  preferredName: preferredNameSchema,
  speech: speechSettingsSchema.optional(),
  defaultModel: modelIdSchema.nullable(),
  defaultEffort: effortIdSchema.nullable().default(null),
  routineModel: modelIdSchema.nullable().default(null),
  approvalTimeoutMs: approvalTimeoutSchema,
  scheduler: z.boolean(),
  autonomous: z.boolean().default(false),
  defaultAgent: defaultAgentSchema.nullable().default(null),
  icon: serverIconSchema.nullable().default(null),
  providerFallback: z.boolean().default(false),
  providerFallbacks: fallbackListSchema.nullable().default(null),
  orchestration: z.boolean().default(false),
  sessionsRunningMax: sessionLimitSchema.default(sessionsRunningMax),
  orchestratorModel: modelIdSchema.nullable().default(null),
  browserBackend: browserBackendSchema.default('playwright'),
  usageRetentionDays: usageRetentionSchema.default(usageRetentionDefaultDays),
  companionId: z.uuid().nullable().default(null),
  companionManner: companionMannerSchema.nullable().default(null),
});

const updateServerSettingsRequestSchema = z
  .strictObject({
    speech: speechSettingsSchema.optional(),
    preferredName: preferredNameSchema,
    name: serverNameSchema.refine(visible(hiddenInLine)).nullable().optional(),
    defaultModel: modelIdSchema.nullable().optional(),
    defaultEffort: effortIdSchema.nullable().optional(),
    routineModel: modelIdSchema.nullable().optional(),
    approvalTimeoutMs: approvalTimeoutSchema.nullable().optional(),
    scheduler: z.boolean().nullable().optional(),
    autonomous: z.boolean().nullable().optional(),
    defaultAgent: defaultAgentSchema.nullable().optional(),
    icon: serverIconSchema.nullable().optional(),
    providerFallback: z.boolean().nullable().optional(),
    providerFallbacks: fallbackListRequestSchema.nullable().optional(),
    orchestration: z.boolean().nullable().optional(),
    sessionsRunningMax: sessionLimitSchema.nullable().optional(),
    orchestratorModel: modelIdSchema.nullable().optional(),
    browserBackend: browserBackendSchema.nullable().optional(),
    usageRetentionDays: usageRetentionSchema.nullable().optional(),
    companionId: z.uuid().nullable().optional(),
    companionManner: companionMannerSchema.nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0);

const sendMessageRequestSchema = z
  .strictObject({
    content: messageContentSchema,
    voiceCall: z.boolean().optional(),
    voiceCallId: z.uuid().optional(),
    followUpCallId: z.uuid().optional(),
    interrupted: callExcerptsSchema.optional(),
    voiceWorker: z.boolean().optional(),
    replyToId: z.uuid().optional(),
    screenshotPng: z.string().min(1).max(8_000_000).optional(),
    attachment: ownerFileSchema.optional(),
    attachments: ownerFilesSchema.optional(),
    sessionId: z.union([z.uuid(), z.literal('new')]).optional(),
    device: deviceHintSchema.optional(),
    viewing: placeSchema.nullable().optional(),
  })
  .refine(
    (value) =>
      [value.screenshotPng, value.attachment, value.attachments].filter((v) => v !== undefined)
        .length <= 1,
    { message: 'Send the photo, the file, or the list of files, not two of them' },
  );

const approvalDecisionRequestSchema = z.strictObject({
  decision: approvalDecisionSchema,
});

export type Bot = z.infer<typeof botSchema>;
export type BotAppearance = z.infer<typeof botAppearanceSchema>;
export type BotLayout = z.infer<typeof botLayoutRequestSchema>;
export type SectionList = z.infer<typeof sectionListSchema>;
export type AgentList = z.infer<typeof agentListSchema>;
export type AgentSummary = AgentList['agents'][number];
export type AgentVersionList = z.infer<typeof agentVersionListSchema>;
export type AgentVersion = AgentVersionList['versions'][number];
export type AgentSignInList = z.infer<typeof agentSignInListSchema>;
export type AgentSignIn = AgentSignInList['signIns'][number];
export type MacAutomationAccess = z.infer<typeof macAutomationAccessSchema>;
export type AppleAppsStatus = z.infer<typeof appleAppsStatusSchema>;
export type AgentSignInRequest = z.infer<typeof agentSignInRequestSchema>;
export type ModelList = z.infer<typeof modelListSchema>;
export type ModelSummary = ModelList['models'][number];
export type ProviderUsageWindow = z.infer<typeof providerUsageWindowSchema>;
export type ProviderUsage = z.infer<typeof providerUsageSchema>;
export type ProviderUsageList = z.infer<typeof providerUsageListSchema>;
export type ProviderUsageWindowId = (typeof providerUsageWindowIds)[number];
export type AgentLogin = z.infer<typeof agentLoginSchema>;
export type AgentLoginCodeRequest = z.infer<typeof agentLoginCodeRequestSchema>;
export type HostUpdateState = (typeof hostUpdateStates)[number];
export type HostUpdateStatus = z.infer<typeof hostUpdateStatusSchema>;
export type ProviderFallbackEntry = z.infer<typeof fallbackListSchema>[number];
export type FallbackAgentId = (typeof fallbackAgentIds)[number];
export type ServerSettings = z.infer<typeof serverSettingsSchema>;
export type UpdateServerSettingsRequest = z.infer<typeof updateServerSettingsRequestSchema>;
export type ChatMessage = z.infer<typeof chatMessageSchema>;
export type Approval = z.infer<typeof approvalSchema>;
export type AllowRule = z.infer<typeof allowRuleSchema>;
export type ApprovalAudit = z.infer<typeof approvalAuditSchema>;
export type ApprovalDecisionName = z.infer<typeof approvalDecisionSchema>;
export type ChatComputerEvent = {
  readonly type: 'chat.computer';
  readonly requestId: string;
  readonly botId: string;
  readonly control: ComputerControl;
};

export type ServerEvent = z.infer<typeof serverEventSchema> | ChatComputerEvent;
export type MessageAttachment = z.infer<typeof messageAttachmentSchema>;
export type AttachmentKind = MessageAttachment['kind'];
export type CreateBotRequest = z.infer<typeof createBotRequestSchema>;
export type UpdateBotRequest = z.infer<typeof updateBotRequestSchema>;
export type SendMessageRequest = z.infer<typeof sendMessageRequestSchema>;
export type OwnerFile = z.infer<typeof ownerFileSchema>;
export type UpdateMessageRequest = z.infer<typeof updateMessageRequestSchema>;
export type MessageReaction = (typeof messageReactions)[number];
export type ApprovalDecisionRequest = z.infer<typeof approvalDecisionRequestSchema>;
export type WorkspaceFile = z.infer<typeof workspaceFileSchema>;
export type MemoryDocument = z.infer<typeof memoryDocumentSchema>;
export type Skill = z.infer<typeof skillSchema>;
export type FileText = z.infer<typeof fileTextSchema>;
export type McpTool = z.infer<typeof mcpToolSchema>;
export type HostMcpServer = z.infer<typeof hostMcpServerSchema>;
export type HostMcpHttpServer = z.infer<typeof hostMcpHttpServerSchema>;
export type HostMcpSave = z.infer<typeof hostMcpSaveSchema>;
export type HostMcpStatus = z.infer<typeof hostMcpStatusSchema>;
export type HostMcpStatusList = z.infer<typeof hostMcpStatusListSchema>;
export type BrowserStatus = z.infer<typeof browserStatusSchema>;
export type BrowserInput = z.infer<typeof browserInputSchema>;
export type BrowserFrame = z.infer<typeof browserFrameSchema>;
export type BrowserTab = z.infer<typeof browserTabSchema>;
export type BrowserTabs = z.infer<typeof browserTabsSchema>;
export type BrowserOpenRequest = z.infer<typeof browserOpenRequestSchema>;
export type BrowserCopyRequest = z.infer<typeof browserCopyRequestSchema>;
export type BrowserCopyResult = z.infer<typeof browserCopyResultSchema>;
export type Routine = z.infer<typeof routineSchema>;
export type RoutineRun = z.infer<typeof routineRunSchema>;
export type RoutineRunResult = z.infer<typeof routineRunResultSchema>;
export type RoutineView = z.infer<typeof routineViewSchema>;
export type HookAccepted = z.infer<typeof hookAcceptedSchema>;
export type HookRun = z.infer<typeof hookRunSchema>;
export type CreateRoutineRequest = z.infer<typeof createRoutineRequestSchema>;
export type CreatedRoutine = z.infer<typeof createdRoutineSchema>;
export type RotateHookSecretRequest = z.infer<typeof rotateHookSecretRequestSchema>;
export type HookSecretIssued = z.infer<typeof hookSecretIssuedSchema>;
export type UpdateRoutineRequest = z.infer<typeof updateRoutineRequestSchema>;
export type Device = z.infer<typeof deviceSchema>;
export type CreatePairingRequest = z.infer<typeof createPairingRequestSchema>;
export type PairingCode = z.infer<typeof pairingCodeSchema>;
export type RedeemPairingRequest = z.infer<typeof redeemPairingRequestSchema>;
export type DeviceSession = z.infer<typeof deviceSessionSchema>;
export type TailscaleStatus = z.infer<typeof tailscaleStatusSchema>;
export type LocalCommand = z.infer<typeof localCommandSchema>;
export type CompleteLocalCommandRequest = z.infer<typeof completeLocalCommandRequestSchema>;

export type BotDraft = z.infer<typeof botDraftSchema>;
export type McpServer = z.infer<typeof mcpServerSchema>;
export type BotUpdate = z.infer<typeof botUpdateSchema>;
export type McpServerList = z.infer<typeof mcpServerListSchema>;
export type McpServerView = z.infer<typeof mcpServerViewSchema>;
export type McpServerFlag = z.infer<typeof mcpServerFlagSchema>;
export type SharedMcpAccess = z.infer<typeof sharedMcpAccessSchema>;
export type McpRemoteServer = z.infer<typeof mcpRemoteSchema>;
export type McpSignInStart = z.infer<typeof mcpSignInStartSchema>;
export type McpSignInRequest = z.infer<typeof mcpSignInRequestSchema>;
export type McpSignInComplete = z.infer<typeof mcpSignInCompleteSchema>;

export type ParseResult<T> = { success: true; data: T } | { success: false };

function accept<T>(result: { success: true; data: T } | { success: false }): ParseResult<T> {
  if (result.success) {
    return { success: true, data: result.data };
  }
  return { success: false };
}

export function parseHookAccepted(input: unknown): ParseResult<HookAccepted> {
  return accept(hookAcceptedSchema.safeParse(input));
}

export function parseHookRun(input: unknown): ParseResult<HookRun> {
  return accept(hookRunSchema.safeParse(input));
}

export function parseBot(input: unknown): ParseResult<Bot> {
  return accept(botSchema.safeParse(input));
}

export function parseAgentList(input: unknown): ParseResult<AgentList> {
  return accept(agentListSchema.safeParse(input));
}

export function parseAgentVersionList(input: unknown): ParseResult<AgentVersionList> {
  return accept(agentVersionListSchema.safeParse(input));
}

export function parseAgentSignInList(input: unknown): ParseResult<AgentSignInList> {
  return accept(agentSignInListSchema.safeParse(input));
}

export function parseMacAutomationAccess(input: unknown): ParseResult<MacAutomationAccess> {
  return accept(macAutomationAccessSchema.safeParse(input));
}

export function parseAppleAppsStatus(input: unknown): ParseResult<AppleAppsStatus> {
  return accept(appleAppsStatusSchema.safeParse(input));
}

export function parseAgentSignInRequest(input: unknown): ParseResult<AgentSignInRequest> {
  return accept(agentSignInRequestSchema.safeParse(input));
}

export function parseModelList(input: unknown): ParseResult<ModelList> {
  return accept(modelListSchema.safeParse(input));
}

export function parseProviderUsageList(input: unknown): ParseResult<ProviderUsageList> {
  return accept(providerUsageListSchema.safeParse(input));
}

export function parseAgentLogin(input: unknown): ParseResult<AgentLogin> {
  return accept(agentLoginSchema.safeParse(input));
}

export function parseAgentLoginCodeRequest(input: unknown): ParseResult<AgentLoginCodeRequest> {
  return accept(agentLoginCodeRequestSchema.safeParse(input));
}

export function parseHostUpdateStatus(input: unknown): ParseResult<HostUpdateStatus> {
  return accept(hostUpdateStatusSchema.safeParse(input));
}

export function parseServerSettings(input: unknown): ParseResult<ServerSettings> {
  return accept(serverSettingsSchema.safeParse(input));
}

export function parseUpdateServerSettingsRequest(
  input: unknown,
): ParseResult<UpdateServerSettingsRequest> {
  return accept(updateServerSettingsRequestSchema.safeParse(input));
}

export function parseBotLayoutRequest(input: unknown): ParseResult<BotLayout> {
  return accept(botLayoutRequestSchema.safeParse(input));
}

export function parseSectionList(input: unknown): ParseResult<SectionList> {
  return accept(sectionListSchema.safeParse(input));
}

export function parseBotAppearance(input: unknown): ParseResult<BotAppearance> {
  return accept(botAppearanceSchema.safeParse(input));
}

export function parseCreateBotRequest(input: unknown): ParseResult<CreateBotRequest> {
  return accept(createBotRequestSchema.safeParse(input));
}

export function parseUpdateBotRequest(input: unknown): ParseResult<UpdateBotRequest> {
  return accept(updateBotRequestSchema.safeParse(input));
}

export function parseUpdateMessageRequest(input: unknown): ParseResult<UpdateMessageRequest> {
  return accept(updateMessageRequestSchema.safeParse(input));
}

export function parseSendMessageRequest(input: unknown): ParseResult<SendMessageRequest> {
  return accept(sendMessageRequestSchema.safeParse(input));
}

const messageAnswerSchema = z.object({ message: chatMessageSchema });
export type MessageAnswer = z.infer<typeof messageAnswerSchema>;

export function parseMessageAnswer(input: unknown): ParseResult<MessageAnswer> {
  return accept(messageAnswerSchema.safeParse(input));
}

export function parseOwnerFile(input: unknown): ParseResult<OwnerFile> {
  return accept(ownerFileSchema.safeParse(input));
}

export function parseOwnerFiles(input: unknown): ParseResult<OwnerFile[]> {
  return accept(ownerFilesSchema.safeParse(input));
}

export function parseServerEvent(input: unknown): ParseResult<ServerEvent> {
  return accept(serverEventSchema.safeParse(input));
}

// Older gateways could persist a turn with no final text. Keep media-only rows readable.
export function visibleChatHistory(messages: readonly ChatMessage[]): ChatMessage[] {
  const visible: ChatMessage[] = [];
  for (const message of messages) {
    if (message.content.length > 0) {
      visible.push(message);
    } else if (message.screenshotId || message.attachments?.length) {
      const file = message.attachments?.some((item) => item.kind !== 'image');
      visible.push({ ...message, content: file ? 'File' : 'Image' });
    }
  }
  return visible;
}

export function parseMessageList(input: unknown): ParseResult<ChatMessage[]> {
  return accept(
    z
      .object({ messages: z.array(chatMessageSchema) })
      .transform((body) => body.messages)
      .safeParse(input),
  );
}

export function parseMessageAttachments(input: unknown): ParseResult<MessageAttachment[]> {
  return accept(messageAttachmentsSchema.safeParse(input));
}

export function parseApproval(input: unknown): ParseResult<Approval> {
  return accept(approvalSchema.safeParse(input));
}

export function parseApprovalDecisionRequest(input: unknown): ParseResult<ApprovalDecisionRequest> {
  return accept(approvalDecisionRequestSchema.safeParse(input));
}

export function parseAllowRule(input: unknown): ParseResult<AllowRule> {
  return accept(allowRuleSchema.safeParse(input));
}

export function parseApprovalAudit(input: unknown): ParseResult<ApprovalAudit> {
  return accept(approvalAuditSchema.safeParse(input));
}

export function parseWorkspaceFile(input: unknown): ParseResult<WorkspaceFile> {
  return accept(workspaceFileSchema.safeParse(input));
}

export function parseMemoryDocument(input: unknown): ParseResult<MemoryDocument> {
  return accept(memoryDocumentSchema.safeParse(input));
}

export function parseBotDraft(input: unknown): ParseResult<BotDraft> {
  return accept(botDraftSchema.safeParse(input));
}

export function parseBotUpdate(input: unknown): ParseResult<BotUpdate> {
  return accept(botUpdateSchema.safeParse(input));
}

export function readBotUpdate(
  input: unknown,
): { success: true; data: BotUpdate } | { success: false; reason: string } {
  const result = botUpdateSchema.safeParse(input);
  return result.success
    ? { success: true, data: result.data }
    : { success: false, reason: describeBotUpdateIssues(result.error, input) };
}

export function parseMcpServer(input: unknown): ParseResult<McpServer> {
  return accept(mcpServerSchema.safeParse(input));
}

export function parseMcpServerFlag(input: unknown): ParseResult<McpServerFlag> {
  return accept(mcpServerFlagSchema.safeParse(input));
}

export function mcpServerView(server: McpServer): McpServerView {
  if ('command' in server) {
    const { env, ...stdio } = server;
    return env && mcpEnvSchema.safeParse(env).success ? server : stdio;
  }
  const { headers, oauthClient, ...rest } = server;
  return {
    ...rest,
    headerNames: headers.map((header) => header.name),
    oauthClient:
      oauthClient === undefined
        ? null
        : {
            clientId: oauthClient.clientId,
            hasSecret: oauthClient.clientSecret !== undefined,
            scope: oauthClient.scope ?? null,
          },
    signedIn: false,
    signInError: null,
  };
}

export function parseMcpSignInStart(input: unknown): ParseResult<McpSignInStart> {
  return accept(mcpSignInStartSchema.safeParse(input));
}

export function parseMcpSignInRequest(input: unknown): ParseResult<McpSignInRequest> {
  return accept(mcpSignInRequestSchema.safeParse(input));
}

export function parseMcpSignInComplete(input: unknown): ParseResult<McpSignInComplete> {
  return accept(mcpSignInCompleteSchema.safeParse(input));
}

export function parseMcpServerList(input: unknown): ParseResult<McpServerList> {
  return accept(mcpServerListSchema.safeParse(input));
}

export function parseSharedMcpToggle(input: unknown): ParseResult<{ enabled: boolean }> {
  return accept(sharedMcpToggleSchema.safeParse(input));
}

export function parseSharedMcpAccess(input: unknown): ParseResult<SharedMcpAccess> {
  return accept(sharedMcpAccessSchema.safeParse(input));
}

export function parseUpdateMemoryRequest(
  input: unknown,
): ParseResult<{ text: string; updatedAt: string | null }> {
  return accept(updateMemoryRequestSchema.safeParse(input));
}

export function parseSaveSkillRequest(input: unknown): ParseResult<{ body: string }> {
  return accept(saveSkillRequestSchema.safeParse(input));
}

export function parseWriteFileRequest(input: unknown): ParseResult<{ text: string }> {
  return accept(writeFileRequestSchema.safeParse(input));
}

export function parseFileText(input: unknown): ParseResult<FileText> {
  return accept(fileTextSchema.safeParse(input));
}

export function parseSetSkillGlobalRequest(input: unknown): ParseResult<{ global: boolean }> {
  return accept(setSkillGlobalRequestSchema.safeParse(input));
}

export function parseSkill(input: unknown): ParseResult<Skill> {
  return accept(skillSchema.safeParse(input));
}

export function parseLearnedSkill(input: unknown): ParseResult<{ name: string; body: string }> {
  return accept(learnedSkillSchema.safeParse(input));
}

export function parseMcpTool(input: unknown): ParseResult<McpTool> {
  return accept(mcpToolSchema.safeParse(input));
}

export function parseHostMcpServerList(input: unknown): ParseResult<HostMcpServer[]> {
  return accept(z.array(hostMcpServerSchema).max(mcpServerMaxCount).safeParse(input));
}

export function parseHostMcpSave(input: unknown): ParseResult<HostMcpSave> {
  return accept(hostMcpSaveSchema.safeParse(input));
}

export function parseHostMcpStatusList(input: unknown): ParseResult<HostMcpStatusList> {
  return accept(hostMcpStatusListSchema.safeParse(input));
}

export function parseBrowserStatus(input: unknown): ParseResult<BrowserStatus> {
  return accept(browserStatusSchema.safeParse(input));
}

export function parseBrowserInput(input: unknown): ParseResult<BrowserInput> {
  return accept(browserInputSchema.safeParse(input));
}

export function parseBrowserCopyRequest(input: unknown): ParseResult<BrowserCopyRequest> {
  return accept(browserCopyRequestSchema.safeParse(input));
}

export function parseBrowserCopyResult(input: unknown): ParseResult<BrowserCopyResult> {
  return accept(browserCopyResultSchema.safeParse(input));
}

export function parseBrowserOpenRequest(input: unknown): ParseResult<BrowserOpenRequest> {
  return accept(browserOpenRequestSchema.safeParse(input));
}

export function parseBrowserFrame(input: unknown): ParseResult<BrowserFrame> {
  return accept(browserFrameSchema.safeParse(input));
}

export function parseBrowserTabs(input: unknown): ParseResult<BrowserTabs> {
  return accept(browserTabsSchema.safeParse(input));
}

export function parseRoutine(input: unknown): ParseResult<Routine> {
  return accept(routineSchema.safeParse(input));
}

export function parseRoutineView(input: unknown): ParseResult<RoutineView> {
  return accept(routineViewSchema.safeParse(input));
}

export function parseCreateRoutineRequest(input: unknown): ParseResult<CreateRoutineRequest> {
  return accept(createRoutineRequestSchema.safeParse(input));
}

export function parseCreatedRoutine(input: unknown): ParseResult<CreatedRoutine> {
  return accept(createdRoutineSchema.safeParse(input));
}

export function parseRotateHookSecretRequest(input: unknown): ParseResult<RotateHookSecretRequest> {
  return accept(rotateHookSecretRequestSchema.safeParse(input));
}

export function parseHookSecretIssued(input: unknown): ParseResult<HookSecretIssued> {
  return accept(hookSecretIssuedSchema.safeParse(input));
}

export function parseUpdateRoutineRequest(input: unknown): ParseResult<UpdateRoutineRequest> {
  return accept(updateRoutineRequestSchema.safeParse(input));
}

export function parseDevice(input: unknown): ParseResult<Device> {
  return accept(deviceSchema.safeParse(input));
}

export function parseCreatePairingRequest(input: unknown): ParseResult<CreatePairingRequest> {
  return accept(createPairingRequestSchema.safeParse(input));
}

export function parsePairingCode(input: unknown): ParseResult<PairingCode> {
  return accept(pairingCodeSchema.safeParse(input));
}

export type PushSubscriptionRequest = z.infer<typeof pushSubscriptionRequestSchema>;
export type PushPublicKey = z.infer<typeof pushPublicKeySchema>;

export function parsePushSubscriptionRequest(input: unknown): ParseResult<PushSubscriptionRequest> {
  return accept(pushSubscriptionRequestSchema.safeParse(input));
}

export function parsePushPublicKey(input: unknown): ParseResult<PushPublicKey> {
  return accept(pushPublicKeySchema.safeParse(input));
}

export function parseRedeemPairingRequest(input: unknown): ParseResult<RedeemPairingRequest> {
  return accept(redeemPairingRequestSchema.safeParse(input));
}

export function parseDeviceSession(input: unknown): ParseResult<DeviceSession> {
  return accept(deviceSessionSchema.safeParse(input));
}

export function parseTailscaleStatus(input: unknown): ParseResult<TailscaleStatus> {
  return accept(tailscaleStatusSchema.safeParse(input));
}

export function parseLocalCommand(input: unknown): ParseResult<LocalCommand> {
  return accept(localCommandSchema.safeParse(input));
}

export function parseCompleteLocalCommandRequest(
  input: unknown,
): ParseResult<CompleteLocalCommandRequest> {
  return accept(completeLocalCommandRequestSchema.safeParse(input));
}

export function encodeServerEvent(event: ServerEvent): string {
  return `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
}

const knownServerEventTypes = new Set<string>(
  serverEventSchema.options.map((option) => option.shape.type.value),
);

const sseFrameBoundary = /\r?\n\r?\n/g;

export function consumeSseBuffer(buffer: string): { events: ServerEvent[]; rest: string } {
  let completeEnd = -1;
  let restStart = 0;
  sseFrameBoundary.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = sseFrameBoundary.exec(buffer)) !== null) {
    completeEnd = match.index;
    restStart = match.index + match[0].length;
  }
  if (completeEnd === -1) {
    return { events: [], rest: buffer };
  }
  const complete = buffer.slice(0, completeEnd);
  const rest = buffer.slice(restStart);
  const events = complete.split(/\r?\n\r?\n/).flatMap((frame) => {
    const data = frame
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice('data:'.length).trim())
      .join('\n');
    if (data.length === 0) {
      return [];
    }
    const value: unknown = JSON.parse(data);
    const type = typeof value === 'object' && value !== null ? Reflect.get(value, 'type') : null;
    if (typeof type === 'string' && !knownServerEventTypes.has(type)) {
      return [];
    }
    return [serverEventSchema.parse(value)];
  });
  return { events, rest };
}
