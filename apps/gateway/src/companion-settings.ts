import { isDeepStrictEqual } from 'node:util';
import {
  agendaId,
  agendaCommand,
  evaluatePluginImport,
  golemTemplates,
  parseCreateBotRequest,
  parseShoppingChange,
  pluginCommand,
  type Bot,
  type CreateBotRequest,
  type ServerSettings,
  type UpdateServerSettingsRequest,
  type UserPluginManifest,
} from '@fauve/shared';
import { agendaRequest } from './agenda.js';
import type { BotStore } from './store.js';

export type Proposal = { readonly summary: string; apply(): string | Promise<string> };
export type InstallTemplate = (request: CreateBotRequest) => Bot | 'installed' | null;
type Args = Record<string, unknown>;
const stale = 'Target changed or unavailable. No change made.';
export const editable: readonly (keyof ServerSettings)[] = [
  'name',
  'preferredName',
  'scheduler',
  'approvalTimeoutMs',
  'orchestration',
  'browserBackend',
  'speech',
  'defaultAgent',
  'defaultModel',
  'defaultEffort',
  'routineModel',
  'orchestratorModel',
  'providerFallbacks',
  'sessionsRunningMax',
  'usageRetentionDays',
  'companionManner',
];

export type PrepareSettings = (value: Args) => Promise<{
  patch: UpdateServerSettingsRequest;
  agentChanged: boolean;
  listChanged: boolean;
  apply(): ServerSettings;
} | null>;

export async function serverChange(
  prepare: PrepareSettings,
  settings: () => ServerSettings,
  discovered: ServerSettings | undefined,
  change: Args,
  allowed: () => boolean,
): Promise<Proposal | null> {
  if (!discovered || !Object.keys(change).every((k) => editable.some((field) => k === field)))
    return null;
  const plan = await prepare(change);
  if (!plan) return null;
  const keys = new Set(Object.keys(plan.patch));
  if (['defaultAgent', 'defaultModel', 'defaultEffort', 'routineModel'].some((k) => keys.has(k))) {
    keys.add('defaultAgent');
    keys.add('defaultModel');
    keys.add('defaultEffort');
  }
  const pick = (values: ServerSettings) =>
    Object.fromEntries([...keys].map((k) => [k, Reflect.get(values, k)]));
  const before = pick(discovered);
  const unchanged = () => allowed() && isDeepStrictEqual(before, pick(settings()));
  if (!unchanged()) return null;
  return {
    summary: [
      'Change this server?',
      'Current ' + JSON.stringify(before),
      'Requested ' + JSON.stringify(plan.patch),
      ...(plan.agentChanged
        ? ['Switching the default agent stops affected turns and clears their approval rules.']
        : []),
      ...(plan.listChanged
        ? ['This resets model and effort overrides on agents inheriting the default.']
        : []),
      ...(plan.patch.usageRetentionDays !== undefined
        ? ['Older usage records may be deleted.']
        : []),
    ].join('\n'),
    async apply() {
      if (!unchanged()) return stale;
      const fresh = await prepare(change);
      if (
        !fresh ||
        !unchanged() ||
        !isDeepStrictEqual(fresh.patch, plan.patch) ||
        plan.agentChanged !== fresh.agentChanged ||
        plan.listChanged !== fresh.listChanged
      )
        return stale;
      fresh.apply();
      return 'Updated server settings.';
    },
  };
}

function pluginChange(store: BotStore, { id, enabled }: Args) {
  if (typeof id !== 'string' || typeof enabled !== 'boolean') return null;
  const action = enabled ? 'Enable' : 'Disable';
  if (id === agendaId) {
    const before = store.agenda.read();
    const cmd = agendaCommand.safeParse({ type: 'enable', enabled, revision: before.revision });
    if (!cmd.success || before.enabled === enabled) return null;
    return {
      summary:
        action +
        ' Agenda Fauve? Existing agent access stays ' +
        (before.agents ? 'on' : 'off') +
        '. Calendar selections and rules stay in place.',
      async apply() {
        const result = await agendaRequest(store, undefined, cmd.data);
        return result.error ? stale : 'Updated Agenda Fauve.';
      },
    };
  }
  if (id === 'builtin:shopping') {
    const parsed = parseShoppingChange({ type: 'enable', enabled });
    const before = store.shopping.read();
    if (!parsed.success || before.enabled === enabled) return null;
    return {
      summary: action + ' Shopping List?',
      apply() {
        if (store.shopping.read().revision !== before.revision) return stale;
        return typeof store.shopping.update(parsed.data) === 'string'
          ? stale
          : 'Updated Shopping List.';
      },
    };
  }
  const definition = store.userPlugins.definitions().find((p) => p.manifest.id === id);
  if (!definition || definition.enabled === enabled) return null;
  const cmd = pluginCommand.safeParse({
    type: 'enable',
    pluginId: id,
    enabled,
    revision: definition.revision,
  });
  if (!cmd.success) return null;
  return {
    summary:
      action +
      ' ' +
      JSON.stringify(definition.manifest.name) +
      ' (' +
      id +
      ')? Existing grants stay in place.',
    apply: () =>
      store.userPlugins.change(cmd.data) ? stale : (enabled ? 'Enabled ' : 'Disabled ') + id + '.',
  };
}

export function propose(
  store: BotStore,
  install: InstallTemplate,
  area: string,
  change: Args,
  catalog: readonly UserPluginManifest[],
): Proposal | null {
  const keys = Object.keys(change);
  if (area === 'plugins' && keys.length === 2) return pluginChange(store, change);
  if (area !== 'marketplace' || keys.length !== 1) return null;
  if (typeof change['installGolem'] === 'string') {
    const entry = golemTemplates.find((t) => t.id === change['installGolem']);
    if (!entry) return null;
    const parsed = parseCreateBotRequest({
      template: { id: entry.id, routine: false },
      name: entry.name,
    });
    const exists = () =>
      store.listBots().some((b) => b.templateId === entry.id || b.name === entry.name);
    if (!parsed.success || exists()) return null;
    return {
      summary:
        'Install Marketplace agent ' +
        entry.name +
        ' (' +
        entry.id +
        ') with its skill, without a routine? ' +
        entry.description +
        '\nCapabilities ' +
        JSON.stringify(entry.capabilities),
      apply() {
        if (exists()) return stale;
        const bot = install(parsed.data);
        return bot && typeof bot !== 'string' ? 'Installed ' + entry.name + '.' : stale;
      },
    };
  }
  const manifest = catalog.find((m) => m.id + '@' + m.version === change['installPlugin']);
  if (!manifest || store.userPlugins.read(manifest.id)) return null;
  const check = evaluatePluginImport(manifest);
  if (!check.ok) return null;
  const cmd = pluginCommand.safeParse({ type: 'install', manifest: check.manifest });
  if (!cmd.success) return null;
  return {
    summary:
      'Install and enable this Marketplace plugin locally with no imported rows or new grants? The private companion can read enabled plugins.\n' +
      JSON.stringify(check.manifest),
    apply: () => (store.userPlugins.change(cmd.data) ? stale : 'Installed ' + manifest.id + '.'),
  };
}
