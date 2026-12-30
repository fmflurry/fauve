import { z } from 'zod';

const label = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[\p{L}\p{N}_. /’',()+-]+$/u);
const agent = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/);
const model = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/[\]-]{0,99}$/);
const effort = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/);
const location = z.enum(['gateway', 'client', 'cloud']);
export const coderChoices = z.strictObject({
  agent: agent.optional(),
  location: location.optional(),
  machine: label.optional(),
  model: model.optional(),
  effort: effort.optional(),
  tmux: z.boolean().optional(),
});
export type CoderChoices = z.infer<typeof coderChoices>;
const id = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,62}$/);
const binding = z.string().regex(/^[a-f0-9]{64}$/);
export const boardCoderDefaults = z.strictObject({
  target: id,
  binding,
  model: model.optional(),
  effort: effort.optional(),
  tmux: z.boolean().optional(),
  useHarness: z.boolean().optional(),
  ship: z.boolean().optional(),
});
export type BoardCoderDefaults = z.infer<typeof boardCoderDefaults>;
const directory = z
  .string()
  .min(1)
  .max(1024)
  .regex(/^[^\p{Cc}]+$/u);
const fields = {
  id,
  project: label,
  bestFor: label.optional(),
  directory,
  agent,
  model: model.optional(),
  effort: effort.optional(),
};
const target = z
  .strictObject({
    ...fields,
    machine: label,
    location,
    deviceId: z.uuid().optional(),
    adapter: z
      .strictObject({ command: z.string().min(1), args: z.array(z.string()).max(32) })
      .optional(),
  })
  .refine((t) =>
    t.deviceId
      ? t.location === 'client' && !t.adapter
      : t.location === 'gateway' ||
        !!t.adapter ||
        (t.location === 'cloud' && t.agent.startsWith('cloud-')),
  );

export type CodeTarget = z.infer<typeof target>;
export function parseCodeTargets(input: unknown): CodeTarget[] | null {
  const parsed = z.array(target).max(64).safeParse(input);
  if (!parsed.success || new Set(parsed.data.map((t) => t.id)).size !== parsed.data.length)
    return null;
  return parsed.data;
}

const defaultModel = 'agent default';
const sessionTitle = z.object({
  project: label,
  agent,
  model: model.optional(),
  effort: effort.optional(),
  location,
  machine: label,
  tmux: z.boolean(),
});
export type CoderSessionTitle = z.infer<typeof sessionTitle>;

/** The plain-text heading also travels in prompts, approvals and saved reports. */
export function coderSessionTitle(t: CodeTarget, tmux = false): string {
  return [
    t.project,
    t.agent,
    t.model ?? defaultModel,
    ...(t.effort ? ['effort ' + t.effort] : []),
    t.location,
    t.machine,
    ...(tmux ? ['tmux'] : []),
  ].join(' · ');
}

export function readCoderSessionTitle(line: string): CoderSessionTitle | null {
  const [project, agent, model, ...rest] = line.split(' · ', 8);
  const effort = rest[0]?.startsWith('effort ') ? rest.shift()?.slice('effort '.length) : undefined;
  const [location, machine, terminal] = rest;
  if (rest.length < 2 || rest.length > 3 || (terminal !== undefined && terminal !== 'tmux'))
    return null;
  const result = sessionTitle.safeParse({
    project,
    agent,
    model: model === defaultModel ? undefined : model,
    effort,
    location,
    machine,
    tmux: terminal === 'tmux',
  });
  return result.success ? result.data : null;
}

export function codeCommand(text: string): boolean {
  return /^\s*\/(?:code|ship)(?:\s|$)/i.test(text);
}

export const coderEdit = z.strictObject({ ...fields, machineId: z.string().min(1).max(90) });
export const coderChange = z
  .strictObject({
    revision: z.string().max(80),
    useHarness: z.boolean().optional(),
    autoUpdateHarness: z.boolean().optional(),
    checkHarness: z.literal(true).optional(),
    installHarness: z
      .string()
      .regex(/^[a-f0-9]{40}$/)
      .optional(),
    remove: id.optional(),
    save: coderEdit.optional(),
  })
  .refine(
    (v) =>
      [
        v.remove,
        v.save,
        v.useHarness,
        v.autoUpdateHarness,
        v.checkHarness,
        v.installHarness,
      ].filter((x) => x !== undefined).length === 1,
  );
const inventory = z
  .array(
    z.strictObject({
      id: agent,
      label: z.string().min(1).max(100),
      models: z.array(z.strictObject({ id: model, label: z.string().min(1).max(80) })).max(512),
      state: z.enum(['checking', 'ready', 'unknown']),
    }),
  )
  .max(32);
export type CoderInventory = z.infer<typeof inventory>;
export const coderSnapshot = z.object({
  revision: z.string(),
  harness: z.boolean(),
  useHarness: z.boolean().optional(),
  harnessUpdate: z
    .object({
      source: z.enum(['bundled', 'local', 'github', 'custom']).optional(),
      version: z.string().optional(),
      commit: z.string().optional(),
      auto: z.boolean(),
      checking: z.boolean(),
      failed: z.boolean(),
      checkedAt: z.string().optional(),
      available: z.object({ version: z.string(), commit: z.string() }).optional(),
    })
    .optional(),
  self: z.string(),
  machines: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      location,
      online: z.boolean(),
      boardReady: z.boolean().optional(),
      folderChecks: z.boolean().optional(),
      agents: inventory,
    }),
  ),
  targets: z.array(
    coderEdit.extend({
      binding: binding.optional(),
      available: z.boolean(),
      managed: z.boolean(),
      busy: z.boolean(),
    }),
  ),
});
export type CoderSnapshot = z.infer<typeof coderSnapshot>;
export type CoderEdit = z.infer<typeof coderEdit>;
export const coderEfforts = z.array(effort).max(64);
const effortQuery = z.strictObject({ id: z.uuid(), agent, model: model.nullable() });
export type EffortQuery = z.infer<typeof effortQuery>;
const folderQuery = z.strictObject({ id: z.uuid(), directory, git: z.boolean() });
export type FolderQuery = z.infer<typeof folderQuery>;
/** `.fauve-branches.json`. The gateway also checks the names it gives. */
export const branchNames = z.strictObject({
  branch: z.string().max(60),
  defaultType: z
    .string()
    .regex(/^[a-z][a-z0-9-]{0,15}$/)
    .default('feat'),
});
export type BranchNames = z.infer<typeof branchNames>;
export const coderPoll = z.strictObject({
  folderChecks: z.literal(true).optional(),
  folderReply: z.strictObject({ id: z.uuid(), valid: z.boolean() }).optional(),
  effortReply: z.strictObject({ id: z.uuid(), levels: coderEfforts }).optional(),
  verifiedSettings: z.literal(true).optional(),
  cardWorktrees: z.literal(true).optional(),
  cardNames: z.literal(true).optional(),
  name: label,
  instance: z.uuid(),
  inventory: inventory.optional(),
  active: z.array(z.uuid()).max(64),
});
export const coderJob = z.strictObject({
  card: z
    .strictObject({
      id: z.string().min(1).max(100),
      existing: directory.optional(),
      title: z.string().max(500).optional(),
      workItem: z
        .string()
        .regex(/^\d{1,10}$/)
        .optional(),
    })
    .optional(),
  id: z.uuid(),
  project: label,
  directory,
  agent,
  model: model.optional(),
  effort: effort.optional(),
  instructions: z.string().min(1).max(64000),
  prompt: z.string().min(1).max(10000),
});
export type CoderJob = z.infer<typeof coderJob>;
export const coderDispatch = z.object({
  folderChecks: z.literal(true).optional(),
  folderQuery: folderQuery.optional(),
  effortQuery: effortQuery.optional(),
  verifiedSettings: z.literal(true).optional(),
  cardWorktrees: z.literal(true).optional(),
  cardNames: z.literal(true).optional(),
  failureCauses: z.literal(true).optional(),
  jobs: z.array(coderJob),
  active: z.array(z.uuid()),
  refresh: z.boolean(),
  publish: z.boolean(),
});
const count = z.number().finite().nonnegative().nullable();
export const coderEvent = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('starting') }),
  z.strictObject({ kind: z.literal('checkout'), queued: z.boolean() }),
  z.strictObject({ kind: z.literal('permission'), summary: z.string().min(1).max(32000) }),
  z.strictObject({
    kind: z.literal('done'),
    selectedModel: model.optional(),
    text: z.string().max(16000),
    usage: z
      .strictObject({
        inputTokens: count,
        outputTokens: count,
        cacheReadTokens: count,
        cacheWriteTokens: count,
        totalTokens: count,
        cost: count,
        costCurrency: z.string().max(24).nullable(),
      })
      .optional(),
  }),
  z.strictObject({
    kind: z.literal('failed'),
    reason: z.enum(['settings', 'worktree', 'names']).optional(),
    cause: z.string().max(8000).optional(),
  }),
]);
