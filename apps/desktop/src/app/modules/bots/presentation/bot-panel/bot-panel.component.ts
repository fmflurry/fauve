import { HarnessLogo } from '../harness-logo.directive';
import { translate } from '@/core/i18n';
import { ToolKeys } from '../atelier/tool-keys.component';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  Injector,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import {
  botDescriptionMaxLength,
  botNameMaxLength,
  doctorGolemId,
  golemCapabilities,
  golemCapabilityHints,
  golemCapabilityLabels,
  felineLooks,
  mascotAppearance,
  notificationGuidanceMaxLength,
  type Bot,
  type BotAppearance,
  type GolemCapability,
  type NotificationLevel,
  type ProviderFallbackEntry,
} from '@fauve/shared';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { ContextGaugeFacade } from '@/modules/bots/application/facades/context-gauge.facade';
import {
  contextChoice,
  contextChoiceLabel,
  contextChoices,
  contextPatch,
  type ContextChoice,
} from '@/modules/bots/core/rules/context-gauge';
import { FallbackChoicesFacade } from '@/modules/bots/application/facades/fallback-choices.facade';
import { FallbackListEditor } from '@/modules/bots/presentation/fallback-list/fallback-list.component';
import { defaultFallbackList, fallbackRequest } from '@/modules/bots/core/rules/fallback-list';
import { panelTabs, type PanelTab } from '@/modules/bots/core/rules/panel-tabs';
import { SidebarState } from '@/modules/bots/core/rules/sidebar-state';
import {
  ContextDetail,
  type ContextKind,
} from '@/modules/bots/presentation/context-detail/context-detail.component';
import { Workbench } from '@/modules/bots/presentation/atelier/workbench.component';
import { focusRow } from '@/modules/bots/presentation/drill-focus';
import { partIcons } from '@/modules/bots/presentation/part-icons';
import { StyleCreator } from '@/modules/bots/presentation/style-creator/style-creator.component';
import { inputValue } from '@/modules/bots/presentation/input-value';

const sheetDismissDistance = 80;

const contextKinds: Readonly<Record<string, ContextKind>> = {
  memory: 'memory',
  skills: 'skills',
  mcp: 'mcp',
  workspace: 'workspace',
  browser: 'browser',
  routines: 'routines',
};

const groupTabs: readonly { readonly label: string; readonly tabs: readonly PanelTab[] }[] = [
  {
    get label() {
      return translate('Knows');
    },
    tabs: ['memory', 'skills', 'workspace'],
  },
  {
    get label() {
      return translate('Does');
    },
    tabs: ['routines', 'browser', 'mcp'],
  },
];

const icons: Readonly<Record<PanelTab, string>> = {
  golem:
    'M12 15a3 3 0 100-6 3 3 0 000 6zM19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z',
  ...partIcons,
  browser:
    'M12 21a9 9 0 100-18 9 9 0 000 18zM3 12h18M12 3c2.5 3 2.5 15 0 18M12 3c-2.5 3-2.5 15 0 18',
  routines: 'M12 21a9 9 0 100-18 9 9 0 000 18zM12 7v5l3 2',
};

const notificationOptions: readonly {
  readonly level: NotificationLevel;
  readonly label: string;
  readonly summary: string;
}[] = [
  {
    level: 'full',
    get label() {
      return translate('Full');
    },
    get summary() {
      return translate('Every finished reply, and whenever it needs you');
    },
  },
  {
    level: 'sparse',
    get label() {
      return translate('Sparse');
    },
    get summary() {
      return translate('It decides which replies are worth it; it still asks when it needs you');
    },
  },
  {
    level: 'none',
    get label() {
      return translate('None|notifications');
    },
    get summary() {
      return translate('Never notifies');
    },
  },
];

type FallbackChoice = 'server' | 'own' | 'off';
const fallbackOptions: readonly {
  readonly choice: FallbackChoice;
  readonly label: string;
  readonly summary: string;
}[] = [
  {
    choice: 'server',
    get label() {
      return translate('As the server says');
    },
    get summary() {
      return translate('Follows the list in Settings › Server; a shared agent stops');
    },
  },
  {
    choice: 'own',
    get label() {
      return translate('Its own list');
    },
    get summary() {
      return translate('Try the providers, models and effort levels below in order');
    },
  },
  {
    choice: 'off',
    get label() {
      return translate('Stop');
    },
    get summary() {
      return translate('The message fails if the provider fails');
    },
  },
];

type SessionsChoice = 'server' | 'on' | 'off';
const sessionsOptions: readonly {
  readonly choice: SessionsChoice;
  readonly label: string;
  readonly summary: string;
}[] = [
  {
    choice: 'server',
    get label() {
      return translate('As the server says');
    },
    get summary() {
      return translate('Follows Settings › Server');
    },
  },
  {
    choice: 'on',
    get label() {
      return translate('Several sessions');
    },
    get summary() {
      return translate('It routes each message to the job it is about, and jobs run side by side');
    },
  },
  {
    choice: 'off',
    get label() {
      return translate('One session');
    },
    get summary() {
      return translate('Every message joins the same conversation');
    },
  },
];

type Behavior = 'notify' | 'fallback' | 'sessions' | 'context';

const behaviorIcons: Readonly<Record<Behavior, string>> = {
  notify: 'M18 8a6 6 0 10-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 01-3.4 0',
  fallback: 'M1 4v6h6M23 20v-6h-6M20.5 9A9 9 0 005.6 5.6L1 10m22 4l-4.6 4.4A9 9 0 013.5 15',
  sessions: 'M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z',
  context: 'M12 21a9 9 0 110-18 9 9 0 010 18zM12 3a9 9 0 019 9h-9z',
};

function pickLabel<T extends { readonly label: string }>(
  options: readonly T[],
  picked: (option: T) => boolean,
): string {
  return options.find(picked)?.label ?? '';
}

function sessionsChoice(bot: Bot): SessionsChoice {
  return bot.orchestration === null ? 'server' : bot.orchestration ? 'on' : 'off';
}

function fallbackChoice(bot: Bot): FallbackChoice {
  if (bot.providerFallback === false) {
    return 'off';
  }
  return bot.providerFallbacks !== null || bot.providerFallback === true ? 'own' : 'server';
}

@Component({
  selector: 'fauve-bot-panel',
  imports: [HarnessLogo, ToolKeys, Workbench, ContextDetail, StyleCreator, FallbackListEditor],
  templateUrl: './bot-panel.component.html',
  styleUrls: ['./bot-panel.component.css', './bot-panel.fields.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    role: 'region',
    '[attr.aria-label]': "tr('Agent panel')",
    '(scroll)': 'closeChoices()',
    '(window:resize)': 'closeChoices()',
  },
})
export class BotPanel {
  protected readonly tr = translate;

  private readonly facade = inject(BotsFacade);
  readonly doctorGolemId = doctorGolemId;

  readonly nameMaxLength = botNameMaxLength;
  readonly descriptionMaxLength = botDescriptionMaxLength;
  readonly guidanceMaxLength = notificationGuidanceMaxLength;
  readonly notificationOptions = notificationOptions;
  readonly capabilityOptions = golemCapabilities.map((capability) => ({
    capability,
    label: golemCapabilityLabels[capability],
    hint: golemCapabilityHints[capability],
  }));
  readonly capabilitySaving = signal(false);
  readonly fallbackOptions = fallbackOptions;
  readonly sessionsOptions = sessionsOptions;
  readonly sessionsChoice = computed(() => {
    const bot = this.selectedBot();
    return bot === null ? null : sessionsChoice(bot);
  });
  readonly fallback = computed(() => {
    const bot = this.selectedBot();
    return bot === null ? null : fallbackChoice(bot);
  });
  readonly behaviorIcons = behaviorIcons;
  readonly contextChoices = contextChoices;
  readonly contextChoice = computed(() => {
    const bot = this.selectedBot();
    return bot === null ? null : contextChoice(bot);
  });
  private readonly gauges = inject(ContextGaugeFacade);
  readonly contextLocked = computed(() => this.gauges.context()?.canCompact === false);
  readonly behaviorRows = computed<
    readonly {
      readonly kind: Behavior;
      readonly label: string;
      readonly pick: string;
      readonly locked?: boolean;
    }[]
  >(() => {
    const bot = this.selectedBot();
    if (bot === null) {
      return [];
    }
    const fallback = fallbackChoice(bot);
    const sessions = sessionsChoice(bot);
    return [
      {
        kind: 'notify',
        label: translate('Notifications'),
        pick: pickLabel(notificationOptions, (option) => option.level === bot.notificationLevel),
      },
      {
        kind: 'fallback',
        label: translate('Fallback'),
        pick: pickLabel(fallbackOptions, (option) => option.choice === fallback),
      },
      {
        kind: 'sessions',
        label: translate('Messages'),
        pick: pickLabel(sessionsOptions, (option) => option.choice === sessions),
      },
      {
        kind: 'context',
        label: translate('Context'),
        pick: contextChoiceLabel(contextChoice(bot)),
        locked: this.contextLocked(),
      },
    ];
  });
  private readonly fallbackChoices = inject(FallbackChoicesFacade);
  readonly serverHasNoList = computed(
    () => this.fallbackChoices.serverRead() && this.fallbackChoices.serverList() === null,
  );
  readonly serverListFailed = this.fallbackChoices.serverError;
  readonly ownFallbacks = computed<ProviderFallbackEntry[] | null>(() => {
    const bot = this.selectedBot();
    if (bot === null) {
      return null;
    }
    if (bot.providerFallbacks !== null) {
      return [...bot.providerFallbacks];
    }
    const server = this.fallbackChoices.serverList();
    if (server === null) {
      return null;
    }
    const defaultAgent = this.fallbackChoices.defaultAgent();
    return server.length === 0
      ? defaultFallbackList(
          defaultAgent,
          this.fallbackChoices.agents().map((agent) => agent.id),
          bot.agent ?? defaultAgent,
        )
      : [...server];
  });
  readonly fallbackSaving = signal(false);
  readonly context = this.facade.context;
  private readonly sidebar = inject(SidebarState);
  readonly tab = this.sidebar.panelTab;
  readonly tabs = computed(() => panelTabs(this.context()));
  readonly icons = icons;
  readonly models = this.facade.models;
  readonly modelLabel = this.facade.botModelLabel;
  readonly canPickModel = computed(() => this.models() !== null || this.facade.agents().length > 0);
  readonly openTabs = computed(() => {
    const byId = new Map(this.tabs().map((option) => [option.id, option]));
    return this.sidebar.openTabs().flatMap((id) => byId.get(id) ?? []);
  });
  readonly groups = computed(() => {
    const byId = new Map(this.tabs().map((option) => [option.id, option]));
    return groupTabs.map((group) => ({
      label: group.label,
      rows: group.tabs.flatMap((id) => byId.get(id) ?? []),
    }));
  });
  private readonly partsMenu = viewChild<ElementRef<HTMLElement>>('partsMenu');
  readonly contextTab = computed<ContextKind | null>(() => contextKinds[this.tab()] ?? null);
  private readonly host = inject(ElementRef<HTMLElement>);
  private readonly injector = inject(Injector);

  readonly focusSkill = signal<string | null>(null);
  readonly styling = signal(false);

  readonly phone = this.sidebar.phone;
  private drag: { readonly pointer: number; readonly startY: number } | null = null;

  close(): void {
    this.sidebar.togglePanel();
  }

  startDrag(event: PointerEvent): void {
    if (event.isPrimary === false || (event.button ?? 0) !== 0) {
      return;
    }
    this.drag = { pointer: event.pointerId, startY: event.clientY };
    if (event.target instanceof Element) {
      event.target.setPointerCapture?.(event.pointerId);
    }
  }

  moveDrag(event: PointerEvent): void {
    if (this.drag?.pointer !== event.pointerId) {
      return;
    }
    const down = Math.max(0, event.clientY - this.drag.startY);
    this.sheetStyle().transition = 'none';
    this.sheetStyle().transform = down > 0 ? `translateY(${down}px)` : '';
  }

  endDrag(event: PointerEvent): void {
    if (this.drag?.pointer !== event.pointerId) {
      return;
    }
    const down = event.clientY - this.drag.startY;
    this.cancelDrag();
    if (down >= sheetDismissDistance) {
      this.close();
    }
  }

  cancelDrag(): void {
    this.drag = null;
    this.sheetStyle().transition = '';
    this.sheetStyle().transform = '';
  }

  private sheetStyle(): CSSStyleDeclaration {
    return (this.host.nativeElement as HTMLElement).style;
  }

  openTab(tab: PanelTab): void {
    this.styling.set(false);
    this.focusSkill.set(null);
    this.sidebar.setPanelTab(tab);
    this.partsMenu()?.nativeElement.hidePopover?.();
    this.focusCurrentTab();
  }

  closeTab(tab: PanelTab): void {
    this.sidebar.closeTab(tab);
    this.focusCurrentTab();
  }

  private focusCurrentTab(): void {
    const host: HTMLElement = this.host.nativeElement;
    afterNextRender(
      () => host.querySelector<HTMLElement>(`.tabs [data-tab="${this.tab()}"]`)?.focus(),
      { injector: this.injector },
    );
  }

  placeMenu(event: Event): void {
    const trigger = event.currentTarget;
    const menu = this.partsMenu()?.nativeElement;
    if (!(trigger instanceof HTMLElement) || menu === undefined) {
      return;
    }
    const rect = trigger.getBoundingClientRect();
    menu.style.right = `${Math.max(8, Math.round(window.innerWidth - rect.right))}px`;
    menu.style.top = `${Math.round(rect.bottom + 6)}px`;
  }

  placeChoices(event: Event, kind: Behavior): void {
    const row = event.currentTarget;
    const menu = this.choicesMenu(kind);
    if (!(row instanceof HTMLElement) || menu === null) {
      return;
    }
    const rect = row.getBoundingClientRect();
    const below = rect.top < window.innerHeight / 2;
    const room = below ? window.innerHeight - rect.bottom : rect.top;
    menu.style.left = `${Math.round(rect.left)}px`;
    menu.style.width = `${Math.round(rect.width)}px`;
    menu.style.top = below ? `${Math.round(rect.bottom + 4)}px` : 'auto';
    menu.style.bottom = below ? 'auto' : `${Math.round(window.innerHeight - rect.top + 4)}px`;
    menu.style.maxHeight = `${Math.max(0, Math.round(room - 12))}px`;
  }

  closeOnPick(event: Event, kind: Behavior): void {
    const picked =
      event instanceof KeyboardEvent || (event instanceof MouseEvent && event.detail > 0);
    if (picked) {
      this.choicesMenu(kind)?.hidePopover?.();
    }
  }

  closeChoices(): void {
    for (const kind of Object.keys(behaviorIcons) as Behavior[]) {
      this.choicesMenu(kind)?.hidePopover?.();
    }
  }

  private choicesMenu(kind: Behavior): HTMLElement | null {
    return (this.host.nativeElement as HTMLElement).querySelector<HTMLElement>(
      `#fauve-${kind}-menu`,
    );
  }

  readonly selectedBot = computed(
    () => this.facade.bots().find((bot) => bot.id === this.facade.selectedBotId()) ?? null,
  );
  readonly lookSummary = computed(() => {
    const bot = this.selectedBot();
    if (bot === null) {
      return '';
    }
    const look = mascotAppearance(bot.id, bot.appearance);
    return `${look.species ? translate(felineLooks[look.species].name) : look.shape}, ${look.sprout}`;
  });

  constructor() {
    effect(() => {
      if (this.fallback() === 'own') {
        untracked(() => this.fallbackChoices.load());
      }
    });
    effect(() => {
      this.facade.selectedBotId();
      this.styling.set(false);
      this.focusSkill.set(null);
    });
    effect(() => {
      const request = this.sidebar.skillRequest();
      if (request === null) {
        return;
      }
      this.sidebar.skillRequest.set(null);
      this.styling.set(false);
      this.sidebar.setPanelTab('skills');
      this.focusSkill.set(request.name);
    });
  }

  onBotName(event: Event): void {
    const bot = this.selectedBot();
    const name = inputValue(event).trim();
    if (bot === null || name === bot.name) {
      return;
    }
    if (name.length === 0) {
      const target = event.target;
      if (target instanceof HTMLInputElement) {
        target.value = bot.name;
      }
      return;
    }
    this.facade.updateBot(bot.id, { name });
  }

  onBotDescription(event: Event): void {
    const bot = this.selectedBot();
    if (bot === null) {
      return;
    }
    const text = inputValue(event).trim();
    this.facade.updateBot(bot.id, { description: text.length === 0 ? null : text });
  }

  onNotificationLevel(level: NotificationLevel): void {
    const bot = this.selectedBot();
    if (bot === null || level === bot.notificationLevel) {
      return;
    }
    const saved = bot.notificationLevel;
    const radios = (this.host.nativeElement as HTMLElement).querySelectorAll<HTMLInputElement>(
      'input[name="fauve-notification-level"]',
    );
    this.facade.updateBot(bot.id, { notificationLevel: level }, () => {
      radios.forEach((radio) => {
        radio.checked = radio.value === saved;
      });
    });
  }

  onCapability(capability: GolemCapability, event: Event): void {
    const bot = this.selectedBot();
    const box = event.target;
    if (bot === null || !(box instanceof HTMLInputElement)) {
      return;
    }
    const on = box.checked;
    const next = golemCapabilities.filter((known) =>
      known === capability ? on : bot.capabilities.includes(known),
    );
    this.capabilitySaving.set(true);
    this.facade.updateBot(
      bot.id,
      { capabilities: next },
      () => {
        box.checked = !on;
        this.capabilitySaving.set(false);
      },
      () => this.capabilitySaving.set(false),
    );
  }

  onSessionsChoice(choice: SessionsChoice): void {
    const bot = this.selectedBot();
    if (bot === null || choice === sessionsChoice(bot)) {
      return;
    }
    const saved = sessionsChoice(bot);
    const radios = (this.host.nativeElement as HTMLElement).querySelectorAll<HTMLInputElement>(
      'input[name="fauve-sessions-choice"]',
    );
    this.facade.updateBot(
      bot.id,
      { orchestration: choice === 'server' ? null : choice === 'on' },
      () => {
        radios.forEach((radio) => {
          radio.checked = radio.value === saved;
        });
      },
    );
  }

  onContextChoice(choice: ContextChoice): void {
    const bot = this.selectedBot();
    if (bot === null || this.contextLocked() || choice === contextChoice(bot)) {
      return;
    }
    const saved = String(contextChoice(bot));
    const radios = (this.host.nativeElement as HTMLElement).querySelectorAll<HTMLInputElement>(
      'input[name="fauve-context-choice"]',
    );
    this.facade.updateBot(bot.id, contextPatch(choice), () => {
      radios.forEach((radio) => {
        radio.checked = radio.value === saved;
      });
    });
  }

  onProviderFallback(choice: FallbackChoice): void {
    const bot = this.selectedBot();
    if (bot === null || choice === fallbackChoice(bot)) {
      return;
    }
    const saved = fallbackChoice(bot);
    const radios = (this.host.nativeElement as HTMLElement).querySelectorAll<HTMLInputElement>(
      'input[name="fauve-provider-fallback"]',
    );
    const patch = {
      providerFallback: choice === 'own' ? true : choice === 'off' ? false : null,
      ...(bot.providerFallbacks !== null ? { providerFallbacks: null } : {}),
    };
    this.facade.updateBot(bot.id, patch, () => {
      radios.forEach((radio) => {
        radio.checked = radio.value === saved;
      });
    });
  }

  onOwnFallbacks(list: ProviderFallbackEntry[]): void {
    const bot = this.selectedBot();
    if (bot !== null) {
      this.fallbackSaving.set(true);
      this.facade.updateBot(
        bot.id,
        { providerFallback: true, providerFallbacks: fallbackRequest(list) },
        () => this.fallbackSaving.set(false),
        () => this.fallbackSaving.set(false),
      );
    }
  }

  onNotificationGuidance(event: Event): void {
    const bot = this.selectedBot();
    if (bot === null) {
      return;
    }
    const text = inputValue(event).trim();
    const guidance = text.length === 0 ? null : text;
    if (guidance === bot.notificationGuidance) {
      return;
    }
    this.facade.updateBot(bot.id, { notificationGuidance: guidance });
  }

  askDelete(bot: Bot): void {
    this.facade.askDelete(bot);
  }

  saveLook(botId: string, appearance: BotAppearance | null): void {
    this.facade.updateBot(botId, { appearance });
  }

  closeStyling(): void {
    this.styling.set(false);
    focusRow(this.host, this.injector, 'style');
  }
}
