import { AgentConnections } from '../first-run/agent-connections.component';
import { HarnessLogo } from '../harness-logo.directive';
import { translate } from '@/core/i18n';
import { serverGroups, voicePanel, type ServerGroupId } from './server-groups';
import { SpeechSettingsCard } from '../speech-settings/speech-settings.component';
import { PhoneSetup } from '@/modules/bots/presentation/phone-setup/phone-setup.component';
import {
  afterNextRender,
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  Injector,
  input,
  linkedSignal,
  signal,
  viewChild,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { ActivatedRoute } from '@angular/router';
import {
  approvalTimeoutMaxMs,
  approvalTimeoutMinMs,
  botNameMaxLength,
  browserBackends,
  defaultAgents,
  sessionsOpenMax,
  type ProviderFallbackEntry,
} from '@fauve/shared';

import { ConnectorsCard } from '@/modules/bots/presentation/connectors-card/connectors-card.component';
import { HostMcpEditor } from '@/modules/bots/presentation/host-mcp-editor/host-mcp-editor.component';
import { VoiceSettings } from '@/modules/bots/presentation/voice-settings/voice-settings.component';
import { FallbackListEditor } from '@/modules/bots/presentation/fallback-list/fallback-list.component';
import { groupModels } from '@/modules/bots/presentation/model-groups';
import { GatewayConnection, isTauriRuntime } from '@/connection/gateway-connection';
import { pairingOrigin } from '@/connection/pairing-address';
import { ServerSettingsFacade } from '@/modules/bots/application/facades/server-settings.facade';
import {
  ContextDetail,
  type ContextKind,
} from '@/modules/bots/presentation/context-detail/context-detail.component';
import { agentRows, installProgress, type AgentRow } from '@/modules/bots/core/rules/agent-rows';
import { fallbackRequest } from '@/modules/bots/core/rules/fallback-list';
import { focusRow } from '@/modules/bots/presentation/drill-focus';
import { partIcons } from '@/modules/bots/presentation/part-icons';
import { inputValue } from '@/modules/bots/presentation/input-value';
import { serverDisplayName, serverInitials } from '@/modules/bots/core/rules/sidebar-connection';
import { ServerIconImagePort } from '@/modules/bots/core/ports/server-icon-image.port';
import { HostUpdateCard } from '@/modules/bots/presentation/host-update/host-update.component';

@Component({
  selector: 'fauve-server-settings',
  imports: [
    AgentConnections,
    HarnessLogo,
    NgTemplateOutlet,
    HostUpdateCard,
    PhoneSetup,
    ContextDetail,

    ConnectorsCard,
    HostMcpEditor,
    VoiceSettings,
    SpeechSettingsCard,
    FallbackListEditor,
  ],
  templateUrl: './server-settings.component.html',
  styleUrls: [
    './server-settings.component.css',
    './server-settings.agents.css',
    './server-settings.groups.css',
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ServerSettingsSection {
  protected readonly tr = translate;

  private readonly facade = inject(ServerSettingsFacade);
  private readonly connection = inject(GatewayConnection);
  private readonly images = inject(ServerIconImagePort);

  readonly pairingAddress = linkedSignal(() => pairingOrigin(this.connection.url()) ?? '');
  readonly sessionLimits = Array.from({ length: sessionsOpenMax }, (_, i) => i + 1);
  readonly nameMax = botNameMaxLength;
  readonly minSeconds = approvalTimeoutMinMs / 1000;
  readonly maxSeconds = approvalTimeoutMaxMs / 1000;
  readonly settings = this.facade.settings;
  readonly models = this.facade.models;
  readonly error = this.facade.error;
  readonly installing = this.facade.installing;
  readonly notifications = this.facade.notifications;
  readonly notificationsError = this.facade.notificationsError;
  readonly desktopApp = isTauriRuntime();
  readonly query = input('');
  readonly groups = computed(() => serverGroups(this.query(), this.desktopApp));
  private readonly voiceLink = inject(ActivatedRoute).snapshot.fragment === 'voice';
  readonly initialVoicePanel = computed(() => voicePanel(this.query(), this.voiceLink));
  readonly expanded = linkedSignal<readonly ServerGroupId[]>(() => {
    const match = this.groups().single;
    if (match) return [match];
    return this.voiceLink && !this.query() ? ['voice'] : [];
  });

  toggleGroup(id: ServerGroupId, card: HTMLElement): void {
    this.expanded.update((open) =>
      open.includes(id) ? open.filter((item) => item !== id) : [...open, id],
    );
    if (this.expanded().includes(id)) {
      afterNextRender(() => card.scrollIntoView?.({ block: 'nearest' }), {
        injector: this.injector,
      });
    }
  }

  readonly defaultAgents = computed(() =>
    this.facade.agents().filter((agent) => defaultAgents.some((id) => id === agent.id)),
  );
  readonly modelGroups = computed(() => groupModels(this.models()?.models ?? []));
  readonly agentRows = computed(() => agentRows(this.facade.agents(), this.facade.versions()));
  progressFor(row: AgentRow): string {
    return installProgress(row.label, row.method, row.state === 'missing' ? 'install' : 'update');
  }
  readonly installResult = this.facade.installResult;
  readonly installAnnouncement = computed(() => {
    const result = this.installResult();
    if (result === null) {
      return '';
    }
    const label = this.facade.agents().find((agent) => agent.id === result.id)?.label ?? result.id;
    return result.ok
      ? `${label} ${result.action === 'update' ? 'updated' : 'installed'} successfully`
      : `${label} ${result.action} failed: ${result.message}`;
  });
  readonly serverLabel = computed(() => {
    const saved =
      this.connection.connections().find((entry) => entry.id === this.connection.activeId())
        ?.name ?? '';
    const label = serverDisplayName(this.settings()?.name ?? null, saved);
    return label.length > 0 ? label : translate('this server');
  });
  readonly initials = computed(() => serverInitials(this.serverLabel()));
  readonly iconBusy = signal(false);
  readonly providerDefault = computed(() => {
    const list = this.models();
    const id = list?.defaultId ?? null;
    return id === null
      ? translate('provider default')
      : (list?.models.find((m) => m.id === id)?.label ?? id);
  });
  readonly rows: readonly { kind: ContextKind; label: string; summary: string; icon: string }[] = [
    {
      kind: 'sharedMemory',
      get label() {
        return translate('Shared memory');
      },
      get summary() {
        return translate('Notes every golem reads');
      },
      icon: partIcons.memory,
    },
    {
      kind: 'shared',
      get label() {
        return translate('Shared files');
      },
      get summary() {
        return translate('Files every golem opens');
      },
      icon: partIcons.workspace,
    },
    {
      kind: 'skills',
      get label() {
        return translate('Skill library');
      },
      get summary() {
        return translate('Skills any golem can learn');
      },
      icon: partIcons.skills,
    },
    {
      kind: 'mcp',
      get label() {
        return translate('MCP servers');
      },
      get summary() {
        return translate('Tools every golem can call');
      },
      icon: partIcons.mcp,
    },
  ];
  readonly detail = signal<ContextKind | null>(null);
  readonly connectingAgents = signal(false);
  private readonly host = inject(ElementRef<HTMLElement>);
  private readonly injector = inject(Injector);
  private readonly voiceCard = viewChild('voice', { read: ElementRef<HTMLElement> });

  installAgent(id: string): void {
    this.facade.installAgent(id);
  }

  enableNotifications(): void {
    void this.facade.enableNotifications();
  }

  private followVoiceCard(): void {
    const following = signal(true);
    const page = (this.host.nativeElement as HTMLElement).ownerDocument;
    const events = ['wheel', 'pointerdown', 'keydown', 'touchstart'] as const;
    const stop = (): void => {
      following.set(false);
      for (const type of events) {
        page.removeEventListener(type, stop, true);
      }
    };
    for (const type of events) {
      page.addEventListener(type, stop, { capture: true, passive: true });
    }
    inject(DestroyRef).onDestroy(stop);
    afterRenderEffect(() => {
      this.settings();
      this.error();
      this.agentRows();
      const card = this.voiceCard();
      if (following() && card !== undefined) {
        card.nativeElement.scrollIntoView({ block: 'center' });
      }
    });
  }

  closeAgents(): void {
    this.connectingAgents.set(false);
    focusRow(this.host, this.injector, 'agents');
  }

  closeDetail(): void {
    const kind = this.detail();
    this.detail.set(null);
    if (kind !== null) {
      focusRow(this.host, this.injector, kind);
    }
  }
  readonly notice = signal('');

  constructor() {
    if (this.voiceLink) {
      this.followVoiceCard();
    }
    effect(() => {
      this.connection.activeId();
      this.connection.url();
      this.connection.token();
      this.detail.set(null);
      this.connectingAgents.set(false);
      this.facade.load();
    });
    effect(() => {
      const result = this.installResult();
      if (result === null) {
        return;
      }
      afterNextRender(
        () => {
          const host = this.host.nativeElement as HTMLElement;
          const row = host.querySelector(`.agents [data-agent="${CSS.escape(result.id)}"]`);
          const line = row?.querySelector<HTMLElement>('.result');
          const active = host.ownerDocument.activeElement;
          if (
            row &&
            line &&
            (active === null || active === host.ownerDocument.body || row.contains(active))
          ) {
            line.focus();
          }
        },
        { injector: this.injector },
      );
    });
  }

  onName(event: Event, field: 'name' | 'preferredName' = 'name'): void {
    const name = inputValue(event).trim();
    if (event.target instanceof HTMLInputElement) event.target.value = name;
    if (name !== (this.settings()?.[field] ?? '')) {
      this.save({ [field]: name || null }, event);
    }
  }

  async onIcon(event: Event): Promise<void> {
    const input = event.target instanceof HTMLInputElement ? event.target : null;
    const file = input?.files?.[0] ?? null;
    if (input !== null) {
      input.value = '';
    }
    if (file === null) {
      return;
    }
    this.notice.set(translate('Preparing the picture…'));
    this.iconBusy.set(true);
    let icon: string | null = null;
    try {
      icon = await this.images.shrink(file);
    } catch {
      // The canvas can still fail to draw or encode; that reads as an image that cannot be used.
    } finally {
      this.iconBusy.set(false);
    }
    if (icon === null) {
      this.notice.set(
        translate('That image could not be used. Try a PNG, JPEG, or WebP under 20 MB.'),
      );
      return;
    }
    this.saveIcon(icon);
  }

  removeIcon(): void {
    this.saveIcon(null);
  }

  onEffort(event: Event): void {
    const effort = inputValue(event);
    this.save({ defaultEffort: effort.length === 0 ? null : effort }, event);
  }

  onModel(event: Event): void {
    const model = inputValue(event);
    this.save({ defaultModel: model.length === 0 ? null : model }, event);
  }

  onRoutineModel(event: Event): void {
    const model = inputValue(event);
    this.save({ routineModel: model.length === 0 ? null : model }, event);
  }

  onTimeout(event: Event): void {
    const seconds = Number(inputValue(event));
    if (!Number.isInteger(seconds) || seconds < this.minSeconds || seconds > this.maxSeconds) {
      this.reset(event);
      this.notice.set(
        translate(
          'The approval timeout must be {0} to {1} seconds; it was put back.',
          this.minSeconds,
          this.maxSeconds,
        ),
      );
      return;
    }
    this.save({ approvalTimeoutMs: seconds * 1000 }, event);
  }

  onScheduler(event: Event): void {
    const on = event.target instanceof HTMLInputElement && event.target.checked;
    this.save({ scheduler: on }, event);
  }

  onAutonomous(event: Event): void {
    const on = event.target instanceof HTMLInputElement && event.target.checked;
    this.save({ autonomous: on }, event);
  }

  onOrchestration(event: Event): void {
    const on = event.target instanceof HTMLInputElement && event.target.checked;
    this.save({ orchestration: on }, event);
  }

  onSessionLimit(event: Event): void {
    this.save({ sessionsRunningMax: Number(inputValue(event)) }, event);
  }

  onRouterModel(event: Event): void {
    const model = inputValue(event);
    this.save({ orchestratorModel: model.length === 0 ? null : model }, event);
  }

  onBrowserBackend(event: Event): void {
    const value = inputValue(event);
    const backend = browserBackends.find((entry) => entry === value);
    if (backend !== undefined) {
      this.save({ browserBackend: backend }, event);
    }
  }

  onProviderFallback(event: Event): void {
    const on = event.target instanceof HTMLInputElement && event.target.checked;
    this.save({ providerFallback: on }, event);
  }

  readonly fallbackSaving = signal(false);

  onProviderFallbacks(list: ProviderFallbackEntry[]): void {
    this.notice.set('');
    this.fallbackSaving.set(true);
    this.facade.update(
      { providerFallbacks: fallbackRequest(list) },
      () => this.fallbackSaving.set(false),
      () => {
        this.fallbackSaving.set(false);
        this.notice.set(translate('Saved'));
      },
    );
  }

  onAgent(event: Event): void {
    const value = inputValue(event);
    this.save({ defaultAgent: defaultAgents.find((id) => id === value) ?? null }, event);
  }

  private save(patch: Parameters<ServerSettingsFacade['update']>[0], event: Event): void {
    this.notice.set('');
    this.facade.update(
      patch,
      () => this.reset(event),
      () => this.notice.set(translate('Saved')),
    );
  }

  private saveIcon(icon: string | null): void {
    this.notice.set('');
    this.facade.update({ icon }, undefined, () => this.notice.set(translate('Saved')));
  }

  private reset(event: Event): void {
    const target = event.target;
    const settings = this.settings();
    if (settings === null) {
      return;
    }
    if (target instanceof HTMLInputElement && target.type === 'checkbox') {
      const field = target.dataset['field'];
      target.checked =
        field === 'autonomous'
          ? settings.autonomous
          : field === 'orchestration'
            ? settings.orchestration
            : field === 'providerFallback'
              ? settings.providerFallback
              : settings.scheduler;
    } else if (target instanceof HTMLInputElement && target.type === 'number') {
      target.value = String(settings.approvalTimeoutMs / 1000);
    } else if (target instanceof HTMLInputElement) {
      target.value =
        (target.dataset['field'] === 'preferredName' ? settings.preferredName : settings.name) ??
        '';
    } else if (target instanceof HTMLSelectElement) {
      const field = target.dataset['field'];
      if (field === 'sessionsRunningMax') {
        target.value = String(settings.sessionsRunningMax);
        return;
      }
      target.value =
        (field === 'effort'
          ? settings.defaultEffort
          : field === 'agent'
            ? settings.defaultAgent
            : field === 'routine'
              ? settings.routineModel
              : field === 'router'
                ? settings.orchestratorModel
                : field === 'browserBackend'
                  ? settings.browserBackend
                  : settings.defaultModel) ?? '';
    }
  }
}
