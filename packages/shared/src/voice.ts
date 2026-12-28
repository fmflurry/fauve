import { z } from 'zod';
import { deviceHintSchema } from './device-origin.js';

export const voiceSampleRate = 16_000;
export const voiceMaxSeconds = 120;
export const voiceMaxBytes = voiceSampleRate * 2 * voiceMaxSeconds;
export const voiceContentType = 'application/octet-stream';

export const voiceStates = ['unsupported', 'missing', 'installing', 'ready', 'failed'] as const;

const sttProviderSchema = z.enum(['parakeet', 'qwen', 'voxtral']);
export type SttProvider = z.infer<typeof sttProviderSchema>;
export const liveSettingsSchema = z.strictObject({
  limitCents: z.number().int().min(0).max(100000),
  voice: z.enum([
    'fr_marie_neutral',
    'fr_marie_happy',
    'voice_3137',
    'voice_589',
    'voice_3141',
    'gb_jane_neutral',
  ]),
  concise: z.boolean(),
  idleSeconds: z.number().int().min(30).max(900),
  interruptions: z.boolean(),
  relaxed: z.boolean().optional(),
  memory: z.boolean().optional(),
});
export type LiveSettings = z.infer<typeof liveSettingsSchema>;
export const liveMinuteCents = 4;
export const liveBriefCents = 1;
export const liveReviewCents = 1;
// Keep model roles distinct. Older Voxtral generations lack the call controls we send.
const voxtralVersion = '(?:[3-9]|[1-9][0-9])-[0-9]{1,3}';
function voxtralId(family: string) {
  return z.string().regex(new RegExp('^voxtral-' + family + '-' + voxtralVersion + '$'));
}
export const voxtralModelsSchema = z.strictObject({
  dictation: voxtralId('(?:small|mini)-transcribe'),
  realtime: voxtralId('mini-transcribe-realtime'),
  speech: voxtralId('mini-tts'),
});
export type VoxtralModels = z.infer<typeof voxtralModelsSchema>;
export const voxtralCatalogSchema = z.strictObject({
  dictation: z.array(voxtralModelsSchema.shape.dictation),
  realtime: z.array(voxtralModelsSchema.shape.realtime),
  speech: z.array(voxtralModelsSchema.shape.speech),
});
export type VoxtralCatalog = z.infer<typeof voxtralCatalogSchema>;
export const originalVoxtralModels: VoxtralModels = {
  dictation: 'voxtral-small-transcribe-3-0',
  realtime: 'voxtral-mini-transcribe-realtime-3-0',
  speech: 'voxtral-mini-tts-3-0',
};
export const defaultVoxtralModels: VoxtralModels = {
  dictation: 'voxtral-small-transcribe-3-1',
  realtime: 'voxtral-mini-transcribe-realtime-3-1',
  speech: 'voxtral-mini-tts-3-1',
};

const sttSettings = z.strictObject({
  provider: sttProviderSchema,
  models: voxtralModelsSchema.optional(),
  live: liveSettingsSchema.optional(),
  limitCents: z.number().int().min(0).max(100000),
  vocabulary: z
    .array(
      z
        .string()
        .trim()
        .min(1)
        .max(80)
        .regex(/^[^\r\n]+$/),
    )
    .max(64),
});
export const sttUpdateSchema = sttSettings.extend({
  apiKey: z
    .string()
    .trim()
    .regex(/^[!-~]{1,512}$/)
    .nullable()
    .optional(),
});
export const sttViewSchema = sttSettings.extend({
  keySet: z.boolean(),
  month: z.string().regex(/^\d{4}-\d{2}$/),
  liveUsedCents: z.number().int().nonnegative().optional(),
  usedSeconds: z.number().int().nonnegative(),
});
export type SttUpdate = z.infer<typeof sttUpdateSchema>;
export type SttView = z.infer<typeof sttViewSchema>;
// $0.004 per minute, in whole seconds per cent.
export const voxtralSecondsPerCent = 150;
export function transcriptionPath(provider?: SttProvider): string {
  return (
    '/v1/voice/transcribe' + (provider && provider !== 'parakeet' ? '?provider=' + provider : '')
  );
}
const voiceStatusSchema = z.object({
  provider: sttProviderSchema.optional(),
  state: z.enum(voiceStates),
  progress: z.number().min(0).max(1).nullable(),
  message: z.string().min(1).max(300).nullable(),
});

const voiceTranscriptSchema = z.object({
  text: z.string().max(20_000),
});

export type VoiceState = (typeof voiceStates)[number];
export type VoiceStatus = z.infer<typeof voiceStatusSchema>;
export type VoiceTranscript = z.infer<typeof voiceTranscriptSchema>;

type Parsed<T> = { success: true; data: T } | { success: false };

export function parseVoiceStatus(input: unknown): Parsed<VoiceStatus> {
  const result = voiceStatusSchema.safeParse(input);
  return result.success ? { success: true, data: result.data } : { success: false };
}

export function parseVoiceTranscript(input: unknown): Parsed<VoiceTranscript> {
  const result = voiceTranscriptSchema.safeParse(input);
  return result.success ? { success: true, data: result.data } : { success: false };
}

export const speechSampleRate = 24_000;
export const speechTextLimit = 200;
export const speechRateMin = 0.75;
export const speechRateMax = 1.5;
const rate = z.number().min(speechRateMin).max(speechRateMax);
const kokoro = z.strictObject({
  engine: z.literal('kokoro'),
  voice: z.enum(['ff_siwis', 'bf_emma', 'bm_george']),
  rate,
});
export const speechSettingsSchema = z.discriminatedUnion('engine', [
  kokoro,
  z.strictObject({
    engine: z.literal('system'),
    voice: z.string().trim().min(1).max(256).nullable(),
    rate,
  }),
]);
export type SpeechSettings = z.infer<typeof speechSettingsSchema>;
export const defaultSpeech = { engine: 'kokoro', voice: 'ff_siwis', rate: 1 } as const;
export const kokoroVoices = {
  ff_siwis: 'Siwis · French',
  bf_emma: 'Emma · British accent',
  bm_george: 'George · British accent',
} satisfies Record<z.infer<typeof kokoro>['voice'], string>;
export const speechRequestSchema = kokoro.extend({
  text: z.string().trim().min(1).max(speechTextLimit),
});
export type SpeechRequest = z.infer<typeof speechRequestSchema>;
export const callSetupSchema = voiceStatusSchema.extend({
  live: z.boolean().optional(),
  liveChannels: z.boolean().optional(),
  speech: speechSettingsSchema.optional(),
  synthesis: voiceStatusSchema.optional(),
});
export type CallSetup = z.infer<typeof callSetupSchema>;

export const liveSessionSchema = z.object({
  id: z.string().regex(/^[a-z0-9_-]+$/i),
  participant_token: z.string().min(1),
  trackReplies: z.boolean().optional(),
  server_url: z.url({ protocol: /^wss$/ }),
  created_at: z.iso.datetime({ offset: true }),
  expires_at: z.iso.datetime({ offset: true }),
});

const liveRequestRef = z.strictObject({
  workerId: z.string().min(1).max(200),
  requestId: z.string().min(1).max(200),
});
export const liveCompletionsSchema = z
  .array(
    z.object({
      requestId: liveRequestRef.shape.requestId,
      replyId: z.string().min(1).max(200).nullable(),
    }),
  )
  .max(50);

const segment = z.object({
  segmentId: z.string().min(1).max(200),
  text: z.string().trim().min(1).max(16000),
});
export const callExcerptsSchema = z
  .array(
    z.strictObject({
      role: z.enum(['user', 'assistant']),
      text: z.string().trim().min(1).max(600),
    }),
  )
  .max(8);
export type CallExcerpts = z.infer<typeof callExcerptsSchema>;

export const liveCommandSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('open'), interrupted: callExcerptsSchema.optional() }),
  z.strictObject({ action: z.literal('end') }),
  z.strictObject({ action: z.literal('pulse'), watch: z.array(liveRequestRef).max(50).optional() }),
  z.strictObject({
    action: z.literal('notice'),
    unsent: z.literal(true).optional(),
    segmentId: segment.shape.segmentId,
    language: z.enum(['fr', 'en']),
  }),
  z.strictObject({
    action: z.literal('record'),
    ...segment.shape,
    role: z.enum(['user', 'assistant']),
  }),
  z.strictObject({
    action: z.literal('review'),
    ...segment.shape,
    reply: segment.shape.text,
    checkedStatus: z.boolean(),
  }),
  z.strictObject({
    action: z.literal('work'),
    ...segment.shape,
    workerId: z.string().min(1).max(200),
  }),
  liveRequestRef.extend({ action: z.literal('brief') }),
]);
export type LiveCommand = z.infer<typeof liveCommandSchema>;
export const liveRequestSchema = z.strictObject({
  attempt: z.uuid().optional(),
  callId: z.uuid(),
  channel: z
    .strictObject({
      id: z.string().min(1).max(100),
      device: deviceHintSchema.optional(),
      shareContext: z.literal(true),
    })
    .optional(),
  command: liveCommandSchema,
});
export const liveDecisionSchema = z.enum([
  'work',
  'conversation',
  'answered',
  'status',
  'clarify',
  'declined',
]);
export const liveReviewSchema = z.strictObject({ decision: liveDecisionSchema });
export const liveDelegationSchema = z.object({
  id: z.string().min(1).max(200),
  requestId: z.string().min(1).max(200),
  workerId: z.string().min(1).max(200),
  label: z.string().max(200),
  state: z.enum(['queued', 'running', 'approval', 'done', 'failed']),
  ready: z.boolean().optional(),
});
export type LiveDelegation = z.infer<typeof liveDelegationSchema>;
export const liveDelegationsSchema = z.array(liveDelegationSchema).max(50);

export const liveChannelJobSchema = z.object({
  segmentId: segment.shape.segmentId,
  state: z.enum(['queued', 'running', 'done', 'failed']),
  rowId: z.string().optional(),
});
export type LiveChannelJob = z.infer<typeof liveChannelJobSchema>;
export const liveChannelPulseSchema = z.object({
  jobs: z.array(liveChannelJobSchema).optional(),
  pending: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  ready: z.array(z.string()),
});
export const liveBriefSchema = z.object({
  text: z.string().min(1).max(320),
  audio: z.string().min(1).max(4000000),
});
