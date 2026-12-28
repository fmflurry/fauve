import { translate } from '@/core/i18n';
import type { RoutineView } from '@fauve/shared';
import type { BotContextView } from '@/modules/bots/core/ports/bot-context.port';

export type PanelTab = 'golem' | 'memory' | 'skills' | 'mcp' | 'workspace' | 'browser' | 'routines';

export const panelTabOptions: readonly { readonly id: PanelTab; readonly label: string }[] = [
  {
    id: 'golem',
    get label() {
      return translate('Agent');
    },
  },
  {
    id: 'memory',
    get label() {
      return translate('Memory');
    },
  },
  {
    id: 'skills',
    get label() {
      return translate('Skills');
    },
  },
  { id: 'mcp', label: 'MCP' },
  {
    id: 'workspace',
    get label() {
      return translate('Files');
    },
  },
  {
    id: 'browser',
    get label() {
      return translate('Browser');
    },
  },
  {
    id: 'routines',
    get label() {
      return translate('Routines');
    },
  },
];

export function panelTabLabel(tab: PanelTab): string {
  return panelTabOptions.find((option) => option.id === tab)?.label ?? translate('Agent');
}

export function panelTabs(
  context: BotContextView,
): readonly { readonly id: PanelTab; readonly label: string; readonly summary: string }[] {
  return panelTabOptions.map((option) => ({
    ...option,
    summary: panelTabSummary(option.id, context),
  }));
}

export type GolemMenuItem = {
  readonly id: PanelTab;
  readonly label: string;
  readonly summary: string;
};

export function golemMenu(
  context: BotContextView,
  openTabs: readonly PanelTab[],
): {
  readonly tabs: readonly GolemMenuItem[];
  readonly browser: GolemMenuItem;
  readonly settings: GolemMenuItem;
} {
  return {
    tabs: openTabs
      .filter((tab) => tab !== 'golem' && tab !== 'browser')
      .map((tab) => ({
        id: tab,
        label: panelTabLabel(tab),
        summary: panelTabSummary(tab, context),
      })),
    browser: {
      id: 'browser',
      label: translate('Browser control'),
      summary: browserLabel(context.browserPhase),
    },
    settings: {
      id: 'golem',
      label: translate('Settings'),
      summary: translate('Name, model, and every part'),
    },
  };
}

export function isPanelTab(value: unknown): value is PanelTab {
  return panelTabOptions.some((option) => option.id === value);
}

export function panelTabSummary(tab: PanelTab, context: BotContextView): string {
  switch (tab) {
    case 'golem':
      return translate('Name, description, style');
    case 'memory':
      return context.memory;
    case 'skills':
      return context.skills;
    case 'mcp':
      return context.mcp;
    case 'workspace':
      return context.workspace;
    case 'browser':
      return browserLabel(context.browserPhase);
    case 'routines':
      return routinesSummary(context.routines);
  }
}

function browserLabel(phase: string): string {
  if (phase === 'taken_over') {
    return translate('Taken over');
  }
  if (phase === 'signing_in') {
    return translate('Signing in on the host');
  }
  return phase === 'open' ? translate('Open|state') : translate('Closed');
}

function routinesSummary(routines: readonly RoutineView[]): string {
  const first = routines[0];
  if (first === undefined) {
    return translate('No routines');
  }
  const when = first.kind === 'cron' ? (first.schedule ?? 'cron') : 'webhook';
  const quiet = first.quiet ? 'quiet' : translate('in the chat');
  return routines.length === 1
    ? `${first.name} · ${when} · ${quiet}`
    : `${routines.length} routines`;
}
