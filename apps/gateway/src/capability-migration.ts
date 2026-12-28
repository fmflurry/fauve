import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { golemCapabilities, type GolemCapability } from '@fauve/shared';
import { claudeProjectFolder } from './agent-root-migration.js';
import type { BotStore } from './store.js';

export const chiefGolemNames: readonly string[] = ['Chef des Golems', 'Chief of Staff'];

export type CapabilityMigration = {
  readonly store: BotStore;
  readonly agentRoots: readonly string[];
  readonly claudeProjects: string;
  readonly profilesRoot: string | null;
  readonly log: (line: string) => void;
};

export type CapabilityDecision = {
  readonly botId: string;
  readonly capabilities: readonly GolemCapability[];
  readonly reason: 'chief' | 'never replied' | 'used' | 'unreadable logs';
};

const skillHints: Readonly<Record<Exclude<GolemCapability, 'bots'>, RegExp>> = {
  browser:
    /fauve-browser|browser_(open|click|type|read)|\bbrowser\b|navigateur|website|site web|web ?page|page web|\bnavigat|https?:\/\//i,
  computer:
    /fauve-computer|computer_[a-z]+|\bordinateur|\bcomputer\b|\bmac\b|macbook|mac mini|écran|\bscreen/i,
  board: /fauve-board|list_boards|add_cards|\bboards?\b|tableau|kanban|\bcards?\b|\bcartes?\b/i,
};

const transcriptTool = /mcp__fauve-(browser|computer|board|bots)__/g;

export function migrateGolemCapabilities(deps: CapabilityMigration): CapabilityDecision[] {
  const decisions: CapabilityDecision[] = [];
  const settings = deps.store.readSettings();
  for (const botId of deps.store.golemsWithoutCapabilities()) {
    const bot = deps.store.getBot(botId);
    if (bot === null) {
      continue;
    }
    const decision = decide(deps, botId, bot.name, bot.agent ?? settings.defaultAgent ?? null);
    deps.store.updateBot(botId, { capabilities: decision.capabilities });
    decisions.push(decision);
    deps.log(
      `golem capabilities: ${bot.name} (${botId}) keeps ${decision.capabilities.join(', ') || 'none'} (${decision.reason})`,
    );
  }
  return decisions;
}

function decide(
  deps: CapabilityMigration,
  botId: string,
  name: string,
  agent: string | null,
): CapabilityDecision {
  const all = [...golemCapabilities];
  if (chiefGolemNames.includes(name)) {
    return { botId, capabilities: all, reason: 'chief' };
  }
  const activity = deps.store.golemActivity(botId);
  if (!activity.replied) {
    return { botId, capabilities: ['bots'], reason: 'never replied' };
  }
  const used = new Set<GolemCapability>(['bots']);
  for (const skill of deps.store.listEnabledSkills(botId)) {
    for (const capability of Object.keys(skillHints) as (keyof typeof skillHints)[]) {
      if (skillHints[capability].test(skill.body)) {
        used.add(capability);
      }
    }
  }
  for (const action of activity.actions) {
    if (action.startsWith('agent_browser_')) {
      used.add('browser');
    }
    if (action.startsWith('agent_computer_')) {
      used.add('computer');
    }
  }
  if (deps.profilesRoot !== null && existsSync(path.join(deps.profilesRoot, botId))) {
    used.add('browser');
  }
  const tools = agent === 'claude' ? transcriptServers(deps, botId) : null;
  if (tools === null) {
    return { botId, capabilities: all, reason: 'unreadable logs' };
  }
  for (const capability of tools) {
    used.add(capability);
  }
  return {
    botId,
    capabilities: golemCapabilities.filter((capability) => used.has(capability)),
    reason: 'used',
  };
}

function transcriptServers(deps: CapabilityMigration, botId: string): Set<GolemCapability> | null {
  let found = false;
  const servers = new Set<GolemCapability>();
  for (const root of new Set(deps.agentRoots)) {
    const folder = path.join(deps.claudeProjects, claudeProjectFolder(path.join(root, botId)));
    let names: string[];
    try {
      names = readdirSync(folder).filter((name) => name.endsWith('.jsonl'));
    } catch {
      continue;
    }
    for (const name of names) {
      const file = path.join(folder, name);
      try {
        if (!statSync(file).isFile()) {
          continue;
        }
        const text = readFileSync(file, 'utf8');
        found = true;
        for (const match of text.matchAll(transcriptTool)) {
          servers.add(match[1] as GolemCapability);
        }
      } catch {
        // An unreadable file counts as no transcript; another one may still be read.
      }
    }
  }
  return found ? servers : null;
}
