import { HarnessLogo } from '../harness-logo.directive';
import { LanguagePicker } from '../language-picker.component';
import { translate } from '@/core/i18n';
import { GatewayEndpoint } from '@/modules/bots/infrastructure/api/gateway.endpoint';
import { GatewayDiscovery, type Discovery } from '@/connection/gateway-discovery';
import { pairingLink, pairingOrigin } from '@/connection/pairing-address';
import { GatewayFinder } from './gateway-finder.component';
import { Telegraph } from '../atelier/telegraph.component';
import { Awakening } from './awakening.component';
import { PatchSocket } from '../connectors-card/patch-socket.component';
import { SetupProgress } from './setup-progress.component';
import { Workshop, capsuleColor } from './workshop.component';
import { CompletionSeal } from './completion-seal.component';
import { HarnessGuide } from '../coder-settings/harness-guide.component';
import { TeamSlate } from './team-slate.component';
import { routineOptionLabel, routineScheduleLabel } from './first-run-routine';
import { mcpPresets } from '@/modules/bots/presentation/marketplace/mcp-presets';
import { PhoneSetup } from '@/modules/bots/presentation/phone-setup/phone-setup.component';

import { ConnectorsCard } from '@/modules/bots/presentation/connectors-card/connectors-card.component';
import { ContextEditFacade } from '@/modules/bots/application/facades/context-edit.facade';
import { InstallationChoice } from './installation-choice.component';
import { defaultGatewayUrl } from '@/connection/connection-book';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterRenderEffect,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { Router } from '@angular/router';
import {
  coderSnapshot,
  sharedMcpScope,
  type McpSignInStart,
  doctorGolemId,
  botNameMaxLength,
  golemTemplates,
  type GolemTemplate,
} from '@fauve/shared';
import { GatewayConnection } from '@/connection/gateway-connection';
import { HostSetup, type InstallMode } from '@/connection/host-setup';
import { GatewaySupervisor } from '@/connection/gateway-supervisor';
import { openExternal, readClipboardText } from '@/context-menu/clipboard';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { SetupProviders } from './setup-providers';
import { HostSignIn } from '../host-sign-in/host-sign-in.component';
import { ServerSettingsFacade } from '@/modules/bots/application/facades/server-settings.facade';
import { installProgress, type AgentRow } from '@/modules/bots/core/rules/agent-rows';
import { inputValue } from '@/modules/bots/presentation/input-value';

export type FirstRunStep =
  'mode' | 'pair' | 'tools' | 'summary' | 'folder' | 'starting' | 'providers' | 'golem' | 'phone';

export const startWaitMs = 45_000;

@Component({
  selector: 'fauve-first-run',
  providers: [SetupProviders],
  imports: [
    HarnessLogo,
    LanguagePicker,
    HostSignIn,
    GatewayFinder,
    Telegraph,
    Awakening,
    PatchSocket,
    Workshop,
    SetupProgress,
    CompletionSeal,
    TeamSlate,
    HarnessGuide,
    PhoneSetup,

    ConnectorsCard,
    InstallationChoice,
  ],
  templateUrl: './first-run.component.html',
  styleUrls: [
    './first-run.team.css',
    './first-run.component.css',
    './first-run.agents.css',
    './first-run.certificate.css',
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FirstRun {
  protected readonly tr = translate;

  private readonly host = inject(HostSetup);
  private readonly supervisor = inject(GatewaySupervisor);
  private readonly settings = inject(ServerSettingsFacade);
  readonly providers = inject(SetupProviders);
  private readonly bots = inject(BotsFacade);
  private readonly router = inject(Router);
  private readonly connection = inject(GatewayConnection);
  private waited = 0;
  private connecting = false;
  private batchCreated = false;

  readonly edits = inject(ContextEditFacade);
  readonly mode = signal<InstallMode>('both');
  readonly step = signal<FirstRunStep>('mode');
  readonly steps = computed<FirstRunStep[]>(() =>
    this.mode() === 'client'
      ? ['mode', 'pair', 'summary']
      : ['mode', 'folder', 'providers', 'tools', 'golem', 'phone', 'summary'],
  );
  readonly stepIndex = computed(() =>
    this.steps().indexOf(this.step() === 'starting' ? 'folder' : this.step()),
  );
  readonly labels: Record<FirstRunStep, string> = {
    get mode() {
      return translate('Installation');
    },
    get pair() {
      return translate('Connect');
    },
    get folder() {
      return translate('Data folder');
    },
    get starting() {
      return translate('Data folder');
    },
    get providers() {
      return translate('Providers');
    },
    get tools() {
      return translate('Tools');
    },
    get golem() {
      return translate('Team');
    },
    get phone() {
      return translate('Devices');
    },
    get summary() {
      return translate('Summary');
    },
  };
  readonly stepLabels = computed(() => this.steps().map((id) => this.labels[id]));
  readonly sealed = signal(false);
  readonly waking = signal(false);
  async openWorkspace() {
    if (!this.waking() || this.saving()) return;
    this.saving.set(true);
    try {
      if (!(await this.router.navigateByUrl('/', { replaceUrl: true }))) throw new Error();
    } catch {
      this.waking.set(false);
      this.sealed.set(false);
      this.finishError.set(translate('Setup was saved. Try opening your workspace again.'));
    } finally {
      this.saving.set(false);
    }
  }
  readonly folderRevision = signal(0);
  readonly routineOption = routineOptionLabel;
  readonly routineSchedule = routineScheduleLabel;
  readonly crystal = computed(() =>
    capsuleColor(
      this.providers
        .rows()
        .findIndex((r) => r.id === (this.installing() ?? this.providers.chosen()?.id)),
    ),
  );
  private vaultClosed?: Promise<void>;
  private readonly destroy = inject(DestroyRef);
  readonly loaded = signal(false);
  readonly setupError = signal<string | null>(null);
  readonly address = signal('');
  readonly origin = computed(() => pairingOrigin(this.address()));
  readonly code = signal('');
  readonly validCode = computed(() => /^[A-Z2-9]{8}$/i.test(this.code().trim()));
  readonly pairError = signal('');
  private localUrl = defaultGatewayUrl;

  private readonly finder = inject(GatewayDiscovery);
  private readonly canDiscover = computed(
    () =>
      this.loaded() &&
      this.mode() !== 'server' &&
      (this.step() === 'mode' || this.step() === 'pair'),
  );
  private readonly attempt = signal(0);
  readonly discovery = signal<Discovery | null>(null);
  readonly matches = computed(() => this.discovery()?.gateways ?? []);
  readonly manual = signal(false);
  readonly linked = signal(false);
  readonly showAddress = computed(() => this.manual() || !this.matches().length);

  retryDiscovery(): void {
    if (this.saving()) return;
    if (!this.manual() && !this.code()) this.address.set('');
    else if (this.address()) this.manual.set(true);
    this.attempt.update((n) => n + 1);
  }

  chooseAddress(choice: string): void {
    this.linked.set(false);
    const next = choice === 'manual' ? '' : choice;
    if (this.address() && next !== this.origin()) this.code.set('');
    this.manual.set(choice === 'manual');
    this.address.set(next);
    this.pairError.set('');
  }

  enterAddress(value: string): void {
    this.linked.set(false);
    const previous = this.origin();
    if (previous && previous !== pairingOrigin(value)) this.code.set('');
    this.manual.set(!!value || !!this.matches().length);
    this.address.set(value);
    this.pairError.set('');
  }

  private useLink(value: string): boolean {
    const link = pairingLink(value);
    if (!link || this.saving()) return false;
    this.linked.set(true);
    this.address.set(link.origin);
    this.manual.set(!this.matches().includes(link.origin));
    this.code.set(link.code);
    this.pairError.set('');
    return true;
  }

  paste(event: ClipboardEvent): void {
    if (this.useLink(event.clipboardData?.getData('text/plain') ?? '')) event.preventDefault();
  }

  async pasteLink(): Promise<void> {
    const address = this.address(),
      code = this.code();
    const text = await readClipboardText().catch(() => '');
    if (
      this.step() !== 'pair' ||
      this.saving() ||
      address !== this.address() ||
      code !== this.code()
    )
      return;
    if (!this.useLink(text))
      this.pairError.set(
        translate(
          'Copy the pairing link on the gateway, or enter its HTTPS address and code separately.',
        ),
      );
  }

  async pair(): Promise<void> {
    const url = this.origin();
    if (!url || !this.validCode() || this.saving()) return;
    this.saving.set(true);
    this.pairError.set('');
    try {
      await this.connection.pairNewServer(url, this.code().trim());
      this.bots.reconnect();
      this.code.set('');
      this.step.set('summary');
      await this.saveMode();
    } catch (error) {
      this.pairError.set(
        error instanceof Error
          ? error.message
          : translate('Pairing failed. Check the address and request a new code.'),
      );
    } finally {
      this.saving.set(false);
    }
  }

  readonly folder = signal('');
  readonly defaultFolder = signal('');
  readonly folderError = signal<string | null>(null);
  readonly startError = signal<string | null>(null);
  readonly saving = signal(false);
  readonly slowStart = signal(false);
  readonly logFile = signal<string | null>(null);
  readonly phase = this.supervisor.phase;
  private readonly waitedMs = signal(0);
  readonly serverStalled = computed(
    () =>
      this.phase() === 'stopped' ||
      this.phase() === 'unavailable' ||
      (this.phase() === 'paused' && this.waitedMs() >= 3_000),
  );

  readonly agentsError = this.settings.error;
  readonly installing = this.settings.installing;
  readonly installResult = this.settings.installResult;

  readonly medicName = computed(
    () => this.bots.bots().find((bot) => bot.id === doctorGolemId)?.name ?? 'Medic',
  );
  readonly templates = golemTemplates;
  readonly nameMax = botNameMaxLength;
  readonly nameDraft = signal<string | null>(null);
  readonly preferredName = computed(
    () => this.nameDraft() ?? this.settings.settings()?.preferredName ?? '',
  );
  readonly installingTool = signal('');
  readonly toolsError = signal<string | null>(null);
  readonly presets = computed(() =>
    mcpPresets.map((preset) => {
      const server = this.edits.mcpServers().find((s) => s.name === preset.name);
      return {
        ...preset,
        installed: !!server,
        signedIn: server && 'signedIn' in server && server.signedIn,
        matches: server && 'url' in server && server.url === preset.url,
        error: server && 'signInError' in server ? server.signInError : null,
      };
    }),
  );
  readonly installedTools = computed(() => this.presets().filter((p) => p.installed));

  installTool(preset: (typeof mcpPresets)[number]): void {
    if (
      !this.edits.mcpLoaded() ||
      this.toolsBusy() ||
      this.installedTools().some((s) => s.name === preset.name)
    )
      return;
    this.installingTool.set(preset.name);
    this.edits.saveMcpServer(
      sharedMcpScope,
      { name: preset.name, url: preset.url, type: 'http', headers: [], askEachTool: true },
      undefined,
      () => this.installingTool.set(''),
    );
  }

  signInTool(name: string): void {
    this.toolsError.set(null);
    this.edits.signInMcpServer(sharedMcpScope, name, (start) => this.openTool(start));
  }

  openTool(start: McpSignInStart): void {
    const url =
      start.mode === 'device'
        ? (start.verificationUriComplete ?? start.verificationUri)
        : start.authorizationUrl;
    void openExternal(url).catch(() =>
      this.toolsError.set(translate('Could not open the sign-in page.')),
    );
  }

  readonly toolsBusy = computed(
    () =>
      !!this.installingTool() ||
      this.edits.connectorsSaving().length > 0 ||
      this.edits.connectorsAsking() ||
      this.edits.appleAsking() ||
      !!this.edits.signIn(),
  );
  readonly pairedDevice = signal('');
  readonly deviceAddress = signal('');
  readonly deviceOrigin = computed(() => pairingOrigin(this.deviceAddress()));
  readonly enabled = computed(() => this.edits.connectors().filter((c) => c.enabled));
  readonly created = signal<{ template: GolemTemplate; name: string; routine: boolean }[]>([]);
  readonly warnings = signal<string[]>([]);
  readonly pairingBusy = this.settings.pairingBusy;

  isCreated(entry: GolemTemplate): boolean {
    return (
      this.created().some((item) => item.template.id === entry.id) ||
      this.bots.bots().some((bot) => bot.templateId === entry.id)
    );
  }

  requirement(entry: GolemTemplate): string | undefined {
    if (
      entry.id === 'shipper' &&
      this.installedTools().some((p) => p.name === 'github' && p.matches && p.signedIn)
    )
      return;
    if (
      entry.id === 'inbox' &&
      this.enabled().some((c) => c.id === 'office365' && c.signIn?.state === 'signed-in')
    )
      return;
    return entry.requires;
  }
  readonly choices = signal(new Map<string, { name: string; routine: boolean }>());
  readonly menu = computed(() =>
    this.templates.map((template) => ({
      template,
      added: this.isCreated(template),
      selected: this.choices().has(template.id),
    })),
  );
  readonly chosen = computed(() => this.templates.filter((t) => this.choices().has(t.id)));
  readonly invalid = computed(() => {
    const existing = new Set([
      ...this.bots.bots().map((bot) => bot.name.trim().toLowerCase()),
      ...this.created().map((item) => item.name.trim().toLowerCase()),
    ]);
    const seen = new Set<string>();
    for (const choice of this.choices().values()) {
      const normalized = choice.name.trim().toLowerCase();
      if (!normalized || existing.has(normalized) || seen.has(normalized)) {
        return true;
      }
      seen.add(normalized);
    }
    return false;
  });
  readonly creating = signal(false);
  readonly createError = signal<string | null>(null);

  constructor() {
    const root = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    afterRenderEffect(() => {
      this.step();
      root.scrollTop = 0;
      root.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
    });
    effect((onCleanup) => {
      this.attempt();
      if (!this.canDiscover()) return;
      const controller = new AbortController();
      onCleanup(() => controller.abort());
      this.discovery.set(null);
      const known = [
        this.localUrl,
        ...untracked(() => this.connection.connections()).map((c) => c.url),
      ];
      void this.finder.search(known, controller.signal).then((result) => {
        if (controller.signal.aborted || this.destroy.destroyed || !this.canDiscover()) return;
        this.discovery.set(result);
        if (this.manual() || (this.code() && this.address()) || this.saving()) {
          if (!result.gateways.includes(this.address())) this.manual.set(true);
          return;
        }
        this.address.set(result.gateways.length === 1 ? result.gateways[0]! : '');
      });
    });
    void this.loadState();
    effect(() => {
      if (this.step() === 'starting' && this.phase() === 'running') {
        untracked(() => void this.useThisServer());
      }
    });
    const timer = setInterval(() => {
      if (this.step() === 'starting' && !this.serverStalled()) {
        this.waited += 1000;
        this.waitedMs.set(this.waited);
        this.slowStart.set(this.waited >= startWaitMs);
      }
    }, 1000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  async loadState(): Promise<void> {
    this.setupError.set(null);
    try {
      const state = await this.host.state();
      if (this.destroy.destroyed) return;
      if (!state.wizard) {
        void this.router.navigateByUrl('/', { replaceUrl: true });
        return;
      }
      this.loaded.set(true);
      this.mode.set(state.installMode ?? 'both');
      this.localUrl = state.gatewayUrl ?? defaultGatewayUrl;
      this.defaultFolder.set(state.defaultDataDir);
      this.folder.set(state.dataDir ?? state.defaultDataDir);
      this.logFile.set(state.logFile);
      if (!state.needsDataDir) {
        this.step.set('starting');
      }
    } catch {
      this.setupError.set(translate('The app could not read its setup.'));
    }
  }

  async restartServer(): Promise<void> {
    if (this.saving()) return;
    this.saving.set(true);
    this.startError.set(null);
    try {
      await this.host.startServer();
      this.waited = 0;
      this.waitedMs.set(0);
      this.slowStart.set(false);
    } catch (error) {
      this.startError.set(
        typeof error === 'string'
          ? error
          : error instanceof Error
            ? error.message
            : translate('Could not start the server. Check the server log or menu bar.'),
      );
    } finally {
      this.saving.set(false);
    }
  }

  async openLog(): Promise<void> {
    this.startError.set(null);
    try {
      await this.host.openLog();
    } catch (error) {
      this.startError.set(
        typeof error === 'string'
          ? error
          : error instanceof Error
            ? error.message
            : translate('Could not open the server log.'),
      );
    }
  }

  async useThisServer(): Promise<void> {
    if (this.connecting || this.phase() !== 'running') {
      return;
    }
    this.connecting = true;
    let before: string | null;
    try {
      await this.connection.prepare();
      before = this.connection.activeId();
      this.folderError.set(null);
      this.startError.set(null);
      const local = this.connection.connections().find((c) => c.url === this.localUrl);
      if (this.connection.activeId() === null) {
        await this.connection.connect(this.localUrl, '', 'This computer');
      } else if (this.connection.current() !== this.localUrl) {
        const id =
          local?.id ?? (await this.connection.addServer('This computer', this.localUrl, ''));
        if (!(await this.connection.activate(id))) throw new Error();
      }
    } catch {
      this.folderError.set(
        translate('Could not open this gateway. Check the server in the menu bar and try again.'),
      );
      return;
    } finally {
      this.connecting = false;
    }
    this.settings.load();
    if (this.connection.activeId() === before) this.bots.loadBots();
    else this.bots.reconnect();
    void this.providers.check();
    if (this.vaultClosed) await this.vaultClosed;
    if (!this.destroy.destroyed) this.step.set('providers');
  }

  suggestFolder() {
    this.folder.set(this.defaultFolder());
    this.folderError.set(null);
    this.folderRevision.update((n) => n + 1);
  }

  setFolder(event: Event): void {
    this.folder.set(inputValue(event));
    this.folderError.set(null);
  }

  async pickFolder(): Promise<void> {
    try {
      const picked = await this.host.pickFolder(this.folder() || this.defaultFolder());
      if (picked !== null) {
        this.folder.set(picked);
        this.folderRevision.update((n) => n + 1);
        this.folderError.set(null);
      }
    } catch {
      this.folderError.set(translate('The folder picker did not open. Type the folder instead.'));
    }
  }

  async saveFolder(): Promise<void> {
    if (this.saving()) {
      return;
    }
    this.saving.set(true);
    this.folderError.set(null);
    this.startError.set(null);
    try {
      await this.host.chooseDataDir(this.folder(), this.mode());
      this.vaultClosed = motionTime(970);
      this.waited = 0;
      this.waitedMs.set(0);
      this.slowStart.set(false);
      this.step.set('starting');
    } catch (error) {
      this.folderError.set(
        typeof error === 'string' ? error : translate('Fauve could not use that folder.'),
      );
    } finally {
      this.saving.set(false);
    }
  }

  install(id: string): void {
    if (!this.providers.busy()) this.settings.installAgent(id);
  }

  progressFor(row: AgentRow): string {
    return installProgress(row.label, row.method, 'install');
  }

  readonly codexPending = signal(false);
  readonly codexManual = signal(false);

  async signInCodex(): Promise<void> {
    if (this.codexPending() || this.providers.busy()) return;
    this.codexPending.set(true);
    this.codexManual.set(false);
    try {
      await this.host.signInCodex();
      if (!this.destroy.destroyed && this.step() === 'providers' && !this.providers.busy()) {
        await this.providers.check();
      }
    } catch {
      this.codexManual.set(true);
    } finally {
      this.codexPending.set(false);
    }
  }

  openKeyPage(event: Event): void {
    event.preventDefault();
    void openExternal('https://opencode.ai/go').catch(() =>
      this.providers.error.set(
        translate('Open https://opencode.ai/go in your browser to get a key.'),
      ),
    );
  }

  toTools(): void {
    const agent = this.providers.chosen()?.id;
    if (!agent || !this.providers.ready() || this.saving()) return;
    const proceed = () => {
      this.saving.set(false);
      this.toolsError.set(null);
      this.edits.loadMcpServers(sharedMcpScope);
      this.step.set('tools');
    };
    if (this.settings.settings()?.defaultAgent === agent) return proceed();
    this.saving.set(true);
    this.settings.update(
      { defaultAgent: agent },
      () => {
        this.saving.set(false);
        this.providers.error.set(translate('Could not save your default provider. Try again.'));
      },
      proceed,
    );
  }

  private readonly api = inject(GatewayEndpoint);
  readonly installHarness = signal(false);
  readonly editingTeam = signal(false);

  choose(entry: GolemTemplate): void {
    if (entry.id === 'coder') this.installHarness.set(false);
    this.choices.update((previous) => {
      const next = new Map(previous);
      if (!next.delete(entry.id)) next.set(entry.id, { name: entry.name, routine: false });
      return next;
    });
  }
  adjust(id: string, name: string, routine: boolean): void {
    this.choices.update((old) => new Map(old).set(id, { name, routine }));
  }
  async create(): Promise<void> {
    if (this.creating() || this.invalid()) return;
    const template = this.chosen()[0];
    const choice = template && this.choices().get(template.id);
    if (!template || !choice) {
      if (this.batchCreated) {
        this.batchCreated = false;
        this.bots.loadBots();
      }
      this.step.set('phone');
      return;
    }
    const agent = this.providers.chosen()?.id ?? null;
    this.creating.set(true);
    this.createError.set(null);
    if (template.id === 'coder' && this.installHarness()) {
      try {
        const gateway = this.connection.activeId();
        const state = coderSnapshot.parse(await this.api.get('/v1/coder'));
        if (gateway !== this.connection.activeId()) throw Error();
        if (!state.harness || !state.useHarness) {
          const result = coderSnapshot.parse(
            await this.api.put('/v1/coder', {
              revision: state.revision,
              useHarness: true,
            }),
          );
          if (!result.harness || !result.useHarness || gateway !== this.connection.activeId())
            throw Error();
        }
      } catch {
        this.creating.set(false);
        if (this.batchCreated) {
          this.batchCreated = false;
          this.bots.loadBots();
        }
        this.createError.set(
          translate(
            'Could not install Harness Manifesto. Try again or uncheck it in Team options to continue.',
          ),
        );
        this.editingTeam.set(true);
        return;
      }
    }
    this.bots.createFromTemplate(
      choice.name.trim(),
      template.description,
      { appearance: template.appearance, ...(agent === null ? {} : { agent }) },
      (error, created) => {
        if (this.destroy.destroyed) return;
        this.creating.set(false);
        if (error !== null && !created) {
          if (this.batchCreated) {
            this.batchCreated = false;
            this.bots.loadBots();
          }
          this.createError.set(error);
          return;
        }
        this.batchCreated = true;
        this.created.update((items) => [
          ...items,
          { template, name: choice.name.trim(), routine: choice.routine },
        ]);
        if (error)
          this.warnings.update((items) => [
            ...items,
            choice.name + translate(' was created. Check its agent and appearance. ') + error,
          ]);
        this.choose(template);
        void this.create();
      },
      { id: template.id, routine: choice.routine },
      { select: false, refresh: false },
    );
  }

  readonly finishError = signal('');
  private completed = false;

  private async saveMode(): Promise<void> {
    this.finishError.set('');
    try {
      await this.host.finish(this.mode());
      this.completed = true;
    } catch (error) {
      this.finishError.set(
        typeof error === 'string'
          ? error
          : translate('Could not save your installation. Please try again.'),
      );
      return;
    }
  }

  async finish(): Promise<void> {
    if (this.saving()) return;
    this.saving.set(true);
    try {
      this.finishError.set('');
      if (this.mode() !== 'client' && !this.completed && !(await this.providers.verifyDefault())) {
        this.step.set('providers');
        return;
      }
      if (this.mode() !== 'client' && this.nameDraft() !== null) {
        const preferredName = this.preferredName().trim() || null;
        if (preferredName !== (this.settings.settings()?.preferredName ?? null)) {
          const saved = await new Promise<boolean>((resolve) =>
            this.settings.update(
              { preferredName },
              () => resolve(false),
              () => resolve(true),
            ),
          );
          if (!saved) {
            this.finishError.set(
              translate('Could not save your name. Try again or leave it blank to set it later.'),
            );
            return;
          }
        }
      }
      if (!this.completed) await this.saveMode();
      if (!this.completed || this.destroy.destroyed) return;
      this.sealed.set(true);
      const stamp = motionTime(1250);
      if (stamp) await stamp;
      if (this.destroy.destroyed) return;
      if (this.mode() !== 'server') {
        this.waking.set(true);
        return;
      }
      await this.host.hideServer();
      await this.router.navigateByUrl('/', { replaceUrl: true });
    } catch {
      this.sealed.set(false);
      this.finishError.set(translate('Setup was saved. Try finishing again to close this window.'));
    } finally {
      this.saving.set(false);
    }
  }
}

function motionTime(ms: number): Promise<void> | undefined {
  return window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches
    ? new Promise((resolve) => setTimeout(resolve, ms))
    : undefined;
}
