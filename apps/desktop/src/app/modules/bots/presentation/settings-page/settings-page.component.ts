import { LanguagePicker } from '../language-picker.component';
import { translate, type Message } from '@/core/i18n';
import {
  ClientShortcuts,
  shortcutFrom,
  shortcutNames,
  type ShortcutId,
} from '@/core/client-shortcuts';
import { PluginsSettings } from '../shopping/plugins-settings.component';
import { ServerAssembly } from '@/modules/bots/presentation/atelier/server-assembly.component';
import { Workbench } from '@/modules/bots/presentation/atelier/workbench.component';
import { CoderSettings } from '@/modules/bots/presentation/coder-settings/coder-settings.component';
import { Marketplace } from '@/modules/bots/presentation/marketplace/marketplace.component';
import {
  afterRenderEffect,
  DestroyRef,
  DOCUMENT,
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  type Type,
} from '@angular/core';
import { Location, NgComponentOutlet } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { GatewayConnection, isTauriRuntime } from '@/connection/gateway-connection';
import { connectionNameFromUrl, type ConnectionRecord } from '@/connection/connection-book';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { onIPhoneOrIPad } from '@/modules/bots/core/rules/mail-open';
import { matchesName } from '@/modules/bots/core/rules/name-search';
import { serverKeywords } from '../server-settings/server-groups';
import { ServerSettingsSection } from '@/modules/bots/presentation/server-settings/server-settings.component';
import { ComputersSection } from '@/modules/bots/presentation/computers-section/computers-section.component';
import { MembersSection } from '@/modules/bots/presentation/members-section/members-section.component';
import { SecretsSection } from '@/modules/bots/presentation/secrets-section/secrets-section.component';
import {
  Combobox,
  type ComboOption,
} from '@/modules/bots/presentation/combobox/combobox.component';
import {
  Preferences,
  interfaceSizes,
  mailApps,
  type CodeLines,
  type ImageSize,
  type SendShortcut,
} from '@/core/preferences';
import { DesktopUpdates } from '@/core/desktop-updates';
import { CompanionSettings } from '@/modules/bots/presentation/companion/companion-settings.component';
import { BackupsSection } from '@/modules/bots/presentation/backups-section/backups-section.component';
import { UpdateCheck } from '@/core/update-check';
import { themes } from '@/core/themes';

type SectionId =
  | 'marketplace'
  | 'general'
  | 'companion'
  | 'servers'
  | 'server'
  | 'plugins'
  | 'usage'
  | 'coder'
  | 'computers'
  | 'members'
  | 'secrets'
  | 'backups';

const sections: readonly {
  readonly id: SectionId;
  readonly label: string;
  readonly keywords: string;
  readonly icon: string;
}[] = [
  {
    id: 'general',
    get label() {
      return translate('General');
    },
    keywords: `language locale deutsch english español français italiano nederlands português appearance theme colour color dark ${themes.map((theme) => theme.name).join(' ')} interface size zoom text conversations send shortcut shortcuts hotkey global screen capture selection side panel search keyboard enter code block long lines wrap scroll image images picture photo small full size hidden agent activity animations discreet motion vim keys normal insert mode mail app email outlook apple mail web link about version update reload automatic desktop updates`,
    icon: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1-1.9 1.9-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V20h-2.7v-.1a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1-1.9-1.9.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H4v-2.7h.1a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.8l-.1-.1 1.9-1.9.1.1a1.7 1.7 0 0 0 1.8.3 1.7 1.7 0 0 0 1-1.5V4h2.7v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1 1.9 1.9-.1.1a1.7 1.7 0 0 0-.3 1.8 1.7 1.7 0 0 0 1.5 1h.1v2.7h-.1a1.7 1.7 0 0 0-1.5 1z',
  },
  {
    id: 'companion',
    get label() {
      return translate('Your agent');
    },
    keywords:
      'companion agent character look name manner personality avatar entry home opens single one contact',
    icon: 'M7 9q0-3 3-3h4q3 0 3 3v4q0 3-3 3h-4q-3 0-3-3zM10.5 10v2M13.5 10v2M8 16l-1 4h4v-4M16 16l1 4h-4v-4M12 6V3',
  },
  {
    id: 'servers',
    get label() {
      return translate('Servers');
    },
    keywords: 'gateway url token connect add edit remove active',
    icon: 'M4 5h16v5H4zM4 14h16v5H4zM8 7.5h.01M8 16.5h.01',
  },
  {
    id: 'server',
    get label() {
      return translate('This server');
    },
    get keywords() {
      return serverKeywords();
    },
    icon: 'M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0M14 4v4M8 10v4M16 16v4',
  },
  {
    id: 'marketplace',
    get label() {
      return translate('Marketplace');
    },
    keywords: 'agents templates connectors MCP install share tour',
    icon: 'M3 10v11h18V10M2 10l2-7h16l2 7q-2 4-5 0-3 4-5 0-3 4-5 0-3 4-5 0M9 21v-6h6v6',
  },
  {
    id: 'plugins',
    label: 'Plugins',
    keywords: 'shopping list courses grocery articles agents',
    icon: 'M3 4h6a3 3 0 1 1 6 0h4v6a3 3 0 1 1 0 6v4h-6a3 3 0 1 0-6 0H3v-6a3 3 0 1 0 0-6Z',
  },
  {
    id: 'usage',
    get label() {
      return translate('Usage');
    },
    keywords:
      'usage tokens token spend cost consumption input output cache provider agent session daily analytics quota limits limites consommation fournisseur',
    icon: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  },
  {
    id: 'coder',
    get label() {
      return translate('Projects and machines');
    },
    keywords:
      'Coder ACP Claude Codex Vibe OpenCode Antigravity Grok xAI models gateway clients folders projects machines agents harness',
    icon: 'M3 4h18v13H3zM8 21h8M12 17v4M9 8l-3 3 3 3m6-6 3 3-3 3',
  },
  {
    id: 'computers',
    get label() {
      return translate('Computers');
    },
    keywords:
      'computer use control remote screen screenshot pointer mouse keyboard permission accessibility screen recording mac opt out',
    icon: 'M3 5h18v11H3zM8 20h8M12 16v4',
  },
  {
    id: 'members',
    get label() {
      return translate('Members');
    },
    keywords:
      'members accounts users people friend invite share agents permissions access disable remove pair device',
    icon: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21v-1a6 6 0 0 1 12 0v1M16 3.1a4 4 0 0 1 0 7.8M22 21v-1a6 6 0 0 0-4-5.7',
  },
  {
    id: 'secrets',
    get label() {
      return translate('Secrets');
    },
    keywords: 'secrets vault keys api key token password header mcp grant agents',
    icon: 'M6 11h12v10H6zM8 11V7a4 4 0 0 1 8 0v4M12 15v2',
  },
  {
    id: 'backups',
    get label() {
      return translate('Backups');
    },
    keywords: 'backup restore save copy database recover history daily',
    icon: 'M3 5h18v4H3zM5 9v10h14V9M10 13h4',
  },
];

function generalTerms(): string {
  return [
    translate('Language'),
    translate('Device language'),
    translate('Theme'),
    translate('Appearance'),
    translate('Interface size'),
    translate('Send shortcut'),
    translate('Long lines in code'),
    translate('Chat images'),
    translate('Agent activity'),
    translate('Keyboard'),
    translate('About'),
    translate('Automatic desktop updates'),
    ...Object.values(shortcutNames),
  ].join(' ');
}

@Component({
  selector: 'fauve-settings-page',
  imports: [
    LanguagePicker,
    Workbench,
    ServerAssembly,
    Marketplace,
    PluginsSettings,
    RouterLink,
    ServerSettingsSection,
    CoderSettings,
    ComputersSection,
    MembersSection,
    SecretsSection,
    BackupsSection,
    CompanionSettings,
    Combobox,
    NgComponentOutlet,
  ],
  templateUrl: './settings-page.component.html',
  styleUrls: [
    './settings-page.component.css',
    './settings-page.keyboard.css',
    './settings-page.navigation.css',
    './settings-page.mobile.css',
    './settings-page.servers.css',
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SettingsPage {
  protected readonly tr = translate;

  private readonly connection = inject(GatewayConnection);
  private readonly facade = inject(BotsFacade);

  private readonly preferences = inject(Preferences);
  readonly update = inject(UpdateCheck);
  readonly desktopUpdates = inject(DesktopUpdates);

  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly location = inject(Location);
  private readonly media = window.matchMedia?.('(max-width: 760px)');
  readonly compact = signal(this.media?.matches ?? false);
  readonly section = signal<SectionId | null>(null);
  readonly current = computed(() => this.section() ?? (this.compact() ? null : 'general'));
  readonly heading = computed(() => sections.find((entry) => entry.id === this.current())?.label);
  readonly query = signal('');
  readonly shownSections = computed(() => {
    return sections.filter((entry) =>
      matchesName(
        `${entry.label} ${entry.keywords} ${entry.id === 'general' ? generalTerms() : ''}`,
        this.query(),
      ),
    );
  });

  readonly themes = themes;
  readonly theme = this.preferences.theme;
  readonly interfaceSize = computed(() => String(this.preferences.interfaceSize()));
  readonly sendShortcut = this.preferences.sendShortcut;
  readonly sizeOptions: readonly ComboOption[] = interfaceSizes.map((size) => ({
    id: String(size),
    label: `${size}%`,
  }));
  readonly keys = inject(ClientShortcuts);
  readonly shortcutOptions = computed<readonly ComboOption[]>(() => [
    { id: 'enter', label: translate('Enter to send') },
    {
      id: 'mod-enter',
      label: this.keys.apple ? translate('⌘ Enter to send') : translate('Ctrl + Enter to send'),
    },
  ]);
  readonly codeLines = this.preferences.codeLines;
  readonly codeLinesOptions: readonly ComboOption[] = [
    {
      id: 'wrap',
      get label() {
        return translate('Wrap long lines');
      },
    },
    {
      id: 'scroll',
      get label() {
        return translate('Scroll sideways');
      },
    },
  ];
  readonly imageSize = this.preferences.imageSize;
  readonly imageSizeOptions: readonly ComboOption[] = [
    {
      id: 'small',
      get label() {
        return translate('Small');
      },
    },
    {
      id: 'full',
      get label() {
        return translate('Full size');
      },
    },
    {
      id: 'hidden',
      get label() {
        return translate('Hidden');
      },
    },
  ];
  readonly golemActivity = computed(() =>
    this.preferences.discreetGolems() ? 'discreet' : 'animated',
  );
  readonly activityOptions: readonly ComboOption[] = [
    {
      id: 'animated',
      get label() {
        return translate('Animated');
      },
    },
    {
      id: 'discreet',
      get label() {
        return translate('Discreet');
      },
    },
  ];
  onActivity(value: string | null) {
    if (value === 'animated' || value === 'discreet')
      this.preferences.discreetGolems.set(value === 'discreet');
  }
  readonly vimKeys = computed(() => (this.preferences.vimKeys() ? 'on' : 'off'));
  readonly onOffOptions: readonly ComboOption[] = [
    {
      id: 'off',
      get label() {
        return translate('Off');
      },
    },
    {
      id: 'on',
      get label() {
        return translate('On');
      },
    },
  ];
  readonly showMailApp = onIPhoneOrIPad(
    isTauriRuntime(),
    typeof navigator === 'undefined' ? '' : navigator.userAgent,
    typeof navigator === 'undefined' ? 0 : navigator.maxTouchPoints,
  );
  readonly mailApp = this.preferences.mailApp;
  readonly mailAppOptions: readonly ComboOption[] = [
    { id: 'outlook', label: 'Outlook' },
    { id: 'apple-mail', label: 'Apple Mail' },
    {
      id: 'web',
      get label() {
        return translate('Web link');
      },
    },
  ];
  readonly shortcutNames = shortcutNames;
  readonly recording = signal<ShortcutId | null>(null);
  startRecording(id: ShortcutId) {
    this.keys.error.set('');
    this.recording.set(this.recording() === id ? null : id);
  }
  record(event: KeyboardEvent, id: ShortcutId) {
    if (this.recording() !== id || event.key === 'Tab') return;
    const chord = shortcutFrom(event);
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape') {
      this.recording.set(null);
      return;
    }
    if (event.repeat || ['Control', 'Alt', 'Shift', 'Meta'].includes(event.key)) return;
    if (!chord) {
      this.keys.error.set(translate('Hold a modifier and press a letter, number, comma or Space.'));
      return;
    }
    this.recording.set(null);
    void this.keys.save(id, chord, this.keys.enabled(), event.code);
  }

  readonly usagePage = signal<Type<unknown> | null>(null);
  readonly usageInputs = computed(() => ({ golemLooks: this.facade.chipBots() }));
  readonly usageFailed = signal(false);
  private usageLoading = false;

  readonly servers = this.connection.connections;
  readonly activeId = this.connection.activeId;
  readonly switching = signal(false);
  readonly serverOptions = computed(() =>
    this.servers().map(({ id, name, url }) => {
      const host = connectionNameFromUrl(url);
      return { id, label: name === host ? name : `${name} · ${host}` };
    }),
  );
  readonly keychainError = this.connection.keychainError;
  readonly tokenKeys = signal<Readonly<Record<string, Message>>>({});
  readonly editingId = signal<string | null>(null);
  readonly draftName = signal('');
  readonly draftUrl = signal(this.connection.url());
  readonly draftToken = signal('');

  constructor() {
    const resize = (event: MediaQueryListEvent) => this.compact.set(event.matches);
    this.media?.addEventListener('change', resize);
    inject(DestroyRef).onDestroy(() => this.media?.removeEventListener('change', resize));
    const document = inject(DOCUMENT);
    afterRenderEffect(() => {
      if (this.current() === 'general' && this.route.snapshot.fragment === 'app-version') {
        const card = document.getElementById('app-version');
        card?.focus({ preventScroll: true });
        card?.scrollIntoView({ block: 'center' });
      } else if (document.scrollingElement) {
        document.scrollingElement.scrollTop = 0;
      }
    });
    this.route.queryParamMap
      .pipe(takeUntilDestroyed())
      .subscribe((params) => this.section.set(namedSection(params.get('section'))));
    effect(() => {
      if (this.section() === 'usage') {
        this.loadUsage();
      }
    });
    this.update.start();
    void this.connection.prepare().then(() => {
      this.draftUrl.set(this.connection.url());
      return this.refreshTokens();
    });
  }

  openSection(id: SectionId, replace = false): void {
    if (id === this.current()) {
      return;
    }
    const fromList = this.current() === null;
    this.section.set(id);
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { section: id },
      queryParamsHandling: 'merge',
      replaceUrl: replace,
      state: { fromSettingsList: fromList },
    });
  }

  backToList(): void {
    const state = this.location.getState() as { fromSettingsList?: boolean } | null;
    if (state?.fromSettingsList) {
      this.location.back();
      return;
    }
    // A direct link can have no settings list in its history.
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { section: null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  onSearch(event: Event): void {
    this.query.set(inputValue(event));
    if (this.compact()) return;
    const first = this.shownSections()[0];
    if (first !== undefined && !this.shownSections().some((entry) => entry.id === this.current())) {
      this.openSection(first.id, true);
    }
  }

  onTheme(id: string): void {
    const theme = themes.find((entry) => entry.id === id);
    if (theme !== undefined) {
      this.preferences.theme.set(theme);
    }
  }

  onSize(value: string | null): void {
    const size = interfaceSizes.find((entry) => String(entry) === value);
    if (size !== undefined) {
      this.preferences.interfaceSize.set(size);
    }
  }

  onShortcut(value: string | null): void {
    if (value === 'enter' || value === 'mod-enter') {
      this.preferences.sendShortcut.set(value satisfies SendShortcut);
    }
  }

  onCodeLines(value: string | null): void {
    if (value === 'wrap' || value === 'scroll') {
      this.preferences.codeLines.set(value satisfies CodeLines);
    }
  }

  onImageSize(value: string | null): void {
    if (value === 'small' || value === 'full' || value === 'hidden') {
      this.preferences.imageSize.set(value satisfies ImageSize);
    }
  }

  onVimKeys(value: string | null): void {
    if (value === 'on' || value === 'off') {
      this.preferences.vimKeys.set(value === 'on');
    }
  }

  onMailApp(value: string | null): void {
    const app = mailApps.find((entry) => entry === value);
    if (app !== undefined) {
      this.preferences.mailApp.set(app);
    }
  }

  onName(event: Event): void {
    this.draftName.set(inputValue(event));
  }

  onUrl(event: Event): void {
    this.draftUrl.set(inputValue(event));
  }

  onToken(event: Event): void {
    this.draftToken.set(inputValue(event));
  }

  submit(event: Event): Promise<void> {
    event.preventDefault();
    const editing = this.editingId();
    const name = this.draftName();
    const url = this.draftUrl();
    const token = this.draftToken();
    const active = this.connection.activeId();
    const wasActive = editing !== null && editing === active;
    const previousUrl = this.connection.url();
    const previousToken = this.connection.token();
    const task =
      editing === null
        ? this.connection.addServer(name, url, token)
        : this.connection.updateServer(editing, name, url, token, token.trim().length === 0);
    return task.then(() => {
      const urlChanged = this.connection.url() !== previousUrl;
      const tokenChanged = this.connection.token() !== previousToken;
      this.editingId.set(null);
      this.draftName.set('');
      this.draftToken.set('');
      this.draftUrl.set(this.connection.url());
      if (this.connection.activeId() !== active || (wasActive && (urlChanged || tokenChanged))) {
        this.facade.reconnect();
      }
      return this.refreshTokens();
    });
  }

  edit(server: ConnectionRecord): void {
    this.editingId.set(server.id);
    this.draftName.set(server.name);
    this.draftUrl.set(server.url);
    this.draftToken.set('');
  }

  cancel(): void {
    this.editingId.set(null);
    this.draftName.set('');
    this.draftToken.set('');
    this.draftUrl.set(this.connection.url());
  }

  async use(id: string | null): Promise<void> {
    if (!id || id === this.activeId() || this.switching()) return;
    this.switching.set(true);
    try {
      if (await this.connection.activate(id)) this.facade.reconnect();
    } finally {
      this.switching.set(false);
    }
  }

  remove(id: string): Promise<void> {
    const wasActive = id === this.connection.activeId();
    return this.connection.removeServer(id).then((stillConnected) => {
      if (this.editingId() === id) {
        this.cancel();
      }
      if (wasActive && stillConnected) {
        this.facade.reconnect();
      } else if (this.connection.connections().length === 0) {
        this.facade.resetConnection();
      }
      return this.refreshTokens();
    });
  }

  private loadUsage(): void {
    if (this.usagePage() !== null || this.usageLoading) {
      return;
    }
    this.usageLoading = true;
    this.usageFailed.set(false);
    import('@/modules/bots/presentation/usage-section/usage-section.component').then(
      (module) => this.usagePage.set(module.UsageSection),
      () => {
        this.usageLoading = false;
        this.usageFailed.set(true);
      },
    );
  }

  private async refreshTokens(): Promise<void> {
    const entries = await Promise.all(
      this.connection.connections().map(async (server) => {
        const saved = await this.connection.hasToken(server.id);
        const label: Message = !saved
          ? 'No token'
          : this.connection.tokenKept(server.id)
            ? 'Token saved'
            : 'Token saved for this session';
        return [server.id, label] as const;
      }),
    );
    this.tokenKeys.set(Object.fromEntries(entries));
  }
}

function namedSection(name: string | null): SectionId | null {
  return sections.find((entry) => entry.id === name)?.id ?? null;
}

function inputValue(event: Event): string {
  const target = event.target;
  if (!(target instanceof HTMLInputElement)) {
    return '';
  }
  return target.value;
}
