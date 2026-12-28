import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';
import { TestBed } from '@angular/core/testing';
import type {
  AgentSummary,
  AgentVersion,
  PairingCode,
  PushSubscriptionRequest,
  ServerSettings,
} from '@fauve/shared';
import { type Observable, Subject, of, throwError } from 'rxjs';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { ServerSettingsFacade } from '@/modules/bots/application/facades/server-settings.facade';
import { ServerIconFacade } from '@/modules/bots/application/facades/server-icon.facade';
import { ListAgentsUseCase } from '@/modules/bots/application/use-cases/list-agents.use-case';
import { ServerSettingsUseCase } from '@/modules/bots/application/use-cases/server-settings.use-case';
import { ServerSettingsPort } from '@/modules/bots/core/ports/server-settings.port';
import { BrowserPushPort } from '@/modules/bots/core/ports/browser-push.port';

const stored: ServerSettings = {
  name: null,
  defaultModel: null,
  defaultEffort: null,
  routineModel: null,
  approvalTimeoutMs: 60_000,
  scheduler: true,
  autonomous: true,
  providerFallback: true,
  providerFallbacks: null,
  companionId: null,
  companionManner: null,
  orchestration: false,
  sessionsRunningMax: 3,
  orchestratorModel: null,
  browserBackend: 'auto',
  usageRetentionDays: 90,
  defaultAgent: null,
  icon: null,
};

const code: PairingCode = {
  code: 'ABCD2345',
  expiresAt: '2026-11-09T10:10:00.000Z',
  name: 'Phone',
  platform: 'ios',
};

describe('ServerSettingsFacade', () => {
  let replies: Subject<ServerSettings>[];
  let refreshed: number;
  let refuse: boolean;
  let current: ServerSettings;
  let modelLoads: number;
  let pairingReply: Observable<PairingCode>;
  let installReply: Observable<AgentSummary[]>;
  let versionReplies: Subject<AgentVersion[]>[];
  let subscribed: PushSubscriptionRequest[];
  let browser: FakeBrowserPush;

  beforeEach(() => {
    replies = [];
    refreshed = 0;
    refuse = false;
    current = stored;
    modelLoads = 0;
    pairingReply = of(code);
    installReply = of([]);
    versionReplies = [];
    subscribed = [];
    browser = new FakeBrowserPush();
    const port: ServerSettingsPort = {
      settings: () => {
        const reply = new Subject<ServerSettings>();
        replies.push(reply);
        return reply;
      },
      updateSettings: (patch) => {
        if (refuse) {
          return throwError(() => new Error('Model is not offered'));
        }
        current = {
          ...current,
          ...(patch.defaultModel !== undefined ? { defaultModel: patch.defaultModel } : {}),
          scheduler: patch.scheduler ?? current.scheduler,
          ...(patch.defaultAgent !== undefined ? { defaultAgent: patch.defaultAgent } : {}),
          ...(patch.icon !== undefined ? { icon: patch.icon } : {}),
          ...(patch.name !== undefined ? { name: patch.name } : {}),
        };
        return of(current);
      },
      serverModels: () => {
        modelLoads += 1;
        return throwError(() => new Error('unavailable'));
      },
      pairingState: async () => 'pending' as const,
      pairDevice: () => pairingReply,
      installAgent: () => installReply,
      agentVersions: () => {
        const reply = new Subject<AgentVersion[]>();
        versionReplies.push(reply);
        return reply;
      },
      pushKey: () => of('BPublicKey'),
      subscribePush: (subscription) => {
        subscribed.push(subscription);
        return of(undefined);
      },
    };
    TestBed.configureTestingModule({
      providers: [
        ServerSettingsFacade,
        ServerSettingsUseCase,
        ServerIconFacade,
        { provide: ServerSettingsPort, useValue: port },
        { provide: BrowserPushPort, useValue: browser },
        {
          provide: ListAgentsUseCase,
          useValue: {
            execute: () => of([]),
          },
        },
        { provide: BotsFacade, useValue: { refreshServerInfo: () => (refreshed += 1) } },
      ],
    });
  });

  it('shows the stored and the saved server picture beside the name in the left panel', () => {
    const facade = TestBed.inject(ServerSettingsFacade);
    const icon = TestBed.inject(ServerIconFacade);
    const picture = 'data:image/webp;base64,SG9tZQ==';
    facade.load();
    replies[0]?.next({ ...stored, icon: picture });
    expect(icon.icon()).toBe(picture);

    facade.update({ icon: null });
    expect(facade.settings()?.icon).toBeNull();
    expect(icon.icon()).toBeNull();

    refuse = true;
    facade.update({ icon: picture });
    expect(icon.icon()).toBeNull();
  });

  it('shows the stored and the saved display name in the left panel', () => {
    const facade = TestBed.inject(ServerSettingsFacade);
    const icon = TestBed.inject(ServerIconFacade);
    facade.load();
    replies[0]?.next({ ...stored, name: 'Mac mini' });
    expect(icon.name()).toBe('Mac mini');

    facade.update({ name: 'Salon' });
    expect(icon.name()).toBe('Salon');
  });

  it('turns notifications on with the server key, or says the permission was refused', async () => {
    const facade = TestBed.inject(ServerSettingsFacade);
    facade.load();
    await Promise.resolve();
    expect(facade.notifications()).toBe('off');

    browser.allow = false;
    await facade.enableNotifications();
    expect(facade.notifications()).toBe('off');
    expect(facade.notificationsError()).toContain('blocked');
    expect(subscribed).toEqual([]);

    browser.allow = true;
    await facade.enableNotifications();
    expect(browser.keys).toEqual(['BPublicKey']);
    expect(subscribed).toEqual([subscription]);
    expect(facade.notifications()).toBe('on');
    expect(facade.notificationsError()).toBeNull();
  });

  it('shows why notifications could not be turned on when the browser fails to subscribe', async () => {
    browser.fail = true;
    const facade = TestBed.inject(ServerSettingsFacade);
    facade.load();
    await facade.enableNotifications();
    expect(facade.notifications()).toBe('off');
    expect(facade.notificationsError()).toBe('The push service is unreachable');
    expect(subscribed).toEqual([]);
  });

  it('subscribes an allowed browser again with the server key on load, and hides the button where push is missing', async () => {
    browser.permission = true;
    const facade = TestBed.inject(ServerSettingsFacade);
    facade.load();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(browser.keys).toEqual(['BPublicKey']);
    expect(subscribed).toEqual([subscription]);
    expect(facade.notifications()).toBe('on');

    browser.available = false;
    facade.load();
    expect(facade.notifications()).toBe('unsupported');
  });

  it('reads the agent versions on load, null until they arrive', () => {
    const facade = TestBed.inject(ServerSettingsFacade);
    facade.load();
    expect(facade.versions()).toBeNull();
    const versions = [{ id: 'opencode', version: '2.2.7', latest: '2.3.0' }];
    versionReplies[0]?.next(versions);
    expect(facade.versions()).toEqual(versions);
  });

  it('installs an agent, shows it busy, says it worked, and reads the versions again', () => {
    const facade = TestBed.inject(ServerSettingsFacade);
    facade.load();
    versionReplies[0]?.next([{ id: 'opencode', version: null, latest: '2.3.0' }]);
    const reply = new Subject<AgentSummary[]>();
    installReply = reply;
    facade.installAgent('opencode');
    expect(facade.installing()).toBe('opencode');
    const installed = { id: 'opencode', label: 'OpenCode', installed: true, installHint: null };
    reply.next([installed]);
    expect(facade.installing()).toBeNull();
    expect(facade.agents()).toEqual([installed]);
    expect(facade.installResult()).toEqual({ id: 'opencode', action: 'install', ok: true });
    expect(refreshed).toBe(1);
    expect(facade.versions()).toBeNull();
    versionReplies[1]?.next([{ id: 'opencode', version: '2.3.0', latest: '2.3.0' }]);
    expect(facade.versions()).toEqual([{ id: 'opencode', version: '2.3.0', latest: '2.3.0' }]);
  });

  it('shows the latest update result when updating several agents in a row', () => {
    const facade = TestBed.inject(ServerSettingsFacade);
    facade.load();
    const agents = ['codex', 'antigravity', 'vibe'].map((id) => ({
      id,
      label: id,
      installed: true,
      installHint: 'install',
    }));
    facade.store.update('AGENTS', { data: agents });
    for (const { id } of agents) {
      const reply = new Subject<AgentSummary[]>();
      installReply = reply;
      facade.installAgent(id);
      expect(facade.installing()).toBe(id);
      expect(facade.installResult()).toBeNull();
      reply.next(agents);
      expect(facade.installResult()).toEqual({ id, action: 'update', ok: true });
    }
  });

  it('keeps the versions read after an install over a slower read from before it, or from another server', () => {
    const facade = TestBed.inject(ServerSettingsFacade);
    facade.load();
    facade.installAgent('opencode');
    const fresh = [{ id: 'opencode', version: '2.3.0', latest: '2.3.0' }];
    versionReplies[1]?.next(fresh);
    versionReplies[0]?.next([{ id: 'opencode', version: null, latest: null }]);
    expect(facade.versions()).toEqual(fresh);

    facade.load();
    versionReplies[1]?.next(fresh);
    expect(facade.versions()).toBeNull();
  });

  it('says which update failed and why, and clears it on the next try', () => {
    const facade = TestBed.inject(ServerSettingsFacade);
    facade.load();
    facade.store.update('AGENTS', {
      data: [{ id: 'claude', label: 'Claude Code', installed: true, installHint: 'x' }],
    });
    installReply = throwError(() => new Error('npm is not on the host PATH'));
    facade.installAgent('claude');
    expect(facade.installing()).toBeNull();
    expect(facade.installResult()).toEqual({
      id: 'claude',
      action: 'update',
      ok: false,
      code: 'UNKNOWN',
      message: 'npm is not on the host PATH',
    });
    installReply = new Subject<AgentSummary[]>();
    facade.installAgent('claude');
    expect(facade.installResult()).toBeNull();
  });

  it('shows a second agent install failure instead of an earlier succeeded install', () => {
    const facade = TestBed.inject(ServerSettingsFacade);
    facade.load();
    const first = new Subject<AgentSummary[]>();
    installReply = first;
    facade.installAgent('claude');
    first.next([{ id: 'claude', label: 'Claude Code', installed: true, installHint: 'x' }]);
    expect(facade.installResult()).toEqual({ id: 'claude', action: 'install', ok: true });

    const second = new Subject<AgentSummary[]>();
    installReply = second;
    facade.installAgent('codex');
    expect(facade.installResult()).toBeNull();
    second.error(new Error('network timeout'));
    expect(facade.installResult()).toEqual({
      id: 'codex',
      action: 'install',
      ok: false,
      code: 'UNKNOWN',
      message: 'network timeout',
    });
  });

  it("keeps the gateway's code when uv is missing on the host, in the store by agent id", () => {
    const facade = TestBed.inject(ServerSettingsFacade);
    facade.load();
    const message = 'uv is not installed on the host and could not be installed.';
    installReply = throwError(() => new GatewayRequestError('agent_installer_missing', message));
    facade.installAgent('vibe');
    expect(facade.installResult()).toEqual({
      id: 'vibe',
      action: 'install',
      ok: false,
      code: 'agent_installer_missing',
      message,
    });
    const installs = facade.store.get('INSTALLS')().data;
    expect({
      data: installs?.entities['vibe'],
      isLoading: installs?.isLoading['vibe'],
      status: installs?.status['vibe'],
      errors: installs?.errors['vibe'],
    }).toMatchObject({
      data: { action: 'install' },
      isLoading: false,
      status: 'Error',
      errors: [{ code: 'agent_installer_missing', message }],
    });
  });

  it('drops an install reply from the server the app has left', () => {
    const facade = TestBed.inject(ServerSettingsFacade);
    facade.load();
    const reply = new Subject<AgentSummary[]>();
    installReply = reply;
    facade.installAgent('vibe');
    expect(facade.installing()).toBe('vibe');
    facade.load();
    expect(facade.installing()).toBeNull();
    reply.error(new GatewayRequestError('agent_install_failed', 'late'));
    expect(facade.installResult()).toBeNull();
  });

  it('holds what it read in its store, and empties it when another load starts', () => {
    const facade = TestBed.inject(ServerSettingsFacade);
    facade.load();
    replies[0]?.next(stored);
    expect(facade.store.get('SETTINGS')().data).toEqual(stored);

    facade.load();

    expect(facade.settings()).toBeNull();
    expect(facade.agents()).toEqual([]);
    expect(facade.versions()).toBeNull();
  });

  it("drops the previous server's late reply", () => {
    const facade = TestBed.inject(ServerSettingsFacade);
    facade.load();
    facade.load();
    replies[1]?.next({ ...stored, name: 'Cabin' });
    replies[0]?.next({ ...stored, name: 'Old' });
    expect(facade.settings()?.name).toBe('Cabin');
    expect(facade.models()).toBeNull();
  });

  it('keeps a saved change, refreshes the model label, and reports a refusal', () => {
    const facade = TestBed.inject(ServerSettingsFacade);
    facade.load();
    replies[0]?.next(stored);
    facade.update({ defaultModel: 'opus' });
    expect(facade.settings()?.defaultModel).toBe('opus');
    expect(refreshed).toBe(1);
    facade.update({ scheduler: false });
    expect(refreshed).toBe(1);
    refuse = true;
    let reverted = false;
    facade.update({ defaultModel: 'gone' }, () => (reverted = true));
    expect(facade.error()).toBe('Model is not offered');
    expect(reverted).toBe(true);
    expect(facade.settings()?.defaultModel).toBe('opus');
  });

  it('reloads the default model list and the chat label when the default agent changes', () => {
    const facade = TestBed.inject(ServerSettingsFacade);
    facade.load();
    replies[0]?.next(stored);
    const loads = modelLoads;
    facade.update({ defaultAgent: 'opencode' });
    expect(facade.settings()?.defaultAgent).toBe('opencode');
    expect(refreshed).toBe(1);
    expect(modelLoads).toBe(loads + 1);
  });

  it('shows a pairing code for a phone, or why none was made', () => {
    const facade = TestBed.inject(ServerSettingsFacade);
    facade.load();
    facade.pairDevice();
    expect(facade.pairing()).toEqual(code);
    expect(facade.pairingBusy()).toBe(false);
    pairingReply = throwError(() => new Error('Only the host can pair a device'));
    facade.load();
    facade.pairDevice();
    expect(facade.pairing()).toBeNull();
    expect(facade.pairingError()).toBe('Only the host can pair a device');
  });
});

const subscription: PushSubscriptionRequest = {
  endpoint: 'https://web.push.apple.com/abc',
  keys: { p256dh: 'BKey', auth: 'auth' },
};

class FakeBrowserPush implements BrowserPushPort {
  available = true;
  permission = false;
  allow = true;
  fail = false;
  readonly keys: string[] = [];

  supported(): boolean {
    return this.available;
  }

  granted(): boolean {
    return this.permission;
  }

  requestPermission(): Promise<boolean> {
    this.permission = this.allow;
    return Promise.resolve(this.allow);
  }

  launchBot(): string | null {
    return null;
  }

  onTap(): () => void {
    return () => undefined;
  }

  subscribe(publicKey: string): Promise<PushSubscriptionRequest> {
    this.keys.push(publicKey);
    return this.fail
      ? Promise.reject(new Error('The push service is unreachable'))
      : Promise.resolve(subscription);
  }
}
