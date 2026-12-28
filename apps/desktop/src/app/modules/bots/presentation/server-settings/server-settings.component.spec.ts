import { Component, input, output, signal } from '@angular/core';
import { HostMcpFacade } from '@/modules/bots/application/facades/host-mcp.facade';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute } from '@angular/router';
import type {
  AgentSummary,
  AgentVersion,
  ModelList,
  PairingCode,
  ServerSettings,
  UpdateServerSettingsRequest,
} from '@fauve/shared';
import { GatewayConnection } from '@/connection/gateway-connection';
import { ContextEditFacade } from '@/modules/bots/application/facades/context-edit.facade';
import { FallbackChoicesFacade } from '@/modules/bots/application/facades/fallback-choices.facade';
import {
  type AgentInstallResult,
  ServerSettingsFacade,
} from '@/modules/bots/application/facades/server-settings.facade';
import { ServerIconImagePort } from '@/modules/bots/core/ports/server-icon-image.port';
import { ConnectorsCard } from '@/modules/bots/presentation/connectors-card/connectors-card.component';
import { ContextDetail } from '@/modules/bots/presentation/context-detail/context-detail.component';
import { VoiceSettings } from '@/modules/bots/presentation/voice-settings/voice-settings.component';
import { ServerSettingsSection } from '@/modules/bots/presentation/server-settings/server-settings.component';

@Component({
  selector: 'fauve-context-detail',
  template: '<button (click)="back.emit()">Back</button>',
})
class FakeDetail {
  readonly kind = input<string>();
  readonly botId = input<string | null>();
  readonly back = output();
}

@Component({
  selector: 'fauve-connectors-card',
  template: '',
})
class FakeConnectors {}

@Component({
  selector: 'fauve-voice-settings',
  template: '',
})
class FakeVoice {
  readonly panel = input<string>();
}

class FakeFacade {
  loads = 0;
  updates: UpdateServerSettingsRequest[] = [];
  refuse = false;
  readonly settings = signal<ServerSettings | null>({
    name: null,
    defaultModel: 'haiku',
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
  });
  readonly models = signal<ModelList | null>({
    provider: 'claude',
    models: [
      { id: 'opus', label: 'Opus 5.5' },
      { id: 'haiku', label: 'Haiku 5.5' },
    ],
    defaultId: 'opus',
    efforts: [],
    defaultEffort: null,
  });
  readonly agents = signal<AgentSummary[]>([
    { id: 'claude', label: 'Claude Code', installed: true, installHint: null },
    {
      id: 'opencode',
      label: 'OpenCode',
      installed: true,
      installHint: 'npm install -g @opencode/cli',
    },
    {
      id: 'later',
      label: 'Later Agent',
      installed: false,
      installHint: 'npm install -g later-acp',
    },
  ]);
  readonly error = signal<string | null>(null);
  readonly pairing = signal<PairingCode | null>(null);
  readonly pairingBusy = signal(false);
  readonly pairingError = signal<string | null>(null);
  readonly installing = signal<string | null>(null);
  readonly installResult = signal<AgentInstallResult | null>(null);
  readonly versions = signal<AgentVersion[] | null>([]);
  readonly notifications = signal<'unsupported' | 'off' | 'busy' | 'on'>('off');
  readonly notificationsError = signal<string | null>(null);
  readonly installs: string[] = [];

  enableNotifications(): Promise<void> {
    this.notifications.set('on');
    return Promise.resolve();
  }

  installAgent(id: string): void {
    this.installs.push(id);
    this.installing.set(id);
  }

  pairDevice(): void {
    this.pairing.set({
      code: 'ABCD2345',
      expiresAt: new Date(Date.now() + 600000).toISOString(),
      name: 'Phone',
      platform: 'ios',
    });
  }

  load(): void {
    this.loads += 1;
  }

  update(patch: UpdateServerSettingsRequest, failed?: () => void, saved?: () => void): void {
    this.updates.push(patch);
    if (this.refuse) {
      failed?.();
    } else {
      saved?.();
    }
  }
}

class FakeImages extends ServerIconImagePort {
  shrunk: Blob[] = [];
  result: string | null = 'data:image/webp;base64,SG9tZQ==';

  shrink(file: Blob): Promise<string | null> {
    this.shrunk.push(file);
    return Promise.resolve(this.result);
  }
}

describe('ServerSettingsSection', () => {
  let facade: FakeFacade;
  let images: FakeImages;
  const activeId = signal('a');
  const gatewayUrl = signal('x');
  let attached: HTMLElement[] = [];
  const attach = (host: HTMLElement): HTMLElement => {
    document.body.append(host);
    attached.push(host);
    return host;
  };
  afterEach(() => {
    attached.forEach((host) => host.remove());
    attached = [];
  });

  beforeEach(() => {
    gatewayUrl.set('x');
    facade = new FakeFacade();
    images = new FakeImages();
    TestBed.configureTestingModule({
      providers: [
        { provide: ServerSettingsFacade, useValue: facade },
        { provide: ServerIconImagePort, useValue: images },
        {
          provide: HostMcpFacade,
          useValue: {
            servers: signal([]),
            loading: signal(false),
            saving: signal(false),
            loaded: signal(true),
            error: signal<string | null>(null),
            load: () => undefined,
            save: () => undefined,
          },
        },
        {
          provide: ContextEditFacade,
          useValue: {
            appleStatus: signal({
              connected: false,
              macHost: true,
              hostDevice: true,
              access: null,
              lastCheckedAt: null,
            }),
            appleAccess: signal(null),
            appleAsking: signal(false),
            error: signal(null),
            loadAppleAppsStatus: () => undefined,
            connectAppleApps: () => undefined,
            askAppleAccess: () => undefined,
          },
        },
        {
          provide: GatewayConnection,
          useValue: {
            activeId,
            prepare: async () => undefined,
            current: () => '',
            url: gatewayUrl,
            token: () => '',
            connections: signal([{ id: 'a', name: 'Mac mini', url: 'x' }]),
          },
        },
        { provide: ActivatedRoute, useValue: { snapshot: { fragment: null } } },
        {
          provide: FallbackChoicesFacade,
          useValue: {
            agents: signal([
              { id: 'opencode', label: 'OpenCode', installed: true, installHint: null },
            ]),
            serverList: signal(null),
            list: () => null,
            want: () => undefined,
            load: () => undefined,
          },
        },
      ],
    });
    TestBed.overrideComponent(ServerSettingsSection, {
      remove: { imports: [ContextDetail, ConnectorsCard, VoiceSettings] },
      add: { imports: [FakeDetail, FakeConnectors, FakeVoice] },
    });
  });

  function render(): HTMLElement {
    const fixture = TestBed.createComponent(ServerSettingsSection);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('starts folded, promotes search matches and opens a unique result', () => {
    const fixture = TestBed.createComponent(ServerSettingsSection);
    const host = fixture.nativeElement as HTMLElement;
    fixture.detectChanges();
    const open = () =>
      [...host.querySelectorAll('.disclosure[aria-expanded="true"]')].map((button) =>
        button.getAttribute('aria-controls'),
      );
    expect(open()).toEqual([]);
    fixture.componentRef.setInput('query', 'mcp');
    fixture.detectChanges();
    expect(host.querySelector('.disclosure')?.textContent).toContain('Shared by every agent');
    expect(open()).toEqual([]);
    fixture.componentRef.setInput('query', 'private network');
    fixture.detectChanges();
    expect(open()).toEqual(['server-group-connectors']);
    fixture.componentRef.setInput('query', '');
    fixture.detectChanges();
    expect(open()).toEqual([]);
  });

  describe('opened by the dictation notice (#voice)', () => {
    const scrollIntoView = vi.fn();

    beforeEach(() => {
      Element.prototype.scrollIntoView = scrollIntoView;
    });

    afterEach(() => {
      scrollIntoView.mockReset();
      Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
    });

    function open(fragment: string | null) {
      TestBed.overrideProvider(ActivatedRoute, { useValue: { snapshot: { fragment } } });
      const loaded = facade.settings();
      facade.settings.set(null);
      const fixture = TestBed.createComponent(ServerSettingsSection);
      fixture.detectChanges();
      const card = (fixture.nativeElement as HTMLElement).querySelector('fauve-voice-settings');
      return { fixture, card, loaded };
    }

    it('brings the Voice recognition card back into view once the settings above it arrive', () => {
      const { fixture, card, loaded } = open('voice');
      expect(card?.closest('.contents')?.hasAttribute('hidden')).toBe(false);
      scrollIntoView.mockClear();
      facade.settings.set(loaded);
      fixture.detectChanges();
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
      expect(scrollIntoView.mock.contexts[0]).toBe(card);
    });

    it('lets go of the page as soon as the owner touches it', () => {
      const { fixture, loaded } = open('voice');
      document.dispatchEvent(new Event('wheel'));
      scrollIntoView.mockClear();
      facade.settings.set(loaded);
      fixture.detectChanges();
      expect(scrollIntoView).not.toHaveBeenCalled();
    });

    it('does not move the page when Settings was opened another way', () => {
      const { fixture, loaded } = open(null);
      facade.settings.set(loaded);
      fixture.detectChanges();
      expect(scrollIntoView).not.toHaveBeenCalled();
    });
  });

  function field<T extends HTMLElement>(host: HTMLElement, label: string): T {
    const node = [...host.querySelectorAll('label')]
      .find((entry) => entry.textContent?.trim().startsWith(label))
      ?.querySelector('input, select');
    if (!node) {
      throw new Error(`no ${label}`);
    }
    return node as T;
  }

  it('edits the fallback list in place of the switch, and an empty list is off', () => {
    const current = facade.settings();
    facade.settings.set(
      current === null
        ? null
        : { ...current, providerFallbacks: [{ agent: 'opencode', model: null, effort: null }] },
    );
    const fixture = TestBed.createComponent(ServerSettingsSection);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    expect(host.querySelector('input[data-field="providerFallback"]')).toBeNull();
    expect(host.querySelector('[aria-labelledby="fauve-provider-fallback-title"]')).not.toBeNull();
    host.querySelector<HTMLButtonElement>('[aria-label="Remove fallback 1"]')?.click();
    expect(facade.updates.at(-1)).toEqual({ providerFallbacks: [] });
  });

  it('sends a picked image as the server picture, small, and says when it cannot be read', async () => {
    const fixture = TestBed.createComponent(ServerSettingsSection);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const group = host.querySelector<HTMLElement>('[aria-labelledby="fauve-server-icon-label"]');
    expect(group?.textContent).toContain('Picture');
    expect(group?.querySelector('.icon-preview')?.textContent?.trim()).toBe('MM');
    expect(
      [...(group?.querySelectorAll('button') ?? [])].map((b) => b.textContent?.trim()),
    ).toEqual(['Choose image']);
    const picker = group?.querySelector<HTMLInputElement>('input[type="file"]');
    if (!picker) {
      throw new Error('no picker');
    }
    const photo = new File(['x'], 'home.jpg', { type: 'image/jpeg' });
    Object.defineProperty(picker, 'files', { value: [photo], configurable: true });
    await fixture.componentInstance.onIcon({ target: picker } as unknown as Event);
    expect(images.shrunk).toEqual([photo]);
    expect(facade.updates).toEqual([{ icon: 'data:image/webp;base64,SG9tZQ==' }]);
    expect(fixture.componentInstance.notice()).toBe('Saved');

    images.result = null;
    await fixture.componentInstance.onIcon({ target: picker } as unknown as Event);
    expect(facade.updates).toHaveLength(1);
    expect(fixture.componentInstance.notice()).toContain('could not be used');

    images.shrink = () => Promise.reject(new Error('encode failed'));
    await fixture.componentInstance.onIcon({ target: picker } as unknown as Event);
    expect(fixture.componentInstance.iconBusy()).toBe(false);
    expect(facade.updates).toHaveLength(1);
    expect(fixture.componentInstance.notice()).toContain('could not be used');
  });

  it('shows the stored picture and removes it', () => {
    facade.settings.update((current) =>
      current === null ? current : { ...current, icon: 'data:image/png;base64,TGFi' },
    );
    const host = render();
    const group = host.querySelector<HTMLElement>('[aria-labelledby="fauve-server-icon-label"]');
    expect(group?.querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,TGFi');
    const buttons = [...(group?.querySelectorAll('button') ?? [])];
    expect(buttons.map((b) => b.textContent?.trim())).toEqual(['Change', 'Remove']);
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual([
      'Change picture',
      'Remove picture',
    ]);
    buttons[1]?.click();
    expect(facade.updates).toEqual([{ icon: null }]);
  });

  it('edits and clears the preferred name independently of the server display name', () => {
    facade.settings.update(
      (current) => current && { ...current, name: 'Studio', preferredName: 'Sam' },
    );
    const host = render();
    const nickname = field<HTMLInputElement>(host, 'What should your agents call you?');
    expect(nickname.value).toBe('Sam');
    nickname.value = '  Zoé ';
    nickname.dispatchEvent(new Event('change'));
    nickname.value = '   ';
    nickname.dispatchEvent(new Event('change'));
    expect(facade.updates).toEqual([{ preferredName: 'Zoé' }, { preferredName: null }]);
    facade.refuse = true;
    nickname.value = 'Reject';
    nickname.dispatchEvent(new Event('change'));
    expect(nickname.value).toBe('Sam');
    expect(field<HTMLInputElement>(host, 'Display name').value).toBe('Studio');
  });

  it('names the server by its own display name over the name saved on this device', () => {
    facade.settings.update((current) =>
      current === null ? current : { ...current, name: 'Salon' },
    );
    const host = render();
    expect(host.textContent).toContain('Shared by every app connected to Salon.');
    expect(host.querySelector('.icon-preview')?.textContent?.trim()).toBe('S');
  });

  it('shows the stored settings, the CLI models, and the missing agents', () => {
    const host = render();
    expect(facade.loads).toBe(1);
    expect(host.textContent).toContain('Shared by every app connected to Mac mini.');
    const model = field<HTMLSelectElement>(host, 'Default model');
    expect([...model.options].map((option) => option.textContent?.trim())).toEqual([
      'Provider default (Opus 5.5)',
      'Opus 5.5',
      'Haiku 5.5',
    ]);
    expect(model.value).toBe('haiku');
    expect(field<HTMLInputElement>(host, 'Approval timeout').value).toBe('60');
    expect(host.textContent).toContain('npm install -g later-acp');
    expect(host.querySelector('.agents')?.textContent).not.toContain('Claude Code');
    expect([...host.querySelectorAll('.drill .label')].map((node) => node.textContent)).toEqual([
      'Shared memory',
      'Shared files',
      'Skill library',
      'MCP servers',
    ]);
  });

  it('installs a missing agent from its row and shows it busy', () => {
    const fixture = TestBed.createComponent(ServerSettingsSection);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const install = host.querySelector<HTMLButtonElement>('button[aria-label$="Later Agent"]');
    install?.click();
    fixture.detectChanges();
    expect(facade.installs).toEqual(['later']);
    expect(install?.textContent?.trim()).toBe('Installing…');
    expect(install?.disabled).toBe(true);
  });

  it('installs a uv tool from its row, with a progress line, and names a missing installer', () => {
    facade.agents.update((agents) => [
      ...agents,
      {
        id: 'vibe',
        label: 'Mistral Vibe',
        installed: false,
        installHint: 'uv tool install --python 3.14 mistral-vibe',
        installable: true,
        installMethod: 'uv-tool',
      },
    ]);
    const fixture = TestBed.createComponent(ServerSettingsSection);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const install = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Install Mistral Vibe"]',
    );
    expect(install).not.toBeNull();
    install?.click();
    fixture.detectChanges();
    expect(facade.installs).toEqual(['vibe']);
    expect(install?.textContent?.trim()).toBe('Installing…');
    expect(host.querySelector('[data-agent="vibe"] .result.busy')?.textContent?.trim()).toBe(
      'Installing Mistral Vibe on the host with uv (uv itself first, if the host has none). This can take a few minutes.',
    );

    facade.installing.set(null);
    facade.installResult.set({
      id: 'vibe',
      action: 'install',
      ok: false,
      code: 'agent_installer_missing',
      message: 'uv is not installed on the host and could not be installed.',
    });
    fixture.detectChanges();
    expect(host.querySelector('[data-agent="vibe"] .result.busy')).toBeNull();
    expect(
      host
        .querySelector('[data-agent="vibe"] .result.failed')
        ?.textContent?.replace(/\s+/g, ' ')
        .trim(),
    ).toBe(
      'Installer missing on the host. uv is not installed on the host and could not be installed.',
    );
    expect(
      host.querySelector<HTMLButtonElement>('button[aria-label="Install Mistral Vibe"]')?.disabled,
    ).toBe(false);
  });

  it('updates an installed agent from its row, the same install on the host', () => {
    const fixture = TestBed.createComponent(ServerSettingsSection);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    expect(host.querySelector('button[aria-label="Update Claude Code"]')).toBeNull();
    const update = host.querySelector<HTMLButtonElement>('button[aria-label="Update OpenCode"]');
    update?.click();
    fixture.detectChanges();
    expect(facade.installs).toEqual(['opencode']);
    expect(update?.textContent?.trim()).toBe('Updating…');
    expect(update?.disabled).toBe(true);
  });

  it('offers Update only when a newer version is published, and none while checking', () => {
    facade.agents.update((agents) => [
      ...agents,
      { id: 'codex', label: 'Codex', installed: true, installHint: 'npm install -g codex-acp' },
    ]);
    facade.versions.set(null);
    const fixture = TestBed.createComponent(ServerSettingsSection);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const row = (id: string): HTMLElement => {
      const node = host.querySelector<HTMLElement>(`[data-agent="${id}"]`);
      if (node === null) {
        throw new Error(`no row ${id}`);
      }
      return node;
    };
    expect(row('opencode').textContent).toContain('Checking for updates…');
    expect(row('opencode').querySelector('.harness-logo-opencode')).not.toBeNull();
    expect(row('codex').querySelector('.harness-logo-codex')).not.toBeNull();
    expect(row('opencode').querySelector('button')?.disabled).toBe(true);

    facade.versions.set([
      { id: 'opencode', version: '2.3.0', latest: '2.3.0' },
      { id: 'codex', version: '0.4.1', latest: '0.5.0' },
    ]);
    fixture.detectChanges();
    expect(row('opencode').textContent).toContain('Up to date · 2.3.0');
    expect(row('opencode').querySelector('button')).toBeNull();
    expect(row('codex').textContent).toContain('Update available · 0.4.1 → 0.5.0');
    expect(row('codex').querySelector('button')?.disabled).toBe(false);
    expect(
      [...host.querySelectorAll('[data-agent]')].map((node) => node.getAttribute('data-agent')),
    ).toEqual(['opencode', 'codex', 'later']);
    expect(row('later').querySelector('button')?.textContent?.trim()).toBe('Install');
  });

  for (const agent of [
    { id: 'antigravity', label: 'Antigravity', installMethod: 'script' },
    { id: 'vibe', label: 'Mistral Vibe', installMethod: 'uv-tool' },
  ] as const) {
    it(`shows ${agent.label} updating and removes Update when it is current`, () => {
      const { id, label } = agent;
      facade.agents.set([{ ...agent, installed: true, installable: true, installHint: 'install' }]);
      facade.versions.set([{ id, version: '1.0.0', latest: '1.1.0' }]);
      const fixture = TestBed.createComponent(ServerSettingsSection);
      fixture.detectChanges();
      const host = fixture.nativeElement as HTMLElement;
      const row = host.querySelector<HTMLElement>(`[data-agent="${id}"]`);
      expect(row?.textContent).toContain('Update available · 1.0.0 → 1.1.0');
      const button = row?.querySelector('button');
      button?.click();
      fixture.detectChanges();
      expect(facade.installs).toEqual([id]);
      expect(button?.disabled).toBe(true);
      expect(button?.textContent?.trim()).toBe('Updating…');
      expect(row?.querySelector('.result.busy')?.textContent).toContain(`Updating ${label}`);

      facade.installing.set(null);
      facade.installResult.set({ id, action: 'update', ok: true });
      facade.versions.set([{ id, version: '1.1.0', latest: '1.1.0' }]);
      fixture.detectChanges();
      expect(row?.textContent).toContain('Up to date · 1.1.0');
      expect(row?.querySelector('button')).toBeNull();
      expect(row?.querySelector('.result.ok')?.textContent?.trim()).toBe('Updated successfully');
    });
  }

  it('keeps Update when the versions cannot be read', () => {
    facade.versions.set([{ id: 'opencode', version: '2.2.7', latest: null }]);
    const fixture = TestBed.createComponent(ServerSettingsSection);
    fixture.detectChanges();
    const row = (fixture.nativeElement as HTMLElement).querySelector('[data-agent="opencode"]');
    expect(row?.textContent).toContain('Installed · 2.2.7 · Unable to check for updates');
    expect(row?.querySelector('button')?.disabled).toBe(false);
  });

  it('says under the agent, and aloud, whether its update worked or why it failed', async () => {
    const fixture = TestBed.createComponent(ServerSettingsSection);
    fixture.detectChanges();
    const host = attach(fixture.nativeElement as HTMLElement);
    host.querySelector<HTMLButtonElement>('[aria-controls="server-group-agents"]')!.click();
    fixture.detectChanges();
    const fallback = document.createElement('li');
    fallback.dataset['agent'] = 'opencode';
    host.prepend(fallback);
    const live = host.querySelector('[role="status"].sr-only');
    expect(live?.textContent?.trim()).toBe('');
    host.querySelector<HTMLButtonElement>('button[aria-label="Update OpenCode"]')?.focus();

    facade.installResult.set({ id: 'opencode', action: 'update', ok: true });
    facade.versions.set([{ id: 'opencode', version: '2.3.0', latest: '2.3.0' }]);
    fixture.detectChanges();
    await fixture.whenStable();
    const done = host.querySelector<HTMLElement>('[data-agent="opencode"] .result');
    expect(done?.textContent?.trim()).toBe('Updated successfully');
    expect(live?.textContent?.trim()).toBe('OpenCode updated successfully');
    expect(host.querySelector('button[aria-label="Update OpenCode"]')).toBeNull();
    expect(document.activeElement).toBe(done);

    facade.installResult.set({
      id: 'later',
      action: 'install',
      ok: false,
      code: 'agent_install_failed',
      message: 'EACCES: permission denied',
    });
    fixture.detectChanges();
    await fixture.whenStable();
    expect(host.querySelector('[data-agent="opencode"] .result')).toBeNull();
    const failed = host.querySelector('[data-agent="later"] .result');
    expect(failed?.textContent?.trim()).toBe('Install failed: EACCES: permission denied');
    expect(live?.textContent?.trim()).toBe('Later Agent install failed: EACCES: permission denied');
  });

  it('leaves focus where the owner moved it while the update ran', async () => {
    const fixture = TestBed.createComponent(ServerSettingsSection);
    fixture.detectChanges();
    const host = attach(fixture.nativeElement as HTMLElement);
    const elsewhere = attach(document.createElement('button'));
    elsewhere.focus();
    facade.installResult.set({ id: 'opencode', action: 'update', ok: true });
    fixture.detectChanges();
    await fixture.whenStable();
    expect(host.querySelector('[data-agent="opencode"] .result')).not.toBeNull();
    expect(document.activeElement).toBe(elsewhere);
  });

  it('suggests the connected HTTPS server for pairing and keeps edits until the server changes', () => {
    gatewayUrl.set('https://one.example.com:4938/');
    const fixture = TestBed.createComponent(ServerSettingsSection);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const field = host.querySelector<HTMLInputElement>('fauve-phone-setup input[type=url]')!;
    const scan = host.querySelector<HTMLButtonElement>('fauve-phone-setup .primary')!;
    expect(field.value).toBe('https://one.example.com:4938');
    expect(scan.disabled).toBe(false);
    expect(facade.pairing()).toBeNull();

    field.value = 'https://other.example.com';
    field.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(field.value).toBe('https://other.example.com');
    expect(gatewayUrl()).toBe('https://one.example.com:4938/');

    gatewayUrl.set('https://two.example.com');
    fixture.detectChanges();
    expect(field.value).toBe('https://two.example.com');
    for (const url of [
      'http://127.0.0.1:4937',
      'https://localhost',
      'https://two.example.com/#code',
    ]) {
      gatewayUrl.set(url);
      fixture.detectChanges();
      expect(field.value).toBe('');
      expect(scan.disabled).toBe(true);
    }
  });

  it('makes a one-time pairing code for a phone', () => {
    const fixture = TestBed.createComponent(ServerSettingsSection);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const button = [...host.querySelectorAll('button')].find(
      (node) => node.textContent?.trim() === 'Pair a phone',
    );
    button?.click();
    fixture.detectChanges();
    expect(host.querySelector('.code')?.textContent).toBe('ABCD2345');
  });

  it('turns notifications on, and says where they work when this browser cannot', () => {
    const fixture = TestBed.createComponent(ServerSettingsSection);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const button = [...host.querySelectorAll('button')].find(
      (node) => node.textContent?.trim() === 'Turn on notifications',
    );
    expect(button).toBeDefined();
    button?.click();
    fixture.detectChanges();
    expect(host.textContent).toContain('On. This device is told');

    facade.notifications.set('unsupported');
    fixture.detectChanges();
    expect(host.textContent).toContain('open Fauve from its Home Screen icon');
    expect(
      [...host.querySelectorAll('button')].some(
        (node) => node.textContent?.trim() === 'Turn on notifications',
      ),
    ).toBe(false);
  });

  it('saves each change, and puts a refused or invalid one back', () => {
    const host = render();
    const model = field<HTMLSelectElement>(host, 'Default model');
    model.value = '';
    model.dispatchEvent(new Event('change'));
    const timeout = field<HTMLInputElement>(host, 'Approval timeout');
    timeout.value = '2';
    timeout.dispatchEvent(new Event('change'));
    expect(timeout.value).toBe('60');
    TestBed.tick();
    expect(host.querySelector('[role="status"]')?.textContent).toContain('it was put back');
    timeout.value = '90';
    timeout.dispatchEvent(new Event('change'));
    const name = field<HTMLInputElement>(host, 'Display name');
    name.value = '  Home ';
    name.dispatchEvent(new Event('change'));
    TestBed.tick();
    expect(host.querySelector('[role="status"]')?.textContent?.trim()).toBe('Saved');
    expect(facade.updates).toEqual([
      { defaultModel: null },
      { approvalTimeoutMs: 90_000 },
      { name: 'Home' },
    ]);
    facade.refuse = true;
    const scheduler = field<HTMLInputElement>(host, 'Run scheduled routines');
    scheduler.checked = false;
    scheduler.dispatchEvent(new Event('change'));
    expect(facade.updates.at(-1)).toEqual({ scheduler: false });
    expect(scheduler.checked).toBe(true);
    const autonomous = field<HTMLInputElement>(host, 'Autonomous');
    expect(autonomous.checked).toBe(true);
    autonomous.checked = false;
    autonomous.dispatchEvent(new Event('change'));
    expect(facade.updates.at(-1)).toEqual({ autonomous: false });
    expect(autonomous.checked).toBe(true);
    const sessions = field<HTMLInputElement>(host, 'Agents work in several sessions');
    expect(sessions.checked).toBe(false);
    expect(sessions.getAttribute('aria-describedby')).toBe('fauve-orchestration-hint');
    sessions.checked = true;
    sessions.dispatchEvent(new Event('change'));
    expect(facade.updates.at(-1)).toEqual({ orchestration: true });
    expect(sessions.checked).toBe(false);
    const limit = field<HTMLSelectElement>(host, 'Parallel sessions per agent');
    expect(limit.options).toHaveLength(12);
    expect(limit.value).toBe('3');
    limit.value = '6';
    limit.dispatchEvent(new Event('change'));
    expect(facade.updates.at(-1)).toEqual({ sessionsRunningMax: 6 });
    expect(limit.value).toBe('3');
    const fallback = field<HTMLInputElement>(host, 'Provider fallback');
    expect(fallback.checked).toBe(true);
    fallback.checked = false;
    fallback.dispatchEvent(new Event('change'));
    expect(facade.updates.at(-1)).toEqual({ providerFallback: false });
    expect(fallback.checked).toBe(true);
    const agent = field<HTMLSelectElement>(host, 'Default provider');
    expect([...agent.options].map((option) => option.textContent?.trim())).toEqual([
      'Server provider',
      'Claude Code',
      'OpenCode',
    ]);
    agent.value = 'opencode';
    agent.dispatchEvent(new Event('change'));
    expect(facade.updates.at(-1)).toEqual({ defaultAgent: 'opencode' });
    expect(agent.value).toBe('');
    TestBed.tick();
    expect(host.querySelector('[role="status"]')?.textContent?.trim()).toBe('');
  });

  it('lists every built-in provider and saves the selected default agent', () => {
    facade.agents.update((agents) => [
      ...agents,
      { id: 'codex', label: 'Codex', installed: true, installHint: null },
      { id: 'antigravity', label: 'Antigravity', installed: true, installHint: null },
      { id: 'vibe', label: 'Mistral Vibe', installed: false, installHint: 'Install Vibe' },
    ]);
    const agent = field<HTMLSelectElement>(render(), 'Default provider');
    expect([...agent.options].map((option) => option.textContent?.trim())).toEqual([
      'Server provider',
      'Claude Code',
      'OpenCode',
      'Codex',
      'Antigravity',
      'Mistral Vibe (not installed)',
    ]);
    expect(agent.querySelector<HTMLOptionElement>('[value="vibe"]')?.disabled).toBe(true);
    expect(agent.options[0]?.querySelector('fauve-harness-logo')).toBeNull();
    for (const option of [...agent.options].slice(1)) {
      expect(option.querySelector(`.harness-logo-${option.value}`)).not.toBeNull();
    }
    for (const value of ['codex', 'antigravity', '']) {
      agent.value = value;
      agent.dispatchEvent(new Event('change'));
      expect(facade.updates.at(-1)).toEqual({ defaultAgent: value || null });
    }
  });

  it('picks the golem browser, and puts a refused pick back (ADR 0242)', () => {
    const host = render();
    const backend = field<HTMLSelectElement>(host, 'Agent browser');
    expect(backend.value).toBe('auto');
    expect(backend.getAttribute('aria-describedby')).toBe('fauve-browser-backend-hint');
    expect([...backend.options].map((option) => option.value)).toEqual([
      'auto',
      'extension',
      'playwright',
    ]);
    backend.value = 'extension';
    backend.dispatchEvent(new Event('change'));
    expect(facade.updates.at(-1)).toEqual({ browserBackend: 'extension' });
    facade.refuse = true;
    backend.value = 'playwright';
    backend.dispatchEvent(new Event('change'));
    expect(facade.updates.at(-1)).toEqual({ browserBackend: 'playwright' });
    expect(backend.value).toBe('auto');
  });

  it('saves the routine model, and puts a refused one back', () => {
    const host = render();
    const routine = field<HTMLSelectElement>(host, 'Routine model');
    expect(routine.value).toBe('');
    routine.value = 'haiku';
    routine.dispatchEvent(new Event('change'));
    expect(facade.updates.at(-1)).toEqual({ routineModel: 'haiku' });
    facade.refuse = true;
    routine.value = 'opus';
    routine.dispatchEvent(new Event('change'));
    expect(facade.updates.at(-1)).toEqual({ routineModel: 'opus' });
    expect(routine.value).toBe('');
  });

  it('groups a long model list by provider, so OpenCode Go models are easy to find', () => {
    facade.models.set({
      provider: 'opencode',
      models: [
        { id: 'opencode/claude-opus-5-5', label: 'Claude Opus 5.5' },
        { id: 'opencode-go/kimi-k3', label: 'Kimi K3' },
        { id: 'opencode-go/glm-5.3', label: 'GLM 5.3' },
      ],
      defaultId: null,
      efforts: [],
      defaultEffort: null,
    });
    const host = render();
    const model = field<HTMLSelectElement>(host, 'Default model');
    const groups = [...model.querySelectorAll('optgroup')].map((group) => [
      group.label,
      [...group.querySelectorAll('option')].map((option) => option.value),
    ]);
    expect(groups).toEqual([
      ['opencode', ['opencode/claude-opus-5-5']],
      ['opencode-go', ['opencode-go/kimi-k3', 'opencode-go/glm-5.3']],
    ]);
  });

  it('disables the model choice when the CLI list is unavailable', () => {
    facade.models.set(null);
    const host = render();
    const model = field<HTMLSelectElement>(host, 'Default model');
    expect(model.disabled).toBe(true);
    expect(model.getAttribute('aria-describedby')).toBe('fauve-models-unavailable');
    expect(host.textContent).toContain("The default provider's model list is unavailable");
  });
  it('puts focus back on the row that opened a shared view', async () => {
    const fixture = TestBed.createComponent(ServerSettingsSection);
    const host = fixture.nativeElement as HTMLElement;
    document.body.append(host);
    fixture.detectChanges();
    host.querySelector<HTMLButtonElement>('[aria-controls="server-group-shared"]')!.click();
    fixture.detectChanges();
    host.querySelector<HTMLButtonElement>('[data-kind="shared"]')?.click();
    fixture.detectChanges();
    host.querySelector<HTMLButtonElement>('fauve-context-detail button')?.click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(document.activeElement?.getAttribute('data-kind')).toBe('shared');
    host.remove();
  });

  it('offers a default effort only when the CLI lists efforts, and puts a refused one back', () => {
    expect(render().textContent).not.toContain('Default effort');
    facade.models.set({
      ...facade.models()!,
      efforts: [
        { id: 'fauve-auto', label: 'Auto' },
        { id: 'low', label: 'Low' },
        { id: 'high', label: 'High' },
      ],
    });
    const host = render();
    const effort = field<HTMLSelectElement>(host, 'Default effort');
    expect([...effort.options].map((option) => option.textContent?.trim())).toEqual([
      'Provider default',
      'Auto',
      'Low',
      'High',
    ]);
    effort.value = 'fauve-auto';
    effort.dispatchEvent(new Event('change'));
    expect(facade.updates.at(-1)).toEqual({ defaultEffort: 'fauve-auto' });
    effort.value = 'high';
    effort.dispatchEvent(new Event('change'));
    expect(facade.updates.at(-1)).toEqual({ defaultEffort: 'high' });
    facade.refuse = true;
    effort.value = 'low';
    effort.dispatchEvent(new Event('change'));
    expect(effort.value).toBe('');
  });
});
