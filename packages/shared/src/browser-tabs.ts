import { z } from 'zod';
import { parseGolemTabEvent, type GolemTabEvent } from './golem-browser.js';

export const tabCommandTimeoutMs = 120_000;
export const tabApprovalMs = 110_000;

export const tabLimits = {
  tabs: 50,
  url: 8_192,
  title: 500,
  browserName: 60,
  botName: 200,
  css: 2_000,
  targetText: 500,
  typeText: 10_000,
  key: 64,
  scroll: 100_000,
  waitMs: 30_000,
  coordinate: 100_000,
  snapshotText: 40_000,
  snapshotElements: 400,
  resultText: 64_000,
  image: 800_000,
  error: 2_000,
} as const;

export const tabIdPattern = /^[0-9]{1,12}$/;

const tabIdSchema = z.string().regex(tabIdPattern);

const hiddenCharacter = /[\p{Cf}\p{Co}\p{Cn}\p{Cs}\p{Zl}\p{Zp}]/u;
const controlCharacter = /[^\P{Cc}\t\n]/u;

const shownText = (max: number, min = 1) =>
  z
    .string()
    .min(min)
    .max(max)
    .refine((text) => !hiddenCharacter.test(text) && !controlCharacter.test(text), {
      message: 'The text has hidden or control characters',
    });

const webUrlSchema = z
  .string()
  .min(1)
  .max(tabLimits.url)
  .refine((value) => URL.canParse(value) && /^https?:$/.test(new URL(value).protocol), {
    message: 'Only http and https addresses',
  });

const tabSchema = z.object({
  id: tabIdSchema,
  url: z.string().max(tabLimits.url),
  title: z.string().max(tabLimits.title),
  active: z.boolean(),
});

const tabTargetSchema = z.union([
  z.strictObject({ ref: z.string().regex(/^e[0-9]{1,4}$/) }),
  z.strictObject({ css: shownText(tabLimits.css) }),
  z.strictObject({ text: shownText(tabLimits.targetText) }),
  z.strictObject({
    x: z.number().finite().min(0).max(tabLimits.coordinate),
    y: z.number().finite().min(0).max(tabLimits.coordinate),
  }),
]);

const keySchema = z
  .string()
  .min(1)
  .max(tabLimits.key)
  .regex(/^((Alt|Control|Ctrl|Meta|Cmd|Shift)\+)*([A-Za-z][A-Za-z0-9]*|[!-~ ])$/, {
    message: 'Unknown key',
  });

const onTab = { tabId: tabIdSchema.optional() };

const tabCommandSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('open'), url: webUrlSchema }),
  z.strictObject({ kind: z.literal('navigate'), ...onTab, url: webUrlSchema }),
  z.strictObject({ kind: z.literal('back'), ...onTab }),
  z.strictObject({ kind: z.literal('forward'), ...onTab }),
  z.strictObject({ kind: z.literal('reload'), ...onTab }),
  z.strictObject({ kind: z.literal('snapshot'), ...onTab }),
  z.strictObject({ kind: z.literal('screenshot'), ...onTab }),
  z.strictObject({ kind: z.literal('click'), ...onTab, target: tabTargetSchema }),
  z.strictObject({
    kind: z.literal('type'),
    ...onTab,
    target: tabTargetSchema,
    text: shownText(tabLimits.typeText, 0),
    submit: z.boolean().default(false),
  }),
  z.strictObject({ kind: z.literal('press'), ...onTab, key: keySchema }),
  z.strictObject({
    kind: z.literal('scroll'),
    ...onTab,
    dx: z.number().finite().min(-tabLimits.scroll).max(tabLimits.scroll).default(0),
    dy: z.number().finite().min(-tabLimits.scroll).max(tabLimits.scroll),
  }),
  z
    .strictObject({
      kind: z.literal('wait_for'),
      ...onTab,
      text: shownText(tabLimits.targetText).optional(),
      ms: z.number().int().min(0).max(tabLimits.waitMs).optional(),
    })
    .refine((command) => (command.text === undefined) !== (command.ms === undefined), {
      message: 'Give text or ms',
    }),
  z.strictObject({ kind: z.literal('close_tab'), ...onTab }),
]);

const tabCommandEventSchema = z.strictObject({
  type: z.literal('tab.command'),
  id: z.uuid(),
  botId: z.string().min(1).max(128),
  botName: z.string().max(tabLimits.botName),
  command: tabCommandSchema,
});

const tabPresenceSchema = z.strictObject({
  name: shownText(tabLimits.browserName),
  tabs: z.array(tabSchema).max(tabLimits.tabs),
});

const base64 = z
  .string()
  .min(1)
  .max(tabLimits.image)
  .regex(/^[A-Za-z0-9+/]+={0,2}$/);

const tabResultSchema = z.strictObject({
  text: z.string().max(tabLimits.resultText),
  image: base64.nullable(),
  tab: tabSchema.nullable(),
});

export const tabFailureCodes = ['denied', 'not-found', 'timeout', 'failed'] as const;

export const tabOwnerDeniedError = 'The owner denied this action in the Fauve side panel.';

const tabAnswerSchema = z.union([
  z.strictObject({ ok: z.literal(true), result: tabResultSchema }),
  z.strictObject({
    ok: z.literal(false),
    code: z.enum(tabFailureCodes),
    error: z.string().max(tabLimits.error),
  }),
]);

const tabBrowserViewSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(tabLimits.browserName),
  tabs: z.array(tabSchema),
});

export const parseTabBrowserView = (value: unknown) => tabBrowserViewSchema.safeParse(value);
export const parseTabCommand = (value: unknown) => tabCommandSchema.safeParse(value);
export const parseTabCommandEvent = (value: unknown) => tabCommandEventSchema.safeParse(value);
export const parseTabPresence = (value: unknown) => tabPresenceSchema.safeParse(value);
export const parseTabAnswer = (value: unknown) => tabAnswerSchema.safeParse(value);

export type ClientTab = z.infer<typeof tabSchema>;
export type TabTarget = z.infer<typeof tabTargetSchema>;
export type TabCommand = z.infer<typeof tabCommandSchema>;
export type TabCommandInput = z.input<typeof tabCommandSchema>;
export type TabCommandKind = TabCommand['kind'];
export type TabCommandEvent = z.infer<typeof tabCommandEventSchema>;
export type TabPresence = z.infer<typeof tabPresenceSchema>;
export type TabResult = z.infer<typeof tabResultSchema>;
export type TabFailureCode = (typeof tabFailureCodes)[number];
export type TabAnswer = z.infer<typeof tabAnswerSchema>;
export type TabBrowserView = z.infer<typeof tabBrowserViewSchema>;

export function describeTabTarget(target: TabTarget): string {
  if ('ref' in target) {
    return `[${target.ref}]`;
  }
  if ('css' in target) {
    return `the element ${JSON.stringify(target.css)}`;
  }
  if ('text' in target) {
    return `"${target.text}"`;
  }
  return `the point ${Math.round(target.x)},${Math.round(target.y)}`;
}

export function tabCommandSummary(command: TabCommand): string {
  switch (command.kind) {
    case 'open':
      return `Open ${command.url} in a new tab`;
    case 'navigate':
      return `Go to ${command.url}`;
    case 'back':
      return 'Go back';
    case 'forward':
      return 'Go forward';
    case 'reload':
      return 'Reload the page';
    case 'snapshot':
      return 'Read the page (text and controls)';
    case 'screenshot':
      return 'Take a screenshot of the visible page';
    case 'click':
      return `Click ${describeTabTarget(command.target)}`;
    case 'type':
      return `Type ${JSON.stringify(command.text)} into ${describeTabTarget(command.target)}${
        command.submit ? ', then press Enter' : ''
      }`;
    case 'press':
      return `Press ${command.key}`;
    case 'scroll':
      return `Scroll ${command.dy >= 0 ? 'down' : 'up'} ${Math.abs(Math.round(command.dy))} px${
        command.dx !== 0
          ? ` and ${command.dx > 0 ? 'right' : 'left'} ${Math.abs(Math.round(command.dx))} px`
          : ''
      }`;
    case 'wait_for':
      return command.text !== undefined
        ? `Wait until the page shows "${command.text}"`
        : `Wait ${command.ms ?? 0} ms`;
    case 'close_tab':
      return 'Close the tab';
  }
}

export function presenceUrl(url: string): string {
  if (!URL.canParse(url)) {
    return '';
  }
  const parsed = new URL(url);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return '';
  }
  parsed.search = '';
  parsed.hash = '';
  parsed.username = '';
  parsed.password = '';
  return parsed.toString().slice(0, tabLimits.url);
}

export function consumeTabStream(buffer: string): {
  readonly events: TabCommandEvent[];
  readonly golem: GolemTabEvent[];
  readonly unknown: string[];
  readonly rest: string;
} {
  const separator = '\n\n';
  const end = buffer.lastIndexOf(separator);
  if (end === -1) {
    return { events: [], golem: [], unknown: [], rest: buffer };
  }
  const events: TabCommandEvent[] = [];
  const golem: GolemTabEvent[] = [];
  const unknown: string[] = [];
  for (const frame of buffer.slice(0, end).split(separator)) {
    const data = frame
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice('data:'.length).trim())
      .join('\n');
    if (data.length === 0) {
      continue;
    }
    let value: unknown;
    try {
      value = JSON.parse(data);
    } catch {
      continue;
    }
    const parsed = tabCommandEventSchema.safeParse(value);
    if (parsed.success) {
      events.push(parsed.data);
      continue;
    }
    const golemEvent = parseGolemTabEvent(value);
    if (golemEvent.success) {
      golem.push(golemEvent.data);
      continue;
    }
    const id = typeof value === 'object' && value !== null ? Reflect.get(value, 'id') : null;
    if (typeof id === 'string' && z.uuid().safeParse(id).success) {
      unknown.push(id);
    }
  }
  return { events, golem, unknown, rest: buffer.slice(end + separator.length) };
}
