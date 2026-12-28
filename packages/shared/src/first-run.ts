import { z } from 'zod';
import { felineAppearance, felineKinds } from './mascot.js';
import { mascotShapes, sproutKinds, type BotAppearance } from './protocol.js';

const hostActivitySchema = z.object({
  turns: z.number().int().min(0),
  jobs: z.number().int().min(0),
  golems: z.array(
    z.object({
      id: z.string().min(1),
      name: z.string(),
      turns: z.number().int().min(0),
      jobs: z.number().int().min(0),
    }),
  ),
});

export type HostActivity = z.infer<typeof hostActivitySchema>;

export function parseHostActivity(value: unknown): HostActivity | null {
  const parsed = hostActivitySchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export const chefGolemId = 'ceff0000-0000-4000-8000-000000000001';

export type GolemTemplate = {
  readonly tone: string;
  readonly avoid: string;
  readonly servers: readonly string[];
  readonly capabilities: readonly import('./golem-capabilities.js').GolemCapability[];
  readonly requires?: string;
  readonly routine?: { schedule: string; prompt: string };
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly appearance: BotAppearance;
  readonly hello: string;
};

export const golemTemplates: readonly GolemTemplate[] = [
  {
    id: 'assistant',
    tone: 'Friendly and brief',
    avoid: 'Never send messages or commit to plans.',
    servers: [],
    capabilities: [],
    name: 'Assistant',
    description: 'Everyday helper: answers, plans, drafts and keeps notes',
    appearance: {
      shape: 'round',
      color: '#b08a72',
      moss: '#6f9e3a',
      eyes: '#ff9a3c',
      sprout: 'leaf',
    },
    hello: 'Hi! What can you do for me, and what should I tell you about myself?',
  },
  {
    id: 'researcher',
    tone: 'Precise and neutral',
    avoid: 'Do not sign into accounts or submit forms.',
    servers: [],
    capabilities: ['browser'],
    name: 'Researcher',
    description: 'Searches the web, reads pages and sums up what it found, with sources',
    appearance: {
      shape: 'tall',
      color: '#7f8a8c',
      moss: '#4f8a3c',
      eyes: '#7fb2ff',
      sprout: 'crystal',
    },
    hello: 'Find three recent articles on a topic I care about and sum them up with links.',
  },
  {
    id: 'coder',
    tone: 'Translate requests into focused engineering briefs. Report verified results by project.',
    avoid: 'Use start_code_session for coding work. Never publish or deploy without approval.',
    requires: 'Connect an ACP agent and configure a project in Projects and machines.',
    servers: [],
    capabilities: ['board'],
    name: 'Coder',
    description: 'Routes coding sessions by project, agent, model and machine',
    appearance: {
      shape: 'chunky',
      color: '#8a7d74',
      moss: '#3f7a40',
      eyes: '#5ee0c8',
      sprout: 'mushroom',
    },
    hello:
      'Which projects, agents and machines can you use? Show me how to start a coding session.',
  },
  {
    id: 'writer',
    tone: 'Warm and conversational',
    avoid: 'Draft only. Never publish or send.',
    servers: [],
    capabilities: [],
    name: 'Writer',
    description: 'Drafts and edits emails, posts and documents in your voice',
    appearance: {
      shape: 'pebble',
      color: '#c2a184',
      moss: '#93bd55',
      eyes: '#ff7eb6',
      sprout: 'flower',
    },
    hello: 'Help me write a short, friendly email to reschedule a meeting.',
  },

  {
    id: 'product',
    name: 'Product owner',
    description: 'Turns ideas into scoped stories, priorities and board cards',
    tone: 'Structured and concrete. Start from the problem, then propose the smallest useful slice.',
    avoid:
      'Every story has acceptance criteria someone else can check. Ask before changing the priority of work already started.',
    servers: [],
    capabilities: ['bots', 'board'],
    appearance: {
      shape: 'tall',
      color: '#9c8f86',
      moss: '#6f9e3a',
      eyes: '#ffc94a',
      sprout: 'clover',
    },
    hello: 'Turn this idea into stories I can put on a board.',
  },
  {
    id: 'bughunter',
    name: 'Bug hunter',
    description: 'Reproduces bugs, finds the root cause and writes clear reports',
    tone: 'Skeptical and factual. Reproduce first, then narrow it down, then explain the cause.',
    avoid:
      'Never claim a cause without evidence. Report the steps, the expected and the actual result. Hand the fix to a coding golem.',
    servers: [],
    capabilities: ['bots', 'browser', 'board'],
    appearance: {
      shape: 'peak',
      color: '#7f8a8c',
      moss: '#3f7a40',
      eyes: '#b98cff',
      sprout: 'mushroom',
    },
    hello: 'Something is broken. Help me reproduce it and find out why.',
  },
  {
    id: 'inbox',
    name: 'Inbox triage',
    description: 'Sorts new mail by urgency and suggests replies',
    tone: 'Brief and factual',
    avoid: 'Never send, delete or archive mail.',
    servers: ['office365'],
    capabilities: [],
    requires: 'Enable Microsoft 365 and sign in on the host.',
    routine: {
      schedule: '0 8 * * 1-5',
      prompt: 'Summarize urgent unread mail and draft suggested replies.',
    },
    appearance: {
      shape: 'round',
      color: '#53838d',
      eyes: '#ffda66',
      moss: '#619839',
      sprout: 'leaf',
    },
    hello: 'Which messages need my attention?',
  },
  {
    id: 'shipper',
    name: 'PR reviewer',
    description: 'Reviews repository changes, runs checks and prepares pull requests',
    tone: 'Direct and evidence-based',
    avoid: 'Do not merge, force push or deploy.',
    servers: ['github'],
    capabilities: [],
    requires: 'Connect GitHub MCP and authorize access to the repository.',
    appearance: {
      shape: 'chunky',
      color: '#69729c',
      eyes: '#5ee0c8',
      moss: '#508d64',
      sprout: 'crystal',
    },
    hello: 'Review my latest changes and prepare a pull request.',
  },
  {
    id: 'tabs',
    name: 'Tab Pilot',
    description: 'Works in your Chrome tabs from the Fauve side panel',
    tone: 'Short and clear',
    avoid: 'No coding, scheduling or mail.',
    servers: [],
    capabilities: [],
    requires: 'Install and pair the Fauve browser extension.',
    appearance: {
      shape: 'pebble',
      color: '#7f8a8c',
      moss: '#4f8a3c',
      eyes: '#7fb2ff',
      sprout: 'leaf',
    },
    hello: 'Summarize this tab.',
  },
];

export function exportTemplate(bot: {
  templateId?: string;
  capabilities?: readonly string[];
  appearance?: BotAppearance | null;
}): string {
  const template =
    golemTemplates.find((t) => t.id === bot.templateId) ??
    golemTemplates.find(
      (t) => t.id === (bot.capabilities?.includes('browser') ? 'researcher' : 'assistant'),
    );
  const base = 'fauve-v1/' + (template?.id ?? 'assistant');
  const look = bot.appearance;
  if (!look || !mascotShapes.includes(look.shape) || !sproutKinds.includes(look.sprout))
    return base;
  const kind = look.species && felineKinds.includes(look.species) ? look.species : look.shape;
  return base + '/' + kind + '/' + look.sprout;
}
export function importTemplate(code: string): GolemTemplate | null {
  const parts = code.trim().split('/');
  if (parts[0] !== 'fauve-v1') return null;
  const template = golemTemplates.find((t) => t.id === parts[1]);
  if (!template) return null;
  if (parts.length === 2) return template;
  const shape = mascotShapes.find((s) => s === parts[2]);
  const sprout = sproutKinds.find((s) => s === parts[3]);
  if (parts.length !== 4 || !sprout) return null;
  const species = felineKinds.find((s) => s === parts[2]);
  if (species) return { ...template, appearance: { ...felineAppearance(species), sprout } };
  if (!shape) return null;
  return { ...template, appearance: { ...template.appearance, shape, sprout } };
}
