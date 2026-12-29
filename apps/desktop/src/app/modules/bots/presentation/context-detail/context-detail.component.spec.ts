import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  mcpServerView,
  type ConnectorList,
  type MacAutomationAccess,
  type McpServer,
  type McpServerView,
  type McpSignInStart,
  type RoutineView,
  type Skill,
} from '@fauve/shared';
import { EMPTY, Observable, Subject, of, throwError } from 'rxjs';
import { BotsFacade, type BrowserChange } from '@/modules/bots/application/facades/bots.facade';
import { ContextEditFacade } from '@/modules/bots/application/facades/context-edit.facade';
import { EditContextUseCase } from '@/modules/bots/application/use-cases/edit-context.use-case';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';
import type { BotContextView } from '@/modules/bots/core/ports/bot-context.port';
import { BrowserLivePort, type LiveEvent } from '@/modules/bots/core/ports/browser-live.port';
import { FullscreenPort } from '@/modules/bots/core/ports/fullscreen.port';
import {
  ContextEditPort,
  type MemoryScope,
  type MemoryText,
} from '@/modules/bots/core/ports/context-edit.port';
import {
  ContextDetail,
  type ContextKind,
} from '@/modules/bots/presentation/context-detail/context-detail.component';

const botId = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';

const daily: RoutineView = {
  id: '11111111-2222-4333-8444-555555555555',
  botId,
  name: 'Daily',
  kind: 'cron',
  schedule: '0 9 * * *',
  prompt: 'check the mail',
  quiet: true,
  hookPath: null,
  createdAt: '2026-11-04T12:00:00.000Z',
  nextRunAt: '2026-11-05T09:00:00.000Z',
  runs: [
    {
      id: '22222222-3333-4444-8555-666666666666',
      routineId: '11111111-2222-4333-8444-555555555555',
      startedAt: '2026-11-04T09:00:00.000Z',
      finishedAt: '2026-11-04T09:00:09.000Z',
      result: 'quiet',
      output: 'Checked the inbox, nothing new.\nNO_REPLY',
    },
    {
      id: '33333333-4444-4555-8666-777777777777',
      routineId: '11111111-2222-4333-8444-555555555555',
      startedAt: '2026-11-03T09:00:00.000Z',
      finishedAt: '2026-11-03T09:00:11.000Z',
      result: 'failed',
      output: 'The model provider failed',
    },
  ],
};

const teams: RoutineView = {
  ...daily,
  id: '44444444-2222-4333-8444-555555555555',
  name: 'Teams',
  kind: 'webhook',
  schedule: null,
  hookPath: '/v1/hooks/44444444-2222-4333-8444-555555555555',
  signed: true,
  nextRunAt: null,
  runs: [],
};
const renewedSecret = 'whsec_renewedsecretrenewedsecretrenewedsecret0=';
const issuedHookSecret = signal<{ routineId: string; secret: string } | null>(null);

describe('ContextDetail', () => {
  const calls: string[] = [];
  let memory: MemoryText;
  let sharedMemory: MemoryText | null = null;
  let enabledSkills: string[] = [];
  let globalSkills: string[] = [];
  let refuseMcp = false;
  let refuseRoutineEdit = false;
  let holdRelease = false;
  let servers: McpServerView[] = [];
  let reload: Subject<McpServerView[]> | null = null;
  let heldSave: Subject<undefined> | null = null;
  let heldStart: Subject<McpSignInStart> | null = null;
  let heldFlag: Subject<undefined> | null = null;
  let finish: Observable<boolean> = of(false);
  let shared: { name: string; enabled: boolean }[] = [];
  let appleAnswer: MacAutomationAccess['apps'] | null = null;
  let stored: { path: string; bytes: number }[] = [];
  let heldDelete: Subject<undefined> | null = null;
  const finishStates: string[] = [];
  const browserChanging = signal<BrowserChange | null>(null);
  const screen = { enters: 0, exits: 0 };
  const context = signal<BotContextView>({
    memory: 'No memory yet',
    skills: 'No skills',
    mcp: 'No MCP servers',
    browserPhase: 'running',
    workspace: 'No workspace files',
    routines: [daily],
  });

  function connectors(): ConnectorList {
    const on = (name: string): boolean => servers.some((server) => server.name === name);
    return {
      hostDevice: true,
      connectors: [
        {
          id: 'apple-apps',
          name: 'Apple apps',
          summary: 'Mail, Calendar, and Messages on the host Mac.',
          serverName: 'apple-apps',
          enabled: on('apple-apps'),
          available: true,
          unavailable: null,
          hostOnly: true,
          signIn: null,
        },
        {
          id: 'office365',
          name: 'Microsoft 365',
          summary: 'Outlook mail, calendar, contacts, and OneDrive.',
          serverName: 'office365',
          enabled: on('office365'),
          available: true,
          unavailable: null,
          hostOnly: false,
          signIn: {
            state: 'signed-out',
            account: null,
            verificationUrl: null,
            userCode: null,
            message: null,
            checkedAt: null,
          },
        },
      ],
    };
  }

  beforeEach(() => {
    browserChanging.set(null);
    screen.enters = 0;
    screen.exits = 0;
    context.set({ ...context(), browserPhase: 'running', routines: [daily] });
    calls.length = 0;
    issuedHookSecret.set(null);
    enabledSkills = ['greet', 'nimbus__no_emoji'];
    globalSkills = [];
    refuseMcp = false;
    refuseRoutineEdit = false;
    holdRelease = false;
    servers = [{ name: 'fetch', command: 'uvx', args: ['mcp-server-fetch'] }];
    reload = null;
    heldSave = null;
    heldStart = null;
    heldFlag = null;
    finish = of(false);
    finishStates.length = 0;
    shared = [];
    appleAnswer = null;
    memory = { text: 'a\nb', updatedAt: null };
    sharedMemory = null;
    stored = [{ path: 'notes/a.md', bytes: 5 }];
    heldDelete = null;
    const port: Partial<ContextEditPort> = {
      memory: (scope: MemoryScope) => {
        calls.push(`load ${scope.kind}`);
        if (sharedMemory === null) {
          return of(memory);
        }
        return of(scope.kind === 'shared' ? sharedMemory : { ...memory, readsSharedMemory: true });
      },
      saveMemory: (scope: MemoryScope, next: MemoryText) => {
        calls.push(`${scope.kind} memory ${JSON.stringify(next.text)}`);
        const kept = { text: next.text, updatedAt: '2026-11-08T10:00:00.000Z' };
        if (scope.kind === 'shared' && sharedMemory !== null) {
          sharedMemory = kept;
        } else {
          memory = kept;
        }
        return of(kept);
      },
      skills: () =>
        of({
          enabled: [...new Set([...enabledSkills, ...globalSkills])],
          library: (
            [
              {
                name: 'greet',
                body: 'Say hello.',
                uses: 1,
                lastUsedAt: '2026-11-08T10:00:00.000Z',
              },
              {
                name: 'nimbus__no_emoji',
                body: 'Never use emoji.',
                learned: true as const,
                learnedBy: botId,
                uses: 4,
                lastUsedAt: '2026-11-08T10:00:00.000Z',
              },
              { name: 'zephyr__dates', body: 'ISO dates.', learned: true as const },
            ] as Skill[]
          ).map((skill) =>
            globalSkills.includes(skill.name) ? { ...skill, global: true as const } : skill,
          ),
        }),
      setSkillGlobal: (name: string, on: boolean) => {
        calls.push(`${on ? 'global' : 'not global'} ${name}`);
        globalSkills = on
          ? [...globalSkills, name]
          : globalSkills.filter((skill) => skill !== name);
        return of(undefined);
      },
      setSkillEnabled: (_bot: string, name: string, on: boolean) => {
        calls.push(`${on ? 'on' : 'off'} ${name}`);
        enabledSkills = on
          ? [...enabledSkills, name]
          : enabledSkills.filter((skill) => skill !== name);
        return of(undefined);
      },
      saveSkill: (name: string, body: string) => {
        calls.push(`save ${name} ${JSON.stringify(body)}`);
        return of(undefined);
      },
      deleteSkill: (name: string) => {
        calls.push(`delete ${name}`);
        return of(undefined);
      },
      mcpServers: (scope: string) => {
        if (scope === 'shared') {
          calls.push('load shared servers');
        }
        return reload ?? of([...servers]);
      },
      sharedMcpAccess: () => of([...shared]),
      connectAppleApps: () => {
        calls.push('connect apple-apps');
        servers = [...servers, { name: 'apple-apps', command: 'node', args: ['index.js'] }];
        return of(undefined);
      },
      appleAppsStatus: () => {
        calls.push('load apple status');
        return of({
          connected: servers.some((server) => server.name === 'apple-apps'),
          macHost: true,
          hostDevice: true,
          access: appleAnswer === null ? null : { apps: appleAnswer },
          lastCheckedAt: appleAnswer === null ? null : '2026-11-14T10:00:00.000Z',
        });
      },
      appleAppsAccess: () => {
        calls.push('ask macOS');
        appleAnswer = [
          { app: 'Calendar', access: 'granted' as const },
          { app: 'Messages', access: 'denied' as const },
        ];
        return of({ apps: appleAnswer });
      },
      connectors: () => {
        calls.push('load connectors');
        return of(connectors());
      },
      setConnector: (id, enabled) => {
        calls.push(`connector ${id} ${enabled ? 'on' : 'off'}`);
        const server = mcpServerView({ name: id, command: 'node', args: ['index.js'] });
        servers = enabled
          ? [...servers.filter((entry) => entry.name !== id), server]
          : servers.filter((entry) => entry.name !== id);
        return of(connectors());
      },
      startOffice365SignIn: () => of(connectors()),
      checkOffice365SignIn: () => of(connectors()),
      signOutOffice365: () => of(connectors()),
      setSharedMcpEnabled: (_bot: string, name: string, enabled: boolean) => {
        calls.push(`${enabled ? 'use' : 'skip'} ${name}`);
        return of(undefined);
      },
      saveMcpServer: (scope: string, server: McpServer) => {
        calls.push(`add ${scope === 'shared' ? 'shared ' : ''}${JSON.stringify(server)}`);
        if (refuseMcp) {
          return throwError(() => new Error('limit'));
        }
        servers = [...servers.filter((entry) => entry.name !== server.name), mcpServerView(server)];
        return heldSave ?? of(undefined);
      },
      setMcpAskEachTool: (_bot: string, name: string, ask: boolean) => {
        calls.push(`ask ${name} ${ask ? 'on' : 'off'}`);
        return heldFlag ?? of(undefined);
      },
      deleteMcpServer: (_bot: string, name: string) => {
        calls.push(`remove ${name}`);
        return of(undefined);
      },
      signInMcpServer: (_bot: string, name: string) => {
        calls.push(`sign in ${name}`);
        return (
          heldStart ??
          of({
            mode: 'device' as const,
            userCode: 'ABCD-EFGH',
            verificationUri: 'https://signin.example/activate',
            verificationUriComplete: null,
            expiresIn: 600,
          })
        );
      },
      finishMcpSignIn: (_bot: string, _name: string, state: string) => {
        finishStates.push(state);
        return finish;
      },
      signOutMcpServer: (_bot: string, name: string) => {
        calls.push(`sign out ${name}`);
        servers = servers.map((entry) =>
          entry.name === name && 'signedIn' in entry ? { ...entry, signedIn: false } : entry,
        );
        return of(undefined);
      },
      files: () => of({ files: [...stored], truncated: false }),
      readFile: () => of('hello'),
      deleteFile: (_scope, path: string) => {
        calls.push(`delete file ${path}`);
        stored = stored.filter((file) => file.path !== path);
        return heldDelete ?? of(undefined);
      },
    };
    TestBed.configureTestingModule({
      providers: [
        ContextEditFacade,
        EditContextUseCase,
        { provide: ContextEditPort, useValue: port },
        {
          provide: FullscreenPort,
          useValue: {
            enter: () => (screen.enters += 1),
            exit: () => (screen.exits += 1),
            changes: () => EMPTY,
          },
        },
        {
          provide: BotsFacade,
          useValue: {
            refreshContext: () => undefined,
            context,
            bots: signal([{ id: botId, name: 'Nimbus', appearance: null }]),
            openBrowser: (url?: string) => {
              calls.push(`open ${url ?? 'blank'}`);
              browserChanging.set('open');
            },
            browserChanging,
            startSignIn: (url?: string) => {
              calls.push(`sign in ${url ?? 'google'}`);
              context.set({ ...context(), browserPhase: 'signing_in' });
            },
            finishSignIn: () => {
              calls.push('sign in done');
              context.set({ ...context(), browserPhase: 'closed' });
            },
            takeover: () => browserChanging.set('takeover'),
            releaseBrowser: () => {
              calls.push('release');
              if (holdRelease) {
                browserChanging.set('release');
                return;
              }
              browserChanging.set(null);
              context.set({ ...context(), browserPhase: 'running' });
            },
            createRoutine: (routine: unknown) => calls.push(`routine ${JSON.stringify(routine)}`),
            deleteRoutine: (routineId: string) => calls.push(`delete routine ${routineId}`),
            issuedHookSecret,
            renewHookSecret: (routineId: string) => {
              calls.push(`renew secret ${routineId}`);
              issuedHookSecret.set({ routineId, secret: renewedSecret });
            },
            dismissHookSecret: () => {
              calls.push('dismiss secret');
              issuedHookSecret.set(null);
            },
            updateRoutine: (routineId: string, patch: unknown, onSaved?: () => void) => {
              calls.push(`update routine ${routineId} ${JSON.stringify(patch)}`);
              if (!refuseRoutineEdit) {
                onSaved?.();
              }
            },
            error: signal(null),
          },
        },
      ],
    });
  });

  function render(kind: ContextKind, bot: string | null = botId, embedded = false): HTMLElement {
    const fixture = TestBed.createComponent(ContextDetail);
    fixture.componentRef.setInput('kind', kind);
    fixture.componentRef.setInput('botId', bot);
    fixture.componentRef.setInput('embedded', embedded);
    fixture.detectChanges();
    const host: HTMLElement = fixture.nativeElement;
    (host as HTMLElement & { refresh: () => void }).refresh = () => fixture.detectChanges();
    return host;
  }

  function click(host: HTMLElement, label: string, index = 0): void {
    const buttons = [...host.querySelectorAll('button')].filter(
      (button) => button.textContent?.trim() === label,
    );
    buttons[index]?.click();
    (host as HTMLElement & { refresh: () => void }).refresh();
  }

  it('signs the golem in from a plain Chrome on the host, then gives it back on Done', () => {
    TestBed.configureTestingModule({
      providers: [
        {
          provide: BrowserLivePort,
          useValue: { live: () => new Subject<LiveEvent>(), send: () => of(undefined) },
        },
      ],
    });
    const host = render('browser');
    const field = host.querySelector<HTMLInputElement>('input[aria-label="Site to sign in to"]');
    expect(field?.placeholder).toContain('accounts.google.com');
    click(host, 'Sign in on the host');
    expect(calls).toEqual(['sign in google']);
    expect(host.textContent).toContain("open on the gateway host's screen");
    expect(host.querySelector('fauve-browser-live')).toBeNull();
    expect(
      [...host.querySelectorAll('button')].some((each) => each.textContent?.trim() === 'Take over'),
    ).toBe(false);
    click(host, 'Done, I am signed in');
    expect(calls).toEqual(['sign in google', 'sign in done']);
    expect(host.textContent).not.toContain("open on the gateway host's screen");
  });

  it('signs in to the site the owner names', () => {
    context.set({ ...context(), browserPhase: 'closed' });
    const host = render('browser');
    const field = host.querySelector<HTMLInputElement>('input[aria-label="Site to sign in to"]');
    if (field === null) {
      throw new Error('no sign-in field');
    }
    field.value = 'x.com/login';
    field.dispatchEvent(new Event('input'));
    click(host, 'Sign in on the host');
    expect(calls).toEqual(['sign in x.com/login']);
  });

  it('shows the live page under Take over, and the takeover as pending at once', () => {
    TestBed.configureTestingModule({
      providers: [
        {
          provide: BrowserLivePort,
          useValue: { live: () => new Subject<LiveEvent>(), send: () => of(undefined) },
        },
      ],
    });
    const host = render('browser');
    expect(host.querySelector('fauve-browser-live .skeleton')).not.toBeNull();
    click(host, 'Take over');
    const pending = [...host.querySelectorAll('button')].find(
      (button) => button.textContent?.trim() === 'Taking over…',
    );
    expect(pending?.disabled).toBe(true);
  });

  it('opens the owner his own full-screen browser on Take over, and again from Full screen', () => {
    TestBed.configureTestingModule({
      providers: [
        {
          provide: BrowserLivePort,
          useValue: { live: () => new Subject<LiveEvent>(), send: () => of(undefined) },
        },
      ],
    });
    const host = render('browser');
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    click(host, 'Take over');
    expect(host.querySelector('[role="dialog"]')?.getAttribute('aria-label')).toBe('Agent browser');
    expect(screen.enters).toBe(1);
    host.querySelector<HTMLButtonElement>('[aria-label="Exit full screen"]')?.click();
    (host as HTMLElement & { refresh: () => void }).refresh();
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(screen.exits).toBe(1);
    expect(calls).toEqual([]);
    context.set({ ...context(), browserPhase: 'taken_over' });
    (host as HTMLElement & { refresh: () => void }).refresh();
    click(host, 'Full screen');
    expect(host.querySelector('[role="dialog"]')).not.toBeNull();
    expect(screen.enters).toBe(2);
  });

  it('opens the full-screen window once a closed browser has been opened for the owner', () => {
    context.set({ ...context(), browserPhase: 'closed' });
    TestBed.configureTestingModule({
      providers: [
        {
          provide: BrowserLivePort,
          useValue: { live: () => new Subject<LiveEvent>(), send: () => of(undefined) },
        },
      ],
    });
    const host = render('browser');
    click(host, 'Open and take over');
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    context.set({ ...context(), browserPhase: 'taken_over' });
    (host as HTMLElement & { refresh: () => void }).refresh();
    expect(host.querySelector('[role="dialog"]')).not.toBeNull();
    expect(screen.enters).toBe(1);
  });

  it('puts the focus on Full screen when the takeover replaced the button that opened the window', () => {
    context.set({ ...context(), browserPhase: 'closed' });
    TestBed.configureTestingModule({
      providers: [
        {
          provide: BrowserLivePort,
          useValue: { live: () => new Subject<LiveEvent>(), send: () => of(undefined) },
        },
      ],
    });
    const host = render('browser', botId, true);
    const refresh = (host as HTMLElement & { refresh: () => void }).refresh;
    click(host, 'Open and take over');
    context.set({ ...context(), browserPhase: 'taken_over' });
    browserChanging.set(null);
    refresh();
    host.querySelector<HTMLButtonElement>('[aria-label="Exit full screen"]')?.click();
    refresh();
    const fullScreen = [...host.querySelectorAll('button')].find(
      (button) => button.textContent?.trim() === 'Full screen',
    );
    expect(document.activeElement).toBe(fullScreen);
  });

  it('releases the browser from its full-screen window, and closes the window', () => {
    context.set({ ...context(), browserPhase: 'taken_over' });
    TestBed.configureTestingModule({
      providers: [
        {
          provide: BrowserLivePort,
          useValue: { live: () => new Subject<LiveEvent>(), send: () => of(undefined) },
        },
      ],
    });
    const host = render('browser');
    click(host, 'Full screen');
    const dialog = host.querySelector<HTMLElement>('[role="dialog"]');
    const release = [...(dialog?.querySelectorAll('button') ?? [])].find(
      (button) => button.textContent?.trim() === 'Release',
    );
    release?.click();
    (host as HTMLElement & { refresh: () => void }).refresh();
    expect(calls).toEqual(['release']);
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    const settled = [...host.querySelectorAll('button')].find(
      (button) => button.textContent?.trim() === 'Take over',
    );
    expect(document.activeElement).toBe(settled);
  });

  it('waits for the release to land before it moves the focus', () => {
    holdRelease = true;
    context.set({ ...context(), browserPhase: 'taken_over' });
    TestBed.configureTestingModule({
      providers: [
        {
          provide: BrowserLivePort,
          useValue: { live: () => new Subject<LiveEvent>(), send: () => of(undefined) },
        },
      ],
    });
    const host = render('browser');
    const refresh = (host as HTMLElement & { refresh: () => void }).refresh;
    click(host, 'Full screen');
    const dialog = host.querySelector<HTMLElement>('[role="dialog"]');
    const release = [...(dialog?.querySelectorAll('button') ?? [])].find(
      (button) => button.textContent?.trim() === 'Release',
    );
    release?.click();
    refresh();
    const notYet = [...host.querySelectorAll('button')].find(
      (button) => button.textContent?.trim() === 'Full screen',
    );
    expect(notYet).toBeDefined();
    expect(document.activeElement).not.toBe(notYet);
    context.set({ ...context(), browserPhase: 'running' });
    browserChanging.set(null);
    refresh();
    const takeOver = [...host.querySelectorAll('button')].find(
      (button) => button.textContent?.trim() === 'Take over',
    );
    expect(document.activeElement).toBe(takeOver);
  });

  it('puts the focus back on the button that stands in for the one that opened the window', () => {
    context.set({ ...context(), browserPhase: 'taken_over' });
    TestBed.configureTestingModule({
      providers: [
        {
          provide: BrowserLivePort,
          useValue: { live: () => new Subject<LiveEvent>(), send: () => of(undefined) },
        },
      ],
    });
    const host = render('browser');
    const refresh = (host as HTMLElement & { refresh: () => void }).refresh;
    const fullScreen = [...host.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent?.trim() === 'Full screen',
    );
    fullScreen?.focus();
    fullScreen?.click();
    refresh();
    host.querySelector<HTMLButtonElement>('[aria-label="Exit full screen"]')?.click();
    refresh();
    expect(document.activeElement).toBe(fullScreen);
  });

  it('opens a closed browser at the typed address, taken over, and shows it opening', () => {
    context.set({ ...context(), browserPhase: 'closed' });
    const host = render('browser');
    expect(host.querySelector('fauve-browser-live')).toBeNull();
    const field = host.querySelector<HTMLInputElement>('input[aria-label="Address to open"]');
    if (field === null) {
      throw new Error('no address field');
    }
    field.value = 'https://example.com/';
    field.dispatchEvent(new Event('input'));
    click(host, 'Open and take over');
    expect(calls).toEqual(['open https://example.com/']);
    const pending = [...host.querySelectorAll('button')].find(
      (button) => button.textContent?.trim() === 'Opening…',
    );
    expect(pending?.disabled).toBe(true);
  });

  it('opens a closed browser at an address typed without a scheme, as an address bar does', () => {
    context.set({ ...context(), browserPhase: 'closed' });
    const host = render('browser');
    const field = host.querySelector<HTMLInputElement>('input[aria-label="Address to open"]');
    if (field === null) {
      throw new Error('no address field');
    }
    field.value = 'x.com';
    field.dispatchEvent(new Event('input'));
    expect(field.checkValidity()).toBe(true);
    click(host, 'Open and take over');
    expect(calls).toEqual(['open x.com']);
  });

  it('edits the second memory in place and keeps the first', () => {
    const host = render('memory');
    expect([...host.querySelectorAll('.cards p')].map((p) => p.textContent)).toEqual(['a', 'b']);
    click(host, 'Edit', 1);
    const field = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Edit memory"]')!;
    field.value = 'B';
    field.dispatchEvent(new Event('input'));
    click(host, 'Save');
    expect(calls).toEqual(['load bot', 'bot memory "a\\nB"']);
  });

  it('refreshes memories when an edit is cancelled after the context changed', () => {
    const host = render('memory');
    click(host, 'Edit', 0);
    memory = { text: 'a\nb\nc', updatedAt: '2026-11-13T11:05:00.000Z' };
    context.set({ ...context(), memory: 'a, b, c' });
    (host as HTMLElement & { refresh: () => void }).refresh();
    expect([...host.querySelectorAll('.cards p')].map((p) => p.textContent)).toEqual(['b']);
    click(host, 'Cancel');
    expect([...host.querySelectorAll('.cards p')].map((p) => p.textContent)).toEqual([
      'a',
      'b',
      'c',
    ]);
  });

  it('refreshes the visible memories after a chat turn reloads the context', () => {
    const host = render('memory');
    memory = { text: 'a\nb\nlearned in chat', updatedAt: '2026-11-13T11:00:00.000Z' };
    context.set({ ...context(), memory: 'a, b, learned in chat' });
    (host as HTMLElement & { refresh: () => void }).refresh();
    expect([...host.querySelectorAll('.cards p')].map((p) => p.textContent)).toEqual([
      'a',
      'b',
      'learned in chat',
    ]);
  });

  it('keeps the draft and its loaded version when context refreshes during an edit', () => {
    memory = { text: 'a\nb', updatedAt: '2026-11-13T11:00:00.000Z' };
    const host = render('memory');
    const save = vi.spyOn(TestBed.inject(ContextEditPort), 'saveMemory');
    click(host, 'Edit');
    const field = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Edit memory"]');
    if (field === null) {
      throw new Error('No memory editor');
    }
    field.value = 'my draft';
    field.dispatchEvent(new Event('input'));
    memory = { text: 'a\nb\nchanged by bot', updatedAt: '2026-11-13T11:01:00.000Z' };
    context.set({ ...context(), memory: 'a, b, changed by bot' });
    (host as HTMLElement & { refresh: () => void }).refresh();
    expect(field.value).toBe('my draft');
    click(host, 'Save');
    expect(save).toHaveBeenCalledWith(
      { kind: 'bot', botId },
      { text: 'my draft\nb', updatedAt: '2026-11-13T11:00:00.000Z' },
    );
  });

  it.each([
    [
      new GatewayRequestError('memory_changed', 'Memory changed since it was opened'),
      'The agent changed its memory meanwhile, so it was reloaded. Edit again.',
    ],
    [new Error('Gateway unavailable'), 'Gateway unavailable'],
  ])(
    'keeps a pending memory save failure visible across context refresh: %s',
    (failure, message) => {
      const host = render('memory');
      const reply = new Subject<MemoryText>();
      vi.spyOn(TestBed.inject(ContextEditPort), 'saveMemory').mockReturnValue(reply);
      click(host, 'Edit');
      click(host, 'Save');
      memory = { text: 'a\nb\nchanged by bot', updatedAt: '2026-11-13T11:01:00.000Z' };
      context.set({ ...context(), memory: 'a, b, changed by bot' });
      (host as HTMLElement & { refresh: () => void }).refresh();
      reply.error(failure);
      (host as HTMLElement & { refresh: () => void }).refresh();
      expect(host.querySelector('[role="alert"]')?.textContent).toContain(message);
    },
  );

  const memoryLists = (host: HTMLElement): [string | undefined, (string | undefined)[]][] =>
    [...host.querySelectorAll('.cards')].map((list) => [
      list.getAttribute('aria-label') ?? undefined,
      [...list.querySelectorAll('li')].map((row) =>
        (row.querySelector('p') ?? row).textContent?.trim(),
      ),
    ]);

  it('shows a fact the golem saved for every golem in its own Memory tab', () => {
    memory = { text: '', updatedAt: null };
    sharedMemory = { text: "The owner's cousin is Leo.", updatedAt: null };
    const host = render('memory');
    expect(memoryLists(host)).toEqual([
      ['Only this agent', [expect.stringContaining('Nothing here yet')]],
      ['Shared by every agent', ["The owner's cousin is Leo."]],
    ]);
    expect([...host.querySelectorAll('h3')].map((title) => title.textContent)).toEqual([
      'Only this agent',
      'Shared by every agent',
    ]);
    expect(host.textContent).not.toContain('No memory yet');
  });

  it('edits, adds and removes a shared fact from the Memory tab, and leaves its own alone', () => {
    sharedMemory = { text: 'c\nd', updatedAt: null };
    const host = render('memory');
    click(host, 'Edit', 2);
    const field = host.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="Edit shared memory"]',
    )!;
    expect(field.value).toBe('c');
    expect(host.querySelectorAll('textarea')).toHaveLength(1);
    field.value = 'C';
    field.dispatchEvent(new Event('input'));
    click(host, 'Save');
    click(host, 'Add shared memory');
    const added = host.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="New shared memory"]',
    )!;
    added.value = 'e';
    added.dispatchEvent(new Event('input'));
    click(host, 'Add');
    click(host, 'Remove', 3);
    expect(calls).toEqual([
      'load bot',
      'load shared',
      'shared memory "C\\nd"',
      'shared memory "C\\nd\\ne"',
      'shared memory "C\\ne"',
    ]);
    expect(memoryLists(host)).toEqual([
      ['Only this agent', ['a', 'b']],
      ['Shared by every agent', ['C', 'e']],
    ]);
  });

  it('shows a shared fact learned in chat, once an open edit of the shared list ends', () => {
    sharedMemory = { text: 'c', updatedAt: null };
    const host = render('memory');
    click(host, 'Edit', 2);
    sharedMemory = { text: 'c\nlearned in chat', updatedAt: '2026-11-13T11:05:00.000Z' };
    context.set({ ...context(), memory: '2 memories · 2 shared' });
    (host as HTMLElement & { refresh: () => void }).refresh();
    expect(host.querySelector('textarea[aria-label="Edit shared memory"]')).not.toBeNull();
    click(host, 'Cancel');
    expect(memoryLists(host)[1]).toEqual(['Shared by every agent', ['c', 'learned in chat']]);
  });

  it.each([
    ['its own', 0, 'Edit memory', 'bot'],
    ['the shared', 3, 'Edit shared memory', 'shared'],
  ])(
    'saves an edit in %s list on its own fact after one above it is removed',
    (_list, first, label, scope) => {
      memory = { text: 'a\nb\nc', updatedAt: null };
      sharedMemory = { text: 'd\ne\nf', updatedAt: null };
      const host = render('memory');
      click(host, 'Edit', first + 1);
      const field = (): HTMLTextAreaElement =>
        host.querySelector<HTMLTextAreaElement>(`textarea[aria-label="${label}"]`)!;
      field().value = 'fixed';
      field().dispatchEvent(new Event('input'));
      click(host, 'Remove', first);
      expect(field().value).toBe('fixed');
      click(host, 'Save');
      const last = scope === 'bot' ? 'c' : 'f';
      expect(calls.at(-1)).toBe(`${scope} memory "fixed\\n${last}"`);
    },
  );

  it('offers an edit as a new fact when the fact it was for is gone', () => {
    sharedMemory = { text: 'c\nd', updatedAt: null };
    const host = render('memory');
    click(host, 'Edit', 3);
    vi.spyOn(TestBed.inject(ContextEditPort), 'saveMemory').mockReturnValueOnce(
      throwError(() => new GatewayRequestError('memory_changed', 'changed')),
    );
    sharedMemory = { text: 'c\ne', updatedAt: '2026-11-13T11:05:00.000Z' };
    click(host, 'Remove', 2);
    const field = host.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="New shared memory"]',
    )!;
    expect(field.value).toBe('d');
    click(host, 'Add');
    expect(calls.at(-1)).toBe('shared memory "c\\ne\\nd"');
  });

  it("leaves an open shared edit alone when a save of the golem's own memory conflicts", () => {
    sharedMemory = { text: 'c\nd\ne', updatedAt: '2026-11-13T11:00:00.000Z' };
    const host = render('memory');
    click(host, 'Edit', 3);
    const save = vi
      .spyOn(TestBed.inject(ContextEditPort), 'saveMemory')
      .mockReturnValueOnce(throwError(() => new GatewayRequestError('memory_changed', 'changed')));
    sharedMemory = { text: 'd\ne', updatedAt: '2026-11-13T11:05:00.000Z' };
    click(host, 'Remove', 0);
    const field = host.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="Edit shared memory"]',
    )!;
    field.value = 'd fixed';
    field.dispatchEvent(new Event('input'));
    click(host, 'Save');
    expect(save).toHaveBeenLastCalledWith(
      { kind: 'shared' },
      { text: 'c\nd fixed\ne', updatedAt: '2026-11-13T11:00:00.000Z' },
    );
  });

  it('keeps a shared save failure visible when the context refreshes meanwhile', () => {
    sharedMemory = { text: 'c', updatedAt: null };
    const host = render('memory');
    const reply = new Subject<MemoryText>();
    vi.spyOn(TestBed.inject(ContextEditPort), 'saveMemory').mockReturnValue(reply);
    click(host, 'Remove', 2);
    context.set({ ...context(), memory: '2 memories · 2 shared' });
    (host as HTMLElement & { refresh: () => void }).refresh();
    reply.error(new Error('Gateway unavailable'));
    (host as HTMLElement & { refresh: () => void }).refresh();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Gateway unavailable');
  });

  it('names the fact and the list on each Edit and Remove button', () => {
    memory = { text: 'a', updatedAt: null };
    sharedMemory = { text: 'c', updatedAt: null };
    const names = [...render('memory').querySelectorAll('.cards button')].map((button) =>
      button.getAttribute('aria-label'),
    );
    expect(names).toEqual([
      'Edit memory: a',
      'Remove memory: a',
      'Edit shared memory: c',
      'Remove shared memory: c',
    ]);
  });

  it('says nothing about memory until it is read', () => {
    const slow = new Subject<MemoryText>();
    vi.spyOn(TestBed.inject(ContextEditPort), 'memory').mockReturnValue(slow);
    const host = render('memory');
    expect(host.textContent).not.toContain('No memory yet');
    slow.next({ text: '', updatedAt: null });
    slow.complete();
    (host as HTMLElement & { refresh: () => void }).refresh();
    expect(host.textContent).toContain('No memory yet');
  });

  it('opens and edits the shared memory every bot reads, from Settings', () => {
    const host = render('sharedMemory', null);
    expect(host.querySelector('h2')?.textContent).toBe('Shared memory');
    click(host, 'Remove', 0);
    expect(calls).toEqual(['load shared', 'shared memory "b"']);
  });

  it.each(['resolve', 'conflict'])(
    'loads another bot while a memory save is pending and drops its %s',
    (outcome) => {
      const fixture = TestBed.createComponent(ContextDetail);
      fixture.componentRef.setInput('kind', 'memory');
      fixture.componentRef.setInput('botId', botId);
      fixture.detectChanges();
      const host: HTMLElement = fixture.nativeElement;
      (host as HTMLElement & { refresh: () => void }).refresh = () => fixture.detectChanges();
      const reply = new Subject<MemoryText>();
      vi.spyOn(TestBed.inject(ContextEditPort), 'saveMemory').mockReturnValue(reply);
      click(host, 'Edit');
      click(host, 'Save');
      memory = { text: 'Only the second bot', updatedAt: '2026-11-13T11:01:00.000Z' };
      fixture.componentRef.setInput('botId', '11111111-2222-4333-8444-555555555555');
      context.set({ ...context(), memory: 'Only the second bot' });
      fixture.detectChanges();
      expect([...host.querySelectorAll('.cards p')].map((p) => p.textContent)).toEqual([
        'Only the second bot',
      ]);
      if (outcome === 'resolve') {
        reply.next({ text: 'The first bot saved', updatedAt: '2026-11-13T11:02:00.000Z' });
        reply.complete();
      } else {
        reply.error(new GatewayRequestError('memory_changed', 'The first bot changed'));
      }
      fixture.detectChanges();
      expect([...host.querySelectorAll('.cards p')].map((p) => p.textContent)).toEqual([
        'Only the second bot',
      ]);
    },
  );

  it("turns a bot's skill off, and leaves editing the library to the server", () => {
    const host = render('skills');
    const toggle = host.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(toggle.checked).toBe(true);
    toggle.checked = false;
    toggle.dispatchEvent(new Event('change'));
    expect(calls).toEqual(['off greet']);
    const labels = [...host.querySelectorAll('button')].map((b) => b.textContent?.trim());
    expect(labels).not.toContain('New skill');
    expect(labels).not.toContain('Delete for all agents');
    expect(host.querySelector('.back')?.getAttribute('aria-label')).toBe('Back to the agent panel');
  });

  it('opens a skill in a dialog, then edits and deletes it', () => {
    const host = render('skills');
    const openLearned = (): void => {
      host.querySelectorAll<HTMLButtonElement>('.skill-open')[1]?.click();
      (host as HTMLElement & { refresh: () => void }).refresh();
    };

    openLearned();
    const shown = host.querySelector('.skill-dialog');
    expect(shown?.textContent).toContain('No emoji');
    expect(shown?.textContent).toContain('Never use emoji.');

    click(host, 'Edit');
    const body = host.querySelector<HTMLTextAreaElement>('.skill-dialog textarea');
    expect(body?.value).toBe('Never use emoji.');
    expect(document.activeElement).toBe(body);
    body!.value = 'No emoji at all.';
    body!.dispatchEvent(new Event('input'));
    click(host, 'Save skill');
    expect(calls).toEqual(['save nimbus__no_emoji "No emoji at all."']);
    expect(host.querySelector('.skill-dialog')).toBeNull();

    openLearned();
    click(host, 'Delete');
    const dialog = host.querySelector('[role="alertdialog"]');
    expect(dialog?.textContent).toContain('Delete skill No emoji?');
    expect(document.activeElement?.textContent?.trim()).toBe('Cancel');
    click(host, 'Cancel');
    expect(host.querySelector('[role="alertdialog"]')).toBeNull();
    expect(calls).toEqual(['save nimbus__no_emoji "No emoji at all."']);
    click(host, 'Delete');
    click(host, 'Delete skill');
    expect(calls).toEqual(['save nimbus__no_emoji "No emoji at all."', 'delete nimbus__no_emoji']);
    expect(host.querySelector('.skill-dialog')).toBeNull();
    expect(host.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it('drops an open skill edit and delete question when another bot opens', () => {
    const fixture = TestBed.createComponent(ContextDetail);
    fixture.componentRef.setInput('kind', 'skills');
    fixture.componentRef.setInput('botId', botId);
    fixture.detectChanges();
    const host: HTMLElement = fixture.nativeElement;
    const press = (label: string): void => {
      [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === label)?.click();
      fixture.detectChanges();
    };
    const openLearned = (): void => {
      host.querySelectorAll<HTMLButtonElement>('.skill-open')[1]?.click();
      fixture.detectChanges();
    };
    const other = '00000000-0000-4000-8000-000000000002';
    openLearned();
    press('Delete');
    expect(host.querySelector('[role="alertdialog"]')).not.toBeNull();
    fixture.componentRef.setInput('botId', other);
    fixture.detectChanges();
    expect(host.querySelector('[role="alertdialog"]')).toBeNull();
    expect(host.querySelector('.skill-dialog')).toBeNull();
    fixture.componentRef.setInput('botId', botId);
    fixture.detectChanges();
    openLearned();
    press('Edit');
    expect(host.querySelector('textarea')).not.toBeNull();
    fixture.componentRef.setInput('botId', other);
    fixture.detectChanges();
    expect(host.querySelector('textarea')).toBeNull();
  });

  it('puts the caret in the name of a new skill', () => {
    const host = render('skills', null);
    click(host, 'New skill');
    expect(document.activeElement).toBe(host.querySelector('input[placeholder="lowercase_name"]'));
  });

  it('closes the delete question with Escape, keeping the skill', () => {
    const host = render('skills', null);
    host.querySelector<HTMLButtonElement>('.skill-open')?.click();
    (host as HTMLElement & { refresh: () => void }).refresh();
    click(host, 'Delete for all agents');
    host
      .querySelector('[role="alertdialog"]')
      ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    (host as HTMLElement & { refresh: () => void }).refresh();
    expect(host.querySelector('[role="alertdialog"]')).toBeNull();
    expect(calls).toEqual([]);
  });

  it('brings a skill opened from the chat into view and focus', async () => {
    const fixture = TestBed.createComponent(ContextDetail);
    fixture.componentRef.setInput('kind', 'skills');
    fixture.componentRef.setInput('botId', botId);
    fixture.componentRef.setInput('focusSkill', 'nimbus__no_emoji');
    fixture.detectChanges();
    await fixture.whenStable();
    const dialog = (fixture.nativeElement as HTMLElement).querySelector('.skill-dialog');
    expect(dialog?.textContent).toContain('No emoji');
    expect(document.activeElement?.classList.contains('close')).toBe(true);
  });

  it("lists only the golem's own skills, and folds the rest of the library away", () => {
    const host = render('skills');
    const own = [...host.querySelectorAll('.cards.skill-list > li .skill-open strong')]
      .filter((strong) => !strong.closest('details'))
      .map((strong) => strong.textContent);
    expect(own).toEqual(['Greet', 'No emoji']);
    const folded = host.querySelector('details.library');
    expect(folded?.hasAttribute('open')).toBe(false);
    expect(folded?.querySelector('summary')?.textContent).toContain(
      'Other skills in the library (1)',
    );
    expect(folded?.textContent).toContain('Dates');
  });

  it('keeps a toggled skill, and its focused checkbox, where it was', () => {
    const host = render('skills');
    const toggle = host.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    toggle.focus();
    toggle.checked = false;
    toggle.dispatchEvent(new Event('change'));
    (host as HTMLElement & { refresh: () => void }).refresh();
    const first = host.querySelector<HTMLInputElement>('input[type="checkbox"]');
    expect(first).toBe(toggle);
    expect(first?.closest('details')).toBeNull();
    expect(document.activeElement).toBe(toggle);
  });

  it('says how often each skill was used, in the list and in its dialog', () => {
    const host = render('skills');
    const cards = [...host.querySelectorAll('.cards.skill-list li')].map(
      (li) => li.querySelector('.skill-usage')?.textContent?.trim() ?? '',
    );
    expect(cards[0]).toMatch(/^Used once across all agents · last \S/);
    expect(cards[1]).toMatch(/^Used 4 times across all agents · last \S/);
    expect(cards[2]).toBe('Not used yet');
    host.querySelectorAll<HTMLButtonElement>('.skill-open')[1]?.click();
    (host as HTMLElement & { refresh: () => void }).refresh();
    expect(host.querySelector('.skill-dialog .skill-usage')?.textContent?.trim()).toMatch(
      /^Used 4 times across all agents · last \S/,
    );
  });

  it('drops "across all golems" in the server library, where the count is plainly everyone\'s', () => {
    const host = render('skills', null);
    const usage = host.querySelector('.skill-usage')?.textContent?.trim();
    expect(usage).toMatch(/^Used once · last \S/);
  });

  it('marks a skill a bot learned on its own', () => {
    const host = render('skills');
    const cards = [...host.querySelectorAll('.cards.skill-list li')].map(
      (li) => li.textContent ?? '',
    );
    expect(cards[0]).not.toContain('Learned by');
    expect(cards[1]).toContain('No emoji');
    expect(cards[1]).toContain('Learned by Nimbus');
    expect(
      [...host.querySelectorAll('.cards.skill-list li')][1]?.querySelector('fauve-bot-avatar'),
    ).not.toBeNull();
  });

  it('turns a skill on for all golems from its dialog, and marks it in the golem list', () => {
    const host = render('skills');
    const refresh = (): void => (host as HTMLElement & { refresh: () => void }).refresh();
    const rowFor = (label: string): Element | undefined =>
      [...host.querySelectorAll('.cards.skill-list li')].find(
        (li) => li.querySelector('.skill-open strong')?.textContent === label,
      );
    expect(rowFor('Dates')?.closest('details')).not.toBeNull();
    expect(host.querySelector('.global-tag')).toBeNull();

    [...host.querySelectorAll<HTMLButtonElement>('.skill-open')]
      .find((button) => button.querySelector('strong')?.textContent === 'Dates')
      ?.click();
    refresh();
    const global = host.querySelector<HTMLInputElement>('.skill-dialog .global-toggle input')!;
    expect(global.closest('label')?.textContent?.trim()).toBe('All agents');
    expect(global.checked).toBe(false);
    global.checked = true;
    global.dispatchEvent(new Event('change'));
    refresh();

    expect(calls).toEqual(['global zephyr__dates']);
    const dialog = host.querySelector('.skill-dialog');
    expect(dialog?.textContent).toContain('On for every agent, including agents created later.');
    expect(
      host.querySelector<HTMLInputElement>('.skill-dialog .global-toggle input')?.checked,
    ).toBe(true);
    const own = [...host.querySelectorAll<HTMLInputElement>('.skill-dialog .toggle input')].find(
      (input) => input.closest('label')?.textContent?.trim() === 'On for this agent',
    );
    expect(own?.checked).toBe(true);
    expect(own?.disabled).toBe(true);

    const row = rowFor('Dates');
    expect(row?.querySelector('.global-tag')?.textContent).toBe('All agents');
    const rowToggle = row?.querySelector<HTMLInputElement>('input[type="checkbox"]');
    expect(rowToggle?.checked).toBe(true);
    expect(rowToggle?.disabled).toBe(true);

    const again = host.querySelector<HTMLInputElement>('.skill-dialog .global-toggle input')!;
    again.checked = false;
    again.dispatchEvent(new Event('change'));
    refresh();
    expect(calls).toEqual(['global zephyr__dates', 'not global zephyr__dates']);
    expect(rowFor('Dates')?.querySelector('.global-tag')).toBeNull();
    expect(rowFor('Dates')?.querySelector<HTMLInputElement>('input')?.disabled).toBe(false);
  });

  it('offers the All golems switch in the server library too', () => {
    globalSkills = ['greet'];
    const host = render('skills', null);
    expect(host.querySelector('.cards.skill-list li .global-tag')?.textContent).toBe('All agents');
    host.querySelector<HTMLButtonElement>('.skill-open')?.click();
    (host as HTMLElement & { refresh: () => void }).refresh();
    const global = host.querySelector<HTMLInputElement>('.skill-dialog .global-toggle input')!;
    expect(global.checked).toBe(true);
    global.checked = false;
    global.dispatchEvent(new Event('change'));
    expect(calls).toEqual(['not global greet']);
  });

  it('edits the skill library from Settings and blocks a new skill that takes an existing name', () => {
    const host = render('skills', null);
    expect(host.querySelector('input[type="checkbox"]')).toBeNull();
    expect(host.querySelector('.back')?.getAttribute('aria-label')).toBe('Back to server settings');
    click(host, 'New skill');
    const name = host.querySelector<HTMLInputElement>('input[placeholder="lowercase_name"]')!;
    expect(name.readOnly).toBe(false);
    name.value = 'greet';
    name.dispatchEvent(new Event('input'));
    (host as HTMLElement & { refresh: () => void }).refresh();
    expect(host.textContent).toContain('A skill with this name exists');
    const save = [...host.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === 'Save skill',
    )!;
    expect(save.disabled).toBe(true);
  });

  it('blocks saving instructions over the limit and says how long they are', () => {
    const host = render('skills', null);
    host.querySelector<HTMLButtonElement>('.skill-open')?.click();
    (host as HTMLElement & { refresh: () => void }).refresh();
    click(host, 'Edit');
    const body = host.querySelector<HTMLTextAreaElement>('.skill-dialog textarea')!;
    body.value = 'x'.repeat(4001);
    body.dispatchEvent(new Event('input'));
    (host as HTMLElement & { refresh: () => void }).refresh();
    expect(host.textContent).toContain('Instructions are 4001 characters; the limit is 4000.');
    const save = [...host.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === 'Save skill',
    )!;
    expect(save.disabled).toBe(true);
    click(host, 'Save skill');
    expect(calls).toEqual([]);
  });

  it("lists, adds, and removes a bot's MCP servers, and blocks a name with a space", () => {
    const host = render('mcp');
    expect(host.querySelector('h2')?.textContent).toBe('MCP servers');
    expect(host.querySelector('.cards code')?.textContent).toBe('uvx mcp-server-fetch');
    const type = (selector: string, value: string): void => {
      const field = host.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)!;
      field.value = value;
      field.dispatchEvent(new Event('input'));
      (host as HTMLElement & { refresh: () => void }).refresh();
    };
    const add = (): HTMLButtonElement =>
      [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Add server')!;
    type('input[placeholder="fetch"]', 'two words');
    type('input[placeholder="uvx"]', 'npx');
    expect(add().disabled).toBe(true);
    type('input[placeholder="fetch"]', 'files');
    type('.card textarea', '-y\n\n @modelcontextprotocol/server-filesystem \n');
    expect(add().disabled).toBe(false);
    click(host, 'Add server');
    expect(host.querySelector<HTMLInputElement>('input[placeholder="fetch"]')!.value).toBe('');
    click(host, 'Remove');
    expect(calls).toEqual([
      'add {"name":"files","command":"npx","args":["-y","@modelcontextprotocol/server-filesystem"]}',
      'remove fetch',
    ]);
  });

  it('edits an approved command and accepts only vault references, one per variable', () => {
    const host = render('mcp');
    const refresh = () => (host as HTMLElement & { refresh: () => void }).refresh();
    click(host, 'Edit server');
    const field = host.querySelector<HTMLTextAreaElement>('[data-mcp-env]')!;
    const set = (value: string) => {
      field.value = value;
      field.dispatchEvent(new Event('input'));
      refresh();
    };
    const replace = () =>
      [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Replace server')!;
    set('API_KEY=plain-text');
    expect(replace().disabled).toBe(true);
    expect(field.getAttribute('aria-invalid')).toBe('true');
    const bindings = 'API_KEY={{secrets.KEY}}\nTOKEN={{secrets.OTHER}}';
    set(bindings);
    expect(replace().disabled).toBe(false);
    click(host, 'Replace server');
    expect(calls.map((call) => JSON.parse(call.slice(4)))).toEqual([
      {
        name: 'fetch',
        command: 'uvx',
        args: ['mcp-server-fetch'],
        env: [
          { name: 'API_KEY', value: '{{secrets.KEY}}' },
          { name: 'TOKEN', value: '{{secrets.OTHER}}' },
        ],
      },
    ]);
    expect(field.value).toBe('');
    click(host, 'Edit server');
    expect(field.value).toBe(bindings);
  });

  it('turns a server MCP server off for this bot, and lists none when the server has none', () => {
    shared = [{ name: 'mail', enabled: true }];
    const host = render('mcp');
    expect(host.querySelector('h3')?.textContent).toBe('Server MCP servers');
    const toggle = host.querySelector<HTMLInputElement>(
      'input[aria-label="Use mail in this agent"]',
    )!;
    expect(toggle.checked).toBe(true);
    toggle.checked = false;
    toggle.dispatchEvent(new Event('change'));
    expect(calls).toEqual(['skip mail']);
    shared = [];
    expect(render('mcp').querySelector('h3')).toBeNull();
  });

  it('edits the server-wide MCP servers from Settings, with no bot', () => {
    servers = [];
    const host = render('mcp', null);
    expect(host.querySelector('.cards .empty')?.textContent?.trim()).toBe(
      'No server MCP servers yet. Every agent gets the ones added here.',
    );
    expect(host.querySelector('h3')).toBeNull();
    const type = (selector: string, value: string): void => {
      const field = host.querySelector<HTMLInputElement>(selector)!;
      field.value = value;
      field.dispatchEvent(new Event('input'));
      (host as HTMLElement & { refresh: () => void }).refresh();
    };
    type('input[placeholder="fetch"]', 'mail');
    type('input[placeholder="uvx"]', 'uvx');
    click(host, 'Add server');
    expect(calls).toEqual([
      'load shared servers',
      'load connectors',
      'add shared {"name":"mail","command":"uvx","args":[]}',
      'load shared servers',
    ]);
  });

  it('turns Apple apps on from the connectors card and shows what macOS answered', () => {
    servers = [];
    const host = render('mcp', null);
    expect(host.querySelector('fauve-connectors-card')).not.toBeNull();
    expect(host.querySelector('fauve-apple-apps-card')).toBeNull();
    const toggle = host.querySelector<HTMLInputElement>(
      'input[aria-label="Use Apple apps for every agent"]',
    )!;
    toggle.checked = true;
    toggle.dispatchEvent(new Event('change'));
    (host as HTMLElement & { refresh: () => void }).refresh();
    expect(calls).toContain('connector apple-apps on');
    expect(host.querySelector('fauve-apple-apps-card')).not.toBeNull();
    click(host, 'Ask macOS for access');
    expect(calls).toContain('ask macOS');
    const text = host.textContent?.replace(/\s+/g, ' ') ?? '';
    expect(text).toContain('1 of 2 apps allowed');
    expect(host.querySelector('[data-access="denied"]')?.textContent).toMatch(/Messages\s*Refused/);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Automation');
  });

  it('switches Ask before each tool at once, shows it saving, and moves it back on a refusal', () => {
    const host = render('mcp');
    const refresh = () => (host as HTMLElement & { refresh: () => void }).refresh();
    const ask = () =>
      host.querySelector<HTMLInputElement>('input[aria-label="Ask before each tool for fetch"]')!;
    const toggle = (on: boolean): void => {
      ask().checked = on;
      ask().dispatchEvent(new Event('change'));
      refresh();
    };
    expect(ask().getAttribute('role')).toBe('switch');
    expect(ask().checked).toBe(false);
    heldFlag = new Subject<undefined>();
    toggle(true);
    expect(ask().checked).toBe(true);
    expect(host.querySelector('.cards [role="status"]')?.textContent?.trim()).toBe('Saving…');
    expect(ask().disabled).toBe(true);
    heldFlag.complete();
    refresh();
    expect(host.querySelector('.cards [role="status"]')).toBeNull();
    expect(ask().checked).toBe(true);
    expect(ask().disabled).toBe(false);

    heldFlag = new Subject<undefined>();
    toggle(false);
    heldFlag.error(new Error('Gateway refused the change'));
    refresh();
    expect(ask().checked).toBe(true);
    expect(host.querySelector('.cards [role="status"]')).toBeNull();
    expect(host.textContent).toContain('Gateway refused the change');
    expect(calls).toEqual(['ask fetch on', 'ask fetch off']);
  });

  it('adds a remote server with a header, and lists its URL and header name only', () => {
    const host = render('mcp');
    const refresh = () => (host as HTMLElement & { refresh: () => void }).refresh();
    const type = (selector: string, value: string): void => {
      const field = host.querySelector<HTMLInputElement>(selector)!;
      field.value = value;
      field.dispatchEvent(new Event('input'));
      refresh();
    };
    host.querySelector<HTMLButtonElement>('button[aria-label="Transport"]')!.click();
    refresh();
    [...host.querySelectorAll<HTMLElement>('[role="option"]')][1]!.click();
    refresh();
    expect(host.querySelector('input[placeholder="uvx"]')).toBeNull();
    type('input[placeholder="fetch"]', 'executor');
    type('input[type="url"]', 'ftp://executor.sh/mcp');
    const add = (): HTMLButtonElement =>
      [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Add server')!;
    expect(add().disabled).toBe(true);
    type('input[type="url"]', 'https://executor.sh/mcp');
    type('input[placeholder="Authorization"]', 'Authorization');
    type('input[type="password"]', 'Bearer k1');
    click(host, 'Add server');
    expect(calls).toEqual([
      'add {"name":"executor","type":"http","url":"https://executor.sh/mcp","headers":[{"name":"Authorization","value":"Bearer k1"}]}',
    ]);
    expect(host.querySelector<HTMLInputElement>('input[type="password"]')!.value).toBe('');
    const card = [...host.querySelectorAll('.cards li')].at(-1)!;
    expect([...card.querySelectorAll('.quiet')].map((p) => p.textContent?.trim())).toEqual([
      'HTTP https://executor.sh/mcp',
      'Headers: Authorization',
    ]);
    expect(host.textContent).not.toContain('Bearer k1');
  });

  it('adds a remote server with an OAuth client, and shows its id but never its secret', () => {
    const host = render('mcp');
    const refresh = () => (host as HTMLElement & { refresh: () => void }).refresh();
    const type = (selector: string, value: string): void => {
      const field = host.querySelector<HTMLInputElement>(selector)!;
      field.value = value;
      field.dispatchEvent(new Event('input'));
      refresh();
    };
    host.querySelector<HTMLButtonElement>('button[aria-label="Transport"]')!.click();
    refresh();
    [...host.querySelectorAll<HTMLElement>('[role="option"]')][1]!.click();
    refresh();
    type('input[placeholder="fetch"]', 'gmail');
    type('input[type="url"]', 'https://gmailmcp.googleapis.com/mcp/v1');
    const fill = (label: string, value: string): void => {
      const input = [...host.querySelectorAll('label')]
        .find((entry) => entry.textContent?.trim().startsWith(label))!
        .querySelector('input')!;
      input.value = value;
      input.dispatchEvent(new Event('input'));
      refresh();
    };
    fill('OAuth client ID', 'cid.apps.googleusercontent.com');
    fill('OAuth client secret', 'GOCSPX-shh');
    fill('OAuth scopes', ' https://a   https://b ');
    click(host, 'Add server');
    expect(calls).toEqual([
      'add {"name":"gmail","type":"http","url":"https://gmailmcp.googleapis.com/mcp/v1","headers":[],"oauthClient":{"clientId":"cid.apps.googleusercontent.com","clientSecret":"GOCSPX-shh","scope":"https://a https://b"}}',
    ]);
    const card = [...host.querySelectorAll('.cards li')].at(-1)!;
    expect(
      [...card.querySelectorAll('.quiet')].map((p) => p.textContent?.replace(/\s+/g, ' ').trim()),
    ).toEqual([
      'HTTP https://gmailmcp.googleapis.com/mcp/v1',
      'OAuth client: cid.apps.googleusercontent.com, secret set',
    ]);
    expect(host.textContent).not.toContain('GOCSPX');
  });

  it('signs in to a remote server with a device code, then waits for the gateway to hold it', () => {
    vi.useFakeTimers();
    const opened = vi.spyOn(window, 'open').mockReturnValue(null);
    try {
      servers = [
        {
          name: 'executor',
          type: 'http',
          url: 'https://executor.sh/mcp',
          headerNames: [],
          oauthClient: null,
          signedIn: false,
          signInError: null,
        },
      ];
      const host = render('mcp');
      const refresh = () => (host as HTMLElement & { refresh: () => void }).refresh();
      host.querySelector<HTMLButtonElement>('button[aria-label="Sign in to executor"]')!.click();
      refresh();
      expect(calls).toEqual(['sign in executor']);
      expect(opened).toHaveBeenCalledWith('https://signin.example/activate', '_blank', 'noopener');
      expect(host.querySelector('[role="status"]')?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
        'Enter the code ABCD-EFGH on the sign-in page. Open it again',
      );
      servers = servers.map((entry) => ({ ...entry, signedIn: true }));
      vi.advanceTimersByTime(3000);
      vi.advanceTimersByTime(3000);
      refresh();
      expect(host.querySelector('[role="status"]')).toBeNull();
      expect(host.textContent).toContain('Signed in');
      click(host, 'Sign out');
      expect(calls).toEqual(['sign in executor', 'sign out executor']);
      expect(host.querySelector('button[aria-label="Sign in to executor"]')).not.toBeNull();
    } finally {
      opened.mockRestore();
      vi.useRealTimers();
    }
  });

  it('stops waiting and says why when the gateway reports the sign-in failed', () => {
    vi.useFakeTimers();
    const opened = vi.spyOn(window, 'open').mockReturnValue(null);
    try {
      const failed = {
        name: 'executor',
        type: 'http' as const,
        url: 'https://executor.sh/mcp',
        headerNames: [],
        oauthClient: null,
        signedIn: false,
        signInError: "The sign-in was refused on the server's page.",
      };
      servers = [failed];
      const host = render('mcp');
      const refresh = () => (host as HTMLElement & { refresh: () => void }).refresh();
      expect(host.querySelector('[role="alert"]')?.textContent).toContain('refused');
      servers = [{ ...failed, signInError: null }];
      host.querySelector<HTMLButtonElement>('button[aria-label="Sign in to executor"]')!.click();
      refresh();
      expect(host.querySelector('[role="alert"]')).toBeNull();
      expect(host.querySelector('[role="status"]')?.textContent).toContain('ABCD-EFGH');
      servers = [failed];
      vi.advanceTimersByTime(3000);
      vi.advanceTimersByTime(3000);
      refresh();
      expect(host.querySelector('[role="status"]')).toBeNull();
      expect(host.querySelector('[role="alert"]')?.textContent).toContain('refused');
      expect(host.querySelector('button[aria-label="Sign in to executor"]')).not.toBeNull();
    } finally {
      opened.mockRestore();
      vi.useRealTimers();
    }
  });

  it('shows the reason the gateway recorded when it refused a returned browser sign-in', () => {
    vi.useFakeTimers();
    const opened = vi.spyOn(window, 'open').mockReturnValue(null);
    try {
      const executor = {
        name: 'executor',
        type: 'http' as const,
        url: 'https://executor.sh/mcp',
        headerNames: [],
        oauthClient: null,
        signedIn: false,
        signInError: null,
      };
      servers = [executor];
      const start = new Subject<McpSignInStart>();
      heldStart = start;
      const back = new Subject<boolean>();
      finish = back;
      const host = render('mcp');
      const refresh = () => (host as HTMLElement & { refresh: () => void }).refresh();
      host.querySelector<HTMLButtonElement>('button[aria-label="Sign in to executor"]')!.click();
      start.next({ mode: 'browser', authorizationUrl: 'https://signin.example/a?state=s1' });
      servers = [{ ...executor, signInError: "The sign-in was refused on the server's page." }];
      back.error(
        new GatewayRequestError('sign_in_failed', 'Sign-in failed: the server did not finish it'),
      );
      vi.advanceTimersByTime(3000);
      refresh();
      expect(host.querySelector('[role="status"]')).toBeNull();
      expect(host.textContent).not.toContain('did not finish it');
      expect(host.querySelector('[role="alert"]')?.textContent).toContain('refused');
    } finally {
      opened.mockRestore();
      vi.useRealTimers();
    }
  });

  it('ends a browser sign-in at once when its page carries no state', () => {
    const opened = vi.spyOn(window, 'open').mockReturnValue(null);
    try {
      servers = [
        {
          name: 'executor',
          type: 'http',
          url: 'https://executor.sh/mcp',
          headerNames: [],
          oauthClient: null,
          signedIn: false,
          signInError: null,
        },
      ];
      heldStart = new Subject<McpSignInStart>();
      const start = heldStart;
      const host = render('mcp');
      host.querySelector<HTMLButtonElement>('button[aria-label="Sign in to executor"]')!.click();
      start.next({ mode: 'browser', authorizationUrl: 'https://signin.example/a' });
      (host as HTMLElement & { refresh: () => void }).refresh();
      expect(finishStates).toEqual([]);
      expect(host.querySelector('[role="status"]')).toBeNull();
      expect(host.querySelector('[role="alert"]')).not.toBeNull();
    } finally {
      opened.mockRestore();
    }
  });

  it('stops a browser sign-in whose return to this client failed, and says so', () => {
    vi.useFakeTimers();
    const opened = vi.spyOn(window, 'open').mockReturnValue(null);
    try {
      servers = [
        {
          name: 'executor',
          type: 'http',
          url: 'https://executor.sh/mcp',
          headerNames: [],
          oauthClient: null,
          signedIn: false,
          signInError: null,
        },
      ];
      const start = new Subject<McpSignInStart>();
      heldStart = start;
      const back = new Subject<boolean>();
      finish = back;
      const host = render('mcp');
      const refresh = () => (host as HTMLElement & { refresh: () => void }).refresh();
      host.querySelector<HTMLButtonElement>('button[aria-label="Sign in to executor"]')!.click();
      start.next({ mode: 'browser', authorizationUrl: 'https://signin.example/a?state=s1' });
      refresh();
      expect(finishStates).toEqual(['s1']);
      expect(host.querySelector('[role="status"]')).not.toBeNull();
      back.error(new Error('The sign-in took too long'));
      refresh();
      expect(host.querySelector('[role="status"]')).toBeNull();
      expect(host.textContent).toContain('The sign-in took too long');
      const again = new Subject<boolean>();
      finish = again;
      const restart = new Subject<McpSignInStart>();
      heldStart = restart;
      host.querySelector<HTMLButtonElement>('button[aria-label="Sign in to executor"]')!.click();
      restart.next({ mode: 'browser', authorizationUrl: 'https://signin.example/a?state=s2' });
      expect(again.observed).toBe(true);
      heldStart = new Subject<McpSignInStart>();
      refresh();
      host.querySelector<HTMLButtonElement>('button[aria-label="Sign in to executor"]')!.click();
      expect(again.observed).toBe(false);
    } finally {
      opened.mockRestore();
      vi.useRealTimers();
    }
  });

  it('keeps a save made during a sign-in, and stops the sign-in when another bot opens', () => {
    vi.useFakeTimers();
    const opened = vi.spyOn(window, 'open').mockReturnValue(null);
    try {
      servers = [
        {
          name: 'executor',
          type: 'http',
          url: 'https://executor.sh/mcp',
          headerNames: [],
          oauthClient: null,
          signedIn: false,
          signInError: null,
        },
      ];
      const fixture = TestBed.createComponent(ContextDetail);
      fixture.componentRef.setInput('kind', 'mcp');
      fixture.componentRef.setInput('botId', botId);
      fixture.detectChanges();
      const host: HTMLElement = fixture.nativeElement;
      host.querySelector<HTMLButtonElement>('button[aria-label="Sign in to executor"]')!.click();
      fixture.detectChanges();
      const type = (selector: string, value: string): void => {
        const field = host.querySelector<HTMLInputElement>(selector)!;
        field.value = value;
        field.dispatchEvent(new Event('input'));
        fixture.detectChanges();
      };
      type('input[placeholder="fetch"]', 'files');
      type('input[placeholder="uvx"]', 'npx');
      const save = new Subject<undefined>();
      heldSave = save;
      [...host.querySelectorAll('button')]
        .find((b) => b.textContent?.trim() === 'Add server')!
        .click();
      vi.advanceTimersByTime(3000);
      save.complete();
      fixture.detectChanges();
      expect(host.querySelector<HTMLInputElement>('input[placeholder="fetch"]')!.value).toBe('');
      expect(host.querySelector('[role="status"]')).not.toBeNull();
      fixture.componentRef.setInput('botId', '00000000-0000-4000-8000-000000000002');
      fixture.detectChanges();
      expect(host.querySelector('[role="status"]')).toBeNull();
    } finally {
      opened.mockRestore();
      vi.useRealTimers();
    }
  });

  it('drops a sign-in that answers after another bot opened', () => {
    vi.useFakeTimers();
    const opened = vi.spyOn(window, 'open').mockReturnValue(null);
    try {
      servers = [
        {
          name: 'executor',
          type: 'http',
          url: 'https://executor.sh/mcp',
          headerNames: [],
          oauthClient: null,
          signedIn: false,
          signInError: null,
        },
      ];
      const start = new Subject<McpSignInStart>();
      heldStart = start;
      const fixture = TestBed.createComponent(ContextDetail);
      fixture.componentRef.setInput('kind', 'mcp');
      fixture.componentRef.setInput('botId', botId);
      fixture.detectChanges();
      const host: HTMLElement = fixture.nativeElement;
      host.querySelector<HTMLButtonElement>('button[aria-label="Sign in to executor"]')!.click();
      servers = [{ name: 'other', command: 'uvx', args: [] }];
      fixture.componentRef.setInput('botId', '00000000-0000-4000-8000-000000000002');
      fixture.detectChanges();
      start.next({ mode: 'browser', authorizationUrl: 'https://signin.example/a' });
      servers = [
        {
          name: 'executor',
          type: 'http',
          url: 'https://executor.sh/mcp',
          headerNames: [],
          oauthClient: null,
          signedIn: false,
          signInError: null,
        },
      ];
      vi.advanceTimersByTime(6000);
      fixture.detectChanges();
      expect(opened).not.toHaveBeenCalled();
      expect([...host.querySelectorAll('.cards strong')].map((n) => n.textContent)).toEqual([
        'other',
      ]);
    } finally {
      opened.mockRestore();
      vi.useRealTimers();
    }
  });

  it('reloads the MCP list after a save and keeps the old list up meanwhile', () => {
    const host = render('mcp');
    const type = (selector: string, value: string): void => {
      const field = host.querySelector<HTMLInputElement>(selector)!;
      field.value = value;
      field.dispatchEvent(new Event('input'));
      (host as HTMLElement & { refresh: () => void }).refresh();
    };
    type('input[placeholder="fetch"]', 'files');
    type('input[placeholder="uvx"]', 'npx');
    const pending = new Subject<McpServerView[]>();
    reload = pending;
    click(host, 'Add server');
    const shown = (): (string | null)[] =>
      [...host.querySelectorAll('.cards code')].map((code) => code.textContent);
    expect(shown()).toEqual(['uvx mcp-server-fetch']);
    pending.next([...servers]);
    pending.complete();
    (host as HTMLElement & { refresh: () => void }).refresh();
    expect(shown()).toEqual(['uvx mcp-server-fetch', 'npx ']);
  });

  it('keeps the MCP form when the save is refused, and says Replace for a name the bot has', () => {
    refuseMcp = true;
    const host = render('mcp');
    const type = (selector: string, value: string): void => {
      const field = host.querySelector<HTMLInputElement>(selector)!;
      field.value = value;
      field.dispatchEvent(new Event('input'));
      (host as HTMLElement & { refresh: () => void }).refresh();
    };
    type('input[placeholder="uvx"]', 'npx');
    type('input[placeholder="fetch"]', 'fetch');
    const labels = (): (string | undefined)[] =>
      [...host.querySelectorAll('button')].map((b) => b.textContent?.trim());
    expect(labels()).toContain('Replace server');
    type('input[placeholder="fetch"]', 'files');
    click(host, 'Add server');
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('limit');
    expect(host.querySelector<HTMLInputElement>('input[placeholder="fetch"]')!.value).toBe('files');
    expect(host.querySelector<HTMLInputElement>('input[placeholder="uvx"]')!.value).toBe('npx');
    expect(host.querySelector('.cards code')?.textContent).toBe('uvx mcp-server-fetch');
  });

  it("shows each routine's prompt first, with its runs folded away, and creates a cron routine and a webhook", () => {
    const host = render('routines');
    expect(host.querySelector('h2')?.textContent).toBe('Routines');
    expect(host.querySelector('.routine-head h3')?.textContent).toBe('Daily');
    expect(host.querySelector('.routine-prompt')?.textContent).toBe('check the mail');
    expect(host.querySelector('.routine .last-verdict')?.textContent?.trim()).toBe('Quiet');
    const log = host.querySelector<HTMLDetailsElement>('details.runs-log');
    expect(log?.open).toBe(false);
    expect(log?.querySelector('summary')?.textContent).toContain('Last runs (2)');
    expect(
      [...(log?.querySelectorAll('.run-output') ?? [])].map((node) => node.textContent),
    ).toEqual(['Checked the inbox, nothing new.', 'The model provider failed']);
    const type = (label: string, value: string): void => {
      const field = [...host.querySelectorAll('label')]
        .find((node) => node.textContent?.trim().startsWith(label))
        ?.querySelector<HTMLInputElement | HTMLTextAreaElement>('input, textarea');
      field!.value = value;
      field!.dispatchEvent(new Event('input'));
    };
    click(host, 'Create routine');
    expect(calls).toEqual([]);
    type('Routine name', 'Hourly');
    type('Routine prompt', 'check the port');
    click(host, 'Create routine');
    click(host, 'Create webhook');
    expect(calls).toEqual([
      'routine {"name":"Hourly","kind":"cron","prompt":"check the port","quiet":true,"schedule":"0 * * * *"}',
      'routine {"name":"Hourly","kind":"webhook","prompt":"check the port","quiet":true}',
    ]);
  });

  it('tags a one-time routine Once, and no repeating one', () => {
    const tags = (host: HTMLElement): string[] =>
      [...host.querySelectorAll('.routine-head .tag')].map((tag) => tag.textContent?.trim() ?? '');
    expect(tags(render('routines'))).toEqual(['0 9 * * *', 'Quiet']);
    context.set({ ...context(), routines: [{ ...daily, once: true, nextRunAt: null }] });
    expect(tags(render('routines'))).toEqual(['0 9 * * *', 'Once', 'Quiet']);
  });

  it("edits a routine's prompt, schedule, and quiet flag, sending only what changed", () => {
    const host = render('routines');
    click(host, 'Edit routine');
    const form = host.querySelector('form.routine-edit');
    expect(form).not.toBeNull();
    const field = <T extends HTMLInputElement | HTMLTextAreaElement = HTMLInputElement>(
      label: string,
    ): T =>
      [...form!.querySelectorAll('label')]
        .find((node) => node.textContent?.trim().startsWith(label))!
        .querySelector<T>('input, textarea')!;
    expect(field<HTMLTextAreaElement>('Prompt').value).toBe('check the mail');
    expect(field('Schedule').value).toBe('0 9 * * *');
    const prompt = field<HTMLTextAreaElement>('Prompt');
    prompt.value = 'read the inbox and sum it up';
    prompt.dispatchEvent(new Event('input'));
    const quiet = field('Quiet');
    quiet.checked = false;
    quiet.dispatchEvent(new Event('change'));
    click(host, 'Save');
    expect(calls).toEqual([
      `update routine ${daily.id} {"prompt":"read the inbox and sum it up","quiet":false}`,
    ]);
    expect(host.querySelector('form.routine-edit')).toBeNull();
  });

  it('keeps the routine form open when the gateway refuses the edit, and closes on Cancel', () => {
    refuseRoutineEdit = true;
    const host = render('routines');
    click(host, 'Edit routine');
    const schedule = [...host.querySelectorAll('form.routine-edit label')]
      .find((node) => node.textContent?.trim().startsWith('Schedule'))!
      .querySelector('input')!;
    schedule.value = 'nope';
    schedule.dispatchEvent(new Event('input'));
    click(host, 'Save');
    expect(calls).toEqual([`update routine ${daily.id} {"schedule":"nope"}`]);
    expect(host.querySelector('form.routine-edit')).not.toBeNull();
    click(host, 'Cancel');
    expect(host.querySelector('form.routine-edit')).toBeNull();
    expect(host.querySelector('.routine-prompt')?.textContent).toBe('check the mail');
  });

  it('keeps Save off while the prompt is empty', () => {
    const host = render('routines');
    click(host, 'Edit routine');
    const prompt = host.querySelector<HTMLTextAreaElement>('form.routine-edit textarea')!;
    prompt.value = '   ';
    prompt.dispatchEvent(new Event('input'));
    (host as HTMLElement & { refresh: () => void }).refresh();
    const save = [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Save');
    expect(save?.disabled).toBe(true);
    click(host, 'Save');
    expect(calls).toEqual([]);
  });

  it('closes the routine form without a request when nothing changed', () => {
    const host = render('routines');
    click(host, 'Edit routine');
    click(host, 'Save');
    expect(calls).toEqual([]);
    expect(host.querySelector('form.routine-edit')).toBeNull();
  });

  it('asks before deleting a routine, and says so once confirmed', () => {
    const host = render('routines');
    click(host, 'Delete routine…');
    expect(host.textContent).toContain('Delete this routine?');
    click(host, 'Delete routine');
    expect(calls).toEqual([`delete routine ${daily.id}`]);
  });

  it('tags a webhook Signed or Unsigned, and asks before renewing its secret', () => {
    issuedHookSecret.set(null);
    context.set({ ...context(), routines: [teams, { ...teams, id: daily.id, signed: false }] });
    const host = render('routines');
    const tags = [...host.querySelectorAll('[data-signed]')].map((tag) => tag.textContent?.trim());
    expect(tags).toEqual(['Signed', 'Unsigned']);
    click(host, 'Add secret…');
    expect(host.textContent).toContain("Renew this webhook's secret?");
    click(host, 'Cancel');
    expect(calls).toEqual([]);
    click(host, 'Renew secret…');
    expect(host.textContent).toContain('The current secret stops working at once');
    click(host, 'Renew secret');
    expect(calls).toEqual([`renew secret ${teams.id}`]);
  });

  it("shows a webhook's new secret once on its own card, to copy, until Done", () => {
    context.set({ ...context(), routines: [daily, teams] });
    issuedHookSecret.set({ routineId: teams.id, secret: renewedSecret });
    const host = render('routines');
    const shown = host.querySelectorAll('[data-hook-secret]');
    expect(shown).toHaveLength(1);
    expect(shown[0]?.closest('.routine')?.querySelector('h3')?.textContent).toBe('Teams');
    expect(shown[0]?.querySelector('code')?.textContent).toBe(renewedSecret);
    expect(shown[0]?.textContent).toContain('x-fauve-signature');
    click(host, 'Done');
    expect(calls).toEqual(['dismiss secret']);
    expect(host.querySelector('[data-hook-secret]')).toBeNull();
    expect(host.textContent).not.toContain(renewedSecret);
  });

  it('leaves its own header out when the golem panel embeds it', () => {
    const fixture = TestBed.createComponent(ContextDetail);
    fixture.componentRef.setInput('kind', 'routines');
    fixture.componentRef.setInput('botId', botId);
    fixture.componentRef.setInput('embedded', true);
    fixture.detectChanges();
    const host: HTMLElement = fixture.nativeElement;
    expect(host.querySelector('header')).toBeNull();
    expect(host.querySelector('section[aria-label="Routines"]')).not.toBeNull();
  });

  it('opens a file with a fixed path and starts a new one with an editable path', () => {
    const host = render('workspace');
    click(host, 'notes/a.md5 B');
    const path = host.querySelector<HTMLInputElement>('input[placeholder="notes/todo.md"]')!;
    expect(path.value).toBe('notes/a.md');
    expect(path.readOnly).toBe(true);
    expect(host.querySelector<HTMLTextAreaElement>('textarea.file')!.value).toBe('hello');
    click(host, 'Close');
    click(host, 'New file');
    expect(
      host.querySelector<HTMLInputElement>('input[placeholder="notes/todo.md"]')!.readOnly,
    ).toBe(false);
  });

  function pick(host: HTMLElement, path: string): void {
    host.querySelector<HTMLInputElement>(`input[aria-label="Select ${path}"]`)!.click();
    (host as HTMLElement & { refresh: () => void }).refresh();
  }

  it('deletes the files the owner picked, after asking, and lists what is left', () => {
    stored = [
      { path: 'emu-quotes.png', bytes: 152225 },
      { path: 'notes/a.md', bytes: 5 },
      { path: 'report.bin', bytes: 851226 },
    ];
    const host = render('workspace', botId, true);
    expect(host.textContent).not.toContain('Delete 0');
    pick(host, 'emu-quotes.png');
    pick(host, 'report.bin');
    expect(host.textContent).toContain('2 selected');
    click(host, 'Delete 2 files…');
    expect(host.textContent).toContain('Delete 2 files?');
    expect(calls).toEqual([]);
    click(host, 'Delete files');
    expect(calls).toEqual(['delete file emu-quotes.png', 'delete file report.bin']);
    const rows = [...host.querySelectorAll('.file-row')].map((row) => row.textContent?.trim());
    expect(rows).toEqual(['notes/a.md5 B']);
    expect(host.textContent).not.toContain('selected');
  });

  it('deletes one picked file, and names it in the question', () => {
    stored = [
      { path: 'a.png', bytes: 1 },
      { path: 'b.png', bytes: 1 },
    ];
    const host = render('shared', null);
    pick(host, 'b.png');
    click(host, 'Delete 1 file…');
    expect(host.textContent).toContain('Delete b.png?');
    expect(host.textContent).toContain('Every agent loses it.');
    click(host, 'Delete file');
    expect(calls).toEqual(['delete file b.png']);
  });

  it('keeps the files when the owner cancels the question', () => {
    const host = render('workspace');
    pick(host, 'notes/a.md');
    click(host, 'Delete 1 file…');
    click(host, 'Cancel');
    expect(calls).toEqual([]);
    expect(host.textContent).toContain('1 selected');
  });

  it('picks every file at once, and clears them all again', () => {
    stored = [
      { path: 'a.png', bytes: 1 },
      { path: 'b.png', bytes: 1 },
      { path: 'c.png', bytes: 1 },
    ];
    const host = render('workspace');
    pick(host, 'a.png');
    const all = host.querySelector<HTMLInputElement>('.file-tools input')!;
    expect(all.indeterminate).toBe(true);
    all.click();
    (host as HTMLElement & { refresh: () => void }).refresh();
    expect(host.textContent).toContain('3 selected');
    expect(
      [...host.querySelectorAll<HTMLInputElement>('.files input[type="checkbox"]')].every(
        (box) => box.checked,
      ),
    ).toBe(true);
    all.click();
    (host as HTMLElement & { refresh: () => void }).refresh();
    expect(host.textContent).not.toContain('selected');
  });

  it('shows no picking controls while there is no file', () => {
    stored = [];
    const host = render('workspace');
    expect(host.querySelector('.file-tools input')).toBeNull();
    expect(host.textContent).toContain('No files yet.');
  });

  it('moves focus to the select-all box after a delete, since the picked rows are gone', async () => {
    stored = [
      { path: 'a.png', bytes: 1 },
      { path: 'b.png', bytes: 1 },
    ];
    const fixture = TestBed.createComponent(ContextDetail);
    fixture.componentRef.setInput('kind', 'workspace');
    fixture.componentRef.setInput('botId', botId);
    fixture.componentRef.setInput('embedded', true);
    document.body.append(fixture.nativeElement as HTMLElement);
    fixture.detectChanges();
    const host: HTMLElement = fixture.nativeElement;
    (host as HTMLElement & { refresh: () => void }).refresh = () => fixture.detectChanges();
    heldDelete = new Subject<undefined>();
    pick(host, 'a.png');
    click(host, 'Delete 1 file…');
    click(host, 'Delete file');
    await fixture.whenStable();
    const all = host.querySelector<HTMLInputElement>('.file-tools input')!;
    expect(all.disabled).toBe(true);
    heldDelete.complete();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(document.activeElement).toBe(all);
    host.remove();
  });

  it('moves focus to New file once every file is deleted', async () => {
    const fixture = TestBed.createComponent(ContextDetail);
    fixture.componentRef.setInput('kind', 'workspace');
    fixture.componentRef.setInput('botId', botId);
    fixture.componentRef.setInput('embedded', true);
    document.body.append(fixture.nativeElement as HTMLElement);
    fixture.detectChanges();
    const host: HTMLElement = fixture.nativeElement;
    (host as HTMLElement & { refresh: () => void }).refresh = () => fixture.detectChanges();
    pick(host, 'notes/a.md');
    click(host, 'Delete 1 file…');
    click(host, 'Delete file');
    await fixture.whenStable();
    expect(host.textContent).toContain('No files yet.');
    expect(document.activeElement?.textContent?.trim()).toBe('New file');
    host.remove();
  });

  it('stops counting a ticked file once the list no longer has it', () => {
    const fixture = TestBed.createComponent(ContextDetail);
    fixture.componentRef.setInput('kind', 'workspace');
    fixture.componentRef.setInput('botId', botId);
    fixture.detectChanges();
    const host: HTMLElement = fixture.nativeElement;
    (host as HTMLElement & { refresh: () => void }).refresh = () => fixture.detectChanges();
    pick(host, 'notes/a.md');
    expect(host.textContent).toContain('1 selected');
    stored = [{ path: 'b.md', bytes: 1 }];
    TestBed.inject(ContextEditFacade).loadFiles({ kind: 'workspace', botId });
    fixture.detectChanges();
    expect(host.textContent).not.toContain('selected');
    expect(host.textContent).not.toContain('Delete 1 file');
  });

  it('moves focus to its back button when it opens', async () => {
    const fixture = TestBed.createComponent(ContextDetail);
    fixture.componentRef.setInput('kind', 'memory');
    fixture.componentRef.setInput('botId', botId);
    document.body.append(fixture.nativeElement as HTMLElement);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Back to the agent panel');
    (fixture.nativeElement as HTMLElement).remove();
  });
});
