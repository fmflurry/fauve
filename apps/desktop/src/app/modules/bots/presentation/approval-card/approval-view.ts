import { translate } from '@/core/i18n';
import type { Approval } from '@fauve/shared';

export type ApprovalView = {
  readonly title: string;
  readonly hint?: string;
  readonly what: string | null;
  readonly details: string;
  readonly folded: boolean;
  readonly label: string;
};

const agentTitles: Readonly<Record<string, string>> = {
  get read() {
    return translate('Read files');
  },
  get edit() {
    return translate('Edit files');
  },
  get delete() {
    return translate('Delete files');
  },
  get move() {
    return translate('Move files');
  },
  get search() {
    return translate('Search files');
  },
  get execute() {
    return translate('Run a command');
  },
  get think() {
    return translate('Think it through');
  },
  get fetch() {
    return translate('Open a web page');
  },
  get switch_mode() {
    return translate('Switch mode');
  },
  get other() {
    return translate('Use a tool');
  },
};

const agentSummary = /^agent_tool_([a-z_]+): ([^\s[(]+)/;

const labelMaxLength = 80;

function clipped(text: string, fallback: string): string {
  const line = [...text.replace(/\s+/g, ' ').trim()];
  const head =
    line.length <= labelMaxLength
      ? line.join('')
      : `${line.slice(0, labelMaxLength).join('').trimEnd()}…`;
  const name = head.trim();
  return name === '' ? fallback : name;
}

export function approvalView(approval: Approval): ApprovalView {
  const coder = /^agent_tool_coder_([a-z_]+)_[a-f0-9]{32}$/.exec(approval.action)?.[1];
  if (coder) {
    const launch = coder === 'launch';
    const title = launch
      ? translate('Start a coding session')
      : (agentTitles[coder] ?? translate('Use a coding tool'));
    return {
      title,
      what: null,
      details: approval.argsSummary,
      folded: false,
      label: clipped(approval.argsSummary, title),
      hint: launch
        ? translate(
            'Always allow starts future sessions on this destination. Tool permissions stay separate.',
          )
        : translate(
            'Always allow covers this type of action on this destination across coding sessions.',
          ),
    };
  }
  const agent = agentSummary.exec(approval.argsSummary);
  if (approval.action.startsWith('agent_tool_') && agent?.[1] !== undefined) {
    const what = agent[2] ?? null;
    const details = approval.argsSummary.slice(`agent_tool_${agent[1]}: `.length);
    const title = agentTitles[agent[1]] ?? translate('Use a tool');
    return {
      title,
      what,
      details,
      folded: true,
      label: clipped(details, title),
    };
  }
  if (approval.action.startsWith('mcp:')) {
    const what = approval.action.slice('mcp:'.length);
    return {
      title: translate('Call an MCP tool'),
      what,
      details: approval.argsSummary,
      folded: false,
      label: clipped(`${what}: ${approval.argsSummary}`, what),
    };
  }
  const words = approval.action.replace(/^agent_/, '').replace(/_/g, ' ');
  const title =
    approval.action === 'bot_delete'
      ? translate('Delete golem')
      : approval.action === 'channel_delete'
        ? translate('Delete channel')
        : words.charAt(0).toUpperCase() + words.slice(1);
  return {
    title,
    what: null,
    details: approval.argsSummary,
    folded: false,
    label: clipped(approval.argsSummary, title),
  };
}
