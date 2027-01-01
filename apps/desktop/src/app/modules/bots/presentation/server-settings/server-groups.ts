import { translate } from '@/core/i18n';
import { matchesName } from '@/modules/bots/core/rules/name-search';
import { partIcons } from '../part-icons';

const recognition =
  'Voice recognition dictation speech parakeet qwen voxtral mistral model stt transcription vocabulary';
const conversation =
  'Conversation calls spoken replies speech synthesis engine speed rate realtime real-time tts kokoro siwis memories';

export function voicePanel(query: string, dictationLink: boolean) {
  if (!query) return dictationLink ? 'recognition' : undefined;
  const recognitionMatch = matchesName(`This server Voice ${recognition}`, query);
  const conversationMatch = matchesName(`This server Voice ${conversation}`, query);
  if (recognitionMatch === conversationMatch) return undefined;
  return recognitionMatch ? 'recognition' : 'conversation';
}

const groups = [
  {
    id: 'identity',
    get title() {
      return translate('Identity');
    },
    get hint() {
      return translate('Your name, server name and picture');
    },
    keywords: 'about you display nickname preferred first name prénom surnom image',
    icon: 'M15 8a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM5 20v-1a7 5 0 0 1 14 0v1',
  },
  {
    id: 'models',
    get title() {
      return translate('Models & defaults');
    },
    get hint() {
      return translate('Provider, effort, routines and fallback');
    },
    keywords: 'provider reasoning default model',
    icon: 'M4 6h6m4 0h6M4 12h10m4 0h2M4 18h2m4 0h10M10 4v4m4 2v4m-8 2v4',
  },
  {
    id: 'behaviour',
    get title() {
      return translate('Behaviour & approvals');
    },
    get hint() {
      return translate('Autonomy, routines, sessions and browser');
    },
    keywords:
      'behavior autonomous approval timeout scheduled scheduler routing model chrome agent sessions parallel parallelism limit limite parallèle',
    icon: 'M12 3 4 6v5c0 5 4 8 8 10 4-2 8-5 8-10V6zM9 12l2 2 4-4',
  },
  {
    id: 'agents',
    get title() {
      return translate('Agents');
    },
    get hint() {
      return translate('Install agents and check for updates');
    },
    keywords: 'claude code codex opencode antigravity gemini mistral vibe grok xai',
    icon: 'M4 5h16v14H4zM8 9l3 3-3 3m5 0h3',
  },
  {
    id: 'shared',
    get title() {
      return translate('Shared by every agent');
    },
    get hint() {
      return translate('Memory, files, skills and MCP servers');
    },
    keywords: 'skill library',
    icon: partIcons.workspace,
  },
  {
    id: 'connectors',
    get title() {
      return translate('Connectors & network');
    },
    get hint() {
      return translate('Apps and private network MCP');
    },
    keywords:
      'apple macos mail calendar contacts reminders notes messages safari microsoft 365 office365 outlook onedrive tailnet http https vpn tailscale',
    icon: partIcons.mcp,
  },
  {
    id: 'devices',
    get title() {
      return translate('Devices');
    },
    get hint() {
      return translate('Pair a device and manage notifications');
    },
    keywords: 'phone pairing qr code push',
    icon: 'M7 3h10v18H7zM11 18h2',
  },
  {
    id: 'voice',
    get title() {
      return translate('Voice');
    },
    get hint() {
      return translate('Voice recognition and conversation');
    },
    keywords: `${recognition} ${conversation}`,
    icon: 'M9 6a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0zM5 11v1a7 7 0 0 0 14 0v-1M12 19v3',
  },
] as const;

export type ServerGroupId = (typeof groups)[number]['id'];

function searchText(group: (typeof groups)[number]): string {
  return `${group.title} ${group.hint} ${group.keywords}`;
}

export function serverKeywords() {
  return `gateway version update restart ${groups.map(searchText).join(' ')}`;
}

export function serverGroups(query: string, desktop: boolean) {
  const matches = groups.filter((group) =>
    matchesName(`This server ${translate('This server')} ${searchText(group)}`, query),
  );
  const ordered = [...matches, ...groups.filter((group) => !matches.includes(group))];
  return {
    items: ordered.map((group) =>
      desktop && group.id === 'devices'
        ? { ...group, hint: translate('Pair a phone or computer') }
        : group,
    ),
    single: matches.length === 1 ? matches[0]?.id : undefined,
  };
}
