import { GatewayEndpoint } from '@/modules/bots/infrastructure/api/gateway.endpoint';
import { GatewayDiscovery, type Discovery } from '@/connection/gateway-discovery';
import { ContextEditFacade } from '@/modules/bots/application/facades/context-edit.facade';
import { vi } from 'vitest';
import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { Router } from '@angular/router';
import {
  chefGolemId,
  doctorGolemId,
  golemTemplates,
  type AgentSummary,
  type AgentVersion,
  type ProviderUsage,
} from '@fauve/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { GatewayConnection } from '@/connection/gateway-connection';
import { HostSetup, type HostSetupState } from '@/connection/host-setup';
import { GatewaySupervisor } from '@/connection/gateway-supervisor';
import type { GatewayPhase } from '@/core/rules/gateway-status.rule';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { Subject, of, throwError } from 'rxjs';
import {
  ProviderSignInFacade,
  type ProviderSignIn,
} from '@/modules/bots/application/facades/provider-sign-in.facade';
import { LoadProviderUsageUseCase } from '@/modules/bots/application/use-cases/load-provider-usage.use-case';
import { ListAgentsUseCase } from '@/modules/bots/application/use-cases/list-agents.use-case';
import { AgentSignInUseCase } from '@/modules/bots/application/use-cases/agent-sign-in.use-case';
import {
  ServerSettingsFacade,
  type AgentInstallResult,
} from '@/modules/bots/application/facades/server-settings.facade';
import { HomeViewState } from '@/modules/bots/core/rules/home-view';
import { FirstRun } from '@/modules/bots/presentation/first-run/first-run.component';

class FakeHost {
  state: HostSetupState = {
    kind: 'bundled',
    dataDir: null,
    defaultDataDir: '/Users/sample/Library/Application Support/app.fauve.desktop/data',
    needsDataDir: true,
    wizard: true,
    logFile: '/Users/sample/Library/Logs/app.fauve.desktop/gateway.log',
  };
  chosen: string[] = [];
  finished = 0;
  refuse: string | null = null;
  picked: string | null = '/Users/sample/Fauve';

  readonly get = () => Promise.resolve(this.state);
  chooseDataDir(path: string): Promise<void> {
    if (this.refuse !== null) {
      return Promise.reject(this.refuse);
    }
    this.chosen.push(path);
    return Promise.resolve();
  }
  pickFolder(): Promise<string | null> {
    return Promise.resolve(this.picked);
  }
  finish(): Promise<void> {
    this.finished += 1;
    return Promise.resolve();
  }
}

class FakeSettings {
  settings = signal<{ defaultAgent: string | null; preferredName?: string | null }>({
    defaultAgent: null,
  });
  update(
    patch: { defaultAgent?: string; preferredName?: string | null },
    _failed: () => void,
    saved: () => void,
  ) {
    this.settings.update((current) => ({ ...current, ...patch }));
    saved();
  }
  pairing = signal(null);
  pairingBusy = signal(false);
  pairingError = signal(null);
  loads = 0;
  readonly installs: string[] = [];
  readonly agents = signal<AgentSummary[]>([]);
  readonly versions = signal<AgentVersion[] | null>([]);
  readonly error = signal<string | null>(null);
  readonly installing = signal<string | null>(null);
  readonly installResult = signal<AgentInstallResult | null>(null);
  load(): void {
    this.loads += 1;
  }
  installAgent(id: string): void {
    this.installs.push(id);
    this.installing.set(id);
  }
}

function account(id: string, state: ProviderUsage['state'] = 'ok'): ProviderUsage {
  return {
    id,
    label: id,
    state,
    windows: [],
    message: null,
    canSignIn: id !== 'codex' && id !== 'opencode',
  };
}

class FakeUsage {
  readonly providers = signal<ProviderUsage[]>([]);
  readonly signIn = signal<ProviderSignIn | null>(null);
  readonly signedIn = new Subject<string>();
  readonly start = vi.fn();
  readonly cancel = vi.fn(() => this.signIn.set(null));
  readonly execute = vi.fn(() => of(this.providers()));
}

class FakeBots {
  readonly bots = signal<{ id: string; name: string; agent: string | null }[]>([]);
  readonly updateBot = vi.fn((_id: string, _patch: unknown, _failed: unknown, done: () => void) =>
    done(),
  );
  loadCalls = 0;
  reconnects = 0;
  loadBots(): void {
    this.loadCalls += 1;
  }
  reconnect(): void {
    this.reconnects += 1;
    this.loadBots();
  }
  readonly created: { name: string; description: string; patch: unknown }[] = [];
  readonly createdOptions: ({ select?: boolean; refresh?: boolean } | undefined)[] = [];
  fail: string | null = null;
  createFromTemplate(
    name: string,
    description: string,
    patch: unknown,
    done: (error: string | null) => void,
    _template?: unknown,
    options?: { select?: boolean; refresh?: boolean },
  ): void {
    this.created.push({ name, description, patch });
    this.createdOptions.push(options);
    done(this.fail);
  }
}

const claude: AgentSummary = {
  id: 'claude',
  label: 'Claude Code',
  installed: false,
  installHint: 'npm install -g @anthropic-ai/claude-code',
  installable: true,
  installMethod: 'npm',
};
const codex: AgentSummary = {
  id: 'codex',
  label: 'Codex',
  installed: false,
  installHint: 'npm install -g @openai/codex',
  installable: true,
  installMethod: 'npm',
};

describe('FirstRun', () => {
  const search = vi.fn<(known: string[], signal: AbortSignal) => Promise<Discovery>>();
  const pairNewServer = vi.fn<(url: string, code: string) => Promise<void>>();
  const finishMode = vi.fn();
  const hideServer = vi.fn(async () => {});
  const openLog = vi.fn(async () => {});
  const startServer = vi.fn(async () => {});
  const signInCodex = vi.fn(async () => {});
  const dataMode = vi.fn();
  const saveMcpServer = vi.fn();
  const saveKey = vi.fn(() => of([]));
  let host: FakeHost;
  let settings: FakeSettings;
  let usage: FakeUsage;
  let bots: FakeBots;
  let phase: ReturnType<typeof signal<GatewayPhase>>;
  let navigated: string[];
  let activeId: ReturnType<typeof signal<string | null>>;
  let connected: { url: string; token: string; name: string }[];
  let activeUrl: string;

  const state = {
    revision: 'team',
    self: 'gateway',
    machines: [],
    targets: [],
    harness: false,
    useHarness: false,
  };
  const api = {
    get: vi.fn(async () => state),
    put: vi.fn(async () => ({ ...state, harness: true, useHarness: true })),
  };
  beforeEach(() => {
    vi.clearAllMocks();
    search.mockResolvedValue({ gateways: [], tailscale: false });
    host = new FakeHost();
    settings = new FakeSettings();
    usage = new FakeUsage();
    bots = new FakeBots();
    phase = signal<GatewayPhase>('paused');
    navigated = [];
    activeId = signal<string | null>(null);
    connected = [];
    activeUrl = 'http://127.0.0.1:4937';
    TestBed.configureTestingModule({
      providers: [
        { provide: GatewayEndpoint, useValue: api },
        { provide: GatewayDiscovery, useValue: { search } },
        {
          provide: HostSetup,
          useValue: {
            state: () => host.get(),
            chooseDataDir: (path: string, mode: string) => {
              dataMode(mode);
              return host.chooseDataDir(path);
            },
            pickFolder: () => host.pickFolder(),
            hideServer,
            openLog,
            startServer,
            signInCodex,
            finish: (mode: string) => {
              finishMode(mode);
              return host.finish();
            },
          },
        },
        { provide: GatewaySupervisor, useValue: { phase } },
        {
          provide: GatewayConnection,
          useValue: {
            activeId,
            pairNewServer,
            connections: () => [],
            prepare: () => Promise.resolve(),
            current: () => activeUrl,
            addServer: () => Promise.resolve('here'),
            activate: (id: string) => {
              activeId.set(id);
              return Promise.resolve(true);
            },
            connect: (url: string, token: string, name: string) => {
              connected.push({ url, token, name });
              activeId.set('here');
              return Promise.resolve();
            },
          },
        },
        {
          provide: ContextEditFacade,
          useValue: {
            loadConnectors: () => undefined,
            connectors: signal([]),
            connectorsSaving: signal([]),
            connectorsAsking: signal(false),
            connectorsError: signal(null),
            appleAsking: signal(false),
            connectorsHostDevice: signal(true),
            loadMcpServers: () => undefined,
            mcpLoaded: signal(true),
            mcpServers: signal([]),
            signIn: signal(null),
            error: signal(null),
            saveMcpServer,
          },
        },
        { provide: ServerSettingsFacade, useValue: settings },
        { provide: ProviderSignInFacade, useValue: usage },
        { provide: LoadProviderUsageUseCase, useValue: usage },
        { provide: ListAgentsUseCase, useValue: { execute: () => of(settings.agents()) } },
        { provide: AgentSignInUseCase, useValue: { signIn: saveKey } },
        { provide: BotsFacade, useValue: bots },
        {
          provide: Router,
          useValue: {
            navigateByUrl: (url: string) => {
              navigated.push(url);
              return Promise.resolve(true);
            },
          },
        },
      ],
    });
  });

  function connectedClaude() {
    settings.agents.set([{ ...claude, installed: true }]);
    usage.providers.set([account('claude')]);
  }

  async function render(): Promise<ComponentFixture<FirstRun>> {
    const fixture = TestBed.createComponent(FirstRun);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }

  function element(fixture: ComponentFixture<FirstRun>): HTMLElement {
    return fixture.nativeElement as HTMLElement;
  }

  function button(fixture: ComponentFixture<FirstRun>, label: string): HTMLButtonElement {
    const found = [...element(fixture).querySelectorAll('button')].find(
      (entry) => entry.textContent?.trim() === label,
    );
    if (found === undefined) {
      throw new Error(`no button ${label}`);
    }
    return found;
  }

  async function settle(fixture: ComponentFixture<FirstRun>): Promise<void> {
    fixture.detectChanges();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    await fixture.whenStable();
    fixture.detectChanges();
  }

  it('lets the owner switch back to the suggested location and shows which location is selected', async () => {
    const fixture = await render();
    button(fixture, 'Continue').click();
    await settle(fixture);
    const root = element(fixture);
    const suggested = root.querySelector<HTMLButtonElement>('.location[aria-pressed]')!;
    const choose = button(fixture, 'Choose…');
    expect(suggested.getAttribute('aria-pressed')).toBe('true');
    expect(root.querySelector('fauve-assembly-guide')).toBeNull();
    choose.click();
    await settle(fixture);
    expect(root.querySelector('.location.custom')).toBeTruthy();
    expect(suggested.getAttribute('aria-pressed')).toBe('false');
    suggested.click();
    await settle(fixture);
    expect(root.querySelector<HTMLInputElement>('.field input')?.value).toBe(
      host.state.defaultDataDir,
    );
    expect(suggested.getAttribute('aria-pressed')).toBe('true');
    expect(root.querySelector('.location.custom')).toBeNull();
    expect(host.chosen).toEqual([]);
  });

  it('starts the server in the folder the owner picked, then opens the providers step', async () => {
    const fixture = await render();
    expect(element(fixture).querySelector<HTMLInputElement>('input[value="both"]')?.checked).toBe(
      true,
    );
    button(fixture, 'Continue').click();
    await settle(fixture);
    const field = element(fixture).querySelector<HTMLInputElement>('.field input');
    expect(field?.value).toBe(host.state.defaultDataDir);
    expect(element(fixture).querySelector('[aria-current="step"]')?.textContent).toContain(
      'Data folder',
    );

    button(fixture, 'Choose…').click();
    await settle(fixture);
    expect(field?.value).toBe('/Users/sample/Fauve');

    button(fixture, 'Start the server here').click();
    await settle(fixture);
    expect(host.chosen).toEqual(['/Users/sample/Fauve']);
    expect(dataMode).toHaveBeenCalledWith('both');
    expect(element(fixture).querySelector('h2')?.textContent).toContain('Starting the server');
    expect(usage.execute).not.toHaveBeenCalled();
    expect(settings.loads).toBe(0);

    phase.set('running');
    await settle(fixture);
    await settle(fixture);
    expect(connected).toEqual([{ url: 'http://127.0.0.1:4937', token: '', name: 'This computer' }]);
    expect(settings.loads).toBe(1);
    expect(element(fixture).querySelector('h2')?.textContent).toContain('Connect your agents');
  });

  it('keeps a server the owner already saved', async () => {
    activeId.set('mac-mini');
    host.state = { ...host.state, dataDir: '/data', needsDataDir: false };
    phase.set('running');
    const fixture = await render();
    await settle(fixture);
    expect(connected).toEqual([]);
    expect(element(fixture).querySelector('h2')?.textContent).toContain('Connect your agents');
  });

  it('says why a folder is refused and stays on it', async () => {
    host.refuse = 'Fauve cannot write in that folder';
    const fixture = await render();
    button(fixture, 'Continue').click();
    await settle(fixture);
    button(fixture, 'Start the server here').click();
    await settle(fixture);
    expect(element(fixture).querySelector('[role="alert"]')?.textContent).toContain(
      'Fauve cannot write in that folder',
    );
    expect(element(fixture).querySelector('h2')?.textContent).toContain('Where should');
  });

  it('waits for the server when the folder was picked on an earlier launch', async () => {
    host.state = { ...host.state, dataDir: '/data', needsDataDir: false };
    phase.set('running');
    const fixture = await render();
    await settle(fixture);
    expect(element(fixture).querySelector('h2')?.textContent).toContain('Connect your agents');
  });

  it('installs an agent with the Settings flow, signs it in, and creates the first golem', async () => {
    host.state = { ...host.state, dataDir: '/data', needsDataDir: false };
    phase.set('running');
    settings.agents.set([claude, codex]);
    const fixture = await render();
    await settle(fixture);
    expect(button(fixture, 'Continue').disabled).toBe(true);

    const install = element(fixture).querySelector<HTMLButtonElement>(
      'button[aria-label="Install Claude Code"]',
    );
    install?.click();
    await settle(fixture);
    expect(settings.installs).toEqual(['claude']);
    expect(element(fixture).querySelector('.progress')?.textContent).toContain('Claude Code');

    settings.installing.set(null);
    settings.agents.set([{ ...claude, installed: true }, codex]);
    usage.providers.set([account('claude', 'signed-out')]);
    settings.installResult.set({ id: 'claude', ok: true, action: 'install' });
    await settle(fixture);
    expect(button(fixture, 'Continue').disabled).toBe(true);
    button(fixture, 'Sign in').click();
    expect(usage.start).toHaveBeenCalledWith('claude');
    usage.providers.set([account('claude')]);
    usage.signedIn.next('claude');
    await settle(fixture);
    expect(element(fixture).textContent).toContain('✓ Connected');
    button(fixture, 'Continue').click();
    await settle(fixture);

    expect(element(fixture).textContent).toContain('Shared MCP servers');
    button(fixture, 'Continue').click();
    await settle(fixture);
    expect(settings.settings().defaultAgent).toBe('claude');
    const writer = golemTemplates.find((template) => template.id === 'writer');
    const radios = element(fixture).querySelectorAll<HTMLInputElement>('input[name="template"]');
    expect(radios.length).toBe(golemTemplates.length);
    radios[golemTemplates.indexOf(writer as (typeof golemTemplates)[number])]?.dispatchEvent(
      new Event('change'),
    );
    await settle(fixture);
    button(fixture, 'Create Writer').click();
    await settle(fixture);
    expect(bots.created).toEqual([
      {
        name: 'Writer',
        description: writer?.description,
        patch: { appearance: writer?.appearance, agent: 'claude' },
      },
    ]);
    button(fixture, 'Review setup').click();
    await settle(fixture);
    const nickname = element(fixture).querySelector<HTMLInputElement>(
      'input[autocomplete=nickname]',
    )!;
    nickname.value = '  Sam ';
    nickname.dispatchEvent(new Event('input'));
    button(fixture, 'Finish setup').click();
    await settle(fixture);
    expect(settings.settings()).toMatchObject({ preferredName: 'Sam', defaultAgent: 'claude' });
    expect(host.finished).toBe(1);
    expect(navigated).toEqual([]);
    await settle(fixture);
    expect(element(fixture).textContent).toContain('Hello, Sam!');
    button(fixture, 'Get to know me').click();
    await settle(fixture);
    expect(element(fixture).textContent).toContain('Meet the team');
    expect(element(fixture).querySelector('fauve-tour-preview')?.textContent).toContain('@Medic');
    button(fixture, 'Open my workspace').click();
    await settle(fixture);
    expect(navigated).toEqual(['/']);
  });

  it('lets the owner defer connecting agents and finish without changing the gateway default', async () => {
    host.state = { ...host.state, dataDir: '/data', needsDataDir: false };
    phase.set('running');
    settings.settings.set({ defaultAgent: 'codex' });
    settings.agents.set([claude, codex]);
    const fixture = await render();
    await settle(fixture);
    button(fixture, 'Later').click();
    await settle(fixture);
    button(fixture, 'Skip optional steps').click();
    await settle(fixture);
    expect(element(fixture).querySelector('.summary')?.textContent).toContain(
      'Settings › This server › Agents',
    );
    button(fixture, 'Finish setup').click();
    await settle(fixture);
    expect(settings.settings().defaultAgent).toBe('codex');
    expect(host.finished).toBe(1);
    expect(TestBed.inject(HomeViewState).agentsReviewedOn()).toBe(activeId());
  });

  it('only accepts installed providers confirmed on the gateway, even without quota data', async () => {
    host.state = { ...host.state, dataDir: '/data', needsDataDir: false };
    phase.set('running');
    settings.agents.set([{ ...claude, installed: true }, codex]);
    usage.providers.set([
      account('codex'),
      { ...account('claude', 'unavailable'), message: 'Signed in on the host' },
    ]);
    const fixture = await render();
    await settle(fixture);
    const vm = fixture.componentInstance;
    expect(button(fixture, 'Continue').disabled).toBe(true);
    vm.toTools();
    expect(vm.step()).toBe('providers');
    await vm.finish();
    expect(host.finished).toBe(0);
    usage.providers.set([{ ...account('claude', 'unavailable'), signedIn: true }]);
    button(fixture, 'Check again').click();
    await settle(fixture);
    expect(button(fixture, 'Continue').disabled).toBe(false);
    usage.execute.mockReturnValueOnce(throwError(() => Error('Offline')));
    button(fixture, 'Check again').click();
    await settle(fixture);
    expect(button(fixture, 'Continue').disabled).toBe(true);
    expect(element(fixture).textContent).toContain('Could not check');
  });

  it('keeps setup on Providers when saving fails and refuses a different gateway’s account', async () => {
    host.state = { ...host.state, dataDir: '/data', needsDataDir: false };
    phase.set('running');
    connectedClaude();
    const fixture = await render();
    await settle(fixture);
    vi.spyOn(settings, 'update').mockImplementationOnce((_patch, failed) => failed());
    button(fixture, 'Continue').click();
    await settle(fixture);
    expect(fixture.componentInstance.step()).toBe('providers');
    expect(element(fixture).textContent).toContain('Could not save your default provider');
    button(fixture, 'Continue').click();
    await settle(fixture);
    button(fixture, 'Skip optional steps').click();
    await settle(fixture);
    activeId.set('another-gateway');
    await fixture.componentInstance.finish();
    expect(host.finished).toBe(0);
    expect(fixture.componentInstance.step()).toBe('providers');
    await settle(fixture);
    expect(button(fixture, 'Check again').disabled).toBe(true);
    expect(button(fixture, 'Continue').disabled).toBe(true);
  });

  it('keeps the original choice when installing another CLI with an existing sign-in', async () => {
    host.state = { ...host.state, dataDir: '/data', needsDataDir: false };
    phase.set('running');
    settings.agents.set([claude, { ...codex, installed: true }]);
    usage.providers.set([account('claude'), account('codex')]);
    const fixture = await render();
    await settle(fixture);
    const providers = fixture.componentInstance.providers;
    expect(providers.chosen()?.id).toBe('codex');
    button(fixture, 'Install').click();
    settings.installing.set(null);
    settings.agents.set([
      { ...claude, installed: true },
      { ...codex, installed: true },
    ]);
    settings.installResult.set({ id: 'claude', ok: true, action: 'install' });
    await settle(fixture);
    expect(providers.connected()).toHaveLength(2);
    expect(providers.chosen()?.id).toBe('codex');
    button(fixture, 'Later').click();
    await settle(fixture);
    expect(fixture.componentInstance.step()).toBe('tools');
    expect(settings.settings().defaultAgent).toBeNull();
  });

  it('connects extra providers without switching the default and verifies again at finish', async () => {
    host.state = { ...host.state, dataDir: '/data', needsDataDir: false };
    phase.set('running');
    settings.agents.set(
      ['vibe', 'antigravity', 'codex', 'opencode', 'claude'].map((id) => ({
        ...claude,
        id,
        label: id,
        installed: true,
      })),
    );
    const vibe = { ...account('vibe', 'unavailable'), signedIn: true };
    const agy = { ...account('antigravity', 'unavailable'), signedIn: true };
    usage.providers.set([
      account('codex'),
      account('vibe', 'signed-out'),
      account('opencode', 'signed-out'),
    ]);
    const fixture = await render();
    await settle(fixture);
    const vm = fixture.componentInstance;
    expect(vm.step()).toBe('providers');
    expect(element(fixture).querySelector('[aria-current="step"]')?.textContent).toContain(
      'Agents',
    );
    expect(element(fixture).textContent).toContain('Connecting agents to Fauve is free.');
    expect(element(fixture).textContent).toContain('Settings › This server › Agents');
    expect(vm.providers.chosen()?.id).toBe('codex');
    element(fixture).querySelector<HTMLButtonElement>('[aria-label="Sign in to vibe"]')!.click();
    expect(usage.start).toHaveBeenCalledWith('vibe');
    usage.signIn.set({
      agent: 'vibe',
      phase: 'waiting',
      url: 'https://mistral.ai',
      needsCode: false,
      userCode: 'ABCD-EFGH',
      error: null,
    });
    await settle(fixture);
    expect(element(fixture).textContent).toContain('ABCD-EFGH');
    expect(button(fixture, 'Continue').disabled).toBe(true);
    usage.signIn.set(null);
    usage.providers.set([account('codex'), vibe, agy, account('opencode', 'signed-out')]);
    usage.signedIn.next('vibe');
    await settle(fixture);
    expect(vm.providers.chosen()?.id).toBe('codex');
    const key = element(fixture).querySelector<HTMLInputElement>('input[type=password]')!;
    key.value = 'test-key-123';
    usage.providers.set([account('codex'), vibe, agy, account('opencode')]);
    key.form!.requestSubmit();
    expect(key.value).toBe('');
    await settle(fixture);
    expect(saveKey).toHaveBeenCalledWith('opencode', 'opencode-go', 'test-key-123');
    expect(vm.providers.connected()).toHaveLength(4);
    button(fixture, 'Continue').click();
    await settle(fixture);
    button(fixture, 'Skip optional steps').click();
    await settle(fixture);
    expect(element(fixture).querySelector('.summary')?.textContent).toContain('codex · Default');
    expect(element(fixture).querySelector('.summary')?.textContent).toContain('antigravity');
    usage.providers.set([vibe, agy, account('codex', 'signed-out')]);
    await vm.finish();
    await settle(fixture);
    expect(host.finished).toBe(0);
    expect(vm.step()).toBe('providers');
    expect(vm.providers.chosen()?.id).toBe('vibe');
  });

  it('presents the team on one slate and keeps its choices in place as names are edited', async () => {
    host.state = { ...host.state, dataDir: '/data', needsDataDir: false };
    phase.set('running');
    connectedClaude();
    const fixture = await render();
    await settle(fixture);
    const root = element(fixture);
    expect(root.querySelector('fauve-assembly-guide')).toBeNull();
    button(fixture, 'Continue').click();
    await settle(fixture);
    expect(root.querySelector('fauve-assembly-guide')).toBeNull();
    button(fixture, 'Continue').click();
    await settle(fixture);
    const board = root.querySelector('fauve-team-slate')!;
    expect(board.querySelector('fauve-assembly-guide')?.getAttribute('data-pose')).toBe('head');
    const boxes = board.querySelectorAll<HTMLInputElement>('input[name=template]');
    boxes[0]!.click();
    await settle(fixture);
    const name = root.querySelector<HTMLInputElement>('.customize input')!;
    name.value = 'Scout';
    name.dispatchEvent(new Event('input'));
    boxes[1]!.click();
    await settle(fixture);
    expect(board.textContent).toContain('2 selected');
    const medic = board.querySelector<HTMLInputElement>('input[name=medic]')!;
    expect(medic.checked).toBe(true);
    expect(medic.disabled).toBe(true);
    expect(medic.closest('label')?.textContent).toContain('Required');
    expect(board.querySelector('input[name=template]')).toBe(boxes[0]);
    boxes[1]!.click();
    await settle(fixture);
    expect(board.textContent).toContain('1 selected');
    expect(button(fixture, 'Create Scout').disabled).toBe(false);
    expect(root.querySelector('fauve-harness-guide')).toBeNull();
    const coder = boxes[golemTemplates.findIndex((t) => t.id === 'coder')]!;
    expect(coder.checked).toBe(false);
    coder.click();
    await settle(fixture);
    const install = root.querySelector<HTMLInputElement>('aside input[name=harness]')!;
    expect(install.checked).toBe(false);
    install.click();
    expect(api.put).not.toHaveBeenCalled();
    coder.click();
    await settle(fixture);
    expect(root.querySelector('fauve-harness-guide')).toBeNull();
    expect(root.querySelectorAll('.customize')).toHaveLength(1);
    expect(fixture.componentInstance.installHarness()).toBe(false);
  });

  it('retries installation before creating Coder without duplicating golems', async () => {
    const fixture = await render();
    const vm = fixture.componentInstance;
    vm.step.set('golem');
    vm.choose(golemTemplates.find((t) => t.id === 'coder')!);
    await settle(fixture);
    element(fixture).querySelector<HTMLInputElement>('aside input[name=harness]')!.click();
    api.put.mockRejectedValueOnce(Error());
    await vm.create();
    expect(vm.createError()).toContain('Harness Manifesto');
    expect(bots.created).toHaveLength(0);
    await vm.create();
    expect(api.put).toHaveBeenCalledWith('/v1/coder', { revision: 'team', useHarness: true });
    expect(bots.created).toHaveLength(1);
    expect(vm.step()).toBe('phone');
  });

  it('shows a refused golem and lets the owner skip', async () => {
    host.state = { ...host.state, dataDir: '/data', needsDataDir: false };
    phase.set('running');
    bots.fail = 'The gateway refused the name';
    connectedClaude();
    const fixture = await render();
    await settle(fixture);
    button(fixture, 'Continue').click();
    await settle(fixture);
    button(fixture, 'Continue').click();
    await settle(fixture);
    element(fixture).querySelector<HTMLInputElement>('input[name="template"]')?.click();
    await settle(fixture);
    button(fixture, 'Create Assistant').click();
    await settle(fixture);
    expect(element(fixture).querySelector('[role="alert"]')?.textContent).toContain(
      'The gateway refused the name',
    );
    expect(bots.created[0]?.patch).toEqual({
      appearance: golemTemplates[0]?.appearance,
      agent: 'claude',
    });
    button(fixture, 'Skip selected').click();
    await settle(fixture);
    button(fixture, 'Review setup').click();
    await settle(fixture);
    button(fixture, 'Finish setup').click();
    await settle(fixture);
    expect(host.finished).toBe(1);
    expect(navigated).toEqual([]);
    await settle(fixture);
    button(fixture, 'Open my workspace').click();
    await settle(fixture);
    expect(navigated).toEqual(['/']);
  });

  it('suggests a single reachable gateway without changing the local installation', async () => {
    search.mockResolvedValue({ gateways: ['https://mini.home.ts.net'], tailscale: true });
    const fixture = await render();
    await settle(fixture);
    const root = element(fixture);
    expect(fixture.componentInstance.mode()).toBe('both');
    expect(root.textContent).toContain('Gateway found');
    button(fixture, 'Join an existing gateway').click();
    await settle(fixture);
    expect(search).toHaveBeenCalledOnce();
    expect(root.querySelector<HTMLInputElement>('input[name=gateway]:checked')?.value).toBe(
      'https://mini.home.ts.net',
    );
    expect(root.querySelector('input[type=url]')).toBeNull();
    expect(pairNewServer).not.toHaveBeenCalled();
    expect(dataMode).not.toHaveBeenCalled();
    expect(button(fixture, 'Connect').disabled).toBe(true);
  });

  it('requires a choice between gateways and drops a code when changing the destination', async () => {
    search.mockResolvedValue({
      gateways: ['https://one.test', 'https://two.test'],
      tailscale: true,
    });
    const fixture = await render();
    await settle(fixture);
    const root = element(fixture);
    button(fixture, 'Join an existing gateway').click();
    await settle(fixture);
    const radios = root.querySelectorAll<HTMLInputElement>('input[name=gateway]');
    expect(root.querySelector('input[name=gateway]:checked')).toBeNull();
    radios[0]!.click();
    fixture.componentInstance.code.set('ABCD2345');
    await settle(fixture);
    expect(button(fixture, 'Connect').disabled).toBe(false);
    radios[1]!.click();
    await settle(fixture);
    expect(fixture.componentInstance.origin()).toBe('https://two.test');
    expect(fixture.componentInstance.code()).toBe('');
    radios[2]!.click();
    await settle(fixture);
    expect(root.querySelector('input[type=url]')).not.toBeNull();
  });

  it('keeps the typed address during discovery and accepts a pasted pairing link without redeeming it', async () => {
    let resolve!: (value: Discovery) => void;
    const pending = new Promise<Discovery>((done) => {
      resolve = done;
    });
    search.mockReturnValueOnce(pending);
    const fixture = await render();
    const root = element(fixture);
    root.querySelector<HTMLInputElement>('input[value="client"]')!.click();
    await settle(fixture);
    button(fixture, 'Continue').click();
    await settle(fixture);
    fixture.componentInstance.enterAddress('https://mine.test');
    resolve({ gateways: ['https://other.test'], tailscale: true });
    await settle(fixture);
    expect(fixture.componentInstance.origin()).toBe('https://mine.test');
    const event = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', {
      value: { getData: () => 'https://work.example:4938/pair#abcd2345' },
    });
    root.querySelector('input[type=url]')!.dispatchEvent(event);
    await settle(fixture);
    expect(event.defaultPrevented).toBe(true);
    expect(fixture.componentInstance.origin()).toBe('https://work.example:4938');
    expect(fixture.componentInstance.code()).toBe('ABCD2345');
    expect(button(fixture, 'Connect').disabled).toBe(false);
    expect(pairNewServer).not.toHaveBeenCalled();
  });

  it('offers help and a retry when nothing answers, and cancels discovery when leaving', async () => {
    const fixture = await render();
    const root = element(fixture);
    root.querySelector<HTMLInputElement>('input[value="client"]')!.click();
    await settle(fixture);
    button(fixture, 'Continue').click();
    await settle(fixture);
    expect(root.querySelector('details[open]')?.textContent).toContain('Pair a computer');
    expect(root.querySelector('.receiver')?.textContent).toContain(
      'If it runs on this computer, open http://127.0.0.1:4937 in your browser.',
    );
    search.mockResolvedValue({ gateways: ['https://mini.home.ts.net'], tailscale: true });
    root.querySelector<HTMLButtonElement>('[aria-label="Search again"]')!.click();
    await settle(fixture);
    expect(fixture.componentInstance.origin()).toBe('https://mini.home.ts.net');
    button(fixture, 'Back').click();
    await settle(fixture);
    root.querySelector<HTMLInputElement>('input[value="server"]')!.click();
    await settle(fixture);
    expect(search.mock.calls.at(-1)?.[1].aborted).toBe(true);
    expect(root.textContent).not.toContain('Join an existing gateway');
  });

  it('keeps Le Fat Chaton in sync with the selected installation role', async () => {
    const fixture = await render();
    const root = element(fixture);
    const guide = root.querySelector('fauve-assembly-guide')!;
    expect(guide.querySelector('img')?.getAttribute('src')).toBe('fat-chaton-guide.webp');
    expect(root.querySelector('.hint')?.textContent).toContain('Le Fat Chaton');
    for (const role of ['server', 'client', 'both']) {
      root.querySelector<HTMLInputElement>(`input[value="${role}"]`)!.click();
      await settle(fixture);
      expect(guide.getAttribute('data-pose')).toBe(role);
    }
  });

  it('opens a standalone client at pairing without offering host setup', async () => {
    host.state = { ...host.state, kind: 'client', needsDataDir: false };
    const fixture = await render();
    const root = element(fixture);
    expect(fixture.componentInstance.steps()).toEqual(['pair', 'summary']);
    expect(root.querySelector('fauve-assembly-guide')?.getAttribute('data-pose')).toBe('client');
    expect(root.querySelector('input[autocomplete=one-time-code]')).toBeTruthy();
    expect(root.querySelector('fauve-installation-choice')).toBeNull();
    expect(root.textContent).not.toContain('Back');
    expect(host.chosen).toEqual([]);
    expect(settings.loads).toBe(0);
  });

  it('only pairs an HTTPS client, retries a rejected code and never starts a gateway', async () => {
    const fixture = await render();
    const root = element(fixture);
    root.querySelector<HTMLInputElement>('input[value="client"]')!.click();
    await settle(fixture);
    expect(root.querySelectorAll('.steps li')).toHaveLength(3);
    button(fixture, 'Continue').click();
    await settle(fixture);
    const fill = (selector: string, value: string) => {
      const input = root.querySelector<HTMLInputElement>(selector)!;
      input.value = value;
      input.dispatchEvent(new Event('input'));
    };
    fill('input[type=url]', 'http://gateway.test');
    fill('input[type=text]', 'ABCD2345');
    await settle(fixture);
    expect(button(fixture, 'Connect').disabled).toBe(true);
    fill('input[type=url]', 'https://gateway.test/');
    await settle(fixture);
    expect(root.querySelector('fauve-assembly-guide')?.getAttribute('data-pose')).toBe('rest');
    pairNewServer.mockRejectedValueOnce(new Error('Code expired')).mockResolvedValueOnce(undefined);
    button(fixture, 'Connect').click();
    await settle(fixture);
    expect(root.textContent).toContain('Code expired');
    expect(bots.reconnects).toBe(0);
    expect(host.finished).toBe(0);
    button(fixture, 'Connect').click();
    await settle(fixture);
    expect(pairNewServer).toHaveBeenCalledWith('https://gateway.test', 'ABCD2345');
    expect(bots.reconnects).toBe(1);
    expect(root.textContent).not.toContain('ABCD2345');
    await settle(fixture);
    expect(host.finished).toBe(1);
    button(fixture, 'Finish setup').click();
    await settle(fixture);
    expect(finishMode).toHaveBeenCalledWith('client');
    expect(root.querySelector('input[autocomplete=nickname]')).toBeNull();
    expect(hideServer).not.toHaveBeenCalled();
    expect(host.finished).toBe(1);
    expect(navigated).toEqual([]);
    await settle(fixture);
    button(fixture, 'Open my workspace').click();
    await settle(fixture);
    expect(navigated).toEqual(['/']);
    expect(usage.execute).not.toHaveBeenCalled();
    expect(settings.loads).toBe(0);
    expect(host.chosen).toEqual([]);
  });

  it('launches Codex locally and only advances once the gateway confirms the account', async () => {
    host.state = { ...host.state, dataDir: '/data', needsDataDir: false };
    phase.set('running');
    settings.agents.set([{ ...codex, installed: true }]);
    usage.providers.set([account('codex', 'signed-out')]);
    const fixture = await render();
    await settle(fixture);
    signInCodex.mockRejectedValueOnce(Error('No CLI'));
    button(fixture, 'Sign in').click();
    await settle(fixture);
    expect(signInCodex).toHaveBeenCalledOnce();
    expect(element(fixture).textContent).toContain('npx @openai/codex login');
    button(fixture, 'Sign in').click();
    await settle(fixture);
    expect(button(fixture, 'Continue').disabled).toBe(true);
    usage.providers.set([account('codex')]);
    button(fixture, 'Check again').click();
    await settle(fixture);
    expect(button(fixture, 'Continue').disabled).toBe(false);
  });

  it('sets Codex as the default without overriding a starter’s own agent', async () => {
    host.state = { ...host.state, dataDir: '/data', needsDataDir: false };
    phase.set('running');
    settings.agents.set([{ ...codex, installed: true }]);
    bots.bots.set([
      { id: chefGolemId, name: 'Chef', agent: null },
      { id: doctorGolemId, name: 'Docteur', agent: 'claude' },
    ]);
    usage.providers.set([account('codex')]);
    const fixture = await render();
    await settle(fixture);
    for (const step of ['tools', 'golem']) {
      button(fixture, 'Continue').click();
      await settle(fixture);
      expect(fixture.componentInstance.step()).toBe(step);
    }
    expect(bots.updateBot).not.toHaveBeenCalled();
    expect(
      element(fixture).querySelector('input[name=medic]')?.closest('label')?.textContent,
    ).toContain('Docteur');
    expect(settings.settings().defaultAgent).toBe('codex');
  });

  it('keeps the name editable after a failed save and retries before finishing', async () => {
    phase.set('running');
    const fixture = await render();
    await settle(fixture);
    const vm = fixture.componentInstance;
    vm.mode.set('server');
    connectedClaude();
    activeId.set('here');
    await vm.providers.check();
    settings.settings.set({ defaultAgent: 'claude' });
    vm.step.set('summary');
    settings.settings.set({ preferredName: 'Sam', defaultAgent: 'claude' });
    await settle(fixture);
    const nickname = element(fixture).querySelector<HTMLInputElement>(
      'input[autocomplete=nickname]',
    )!;
    expect(nickname.value).toBe('Sam');
    nickname.value = 'Lou';
    nickname.dispatchEvent(new Event('input'));
    vi.spyOn(settings, 'update').mockImplementationOnce((_patch, failed) => failed());
    await vm.finish();
    expect(host.finished).toBe(0);
    expect(vm.finishError()).toContain('Could not save your name');
    await vm.finish();
    expect(settings.settings().preferredName).toBe('Lou');
    expect(host.finished).toBe(1);
  });

  it('keeps the summary open without a ready seal when saving fails, and allows retry', async () => {
    phase.set('running');
    const fixture = await render();
    await settle(fixture);
    const vm = fixture.componentInstance;
    vm.mode.set('server');
    connectedClaude();
    activeId.set('here');
    await vm.providers.check();
    settings.settings.set({ defaultAgent: 'claude' });
    vm.step.set('summary');
    vi.spyOn(host, 'finish').mockRejectedValueOnce('Could not write settings');
    await vm.finish();
    await settle(fixture);
    expect(element(fixture).textContent).toContain('Could not write settings');
    expect(element(fixture).querySelector('fauve-completion-seal')).toBeNull();
    expect(hideServer).not.toHaveBeenCalled();
    await vm.finish();
    expect(vm.sealed()).toBe(true);
    expect(hideServer).toHaveBeenCalledOnce();
  });

  it('remembers gateway only on resume and creates multiple golems after an MCP install', async () => {
    host.state = { ...host.state, dataDir: '/data', needsDataDir: false, installMode: 'server' };
    phase.set('running');
    connectedClaude();
    const fixture = await render();
    await settle(fixture);
    button(fixture, 'Continue').click();
    await settle(fixture);
    button(fixture, 'Install GitHub').click();
    await settle(fixture);
    expect(saveMcpServer.mock.calls[0]?.[1]).toMatchObject({
      name: 'github',
      type: 'http',
      askEachTool: true,
    });
    expect(button(fixture, 'Continue').disabled).toBe(true);
    saveMcpServer.mock.calls[0]?.[3]();
    await settle(fixture);
    button(fixture, 'Continue').click();
    await settle(fixture);
    const boxes = element(fixture).querySelectorAll<HTMLInputElement>('input[name=template]');
    boxes[0]!.click();
    boxes[1]!.click();
    await settle(fixture);
    button(fixture, 'Create selected').click();
    await settle(fixture);
    expect(bots.created.map((bot) => bot.name)).toEqual(['Assistant', 'Researcher']);
    button(fixture, 'Review setup').click();
    await settle(fixture);
    expect(element(fixture).textContent).toContain('Gateway only');
    button(fixture, 'Finish setup').click();
    await settle(fixture);
    expect(finishMode).toHaveBeenCalledWith('server');
    expect(hideServer).toHaveBeenCalledOnce();
    expect(finishMode).toHaveBeenCalledBefore(hideServer);
    expect(fixture.componentInstance.waking()).toBe(false);
  });

  it('offers Start server and Open server log when the server is stalled during starting', async () => {
    host.state = { ...host.state, dataDir: '/data', needsDataDir: false };
    phase.set('unavailable');
    openLog.mockRejectedValueOnce('The server log has not been created yet.');
    const fixture = await render();
    await settle(fixture);
    expect(fixture.componentInstance.step()).toBe('starting');
    expect(element(fixture).textContent).toContain('The server is not running');
    button(fixture, 'Start server').click();
    await settle(fixture);
    expect(startServer).toHaveBeenCalledOnce();
    button(fixture, 'Open server log').click();
    await settle(fixture);
    expect(openLog).toHaveBeenCalledOnce();
    expect(element(fixture).textContent).toContain('The server log has not been created yet.');
    expect(
      [...element(fixture).querySelectorAll('button')].some(
        (b) => b.textContent?.trim() === 'Try again',
      ),
    ).toBe(false);
    await fixture.componentInstance.useThisServer();
    expect(fixture.componentInstance.step()).toBe('starting');
  });

  it('leaves the golems of the other server behind when it moves to this computer', async () => {
    host.state = { ...host.state, dataDir: '/data', needsDataDir: false };
    phase.set('running');
    activeId.set('away');
    activeUrl = 'http://100.64.0.2:4937';
    const fixture = await render();
    await settle(fixture);
    expect(fixture.componentInstance.step()).toBe('providers');
    expect(activeId()).toBe('here');
    expect(bots.reconnects).toBe(1);
  });

  it('keeps what it shows when this computer is already the server', async () => {
    host.state = { ...host.state, dataDir: '/data', needsDataDir: false };
    phase.set('running');
    activeId.set('here');
    const fixture = await render();
    await settle(fixture);
    expect(fixture.componentInstance.step()).toBe('providers');
    expect(bots.loadCalls).toBe(1);
    expect(bots.reconnects).toBe(0);
  });

  it('updates defaultAgent when going back to pick a different agent', async () => {
    host.state = { ...host.state, dataDir: '/data', needsDataDir: false };
    phase.set('running');
    settings.agents.set([
      { ...claude, installed: true },
      { ...codex, installed: true },
    ]);
    usage.providers.set([account('codex'), account('claude')]);
    const fixture = await render();
    await settle(fixture);
    expect(usage.execute).toHaveBeenCalledWith(true);
    button(fixture, 'Continue').click();
    await settle(fixture);
    expect(settings.settings().defaultAgent).toBe('claude');
    button(fixture, 'Back').click();
    await settle(fixture);
    expect(fixture.componentInstance.step()).toBe('providers');
    button(fixture, 'Make default').click();
    await settle(fixture);
    usage.execute.mockReturnValueOnce(throwError(() => Error('Offline')));
    button(fixture, 'Check again').click();
    await settle(fixture);
    expect(button(fixture, 'Continue').disabled).toBe(true);
    button(fixture, 'Check again').click();
    await settle(fixture);
    button(fixture, 'Continue').click();
    await settle(fixture);
    button(fixture, 'Skip optional steps').click();
    await settle(fixture);
    expect(settings.settings().defaultAgent).toBe('codex');
    expect(fixture.componentInstance.step()).toBe('summary');
  });

  it('rejects duplicate names matching existing bots and batches bot creation refreshes', async () => {
    host.state = { ...host.state, dataDir: '/data', needsDataDir: false };
    phase.set('running');
    settings.agents.set([{ ...claude, installed: true }]);
    bots.bots.set([{ id: doctorGolemId, name: 'Docteur', agent: null }]);
    const fixture = await render();
    await settle(fixture);
    const vm = fixture.componentInstance;
    vm.step.set('golem');
    fixture.detectChanges();
    const boxes = element(fixture).querySelectorAll<HTMLInputElement>('input[name=template]');
    boxes[0]!.click();
    fixture.detectChanges();
    vm.adjust(golemTemplates[0]!.id, 'Docteur', false);
    fixture.detectChanges();
    expect(vm.invalid()).toBe(true);

    vm.adjust(golemTemplates[0]!.id, 'Helper', false);
    boxes[1]!.click();
    fixture.detectChanges();
    expect(vm.invalid()).toBe(false);
    const loadsBefore = bots.loadCalls;
    button(fixture, 'Create selected').click();
    await settle(fixture);
    expect(bots.created).toHaveLength(2);
    expect(
      bots.createdOptions.every((opts) => opts?.select === false && opts?.refresh === false),
    ).toBe(true);
    expect(bots.loadCalls).toBe(loadsBefore + 1);
  });

  it('shows manual install instructions for non-installable missing agents and lets sign-in re-check', async () => {
    host.state = { ...host.state, dataDir: '/data', needsDataDir: false };
    phase.set('running');
    settings.agents.set([
      { ...claude, installed: true },
      { ...codex, installed: false, installable: false, installHint: 'uv tool install codex' },
    ]);
    usage.providers.set([
      {
        id: 'claude',
        label: 'Claude Code',
        state: 'signed-out',
        canSignIn: true,
        message: null,
        windows: [],
      },
    ]);
    const fixture = await render();
    await settle(fixture);
    expect(element(fixture).textContent).toContain('uv tool install codex');
    expect(button(fixture, 'Continue').disabled).toBe(true);
    const before = usage.execute.mock.calls.length;
    button(fixture, 'Check again').click();
    await settle(fixture);
    expect(usage.execute).toHaveBeenCalledTimes(before + 1);
  });

  it('lets the user retry loading setup when host.state() fails initially', async () => {
    let calls = 0;
    vi.spyOn(host, 'get').mockImplementation(() => {
      calls += 1;
      return calls === 1 ? Promise.reject(new Error('ipc')) : Promise.resolve(host.state);
    });
    const fixture = await render();
    await settle(fixture);
    expect(element(fixture).textContent).toContain('The app could not read its setup.');
    expect(button(fixture, 'Continue').disabled).toBe(true);
    button(fixture, 'Try again').click();
    await settle(fixture);
    expect(button(fixture, 'Continue').disabled).toBe(false);
  });
});
