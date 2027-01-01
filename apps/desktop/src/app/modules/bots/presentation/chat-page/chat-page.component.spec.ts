import { ChatComposer } from '../chat-composer/chat-composer.component';
import { ContextMenu } from '@/context-menu/context-menu';
import { BookmarksFacade } from '@/modules/bots/application/facades/bookmarks.facade';
import { CompanionFacade } from '@/modules/bots/application/facades/companion.facade';
import { ChannelChanges } from '@/modules/bots/application/services/channel-changes';
import { PlaceRoute } from '@/modules/bots/application/services/place-route';
import { InsightUseCase } from '@/modules/bots/application/use-cases/insight.use-case';
import type { MessageBookmark } from '@fauve/shared';
import { ShoppingFacade } from '@/modules/bots/application/facades/shopping.facade';
import { ShoppingPort } from '@/modules/bots/core/ports/shopping.port';
import { ActivityStore } from '@/modules/bots/application/store/activity.store';
import { ComputerControlFacade } from '@/modules/bots/application/facades/computer-control.facade';
import { ComputerControlStore } from '@/modules/bots/application/store/computer-control.store';
import { ComputerControlUseCase } from '@/modules/bots/application/use-cases/computer-control.use-case';
import { MachineControlBanner } from '@/modules/bots/presentation/machine-control-banner/machine-control-banner.component';
import { SOLO_CHAT } from '@/modules/bots/presentation/chat-page/solo-chat';
import { signal } from '@angular/core';
import { mascotAppearance, type BoardSummary, type SketchSummary } from '@fauve/shared';
import { botBubble } from '@/modules/bots/presentation/chat-page/bot-tint';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import type { MessageReaction } from '@fauve/shared';
import { Router, provideRouter } from '@angular/router';
import { By } from '@angular/platform-browser';
import { EMPTY, Subject, of, throwError } from 'rxjs';
import { FullscreenPort } from '@/modules/bots/core/ports/fullscreen.port';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { ContextGaugeFacade } from '@/modules/bots/application/facades/context-gauge.facade';
import { ContextGaugeUseCase } from '@/modules/bots/application/use-cases/context-gauge.use-case';
import { ContextGaugePort } from '@/modules/bots/core/ports/context-gauge.port';
import { SessionsFacade } from '@/modules/bots/application/facades/sessions.facade';
import { MessageTarget } from '@/modules/bots/core/rules/message-target';
import { SessionChanges } from '@/modules/bots/application/services/session-changes';
import { BoardChanges } from '@/modules/bots/application/services/board-changes';
import { SketchChanges } from '@/modules/bots/application/services/sketch-changes';
import { SketchesPort } from '@/modules/bots/core/ports/sketches.port';
import { SketchesFacade } from '@/modules/bots/application/facades/sketches.facade';
import { GolemFocusFacade } from '@/modules/bots/application/facades/golem-focus.facade';
import { TagsFacade } from '@/modules/bots/application/facades/tags.facade';
import { BoardsUseCase } from '@/modules/bots/application/use-cases/boards.use-case';
import { SketchesUseCase } from '@/modules/bots/application/use-cases/sketches.use-case';
import { SessionsUseCase } from '@/modules/bots/application/use-cases/sessions.use-case';
import { SessionsPort } from '@/modules/bots/core/ports/sessions.port';
import { BotsStore } from '@/modules/bots/application/store/bots.store';
import { CreateBotUseCase } from '@/modules/bots/application/use-cases/create-bot.use-case';
import { DecideApprovalUseCase } from '@/modules/bots/application/use-cases/decide-approval.use-case';
import { ListApprovalsUseCase } from '@/modules/bots/application/use-cases/list-approvals.use-case';
import { ListModelsUseCase } from '@/modules/bots/application/use-cases/list-models.use-case';
import { AgentSignInUseCase } from '@/modules/bots/application/use-cases/agent-sign-in.use-case';
import { AgentSignInPort } from '@/modules/bots/core/ports/agent-sign-in.port';
import { ListAgentsUseCase } from '@/modules/bots/application/use-cases/list-agents.use-case';
import { LoadProviderUsageUseCase } from '@/modules/bots/application/use-cases/load-provider-usage.use-case';
import { ProviderSignInUseCase } from '@/modules/bots/application/use-cases/provider-sign-in.use-case';
import { FallbackChoicesFacade } from '@/modules/bots/application/facades/fallback-choices.facade';
import { ProviderUsageFacade } from '@/modules/bots/application/facades/provider-usage.facade';
import { ProviderSignInFacade } from '@/modules/bots/application/facades/provider-sign-in.facade';
import { VoiceFacade } from '@/modules/bots/application/facades/voice.facade';
import { HostMcpFacade } from '@/modules/bots/application/facades/host-mcp.facade';
import { ProviderUsagePort } from '@/modules/bots/core/ports/provider-usage.port';
import { LoadModelLabelUseCase } from '@/modules/bots/application/use-cases/load-model-label.use-case';
import { GatewayInfoPort } from '@/modules/bots/core/ports/gateway-info.port';
import { LoadBotContextUseCase } from '@/modules/bots/application/use-cases/load-bot-context.use-case';
import { ListBotsUseCase } from '@/modules/bots/application/use-cases/list-bots.use-case';
import { LoadMessagesUseCase } from '@/modules/bots/application/use-cases/load-messages.use-case';
import { SendMessageUseCase } from '@/modules/bots/application/use-cases/send-message.use-case';
import { StopTurnUseCase } from '@/modules/bots/application/use-cases/stop-turn.use-case';
import { StopTurnPort } from '@/modules/bots/core/ports/stop-turn.port';
import { MessageActionsUseCase } from '@/modules/bots/application/use-cases/message-actions.use-case';
import { MessageActionsPort } from '@/modules/bots/core/ports/message-actions.port';
import { UpdateBotUseCase } from '@/modules/bots/application/use-cases/update-bot.use-case';
import { BotLayoutUseCase } from '@/modules/bots/application/use-cases/bot-layout.use-case';
import { BotLayoutPort } from '@/modules/bots/core/ports/bot-layout.port';
import { GatewaySupervisor } from '@/connection/gateway-supervisor';
import type { Bot } from '@/modules/bots/core/models/bot.model';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';
import { BotContextPort } from '@/modules/bots/core/ports/bot-context.port';
import { CreateBotPort } from '@/modules/bots/core/ports/create-bot.port';
import { DecideApprovalPort } from '@/modules/bots/core/ports/decide-approval.port';
import { ListApprovalsPort } from '@/modules/bots/core/ports/list-approvals.port';
import { ListBotsPort } from '@/modules/bots/core/ports/list-bots.port';
import { LoadMessagesPort } from '@/modules/bots/core/ports/load-messages.port';
import {
  SendMessagePort,
  type ChatTurnSnapshot,
} from '@/modules/bots/core/ports/send-message.port';
import { UpdateBotPort, type BotUpdate } from '@/modules/bots/core/ports/update-bot.port';
import type { Approval, ChatMessage, GolemSession, RouteTarget, SessionList } from '@fauve/shared';
import { SidebarState } from '@/modules/bots/core/rules/sidebar-state';
import { QuickPlay } from '@/modules/bots/core/rules/quick-play';
import { BotPanel } from '@/modules/bots/presentation/bot-panel/bot-panel.component';
import { ChatPage } from '@/modules/bots/presentation/chat-page/chat-page.component';
import { GatewayConnection } from '@/connection/gateway-connection';
import { Preferences } from '@/core/preferences';
import { UpdateCheck } from '@/core/update-check';
import { ServerIconFacade } from '@/modules/bots/application/facades/server-icon.facade';
import { SecretsUseCase } from '@/modules/bots/application/use-cases/secrets.use-case';
import { SecretsPort, type SecretTarget } from '@/modules/bots/core/ports/secrets.port';
import { ServerSettingsUseCase } from '@/modules/bots/application/use-cases/server-settings.use-case';
import { ServerSettingsPort } from '@/modules/bots/core/ports/server-settings.port';

const nimbus: Bot = {
  id: '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6',
  name: 'Nimbus',
  createdAt: '2026-11-03T21:00:00.000Z',
  pinned: false,
  group: null,
  description: null,
  appearance: null,
  agent: null,
  model: null,
  effort: null,
  notificationLevel: 'full',
  notificationGuidance: null,
  providerFallback: null,
  providerFallbacks: null,
  orchestration: null,
  contextCompactAt: null,
  contextAutoCompact: true,
  capabilities: ['bots'],
  lastMessage: null,
  unread: false,
  lastMessageAt: null,
  position: 0,
};

class FakeListBots extends ListBotsPort {
  failure: Error | null = null;
  bots: Bot[] = [];

  list(): ReturnType<ListBotsPort['list']> {
    return this.failure ? throwError(() => this.failure) : of(this.bots);
  }
}

class FakeCreateBot extends CreateBotPort {
  create(): ReturnType<CreateBotPort['create']> {
    return throwError(() => new Error('unused'));
  }
}

class FakeLoadMessages extends LoadMessagesPort {
  static stored: ChatMessage[] = [];

  load(): ReturnType<LoadMessagesPort['load']> {
    return of(FakeLoadMessages.stored);
  }
}

class FakeSendMessage extends SendMessagePort {
  live: Approval | null = null;
  turns: Subject<ChatTurnSnapshot> | null = null;
  contents: string[] = [];

  send(_botId: string, content: string): ReturnType<SendMessagePort['send']> {
    this.contents = [...this.contents, content];
    return this.turns?.asObservable() ?? of({ messages: [], pendingApproval: this.live });
  }

  steer(): ReturnType<SendMessagePort['steer']> {
    return of(null);
  }
}

class FakeSecrets extends SecretsPort {
  saved: { botId: string; name: string; value: string; target: SecretTarget | null }[] = [];
  failure: Error | null = null;

  list(): ReturnType<SecretsPort['list']> {
    return of([]);
  }

  save(): ReturnType<SecretsPort['save']> {
    return throwError(() => new Error('not used'));
  }

  remove(): ReturnType<SecretsPort['remove']> {
    return of(undefined);
  }

  saveForGolem(
    botId: string,
    name: string,
    value: string,
    target: SecretTarget | null,
  ): ReturnType<SecretsPort['saveForGolem']> {
    if (this.failure !== null) {
      return throwError(() => this.failure);
    }
    this.saved = [...this.saved, { botId, name, value, target }];
    return of({ name, allGolems: false, botIds: [botId], updatedAt: '2026-12-05T10:00:00.000Z' });
  }
}

class FakeUpdateBot extends UpdateBotPort {
  patches: BotUpdate[] = [];
  failure: Error | null = null;

  update(_botId: string, patch: BotUpdate): ReturnType<UpdateBotPort['update']> {
    this.patches = [...this.patches, patch];
    return this.failure ? throwError(() => this.failure) : of(nimbus);
  }

  deleteBot(): ReturnType<UpdateBotPort['deleteBot']> {
    return of(undefined);
  }
}

class FakeSessions extends SessionsPort {
  listed: SessionList = { sessions: [], choices: [] };
  picks: [string, RouteTarget][] = [];

  list(): ReturnType<SessionsPort['list']> {
    return of(this.listed);
  }

  search(): ReturnType<SessionsPort['search']> {
    return of([]);
  }

  route(_botId: string, messageId: string, to: RouteTarget): ReturnType<SessionsPort['route']> {
    this.picks.push([messageId, to]);
    this.listed = { ...this.listed, choices: [] };
    return of(this.listed);
  }

  update(): ReturnType<SessionsPort['update']> {
    return throwError(() => new Error('unused'));
  }

  forget(): ReturnType<SessionsPort['forget']> {
    return of(undefined);
  }
}

class FakeListApprovals extends ListApprovalsPort {
  approvals: Approval[] = [];

  listPending(): ReturnType<ListApprovalsPort['listPending']> {
    return of(this.approvals);
  }
}

class FakeDecideApproval extends DecideApprovalPort {
  decide(): ReturnType<DecideApprovalPort['decide']> {
    return of(undefined);
  }
}

class FakeBotContext extends BotContextPort {
  loadContext(): ReturnType<BotContextPort['loadContext']> {
    return of({
      memory: 'No memory yet',
      skills: 'No skills',
      mcp: 'No MCP servers',
      browserPhase: 'closed',
      workspace: 'No workspace files',
      routines: [],
    });
  }

  createRoutine(): ReturnType<BotContextPort['createRoutine']> {
    return of(null);
  }

  renewHookSecret(): ReturnType<BotContextPort['renewHookSecret']> {
    return of({ routineId: 'r', secret: 'whsec_x' });
  }

  updateRoutine(): ReturnType<BotContextPort['updateRoutine']> {
    return of(undefined);
  }

  deleteRoutine(): ReturnType<BotContextPort['deleteRoutine']> {
    return of(undefined);
  }

  takeover(): ReturnType<BotContextPort['takeover']> {
    return of('taken_over');
  }

  release(): ReturnType<BotContextPort['release']> {
    return of('running');
  }

  open(): ReturnType<BotContextPort['open']> {
    return of('taken_over');
  }

  startSignIn(): ReturnType<BotContextPort['startSignIn']> {
    return of('signing_in');
  }

  finishSignIn(): ReturnType<BotContextPort['finishSignIn']> {
    return of('closed');
  }
}

const serverPicture = 'data:image/webp;base64,TG9vcA==';
let storedIcon: string | null = null;
let storedName: string | null = null;

const realCreateObjectUrl = URL.createObjectURL;
const realRevokeObjectUrl = URL.revokeObjectURL;

describe('ChatPage connection feedback', () => {
  let lists: FakeListBots;
  let sends: FakeSendMessage;
  let secretsPort: FakeSecrets;
  let updates: FakeUpdateBot;
  let pending: FakeListApprovals;
  let sessionsPort: FakeSessions;
  let sketchList: SketchSummary[] = [];
  let boardList: BoardSummary[] = [];
  let sketchReads = 0;

  beforeEach(async () => {
    localStorage.clear();
    lists = new FakeListBots();
    sends = new FakeSendMessage();
    secretsPort = new FakeSecrets();
    updates = new FakeUpdateBot();
    pending = new FakeListApprovals();
    sessionsPort = new FakeSessions();
    TestBed.overrideComponent(MachineControlBanner, {
      set: {
        providers: [
          ComputerControlFacade,
          {
            provide: ComputerControlUseCase,
            useValue: {
              read: () => throwError(() => new Error('no route')),
              stop: () => throwError(() => new Error('no route')),
            },
          },
        ],
      },
    });
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        BotsFacade,
        ListBotsUseCase,
        CreateBotUseCase,
        LoadMessagesUseCase,
        SendMessageUseCase,
        StopTurnUseCase,
        MessageActionsUseCase,
        UpdateBotUseCase,
        ListApprovalsUseCase,
        DecideApprovalUseCase,
        LoadBotContextUseCase,
        LoadModelLabelUseCase,
        ListAgentsUseCase,
        ListModelsUseCase,
        LoadProviderUsageUseCase,
        ProviderSignInUseCase,
        ProviderSignInFacade,
        ProviderUsageFacade,
        FallbackChoicesFacade,
        ServerIconFacade,
        SecretsUseCase,
        { provide: SecretsPort, useFactory: () => secretsPort },
        {
          provide: FullscreenPort,
          useValue: { enter: () => undefined, exit: () => undefined, changes: () => EMPTY },
        },
        ContextGaugeFacade,
        ContextGaugeUseCase,
        {
          provide: ContextGaugePort,
          useValue: {
            contextGauge: () => throwError(() => new Error('no gauge')),
            compactContext: () => throwError(() => new Error('no gauge')),
          },
        },
        {
          provide: VoiceFacade,
          useValue: {
            calling: signal(false),
            offered: signal(false),
            phase: signal('idle'),
            draft: signal(null),
            takeWords: () => '',
            unsent: signal(false),
            seconds: signal(0),
            notice: signal(null),
            status: signal(null),
            statusError: signal(null),
            load: () => undefined,
            refresh: () => Promise.resolve(),
            install: () => Promise.resolve(),
            cancel: () => undefined,
            dismissNotice: () => undefined,
          },
        },
        ServerSettingsUseCase,
        {
          provide: ServerSettingsPort,
          useValue: {
            settings: () =>
              of({
                name: storedName,
                defaultModel: null,
                defaultEffort: null,
                routineModel: null,
                approvalTimeoutMs: 60_000,
                scheduler: true,
                autonomous: false,
                defaultAgent: null,
                icon: storedIcon,
              }),
          },
        },
        { provide: ProviderUsagePort, useValue: { usage: () => of([]) } },
        {
          provide: HostMcpFacade,
          useValue: {
            servers: signal([]),
            loading: signal(false),
            saving: signal(false),
            error: signal<string | null>(null),
            load: () => undefined,
            save: () => undefined,
          },
        },
        AgentSignInUseCase,
        {
          provide: AgentSignInPort,
          useValue: { signIns: () => of([]), signIn: () => of([]) },
        },
        BotLayoutUseCase,
        {
          provide: BotLayoutPort,
          useValue: { sections: () => of([]), saveLayout: () => of([]) },
        },
        {
          provide: GatewayInfoPort,
          useValue: {
            modelLabel: () => of('Echo'),
            models: () => throwError(() => new Error('models_unsupported')),
            agents: () =>
              of([{ id: 'claude', label: 'Claude Code', installed: true, installHint: null }]),
          },
        },
        SessionsFacade,
        SessionsUseCase,
        SessionChanges,
        BoardChanges,
        SketchChanges,
        { provide: SessionsPort, useValue: sessionsPort },
        { provide: ListBotsPort, useValue: lists },
        { provide: CreateBotPort, useValue: new FakeCreateBot() },
        { provide: LoadMessagesPort, useValue: new FakeLoadMessages() },
        { provide: SendMessagePort, useValue: sends },
        { provide: StopTurnPort, useValue: { stop: () => of([]) } },
        { provide: MessageActionsPort, useValue: {} },
        { provide: UpdateBotPort, useValue: updates },
        { provide: ListApprovalsPort, useValue: pending },
        { provide: DecideApprovalPort, useValue: new FakeDecideApproval() },
        { provide: BotContextPort, useValue: new FakeBotContext() },
      ],
    });
    sketchList = [];
    boardList = [
      {
        id: 'b1',
        name: 'Shop',
        description: '',
        autoRun: false,
        defaultGolemId: null,
        scope: 'personal',
        color: null,
        manualGolemIds: [],
        golemIds: [],
        channelId: null,
        createdAt: '2026-11-26T10:00:00.000Z',
        updatedAt: '2026-11-26T10:00:00.000Z',
        counts: { backlog: 0, todo: 0, running: 0, review: 0, done: 0, failed: 0 },
        blockedCount: 0,
      },
    ];
    sketchReads = 0;
    TestBed.overrideComponent(ChatPage, {
      set: {
        providers: [
          SketchesUseCase,
          SketchesFacade,
          TagsFacade,
          GolemFocusFacade,
          ShoppingFacade,
          {
            provide: ShoppingPort,
            useValue: {
              list: () =>
                of({ revision: 0, enabled: true, pinned: true, items: [], canUndo: false }),
            },
          },
          {
            provide: SketchesPort,
            useValue: {
              list: () => {
                sketchReads += 1;
                return of(sketchList);
              },
              picture: () => of(null),
            },
          },
          { provide: BoardsUseCase, useValue: { list: () => of(boardList) } },
        ],
      },
    });
    await TestBed.compileComponents();
  });

  afterEach(() => {
    storedIcon = null;
    storedName = null;
    localStorage.removeItem('fauve.connections');
    TestBed.inject(BotsStore).clearAll();
    FakeLoadMessages.stored = [];
    vi.unstubAllGlobals();
    URL.createObjectURL = realCreateObjectUrl;
    URL.revokeObjectURL = realRevokeObjectUrl;
  });

  it('opens web links from a reply outside the app and keeps the app on the chat', () => {
    const page = TestBed.createComponent(ChatPage).componentInstance;
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const reply = document.createElement('div');
    reply.innerHTML = '<a href="https://example.com/a"><strong>x</strong></a><a href="#top">y</a>';
    reply.addEventListener('click', (event) => page.openLink(event));
    const clicks = [...reply.querySelectorAll('strong, a[href="#top"]')].map((target) => {
      const click = new MouseEvent('click', { bubbles: true, cancelable: true });
      target.dispatchEvent(click);
      return click.defaultPrevented;
    });
    expect(clicks).toEqual([true, true]);
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith('https://example.com/a', '_blank', 'noopener');
    open.mockRestore();
  });

  it('switches a markdown block between preview and raw, and copies a block alone', async () => {
    const page = TestBed.createComponent(ChatPage).componentInstance;
    const write = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: write },
      configurable: true,
    });
    const reply = document.createElement('div');
    reply.innerHTML =
      '<p>intro</p><div class="code-block previewing"><span class="code-tools">' +
      '<span class="md-toggle">Raw</span><span class="code-copy">Copy</span></span>' +
      '<pre><code># Handoff</code></pre></div>';
    reply.addEventListener('click', (event) => page.openLink(event));
    const block = reply.querySelector('.code-block') as HTMLElement;
    const toggle = reply.querySelector('.md-toggle') as HTMLElement;
    toggle.click();
    expect([block.classList.contains('previewing'), toggle.textContent]).toEqual([
      false,
      'Preview',
    ]);
    toggle.click();
    expect([block.classList.contains('previewing'), toggle.textContent]).toEqual([true, 'Raw']);
    const copy = reply.querySelector('.code-copy') as HTMLElement;
    copy.click();
    await Promise.resolve();
    await Promise.resolve();
    expect(write).toHaveBeenCalledWith('# Handoff');
    expect(copy.textContent).toBe('Copied');
    Reflect.deleteProperty(navigator, 'clipboard');
  });

  it('shows a tag of another bot as a chip in both sides of the chat', async () => {
    localStorage.setItem(
      'fauve.connections',
      JSON.stringify({
        activeId: '01234567-89ab-4cde-8fab-0123456789ab',
        connections: [
          {
            id: '01234567-89ab-4cde-8fab-0123456789ab',
            name: 'Loop',
            url: 'http://127.0.0.1:4937',
          },
        ],
      }),
    );
    lists.bots = [
      nimbus,
      { ...nimbus, id: 'd0c70000-0000-4000-8000-000000000000', name: 'Docteur Golem' },
    ];
    const message: ChatMessage = {
      id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      botId: nimbus.id,
      role: 'user',
      content: 'ask @docteur golem\nplease',
      createdAt: '2026-11-08T10:00:00.000Z',
      sourceDeviceId: null,
      screenshotId: null,
    };
    FakeLoadMessages.stored = [
      message,
      {
        ...message,
        id: 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff',
        role: 'assistant',
        content: 'On it, @Docteur Golem.',
      },
    ];
    const fixture = TestBed.createComponent(ChatPage);
    await fixture.whenStable();
    TestBed.inject(BotsFacade).selectBot(nimbus.id);
    await fixture.whenStable();
    fixture.detectChanges();
    await fixture.whenStable();
    const host: HTMLElement = fixture.nativeElement;
    const chips = [...host.querySelectorAll<HTMLElement>('.mention')];
    expect(chips.map((chip) => chip.textContent)).toEqual(['@docteur golem', '@Docteur Golem']);
    for (const chip of chips) {
      expect(chip.classList.contains('golem-tag')).toBe(true);
      expect(chip.querySelector('fauve-bot-avatar')?.getAttribute('data-bot-id')).toBe(
        'd0c70000-0000-4000-8000-000000000000',
      );
      expect(chip.style.getPropertyValue('--bot-edge')).not.toBe('');
    }
    const said = host.querySelector('li.user > .rich');
    expect(said?.textContent).toBe('ask @docteur golemplease');
    expect(said?.querySelector('br')).not.toBeNull();
  });

  it('shows an attached image inline, previews a page in a sandbox, and opens the file', async () => {
    vi.stubGlobal('fetch', async () => new Response(new Uint8Array([1, 2, 3]), { status: 200 }));
    URL.createObjectURL = () => 'blob:file';
    const image = {
      id: 'cccccccc-dddd-4eee-8fff-000000000000',
      token: '00000000000000000000000000000001',
      name: 'picture.png',
      kind: 'image' as const,
      size: 2048,
    };
    const page = {
      ...image,
      id: 'dddddddd-eeee-4fff-8000-111111111111',
      name: 'report.html',
      kind: 'html' as const,
    };
    const { fixture, host } = await openChat([
      {
        ...said('assistant', 'Voici le rapport.', 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff'),
        attachments: [image, page],
      },
    ]);
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(host.querySelector('fauve-chat-image img')?.getAttribute('src')).toBe('blob:file');
    });
    expect(host.querySelector('.attachment-name')?.textContent?.trim()).toBe('report.html');

    const preview = [...host.querySelectorAll<HTMLButtonElement>('.attachment-action')].find(
      (button) => button.textContent?.trim() === 'Preview',
    );
    const revealed = vi.fn();
    Object.defineProperty(HTMLIFrameElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: revealed,
    });
    onTestFinished(() => {
      delete (HTMLIFrameElement.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    });
    preview?.click();
    fixture.detectChanges();
    const frame = host.querySelector('iframe.attachment-preview');
    expect(frame?.getAttribute('sandbox')).toBe('');
    expect(frame?.getAttribute('src')).toBe('blob:file');
    expect(preview?.textContent?.trim()).toBe('Hide');
    await fixture.whenStable();
    expect(revealed.mock.contexts).toEqual([frame]);

    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const action = (label: string): HTMLButtonElement | undefined =>
      [...host.querySelectorAll<HTMLButtonElement>('.attachment-action')].find(
        (button) => button.textContent?.trim() === label,
      );
    action('Open')?.click();
    fixture.detectChanges();
    const viewer = host.querySelector('fauve-attachment-viewer');
    expect(viewer?.querySelector('[role="dialog"] h2')?.textContent).toBe('report.html');
    const viewed = viewer?.querySelector('iframe.viewer-page');
    expect(viewed?.getAttribute('sandbox')).toBe('');
    expect(viewed?.getAttribute('src')).toBe('blob:file');
    expect(open).not.toHaveBeenCalled();
    viewer?.querySelector<HTMLButtonElement>('.close')?.click();
    fixture.detectChanges();
    expect(host.querySelector('fauve-attachment-viewer')).toBeNull();

    host
      .querySelector<HTMLButtonElement>('fauve-chat-image button[aria-label="Open picture.png"]')
      ?.click();
    fixture.detectChanges();
    expect(
      host.querySelector('fauve-attachment-viewer .viewer-image img')?.getAttribute('src'),
    ).toBe('blob:file');
    host
      .querySelector('fauve-attachment-viewer [role="dialog"]')
      ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();
    expect(host.querySelector('fauve-attachment-viewer')).toBeNull();
    expect(host.querySelector('.shell')?.hasAttribute('inert')).toBe(false);

    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    action('Download')?.click();
    const link = click.mock.contexts[0] as HTMLAnchorElement | undefined;
    expect(link?.getAttribute('href')).toBe('blob:file');
    expect(link?.download).toBe('report.html');
    expect(open).not.toHaveBeenCalled();
    click.mockRestore();
    open.mockRestore();

    const invoke = vi.fn(async () => undefined);
    Object.assign(window, { __TAURI_INTERNALS__: { invoke } });
    action('Download')?.click();
    await vi.waitFor(() => expect(invoke).toHaveBeenCalled());
    expect(JSON.stringify(invoke.mock.calls[0])).toContain(
      `/v1/attachments/${page.id}?token=${page.token}&download=1`,
    );
    Reflect.deleteProperty(window, '__TAURI_INTERNALS__');

    const revoke = vi.fn();
    URL.revokeObjectURL = revoke;
    TestBed.inject(BotsFacade).selectBot(doctorId);
    fixture.detectChanges();
    expect(revoke).toHaveBeenCalledWith('blob:file');
  });

  it('opens a file outside Fauve: a new tab in a browser, the default app in the shell (ADR 0253)', async () => {
    const fetched = vi.fn(
      async () =>
        new Response('%PDF-1.7', { status: 200, headers: { 'content-type': 'application/pdf' } }),
    );
    vi.stubGlobal('fetch', fetched);
    URL.createObjectURL = () => 'blob:file';
    const file = {
      id: 'eeeeeeee-ffff-4000-8111-444444444444',
      token: '00000000000000000000000000000002',
      name: 'Quarterly report',
      kind: 'file' as const,
      size: 8,
    };
    const { fixture, host } = await openChat([
      {
        ...said('assistant', 'Here.', 'bbbbbbbb-cccc-4ddd-8eee-000000000009'),
        attachments: [file],
      },
    ]);
    await fixture.whenStable();
    fixture.detectChanges();
    const outside = (): HTMLButtonElement | null =>
      host.querySelector<HTMLButtonElement>(
        `.attachment-action[aria-label^="Open Quarterly report in"]`,
      );

    expect(outside()?.textContent?.trim()).toBe('New tab');
    expect(outside()?.getAttribute('aria-label')).toBe('Open Quarterly report in a new tab');
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    outside()?.click();
    expect(open).toHaveBeenCalledWith(
      expect.stringContaining(`/v1/attachments/${file.id}?token=${file.token}`),
      '_blank',
      'noopener,noreferrer',
    );
    expect(String(open.mock.calls[0]?.[0])).not.toContain('download=1');
    open.mockRestore();
    await vi.waitFor(() => expect(fetched).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 0));

    const invoke = vi.fn(async (command: string) =>
      command === 'attachment_open' ? Promise.reject('refused') : undefined,
    );
    Object.assign(window, { __TAURI_INTERNALS__: { invoke } });
    onTestFinished(() => {
      Reflect.deleteProperty(window, '__TAURI_INTERNALS__');
    });
    outside()?.click();
    await vi.waitFor(() => expect(invoke).toHaveBeenCalled());
    const [command, body, options] = invoke.mock.calls[0] as unknown as [
      string,
      Uint8Array,
      { headers: Record<string, string> },
    ];
    expect(command).toBe('attachment_open');
    expect(new TextDecoder().decode(body)).toBe('%PDF-1.7');
    expect(options.headers).toEqual({
      'x-file-name': 'Quarterly%20report.pdf',
      'x-open-action': 'open',
    });
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(
        host
          .querySelector(
            '.attachment-action[title="Can’t open Quarterly report. A program or a script does not open from the chat. Download it to decide."]',
          )
          ?.textContent?.trim(),
      ).toBe('Can’t open');
    });

    invoke.mockImplementation(async () => undefined);
    host
      .querySelector<HTMLButtonElement>('.attachment-action[aria-label="Open Quarterly report"]')
      ?.click();
    fixture.detectChanges();
    const head = [
      ...host.querySelectorAll<HTMLButtonElement>('fauve-attachment-viewer .head-action'),
    ];
    const reveal = head.find((button) => button.getAttribute('aria-label')?.startsWith('Show in'));
    expect(reveal).toBeDefined();
    reveal?.click();
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(2));
    expect(
      (
        invoke.mock.calls[1] as unknown as [string, Uint8Array, { headers: Record<string, string> }]
      )[2].headers['x-open-action'],
    ).toBe('reveal');
  });

  it("renders a file the owner sent on the owner's own bubble, with Open and Download (ADR 0163)", async () => {
    vi.stubGlobal('fetch', async () => new Response(new Uint8Array([1, 2, 3]), { status: 200 }));
    URL.createObjectURL = () => 'blob:file';
    const file = {
      id: 'eeeeeeee-ffff-4000-8111-222222222222',
      token: '00000000000000000000000000000002',
      name: 'notes.pdf',
      kind: 'file' as const,
      size: 12_400,
    };
    const picture = {
      ...file,
      id: 'eeeeeeee-ffff-4000-8111-333333333333',
      name: 'screen.png',
      kind: 'image' as const,
    };
    const { fixture, host } = await openChat([
      { ...said('user', 'File', 'bbbbbbbb-cccc-4ddd-8eee-000000000001'), attachments: [file] },
      {
        ...said('user', 'look', 'bbbbbbbb-cccc-4ddd-8eee-000000000002'),
        attachments: [picture],
      },
    ]);
    await fixture.whenStable();
    fixture.detectChanges();
    const card = host.querySelector('li.user .attachment-card');
    expect(card?.querySelector('.attachment-name')?.textContent?.trim()).toBe('notes.pdf');
    expect(card?.querySelector('.attachment-size')?.textContent?.trim()).toBe('12 KB');
    expect(
      [...(card?.querySelectorAll('.attachment-action') ?? [])].map((button) =>
        button.textContent?.trim(),
      ),
    ).toEqual(['Open', 'New tab', 'Copy', 'Download']);
    expect(host.querySelector('li.user fauve-chat-image')).not.toBeNull();
    expect(host.querySelectorAll('li.user .attachment-card')).toHaveLength(1);
  });

  it('plays a video a golem sent in a <video controls> player, typed for it (ADR 0224)', async () => {
    vi.stubGlobal('fetch', async () => new Response(new Uint8Array([1, 2, 3]), { status: 200 }));
    const types: string[] = [];
    URL.createObjectURL = (blob: Blob) => {
      types.push(blob.type);
      return 'blob:video';
    };
    const video = {
      id: 'eeeeeeee-ffff-4000-8111-444444444444',
      token: '00000000000000000000000000000002',
      name: 'demo.mp4',
      kind: 'file' as const,
      size: 15 * 1024 * 1024,
    };
    const { fixture, host } = await openChat([
      {
        ...said('assistant', 'The demo', 'bbbbbbbb-cccc-4ddd-8eee-000000000003'),
        attachments: [video],
      },
    ]);
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(host.querySelector('li.assistant video.attachment-video')).not.toBeNull();
    });
    const player = host.querySelector<HTMLVideoElement>('li.assistant video.attachment-video');
    expect(player?.hasAttribute('controls')).toBe(true);
    expect(player?.getAttribute('src')).toBe('blob:video');
    expect(player?.getAttribute('aria-label')).toBe('demo.mp4');
    expect(types).toEqual(['video/mp4']);
    const card = host.querySelector('li.assistant .attachment-card');
    expect(card?.querySelector('.attachment-icon')?.textContent?.trim()).toBe('VIDEO');
    expect(card?.querySelector('.attachment-size')?.textContent?.trim()).toBe('15.7 MB');
  });

  describe('when the transcript gets shorter, as the composer grows with a long draft', () => {
    const box = { clientHeight: 600, scrollHeight: 2000, scrollTop: 1400 };
    let resized: (() => void) | undefined;
    const observed = new Set<Element>();

    const shorten = (): void => {
      box.clientHeight = 450;
      resized?.();
    };

    beforeEach(() => {
      box.clientHeight = 600;
      box.scrollHeight = 2000;
      resized = undefined;
      observed.clear();
      vi.stubGlobal(
        'ResizeObserver',
        class {
          constructor(callback: () => void) {
            resized = callback;
          }
          observe(target: Element): void {
            observed.add(target);
          }
          unobserve(target: Element): void {
            observed.delete(target);
          }
          disconnect(): void {
            observed.clear();
          }
        },
      );
      for (const key of ['clientHeight', 'scrollHeight'] as const) {
        Object.defineProperty(HTMLOListElement.prototype, key, {
          configurable: true,
          get: () => box[key],
        });
      }
      Object.defineProperty(HTMLOListElement.prototype, 'scrollTop', {
        configurable: true,
        get: () => box.scrollTop,
        set: (top: number) => {
          box.scrollTop = Math.min(top, box.scrollHeight - box.clientHeight);
        },
      });
      onTestFinished(() => {
        vi.unstubAllGlobals();
        for (const key of ['clientHeight', 'scrollHeight', 'scrollTop']) {
          delete (HTMLOListElement.prototype as unknown as Record<string, unknown>)[key];
        }
      });
    });

    it('keeps an owner reading the newest message at it', async () => {
      await openChat([said('assistant', 'Bonjour', 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff')]);
      box.scrollTop = 1400;

      shorten();

      expect(box.scrollTop).toBe(1550);
    });

    it('leaves an owner who scrolled up where they read', async () => {
      const { fixture } = await openChat([
        said('assistant', 'Bonjour', 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff'),
      ]);
      box.scrollTop = 200;
      (fixture.nativeElement as HTMLElement)
        .querySelector('ol.transcript')
        ?.dispatchEvent(new Event('scroll'));

      shorten();

      expect(box.scrollTop).toBe(200);
    });

    it('keeps an owner on the newest message when a row grows under it without a scroll', async () => {
      await openChat([said('assistant', 'Bonjour', 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff')]);
      box.scrollTop = 1400;
      box.scrollHeight = 2400;

      resized?.();

      expect(box.scrollTop).toBe(1800);
    });

    it('leaves an owner who scrolled up where they read when a row grows below', async () => {
      const { fixture } = await openChat([
        said('assistant', 'Bonjour', 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff'),
      ]);
      const list = (fixture.nativeElement as HTMLElement).querySelector('ol.transcript');
      box.scrollTop = 200;
      list?.dispatchEvent(new Event('scroll'));
      box.scrollHeight = 2400;

      resized?.();

      expect(box.scrollTop).toBe(200);
    });

    it('comes back on the newest message after the owner opens the boards and returns', async () => {
      const { fixture } = await openChat([
        said('assistant', 'Bonjour', 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff'),
      ]);
      fixture.destroy();
      box.scrollTop = 0;
      const back = TestBed.createComponent(ChatPage);
      await back.whenStable();
      back.detectChanges();
      await back.whenStable();
      box.scrollHeight = 2600;

      resized?.();

      expect(box.scrollTop).toBe(2000);
    });

    it('watches each row of the transcript, and a row drawn later too', async () => {
      const { fixture, host } = await openChat([
        said('assistant', 'Bonjour', 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff'),
      ]);
      const rows = (): Element[] => [...host.querySelectorAll('ol.transcript > li')];
      expect(rows().length).toBeGreaterThan(0);
      expect(rows().every((row) => observed.has(row))).toBe(true);

      FakeLoadMessages.stored = [
        said('assistant', 'Bonjour', 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff'),
        said('assistant', 'fresh', doctorId),
      ];
      TestBed.inject(BotsFacade).send('one more');
      await fixture.whenStable();
      fixture.detectChanges();
      await fixture.whenStable();

      const fresh = rows().find((row) => row.textContent?.includes('fresh'));
      expect(fresh).toBeDefined();
      expect(observed.has(fresh as Element)).toBe(true);
    });

    it('keeps following when the scroll of its own pin comes after an image grew the chat', async () => {
      const { fixture } = await openChat([
        said('assistant', 'Bonjour', 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff'),
      ]);
      const list = (fixture.nativeElement as HTMLElement).querySelector('ol.transcript');
      box.scrollHeight = 2400;
      resized?.();
      expect(box.scrollTop).toBe(1800);
      box.scrollHeight = 2800;
      list?.dispatchEvent(new Event('scroll'));

      resized?.();

      expect(box.scrollTop).toBe(2200);
    });

    it('leaves an owner who scrolled up a few pixels where they read while a reply streams', async () => {
      const { fixture } = await openChat([
        said('assistant', 'Bonjour', 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff'),
      ]);
      const list = (fixture.nativeElement as HTMLElement).querySelector('ol.transcript');
      expect(box.scrollTop).toBe(1400);
      box.scrollTop = 1390;
      list?.dispatchEvent(new Event('scroll'));

      for (const height of [2100, 2200, 2300]) {
        box.scrollHeight = height;
        resized?.();
      }

      expect(box.scrollTop).toBe(1390);
    });

    it('stops following on a wheel up that the scroll event has not told yet', async () => {
      const { fixture } = await openChat([
        said('assistant', 'Bonjour', 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff'),
      ]);
      const list = (fixture.nativeElement as HTMLElement).querySelector('ol.transcript');
      list?.dispatchEvent(new WheelEvent('wheel', { deltaY: -40 }));
      box.scrollHeight = 2400;

      resized?.();

      expect(box.scrollTop).toBe(1400);
      expect(fixture.componentInstance.awayFromLatest()).toBe(true);
    });

    it('follows the reply again once the owner scrolls back down to its end', async () => {
      const { fixture } = await openChat([
        said('assistant', 'Bonjour', 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff'),
      ]);
      const list = (fixture.nativeElement as HTMLElement).querySelector('ol.transcript');
      box.scrollTop = 200;
      list?.dispatchEvent(new Event('scroll'));
      box.scrollTop = 1380;
      list?.dispatchEvent(new Event('scroll'));
      box.scrollHeight = 2400;

      resized?.();

      expect(box.scrollTop).toBe(1800);
    });

    it('stays on a row the owner opens instead of following the newest message past it', async () => {
      const { fixture } = await openChat([
        said('assistant', 'Bonjour', 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff'),
      ]);
      expect(box.scrollTop).toBe(1400);
      fixture.componentInstance.toggleLetter('bbbbbbbb-cccc-4ddd-8eee-ffffffffffff');
      box.scrollHeight = 2400;

      resized?.();

      expect(box.scrollTop).toBe(1400);
    });
  });

  it('shows images small, and the owner expands, reduces, hides, or shows each one', async () => {
    vi.stubGlobal('fetch', async () => new Response(new Uint8Array([1, 2, 3]), { status: 200 }));
    URL.createObjectURL = () => 'blob:file';
    const image = {
      id: 'cccccccc-dddd-4eee-8fff-000000000000',
      token: '00000000000000000000000000000001',
      name: 'first.png',
      kind: 'image' as const,
      size: 2048,
    };
    const second = { ...image, id: 'dddddddd-eeee-4fff-8000-111111111111', name: 'second.png' };
    const { fixture, host } = await openChat([
      {
        ...said('assistant', 'Deux images.', 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff'),
        attachments: [image, second],
      },
    ]);
    await fixture.whenStable();
    fixture.detectChanges();
    const shown = (): (string | null)[] =>
      [...host.querySelectorAll('fauve-chat-image')].map((entry) =>
        entry.querySelector('button.image-line')
          ? 'hidden'
          : entry.querySelector('.chat-image')?.classList.contains('full')
            ? 'full'
            : 'small',
      );
    const press = (label: string): void => {
      host
        .querySelector<HTMLButtonElement>(`fauve-chat-image button[aria-label="${label}"]`)!
        .click();
      fixture.detectChanges();
    };
    expect(shown()).toEqual(['small', 'small']);

    press('Full size');
    expect(shown()).toEqual(['full', 'small']);
    press('Hide second.png');
    expect(shown()).toEqual(['full', 'hidden']);
    expect(host.querySelector('button.image-line')?.textContent).toContain('second.png');

    host.querySelector<HTMLButtonElement>('button.image-line')!.click();
    fixture.detectChanges();
    press('Small size');
    expect(shown()).toEqual(['small', 'small']);

    TestBed.inject(Preferences).imageSize.set('full');
    fixture.detectChanges();
    expect(shown()).toEqual(['small', 'small']);
  });

  it('folds every image into one line when this device hides chat images', async () => {
    localStorage.setItem('fauve.imageSize', 'hidden');
    vi.stubGlobal('fetch', async () => new Response(new Uint8Array([1, 2, 3]), { status: 200 }));
    URL.createObjectURL = () => 'blob:file';
    const { fixture, host } = await openChat([
      {
        ...said('assistant', 'Une image.', 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff'),
        attachments: [
          {
            id: 'cccccccc-dddd-4eee-8fff-000000000000',
            token: '00000000000000000000000000000001',
            name: 'folded.png',
            kind: 'image',
            size: 2048,
          },
        ],
      },
    ]);
    await fixture.whenStable();
    fixture.detectChanges();
    expect(host.querySelector('fauve-chat-image img')).toBeNull();
    const line = host.querySelector<HTMLButtonElement>('fauve-chat-image button.image-line');
    expect(line?.textContent).toContain('folded.png');

    line?.click();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(host.querySelector('fauve-chat-image img')?.getAttribute('src')).toBe('blob:file');
    });
    expect(host.querySelector('fauve-chat-image .chat-image')?.classList.contains('full')).toBe(
      false,
    );
  });

  it('follows a new Settings choice for an image the owner never resized', async () => {
    vi.stubGlobal('fetch', async () => new Response(new Uint8Array([1, 2, 3]), { status: 200 }));
    URL.createObjectURL = () => 'blob:file';
    const { fixture, host } = await openChat([
      {
        ...said('assistant', 'Une image.', 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff'),
        attachments: [
          {
            id: 'cccccccc-dddd-4eee-8fff-000000000000',
            token: '00000000000000000000000000000001',
            name: 'untouched.png',
            kind: 'image',
            size: 2048,
          },
        ],
      },
    ]);
    await fixture.whenStable();
    fixture.detectChanges();
    expect(host.querySelector('fauve-chat-image .chat-image')?.classList.contains('full')).toBe(
      false,
    );
    TestBed.inject(Preferences).imageSize.set('full');
    fixture.detectChanges();
    expect(host.querySelector('fauve-chat-image .chat-image')?.classList.contains('full')).toBe(
      true,
    );
  });

  it('hides and shows a device screenshot by its own key', async () => {
    vi.stubGlobal('fetch', async () => new Response(new Uint8Array([1, 2, 3]), { status: 200 }));
    URL.createObjectURL = () => 'blob:shot';
    const { fixture, host } = await openChat([
      {
        ...said('assistant', 'Capture.', 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff'),
        screenshotId: 'eeeeeeee-ffff-4000-8111-222222222222',
      },
      {
        ...said('assistant', 'Autre capture.', 'cccccccc-dddd-4eee-8fff-000000000000'),
        screenshotId: 'ffffffff-0000-4111-8222-333333333333',
      },
    ]);
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(host.querySelectorAll('fauve-chat-image img')).toHaveLength(2);
    });

    host
      .querySelector<HTMLButtonElement>(
        'fauve-chat-image button[aria-label="Hide Screenshot from this device"]',
      )!
      .click();
    fixture.detectChanges();
    expect(host.querySelectorAll('fauve-chat-image button.image-line')).toHaveLength(1);
    expect(host.querySelectorAll('fauve-chat-image img')).toHaveLength(1);

    host.querySelector<HTMLButtonElement>('fauve-chat-image button.image-line')!.click();
    fixture.detectChanges();
    expect(
      host.querySelectorAll('fauve-chat-image img[alt="Screenshot from this device"]'),
    ).toHaveLength(2);
  });

  it('opens a photo sent alone and a golem screenshot in the viewer, as an attached image (ADR 0262)', async () => {
    const photoId = 'eeeeeeee-ffff-4000-8111-222222222222';
    const shotId = 'ffffffff-0000-4111-8222-333333333333';
    const fetched = vi.fn(
      async (_url: string) =>
        new Response(new Uint8Array([137, 80, 78, 71]), {
          status: 200,
          headers: { 'content-type': 'image/png' },
        }),
    );
    vi.stubGlobal('fetch', fetched);
    URL.createObjectURL = (blob: Blob) => `blob:picture-${blob.size}`;
    const { fixture, host } = await openChat([
      {
        ...said('user', 'Regarde.', 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff'),
        screenshotId: photoId,
      },
      {
        ...said('assistant', 'Capture.', 'cccccccc-dddd-4eee-8fff-000000000000'),
        screenshotId: shotId,
      },
    ]);
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(host.querySelectorAll('fauve-chat-image img')).toHaveLength(2);
    });
    expect(fetched.mock.calls.map(([url]) => String(url))).toEqual(
      expect.arrayContaining([
        expect.stringContaining(`/v1/screenshots/${photoId}`),
        expect.stringContaining(`/v1/screenshots/${shotId}`),
      ]),
    );
    const viewer = (): HTMLElement | null => host.querySelector('fauve-attachment-viewer');

    host
      .querySelector<HTMLButtonElement>(
        'fauve-chat-image button[aria-label="Open Image from the owner"]',
      )
      ?.click();
    fixture.detectChanges();
    expect(viewer()?.querySelector('[role="dialog"] h2')?.textContent).toBe('Image from the owner');
    expect(viewer()?.querySelector('.viewer-image img')?.getAttribute('src')).toBe(
      'blob:picture-4',
    );
    expect(viewer()?.querySelector('.zoom-bar')?.getAttribute('aria-label')).toBe('Zoom');
    expect(viewer()?.querySelector('.viewer-size')?.textContent?.trim()).toBe('4 B');

    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    viewer()
      ?.querySelector<HTMLButtonElement>('button[aria-label="Download Image from the owner"]')
      ?.click();
    const link = click.mock.contexts[0] as HTMLAnchorElement | undefined;
    expect(link?.getAttribute('href')).toMatch(/^blob:picture-/);
    expect(link?.download).toBe('Image from the owner.png');
    click.mockRestore();

    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    viewer()
      ?.querySelector<HTMLButtonElement>(
        'button[aria-label="Open Image from the owner in a new tab"]',
      )
      ?.click();
    expect(open).toHaveBeenCalledWith('blob:picture-4', '_blank', 'noopener,noreferrer');
    open.mockRestore();

    viewer()
      ?.querySelector('[role="dialog"]')
      ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();
    expect(viewer()).toBeNull();

    host
      .querySelector<HTMLButtonElement>(
        'fauve-chat-image button[aria-label="Open Screenshot from this device"]',
      )
      ?.click();
    fixture.detectChanges();
    expect(viewer()?.querySelector('[role="dialog"] h2')?.textContent).toBe(
      'Screenshot from this device',
    );

    const invoke = vi.fn(async () => undefined);
    Object.assign(window, { __TAURI_INTERNALS__: { invoke } });
    onTestFinished(() => {
      Reflect.deleteProperty(window, '__TAURI_INTERNALS__');
    });
    viewer()?.querySelector<HTMLButtonElement>('.close')?.click();
    fixture.detectChanges();
    host
      .querySelector<HTMLButtonElement>(
        'fauve-chat-image button[aria-label="Open Screenshot from this device"]',
      )
      ?.click();
    fixture.detectChanges();
    expect(
      viewer()?.querySelector('button[aria-label="Download Screenshot from this device"]'),
    ).toBeNull();
    viewer()
      ?.querySelector<HTMLButtonElement>(
        'button[aria-label="Open Screenshot from this device in its default app"]',
      )
      ?.click();
    await vi.waitFor(() => expect(invoke).toHaveBeenCalled());
    const [command, body, options] = invoke.mock.calls[0] as unknown as [
      string,
      Uint8Array,
      { headers: Record<string, string> },
    ];
    expect(command).toBe('attachment_open');
    expect([...body]).toEqual([137, 80, 78, 71]);
    expect(options.headers['x-file-name']).toBe('Screenshot%20from%20this%20device.png');
  });

  it('says a missing file is unavailable and shows a small size in bytes', async () => {
    vi.stubGlobal('fetch', async () => new Response(null, { status: 404 }));
    const { fixture, host } = await openChat([
      {
        ...said('assistant', 'Voici.', 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff'),
        attachments: [
          {
            id: 'cccccccc-dddd-4eee-8fff-000000000000',
            token: '00000000000000000000000000000001',
            name: 'missing.html',
            kind: 'html',
            size: 512,
          },
        ],
      },
    ]);
    await fixture.whenStable();
    fixture.detectChanges();
    expect(host.querySelector('.attachment-name')?.textContent?.trim()).toBe('missing.html');
    expect(host.querySelector('.attachment-size')?.textContent?.trim()).toBe('512 B');
    host.querySelector<HTMLButtonElement>('.attachment-action')?.click();
    fixture.detectChanges();
    expect(host.textContent).toContain('This file is not available.');
  });

  it('opens a text file as rendered markdown and a binary file as a download offer', async () => {
    const notes = new TextEncoder().encode('# Prochaines fonctionnalités\n\n- aperçu intégré');
    const binary = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00]);
    vi.stubGlobal(
      'fetch',
      async (url: string) => new Response(url.includes('eeeeeeee') ? binary : notes),
    );
    URL.createObjectURL = () => 'blob:file';
    const handoff = {
      id: 'cccccccc-dddd-4eee-8fff-000000000000',
      token: '00000000000000000000000000000001',
      name: 'Handoff — prochaines fonctionnalités Fauve',
      kind: 'file' as const,
      size: 15000,
    };
    const archive = { ...handoff, id: 'eeeeeeee-ffff-4000-8111-222222222222', name: 'site.zip' };
    const { fixture, host } = await openChat([
      {
        ...said('assistant', 'Voici.', 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff'),
        attachments: [handoff, archive],
      },
    ]);
    await fixture.whenStable();
    fixture.detectChanges();
    const openButtons = [...host.querySelectorAll<HTMLButtonElement>('.attachment-action')].filter(
      (button) => button.textContent?.trim() === 'Open',
    );

    openButtons[0]?.click();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(host.querySelector('fauve-attachment-viewer .rich h1')?.textContent).toBe(
        'Prochaines fonctionnalités',
      );
    });
    expect(host.querySelector('fauve-attachment-viewer .rich li')?.textContent).toBe(
      'aperçu intégré',
    );
    host.querySelector<HTMLButtonElement>('fauve-attachment-viewer .close')?.click();
    fixture.detectChanges();

    openButtons[1]?.click();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(host.querySelector('fauve-attachment-viewer .viewer-note')?.textContent).toContain(
        'This file has no preview here.',
      );
    });
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    [...host.querySelectorAll<HTMLButtonElement>('fauve-attachment-viewer button')]
      .find((button) => button.textContent?.trim() === 'Download')
      ?.click();
    expect((click.mock.contexts[0] as HTMLAnchorElement | undefined)?.download).toBe('site.zip');
    click.mockRestore();
  });

  it('copies a file from its card, its image, and the viewer, and says when it cannot', async () => {
    const notes = new TextEncoder().encode('# À lire');
    const binary = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00]);
    const png = new Uint8Array([137, 80, 78, 71]);
    vi.stubGlobal('fetch', async (url: string) =>
      url.includes('eeeeeeee')
        ? new Response(binary)
        : url.includes('ffffffff')
          ? new Response(png, { headers: { 'content-type': 'image/png' } })
          : new Response(notes),
    );
    const madeUrl = vi.fn(() => 'blob:file');
    URL.createObjectURL = madeUrl;
    const written: Record<string, Blob>[] = [];
    class Item {
      constructor(readonly parts: Record<string, Blob | Promise<Blob>>) {}
    }
    vi.stubGlobal('ClipboardItem', Item);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        write: async (items: readonly Item[]) => {
          for (const item of items) {
            const entries = await Promise.all(
              Object.entries(item.parts).map(async ([type, part]) => [type, await part] as const),
            );
            written.push(Object.fromEntries(entries));
          }
        },
      },
    });
    onTestFinished(() => {
      Reflect.deleteProperty(navigator, 'clipboard');
    });
    const handoff = {
      id: 'cccccccc-dddd-4eee-8fff-000000000000',
      token: '00000000000000000000000000000001',
      name: 'handoff.md',
      kind: 'file' as const,
      size: 8,
    };
    const archive = { ...handoff, id: 'eeeeeeee-ffff-4000-8111-222222222222', name: 'site.zip' };
    const picture = {
      ...handoff,
      id: 'ffffffff-0000-4111-8222-333333333333',
      name: 'picture.png',
      kind: 'image' as const,
    };
    const { fixture, host } = await openChat([
      {
        ...said('assistant', 'Voici.', 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff'),
        attachments: [handoff, archive, picture],
      },
    ]);
    await vi.waitFor(() => expect(madeUrl).toHaveBeenCalledTimes(3));
    fixture.detectChanges();
    const labelled = (label: string): HTMLButtonElement | null =>
      host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);

    const spoken = (): string | undefined =>
      host.querySelector('.copy-status[role="status"]')?.textContent?.trim();
    expect(spoken()).toBe('');

    labelled('Copy handoff.md')?.click();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(labelled('Copied handoff.md')?.textContent?.trim()).toBe('Copied');
    });
    expect(spoken()).toBe('Copied handoff.md.');
    expect(Object.keys(written[0] ?? {})).toEqual(['text/plain']);
    await expect(written[0]?.['text/plain']?.text()).resolves.toBe('# À lire');

    labelled('Copy site.zip')?.click();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(labelled('Can’t copy site.zip')?.textContent?.trim()).toBe('Can’t copy');
    });
    expect(labelled('Can’t copy site.zip')?.getAttribute('title')).toBe(
      'This file cannot be copied here. Download it instead.',
    );
    expect(spoken()).toBe(
      'Can’t copy site.zip. This file cannot be copied here. Download it instead.',
    );
    expect(written).toHaveLength(1);

    labelled('Copy picture.png')?.click();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(labelled('Copied picture.png')).not.toBeNull();
    });
    expect(written[1]?.['image/png']?.type).toBe('image/png');

    await vi.waitFor(
      () => {
        fixture.detectChanges();
        expect(labelled('Copy handoff.md')?.textContent?.trim()).toBe('Copy');
        expect(labelled('Copy site.zip')).not.toBeNull();
        expect(labelled('Copy picture.png')).not.toBeNull();
        expect(spoken()).toBe('');
      },
      { timeout: 4000 },
    );

    labelled('Open handoff.md')?.click();
    fixture.detectChanges();
    const inViewer = (label: string): HTMLButtonElement | null =>
      host.querySelector<HTMLButtonElement>(
        `fauve-attachment-viewer button[aria-label="${label}"]`,
      );
    inViewer('Copy handoff.md')?.click();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(inViewer('Copied handoff.md')).not.toBeNull();
    });
    await expect(written[2]?.['text/plain']?.text()).resolves.toBe('# À lire');
  });

  it('does nothing on Copy while a file loads, and says the copy failed when the file is gone', async () => {
    let answer: (response: Response) => void = () => undefined;
    vi.stubGlobal('fetch', (url: string) =>
      String(url).includes('/v1/attachments/')
        ? new Promise<Response>((resolve) => (answer = resolve))
        : Promise.resolve(new Response(null, { status: 404 })),
    );
    const write = vi.fn(async () => undefined);
    vi.stubGlobal(
      'ClipboardItem',
      class {
        constructor(readonly parts: Record<string, Blob | Promise<Blob>>) {}
      },
    );
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { write } });
    onTestFinished(() => {
      Reflect.deleteProperty(navigator, 'clipboard');
    });
    const { fixture, host } = await openChat([
      {
        ...said('assistant', 'Voici.', 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff'),
        attachments: [
          {
            id: 'cccccccc-dddd-4eee-8fff-000000000000',
            token: '00000000000000000000000000000001',
            name: 'missing.md',
            kind: 'file' as const,
            size: 8,
          },
        ],
      },
    ]);
    fixture.detectChanges();
    const labelled = (label: string): HTMLButtonElement | null =>
      host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);

    labelled('Copy missing.md')?.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(labelled('Copy missing.md')?.textContent?.trim()).toBe('Copy');
    expect(host.querySelector('.copy-status')?.textContent?.trim()).toBe('');

    answer(new Response(null, { status: 404 }));
    await vi.waitFor(() => {
      labelled('Copy missing.md')?.click();
      fixture.detectChanges();
      expect(labelled('Copy failed missing.md')?.getAttribute('title')).toBe(
        'The copy did not work. Try again, or download the file.',
      );
    });
    expect(write).not.toHaveBeenCalled();
  });

  it("shows the owner's code block as code, and HTML they type as text", async () => {
    const { host } = await openChat([
      said(
        'user',
        'Run this on <host>:\n\n```bash\nopencode auth list; ls -la | grep db$\n```',
        'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      ),
    ]);
    const bubble = host.querySelector('li.user > .rich');
    expect(bubble?.querySelector('pre code')?.textContent).toBe(
      'opencode auth list; ls -la | grep db$',
    );
    expect(bubble?.textContent).toContain('Run this on <host>:');
    expect(bubble?.textContent).not.toContain('```');
  });

  it('lets a Coder list its project choices from an empty chat', async () => {
    const { host, fixture } = await openChat([], { name: 'Engineer', templateId: 'coder' });
    const choices = host.querySelector<HTMLButtonElement>('.empty button');
    expect(choices?.textContent).toContain('Show projects and agents');
    choices?.click();
    await fixture.whenStable();
    expect(sends.contents).toEqual(['/code']);
  });

  it('keeps only the conversation when the companion holds it', async () => {
    const open = signal(false);
    const visit = vi.fn();
    TestBed.overrideProvider(SOLO_CHAT, {
      useValue: { open, aside: signal(false), fold: vi.fn(), visit, reportReply: () => null },
    });
    const { fixture, host } = await openChat([
      {
        id: '11111111-1111-4111-8111-111111111111',
        botId: nimbus.id,
        role: 'assistant',
        content: 'Done.',
        createdAt: '2026-12-23T09:00:00.000Z',
        sourceDeviceId: null,
        screenshotId: null,
      },
    ]);
    expect(host.querySelector('fauve-bot-list')).toBeNull();
    expect(host.querySelector('.solo.folded')).not.toBeNull();
    expect(host.querySelector('fauve-chat-composer')).not.toBeNull();
    open.set(true);
    fixture.detectChanges();
    expect(host.querySelector('.solo.folded')).toBeNull();
    expect(host.textContent).toContain('Done.');
    fixture.componentInstance.prefill('Remind me to ');
    fixture.detectChanges();
    expect(host.querySelector('fauve-chat-composer [contenteditable]')?.textContent).toBe(
      'Remind me to ',
    );
  });

  async function openChat(
    messages: ChatMessage[],
    own: Partial<Bot> = {},
  ): Promise<{
    fixture: ReturnType<typeof TestBed.createComponent<ChatPage>>;
    host: HTMLElement;
  }> {
    localStorage.setItem(
      'fauve.connections',
      JSON.stringify({
        activeId: '01234567-89ab-4cde-8fab-0123456789ab',
        connections: [
          {
            id: '01234567-89ab-4cde-8fab-0123456789ab',
            name: 'Loop',
            url: 'http://127.0.0.1:4937',
          },
        ],
      }),
    );
    lists.bots = [
      { ...nimbus, ...own },
      { ...nimbus, id: doctorId, name: 'Docteur Golem' },
    ];
    FakeLoadMessages.stored = messages;
    const fixture = TestBed.createComponent(ChatPage);
    await fixture.whenStable();
    TestBed.inject(BotsFacade).selectBot(nimbus.id);
    await fixture.whenStable();
    fixture.detectChanges();
    return { fixture, host: fixture.nativeElement };
  }

  const doctorId = 'd0c70000-0000-4000-8000-000000000000';
  const said = (role: 'user' | 'assistant', content: string, id: string): ChatMessage => ({
    id,
    botId: nimbus.id,
    role,
    content,
    createdAt: '2026-11-08T10:00:00.000Z',
    sourceDeviceId: null,
    screenshotId: null,
  });

  it('the bookmark menu keeps its original action when a read completes before the click', async () => {
    const message = said('assistant', 'A route', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
    const read = new Subject<MessageBookmark[]>();
    const write = new Subject<MessageBookmark[]>();
    const bookmarks = vi.fn().mockReturnValueOnce(read).mockReturnValue(write);
    TestBed.configureTestingModule({
      providers: [
        BookmarksFacade,
        ChannelChanges,
        {
          provide: CompanionFacade,
          useValue: {
            server: signal('home'),
            id: signal(nimbus.id),
            stage: signal('none'),
            face: signal(null),
          },
        },
        { provide: PlaceRoute, useValue: {} },
        { provide: InsightUseCase, useValue: { bookmarks } },
      ],
    });
    const { fixture } = await openChat([message]);
    const menu = () => {
      const event = new MouseEvent('contextmenu');
      fixture.componentInstance.messageMenu(event, message);
      return TestBed.inject(ContextMenu).take(event);
    };
    const save = menu().find((item) => item.label === 'Save for later');
    expect(save).toBeDefined();
    read.next([{ messageId: message.id, savedAt: message.createdAt, thread: null }]);
    await save?.run();
    expect(bookmarks).toHaveBeenLastCalledWith(nimbus.id, { messageId: message.id, saved: true });
    expect(menu().some((item) => item.label === 'Remove bookmark')).toBe(false);
  });

  const doctorLetter = said(
    'user',
    'From Docteur Golem (another bot, not the owner):\n<<bot-0123456789abcdef01234567>>\n**Name:** `executor`\n<</bot-0123456789abcdef01234567>>',
    'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
  );

  const longChat = (count: number): ChatMessage[] =>
    Array.from({ length: count }, (_, index) =>
      said(
        index % 2 === 0 ? 'user' : 'assistant',
        `message ${index}`,
        `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
      ),
    );
  const drawn = (host: HTMLElement): string[] =>
    [...host.querySelectorAll('ol.transcript > li[data-message-id] > .rich')].map(
      (row) => row.textContent?.trim() ?? '',
    );
  const earlier = (host: HTMLElement): HTMLButtonElement | null =>
    host.querySelector<HTMLButtonElement>('li.earlier button');

  it('only shows the empty conversation after a successful first read', async () => {
    const first = new Subject<ChatMessage[]>();
    vi.spyOn(TestBed.inject(LoadMessagesPort), 'load').mockReturnValueOnce(first);
    const { fixture, host } = await openChat([]);
    const transcript = host.querySelector('ol.transcript')!;
    expect(transcript.getAttribute('aria-busy')).toBe('true');
    expect(transcript.querySelector('.message-skeleton')).not.toBeNull();
    expect(transcript.querySelector('.empty')).toBeNull();

    first.error(new GatewayRequestError('unavailable', 'Gateway unavailable'));
    fixture.detectChanges();
    expect(transcript.getAttribute('aria-busy')).toBe('false');
    expect(transcript.querySelector('.empty, .message-skeleton')).toBeNull();
    expect(host.querySelector('.stale-messages')?.textContent).toContain(
      'Connection problem. Your message list is out of date.',
    );
    expect(host.querySelector('main > .error')).toBeNull();

    host.querySelector<HTMLButtonElement>('.stale-messages button')!.click();
    fixture.detectChanges();
    expect(host.querySelector('.stale-messages')).toBeNull();
    expect(transcript.querySelector('.empty')?.textContent).toContain('Start a conversation');
  });

  it('keeps the transcript during a slow refresh and clears the warning on recovery', async () => {
    const { fixture, host } = await openChat(longChat(2));
    const refresh = new Subject<ChatMessage[]>();
    vi.spyOn(TestBed.inject(LoadMessagesPort), 'load').mockReturnValueOnce(refresh);
    const facade = TestBed.inject(BotsFacade);
    facade.syncOpen();
    fixture.detectChanges();
    expect(host.querySelector('.message-skeleton')).toBeNull();
    expect(drawn(host)).toEqual(['message 0', 'message 1']);
    refresh.error(new GatewayRequestError('unavailable', 'Gateway unavailable'));
    fixture.detectChanges();
    expect(host.querySelector('.stale-messages')).not.toBeNull();
    expect(drawn(host)).toEqual(['message 0', 'message 1']);
    facade.syncOpen();
    fixture.detectChanges();
    expect(host.querySelector('.stale-messages')).toBeNull();
    expect(drawn(host)).toEqual(['message 0', 'message 1']);
  });

  it('shows the emergency stop above the transcript while the golem drives a computer (ADR 0255)', async () => {
    const { fixture, host } = await openChat([]);
    expect(host.querySelector('fauve-machine-control-banner button')).toBeNull();
    TestBed.inject(ComputerControlStore).updateKeyedOne('CONTROLS', nimbus.id, {
      computer: { id: 'mac-1', name: 'Mac mini' },
      active: true,
      stopped: false,
    });
    fixture.detectChanges();
    const stop = host.querySelector<HTMLButtonElement>('fauve-machine-control-banner button.stop');
    expect(stop?.textContent).toContain('Stop machine control');
    expect(stop?.textContent).toContain('controls Mac mini');
    expect(host.querySelector('ol.transcript fauve-machine-control-banner')).toBeNull();
  });

  it("shows the golem's background work badge in the top bar, and nothing when idle (ADR 0266)", async () => {
    const { fixture, host } = await openChat([]);
    expect(host.querySelector('.tabbar [data-activity-badge]')).toBeNull();
    expect(host.querySelector('[data-activity-entry]')).toBeNull();
    TestBed.inject(ActivityStore).update('COUNTS', {
      data: { type: 'activity.changed', golems: [{ botId: nimbus.id, running: 1 }], other: 2 },
    });
    fixture.detectChanges();
    const badge = host.querySelector<HTMLButtonElement>('.tabbar [data-activity-badge]');
    expect(badge?.textContent?.trim()).toBe('1 running');
    expect(badge?.getAttribute('aria-label')).toContain('1 background task running');
    expect(host.querySelector('[data-activity-entry]')?.getAttribute('aria-label')).toBe(
      'Activity, 3 running',
    );
    TestBed.inject(ActivityStore).clear('COUNTS');
  });

  it('draws only the newest messages of a long chat, and one page above on request', async () => {
    const { fixture, host } = await openChat(longChat(100));
    expect(drawn(host)).toHaveLength(30);
    expect(drawn(host)[0]).toBe('message 70');
    expect(drawn(host).at(-1)).toBe('message 99');

    earlier(host)?.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(drawn(host)).toHaveLength(60);
    expect(drawn(host)[0]).toBe('message 40');
  });

  it('draws a short chat whole, with nothing earlier to show', async () => {
    const { host } = await openChat(longChat(30));
    expect(drawn(host)).toHaveLength(30);
    expect(earlier(host)).toBeNull();
  });

  it('draws the page above when the reader nears the top, and keeps their place', async () => {
    const { fixture, host } = await openChat(longChat(100));
    const list = host.querySelector('ol.transcript') as HTMLOListElement;
    Object.defineProperty(list, 'scrollHeight', {
      get: () => (drawn(host).length > 30 ? 6000 : 3000),
    });
    Object.defineProperty(list, 'clientHeight', { value: 600 });
    list.scrollTop = 100;
    list.dispatchEvent(new Event('scroll'));
    await fixture.whenStable();
    fixture.detectChanges();
    expect(drawn(host)).toHaveLength(60);
    expect(list.scrollTop).toBe(3100);
  });

  it('draws the whole chat to go to its first message', async () => {
    const { fixture, host } = await openChat(longChat(100));
    const list = host.querySelector('ol.transcript') as HTMLOListElement;
    Object.defineProperty(list, 'scrollHeight', { value: 3000 });
    Object.defineProperty(list, 'clientHeight', { value: 600 });
    list.scrollTop = 2000;
    fixture.componentInstance.jumpToFirst();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(drawn(host)).toHaveLength(100);
    expect(list.scrollTop).toBe(0);
    expect(earlier(host)).toBeNull();
  });

  it.each([
    ['back at the newest message', 2350, 30],
    ['still reading above', 500, 101],
  ])('keeps or drops the pages drawn above for a reader %s', async (_where, scrollTop, rows) => {
    const { fixture, host } = await openChat(longChat(100));
    const list = host.querySelector('ol.transcript') as HTMLOListElement;
    Object.defineProperty(list, 'scrollHeight', { value: 3000 });
    Object.defineProperty(list, 'clientHeight', { value: 600 });
    fixture.componentInstance.jumpToFirst();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(drawn(host)).toHaveLength(100);
    list.scrollTop = scrollTop;
    FakeLoadMessages.stored = [...longChat(100), said('assistant', 'fresh', doctorId)];
    TestBed.inject(BotsFacade).send('one more');
    await fixture.whenStable();
    fixture.detectChanges();
    expect(drawn(host)).toHaveLength(rows);
    expect(drawn(host).at(-1)).toBe('fresh');
  });

  it('keeps a reader in place when a message arrives, and starts over on another golem', async () => {
    const { fixture, host } = await openChat(longChat(100));
    earlier(host)?.click();
    await fixture.whenStable();
    FakeLoadMessages.stored = [...longChat(100), said('assistant', 'fresh', doctorId)];
    TestBed.inject(BotsFacade).send('one more');
    await fixture.whenStable();
    fixture.detectChanges();
    expect(drawn(host)[0]).toBe('message 40');

    FakeLoadMessages.stored = longChat(50);
    TestBed.inject(BotsFacade).selectBot(doctorId);
    await fixture.whenStable();
    fixture.detectChanges();
    expect(drawn(host)).toHaveLength(30);
    expect(drawn(host)[0]).toBe('message 20');
  });

  it('fetches a file only once its message is drawn', async () => {
    const fetched = vi.fn(
      async (_url: string) => new Response(new Uint8Array([1, 2, 3]), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetched);
    const files = (): string[] =>
      fetched.mock.calls.map(([url]) => url).filter((url) => !url.endsWith('/health'));
    URL.createObjectURL = () => 'blob:file';
    const chat = longChat(40);
    chat[0] = {
      ...chat[0],
      attachments: [
        {
          id: 'cccccccc-dddd-4eee-8fff-000000000000',
          token: '00000000000000000000000000000001',
          name: 'old.png',
          kind: 'image',
          size: 2048,
        },
      ],
    };
    chat[1] = { ...chat[1], screenshotId: 'eeeeeeee-ffff-4000-8111-222222222222' };
    const { fixture, host } = await openChat(chat);
    expect(files()).toEqual([]);

    earlier(host)?.click();
    await fixture.whenStable();
    expect(files()).toHaveLength(2);
  });

  it('does not draw the chat again for a key typed in the message field', async () => {
    const { fixture, host } = await openChat(longChat(3));
    const drawnAgain = vi.spyOn(fixture.componentInstance, 'isDraft');
    const field = host.querySelector('fauve-chat-composer [role="textbox"]') as HTMLElement;
    field.textContent = 'h';
    for (const event of [
      new KeyboardEvent('keydown', { key: 'h', bubbles: true }),
      new InputEvent('beforeinput', { inputType: 'insertText', data: 'h', bubbles: true }),
      new Event('input', { bubbles: true }),
      new KeyboardEvent('keyup', { key: 'h', bubbles: true }),
    ]) {
      field.dispatchEvent(event);
      await fixture.whenStable();
    }
    expect(drawnAgain).not.toHaveBeenCalled();

    const transcript = host.querySelector('ol.transcript')!;
    transcript.dispatchEvent(new Event('scroll'));
    await fixture.whenStable();
    expect(drawnAgain).not.toHaveBeenCalled();

    // Crossing the threshold for the jump button does require a render.
    transcript.scrollTop = 500;
    transcript.dispatchEvent(new Event('scroll'));
    await fixture.whenStable();
    expect(drawnAgain).toHaveBeenCalled();
  });

  it('keeps pointer movement and model search from checking every message', async () => {
    TestBed.overrideProvider(GatewayInfoPort, {
      useValue: {
        modelLabel: () => of('Claude'),
        agents: () => of([]),
        models: () =>
          of({
            provider: 'claude',
            models: [
              { id: 'one', label: 'Model A' },
              { id: 'two', label: 'Model B' },
            ],
            defaultId: 'one',
            efforts: [],
            defaultEffort: null,
          }),
      },
    });
    const { fixture, host } = await openChat(longChat(12));
    const field = host.querySelector<HTMLInputElement>('#fauve-model-menu input[role="combobox"]')!;
    // Flush each interaction synchronously so unrelated background updates
    // cannot run between the input events and the transcript check.
    const drawnAgain = vi.spyOn(fixture.componentInstance, 'isDraft');
    field.focus();
    field.click();
    TestBed.tick();
    const row = host.querySelectorAll('#fauve-model-menu [role="option"]')[1];
    row.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse' }));
    row.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    row.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    TestBed.tick();
    expect(row.classList.contains('active')).toBe(true);
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', bubbles: true }));
    field.value = 'b';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    TestBed.tick();
    expect(host.querySelectorAll('#fauve-model-menu [role="option"]')).toHaveLength(1);
    expect(drawnAgain).not.toHaveBeenCalled();
  });

  it('shows only the recipient of a handoff until the owner opens that message', async () => {
    const first = said(
      'assistant',
      'To Docteur Golem: **Step 1:** inspect the mail.\n\nThen report back.',
      'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    );
    const second = said(
      'assistant',
      'To Docteur Golem: Watch https://youtu.be/abcdefghijk',
      'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff',
    );
    const { fixture, host } = await openChat([first, second]);
    const row = host.querySelector(`li[data-message-id="${first.id}"]`);
    const receipt = row?.querySelector<HTMLElement>('fauve-handoff-button');
    const button = receipt?.querySelector('button');
    expect(row?.textContent?.trim()).toBe('Forwarded to Docteur Golem');
    expect(receipt?.style.getPropertyValue('--light')).toBe(mascotAppearance(doctorId).eyes);
    expect(receipt?.querySelector('fauve-golem-portrait')).not.toBeNull();
    expect(button?.getAttribute('aria-expanded')).toBe('false');
    expect(button?.hasAttribute('aria-controls')).toBe(false);
    expect(host.querySelector('li.assistant .rich, fauve-youtube-card')).toBeNull();
    button?.click();
    fixture.detectChanges();
    const rich = row?.querySelector('.rich');
    expect(button?.getAttribute('aria-expanded')).toBe('true');
    expect(button?.getAttribute('aria-controls')).toBe(rich?.id);
    expect(rich?.querySelector('strong')?.textContent).toBe('Step 1:');
    expect(rich?.textContent).toContain('Then report back.');
    expect(host.textContent).not.toContain('youtu.be');
    button?.click();
    fixture.detectChanges();
    expect(row?.querySelector('.rich')).toBeNull();
    expect(row?.textContent?.trim()).toBe('Forwarded to Docteur Golem');
  });

  const waiting = 'Docteur Golem is still working on it; its report will land in this chat.';

  it('folds a burst of handoffs and notices into one live status with all requests', async () => {
    const { fixture, host } = await openChat(
      [
        'To Docteur Golem: **Inspect** mail.',
        'To Docteur Golem: Check logs.',
        waiting,
        waiting,
      ].map((text) => said('assistant', text, crypto.randomUUID())),
    );
    const rows = host.querySelectorAll('ol.transcript > li.assistant');
    expect(rows).toHaveLength(1);
    expect(rows[0].querySelector('[role="status"]')?.textContent).toContain('Docteur Golem');
    expect(rows[0].textContent).toContain('Working');
    expect(rows[0].textContent).toContain('The report will appear here.');
    expect(host.textContent).not.toContain(waiting);
    expect(host.textContent).not.toContain('Check logs.');
    const button = rows[0].querySelector('button')!;
    button.click();
    fixture.detectChanges();
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(rows[0].querySelector('.rich strong')?.textContent).toBe('Inspect');
    expect(rows[0].textContent).toContain('Check logs.');
  });

  it('retires old notices when a report arrives and leaves ordinary text and later requests alone', async () => {
    const { host } = await openChat([
      said('assistant', 'To Docteur Golem: Scan', crypto.randomUUID()),
      said('assistant', waiting, crypto.randomUUID()),
      doctorLetter,
      said('user', waiting, crypto.randomUUID()),
      said('assistant', waiting + ' More details.', crypto.randomUUID()),
      said('assistant', waiting, crypto.randomUUID()),
      said('assistant', waiting, crypto.randomUUID()),
    ]);
    expect(drawn(host)).toEqual([waiting, waiting + ' More details.']);
    expect(host.querySelectorAll('li.letter')).toHaveLength(1);
    expect(host.querySelectorAll('li.assistant [role="status"]')).toHaveLength(1);
    expect(host.textContent).toContain('Forwarded to Docteur Golem');
  });

  it('folds a French receipt into the waiting status and keeps a separate session independent', async () => {
    const { host } = await openChat([
      said('assistant', 'To Docteur Golem: Scan', crypto.randomUUID()),
      said('assistant', waiting, crypto.randomUUID()),
      said(
        'assistant',
        'Demande transmise à Docteur Golem. Le résultat arrivera ici.',
        crypto.randomUUID(),
      ),
      {
        ...said('assistant', 'Another answer', crypto.randomUUID()),
        sessionId: crypto.randomUUID(),
      },
    ]);
    expect(drawn(host)).toEqual(['Another answer']);
    expect(host.querySelectorAll('li.assistant [role="status"]')).toHaveLength(1);
  });

  it('keeps owner messages and ordinary answers that start with To visible', async () => {
    const owner = 'To Docteur Golem: my own text';
    const answer = 'To do: check the mail.';
    const { host } = await openChat([
      said('user', owner, 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'),
      said('assistant', answer, 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff'),
    ]);
    expect(drawn(host)).toEqual([owner, answer]);
    expect(host.querySelector('fauve-handoff-button')).toBeNull();
  });

  it("folds another bot's reply into one row with its avatar, name, and a plain peek", async () => {
    const { host } = await openChat([doctorLetter]);
    const letter = host.querySelector<HTMLElement>('li.letter');
    const toggle = letter?.querySelector<HTMLButtonElement>('button.letter-toggle');
    expect(host.querySelector('li.user')).toBeNull();
    expect(letter?.querySelector('.rich')).toBeNull();
    expect(toggle?.getAttribute('aria-expanded')).toBe('false');
    expect(toggle?.getAttribute('aria-controls')).toBeNull();
    expect(toggle?.querySelector('.letter-name')?.textContent?.trim()).toBe('Docteur Golem');
    expect(toggle?.querySelector('.letter-peek')?.textContent?.trim()).toBe('Name: executor');
    expect(toggle?.querySelector('fauve-bot-avatar')?.getAttribute('data-bot-id')).toBe(doctorId);
    expect(letter?.textContent).not.toContain('<<bot-');
    const look = mascotAppearance(doctorId, null);
    expect(letter?.style.getPropertyValue('--bot-bubble')).toBe(botBubble(look.color));
    expect(letter?.style.getPropertyValue('--bot-edge')).toBe(look.eyes);
  });

  it("opens a folded reply as that bot's bubble with markdown, and folds it again", async () => {
    const { fixture, host } = await openChat([doctorLetter]);
    const toggle = (): HTMLButtonElement | null => host.querySelector('button.letter-toggle');
    toggle()?.click();
    fixture.detectChanges();
    const rich = host.querySelector<HTMLElement>('li.letter .rich');
    expect(toggle()?.getAttribute('aria-expanded')).toBe('true');
    expect(toggle()?.getAttribute('aria-controls')).toBe(rich?.id);
    expect(rich?.id).not.toBe('');
    expect(rich?.querySelector('strong')?.textContent).toBe('Name:');
    expect(rich?.querySelector('code')?.textContent).toBe('executor');
    expect(toggle()?.querySelector('.letter-peek')).toBeNull();
    toggle()?.click();
    fixture.detectChanges();
    expect(host.querySelector('li.letter .rich')).toBeNull();
    expect(toggle()?.getAttribute('aria-expanded')).toBe('false');
  });

  it("folds a routine's prompt into a centered row the owner opens and folds again", async () => {
    const prompt: ChatMessage = {
      ...said('user', 'Check the **inbox**', 'bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee'),
      origin: 'routine',
    };
    const { fixture, host } = await openChat([prompt]);
    const toggle = (): HTMLButtonElement | null =>
      host.querySelector('li.routine-prompt button.routine-prompt-toggle');
    expect(host.querySelector('li.user')).toBeNull();
    expect(host.querySelector('li.routine-prompt .rich')).toBeNull();
    expect(host.querySelector('li.routine-prompt')?.textContent).not.toContain('inbox');
    expect(toggle()?.getAttribute('aria-expanded')).toBe('false');
    toggle()?.click();
    fixture.detectChanges();
    const rich = host.querySelector<HTMLElement>('li.routine-prompt .rich');
    expect(toggle()?.getAttribute('aria-expanded')).toBe('true');
    expect(toggle()?.getAttribute('aria-controls')).toBe(rich?.id);
    expect(rich?.querySelector('strong')?.textContent).toBe('inbox');
    toggle()?.click();
    fixture.detectChanges();
    expect(host.querySelector('li.routine-prompt .rich')).toBeNull();
  });

  it('switches to the bot that wrote a folded reply from its Open button', async () => {
    const { host } = await openChat([doctorLetter]);
    const open = host.querySelector<HTMLButtonElement>('li.letter button.letter-open');
    expect(open?.getAttribute('aria-label')).toBe('Open Docteur Golem');
    open?.click();
    expect(TestBed.inject(BotsFacade).selectedBotId()).toBe(doctorId);
  });

  it('switches to the bot a chip tags, from a reply or from the owner, by click or Enter', async () => {
    const { fixture, host } = await openChat([
      said('user', 'ask @docteur golem', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'),
      said('assistant', 'On it, @Docteur Golem.', 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff'),
    ]);
    const facade = TestBed.inject(BotsFacade);
    const [owner, reply] = [...host.querySelectorAll<HTMLElement>('.mention')];
    expect(owner?.getAttribute('tabindex')).toBe('0');
    owner?.click();
    expect(facade.selectedBotId()).toBe(doctorId);
    facade.selectBot(nimbus.id);
    await fixture.whenStable();
    fixture.detectChanges();
    reply?.click();
    expect(facade.selectedBotId()).toBe(doctorId);
    facade.selectBot(nimbus.id);
    await fixture.whenStable();
    fixture.detectChanges();
    const replyChip = host.querySelector<HTMLElement>('.rich .mention');
    replyChip?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(facade.selectedBotId()).toBe(doctorId);
  });

  it('signs a signed-out agent in from the model menu, then reads its models again (ADR 0248)', async () => {
    const vibeList = {
      provider: 'vibe',
      models: [{ id: 'mistral-medium-3.5', label: 'Mistral Medium 3.5' }],
      defaultId: 'mistral-medium-3.5',
      efforts: [],
      defaultEffort: null,
    };
    let reads = 0;
    TestBed.overrideProvider(GatewayInfoPort, {
      useValue: {
        modelLabel: () => of('Mistral Vibe'),
        agents: () =>
          of([{ id: 'vibe', label: 'Mistral Vibe', installed: true, installHint: null }]),
        models: () => {
          reads += 1;
          return reads === 1
            ? throwError(
                () =>
                  new GatewayRequestError(
                    'agent_signed_out',
                    'The model list could not be read from the agent: Missing API key for mistral provider. Not signed in on the host: Sign it in from Providers, or run vibe --setup on the host.',
                  ),
              )
            : of(vibeList);
        },
        providerModels: () => of(vibeList),
      },
    });
    const calls: string[] = [];
    const waited = new Subject<void>();
    TestBed.overrideProvider(ProviderUsagePort, {
      useValue: {
        usage: () =>
          of([
            {
              id: 'vibe',
              label: 'Mistral Vibe',
              state: 'signed-out',
              windows: [],
              message: 'Not signed in on the host',
              canSignIn: true,
            },
          ]),
        startProviderSignIn: (agent: string) => {
          calls.push(`start ${agent}`);
          return of({ url: 'https://console.mistral.ai/sign-in', needsCode: false });
        },
        waitProviderSignIn: (agent: string) => {
          calls.push(`wait ${agent}`);
          return waited.asObservable();
        },
      },
    });
    const { fixture, host } = await openChat([], { agent: 'vibe' });
    const panel = (): HTMLElement => host.querySelector<HTMLElement>('fauve-model-picker .panel')!;
    const buttons = (): string[] =>
      [...panel().querySelectorAll('.error-actions button')].map(
        (button) => button.textContent?.trim() ?? '',
      );
    expect(panel().querySelector('p.error')?.textContent).toContain(
      'Sign it in from Providers, or run vibe --setup on the host.',
    );
    expect(buttons()).toEqual(['Try again', 'Sign in']);
    panel().querySelector<HTMLButtonElement>('button.host-sign-in')!.click();
    fixture.detectChanges();
    expect(TestBed.inject(ProviderUsageFacade).signIn()?.agent).toBe('vibe');
    expect(panel().querySelector('.host-steps a.page-link')?.getAttribute('href')).toBe(
      'https://console.mistral.ai/sign-in',
    );
    panel().querySelector<HTMLButtonElement>('.host-steps button.done')!.click();
    fixture.detectChanges();
    expect(panel().querySelector('.host-steps button.done')?.textContent?.trim()).toBe('Checking…');
    expect(reads).toBe(1);
    waited.complete();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(calls).toEqual(['start vibe', 'wait vibe']);
    expect(reads).toBe(2);
    expect(panel().querySelector('p.error')).toBeNull();
    expect(panel().querySelector('.host-steps')).toBeNull();
    expect(TestBed.inject(BotsFacade).models()).toEqual(vibeList);
  });

  it('reads no sketch for a chat that tags none', async () => {
    await openChat([said('user', 'hello @Docteur Golem', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee')]);

    expect(sketchReads).toBe(0);
  });

  it('offers to sign the agent in under a chat error its expired host sign-in caused', async () => {
    const waited = new Subject<void>();
    TestBed.overrideProvider(ProviderUsagePort, {
      useValue: {
        usage: () =>
          of([
            {
              id: 'vibe',
              label: 'Mistral Vibe',
              state: 'signed-out',
              windows: [],
              message: 'Not signed in on the host',
              canSignIn: true,
            },
          ]),
        startProviderSignIn: () =>
          of({ url: 'https://console.mistral.ai/sign-in', needsCode: false }),
        waitProviderSignIn: () => waited.asObservable(),
        cancelProviderSignIn: () => of(undefined),
      },
    });
    const { fixture, host } = await openChat([], { agent: 'vibe' });
    const facade = TestBed.inject(BotsFacade);
    facade.selectBot(nimbus.id);
    sends.turns = new Subject<ChatTurnSnapshot>();
    facade.send('hello fauve');
    sends.turns.error(
      new GatewayRequestError(
        'chat_error',
        'Mistral Vibe is not signed in on the host. Sign it in from Providers.',
        'vibe',
      ),
    );
    fixture.detectChanges();
    const block = host.querySelector<HTMLElement>('.chat-sign-in');
    expect(block?.previousElementSibling?.textContent).toContain('not signed in on the host');
    expect(block?.querySelector('button')?.textContent?.trim()).toBe('Sign in');
    block?.querySelector<HTMLButtonElement>('button')?.click();
    fixture.detectChanges();
    expect(TestBed.inject(ProviderSignInFacade).signIn()?.agent).toBe('vibe');
    expect(host.querySelector('.chat-sign-in a.page-link')?.getAttribute('href')).toBe(
      'https://console.mistral.ai/sign-in',
    );
    sends.turns = new Subject<ChatTurnSnapshot>();
    facade.send('again');
    sends.turns.error(new GatewayRequestError('chat_error', 'The model provider failed'));
    fixture.detectChanges();
    expect(host.querySelector('.chat-sign-in')).toBeNull();
    waited.complete();
    await fixture.whenStable();
  });

  it('shows a tag of a sketch as a chip that opens the sketch', async () => {
    sketchList = [
      {
        id: 'sketch-1',
        title: 'Checkout flow',
        boardId: null,
        boardName: null,
        cardId: null,
        cardTitle: null,
        screenshotId: null,
        mode: null,
        golemId: null,
        diagram: '',
        diagramStatus: null,
        diagramError: null,
        createdAt: '2026-11-26T10:00:00.000Z',
        updatedAt: '2026-11-26T10:00:00.000Z',
      },
    ];
    const { host } = await openChat([
      said(
        'user',
        'what is missing in @sketch/checkout flow?',
        'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      ),
      said('user', 'and @sketch/Unknown page', 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff'),
    ]);
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);

    const chips = [...host.querySelectorAll<HTMLElement>('.sketch-tag')];
    expect(chips.map((chip) => chip.textContent)).toEqual(['@sketch/checkout flow']);
    expect(host.querySelectorAll('.mention')).toHaveLength(0);
    chips[0]?.click();

    expect(navigate).toHaveBeenCalledWith(['/sketches', 'sketch-1']);
  });

  it('shows a tag of a board as a chip that opens the board', async () => {
    const { host } = await openChat([
      said('user', 'what is left on @board/Shop?', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'),
    ]);
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);

    const chips = [...host.querySelectorAll<HTMLElement>('.board-tag')];
    expect(chips.map((chip) => chip.textContent)).toEqual(['@board/Shop']);
    chips[0]?.click();

    expect(navigate).toHaveBeenCalledWith(['/boards', 'b1']);
  });

  it('shows a learned skill line as a row that opens the skill in the bot panel', async () => {
    const { fixture, host } = await openChat([
      said(
        'assistant',
        `Done.\nLearned skill nimbus__dates: ${JSON.stringify('Use ISO dates.')}\nUpdated skill greet: "Hi."`,
        'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff',
      ),
    ]);
    const sidebar = TestBed.inject(SidebarState);
    const opened: string[] = [];
    vi.spyOn(sidebar, 'openSkill').mockImplementation((name) => opened.push(name));
    expect(host.querySelector('.rich')?.textContent?.trim()).toBe('Done.');
    const rows = [...host.querySelectorAll<HTMLButtonElement>('button.learned-skill')];
    expect(rows.map((row) => [row.textContent?.trim(), row.getAttribute('aria-label')])).toEqual([
      ['🧠 New skill learned!', 'New skill learned: Dates. Open it'],
      ['🧠 Skill updated!', 'Skill updated: Greet. Open it'],
    ]);
    rows[0]?.click();
    fixture.detectChanges();
    expect(opened).toEqual(['nimbus__dates']);
  });

  it("draws a reply's interface between its words, and its button sends as the owner", async () => {
    const block = JSON.stringify({
      state: { cups: 2 },
      ui: [
        { type: 'slider', bind: 'cups', min: 1, max: 5 },
        { type: 'stat', label: 'Water', value: '{cups * 250} ml' },
        { type: 'button', label: 'Brew', action: { send: 'Brew {cups} cups' } },
      ],
    });
    const { fixture, host } = await openChat([
      said(
        'assistant',
        `Here is a brew helper.\n\`\`\`fauve-ui\n${block}\n\`\`\`\nEnjoy.`,
        'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff',
      ),
    ]);
    expect([...host.querySelectorAll('.rich')].map((part) => part.textContent?.trim())).toEqual([
      'Here is a brew helper.',
      'Enjoy.',
    ]);
    expect(host.querySelector('.ui-stat strong')?.textContent?.trim()).toBe('500 ml');
    const send = vi.spyOn(TestBed.inject(BotsFacade), 'send').mockReturnValue(true);
    host.querySelector<HTMLButtonElement>('.ui-button')?.click();
    fixture.detectChanges();
    expect(send).toHaveBeenCalledWith('Brew 2 cups', undefined, false);
  });

  it.each([
    { kind: undefined, type: 'password', value: 'Hunter2-taskboard!' },
    { kind: 'password', type: 'password', value: 'Hunter2-taskboard!' },
    { kind: 'email', type: 'email', value: 'owner@example.com' },
    { kind: 'text', type: 'text', value: 'member-48213' },
  ])(
    "stores a $kind secret input's value in the agent's vault and sends only its reference",
    async ({ kind, type, value }) => {
      const block = JSON.stringify({
        ui: [
          {
            type: 'input',
            bind: 'login',
            label: 'Login',
            secret: 'TASKBOARD_LOGIN',
            ...(kind === undefined ? {} : { kind }),
          },
          { type: 'button', label: 'Save', action: { send: 'Saved {login}' } },
        ],
      });
      const { fixture, host } = await openChat([
        said(
          'assistant',
          `I need your TaskBoard login.\n\`\`\`fauve-ui\n${block}\n\`\`\``,
          'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff',
        ),
      ]);
      const field = host.querySelector<HTMLInputElement>('input.ui-secret');
      expect(field?.type).toBe(type);
      if (field === null) {
        throw new Error('no secret field');
      }
      field.value = value;
      field.dispatchEvent(new Event('input'));
      fixture.detectChanges();
      host.querySelector<HTMLButtonElement>('.ui-button')?.click();
      await fixture.whenStable();
      fixture.detectChanges();

      expect(secretsPort.saved).toEqual([
        { botId: nimbus.id, name: 'TASKBOARD_LOGIN', value, target: null },
      ]);
      expect(sends.contents).toEqual(['Saved {{secrets.TASKBOARD_LOGIN}}']);
      expect(host.querySelector<HTMLInputElement>('input.ui-secret')?.value).toBe('');
      expect(host.textContent).not.toContain(value);
      expect(JSON.stringify(TestBed.inject(BotsStore).get('MESSAGES')())).not.toContain(value);
      expect(JSON.stringify({ ...localStorage })).not.toContain(value);
    },
  );

  it("stores the secret for the golem whose card it is, with the card's host, not the open one", async () => {
    const block = JSON.stringify({
      ui: [
        {
          type: 'input',
          bind: 'password',
          label: 'Password',
          secret: 'TASKBOARD_PASSWORD',
          host: 'app.taskboard.example',
        },
        { type: 'button', label: 'Save', action: { send: 'Saved {password}' } },
      ],
    });
    const { fixture, host } = await openChat([
      {
        ...said(
          'assistant',
          `\`\`\`fauve-ui\n${block}\n\`\`\``,
          'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff',
        ),
        botId: doctorId,
      },
    ]);
    const field = host.querySelector<HTMLInputElement>('input.ui-secret');
    if (field === null) {
      throw new Error('no secret field');
    }
    field.value = 'pw-for-doctor';
    field.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    host.querySelector<HTMLButtonElement>('.ui-button')?.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(secretsPort.saved).toEqual([
      {
        botId: doctorId,
        name: 'TASKBOARD_PASSWORD',
        value: 'pw-for-doctor',
        target: { hosts: ['app.taskboard.example'] },
      },
    ]);
  });

  it('sends nothing when the secret does not store, and says so', async () => {
    secretsPort.failure = new Error('This secret reaches other agents');
    const block = JSON.stringify({
      ui: [
        { type: 'input', bind: 'password', label: 'Password', secret: 'TASKBOARD_PASSWORD' },
        { type: 'button', label: 'Save', action: { send: 'Saved {password}' } },
      ],
    });
    const { fixture, host } = await openChat([
      said('assistant', `\`\`\`fauve-ui\n${block}\n\`\`\``, 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff'),
    ]);
    const field = host.querySelector<HTMLInputElement>('input.ui-secret');
    if (field === null) {
      throw new Error('no secret field');
    }
    field.value = 'pw-1234';
    field.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    host.querySelector<HTMLButtonElement>('.ui-button')?.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(sends.contents).toEqual([]);
    expect(host.querySelector('[role="alert"].ui-secret-error')?.textContent).toContain(
      'The secret was not stored, so nothing was sent. This secret reaches other agents',
    );
  });

  it("opens an interface block's image in the viewer, as the file it names (ADR 0262)", async () => {
    vi.stubGlobal(
      'fetch',
      async () =>
        new Response(new Uint8Array([137, 80, 78, 71]), {
          status: 200,
          headers: { 'content-type': 'image/png' },
        }),
    );
    URL.createObjectURL = () => 'blob:chart';
    const block = JSON.stringify({
      ui: [{ type: 'image', attachment: 'out/chart.png', alt: 'Ventes du trimestre' }],
    });
    const { fixture, host } = await openChat([
      {
        ...said(
          'assistant',
          `\`\`\`fauve-ui\n${block}\n\`\`\``,
          'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff',
        ),
        attachments: [
          {
            id: 'eeeeeeee-ffff-4000-8111-555555555555',
            token: '00000000000000000000000000000002',
            name: 'chart.png',
            kind: 'image',
            size: 4,
          },
        ],
      },
    ]);
    const open = (): HTMLButtonElement | null =>
      host.querySelector<HTMLButtonElement>(
        'fauve-gen-ui button[aria-label="Open Ventes du trimestre"]',
      );
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(open()?.querySelector('img')?.getAttribute('src')).toBe('blob:chart');
    });
    open()?.click();
    fixture.detectChanges();
    const viewer = host.querySelector('fauve-attachment-viewer');
    expect(viewer?.querySelector('[role="dialog"] h2')?.textContent).toBe('chart.png');
    expect(viewer?.querySelector('.viewer-image img')?.getAttribute('src')).toBe('blob:chart');
  });

  it('gives a YouTube link a Play card, and plays a clicked link in the chat', async () => {
    const { fixture, host } = await openChat([
      said(
        'assistant',
        'Try [this one](https://www.youtube.com/watch?v=dQw4w9WgXcQ) or https://example.com.',
        'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff',
      ),
    ]);
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    expect(host.querySelectorAll('fauve-youtube-card')).toHaveLength(1);
    expect(host.querySelector('fauve-mini-player iframe')).toBeNull();
    host.querySelector<HTMLAnchorElement>('.rich a[href*="youtube"]')?.click();
    fixture.detectChanges();
    expect(host.querySelector('fauve-mini-player iframe')?.getAttribute('src')).toBe(
      'http://127.0.0.1:4937/embed/youtube/dQw4w9WgXcQ',
    );
    expect(host.querySelector('.mini-title')?.textContent).toBe('this one');
    expect(open).not.toHaveBeenCalled();
    TestBed.inject(QuickPlay).stop();
    open.mockRestore();
  });

  it('shows the saved memory line as a row that opens the Memory tab', async () => {
    const { fixture, host } = await openChat([
      said(
        'assistant',
        'Noted, Leo turns 6 in June.\n\nSaved memory.',
        'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff',
      ),
    ]);
    const sidebar = TestBed.inject(SidebarState);
    const opened: string[] = [];
    vi.spyOn(sidebar, 'openPanel').mockImplementation((tab) => opened.push(tab));
    expect(host.querySelector('.rich')?.textContent?.trim()).toBe('Noted, Leo turns 6 in June.');
    expect(host.textContent).not.toContain('Saved memory.');
    const rows = [...host.querySelectorAll<HTMLButtonElement>('button.memory-saved')];
    expect(rows.map((row) => [row.textContent?.trim(), row.getAttribute('aria-label')])).toEqual([
      ['💾 Memory saved', 'Memory saved. Open memory'],
    ]);
    rows[0]?.click();
    fixture.detectChanges();
    expect(opened).toEqual(['memory']);
  });

  it('shows the status line and the empty state', async () => {
    const fixture = TestBed.createComponent(ChatPage);
    await fixture.whenStable();
    fixture.detectChanges();
    let text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('Connect');
    expect(text).not.toContain('No agents yet, create one');
    expect(text).not.toContain('Create agent');
    expect((fixture.nativeElement as HTMLElement).querySelector('.dot')).toBeNull();

    await fixture.componentInstance.connect(new Event('submit'));
    fixture.detectChanges();
    text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(fixture.componentInstance.connectionStatus()).toBe(
      'Connected to http://127.0.0.1:4937 (0 agents)',
    );
    expect(text).toContain('127.0.0.1:4937');
    expect(text).not.toContain('Gateway unavailable');
    expect(
      (fixture.nativeElement as HTMLElement).querySelector('.dot.live')?.getAttribute('aria-label'),
    ).toBe('Connected');
    expect(text).toContain('No agents yet, create one');
    expect(text).toContain('Create agent');
  });

  it('pairs with a code instead of a token, and says when the code is refused', async () => {
    const connection = TestBed.inject(GatewayConnection);
    const paired: string[] = [];
    let refuse = true;
    vi.spyOn(connection, 'pair').mockImplementation(async (_url, code) => {
      if (refuse) {
        throw new Error('The pairing code was not accepted');
      }
      paired.push(code);
    });
    const fixture = TestBed.createComponent(ChatPage);
    await fixture.whenStable();
    const page = fixture.componentInstance;
    page.draftPairingCode.set('ABCD2345');
    await page.connect(new Event('submit'));
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      'The pairing code was not accepted',
    );
    expect(page.draftPairingCode()).toBe('ABCD2345');
    refuse = false;
    await page.connect(new Event('submit'));
    expect(paired).toEqual(['ABCD2345']);
    expect(page.draftPairingCode()).toBe('');
    expect(page.connectError()).toBeNull();
  });

  it('replaces the startup skeleton with a connection notice if the golem list times out', async () => {
    const request = new Subject<Bot[]>();
    vi.spyOn(lists, 'list').mockReturnValueOnce(request);
    lists.failure = new GatewayRequestError('unavailable', 'Gateway unavailable');
    localStorage.setItem(
      'fauve.connections',
      JSON.stringify({
        activeId: '01234567-89ab-4cde-8fab-0123456789ab',
        connections: [
          {
            id: '01234567-89ab-4cde-8fab-0123456789ab',
            name: 'Loop',
            url: 'http://127.0.0.1:4937',
          },
        ],
      }),
    );
    const fixture = TestBed.createComponent(ChatPage);
    await fixture.whenStable();
    fixture.detectChanges();
    const host: HTMLElement = fixture.nativeElement;
    expect(host.querySelector('.golem-skeleton')).not.toBeNull();
    expect(host.querySelector('.message-skeleton')).not.toBeNull();
    expect(host.querySelector('.transcript .empty')).toBeNull();
    request.error(lists.failure);
    fixture.detectChanges();
    expect(host.querySelector('.chat-skeleton')).toBeNull();
    const text = host.textContent ?? '';
    expect(text).toContain('Connection problem. Your message list is out of date.');
    expect(text).toContain('Connect');
    expect(text).toContain('Loop');
    expect((fixture.nativeElement as HTMLElement).querySelector('.dot.live')).toBeNull();
    expect(text).not.toContain('No agents yet, create one');
  });

  it('keeps a listed bot when the supervisor phase is unavailable', async () => {
    lists.bots = [nimbus];
    localStorage.setItem(
      'fauve.connections',
      JSON.stringify({
        activeId: '01234567-89ab-4cde-8fab-0123456789ab',
        connections: [
          {
            id: '01234567-89ab-4cde-8fab-0123456789ab',
            name: 'Loop',
            url: 'http://127.0.0.1:4937',
          },
        ],
      }),
    );
    TestBed.inject(GatewaySupervisor).note('unavailable');
    const fixture = TestBed.createComponent(ChatPage);
    await fixture.whenStable();
    fixture.detectChanges();
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('Nimbus');
    expect(text).toContain('Loop');
    expect(text).not.toContain('Gateway unavailable');
    expect(text).not.toContain('Gateway external');
    expect(fixture.componentInstance.connectionStatus()).toContain('Connected to ');
    expect(
      (fixture.nativeElement as HTMLElement).querySelector('.dot.live')?.getAttribute('aria-label'),
    ).toBe('Connected');
    expect((fixture.nativeElement as HTMLElement).querySelector('fauve-bot-mascot')).toBeNull();
  });

  it('keeps the chat open with an offline banner and a pending message the user can undo', async () => {
    lists.bots = [nimbus];
    localStorage.setItem(
      'fauve.connections',
      JSON.stringify({
        activeId: '01234567-89ab-4cde-8fab-0123456789ab',
        connections: [
          {
            id: '01234567-89ab-4cde-8fab-0123456789ab',
            name: 'Loop',
            url: 'http://127.0.0.1:4937',
          },
        ],
      }),
    );
    const fixture = TestBed.createComponent(ChatPage);
    await fixture.whenStable();
    const facade = TestBed.inject(BotsFacade);
    facade.selectBot(nimbus.id);
    sends.turns = new Subject<ChatTurnSnapshot>();
    facade.send('are you there?');
    sends.turns.error(new GatewayRequestError('unavailable', 'Gateway unavailable'));
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('.connect-prompt')).toBeNull();
    expect(root.querySelector('[role="alert"]:not(#fauve-model-menu *)')).toBeNull();
    const status = root.querySelector('.outbox-status[role="status"]');
    expect(status?.querySelector('.offline-banner')?.textContent).toContain(
      "Loop is offline. Agents on this server can't reply until it's back.",
    );
    expect(status?.textContent).toContain('1 message waiting to send');
    expect(root.querySelector('.dot')?.getAttribute('aria-label')).toBe('Unavailable');
    expect(root.querySelector('[role="textbox"]')?.getAttribute('data-placeholder')).toContain(
      'server is offline',
    );
    expect(root.querySelector('aside .row')?.getAttribute('aria-label')).toBe(
      'Nimbus, offline, queued',
    );
    const entry = root.querySelector('ol.transcript > li.user.outbox-entry');
    expect(entry?.textContent).toContain('are you there?');
    expect(entry?.textContent).toContain('Not sent yet: waiting for the server');

    const undo = entry?.querySelector<HTMLButtonElement>('button[aria-label="Undo"]');
    const described = undo?.getAttribute('aria-describedby') ?? '';
    expect(root.querySelector(`[id="${described}"]`)?.textContent).toBe('are you there?');
    undo?.click();
    fixture.detectChanges();
    expect(root.querySelector('.outbox-entry')).toBeNull();
    expect(root.querySelector('.outbox-status[role="status"]')).not.toBeNull();
    expect(root.querySelector('.outbox-count')).toBeNull();
  });

  it('draws an image or a file queued behind a running reply, named on its waiting bubble', async () => {
    lists.bots = [nimbus];
    localStorage.setItem(
      'fauve.connections',
      JSON.stringify({
        activeId: '01234567-89ab-4cde-8fab-0123456789ab',
        connections: [
          {
            id: '01234567-89ab-4cde-8fab-0123456789ab',
            name: 'Loop',
            url: 'http://127.0.0.1:4937',
          },
        ],
      }),
    );
    const fixture = TestBed.createComponent(ChatPage);
    await fixture.whenStable();
    const facade = TestBed.inject(BotsFacade);
    facade.selectBot(nimbus.id);
    sends.turns = new Subject<ChatTurnSnapshot>();
    facade.send('working on it');
    expect(facade.send('Image', 'cG5n')).toBe(true);
    expect(
      facade.send('read this', undefined, true, undefined, [
        {
          name: 'notes.pdf',
          mimeType: 'application/pdf',
          dataBase64: 'JVBERi0=',
        },
      ]),
    ).toBe(true);
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    expect(root.textContent).not.toContain('Wait for the current reply');
    const waiting = [...root.querySelectorAll('ol.transcript > li.user.outbox-entry')].filter(
      (entry) => entry.textContent?.includes('Not sent yet'),
    );
    expect(waiting).toHaveLength(2);
    expect(waiting[0]?.querySelector('.outbox-file')?.getAttribute('aria-label')).toBe(
      'Attached: Image',
    );
    expect(waiting[1]?.querySelector('.outbox-file .attachment-name')?.textContent?.trim()).toBe(
      'notes.pdf',
    );
    expect(waiting[1]?.textContent).toContain('waiting for the current reply to finish');
  });

  it('draws a sent message at once as Sending, then swaps it for the stored row', async () => {
    lists.bots = [nimbus];
    localStorage.setItem(
      'fauve.connections',
      JSON.stringify({
        activeId: '01234567-89ab-4cde-8fab-0123456789ab',
        connections: [
          {
            id: '01234567-89ab-4cde-8fab-0123456789ab',
            name: 'Loop',
            url: 'http://127.0.0.1:4937',
          },
        ],
      }),
    );
    const fixture = TestBed.createComponent(ChatPage);
    await fixture.whenStable();
    const facade = TestBed.inject(BotsFacade);
    facade.selectBot(nimbus.id);
    sends.turns = new Subject<ChatTurnSnapshot>();
    facade.send('hello fauve');
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    const drawn = root.querySelector('ol.transcript > li.user.outbox-entry');
    expect(drawn?.textContent).toContain('hello fauve');
    expect(drawn?.textContent).toContain('Sending…');
    expect(drawn?.querySelector('button[aria-label="Undo"]')).toBeNull();
    expect(root.querySelector('.outbox-count')).toBeNull();

    const stored: ChatMessage = {
      id: facade.inflight()[0]?.id ?? '',
      botId: nimbus.id,
      role: 'user',
      content: 'hello fauve',
      createdAt: '2026-11-25T10:00:00.000Z',
      sourceDeviceId: null,
      screenshotId: null,
    };
    sends.turns.next({ messages: [stored], pendingApproval: null });
    fixture.detectChanges();
    expect(root.querySelector('.outbox-entry')).toBeNull();
    expect(root.textContent).toContain('hello fauve');
  });

  it('hides the quick actions on a reply still streaming and shows them once it is stored', async () => {
    localStorage.setItem(
      'fauve.connections',
      JSON.stringify({
        activeId: '01234567-89ab-4cde-8fab-0123456789ab',
        connections: [
          {
            id: '01234567-89ab-4cde-8fab-0123456789ab',
            name: 'Loop',
            url: 'http://127.0.0.1:4937',
          },
        ],
      }),
    );
    const fixture = TestBed.createComponent(ChatPage);
    await fixture.whenStable();
    const facade = TestBed.inject(BotsFacade);
    facade.selectBot(nimbus.id);
    sends.turns = new Subject<ChatTurnSnapshot>();
    facade.send('hi');
    const user: ChatMessage = {
      id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      botId: nimbus.id,
      role: 'user',
      content: 'hi',
      createdAt: '2026-11-08T10:00:00.000Z',
      sourceDeviceId: null,
      screenshotId: null,
    };
    const draft: ChatMessage = {
      ...user,
      id: 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff',
      role: 'assistant',
      content: 'Hel',
    };
    sends.turns.next({
      messages: [user, draft],
      pendingApproval: null,
      streaming: true,
      draftId: draft.id,
    });
    fixture.detectChanges();
    const rows = (): boolean[] =>
      [
        ...(fixture.nativeElement as HTMLElement).querySelectorAll(
          'ol.transcript > li.user, ol.transcript > li.assistant',
        ),
      ].map((row) => row.querySelector('.message-actions') !== null);
    expect(rows()).toEqual([true, false]);

    FakeLoadMessages.stored = [user, { ...draft, content: 'Hello' }];
    sends.turns.next({ messages: FakeLoadMessages.stored, pendingApproval: null });
    sends.turns.complete();
    fixture.detectChanges();
    expect(rows()).toEqual([true, true]);
  });

  it('keeps the quick actions on a message the turn already stored, mid-turn', async () => {
    localStorage.setItem(
      'fauve.connections',
      JSON.stringify({
        activeId: '01234567-89ab-4cde-8fab-0123456789ab',
        connections: [
          {
            id: '01234567-89ab-4cde-8fab-0123456789ab',
            name: 'Loop',
            url: 'http://127.0.0.1:4937',
          },
        ],
      }),
    );
    const fixture = TestBed.createComponent(ChatPage);
    await fixture.whenStable();
    const facade = TestBed.inject(BotsFacade);
    facade.selectBot(nimbus.id);
    sends.turns = new Subject<ChatTurnSnapshot>();
    facade.send('hi');
    const user: ChatMessage = {
      id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      botId: nimbus.id,
      role: 'user',
      content: 'hi',
      createdAt: '2026-11-08T10:00:00.000Z',
      sourceDeviceId: null,
      screenshotId: null,
    };
    const stored: ChatMessage = {
      ...user,
      id: 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff',
      role: 'assistant',
      content: 'Reading it now.',
    };
    sends.turns.next({
      messages: [user, stored],
      pendingApproval: null,
      streaming: true,
      draftId: null,
    });
    fixture.detectChanges();
    const rows = (): boolean[] =>
      [
        ...(fixture.nativeElement as HTMLElement).querySelectorAll(
          'ol.transcript > li.user, ol.transcript > li.assistant',
        ),
      ].map((row) => row.querySelector('.message-actions') !== null);
    expect(rows()).toEqual([true, true]);
  });

  it('starts fresh activity when the next queued turn takes over in the same render', async () => {
    const { fixture, host } = await openChat([]);
    const facade = TestBed.inject(BotsFacade);
    const first = new Subject<ChatTurnSnapshot>();
    sends.turns = first;
    try {
      facade.send('first');
      fixture.detectChanges();
      first.next({ messages: [], pendingApproval: null, streaming: true, status: 'Web search' });
      fixture.detectChanges();
      const working = host.querySelector('fauve-working-row')!;
      expect(working.textContent).not.toContain(nimbus.name);
      expect(working.querySelector('details')?.open).toBe(false);
      working.querySelector('button')!.click();
      fixture.detectChanges();
      expect(working.querySelector('.status')).toBeNull();
      expect(facade.send('second')).toBe(true);
      sends.turns = new Subject<ChatTurnSnapshot>();
      first.complete();
      fixture.detectChanges();
      const row = host.querySelector('fauve-working-row');
      expect(row?.textContent).toContain('Reading your message');
      expect(row?.querySelector('details')).toBeNull();
    } finally {
      sends.turns.complete();
      fixture.destroy();
    }
  });

  it('keeps the working timer when the owner switches chats and comes back', async () => {
    const { fixture, host } = await openChat([]);
    const facade = TestBed.inject(BotsFacade);
    sends.turns = new Subject<ChatTurnSnapshot>();
    try {
      facade.send('hi');
      fixture.detectChanges();
      await new Promise((resolve) => setTimeout(resolve, 1100));
      fixture.detectChanges();
      const elapsed = (): string | undefined =>
        host.querySelector('fauve-working-row .elapsed')?.textContent?.trim();
      expect(elapsed()).toBe('1s');

      facade.selectBot(doctorId);
      fixture.detectChanges();
      expect(host.querySelector('fauve-working-row')).toBeNull();

      facade.selectBot(nimbus.id);
      fixture.detectChanges();
      expect(elapsed()).toBe('1s');
    } finally {
      sends.turns.complete();
      fixture.destroy();
    }
  });

  describe('reaction rows', () => {
    const connected = JSON.stringify({
      activeId: '01234567-89ab-4cde-8fab-0123456789ab',
      connections: [
        { id: '01234567-89ab-4cde-8fab-0123456789ab', name: 'Loop', url: 'http://127.0.0.1:4937' },
      ],
    });
    const first: ChatMessage = {
      id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      botId: nimbus.id,
      role: 'assistant',
      content: 'first',
      createdAt: '2026-11-08T10:00:00.000Z',
      sourceDeviceId: null,
      screenshotId: null,
    };
    const second: ChatMessage = { ...first, id: 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff' };
    let scrolled: Element[];
    let failNext: boolean;

    async function open(stored: ChatMessage[]) {
      scrolled = [];
      failNext = false;
      HTMLElement.prototype.scrollIntoView = function (this: Element) {
        scrolled.push(this);
      };
      TestBed.overrideProvider(MessageActionsPort, {
        useValue: {
          react: (_botId: string, messageId: string, reactions: MessageReaction[]) => {
            if (failNext) {
              return throwError(() => new Error('nope'));
            }
            FakeLoadMessages.stored = FakeLoadMessages.stored.map((row) =>
              row.id === messageId ? { ...row, reactions } : row,
            );
            return of(FakeLoadMessages.stored.find((row) => row.id === messageId));
          },
        },
      });
      lists.bots = [nimbus];
      localStorage.setItem('fauve.connections', connected);
      FakeLoadMessages.stored = stored;
      const fixture = TestBed.createComponent(ChatPage);
      await fixture.whenStable();
      TestBed.inject(BotsFacade).selectBot(nimbus.id);
      await fixture.whenStable();
      fixture.detectChanges();
      return fixture;
    }

    const rowOf = (element: Element) => element.closest('li')?.getAttribute('data-message-id');

    afterEach(() => {
      delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
    });

    it('scrolls a newly added reaction row into view', async () => {
      const fixture = await open([first]);
      fixture.componentInstance.react(first, '👍');
      await fixture.whenStable();
      fixture.detectChanges();
      await fixture.whenStable();
      expect(scrolled.map(rowOf)).toEqual([first.id]);
      expect(scrolled[0]?.classList.contains('message-reactions')).toBe(true);
    });

    it('offers the angry reaction last in the picker and sends it (ADR 0211)', async () => {
      const fixture = await open([first]);
      fixture.componentInstance.picker.set({ messageId: first.id, kind: 'react' });
      fixture.detectChanges();
      const host = fixture.nativeElement as HTMLElement;
      const buttons = [
        ...host.querySelectorAll<HTMLButtonElement>('.message-picker button:not(.cancel)'),
      ];
      expect(buttons.map((button) => button.textContent?.trim())).toEqual([
        '👍',
        '❤️',
        '😂',
        '😮',
        '😢',
        '🙏',
        '😠',
      ]);
      const angry = buttons.at(-1);
      angry?.click();
      await fixture.whenStable();
      fixture.detectChanges();
      await fixture.whenStable();
      expect(FakeLoadMessages.stored.find((row) => row.id === first.id)?.reactions).toEqual(['😠']);
      expect(host.querySelector('.message-reactions button')?.textContent?.trim()).toBe('😠');
    });

    it('does not scroll when a reaction is removed', async () => {
      const fixture = await open([{ ...first, reactions: ['👍'] }]);
      fixture.componentInstance.react({ ...first, reactions: ['👍'] }, '👍');
      await fixture.whenStable();
      fixture.detectChanges();
      await fixture.whenStable();
      expect(scrolled).toEqual([]);
    });

    it('never scrolls to a reaction that failed to save, even after later changes', async () => {
      const liked = { ...first, reactions: ['❤️'] as MessageReaction[] };
      const fixture = await open([liked]);
      failNext = true;
      fixture.componentInstance.react(liked, '👍');
      await fixture.whenStable();
      sends.turns = new Subject<ChatTurnSnapshot>();
      TestBed.inject(BotsFacade).send('next');
      sends.turns.next({
        messages: [liked, { ...second, role: 'user', content: 'next' }],
        pendingApproval: null,
        streaming: true,
      });
      fixture.detectChanges();
      await fixture.whenStable();
      expect(scrolled).toEqual([]);
    });
  });

  it('offers a jump to the first or the latest message only away from that end', async () => {
    const pebble: Bot = { ...nimbus, id: '11111111-2222-4333-8444-555555555555', name: 'Pebble' };
    lists.bots = [nimbus, pebble];
    localStorage.setItem(
      'fauve.connections',
      JSON.stringify({
        activeId: '01234567-89ab-4cde-8fab-0123456789ab',
        connections: [
          {
            id: '01234567-89ab-4cde-8fab-0123456789ab',
            name: 'Loop',
            url: 'http://127.0.0.1:4937',
          },
        ],
      }),
    );
    const fixture = TestBed.createComponent(ChatPage);
    await fixture.whenStable();
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const list = host.querySelector('ol.transcript');
    if (!(list instanceof HTMLOListElement)) {
      throw new Error('no transcript');
    }
    Object.defineProperty(list, 'scrollHeight', { value: 1000 });
    Object.defineProperty(list, 'clientHeight', { value: 100 });
    TestBed.inject(BotsFacade).selectBot(nimbus.id);
    await fixture.whenStable();
    const first = () =>
      host.querySelector<HTMLButtonElement>('button[aria-label="Go to the first message"]');
    const latest = () =>
      host.querySelector<HTMLButtonElement>('button[aria-label="Jump to the latest message"]');
    const scrollTo = async (top: number) => {
      list.scrollTop = top;
      list.dispatchEvent(new Event('scroll'));
      fixture.detectChanges();
      await fixture.whenStable();
    };

    await scrollTo(900);
    expect(latest()).toBeNull();
    expect(first()).not.toBeNull();

    await scrollTo(400);
    expect(latest()).not.toBeNull();
    expect(first()).not.toBeNull();

    await scrollTo(0);
    expect(first()).toBeNull();
    latest()?.click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(list.scrollTop).toBe(1000);

    first()?.click();
    expect(list.scrollTop).toBe(0);
    TestBed.inject(BotsFacade).selectBot(nimbus.id);
  });

  it('jumps to the newest message on a bot switch and on a send, even while reading back', async () => {
    const pebble: Bot = { ...nimbus, id: '11111111-2222-4333-8444-555555555555', name: 'Pebble' };
    lists.bots = [nimbus, pebble];
    localStorage.setItem(
      'fauve.connections',
      JSON.stringify({
        activeId: '01234567-89ab-4cde-8fab-0123456789ab',
        connections: [
          {
            id: '01234567-89ab-4cde-8fab-0123456789ab',
            name: 'Loop',
            url: 'http://127.0.0.1:4937',
          },
        ],
      }),
    );
    const fixture = TestBed.createComponent(ChatPage);
    await fixture.whenStable();
    fixture.detectChanges();
    const list = (fixture.nativeElement as HTMLElement).querySelector('ol.transcript');
    if (!(list instanceof HTMLOListElement)) {
      throw new Error('no transcript');
    }
    Object.defineProperty(list, 'scrollHeight', { value: 1000 });
    Object.defineProperty(list, 'clientHeight', { value: 100 });
    TestBed.inject(BotsFacade).selectBot(nimbus.id);
    await fixture.whenStable();
    expect(list.scrollTop).toBe(1000);

    list.scrollTop = 0;
    list.dispatchEvent(new Event('scroll'));
    TestBed.inject(BotsFacade).send('another turn');
    await fixture.whenStable();
    expect(list.scrollTop).toBe(1000);

    list.scrollTop = 0;
    list.dispatchEvent(new Event('scroll'));
    TestBed.inject(BotsFacade).selectBot(pebble.id);
    await fixture.whenStable();
    expect(list.scrollTop).toBe(1000);

    fixture.detectChanges();
    const look = mascotAppearance(pebble.id, pebble.appearance ?? null);
    expect(list.style.getPropertyValue('--bot-bubble')).toBe(botBubble(look.eyes));
    expect(list.style.getPropertyValue('--bot-edge')).toBe(look.eyes);
    TestBed.inject(BotsFacade).selectBot(nimbus.id);
    await fixture.whenStable();
    fixture.detectChanges();
    expect(list.style.getPropertyValue('--bot-bubble')).toBe(
      botBubble(mascotAppearance(nimbus.id, nimbus.appearance ?? null).eyes),
    );
  });

  it('names the server from the connect prompt', async () => {
    const fixture = TestBed.createComponent(ChatPage);
    await fixture.whenStable();
    fixture.componentInstance.onServerName(inputEvent('  Mac mini  '));
    await fixture.componentInstance.connect(new Event('submit'));
    fixture.detectChanges();
    expect(fixture.componentInstance.server().name).toBe('Mac mini');
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Mac mini');
  });

  it('opens the bot settings from the tab and saves a new look', async () => {
    lists.bots = [nimbus];
    localStorage.setItem(
      'fauve.connections',
      JSON.stringify({
        activeId: '01234567-89ab-4cde-8fab-0123456789ab',
        connections: [
          {
            id: '01234567-89ab-4cde-8fab-0123456789ab',
            name: 'Loop',
            url: 'http://127.0.0.1:4937',
          },
        ],
      }),
    );
    const fixture = TestBed.createComponent(ChatPage);
    await fixture.whenStable();
    TestBed.inject(BotsFacade).selectBot(nimbus.id);
    await fixture.whenStable();
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('[aria-label="Approvals"]')).toBeNull();
    const tab = root.querySelector<HTMLButtonElement>('button.tab');
    expect(tab?.getAttribute('aria-label')).toContain('Agent: Nimbus');
    tab?.click();
    fixture.detectChanges();
    const items = (): (string | null)[] =>
      [...root.querySelectorAll('.golem-menu button')].map((button) =>
        button.getAttribute('data-item'),
      );
    expect(items()).toEqual(['browser', 'golem']);
    root.querySelector<HTMLButtonElement>('.golem-menu [data-item="golem"]')?.click();
    fixture.detectChanges();
    expect(root.querySelector('[aria-label="Agent settings"]')).not.toBeNull();
    expect(
      root.querySelector('.golem-menu [data-item="golem"]')?.getAttribute('aria-current'),
    ).toBe('true');
    TestBed.inject(SidebarState).openTabs.set(['routines']);
    fixture.detectChanges();
    expect(items()).toEqual(['routines', 'browser', 'golem']);
    expect(root.querySelector('.golem-menu .menu-heading')?.textContent).toContain('Open tabs');

    const panel = fixture.debugElement.query(By.directive(BotPanel)).injector.get(BotPanel);
    updates.patches = [];
    panel.onBotName(inputEvent('  Atlas  '));
    panel.onBotName(inputEvent('   '));
    expect(updates.patches).toEqual([{ name: 'Atlas' }]);
  });

  it('shows every card the open golem waits on in the chat, oldest first, once each', async () => {
    lists.bots = [nimbus];
    const listed: Approval = {
      id: 'dddddddd-eeee-4fff-8000-222222222222',
      botId: nimbus.id,
      action: 'write_file',
      riskLevel: 'medium',
      argsSummary: 'write_file notes/routine.txt (1 bytes)',
      status: 'pending',
      createdAt: '2026-11-03T21:05:00.000Z',
      expiresAt: '2026-11-03T21:07:00.000Z',
      decidedAt: null,
    };
    const live: Approval = {
      ...listed,
      id: 'cccccccc-dddd-4eee-8fff-111111111111',
      argsSummary: 'write_file notes/turn.txt (1 bytes)',
      createdAt: '2026-11-03T21:06:00.000Z',
    };
    const otherBot: Approval = {
      ...listed,
      id: 'eeeeeeee-ffff-4000-8111-333333333333',
      botId: '7a2d2f4b-8c3e-4d9f-8b21-22c3d4e5f607',
      argsSummary: 'write_file notes/elsewhere.txt (1 bytes)',
    };
    pending.approvals = [live, listed, otherBot];
    sends.live = live;
    localStorage.setItem(
      'fauve.connections',
      JSON.stringify({
        activeId: '01234567-89ab-4cde-8fab-0123456789ab',
        connections: [
          {
            id: '01234567-89ab-4cde-8fab-0123456789ab',
            name: 'Loop',
            url: 'http://127.0.0.1:4937',
          },
        ],
      }),
    );
    const fixture = TestBed.createComponent(ChatPage);
    await fixture.whenStable();
    const facade = TestBed.inject(BotsFacade);
    facade.selectBot(nimbus.id);
    facade.send('write a file');
    await fixture.whenStable();
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const cards = [...root.querySelectorAll('ol [aria-label^="Approval: "]')].map(
      (card) => card.querySelector('.approval-args')?.textContent,
    );
    expect(cards).toEqual([listed.argsSummary, live.argsSummary]);
    root.querySelector<HTMLButtonElement>('button.tab')?.click();
    fixture.detectChanges();
    expect(root.querySelector('button.tab')?.getAttribute('aria-label')).not.toContain('approval');
    expect(root.querySelector('button.tab .badge')).toBeNull();
    expect(root.querySelector('.golem-menu')?.textContent).not.toContain('approval');
  });

  it('shows the Working row for a turn of the golem itself, not for a card a routine raised', async () => {
    lists.bots = [nimbus];
    pending.approvals = [
      {
        id: 'dddddddd-eeee-4fff-8000-222222222222',
        botId: nimbus.id,
        action: 'write_file',
        riskLevel: 'medium',
        argsSummary: 'write_file notes/routine.txt (1 bytes)',
        status: 'pending',
        createdAt: '2026-11-03T21:05:00.000Z',
        expiresAt: '2026-11-03T21:07:00.000Z',
        decidedAt: null,
      },
    ];
    localStorage.setItem(
      'fauve.connections',
      JSON.stringify({
        activeId: '01234567-89ab-4cde-8fab-0123456789ab',
        connections: [
          {
            id: '01234567-89ab-4cde-8fab-0123456789ab',
            name: 'Loop',
            url: 'http://127.0.0.1:4937',
          },
        ],
      }),
    );
    const fixture = TestBed.createComponent(ChatPage);
    await fixture.whenStable();
    TestBed.inject(BotsFacade).selectBot(nimbus.id);
    await fixture.whenStable();
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelectorAll('ol [aria-label^="Approval: "]')).toHaveLength(1);
    expect(root.querySelector('fauve-working-row')).toBeNull();

    const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 120_000);
    sends.turns = new Subject<ChatTurnSnapshot>();
    TestBed.inject(BotsFacade).send('and also this');
    sends.turns.next({ messages: [], pendingApproval: null });
    fixture.detectChanges();
    expect(root.querySelector('fauve-working-row')).not.toBeNull();
    expect(root.querySelector('fauve-working-row .elapsed')?.textContent?.trim()).toBe('0s');
    expect(root.querySelectorAll('ol [aria-label^="Approval: "]')).toHaveLength(1);
    later.mockRestore();
  });

  it('shows the Working row for a turn another golem started, until the gateway says it ended', async () => {
    lists.bots = [nimbus];
    localStorage.setItem(
      'fauve.connections',
      JSON.stringify({
        activeId: '01234567-89ab-4cde-8fab-0123456789ab',
        connections: [
          {
            id: '01234567-89ab-4cde-8fab-0123456789ab',
            name: 'Loop',
            url: 'http://127.0.0.1:4937',
          },
        ],
      }),
    );
    const fixture = TestBed.createComponent(ChatPage);
    await fixture.whenStable();
    const facade = TestBed.inject(BotsFacade);
    facade.selectBot(nimbus.id);
    await fixture.whenStable();
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('fauve-working-row')).toBeNull();

    facade.markWorking(nimbus.id, true);
    fixture.detectChanges();
    expect(root.querySelector('fauve-working-row .status')?.textContent?.trim()).toBe(
      'Working on it',
    );

    const startedAt = new Date(Date.now() - 15000).toISOString();
    const assignment = { id: 'ask-1', kind: 'ask' as const, label: 'Jeff: research', startedAt };
    facade.markTurns(nimbus.id, [{ ...assignment, status: 'Checking sources' }]);
    fixture.detectChanges();
    expect(root.querySelector('fauve-working-row .status')?.textContent?.trim()).toBe(
      'Checking sources',
    );
    expect(fixture.componentInstance.workingRows()[0]?.startedAt).toBe(Date.parse(startedAt));
    facade.markTurns(nimbus.id, [
      { ...assignment, status: 'Reading the results' },
      { ...assignment, id: 'tag-2', kind: 'tag', status: 'Opening the map' },
    ]);
    fixture.detectChanges();
    expect(
      [...root.querySelectorAll('fauve-working-row .status')].map((row) => row.textContent?.trim()),
    ).toEqual(['Reading the results', 'Opening the map']);

    facade.markWorking(nimbus.id, false);
    fixture.detectChanges();
    expect(root.querySelector('fauve-working-row')).toBeNull();
  });

  describe('a golem that works in several sessions', () => {
    const ci = '11111111-1111-4111-8111-111111111111';
    const board = '22222222-2222-4222-8222-222222222222';
    const session = (id: string, title: string, state: GolemSession['state']): GolemSession => ({
      id,
      botId: nimbus.id,
      title,
      intent: '',
      progress: '',
      entities: [],
      openQuestion: null,
      state,
      done: false,
      createdAt: '2026-11-25T10:00:00.000Z',
      lastActivityAt: '2026-11-25T10:00:00.000Z',
      closedAt: null,
      digest: null,
      notes: 0,
    });
    const row = (
      id: string,
      role: ChatMessage['role'],
      content: string,
      sessionId?: string,
    ): ChatMessage => ({
      id,
      botId: nimbus.id,
      role,
      content,
      createdAt: '2026-11-25T10:00:00.000Z',
      sourceDeviceId: null,
      screenshotId: null,
      ...(sessionId === undefined ? {} : { sessionId }),
    });
    const m1 = 'aaaaaaaa-0000-4000-8000-000000000001';
    const m2 = 'aaaaaaaa-0000-4000-8000-000000000002';
    const m3 = 'aaaaaaaa-0000-4000-8000-000000000003';
    const m4 = 'aaaaaaaa-0000-4000-8000-000000000004';
    const m5 = 'aaaaaaaa-0000-4000-8000-000000000005';

    async function open(): Promise<{ root: HTMLElement; fixture: ComponentFixture<ChatPage> }> {
      lists.bots = [nimbus];
      localStorage.setItem(
        'fauve.connections',
        JSON.stringify({
          activeId: '01234567-89ab-4cde-8fab-0123456789ab',
          connections: [
            {
              id: '01234567-89ab-4cde-8fab-0123456789ab',
              name: 'Loop',
              url: 'http://127.0.0.1:4937',
            },
          ],
        }),
      );
      sessionsPort.listed = {
        sessions: [
          session(ci, 'Fix CI on #229', 'running'),
          session(board, 'Board dropdowns', 'idle'),
        ],
        choices: [],
      };
      FakeLoadMessages.stored = [
        row(m1, 'user', 'fix CI', ci),
        row(m2, 'assistant', 'On it.', ci),
        row(m3, 'user', 'the dropdowns', board),
        row(m4, 'assistant', 'Looking.', board),
        row(m5, 'user', 'something else'),
      ];
      const fixture = TestBed.createComponent(ChatPage);
      await fixture.whenStable();
      TestBed.inject(BotsFacade).selectBot(nimbus.id);
      await fixture.whenStable();
      fixture.detectChanges();
      return { root: fixture.nativeElement as HTMLElement, fixture };
    }

    const marks = (root: HTMLElement): string[] =>
      [...root.querySelectorAll('.session-mark')].map((mark) => mark.textContent?.trim() ?? '');

    it('names the session on the first message of each run, and shows one session alone on a press', async () => {
      const { root, fixture } = await open();
      expect(marks(root)).toEqual(['Fix CI on #229', 'Board dropdowns']);
      const first = root.querySelector<HTMLButtonElement>('.session-mark');
      expect(first?.getAttribute('aria-label')).toBe(
        'Session Fix CI on #229, working. Show only this session',
      );
      expect(first?.getAttribute('aria-pressed')).toBe('false');
      first?.click();
      fixture.detectChanges();
      expect(root.querySelectorAll('.transcript > li[data-message-id]')).toHaveLength(2);
      expect(root.querySelector('.session-mark')?.getAttribute('aria-pressed')).toBe('true');
      expect(
        root.querySelector('fauve-session-strip .strip-toggle')?.getAttribute('aria-expanded'),
      ).toBe('false');
      expect(root.querySelector('fauve-session-strip .strip-summary')?.textContent?.trim()).toBe(
        'Auto · 2 sessions',
      );
      expect(root.querySelector('fauve-session-strip .strip')).toBeNull();
      expect(root.querySelector('fauve-session-strip .filter-note')?.textContent).toContain(
        'Showing only Fix CI on #229',
      );
      root.querySelector<HTMLButtonElement>('fauve-session-strip .filter-note button')?.click();
      fixture.detectChanges();
      expect(root.querySelectorAll('.transcript > li[data-message-id]')).toHaveLength(5);
    });

    it('sends a Quick Ask alongside a queued message and keeps the original queue intact', async () => {
      const { root, fixture } = await open();
      const facade = TestBed.inject(SessionsFacade);
      sessionsPort.listed = {
        ...sessionsPort.listed,
        queued: [{ messageId: m3, reason: 'capacity', limit: 1 }],
      };
      facade.load();
      fixture.detectChanges();
      const send = vi.spyOn(TestBed.inject(BotsFacade), 'send').mockReturnValue(true);
      const button = root.querySelector<HTMLButtonElement>('.quick-ask')!;
      expect(button.textContent).toContain('Quick Ask');
      button.click();
      fixture.detectChanges();
      const field = root.querySelector<HTMLInputElement>('.quick-question input')!;
      field.value = ' What is blocking this? ';
      field.dispatchEvent(new Event('input'));
      field.form!.dispatchEvent(new Event('submit', { cancelable: true }));
      fixture.detectChanges();
      expect(send).toHaveBeenCalledWith(
        '/btw What is blocking this?',
        undefined,
        expect.objectContaining({ id: m3 }),
      );
      expect(facade.queued().has(m3)).toBe(true);
      expect(root.querySelector('.quick-question')).toBeNull();
    });

    it('shows why each message waits and removes the notice when it starts', async () => {
      const { root, fixture } = await open();
      const facade = TestBed.inject(SessionsFacade);
      sessionsPort.listed = {
        ...sessionsPort.listed,
        atCapacity: 4,
        queued: [
          { messageId: m3, reason: 'capacity', limit: 4 },
          { messageId: m5, reason: 'busy' },
        ],
      };
      facade.load();
      fixture.detectChanges();
      const text = (id: string) =>
        root.querySelector('[data-message-id="' + id + '"] .session-queue[role=status]')
          ?.textContent;
      expect(root.querySelector('.session-limit')?.textContent).toContain('limit reached (4)');
      expect(text(m3)).toContain('Session limit reached (4)');
      expect(text(m5)).toContain('after the current task');
      expect(text(m1)).toBeUndefined();
      sessionsPort.listed = { ...sessionsPort.listed, atCapacity: undefined, queued: [] };
      facade.load();
      fixture.detectChanges();
      expect(root.querySelector('.session-queue, .session-limit')).toBeNull();
    });

    it('reveals a saved message outside the active session filter', async () => {
      const { root, fixture } = await open();
      const sessions = TestBed.inject(SessionsFacade);
      sessions.toggleFilter(board);
      fixture.detectChanges();
      expect(root.querySelector(`[data-message-id="${m2}"]`)).toBeNull();
      TestBed.inject(MessageTarget).want({ kind: 'chat', placeId: nimbus.id, id: m2 });
      await fixture.whenStable();
      expect(sessions.filter()).toBeNull();
      expect(root.querySelector(`[data-message-id="${m2}"]`)).toBe(document.activeElement);
    });

    it('still shows the quote of a reply whose target is in another session', async () => {
      const { root, fixture } = await open();
      FakeLoadMessages.stored = [
        ...FakeLoadMessages.stored,
        {
          ...row('aaaaaaaa-0000-4000-8000-000000000006', 'user', 'same here', board),
          replyToId: m2,
        },
      ];
      TestBed.inject(BotsFacade).syncBot(nimbus.id);
      await fixture.whenStable();
      TestBed.inject(SessionsFacade).toggleFilter(board);
      fixture.detectChanges();
      expect(root.querySelectorAll('.transcript > li[data-message-id]')).toHaveLength(3);
      expect(root.querySelector('.message-quote')?.textContent).toBe('On it.');
    });

    it('sends a generated button action to its own session without asking', async () => {
      const { fixture, root } = await open();
      FakeLoadMessages.stored = [
        row(
          m2,
          'assistant',
          '```fauve-ui\n{"ui":[{"type":"button","label":"Retry","action":{"send":"Try again"}}]}\n```',
          ci,
        ),
      ];
      const facade = TestBed.inject(BotsFacade);
      facade.syncBot(nimbus.id);
      await fixture.whenStable();
      fixture.detectChanges();
      const send = vi.spyOn(facade, 'send').mockReturnValue(true);
      root.querySelector<HTMLButtonElement>('.ui-button')?.click();
      expect(send).toHaveBeenCalledWith('Try again', undefined, false, ci);
      expect(root.querySelector('fauve-route-choice')).toBeNull();
    });

    it.each(['click', 'Escape'])('restores a cancelled pick via %s', async (action) => {
      const { fixture, root } = await open();
      sessionsPort.listed = {
        ...sessionsPort.listed,
        choices: [{ messageId: m5, choices: [{ to: ci, title: 'Fix CI' }] }],
      };
      TestBed.inject(SessionChanges).tell(nimbus.id);
      await fixture.whenStable();
      fixture.detectChanges();
      if (action === 'click')
        root.querySelector<HTMLButtonElement>('fauve-route-choice .cancel')?.click();
      else document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await fixture.whenStable();
      expect(sessionsPort.picks).toEqual([[m5, null]]);
      expect(root.querySelector('[contenteditable]')?.textContent).toContain('something else');
    });

    it('asks which session a message is for, and sends the pick', async () => {
      const { root, fixture } = await open();
      expect(root.querySelector('fauve-route-choice')).toBeNull();
      sessionsPort.listed = {
        ...sessionsPort.listed,
        choices: [
          {
            messageId: m5,
            choices: [
              { to: ci, title: 'Fix CI on #229' },
              { to: 'new', title: 'New session' },
            ],
          },
        ],
      };
      TestBed.inject(SessionChanges).tell(nimbus.id);
      await fixture.whenStable();
      fixture.detectChanges();
      const card = root.querySelector('fauve-route-choice');
      expect(card?.getAttribute('role')).toBe('group');
      expect(card?.querySelector('header')?.textContent).toContain('Which task do you mean?');
      expect(card?.querySelector('.excerpt')?.textContent).toBe('“something else”');
      expect(card?.querySelector('.state')?.textContent).toBe('working');
      const options = [...(card?.querySelectorAll('button') ?? [])];
      expect(card?.querySelector('.task strong')?.textContent).toBe('Fix CI on #229');
      expect(options.slice(1).map((option) => option.textContent?.trim())).toEqual([
        'New session',
        'Cancel',
      ]);
      options[1]?.click();
      await fixture.whenStable();
      fixture.detectChanges();
      expect(sessionsPort.picks).toEqual([[m5, 'new']]);
      expect(root.querySelector('fauve-route-choice')).toBeNull();
    });

    it('moves a message to another session from its menu', async () => {
      const { root, fixture } = await open();
      const page = fixture.componentInstance;
      const message = FakeLoadMessages.stored[0];
      if (message === undefined) {
        throw new Error('no message');
      }
      page.picker.set({ messageId: message.id, kind: 'move' });
      fixture.detectChanges();
      const picker = root.querySelector('.message-picker');
      expect(picker?.getAttribute('aria-label')).toBe('Move to session');
      const targets = [...(picker?.querySelectorAll('button') ?? [])];
      expect(targets.map((target) => target.textContent?.trim())).toEqual([
        'Board dropdowns',
        'New session',
        'Cancel',
      ]);
      targets[0]?.click();
      await fixture.whenStable();
      fixture.detectChanges();
      expect(sessionsPort.picks).toEqual([[m1, board]]);
      expect(root.querySelector('.message-picker')).toBeNull();
    });

    it('shows a live greeting only while its session is writing', async () => {
      const { root, fixture } = await open();
      const facade = TestBed.inject(BotsFacade);
      facade.markWorking(nimbus.id, true);
      const turn = {
        id: 'greeting',
        kind: 'chat' as const,
        label: 'test',
        startedAt: new Date().toISOString(),
        sessionId: ci,
        status: 'Thinking',
      };
      facade.markTurns(nimbus.id, [{ ...turn, preview: 'Bonjour Sam' }]);
      fixture.detectChanges();
      expect(root.querySelector('fauve-working-row .status')?.textContent?.trim()).toBe(
        'Bonjour Sam',
      );
      facade.markTurns(nimbus.id, [turn]);
      fixture.detectChanges();
      expect(root.querySelector('fauve-working-row')?.textContent).not.toContain('Bonjour Sam');
    });

    it('limits progress and stop controls to the session being read', async () => {
      const { root, fixture } = await open();
      const facade = TestBed.inject(BotsFacade);
      facade.markWorking(nimbus.id, true);
      const turn = {
        id: 'foreign',
        kind: 'chat' as const,
        label: 'Board dropdowns',
        startedAt: new Date().toISOString(),
        status: 'Drawing the menu',
        sessionId: board,
      };
      facade.markTurns(nimbus.id, [turn]);
      TestBed.inject(SessionsFacade).toggleFilter(ci);
      fixture.detectChanges();
      expect(root.querySelector('fauve-working-row')).toBeNull();
      const composer = fixture.debugElement
        .query(By.directive(ChatComposer))
        .injector.get(ChatComposer);
      expect(composer.availableTurns()).toEqual([]);
      TestBed.inject(ComputerControlStore).updateKeyedOne('CONTROLS', nimbus.id, {
        computer: { id: 'mac-1', name: 'Mac mini' },
        active: true,
        stopped: false,
      });
      fixture.detectChanges();
      expect(root.querySelector('fauve-machine-control-banner button.stop')?.textContent).toContain(
        'Stop machine control',
      );
      const local = {
        ...turn,
        id: 'local',
        sessionId: ci,
        label: 'CI',
        status: 'Reading the logs',
      };
      facade.markTurns(nimbus.id, [turn, local]);
      fixture.detectChanges();
      expect(root.querySelectorAll('fauve-working-row')).toHaveLength(1);
      expect(root.querySelector('fauve-working-row')?.textContent).toContain('Reading the logs');
      expect(composer.availableTurns()).toEqual([local]);
      TestBed.inject(SessionsFacade).clearFilter();
      fixture.detectChanges();
      expect(root.querySelectorAll('fauve-working-row')).toHaveLength(2);
      expect(composer.availableTurns()).toEqual([turn, local]);
    });

    it('shows one working row per session at work, each with its own status', async () => {
      const { root, fixture } = await open();
      const facade = TestBed.inject(BotsFacade);
      facade.markWorking(nimbus.id, true);
      facade.markTurns(nimbus.id, [
        {
          id: 't-1',
          kind: 'chat',
          label: 'Fix CI on #229',
          startedAt: new Date().toISOString(),
          sessionId: ci,
          status: 'Reading the logs',
        },
        {
          id: 't-2',
          kind: 'chat',
          label: 'Board dropdowns',
          startedAt: new Date().toISOString(),
          sessionId: board,
        },
      ]);
      fixture.detectChanges();
      expect(
        [...root.querySelectorAll('fauve-working-row .status')].map((status) =>
          status.textContent?.trim(),
        ),
      ).toEqual(['Reading the logs', 'Working on it']);
      expect(root.querySelector('fauve-working-row')?.textContent).not.toContain('Fix CI on #229');

      facade.markTurns(nimbus.id, [
        {
          id: 't-1',
          kind: 'chat',
          label: 'Fix CI on #229',
          startedAt: new Date().toISOString(),
          sessionId: ci,
        },
        { id: 't-3', kind: 'routine', label: 'Morning check', startedAt: new Date().toISOString() },
      ]);
      fixture.detectChanges();
      expect(
        [...root.querySelectorAll('fauve-working-row .status')].map((status) =>
          status.textContent?.trim(),
        ),
      ).toEqual(['Working on it', 'Working on it']);
    });

    it('shows only the phrase when a session status comes with its title in front', async () => {
      const { root, fixture } = await open();
      const facade = TestBed.inject(BotsFacade);
      const title = 'https://github.com/examples/fauve This repo should be renam…';
      facade.markWorking(nimbus.id, true);
      facade.markTurns(nimbus.id, [
        {
          id: 't-1',
          kind: 'chat',
          label: title,
          startedAt: new Date().toISOString(),
          sessionId: ci,
          status: `${title} · Handing off a task`,
        },
      ]);
      fixture.detectChanges();
      expect(
        [...root.querySelectorAll('fauve-working-row .status')].map((status) =>
          status.textContent?.trim(),
        ),
      ).toEqual(['Handing off a task']);
      expect(root.querySelector('fauve-working-row')?.textContent).not.toContain('github.com');
    });
  });

  it('shows the card, not the Working row, while a turn another golem started waits on it', async () => {
    lists.bots = [nimbus];
    pending.approvals = [
      {
        id: 'dddddddd-eeee-4fff-8000-333333333333',
        botId: nimbus.id,
        action: 'write_file',
        riskLevel: 'medium',
        argsSummary: 'write_file notes/tagged.txt (1 bytes)',
        status: 'pending',
        createdAt: '2026-11-03T21:05:00.000Z',
        expiresAt: '2026-11-03T21:07:00.000Z',
        decidedAt: null,
      },
    ];
    localStorage.setItem(
      'fauve.connections',
      JSON.stringify({
        activeId: '01234567-89ab-4cde-8fab-0123456789ab',
        connections: [
          {
            id: '01234567-89ab-4cde-8fab-0123456789ab',
            name: 'Loop',
            url: 'http://127.0.0.1:4937',
          },
        ],
      }),
    );
    const fixture = TestBed.createComponent(ChatPage);
    await fixture.whenStable();
    const facade = TestBed.inject(BotsFacade);
    facade.selectBot(nimbus.id);
    await fixture.whenStable();
    facade.markWorking(nimbus.id, true);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;

    expect(root.querySelectorAll('ol [aria-label^="Approval: "]')).toHaveLength(1);
    expect(root.querySelector('fauve-working-row')).toBeNull();
    expect(facade.busyIds().has(nimbus.id)).toBe(true);
  });

  it('shows the server picture in the footer badge instead of its initials', async () => {
    storedIcon = serverPicture;
    localStorage.setItem(
      'fauve.connections',
      JSON.stringify({
        activeId: '01234567-89ab-4cde-8fab-0123456789ab',
        connections: [
          {
            id: '01234567-89ab-4cde-8fab-0123456789ab',
            name: 'Loop',
            url: 'http://127.0.0.1:4937',
          },
        ],
      }),
    );
    TestBed.inject(SidebarState).setOpen(true);
    const fixture = TestBed.createComponent(ChatPage);
    await fixture.whenStable();
    fixture.detectChanges();
    const badge = (fixture.nativeElement as HTMLElement).querySelector(
      'aside .sidebar-foot .server-badge',
    );
    expect(badge?.querySelector('img')?.getAttribute('src')).toBe(serverPicture);
    expect(badge?.textContent?.trim()).toBe('');

    TestBed.inject(ServerIconFacade).show({ icon: null, name: null });
    fixture.detectChanges();
    expect(badge?.querySelector('img')).toBeNull();
    expect(badge?.textContent?.trim()).toBe('L');
  });

  it('names the server by its own display name, not the address saved on this device', async () => {
    storedName = 'Mac mini';
    localStorage.setItem(
      'fauve.connections',
      JSON.stringify({
        activeId: '01234567-89ab-4cde-8fab-0123456789ab',
        connections: [
          {
            id: '01234567-89ab-4cde-8fab-0123456789ab',
            name: 'mini.tailnet.ts.net',
            url: 'https://mini.tailnet.ts.net',
          },
        ],
      }),
    );
    TestBed.inject(SidebarState).setOpen(true);
    const fixture = TestBed.createComponent(ChatPage);
    await fixture.whenStable();
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const name = (): string | undefined =>
      root.querySelector('aside .sidebar-foot .server-name')?.textContent?.trim();
    expect(name()).toBe('Mac mini');
    expect(root.querySelector('aside .sidebar-foot .server-badge')?.textContent?.trim()).toBe('MM');

    TestBed.inject(ServerIconFacade).show({ icon: null, name: null });
    fixture.detectChanges();
    expect(name()).toBe('mini.tailnet.ts.net');
  });

  it('toggles the golem list from the top bar and leaves the golem panel alone', async () => {
    localStorage.setItem(
      'fauve.connections',
      JSON.stringify({
        activeId: '01234567-89ab-4cde-8fab-0123456789ab',
        connections: [
          {
            id: '01234567-89ab-4cde-8fab-0123456789ab',
            name: 'Loop',
            url: 'http://127.0.0.1:4937',
          },
        ],
      }),
    );
    const sidebar = TestBed.inject(SidebarState);
    sidebar.setOpen(true);
    const fixture = TestBed.createComponent(ChatPage);
    await fixture.whenStable();
    fixture.componentInstance.togglePanel();
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('nav[aria-label="Navigation"]')).toBeNull();
    expect(root.querySelector<HTMLElement>('.shell')?.style.gridTemplateColumns).toBe(
      '272px minmax(0, 1fr) 320px',
    );
    expect(root.querySelector('.tabbar button.list-toggle')).toBeNull();
    const toggle = root.querySelector<HTMLButtonElement>('fauve-side-panel-toggle button');
    expect(toggle?.getAttribute('aria-label')).toBe('Hide side panel');
    expect(toggle?.getAttribute('aria-pressed')).toBe('true');
    expect(toggle?.getAttribute('aria-expanded')).toBe('true');
    expect(toggle?.getAttribute('aria-controls')).toBe('fauve-side-panel');
    expect(root.querySelector('aside')?.id).toBe('fauve-side-panel');
    expect(root.querySelector('aside > fauve-side-panel-resize')?.getAttribute('aria-label')).toBe(
      'Resize side panel',
    );

    const foot = root.querySelector('aside .sidebar-foot');
    expect(foot?.querySelector('.server-status .server-badge')?.textContent?.trim()).toBe('L');
    expect(foot?.querySelector('.server-name')?.textContent?.trim()).toBe('Loop');
    const actions = [...(foot?.querySelectorAll('.foot-actions > *') ?? [])].map((node) =>
      node.tagName.toLowerCase(),
    );
    expect(actions).toEqual(['fauve-activity-entry', 'fauve-provider-usage', 'a']);
    expect(
      [...(foot?.querySelectorAll('a.gear') ?? [])].map((link) => link.getAttribute('aria-label')),
    ).toEqual(['Settings']);
    const views = [
      ...(root.querySelectorAll<HTMLAnchorElement>('aside fauve-workspace-switch a') ?? []),
    ];
    expect(views.map((view) => [view.textContent?.trim(), view.getAttribute('href')])).toEqual([
      ['Agents', '/'],
      ['Boards', '/boards'],
      ['Sketches', '/sketches'],
      ['Channels', '/channels'],
      ['Plugins', '/plugins'],
    ]);
    expect(views[0]?.getAttribute('aria-current')).toBe('page');

    toggle?.click();
    fixture.detectChanges();
    expect(sidebar.open()).toBe(false);
    expect(root.querySelector('aside')).toBeNull();
    expect(root.querySelector<HTMLElement>('.shell')?.style.gridTemplateColumns).toBe(
      'minmax(0, 1fr) 320px',
    );
    expect(root.querySelector<HTMLElement>('.shell')?.style.paddingLeft).toBe('2.75rem');
    expect(root.querySelector('fauve-side-panel-toggle')?.classList).toContain('railed');
    expect(toggle?.getAttribute('aria-label')).toBe('Show side panel');
    expect(toggle?.getAttribute('aria-pressed')).toBe('false');
    expect(toggle?.getAttribute('aria-expanded')).toBe('false');
    expect(toggle?.hasAttribute('aria-controls')).toBe(false);
    expect(sidebar.panelOpen()).toBe(true);

    toggle?.click();
    fixture.detectChanges();
    expect(sidebar.open()).toBe(true);
    expect(sidebar.panelOpen()).toBe(true);
  });

  it('lays the golem list out as the side panel of every other view', async () => {
    localStorage.setItem(
      'fauve.connections',
      JSON.stringify({
        activeId: '01234567-89ab-4cde-8fab-0123456789ab',
        connections: [
          {
            id: '01234567-89ab-4cde-8fab-0123456789ab',
            name: 'Loop',
            url: 'http://127.0.0.1:4937',
          },
        ],
      }),
    );
    const sidebar = TestBed.inject(SidebarState);
    sidebar.setOpen(true);
    sidebar.setWidth(360);
    const fixture = TestBed.createComponent(ChatPage);
    await fixture.whenStable();
    fixture.detectChanges();
    const shell = root(fixture).querySelector<HTMLElement>('.shell');
    expect(shell?.style.gridTemplateColumns).toBe('360px minmax(0, 1fr)');
    const aside = root(fixture).querySelector('aside');
    expect(aside?.id).toBe('fauve-side-panel');
    expect(aside?.firstElementChild?.tagName.toLowerCase()).toBe('fauve-workspace-switch');
    expect(aside?.querySelectorAll('fauve-side-panel-resize')).toHaveLength(1);
    expect(shell?.querySelector(':scope > fauve-side-panel-toggle')).not.toBeNull();
    expect(root(fixture).querySelector('.tabbar .list-toggle')).toBeNull();
  });

  it('moves the focus to the side panel toggle when Ctrl+B hides the list it was in', async () => {
    localStorage.setItem(
      'fauve.connections',
      JSON.stringify({
        activeId: '01234567-89ab-4cde-8fab-0123456789ab',
        connections: [
          {
            id: '01234567-89ab-4cde-8fab-0123456789ab',
            name: 'Loop',
            url: 'http://127.0.0.1:4937',
          },
        ],
      }),
    );
    const sidebar = TestBed.inject(SidebarState);
    sidebar.setOpen(true);
    const fixture = TestBed.createComponent(ChatPage);
    document.body.append(fixture.nativeElement as HTMLElement);
    await fixture.whenStable();
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    root.querySelector<HTMLElement>('aside a.gear')?.focus();
    expect(document.activeElement?.matches('aside a.gear')).toBe(true);

    sidebarKey(document.activeElement ?? document.body, { ctrlKey: true });
    fixture.detectChanges();
    expect(sidebar.open()).toBe(false);
    expect(document.activeElement).toBe(root.querySelector('fauve-side-panel-toggle button'));

    const outside = root.querySelector<HTMLElement>('.tabbar button');
    outside?.focus();
    sidebarKey(outside ?? document.body, { metaKey: true });
    fixture.detectChanges();
    expect(sidebar.open()).toBe(true);
    expect(document.activeElement).toBe(outside);
    (fixture.nativeElement as HTMLElement).remove();
  });

  it('on a phone, shows floating buttons and goes back from a chat to the golem list', async () => {
    localStorage.setItem(
      'fauve.connections',
      JSON.stringify({
        activeId: '01234567-89ab-4cde-8fab-0123456789ab',
        connections: [
          {
            id: '01234567-89ab-4cde-8fab-0123456789ab',
            name: 'Loop',
            url: 'http://127.0.0.1:4937',
          },
        ],
      }),
    );
    lists.bots = [{ ...nimbus, model: 'opus-4' }];
    const sidebar = TestBed.inject(SidebarState);
    sidebar.phone.set(true);
    sidebar.setOpen(true);
    const start = vi.spyOn(TestBed.inject(UpdateCheck), 'start');
    const fixture = TestBed.createComponent(ChatPage);
    expect(start).toHaveBeenCalled();
    await fixture.whenStable();
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('nav[aria-label="Navigation"]')).toBeNull();
    expect(root.querySelector('fauve-side-panel-toggle')).toBeNull();
    expect(root.querySelector('aside .foot-actions')).toBeNull();
    const title = root.querySelector('aside h1');
    expect(title?.textContent?.trim()).toBe('Agents');
    expect(title?.classList).toContain('sr-only');
    expect(root.querySelector('aside')?.firstElementChild).toBe(title);
    expect(root.querySelector('aside > :not(h1)')?.tagName.toLowerCase()).toBe(
      'fauve-workspace-switch',
    );
    const fabs = [...root.querySelectorAll('aside .fabs > *')].map((node) =>
      node.tagName.toLowerCase(),
    );
    expect(fabs).toEqual(['fauve-activity-entry', 'fauve-provider-usage', 'a']);
    expect(root.querySelector('aside > fauve-workspace-switch')).not.toBeNull();
    expect(root.querySelector('.shell')?.getAttribute('style') ?? '').not.toContain(
      'grid-template-columns',
    );

    expect(root.querySelector('main')?.hasAttribute('inert')).toBe(true);
    sidebarKey(document.body, { ctrlKey: true });
    expect(sidebar.open()).toBe(true);

    TestBed.inject(BotsFacade).selectBot(nimbus.id);
    sidebar.showChat();
    sidebar.togglePanel();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(root.querySelector('aside')).toBeNull();
    const tab = root.querySelector('.tabbar .tab');
    expect(tab?.querySelector('.tab-name')?.textContent?.trim()).toBe('Nimbus');
    expect(tab?.querySelector('.tab-model')?.textContent?.trim()).toBe('(opus-4)');
    expect(tab?.querySelector('.caret')).toBeNull();
    expect(root.querySelector('.tabbar fauve-update-badge')).toBeNull();
    expect(tab?.getAttribute('aria-label')).toMatch(/^Agent: Nimbus \(opus-4\)\. /);
    expect(
      root.querySelector('[aria-label="Show agent panel"], [aria-label="Hide agent panel"]'),
    ).toBeNull();
    expect(root.querySelector('fauve-update-badge')).toBeNull();
    expect(root.querySelector('main')?.hasAttribute('inert')).toBe(false);
    const back = root.querySelector<HTMLButtonElement>('button[aria-label="Back to agents"]');
    expect(document.activeElement).toBe(back);
    back?.click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(sidebar.open()).toBe(true);
    expect(sidebar.panelOpen()).toBe(false);
    expect(root.querySelector('aside .fabs')).not.toBeNull();
    expect(document.activeElement).toBe(root.querySelector('aside .home-title'));
    expect(root.querySelector('main')?.hasAttribute('inert')).toBe(true);
  });

  it('has one left panel with its own footer buttons, and no back button, on a wide screen', async () => {
    localStorage.setItem(
      'fauve.connections',
      JSON.stringify({
        activeId: '01234567-89ab-4cde-8fab-0123456789ab',
        connections: [
          {
            id: '01234567-89ab-4cde-8fab-0123456789ab',
            name: 'Loop',
            url: 'http://127.0.0.1:4937',
          },
        ],
      }),
    );
    TestBed.inject(SidebarState).phone.set(false);
    const fixture = TestBed.createComponent(ChatPage);
    await fixture.whenStable();
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('nav[aria-label="Navigation"]')).toBeNull();
    expect(root.querySelector('aside .foot-actions fauve-provider-usage')).not.toBeNull();
    expect(root.querySelector('aside .foot-actions a.gear')).not.toBeNull();
    expect(root.querySelector('fauve-side-panel-toggle button')).not.toBeNull();
    expect(root.querySelector('.list-toggle')).toBeNull();
    expect(root.querySelector('button[aria-label="Back to agents"]')).toBeNull();
    expect(root.querySelector('.fabs')).toBeNull();
    expect(root.querySelector('[aria-label="Show agent panel"]')).not.toBeNull();
    expect(root.querySelector('fauve-update-badge')).not.toBeNull();
    expect(root.querySelector('.tab-model')).toBeNull();
    expect(root.querySelector('.home-title')).toBeNull();
  });

  it('ignores the sidebar shortcut while the connect prompt is open', async () => {
    const fixture = TestBed.createComponent(ChatPage);
    await fixture.whenStable();
    fixture.detectChanges();
    const sidebar = TestBed.inject(SidebarState);
    sidebar.setOpen(true);
    fixture.detectChanges();
    expect(root(fixture).querySelector('fauve-side-panel-toggle')).toBeNull();
    sidebarKey(document.body, { ctrlKey: true });
    expect(sidebar.open()).toBe(true);
  });
});

function root(fixture: { nativeElement: unknown }): HTMLElement {
  return fixture.nativeElement as HTMLElement;
}

function sidebarKey(target: EventTarget, init: KeyboardEventInit): void {
  target.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'b', bubbles: true, cancelable: true, ...init }),
  );
}

function inputEvent(value: string): Event {
  const field = document.createElement('input');
  field.value = value;
  const event = new Event('change');
  Object.defineProperty(event, 'target', { value: field });
  return event;
}
