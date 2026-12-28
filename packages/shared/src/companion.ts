import { z } from 'zod';
import { golemTemplates } from './first-run.js';
import {
  botAppearanceSchema,
  botNameSchema,
  companionMannerSchema,
  messageAttachmentsSchema,
  ownerAttachmentMaxPerMessage,
  parseBot,
  parseServerSettings,
  type Bot,
  type ServerSettings,
} from './protocol.js';

export const companionResultsLimit = 24;
export const companionReadChangeSchema = z.object({
  ids: z
    .array(z.uuid())
    .min(1)
    .max(companionResultsLimit)
    .refine((ids) => new Set(ids).size === ids.length),
  read: z.boolean(),
});
export type CompanionReadChange = z.infer<typeof companionReadChangeSchema>;
const companionResultSchema = z.object({
  id: z.uuid(),
  routineId: z.uuid(),
  name: z.string().min(1),
  botId: z.uuid(),
  golem: botNameSchema,
  finishedAt: z.iso.datetime(),
  output: z.string(),
  attachments: z.array(messageAttachmentsSchema.element).max(ownerAttachmentMaxPerMessage),
});
export type CompanionResult = z.infer<typeof companionResultSchema>;
export const companionResultsSchema = z.object({
  results: z.array(companionResultSchema).max(companionResultsLimit),
  read: z.array(companionResultSchema).max(companionResultsLimit).optional(),
});
export type CompanionInbox = z.infer<typeof companionResultsSchema>;

/** A way of speaking to start from; the owner can write their own. */
export type CompanionManner = {
  readonly id: string;
  readonly name: string;
  readonly text: string;
};

export const companionManners: readonly CompanionManner[] = [
  {
    id: 'warm',
    name: 'Warm',
    text: 'Warm and attentive. Encourages, remembers what matters to me and says it simply.',
  },
  {
    id: 'direct',
    name: 'Direct',
    text: 'Direct and brief. The answer first, no filler, one line when one line is enough.',
  },
  {
    id: 'playful',
    name: 'Playful',
    text: 'Playful, with a light sense of humor, and serious the moment the subject is.',
  },
  {
    id: 'calm',
    name: 'Calm',
    text: 'Calm and precise. Weighs things, says what is certain and what is not.',
  },
];

/** The specialists a new companion works with, by Marketplace template. */
export const companionCrew = ['researcher', 'coder', 'product', 'bughunter', 'writer'] as const;

export const crewTemplates = golemTemplates.filter((template) =>
  (companionCrew as readonly string[]).includes(template.id),
);

const companionProfileSchema = z.strictObject({
  name: botNameSchema,
  appearance: botAppearanceSchema,
  manner: companionMannerSchema.nullable().default(null),
});

export type CompanionProfile = z.infer<typeof companionProfileSchema>;

/** A label distinguishes outfits even when the companion keeps its name. */
export const saveCompanionPresetSchema = companionProfileSchema.extend({ label: botNameSchema });
export const companionPresetSchema = saveCompanionPresetSchema.extend({ id: z.uuid() });
export const companionPresetsSchema = z.object({ presets: z.array(companionPresetSchema) });
export type SaveCompanionPreset = z.infer<typeof saveCompanionPresetSchema>;
export type CompanionPreset = z.infer<typeof companionPresetSchema>;

export const companionRequestSchema = companionProfileSchema.extend({
  /** The golem that takes the role and keeps its chat and memory. Null makes a new one. */
  botId: z.uuid().nullable().default(null),
  crew: z.boolean().default(true),
});

export type CompanionRequest = z.infer<typeof companionRequestSchema>;

export type CompanionAnswer = {
  readonly bot: Bot;
  readonly settings: ServerSettings;
  /** Golems this request added behind the companion. */
  readonly added: readonly string[];
};

export function parseCompanionAnswer(value: unknown): CompanionAnswer | null {
  const shape = z
    .object({ bot: z.unknown(), settings: z.unknown(), added: z.array(z.string()) })
    .safeParse(value);
  if (!shape.success) {
    return null;
  }
  const bot = parseBot(shape.data.bot);
  const settings = parseServerSettings(shape.data.settings);
  return bot.success && settings.success
    ? { bot: bot.data, settings: settings.data, added: shape.data.added }
    : null;
}
