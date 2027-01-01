import { z } from 'zod';

export const computerScreenshotMaxWidth = 1280;

export const computerTypeMaxLength = 500;

export const computerNamedKeys = [
  'Return',
  'Tab',
  'Escape',
  'space',
  'BackSpace',
  'Delete',
  'Left',
  'Right',
  'Up',
  'Down',
  'Home',
  'End',
  'PageUp',
  'PageDown',
] as const;

export const computerModifiers = ['cmd', 'shift', 'alt', 'ctrl'] as const;

const coordinate = z.number().int().min(0).max(10_000);
const singleKey = /^[a-z0-9`\-=[\]\\;',./]$/;
const hiddenCharacter = /[\p{Cf}\p{Co}\p{Cn}\p{Cs}\p{Zl}\p{Zp}]/u;
const controlCharacter = /[^\P{Cc}\t\n]/u;

const typedText = z
  .string()
  .min(1)
  .max(computerTypeMaxLength)
  .refine((text) => !hiddenCharacter.test(text) && !controlCharacter.test(text), {
    message: 'The text has hidden or control characters',
  });

const computerKeySchema = z.union([
  z.enum(computerNamedKeys),
  z.string().regex(singleKey, 'Unknown key'),
]);

const computerActionSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('screenshot') }),
  z.strictObject({
    kind: z.literal('click'),
    x: coordinate,
    y: coordinate,
    button: z.enum(['left', 'right']).default('left'),
    double: z.boolean().default(false),
  }),
  z.strictObject({ kind: z.literal('move'), x: coordinate, y: coordinate }),
  z.strictObject({ kind: z.literal('type'), text: typedText }),
  z.strictObject({
    kind: z.literal('key'),
    key: computerKeySchema,
    modifiers: z
      .array(z.enum(computerModifiers))
      .max(computerModifiers.length)
      .refine((list) => new Set(list).size === list.length, { message: 'A modifier repeats' })
      .default([]),
  }),
  z.strictObject({
    kind: z.literal('scroll'),
    x: coordinate,
    y: coordinate,
    dx: z.number().int().min(-50).max(50),
    dy: z.number().int().min(-50).max(50),
  }),
  z.strictObject({ kind: z.literal('release') }),
]);

// Button state is confined to the owner's live connection. Agent actions stay atomic.
const livePointer = z.strictObject({
  kind: z.literal('pointer'),
  phase: z.enum(['down', 'drag', 'up']),
  x: coordinate,
  y: coordinate,
  clicks: z.union([z.literal(1), z.literal(2)]),
});
const liveScroll = z.strictObject({
  kind: z.literal('pixels'),
  x: coordinate,
  y: coordinate,
  dx: z.number().int().min(-1500).max(1500),
  dy: z.number().int().min(-1500).max(1500),
});
const liveInput = z.union([
  livePointer,
  liveScroll,
  computerActionSchema.refine(
    (action) => action.kind !== 'screenshot' && action.kind !== 'release',
  ),
]);
export const parseLiveInput = (value: unknown) => liveInput.safeParse(value);
export type LiveInput = z.input<typeof liveInput>;

const computerPermissionsSchema = z.object({
  screenRecording: z.boolean(),
  accessibility: z.boolean(),
});

const computerPlatformSchema = z.enum(['darwin', 'windows', 'linux', 'other']);

const screenSchema = z.object({
  width: z.number().int().min(1).max(20_000),
  height: z.number().int().min(1).max(20_000),
});

const computerRegistrationSchema = z.strictObject({
  name: z
    .string()
    .trim()
    .min(1)
    .max(60)
    .refine((name) => !hiddenCharacter.test(name) && !/[\p{Cc}]/u.test(name), {
      message: 'The name has hidden or control characters',
    }),
  platform: computerPlatformSchema,
  supported: z.boolean(),
  enabled: z.boolean(),
  permissions: computerPermissionsSchema,
  screen: screenSchema.nullable(),
});

const computerViewSchema = z.object({
  id: z.uuid(),
  name: z.string().min(1).max(60),
  platform: computerPlatformSchema,
  supported: z.boolean(),
  enabled: z.boolean(),
  online: z.boolean(),
  permissions: computerPermissionsSchema,
  screen: screenSchema.nullable(),
  lastSeenAt: z.iso.datetime(),
  liveDesktop: z.boolean().optional(),
});

const computerListSchema = z.object({ computers: z.array(computerViewSchema) });

const computerRegionSchema = z.strictObject({
  x: coordinate,
  y: coordinate,
  width: z.number().int().min(1).max(640),
  height: z.number().int().min(1).max(640),
});

export const parseComputerRegion = (value: unknown) => computerRegionSchema.safeParse(value);
export type ComputerRegion = z.infer<typeof computerRegionSchema>;

const computerCommandSchema = z.object({
  id: z.uuid(),
  action: computerActionSchema,
  capture: z.union([z.literal('none'), computerRegionSchema]).optional(),
  expectedScreen: screenSchema.optional(),
  sequence: z
    .strictObject({
      id: z.uuid(),
      index: z.number().int().min(0).max(4),
      next: z.enum(['click', 'move', 'type', 'key', 'scroll']).optional(),
    })
    .optional(),
});

const computerPollAnswerSchema = z.object({ commands: z.array(computerCommandSchema) });

const base64Png = z
  .string()
  .min(1)
  .max(8_000_000)
  .regex(/^[A-Za-z0-9+/]+={0,2}$/);

const computerResultSchema = z.strictObject({
  ok: z.boolean(),
  message: z.string().max(300),
  screenshotPng: base64Png.optional(),
});

const computerActionRequestSchema = z.strictObject({ action: computerActionSchema });

const computerActionAnswerSchema = z.object({
  ok: z.boolean(),
  message: z.string().max(300),
  screenshotPng: base64Png.nullable(),
  width: z.number().int().min(0).nullable(),
  height: z.number().int().min(0).nullable(),
});

export const parseComputerAction = (value: unknown) => computerActionSchema.safeParse(value);
export const parseComputerRegistration = (value: unknown) =>
  computerRegistrationSchema.safeParse(value);
export const parseComputerList = (value: unknown) => computerListSchema.safeParse(value);
export const parseComputerPollAnswer = (value: unknown) =>
  computerPollAnswerSchema.safeParse(value);
export const parseComputerResult = (value: unknown) => computerResultSchema.safeParse(value);
export const parseComputerActionRequest = (value: unknown) =>
  computerActionRequestSchema.safeParse(value);
export const parseComputerActionAnswer = (value: unknown) =>
  computerActionAnswerSchema.safeParse(value);

export type ComputerAction = z.infer<typeof computerActionSchema>;
export type ComputerActionInput = z.input<typeof computerActionSchema>;
export type ComputerKey = z.infer<typeof computerKeySchema>;
export type ComputerModifier = (typeof computerModifiers)[number];
export type ComputerPermissions = z.infer<typeof computerPermissionsSchema>;
export type ComputerPlatform = z.infer<typeof computerPlatformSchema>;
export type ComputerRegistration = z.infer<typeof computerRegistrationSchema>;
export type ComputerView = z.infer<typeof computerViewSchema>;
export type ComputerList = z.infer<typeof computerListSchema>;
export type ComputerCommand = z.infer<typeof computerCommandSchema>;
export type ComputerPollAnswer = z.infer<typeof computerPollAnswerSchema>;
export type ComputerResult = z.infer<typeof computerResultSchema>;
export type ComputerActionRequest = z.infer<typeof computerActionRequestSchema>;
export type ComputerActionAnswer = z.infer<typeof computerActionAnswerSchema>;

export function computerActionSummary(action: ComputerAction): string {
  switch (action.kind) {
    case 'screenshot':
      return 'screenshot';
    case 'click':
      return `${action.double ? 'double ' : ''}${action.button} click at ${action.x},${action.y}`;
    case 'move':
      return `move the pointer to ${action.x},${action.y}`;
    case 'type':
      return `type (${action.text.length} chars): ${JSON.stringify(action.text)}`;
    case 'key':
      return `press ${[...action.modifiers, action.key].join('+')}`;
    case 'scroll':
      return `scroll ${action.dx},${action.dy} at ${action.x},${action.y}`;
    case 'release':
      return 'release held keys and mouse buttons';
  }
}

const computerControlSchema = z.object({
  computer: z.object({ id: z.string(), name: z.string() }).nullable(),
  active: z.boolean(),
  stopped: z.boolean(),
});

export type ComputerControl = z.infer<typeof computerControlSchema>;

export const parseComputerControl = (value: unknown) => computerControlSchema.safeParse(value);
export { computerControlSchema };

export function pngSize(bytes: Uint8Array): { width: number; height: number } | null {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 24 || signature.some((byte, index) => bytes[index] !== byte)) {
    return null;
  }
  const read = (at: number): number =>
    ((bytes[at] ?? 0) * 2 ** 24 +
      ((bytes[at + 1] ?? 0) << 16) +
      ((bytes[at + 2] ?? 0) << 8) +
      (bytes[at + 3] ?? 0)) >>>
    0;
  const width = read(16);
  const height = read(20);
  return width > 0 && height > 0 ? { width, height } : null;
}
