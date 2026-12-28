import { translate } from '@/core/i18n';
import { Injectable, computed, inject, signal } from '@angular/core';
import {
  syncToKeyedStore,
  syncToStore,
  type KeyedResourceData,
  type ResourceErrors,
} from 'flurryx';
import { EMPTY, catchError, filter, firstValueFrom, tap, throwError, type Observable } from 'rxjs';
import type {
  AgentSummary,
  AgentVersion,
  PairingCode,
  UpdateServerSettingsRequest,
} from '@fauve/shared';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { ServerIconFacade } from '@/modules/bots/application/facades/server-icon.facade';
import {
  ServerSettingsStore,
  type AgentInstallRun,
} from '@/modules/bots/application/store/server-settings.store';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';
import { ListAgentsUseCase } from '@/modules/bots/application/use-cases/list-agents.use-case';
import { ServerSettingsUseCase } from '@/modules/bots/application/use-cases/server-settings.use-case';
import { BrowserPushPort } from '@/modules/bots/core/ports/browser-push.port';
import { Untracked } from '@/modules/bots/application/store/untracked';

const noAgents: AgentSummary[] = [];

@Injectable()
export class ServerSettingsFacade {
  readonly store = inject(ServerSettingsStore);
  private readonly port = inject(ServerSettingsUseCase).port;
  private readonly listAgents = inject(ListAgentsUseCase);
  private readonly bots = inject(BotsFacade);
  private readonly icon = inject(ServerIconFacade);
  private readonly push = inject(BrowserPushPort);
  private generation = 0;
  private versionsRequest = 0;

  readonly settings = computed(() => this.store.get('SETTINGS')().data ?? null);
  readonly models = computed(() => this.store.get('MODELS')().data ?? null);
  readonly agents = computed(() => this.store.get('AGENTS')().data ?? noAgents);
  readonly error = signal<string | null>(null);
  readonly pairing = signal<PairingCode | null>(null);
  readonly pairingBusy = signal(false);
  readonly pairingError = signal<string | null>(null);
  private readonly installs = computed(() => this.store.get('INSTALLS')().data);
  private readonly lastInstallId = signal<string | null>(null);
  readonly installing = computed(
    () =>
      Object.entries(this.installs()?.isLoading ?? {}).find(
        ([, loading]) => loading === true,
      )?.[0] ?? null,
  );
  readonly installResult = computed((): AgentInstallResult | null => {
    const installs = this.installs();
    if (installs === undefined) {
      return null;
    }
    const latest = this.lastInstallId();
    if (latest !== null) {
      if (installs.isLoading[latest] === true) {
        return null;
      }
      const mapped = toInstallResult(latest, installs);
      if (mapped !== null) {
        return mapped;
      }
    }
    for (const id of Object.keys(installs.entities)) {
      const mapped = toInstallResult(id, installs);
      if (mapped !== null) {
        return mapped;
      }
    }
    return null;
  });
  readonly versions = computed(() => this.store.get('VERSIONS')().data ?? null);
  readonly notifications = signal<NotificationState>('unsupported');
  readonly notificationsError = signal<string | null>(null);

  @Untracked()
  load(): void {
    const generation = ++this.generation;
    this.store.clear('SETTINGS');
    this.store.clear('MODELS');
    this.store.clear('AGENTS');
    this.error.set(null);
    this.pairing.set(null);
    this.pairingError.set(null);
    this.pairingBusy.set(false);
    this.lastInstallId.set(null);
    this.store.clear('INSTALLS');
    this.notificationsError.set(null);
    void this.syncNotifications(generation);
    this.port
      .settings()
      .pipe(
        catchError((error: unknown) => {
          this.when(generation, () => this.error.set(message(error)));
          return EMPTY;
        }),
        filter(() => generation === this.generation),
        tap((settings) => this.icon.show(settings)),
        syncToStore(this.store, 'SETTINGS'),
      )
      .subscribe();
    this.readModels(generation);
    this.read(generation, this.listAgents.execute())
      .pipe(syncToStore(this.store, 'AGENTS'))
      .subscribe();
    this.loadVersions(generation);
  }

  @Untracked()
  update(patch: UpdateServerSettingsRequest, failed?: () => void, saved?: () => void): void {
    const generation = this.generation;
    this.error.set(null);
    this.port.updateSettings(patch).subscribe({
      next: (settings) =>
        this.when(generation, () => {
          const before = this.settings();
          this.store.update('SETTINGS', { data: settings });
          this.icon.show(settings);
          saved?.();
          const modelChanged = before?.defaultModel !== settings.defaultModel;
          const agentChanged = before?.defaultAgent !== settings.defaultAgent;
          if (
            modelChanged ||
            agentChanged ||
            before.name !== settings.name ||
            before.defaultEffort !== settings.defaultEffort
          ) {
            this.bots.refreshServerInfo();
          }

          if (modelChanged || agentChanged) {
            this.readModels(generation);
          }
        }),
      error: (error: unknown) =>
        this.when(generation, () => {
          this.error.set(message(error));
          failed?.();
        }),
    });
  }

  pairingState(id: string, cancel = false) {
    return this.port.pairingState(id, cancel);
  }

  pairDevice(device?: import('@fauve/shared').CreatePairingRequest): void {
    const generation = this.generation;
    this.pairing.set(null);
    this.pairingBusy.set(true);
    this.pairingError.set(null);
    this.port.pairDevice(device).subscribe({
      next: (code) =>
        this.when(generation, () => {
          this.pairing.set(code);
          this.pairingBusy.set(false);
        }),
      error: (error: unknown) =>
        this.when(generation, () => {
          this.pairingError.set(message(error, translate('No pairing code could be made')));
          this.pairingBusy.set(false);
        }),
    });
  }

  @Untracked()
  installAgent(id: string): void {
    const generation = this.generation;
    const action = this.agents().some((agent) => agent.id === id && agent.installed)
      ? 'update'
      : 'install';
    const run: AgentInstallRun = { action };
    this.lastInstallId.set(id);
    this.store.update('INSTALLS', {
      data: {
        entities: { [id]: run },
        isLoading: { [id]: true },
        status: {},
        errors: {},
      },
      isLoading: true,
      status: undefined,
      errors: undefined,
    });
    const here = (): boolean => generation === this.generation;
    this.port
      .installAgent(id)
      .pipe(
        catchError((error: unknown) => (here() ? throwError(() => error) : EMPTY)),
        filter(here),
        tap((agents) => {
          this.store.update('AGENTS', { data: agents });
          this.loadVersions(generation);
          this.bots.refreshServerInfo();
          this.readModels(generation);
        }),
        syncToKeyedStore(this.store, 'INSTALLS', id, {
          completeOnFirstEmission: true,
          mapResponse: () => run,
          errorNormalizer: installErrors,
        }),
      )
      .subscribe({ error: () => undefined });
  }

  async enableNotifications(): Promise<void> {
    const generation = this.generation;
    this.notifications.set('busy');
    this.notificationsError.set(null);
    try {
      if (!(await this.push.requestPermission())) {
        this.when(generation, () => {
          this.notifications.set('off');
          this.notificationsError.set(
            translate('Notifications are blocked for Fauve. Allow them in this device’s settings.'),
          );
        });
        return;
      }
      await this.subscribe();
      this.when(generation, () => this.notifications.set('on'));
    } catch (error) {
      this.when(generation, () => {
        this.notifications.set('off');
        this.notificationsError.set(
          message(error, translate('Notifications could not be turned on')),
        );
      });
    }
  }

  private async syncNotifications(generation: number): Promise<void> {
    if (!this.push.supported()) {
      this.notifications.set('unsupported');
      return;
    }
    this.notifications.set('off');
    if (!this.push.granted()) {
      return;
    }
    try {
      await this.subscribe();
      this.when(generation, () => this.notifications.set('on'));
    } catch {
      // The button stays, so a tap tries again with the error shown.
    }
  }

  private async subscribe(): Promise<void> {
    const key = await firstValueFrom(this.port.pushKey());
    await firstValueFrom(this.port.subscribePush(await this.push.subscribe(key)));
  }

  private loadVersions(generation: number): void {
    const request = ++this.versionsRequest;
    const versions: Observable<AgentVersion[]> = this.port
      .agentVersions()
      .pipe(catchError(() => [[]]));
    this.store.clear('VERSIONS');
    this.read(generation, versions)
      .pipe(
        filter(() => request === this.versionsRequest),
        syncToStore(this.store, 'VERSIONS'),
      )
      .subscribe();
  }

  private readModels(generation: number): void {
    this.read(generation, this.port.serverModels())
      .pipe(syncToStore(this.store, 'MODELS'))
      .subscribe();
  }

  private read<T>(generation: number, request: Observable<T>): Observable<T> {
    return request.pipe(
      catchError(() => EMPTY),
      filter(() => generation === this.generation),
    );
  }

  private when(generation: number, apply: () => void): void {
    if (generation === this.generation) {
      apply();
    }
  }
}

export type NotificationState = 'unsupported' | 'off' | 'busy' | 'on';

export type AgentInstallResult =
  | { readonly id: string; readonly action: 'install' | 'update'; readonly ok: true }
  | {
      readonly id: string;
      readonly action: 'install' | 'update';
      readonly ok: false;
      readonly code: string;
      readonly message: string;
    };

function toInstallResult(
  id: string,
  installs: KeyedResourceData<string, AgentInstallRun>,
): AgentInstallResult | null {
  const action = installs.entities[id]?.action;
  if (action === undefined || installs.isLoading[id] === true) {
    return null;
  }
  const status = installs.status[id];
  if (status === 'Success') {
    return { id, action, ok: true };
  }
  if (status === 'Error') {
    const error = installs.errors[id]?.[0];
    return {
      id,
      action,
      ok: false,
      code: error?.code ?? 'UNKNOWN',
      message: error?.message ?? translate('The agent could not be installed'),
    };
  }
  return null;
}

function installErrors(error: unknown): ResourceErrors {
  return [
    {
      code: error instanceof GatewayRequestError ? error.code : 'UNKNOWN',
      message: message(error, translate('The agent could not be installed')),
    },
  ];
}

function message(
  error: unknown,
  fallback = translate('The server settings could not be loaded'),
): string {
  return error instanceof Error ? error.message : fallback;
}
