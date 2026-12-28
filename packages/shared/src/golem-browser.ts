import { z } from 'zod';

export const browserBackends = ['auto', 'extension', 'playwright'] as const;
export type BrowserBackend = (typeof browserBackends)[number];
export const browserBackendSchema = z.enum(browserBackends);

export const golemTabCommandTimeoutMs = 90_000;

export const golemTabLimits = {
  url: 8_192,
  selector: 200,
  host: 253,
  text: 10_000,
  botName: 200,
  title: 500,
  pageText: 60_000,
  error: 2_000,
} as const;

const webUrlSchema = z
  .string()
  .min(1)
  .max(golemTabLimits.url)
  .refine((value) => URL.canParse(value) && /^https?:$/.test(new URL(value).protocol), {
    message: 'Only http and https addresses',
  });

const hostSchema = z
  .string()
  .min(1)
  .max(golemTabLimits.host)
  .regex(/^[A-Za-z0-9.\-:[\]]+$/);

const selectorSchema = z.string().min(1).max(golemTabLimits.selector);

const golemTabCommandSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('open'), url: webUrlSchema }),
  z.strictObject({ kind: z.literal('click'), selector: selectorSchema, host: hostSchema }),
  z.strictObject({
    kind: z.literal('type'),
    selector: selectorSchema,
    text: z.string().max(golemTabLimits.text),
    host: hostSchema,
    secret: z.boolean(),
  }),
  z.strictObject({ kind: z.literal('read'), settled: z.boolean() }),
  z.strictObject({ kind: z.literal('close') }),
]);

const golemTabEventSchema = z.strictObject({
  type: z.literal('golem.command'),
  id: z.uuid(),
  botId: z.string().min(1).max(128),
  botName: z.string().max(golemTabLimits.botName),
  command: golemTabCommandSchema,
});

const golemPageSchema = z.strictObject({
  url: z.string().max(golemTabLimits.url),
  title: z.string().max(golemTabLimits.title),
  text: z.string().max(golemTabLimits.pageText),
});

export const golemTabFailureCodes = ['moved', 'gone', 'failed'] as const;

const golemTabAnswerSchema = z.union([
  z.strictObject({ ok: z.literal(true), page: golemPageSchema }),
  z.strictObject({
    ok: z.literal(false),
    code: z.enum(golemTabFailureCodes),
    error: z.string().max(golemTabLimits.error),
  }),
]);

export const parseGolemTabCommand = (value: unknown) => golemTabCommandSchema.safeParse(value);
export const parseGolemTabEvent = (value: unknown) => golemTabEventSchema.safeParse(value);
export const parseGolemTabAnswer = (value: unknown) => golemTabAnswerSchema.safeParse(value);

export type GolemTabCommand = z.infer<typeof golemTabCommandSchema>;
export type GolemTabEvent = z.infer<typeof golemTabEventSchema>;
export type GolemPage = z.infer<typeof golemPageSchema>;
export type GolemTabFailureCode = (typeof golemTabFailureCodes)[number];
export type GolemTabAnswer = z.infer<typeof golemTabAnswerSchema>;

export function chooseBrowserBackend(
  setting: BrowserBackend,
  extensionConnected: boolean,
): 'extension' | 'playwright' {
  if (setting === 'playwright') {
    return 'playwright';
  }
  if (setting === 'extension') {
    return 'extension';
  }
  return extensionConnected ? 'extension' : 'playwright';
}
