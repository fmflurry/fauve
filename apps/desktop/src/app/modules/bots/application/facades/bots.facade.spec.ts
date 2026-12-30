import { ComposerDraftsFacade } from './composer-drafts.facade';
import type {
  AgentLogin,
  AgentSignIn,
  BotTurn,
  DeviceDescriptor,
  ModelList,
  OwnerFile,
  Place,
  RoutineView,
} from '@fauve/shared';
import { TestBed } from '@angular/core/testing';
import { GatewayConnection } from '@/connection/gateway-connection';
import { ProviderSignInFacade } from '@/modules/bots/application/facades/provider-sign-in.facade';
import { ProviderSignInUseCase } from '@/modules/bots/application/use-cases/provider-sign-in.use-case';
import { FakeHistory } from '@/core/fake-history.testing';
import { historyHost } from '@/core/screen-history';
import {
  doctorGolemId,
  type Approval,
  type ApprovalDecisionName,
  type BotLayout,
} from '@fauve/shared';
import { Subject, of, throwError, type Observable } from 'rxjs';
import { ReloadGuard } from '@/core/reload-guard';
import { HomeViewState } from '@/modules/bots/core/rules/home-view';
import { payloadLimit } from '@/modules/bots/core/rules/outbox';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { BotsStore } from '@/modules/bots/application/store/bots.store';
import { CreateBotUseCase } from '@/modules/bots/application/use-cases/create-bot.use-case';
import { DecideApprovalUseCase } from '@/modules/bots/application/use-cases/decide-approval.use-case';
import { ListApprovalsUseCase } from '@/modules/bots/application/use-cases/list-approvals.use-case';
import { ListModelsUseCase } from '@/modules/bots/application/use-cases/list-models.use-case';
import { ListAgentsUseCase } from '@/modules/bots/application/use-cases/list-agents.use-case';
import { LoadModelLabelUseCase } from '@/modules/bots/application/use-cases/load-model-label.use-case';
import { GatewayInfoPort } from '@/modules/bots/core/ports/gateway-info.port';
import { AgentSignInPort } from '@/modules/bots/core/ports/agent-sign-in.port';
import { AgentSignInUseCase } from '@/modules/bots/application/use-cases/agent-sign-in.use-case';
import { MessageActionsUseCase } from '@/modules/bots/application/use-cases/message-actions.use-case';
import { MessageActionsPort } from '@/modules/bots/core/ports/message-actions.port';
import { LoadBotContextUseCase } from '@/modules/bots/application/use-cases/load-bot-context.use-case';
import { ListBotsUseCase } from '@/modules/bots/application/use-cases/list-bots.use-case';
import { LoadMessagesUseCase } from '@/modules/bots/application/use-cases/load-messages.use-case';
import { DeviceOriginStore } from '@/modules/bots/application/store/device-origin.store';
import { SendMessageUseCase } from '@/modules/bots/application/use-cases/send-message.use-case';
import { StopTurnUseCase } from '@/modules/bots/application/use-cases/stop-turn.use-case';
import { StopTurnPort } from '@/modules/bots/core/ports/stop-turn.port';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';
import type { Bot, ChatMessage } from '@/modules/bots/core/models/bot.model';
import type { Attention } from '@/modules/bots/core/rules/notch-notice';
import { BotContextPort, type BotContextView } from '@/modules/bots/core/ports/bot-context.port';
import { CreateBotPort } from '@/modules/bots/core/ports/create-bot.port';
import { UpdateBotPort, type BotUpdate } from '@/modules/bots/core/ports/update-bot.port';
import { UpdateBotUseCase } from '@/modules/bots/application/use-cases/update-bot.use-case';
import { BotLayoutUseCase } from '@/modules/bots/application/use-cases/bot-layout.use-case';
import { BotLayoutPort } from '@/modules/bots/core/ports/bot-layout.port';
import { DecideApprovalPort } from '@/modules/bots/core/ports/decide-approval.port';
import { ListApprovalsPort } from '@/modules/bots/core/ports/list-approvals.port';
import { ListBotsPort } from '@/modules/bots/core/ports/list-bots.port';
import { LoadMessagesPort } from '@/modules/bots/core/ports/load-messages.port';
import {
  SendMessagePort,
  type ChatTurnSnapshot,
} from '@/modules/bots/core/ports/send-message.port';

const nimbus: Bot = {
  id: '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6',
  name: 'Nimbus',
  createdAt: '2026-11-03T21:00:00.000Z',
  pinned: false,
  group: null,
  description: null,
  lastMessage: null,
  unread: false,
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
  lastMessageAt: null,
  position: 0,
};

const hello: ChatMessage = {
  id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
  botId: nimbus.id,
  role: 'user',
  content: 'hello fauve',
  createdAt: '2026-11-03T21:06:00.000Z',
  sourceDeviceId: null,
  screenshotId: null,
};

const echo: ChatMessage = {
  ...hello,
  id: 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff',
  role: 'assistant',
  content: 'Echo: hello fauve',
  createdAt: '2026-11-03T21:06:01.000Z',
};

const approval: Approval = {
  id: 'cccccccc-dddd-4eee-8fff-111111111111',
  botId: nimbus.id,
  action: 'write_file',
  riskLevel: 'high',
  argsSummary: 'write_file notes/hello.txt (5 bytes)',
  status: 'pending',
  createdAt: '2026-11-03T21:06:00.000Z',
  expiresAt: '2026-11-03T21:07:00.000Z',
  decidedAt: null,
};

class FakeListBots extends ListBotsPort {
  calls = 0;
  bots: Bot[] = [];
  failure: Error | null = null;
  hold = false;
  readonly pending: Subject<Bot[]>[] = [];

  list(): ReturnType<ListBotsPort['list']> {
    this.calls += 1;
    if (this.hold) {
      const pending = new Subject<Bot[]>();
      this.pending.push(pending);
      return pending.asObservable();
    }
    return this.failure ? throwError(() => this.failure) : of(this.bots);
  }
}

class FakeCreateBot extends CreateBotPort {
  constructor(private readonly lists: FakeListBots) {
    super();
  }

  create(name: string): ReturnType<CreateBotPort['create']> {
    const bot = { ...nimbus, name };
    this.lists.bots = [...this.lists.bots, bot];
    return of(bot);
  }
}

class FakeUpdateBot extends UpdateBotPort {
  readonly patches: { id: string; patch: BotUpdate }[] = [];
  reply: Observable<Bot> | null = null;

  update(id: string, patch: BotUpdate): ReturnType<UpdateBotPort['update']> {
    this.patches.push({ id, patch });
    return this.reply ?? of(nimbus);
  }

  readonly deleted: string[] = [];

  deleteBot(id: string): ReturnType<UpdateBotPort['deleteBot']> {
    this.deleted.push(id);
    return of(undefined);
  }
}

class FakeLoadMessages extends LoadMessagesPort {
  loads = 0;
  readonly ids: string[] = [];
  messages: ChatMessage[] = [];
  hold = false;
  readonly pending: Subject<ChatMessage[]>[] = [];

  load(botId: string): ReturnType<LoadMessagesPort['load']> {
    this.loads += 1;
    this.ids.push(botId);
    if (this.hold) {
      const pending = new Subject<ChatMessage[]>();
      this.pending.push(pending);
      return pending.asObservable();
    }
    return of(this.messages.filter((message) => message.botId === botId));
  }
}

class FakeSendMessage extends SendMessagePort {
  readonly streams: Subject<ChatTurnSnapshot>[] = [];
  readonly sent: { botId: string; content: string; replyToId?: string }[] = [];
  readonly requestIds: (string | undefined)[] = [];
  readonly images: (string | undefined)[] = [];
  readonly files: (readonly OwnerFile[] | undefined)[] = [];
  readonly sessions: (string | undefined)[] = [];
  readonly devices: (DeviceDescriptor | undefined)[] = [];
  readonly viewed: (Place | undefined)[] = [];
  readonly speech: unknown[] = [];

  get turns(): Subject<ChatTurnSnapshot> {
    const latest = this.streams.at(-1);
    if (latest === undefined) {
      throw new Error('nothing was sent');
    }
    return latest;
  }

  send(
    botId: string,
    content: string,
    replyToId?: string,
    requestId?: string,
    screenshotPng?: string,
    sessionId?: string,
    attachments?: readonly OwnerFile[],
    device?: DeviceDescriptor,
    _speech?: unknown,
    viewing?: Place,
  ): ReturnType<SendMessagePort['send']> {
    this.speech.push(_speech);
    this.devices.push(device);
    this.viewed.push(viewing);
    this.sent.push({ botId, content, ...(replyToId === undefined ? {} : { replyToId }) });
    this.requestIds.push(requestId);
    this.images.push(screenshotPng);
    this.files.push(attachments);
    this.sessions.push(sessionId);
    const stream = new Subject<ChatTurnSnapshot>();
    this.streams.push(stream);
    return stream.asObservable();
  }

  readonly steered: { botId: string; content: string; replyToId?: string; requestId: string }[] =
    [];
  readonly steers: Subject<ChatMessage | null>[] = [];

  steer(
    botId: string,
    content: string,
    replyToId: string | undefined,
    requestId: string,
  ): ReturnType<SendMessagePort['steer']> {
    this.steered.push({
      botId,
      content,
      ...(replyToId === undefined ? {} : { replyToId }),
      requestId,
    });
    const answer = new Subject<ChatMessage | null>();
    this.steers.push(answer);
    return answer.asObservable();
  }
}

const unavailable = (): GatewayRequestError =>
  new GatewayRequestError('unavailable', 'Gateway unavailable');

class FakeMessageActions extends MessageActionsPort {
  readonly reacted: string[][] = [];
  readonly removed: string[] = [];

  react(
    _botId: string,
    _messageId: string,
    reactions: Parameters<MessageActionsPort['react']>[2],
  ): ReturnType<MessageActionsPort['react']> {
    this.reacted.push([...reactions]);
    return of(hello);
  }

  remove(_botId: string, messageId: string): ReturnType<MessageActionsPort['remove']> {
    this.removed.push(messageId);
    return of(undefined);
  }
}

const buildTurn: BotTurn = {
  id: 'turn-build',
  kind: 'chat',
  label: 'build the stop button',
  startedAt: '2026-11-24T20:00:00.000Z',
};

const briefTurn: BotTurn = {
  id: 'turn-brief',
  kind: 'routine',
  label: 'Morning brief',
  startedAt: '2026-11-24T20:01:00.000Z',
};

class FakeStopTurn extends StopTurnPort {
  readonly calls: { botId: string; turnId: string }[] = [];
  readonly replies: Subject<readonly BotTurn[]>[] = [];
  reply: Observable<readonly BotTurn[]> | null = null;

  stop(botId: string, turnId: string): ReturnType<StopTurnPort['stop']> {
    this.calls.push({ botId, turnId });
    if (this.reply !== null) {
      return this.reply;
    }
    const answer = new Subject<readonly BotTurn[]>();
    this.replies.push(answer);
    return answer.asObservable();
  }
}

class FakeListApprovals extends ListApprovalsPort {
  pending: Approval[] = [];
  held: Subject<Approval[]> | null = null;
  holdEach = false;
  readonly requests: Subject<Approval[]>[] = [];

  listPending(): ReturnType<ListApprovalsPort['listPending']> {
    if (this.holdEach) {
      const request = new Subject<Approval[]>();
      this.requests.push(request);
      return request.asObservable();
    }
    return this.held?.asObservable() ?? of(this.pending);
  }
}

const emptyContext: BotContextView = {
  memory: 'No memory yet',
  skills: 'No skills',
  mcp: 'No MCP servers',
  browserPhase: 'closed',
  workspace: 'No workspace files',
  routines: [],
};

const hourly: RoutineView = {
  id: '11111111-2222-4333-8444-555555555555',
  botId: nimbus.id,
  name: 'Hourly',
  kind: 'cron',
  schedule: '0 * * * *',
  prompt: 'check the port',
  quiet: true,
  hookPath: null,
  createdAt: '2026-11-04T12:00:00.000Z',
  nextRunAt: '2026-11-04T13:00:00.000Z',
  runs: [],
};

class FakeBotContext extends BotContextPort {
  calls = 0;
  readonly created: { botId: string; name: string }[] = [];
  readonly queued: Subject<BotContextView>[] = [];

  loadContext(): ReturnType<BotContextPort['loadContext']> {
    this.calls += 1;
    const pending = this.queued.shift();
    return pending === undefined ? of(emptyContext) : pending.asObservable();
  }

  createRoutine(
    botId: string,
    input: { name: string; kind?: string },
  ): ReturnType<BotContextPort['createRoutine']> {
    this.created.push({ botId, name: input.name });
    return of(
      input.kind === 'webhook' ? { routineId: 'routine-new', secret: this.nextSecret } : null,
    );
  }

  nextSecret = 'whsec_first-secret-shown-once-000000000000000';
  readonly renewed: { botId: string; routineId: string }[] = [];

  renewHookSecret(botId: string, routineId: string): ReturnType<BotContextPort['renewHookSecret']> {
    this.renewed.push({ botId, routineId });
    return of({ routineId, secret: 'whsec_renewed-secret-shown-once-0000000000000' });
  }

  readonly deleted: { botId: string; routineId: string }[] = [];
  readonly updated: { botId: string; routineId: string; prompt: string | undefined }[] = [];
  updateReply: Subject<void> | null = null;

  updateRoutine(
    botId: string,
    routineId: string,
    patch: { prompt?: string },
  ): ReturnType<BotContextPort['updateRoutine']> {
    this.updated.push({ botId, routineId, prompt: patch.prompt });
    return this.updateReply === null ? of(undefined) : this.updateReply.asObservable();
  }

  deleteRoutine(botId: string, routineId: string): ReturnType<BotContextPort['deleteRoutine']> {
    this.deleted.push({ botId, routineId });
    return of(undefined);
  }

  takeover(): ReturnType<BotContextPort['takeover']> {
    return of('taken_over');
  }

  release(): ReturnType<BotContextPort['release']> {
    return of('running');
  }

  readonly opened: (string | undefined)[] = [];
  readonly openReply = new Subject<string>();

  open(_botId: string, url?: string): ReturnType<BotContextPort['open']> {
    this.opened.push(url);
    return this.openReply;
  }

  readonly signIns: (string | undefined)[] = [];
  readonly signInReply = new Subject<string>();
  finishes = 0;

  startSignIn(_botId: string, url?: string): ReturnType<BotContextPort['startSignIn']> {
    this.signIns.push(url);
    return this.signInReply;
  }

  finishReply: Observable<string> | null = null;

  finishSignIn(): ReturnType<BotContextPort['finishSignIn']> {
    this.finishes += 1;
    return this.finishReply ?? of('closed');
  }
}

class FakeDecideApproval extends DecideApprovalPort {
  readonly calls: { id: string; decision: ApprovalDecisionName }[] = [];
  hold = false;
  readonly pending = new Subject<void>();

  decide(id: string, decision: ApprovalDecisionName): ReturnType<DecideApprovalPort['decide']> {
    this.calls.push({ id, decision });
    return this.hold ? this.pending.asObservable() : of(undefined);
  }
}

class FakeBotLayout implements BotLayoutPort {
  stored: string[] = [];
  saved: BotLayout[] = [];
  reply = new Subject<string[]>();

  sections(): Observable<string[]> {
    return of(this.stored);
  }

  saveLayout(layout: BotLayout): Observable<string[]> {
    this.saved.push(layout);
    return this.reply.asObservable();
  }
}

class FakeAgentSignIn extends AgentSignInPort {
  accounts: Record<string, AgentSignIn[]> = {};
  readonly reads: string[] = [];
  pending: Subject<AgentSignIn[]> | null = null;
  failure: Error | null = null;
  reply: Subject<AgentSignIn[]> | null = null;
  readonly calls: (readonly string[])[] = [];

  signIns(agent: string): Observable<AgentSignIn[]> {
    this.reads.push(agent);
    if (this.pending !== null) {
      return this.pending;
    }
    const failure = this.failure;
    return failure === null ? of(this.accounts[agent] ?? []) : throwError(() => failure);
  }

  signIn(agent: string, account: string, key: string): Observable<AgentSignIn[]> {
    this.calls.push([agent, account, key]);
    return this.reply ?? of([]);
  }
}

class FakeProviderSignIns {
  readonly calls: string[] = [];
  readonly waits: Subject<void>[] = [];

  start(agent: string): Observable<AgentLogin> {
    this.calls.push(`start ${agent}`);
    return of({ url: 'https://console.mistral.ai/sign-in', needsCode: false });
  }

  finish(agent: string): Observable<void> {
    this.calls.push(`finish ${agent}`);
    return of(undefined);
  }

  wait(agent: string): Observable<void> {
    this.calls.push(`wait ${agent}`);
    const answer = new Subject<void>();
    this.waits.push(answer);
    return answer.asObservable();
  }

  cancel(agent: string): Observable<void> {
    this.calls.push(`cancel ${agent}`);
    return of(undefined);
  }
}

describe('BotsFacade', () => {
  let providerSignIns: FakeProviderSignIns;
  let lists: FakeListBots;
  let send: FakeSendMessage;
  let approvals: FakeListApprovals;
  let decisions: FakeDecideApproval;
  let context: FakeBotContext;
  let updates: FakeUpdateBot;
  let actions: FakeMessageActions;
  let loads: FakeLoadMessages;
  let layout: FakeBotLayout;
  let signIns: FakeAgentSignIn;
  let stops: FakeStopTurn;

  beforeEach(() => {
    layout = new FakeBotLayout();
    providerSignIns = new FakeProviderSignIns();
    signIns = new FakeAgentSignIn();
    stops = new FakeStopTurn();
    localStorage.clear();
    lists = new FakeListBots();
    send = new FakeSendMessage();
    approvals = new FakeListApprovals();
    decisions = new FakeDecideApproval();
    context = new FakeBotContext();
    updates = new FakeUpdateBot();
    actions = new FakeMessageActions();
    loads = new FakeLoadMessages();
    TestBed.configureTestingModule({
      providers: [
        BotsFacade,
        ListBotsUseCase,
        CreateBotUseCase,
        UpdateBotUseCase,
        LoadMessagesUseCase,
        SendMessageUseCase,
        StopTurnUseCase,
        MessageActionsUseCase,
        ListApprovalsUseCase,
        DecideApprovalUseCase,
        LoadBotContextUseCase,
        LoadModelLabelUseCase,
        ListAgentsUseCase,
        ListModelsUseCase,
        BotLayoutUseCase,
        AgentSignInUseCase,
        ProviderSignInFacade,
        { provide: ProviderSignInUseCase, useValue: providerSignIns },
        { provide: AgentSignInPort, useValue: signIns },
        { provide: BotLayoutPort, useValue: layout },
        {
          provide: GatewayInfoPort,
          useValue: {
            modelLabel: () => of('Claude · sonnet'),
            models: () => throwError(() => new Error('models_unsupported')),
            agents: () =>
              of([{ id: 'claude', label: 'Claude Code', installed: true, installHint: null }]),
          },
        },
        { provide: ListBotsPort, useValue: lists },
        { provide: CreateBotPort, useValue: new FakeCreateBot(lists) },
        { provide: UpdateBotPort, useValue: updates },
        { provide: LoadMessagesPort, useValue: loads },
        { provide: SendMessagePort, useValue: send },
        { provide: StopTurnPort, useValue: stops },
        { provide: MessageActionsPort, useValue: actions },
        { provide: ListApprovalsPort, useValue: approvals },
        { provide: DecideApprovalPort, useValue: decisions },
        { provide: BotContextPort, useValue: context },
      ],
    });
  });

  afterEach(() => {
    TestBed.inject(BotsStore).clearAll();
  });

  it('keeps the workshop and hides automatic specialists until requested', () => {
    const auto = {
      ...nimbus,
      id: '9f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6',
      name: 'Analyst',
      templateId: 'mascot:' + nimbus.id + ':analyst',
    };
    lists.bots = [nimbus];
    const facade = TestBed.inject(BotsFacade);
    facade.loadBots();
    expect(facade.bots().map((bot) => bot.name)).toEqual([nimbus.name]);
    lists.bots = [nimbus, auto];
    facade.toggleSpecialists();
    expect(facade.bots().map((bot) => bot.name)).toContain('Analyst');
    facade.toggleSpecialists();
    expect(facade.bots().map((bot) => bot.name)).toEqual([nimbus.name]);
  });

  it('shows a new sidebar order at once, and puts the old one back when the save fails', () => {
    lists.bots = [
      nimbus,
      { ...nimbus, id: '9f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6', name: 'Cirrus' },
    ];
    layout.stored = ['Work'];
    const facade = TestBed.inject(BotsFacade);
    facade.loadBots();
    expect(facade.sections()).toEqual(['Work']);
    facade.saveLayout({
      pinned: [nimbus.id],
      ungrouped: [],
      sections: [
        { name: 'Later', botIds: [] },
        { name: 'Work', botIds: [] },
      ],
    });
    expect(facade.bots().find((bot) => bot.id === nimbus.id)?.pinned).toBe(true);
    expect(facade.sections()).toEqual(['Later', 'Work']);
    layout.reply.error(new Error('Sidebar layout is invalid'));
    expect(facade.bots().find((bot) => bot.id === nimbus.id)?.pinned).toBe(false);
    expect(facade.sections()).toEqual(['Work']);
    expect(facade.error()).toBe('Sidebar layout is invalid');
  });

  it("asks before deleting, drops the bot's waiting messages, and opens the next bot", () => {
    vi.useFakeTimers();
    try {
      const cirrus = { ...nimbus, id: '9f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6', name: 'Cirrus' };
      lists.bots = [nimbus, cirrus];
      const facade = TestBed.inject(BotsFacade);
      facade.loadBots();
      facade.selectBot(nimbus.id);
      facade.send('later');
      send.turns.error(unavailable());
      expect(facade.queuedBotIds().has(nimbus.id)).toBe(true);
      const drafts = TestBed.inject(ComposerDraftsFacade);
      drafts.save(drafts.key(nimbus.id), { pieces: ['unsent'], attachments: [] });
      drafts.save(drafts.key(cirrus.id), { pieces: ['other'], attachments: [] });
      facade.askDelete({ ...nimbus, id: doctorGolemId });
      expect(facade.deleteRequest()).toBeNull();
      facade.askDelete(nimbus);
      facade.cancelDelete();
      expect(updates.deleted).toEqual([]);
      facade.askDelete(nimbus);
      expect(facade.deleteRequest()?.name).toBe('Nimbus');
      lists.bots = [cirrus];
      facade.confirmDelete();
      expect(updates.deleted).toEqual([nimbus.id]);
      expect(drafts.read(drafts.key(nimbus.id))).toBeUndefined();
      expect(drafts.read(drafts.key(cirrus.id))?.pieces).toEqual(['other']);
      expect(facade.deleteRequest()).toBeNull();
      expect(facade.queuedBotIds().has(nimbus.id)).toBe(false);
      expect(facade.selectedBotId()).toBe(cirrus.id);
      expect(facade.bots().map((bot) => bot.name)).toEqual(['Cirrus']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('loads bots once until a create refreshes the list and selects the new bot', () => {
    const facade = TestBed.inject(BotsFacade);
    facade.loadBots();
    facade.loadBots();
    expect(lists.calls).toBe(1);
    expect(facade.bots()).toEqual([]);
    expect(facade.modelLabel()).toBe('Claude · sonnet');

    facade.createBot('Nimbus');
    expect(lists.calls).toBe(2);
    expect(facade.bots()).toEqual([nimbus]);
    expect(facade.selectedBotId()).toBe(nimbus.id);
    expect(updates.patches).toEqual([{ id: nimbus.id, patch: { read: true } }]);
  });

  it('creates the first-run golem with its look and agent, then opens it (ADR 0252)', () => {
    const facade = TestBed.inject(BotsFacade);
    facade.loadBots();
    const results: (string | null)[] = [];
    const appearance = {
      shape: 'pebble',
      color: '#c2a184',
      moss: '#93bd55',
      eyes: '#ff7eb6',
      sprout: 'flower',
    } as const;
    facade.createFromTemplate('Nimbus', 'Drafts emails', { appearance, agent: 'claude' }, (error) =>
      results.push(error),
    );
    expect(results).toEqual([null]);
    expect(updates.patches[0]).toEqual({ id: nimbus.id, patch: { appearance, agent: 'claude' } });
    expect(facade.selectedBotId()).toBe(nimbus.id);
    expect(lists.calls).toBe(2);
  });

  it('reports a refused patch separately from a refused creation', () => {
    const facade = TestBed.inject(BotsFacade);
    updates.reply = throwError(() => new Error('Invalid look'));
    const results: (string | null)[] = [];
    facade.createFromTemplate('Nimbus', 'Drafts emails', { agent: 'claude' }, (error, created) => {
      expect(created).toBe(true);
      results.push(error);
    });
    expect(results).toEqual(['Invalid look']);
  });

  it('can skip per-bot reload and selection during batched first-run creation', () => {
    const facade = TestBed.inject(BotsFacade);
    facade.loadBots();
    const callsBefore = lists.calls;
    const results: (string | null)[] = [];
    facade.createFromTemplate(
      'Nimbus',
      'Drafts emails',
      { agent: 'claude' },
      (error) => results.push(error),
      undefined,
      { select: false, refresh: false },
    );
    expect(results).toEqual([null]);
    expect(lists.calls).toBe(callsBefore);
    expect(facade.selectedBotId()).not.toBe(nimbus.id);
    facade.loadBots();
    expect(lists.calls).toBe(callsBefore + 1);
  });

  it('goes back to the golem the owner left, in order, and not to one the app picked itself', async () => {
    const history = new FakeHistory();
    TestBed.overrideProvider(historyHost, { useValue: history });
    const second = { ...nimbus, id: '22222222-2222-4222-8222-222222222222', name: 'Second' };
    const third = { ...nimbus, id: '33333333-3333-4333-8333-333333333333', name: 'Third' };
    lists.bots = [nimbus, second, third];
    const facade = TestBed.inject(BotsFacade);
    facade.loadBots();
    facade.selectBot(nimbus.id);
    facade.openBot(second.id);
    facade.openBot(third.id);
    facade.openBot(third.id);
    expect(history.entries).toHaveLength(3);

    await history.back();
    expect(facade.selectedBotId()).toBe(second.id);
    await history.back();
    expect(facade.selectedBotId()).toBe(nimbus.id);
    expect(history.index).toBe(0);
  });

  it.each([true, false])(
    'applies read=%s at once, then refreshes the list once for a burst',
    (read) => {
      vi.useFakeTimers();
      try {
        lists.bots = [{ ...nimbus, unread: read }];
        const info = TestBed.inject(GatewayInfoPort);
        const labels = vi.spyOn(info, 'modelLabel');
        const facade = TestBed.inject(BotsFacade);
        facade.loadBots();
        const listCalls = lists.calls;
        const labelCalls = labels.mock.calls.length;
        const saved = {
          ...nimbus,
          unread: !read,
          lastMessage: 'Newest reply',
          lastMessageAt: '2026-11-13T11:00:00.000Z',
        };
        lists.bots = [saved];
        updates.reply = of(saved);
        const settled: string[] = [];
        facade.updateBot(nimbus.id, { read }, undefined, () => settled.push('saved'));
        expect(facade.bots()).toEqual([saved]);
        expect(settled).toEqual(['saved']);
        facade.updateBot(nimbus.id, { read });
        facade.updateBot(nimbus.id, { read });
        expect(lists.calls).toBe(listCalls);
        vi.advanceTimersByTime(400);
        expect(lists.calls).toBe(listCalls + 1);
        expect(labels.mock.calls).toHaveLength(labelCalls + 1);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it('shows a message another client sent to the open golem without a reload', () => {
    vi.useFakeTimers();
    try {
      lists.bots = [nimbus];
      const facade = TestBed.inject(BotsFacade);
      facade.loadBots();
      facade.selectBot(nimbus.id);
      expect(facade.messages()).toEqual([]);
      vi.advanceTimersByTime(400);
      const listCalls = lists.calls;
      loads.messages = [hello];
      const fromPhone = { ...nimbus, lastMessage: 'hello fauve', unread: true };
      lists.bots = [fromPhone];

      facade.syncBot(nimbus.id);

      expect(facade.messages()).toEqual([hello]);
      vi.advanceTimersByTime(400);
      expect(lists.calls).toBe(listCalls + 1);
      expect(facade.bots()).toEqual([fromPhone]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reads only the list for a golem this window neither shows nor holds', () => {
    vi.useFakeTimers();
    try {
      const cirrus = { ...nimbus, id: '9f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6', name: 'Cirrus' };
      lists.bots = [nimbus, cirrus];
      const facade = TestBed.inject(BotsFacade);
      facade.loadBots();
      facade.selectBot(nimbus.id);
      vi.advanceTimersByTime(400);
      const listCalls = lists.calls;
      loads.ids.length = 0;

      facade.syncBot(cirrus.id);
      facade.syncBot(cirrus.id);

      expect(loads.ids).toEqual([]);
      vi.advanceTimersByTime(400);
      expect(lists.calls).toBe(listCalls + 1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("leaves the transcript of a turn this window runs to that turn's own end", () => {
    lists.bots = [nimbus];
    const facade = TestBed.inject(BotsFacade);
    facade.loadBots();
    facade.selectBot(nimbus.id);
    facade.send('hello fauve');
    loads.ids.length = 0;

    facade.syncBot(nimbus.id);

    expect(loads.ids).toEqual([]);
  });

  it('reads the transcript once more after a burst of live changes, and keeps the newest', () => {
    lists.bots = [nimbus];
    const facade = TestBed.inject(BotsFacade);
    facade.loadBots();
    facade.selectBot(nimbus.id);
    loads.hold = true;
    const reply = {
      ...hello,
      id: 'bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      role: 'assistant' as const,
    };

    facade.syncBot(nimbus.id);
    facade.syncBot(nimbus.id);
    facade.syncBot(nimbus.id);
    expect(loads.pending).toHaveLength(1);
    loads.pending[0]?.next([hello]);
    loads.pending[0]?.complete();
    expect(loads.pending).toHaveLength(2);
    loads.pending[1]?.next([hello, reply]);
    loads.pending[1]?.complete();

    expect(facade.messages()).toEqual([hello, reply]);
    expect(loads.pending).toHaveLength(2);
  });

  it('writes nothing to the store when a live read brings the rows it already holds', () => {
    lists.bots = [nimbus];
    loads.messages = [hello];
    const facade = TestBed.inject(BotsFacade);
    facade.loadBots();
    facade.selectBot(nimbus.id);
    const writes = messageWrites(facade);

    facade.syncBot(nimbus.id);

    expect(loads.loads).toBe(2);
    expect(facade.messages()).toEqual([hello]);
    expect(writes()).toBe(0);
  });

  it('keeps the rows a live read did not change, frozen and shared with the store', () => {
    lists.bots = [nimbus];
    loads.messages = [hello];
    const facade = TestBed.inject(BotsFacade);
    facade.loadBots();
    facade.selectBot(nimbus.id);
    const held = facade.messages()[0];
    const reply = { ...hello, id: 'reply-1', role: 'assistant' as const, content: 'Hi' };
    loads.messages = [{ ...hello }, reply];
    const writes = messageWrites(facade);

    facade.syncBot(nimbus.id);

    const rows = facade.messages();
    expect(rows).toEqual([hello, reply]);
    expect(rows[0]).toBe(held);
    expect(Object.isFrozen(rows)).toBe(true);
    expect(Object.isFrozen(rows[1])).toBe(true);
    expect(facade.store.get('MESSAGES').for(nimbus.id)().data).toBe(rows);
    expect(writes()).toBe(2);
    expect(facade.store.getHistory()).toHaveLength(1);
  });

  it('keeps a live read that answers before the first read of a golem just opened', () => {
    lists.bots = [nimbus];
    const facade = TestBed.inject(BotsFacade);
    facade.loadBots();
    loads.hold = true;
    const reply = {
      ...hello,
      id: 'bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      role: 'assistant' as const,
    };

    facade.selectBot(nimbus.id);
    facade.syncBot(nimbus.id);
    const [first, live] = loads.pending;
    live?.next([hello, reply]);
    live?.complete();
    first?.next([hello]);
    first?.complete();

    expect(facade.messages()).toEqual([hello, reply]);
  });

  it('ignores a late failure of the first read after a live read succeeds', () => {
    lists.bots = [nimbus];
    const facade = TestBed.inject(BotsFacade);
    facade.loadBots();
    loads.hold = true;
    facade.selectBot(nimbus.id);
    facade.syncBot(nimbus.id);
    const [first, live] = loads.pending;
    live.next([hello]);
    live.complete();
    first.error(unavailable());

    expect(facade.historyStatus()).toBe('ready');
    expect(facade.connectionProblem()).toBeNull();
    expect(facade.messages()).toEqual([hello]);
  });

  it('keeps history failures scoped to their golem and distinguishes malformed lists', () => {
    const facade = TestBed.inject(BotsFacade);
    loads.hold = true;
    facade.selectBot(nimbus.id);
    loads.pending[0].error(unavailable());
    expect(facade.historyStatus()).toBe('stale');
    facade.selectBot('other');
    expect(facade.historyStatus()).toBe('loading');
    expect(facade.connectionProblem()).toBeNull();
    loads.pending[1].error(new GatewayRequestError('invalid_json', 'Message list is invalid'));
    expect(facade.error()).toBe('Message list is invalid');
    expect(facade.connectionProblem()).toBeNull();
  });

  it('reads the open golem again when the window comes back', () => {
    lists.bots = [nimbus];
    const facade = TestBed.inject(BotsFacade);
    facade.loadBots();
    facade.syncOpen();
    expect(loads.ids).toEqual([]);
    facade.selectBot(nimbus.id);
    loads.ids.length = 0;
    loads.messages = [hello];

    facade.syncOpen();

    expect(loads.ids).toEqual([nimbus.id]);
    expect(facade.messages()).toEqual([hello]);
  });

  it('keeps a timestamp with more precision than the list reply', () => {
    lists.bots = [{ ...nimbus, unread: true }];
    const facade = TestBed.inject(BotsFacade);
    facade.loadBots();
    lists.hold = true;
    TestBed.inject(BotsStore).invalidateCacheFor('BOTS');
    facade.loadBots();
    updates.reply = of({
      ...nimbus,
      unread: false,
      lastMessage: 'Acknowledged',
      lastMessageAt: '2026-11-13T09:00:00.900Z',
    });
    facade.updateBot(nimbus.id, { read: true });
    lists.pending[0]?.next([
      { ...nimbus, unread: true, lastMessage: 'Older', lastMessageAt: '2026-11-13T09:00:00Z' },
    ]);
    lists.pending[0]?.complete();
    expect(facade.bots()[0]?.lastMessage).toBe('Acknowledged');
  });

  it('does not undo a newer bot setting when an earlier read acknowledgment arrives', () => {
    lists.bots = [nimbus];
    const facade = TestBed.inject(BotsFacade);
    facade.loadBots();
    const read = new Subject<Bot>();
    updates.reply = read;
    facade.updateBot(nimbus.id, { read: true });
    const changed = { ...nimbus, name: 'Renamed', model: 'new-model' };
    lists.bots = [changed];
    updates.reply = of(changed);
    facade.updateBot(nimbus.id, { name: 'Renamed' });
    read.next({ ...nimbus, unread: false });
    read.complete();
    expect(facade.bots()[0]).toEqual(changed);
  });

  it('keeps a newer cached message when an older read acknowledgment arrives', () => {
    lists.bots = [nimbus];
    const facade = TestBed.inject(BotsFacade);
    facade.loadBots();
    const reply = new Subject<Bot>();
    updates.reply = reply;
    facade.updateBot(nimbus.id, { read: true });
    const newest = {
      ...nimbus,
      unread: true,
      lastMessage: 'Arrived after the read request',
      lastMessageAt: '2026-11-13T11:00:00.000Z',
    };
    lists.bots = [newest];
    TestBed.inject(BotsStore).invalidateCacheFor('BOTS');
    facade.loadBots();
    reply.next(nimbus);
    reply.complete();
    expect(facade.bots()).toEqual([newest]);
  });

  it('keeps the latest read mutation when acknowledgments arrive in reverse order', () => {
    lists.bots = [{ ...nimbus, unread: true }];
    const facade = TestBed.inject(BotsFacade);
    facade.loadBots();
    const older = new Subject<Bot>();
    updates.reply = older;
    facade.updateBot(nimbus.id, { read: true });
    updates.reply = of({ ...nimbus, unread: true });
    facade.updateBot(nimbus.id, { read: false });
    older.next({ ...nimbus, unread: false });
    older.complete();
    expect(facade.bots()[0]?.unread).toBe(true);
  });

  it('keeps an acknowledged read state when a list requested earlier arrives later', () => {
    lists.bots = [nimbus];
    const facade = TestBed.inject(BotsFacade);
    facade.loadBots();
    lists.hold = true;
    TestBed.inject(BotsStore).invalidateCacheFor('BOTS');
    facade.loadBots();
    const saved = {
      ...nimbus,
      unread: true,
      lastMessage: 'Acknowledged preview',
      lastMessageAt: '2026-11-13T11:00:00.000Z',
    };
    updates.reply = of(saved);
    facade.updateBot(nimbus.id, { read: false });
    lists.pending[0]?.next([nimbus]);
    lists.pending[0]?.complete();
    expect(facade.bots()).toEqual([saved]);
    expect(lists.calls).toBe(2);
  });

  it('accepts a newer message from an overlapping list instead of masking it with a read acknowledgment', () => {
    lists.bots = [nimbus];
    const facade = TestBed.inject(BotsFacade);
    facade.loadBots();
    lists.hold = true;
    TestBed.inject(BotsStore).invalidateCacheFor('BOTS');
    facade.loadBots();
    updates.reply = of(nimbus);
    facade.updateBot(nimbus.id, { read: true });
    const newest = {
      ...nimbus,
      unread: true,
      lastMessage: 'A newer incoming message',
      lastMessageAt: '2026-11-13T11:00:00.000Z',
    };
    lists.pending[0]?.next([newest]);
    lists.pending[0]?.complete();
    expect(facade.bots()).toEqual([newest]);
  });

  it('flags an agent list that failed to load and clears the flag on the next load', () => {
    let fail = true;
    TestBed.overrideProvider(GatewayInfoPort, {
      useValue: {
        modelLabel: () => of('Claude · sonnet'),
        models: () => throwError(() => new Error('models_unsupported')),
        agents: () => (fail ? throwError(() => new Error('offline')) : of([])),
      },
    });
    const facade = TestBed.inject(BotsFacade);
    facade.loadBots();
    expect(facade.agentsFailed()).toBe(true);
    expect(facade.modelLabel()).toBe('Claude · sonnet');
    fail = false;
    facade.reconnect();
    expect(facade.agentsFailed()).toBe(false);
  });

  it('shares an account read across live refreshes and discards it on a server change', () => {
    const facade = TestBed.inject(BotsFacade);
    facade.loadBots();
    signIns.pending = new Subject();
    facade.loadSignIns('claude');
    TestBed.inject(BotsStore).invalidateCacheFor('BOTS');
    facade.loadBots();
    facade.loadSignIns('claude');
    expect(signIns.reads).toEqual(['claude']);
    signIns.pending.next([]);
    expect(facade.signIns()).toEqual({ claude: [] });

    facade.loadSignIns('claude');
    facade.reconnect();
    signIns.pending.error(new Error('old host'));
    expect(facade.signInsFailed()).toEqual({});
    expect(facade.signIns()).toEqual({});
  });

  it('reads accounts on demand and keeps a successful sign-in over a late read', () => {
    const go: AgentSignIn = {
      id: 'opencode-go',
      label: 'OpenCode Go',
      signedIn: false,
      keyUrl: 'https://opencode.ai/go',
    };
    let modelReads = 0;
    TestBed.overrideProvider(GatewayInfoPort, {
      useValue: {
        modelLabel: () => of('Claude · sonnet'),
        models: () => {
          modelReads += 1;
          return throwError(() => new Error('models_unsupported'));
        },
        agents: () =>
          of([
            { id: 'claude', label: 'Claude Code', installed: true, installHint: null },
            { id: 'opencode', label: 'OpenCode', installed: true, installHint: null },
            { id: 'later', label: 'Later', installed: false, installHint: 'npm i later' },
          ]),
      },
    });
    signIns.accounts = { opencode: [go] };
    const facade = TestBed.inject(BotsFacade);
    facade.loadBots();
    facade.selectBot(nimbus.id);
    expect(signIns.reads).toEqual([]);
    facade.loadSignIns('opencode');
    expect(facade.signIns()).toEqual({ opencode: [go] });
    signIns.pending = new Subject();
    facade.loadSignIns('opencode');

    signIns.reply = new Subject<AgentSignIn[]>();
    const reads = modelReads;
    facade.signIn('opencode', 'opencode-go', 'sk-live-12345678');
    expect(signIns.calls).toEqual([['opencode', 'opencode-go', 'sk-live-12345678']]);
    expect(facade.signingIn()).toBe('opencode-go');
    TestBed.inject(BotsStore).invalidateCacheFor('BOTS');
    facade.loadBots();
    signIns.reply.next([{ ...go, signedIn: true }]);
    signIns.pending.next([go]);
    expect(facade.signingIn()).toBeNull();
    expect(facade.signIns()['opencode']).toEqual([{ ...go, signedIn: true }]);
    expect(modelReads).toBe(reads + 1);

    signIns.reply = new Subject<AgentSignIn[]>();
    facade.signIn('opencode', 'opencode-go', 'sk-rejected-1');
    signIns.reply.error(new GatewayRequestError('agent_sign_in_failed', 'Invalid credential'));
    expect(facade.signingIn()).toBeNull();
    expect(facade.signInError()).toBe('Invalid credential');

    signIns.accounts = {};
    facade.reconnect();
    expect(facade.signIns()).toEqual({});
    signIns.pending = null;
    facade.loadSignIns('opencode');
    expect(facade.signIns()).toEqual({ opencode: [] });
    expect(facade.signInError()).toBeNull();
  });

  it("says why an agent's accounts could not be read, and clears the error on success", () => {
    TestBed.overrideProvider(GatewayInfoPort, {
      useValue: {
        modelLabel: () => of('Claude · sonnet'),
        models: () => throwError(() => new Error('models_unsupported')),
        agents: () =>
          of([{ id: 'opencode', label: 'OpenCode', installed: true, installHint: null }]),
      },
    });
    signIns.failure = new GatewayRequestError('not_found', 'Not found');
    const facade = TestBed.inject(BotsFacade);
    facade.loadBots();
    facade.loadSignIns('opencode');
    expect(facade.signInsFailed()['opencode']).toContain('host gateway is older than this app');

    signIns.failure = new GatewayRequestError('agent_sign_in_failed', 'opencode could not start');
    facade.loadSignIns('opencode');
    expect(facade.signInsFailed()).toEqual({
      opencode: "Could not check this provider's accounts: opencode could not start",
    });

    signIns.failure = null;
    facade.loadSignIns('opencode');
    expect(facade.signInsFailed()).toEqual({});
  });

  it('clears a loaded agent list when a later reload fails', () => {
    let fail = false;
    TestBed.overrideProvider(GatewayInfoPort, {
      useValue: {
        modelLabel: () => of('Claude · sonnet'),
        models: () => throwError(() => new Error('models_unsupported')),
        agents: () =>
          fail
            ? throwError(() => new Error('offline'))
            : of([{ id: 'claude', label: 'Claude Code', installed: true, installHint: null }]),
      },
    });
    const facade = TestBed.inject(BotsFacade);
    facade.loadBots();
    expect(facade.agents().map((agent) => agent.id)).toEqual(['claude']);
    fail = true;
    facade.createBot('Nimbus');
    expect(facade.agents()).toEqual([]);
    expect(facade.agentsFailed()).toBe(true);
  });

  it('labels the model chip with the open bot agent or the gateway default', () => {
    lists.bots = [
      nimbus,
      { ...nimbus, id: '11111111-2222-4333-8444-555555555555', agent: 'claude' },
    ];
    const facade = TestBed.inject(BotsFacade);
    facade.loadBots();
    expect(facade.agents().map((agent) => agent.id)).toEqual(['claude']);
    facade.selectBot(nimbus.id);
    expect(facade.botModelLabel()).toBe('Claude · sonnet');
    facade.selectBot('11111111-2222-4333-8444-555555555555');
    expect(facade.botModelLabel()).toBe('Claude Code');
  });

  it("reloads the label and the open bot's models after the server default model changes", () => {
    let label = 'Claude · sonnet';
    let defaultId = 'sonnet';
    TestBed.overrideProvider(GatewayInfoPort, {
      useValue: {
        modelLabel: () => of(label),
        agents: () => of([]),
        models: () => of({ provider: 'claude', models: [], defaultId }),
      },
    });
    const facade = TestBed.inject(BotsFacade);
    facade.loadBots();
    facade.selectBot(nimbus.id);
    expect(facade.models()?.defaultId).toBe('sonnet');
    label = 'Claude · haiku';
    defaultId = 'haiku';
    facade.refreshServerInfo();
    expect(facade.modelLabel()).toBe('Claude · haiku');
    expect(facade.models()?.defaultId).toBe('haiku');
  });

  it("browses another provider's models without saving, and moves the bot only on a model pick", () => {
    const own = {
      provider: 'claude',
      models: [],
      defaultId: 'opus',
      efforts: [],
      defaultEffort: null,
    };
    const other = {
      provider: 'opencode',
      models: [{ id: 'opencode-go/kimi-k3', label: 'OpenCode Go/Kimi K3' }],
      defaultId: null,
      efforts: [],
      defaultEffort: null,
    };
    const asked: string[] = [];
    TestBed.overrideProvider(GatewayInfoPort, {
      useValue: {
        modelLabel: () => of('Claude · sonnet'),
        agents: () => of([]),
        models: () => of(own),
        providerModels: (agent: string) => {
          asked.push(agent);
          return of(other);
        },
      },
    });
    lists.bots = [{ ...nimbus, agent: 'claude', model: 'haiku', effort: 'low' }];
    const facade = TestBed.inject(BotsFacade);
    facade.loadBots();
    facade.selectBot(nimbus.id);
    const saved = updates.patches.length;
    facade.browseProvider('opencode');
    expect(asked).toEqual(['opencode']);
    expect(facade.browsing()).toEqual({
      botId: nimbus.id,
      agent: 'opencode',
      list: other,
      loaded: true,
      error: null,
    });
    facade.browseProvider(null);
    expect(facade.browsing()).toBeNull();
    expect(updates.patches.length).toBe(saved);
    facade.browseProvider('opencode');
    facade.chooseModel('opencode', 'opencode-go/kimi-k3');
    expect(updates.patches.at(-1)).toEqual({
      id: nimbus.id,
      patch: { agent: 'opencode', model: 'opencode-go/kimi-k3' },
    });
    expect(facade.browsing()).toBeNull();
    facade.browseProvider('opencode');
    facade.selectBot(nimbus.id);
    expect(facade.browsing()).toBeNull();
  });

  describe('the model menu', () => {
    const own: ModelList = {
      provider: 'claude',
      models: [],
      defaultId: 'opus',
      efforts: [],
      defaultEffort: null,
    };
    const other: ModelList = {
      provider: 'opencode',
      models: [{ id: 'opencode-go/kimi-k3', label: 'OpenCode Go/Kimi K3' }],
      defaultId: null,
      efforts: [],
      defaultEffort: null,
    };

    function open(info: {
      models?: () => Observable<ModelList>;
      providerModels?: (agent: string, model: string | null) => Observable<ModelList>;
    }): BotsFacade {
      TestBed.overrideProvider(GatewayInfoPort, {
        useValue: {
          modelLabel: () => of('Claude · sonnet'),
          agents: () => of([]),
          models: info.models ?? (() => of(own)),
          providerModels: info.providerModels ?? (() => of(other)),
        },
      });
      lists.bots = [{ ...nimbus, agent: 'claude', model: 'haiku', effort: 'low' }];
      const facade = TestBed.inject(BotsFacade);
      facade.loadBots();
      facade.selectBot(nimbus.id);
      return facade;
    }

    it('keeps only the newest browse, even when an older one answers late', () => {
      const answers = new Map<string, Subject<ModelList>>();
      const facade = open({
        providerModels: (agent) => {
          const answer = new Subject<ModelList>();
          answers.set(agent, answer);
          return answer;
        },
      });
      facade.browseProvider('opencode');
      facade.browseProvider('codex');
      answers.get('codex')!.next({ ...other, provider: 'codex' });
      answers.get('opencode')!.next(other);
      expect(facade.browsing()).toEqual({
        botId: nimbus.id,
        agent: 'codex',
        list: { ...other, provider: 'codex' },
        loaded: true,
        error: null,
      });
    });

    it('ends a browse of a provider with no list, so the menu can offer the provider as it is', () => {
      const facade = open({
        providerModels: () =>
          throwError(() => new GatewayRequestError('models_unsupported', 'No model to pick')),
      });
      facade.browseProvider('custom');
      expect(facade.browsing()).toEqual({
        botId: nimbus.id,
        agent: 'custom',
        list: null,
        loaded: true,
        error: null,
      });
    });

    it('keeps why a list could not be read, and asks again on retry', () => {
      let calls = 0;
      const reason = 'The model list could not be read from the agent: model list timed out';
      const facade = open({
        models: () => {
          calls += 1;
          return calls === 1
            ? throwError(() => new GatewayRequestError('models_unavailable', reason))
            : of(own);
        },
        providerModels: () =>
          throwError(() => new GatewayRequestError('models_unavailable', reason)),
      });
      facade.browseProvider('opencode');
      expect(facade.browsing()?.error).toBe(reason);
      expect(facade.modelsError()).toBe(reason);
      expect(facade.models()).toBeNull();
      facade.retryModels();
      expect(facade.modelsError()).toBeNull();
      expect(facade.models()).toEqual(own);
    });

    it('marks a list the signed-out agent stopped by its code, and no other failure', () => {
      const signedOut = new GatewayRequestError(
        'agent_signed_out',
        'The model list could not be read from the agent: Missing API key for mistral provider. Not signed in on the host: Sign it in from Providers, or run vibe --setup on the host.',
      );
      const facade = open({
        models: () => throwError(() => signedOut),
        providerModels: () =>
          throwError(() => new GatewayRequestError('models_unavailable', 'model list timed out')),
      });
      expect(facade.modelsError()).toBe(signedOut.message);
      expect(facade.modelsSignedOut()).toBe(true);
      facade.browseProvider('opencode');
      expect(facade.browsing()?.signedOut).toBeUndefined();
      expect(facade.browsing()?.error).toBe('model list timed out');
    });

    it('reads the model list again by itself once the agent signs in on the host', () => {
      let calls = 0;
      const facade = open({
        models: () => {
          calls += 1;
          return calls === 1
            ? throwError(() => new GatewayRequestError('agent_signed_out', 'Not signed in'))
            : of(own);
        },
      });
      const signIn = TestBed.inject(ProviderSignInFacade);
      signIn.start('vibe');
      expect(signIn.signIn()).toMatchObject({ agent: 'vibe', phase: 'waiting', needsCode: false });
      signIn.confirm();
      expect(signIn.signIn()?.phase).toBe('finishing');
      expect(calls).toBe(1);
      providerSignIns.waits[0]!.complete();
      expect(providerSignIns.calls).toEqual(['start vibe', 'wait vibe']);
      expect(signIn.signIn()).toBeNull();
      expect(calls).toBe(2);
      expect(facade.modelsSignedOut()).toBe(false);
      expect(facade.modelsError()).toBeNull();
      expect(facade.models()).toEqual(own);
    });

    it('keeps the sign-in error on screen and does not read the list again when it fails', () => {
      let calls = 0;
      const facade = open({
        models: () => {
          calls += 1;
          return throwError(() => new GatewayRequestError('agent_signed_out', 'Not signed in'));
        },
      });
      const signIn = TestBed.inject(ProviderSignInFacade);
      signIn.start('vibe');
      signIn.confirm();
      providerSignIns.waits[0]!.error(new Error('Mistral Vibe: not finished yet'));
      expect(signIn.signIn()).toMatchObject({
        phase: 'waiting',
        error: 'Mistral Vibe: not finished yet',
      });
      expect(calls).toBe(1);
      expect(facade.modelsSignedOut()).toBe(true);
    });

    it('leaves a list that did not fail alone when some agent signs in', () => {
      let calls = 0;
      open({
        models: () => {
          calls += 1;
          return of(own);
        },
      });
      const signIn = TestBed.inject(ProviderSignInFacade);
      signIn.start('vibe');
      signIn.confirm();
      providerSignIns.waits[0]!.complete();
      expect(calls).toBe(1);
    });

    it('previews the target model efforts and saves the provider, model and effort together', () => {
      const first = new Subject<ModelList>();
      const second = new Subject<ModelList>();
      const facade = open({
        providerModels: (_, model) =>
          model === 'one' ? first : model === 'two' ? second : of(other),
      });
      const before = updates.patches.length;
      facade.browseProvider('opencode');
      facade.browseProvider('opencode', 'one');
      facade.browseProvider('opencode', 'two');
      const efforts = [{ id: 'high', label: 'High' }];
      second.next({ ...other, efforts });
      first.next(other);
      expect(facade.browsing()?.list?.efforts).toEqual(efforts);
      facade.setEffort('high');
      expect(updates.patches).toHaveLength(before);
      const pending = new Subject<Bot>();
      updates.reply = pending;
      facade.chooseModel('opencode', 'two');
      expect(updates.patches.at(-1)?.patch).toEqual({
        agent: 'opencode',
        model: 'two',
        effort: 'high',
      });
      pending.error(new Error('Try later'));
      expect(facade.browsing()?.effort).toBe('high');
      facade.browseProvider('opencode', 'one');
      expect(facade.browsing()?.effort).toBeUndefined();
    });

    it('enables a second choice after the write and uses only its efforts', () => {
      const first = new Subject<ModelList>();
      const second = new Subject<ModelList>();
      const reads = [of(own), first, second];
      const facade = open({ models: () => reads.shift()! });
      const listCalls = lists.calls;
      const write = new Subject<Bot>();
      updates.reply = write;
      facade.setModel('opus');
      expect(facade.saving()).toEqual({ model: 'opus' });
      write.next({ ...nimbus, agent: 'claude', model: 'opus' });
      expect(facade.saving()).toBeNull();
      expect(facade.loadingEfforts()).toBe(true);
      expect(facade.models()).toEqual(own);
      expect(facade.bots()[0].model).toBe('opus');
      updates.reply = of({ ...nimbus, agent: 'claude', model: 'sonnet' });
      facade.setModel('sonnet');
      expect(lists.calls).toBe(listCalls);
      expect(facade.bots()[0].model).toBe('sonnet');
      first.next({ ...own, defaultEffort: 'high' });
      expect(facade.loadingEfforts()).toBe(true);
      second.next({ ...own, defaultEffort: 'low' });
      expect(facade.loadingEfforts()).toBe(false);
      expect(facade.models()?.defaultEffort).toBe('low');
    });

    it('supersedes a pending bot list that predates a model change', () => {
      const facade = open({});
      lists.hold = true;
      TestBed.inject(BotsStore).invalidateCacheFor('BOTS');
      facade.loadBots();
      const bot = { ...nimbus, agent: 'claude', model: 'opus' };
      updates.reply = of(bot);
      facade.setModel('opus');
      lists.pending[0].next([nimbus]);
      expect(facade.bots()[0].model).toBe('opus');
      expect(lists.pending).toHaveLength(2);
      lists.pending[1].next([bot]);
      expect(facade.bots()[0].model).toBe('opus');
    });

    it('settles the model save on a newer list refresh and ignores the stale response', () => {
      const reads = [new Subject<ModelList>(), new Subject<ModelList>()];
      let index = 0;
      const facade = open({ models: () => [of(own), ...reads][index++]! });
      facade.setModel('opus');
      facade.refreshServerInfo();
      reads[1]!.next({ ...own, defaultEffort: 'high' });
      expect(facade.saving()).toBeNull();
      reads[0]!.next(own);
      expect(facade.models()?.defaultEffort).toBe('high');
    });

    it('offers a retry instead of leaving a stalled model list loading', () => {
      vi.useFakeTimers();
      try {
        const stalled = new Subject<ModelList>();
        const facade = open({ providerModels: (_, model) => (model ? stalled : of(other)) });
        facade.browseProvider('opencode');
        facade.browseProvider('opencode', 'one');
        vi.advanceTimersByTime(65_000);
        expect(facade.browsing()?.error).toContain('timed out');
        facade.retryModels();
        stalled.next(other);
        expect(facade.browsing()).toMatchObject({ model: 'one', loaded: true, error: null });
      } finally {
        vi.useRealTimers();
      }
    });

    it('shows a chosen model as saving until the save and the new list settle, and keeps the browse on a failed save', () => {
      let reload: Subject<ModelList> | null = null;
      const facade = open({ models: () => reload ?? of(own) });
      facade.browseProvider('opencode');
      const refused = new Subject<Bot>();
      updates.reply = refused;
      facade.chooseModel('opencode', 'opencode-go/kimi-k3');
      expect(facade.browsing()?.agent).toBe('opencode');
      expect(facade.saving()).toEqual({ agent: 'opencode', model: 'opencode-go/kimi-k3' });
      refused.error(new Error('Gateway refused'));
      expect(facade.saving()).toBeNull();
      expect(facade.saveError()).toBe('Gateway refused');
      expect(facade.browsing()?.agent).toBe('opencode');

      const saved = new Subject<Bot>();
      updates.reply = saved;
      reload = new Subject<ModelList>();
      facade.chooseModel('opencode', 'opencode-go/kimi-k3');
      expect(facade.saveError()).toBeNull();
      saved.next({ ...nimbus, agent: 'opencode', model: 'opencode-go/kimi-k3' });
      saved.complete();
      expect(facade.saving()).not.toBeNull();
      expect(facade.browsing()?.agent).toBe('opencode');
      reload.next(other);
      expect(facade.saving()).toBeNull();
      expect(facade.browsing()).toBeNull();
      expect(facade.models()).toEqual(other);
    });

    it('keeps showing a saved pick while the bot list catches up', () => {
      const facade = open({});
      lists.hold = true;
      updates.reply = of({ ...nimbus, agent: 'claude', model: 'haiku', effort: 'high' });
      facade.setEffort('high');
      expect(facade.saving()).toBeNull();
      expect(facade.bots().find((bot) => bot.id === nimbus.id)?.effort).toBe('high');
    });

    it('ignores a late failure of an earlier pick once a later one saved', () => {
      const facade = open({});
      const first = new Subject<Bot>();
      const second = new Subject<Bot>();
      updates.reply = first;
      facade.setEffort('high');
      updates.reply = second;
      facade.setEffort('low');
      second.next(nimbus);
      first.error(new Error('Gateway refused'));
      expect(facade.saveError()).toBeNull();
    });

    it('keeps a failed save of the left server out of saveError, also when it fails after the change', () => {
      const facade = open({});
      updates.reply = throwError(() => new Error('Gateway refused'));
      facade.setEffort('high');
      expect(facade.saveError()).toBe('Gateway refused');
      facade.reconnect();
      facade.selectBot(nimbus.id);
      expect(facade.saveError()).toBeNull();

      const late = new Subject<Bot>();
      updates.reply = late;
      facade.setEffort('low');
      facade.reconnect();
      facade.selectBot(nimbus.id);
      late.error(new Error('old host'));
      expect(facade.saveError()).toBeNull();
    });

    it("never ends another bot's browse when a choice lands after a bot switch", () => {
      const facade = open({});
      facade.browseProvider('opencode');
      const answer = new Subject<Bot>();
      updates.reply = answer;
      facade.chooseModel('opencode', 'opencode-go/kimi-k3');
      const cirrus = '7a2d2e4b-8c3e-4d9f-8b21-22c3d4e5f607';
      facade.selectBot(cirrus);
      facade.browseProvider('opencode');
      answer.next({ ...nimbus, agent: 'opencode', model: 'opencode-go/kimi-k3' });
      expect(facade.browsing()?.botId).toBe(cirrus);
    });

    it('shows a picked effort as saving until it is saved', () => {
      const facade = open({});
      const answer = new Subject<Bot>();
      updates.reply = answer;
      facade.setEffort('high');
      expect(facade.saving()).toEqual({ effort: 'high' });
      answer.next(nimbus);
      expect(facade.saving()).toBeNull();
    });
  });

  it('lists the open bot models, picks one, and labels the chip with it', () => {
    const list = {
      provider: 'claude',
      models: [{ id: 'opus', label: 'Opus 5.5', description: 'Best for complex tasks' }],
      defaultId: 'sonnet',
      efforts: [],
      defaultEffort: null,
    };
    const asked: string[] = [];
    TestBed.overrideProvider(GatewayInfoPort, {
      useValue: {
        modelLabel: () => of('Claude · sonnet'),
        agents: () => of([]),
        models: (botId: string) => {
          asked.push(botId);
          return botId === nimbus.id ? of(list) : throwError(() => new Error('models_unsupported'));
        },
      },
    });
    const pebble = { ...nimbus, id: '11111111-2222-4333-8444-555555555555' };
    lists.bots = [{ ...nimbus, model: 'opus' }, pebble];
    const facade = TestBed.inject(BotsFacade);
    facade.loadBots();
    facade.selectBot(nimbus.id);
    expect(facade.models()).toEqual(list);
    expect(facade.botModelLabel()).toBe('Claude · Opus 5.5');
    facade.setModel(null);
    expect(updates.patches.at(-1)).toEqual({ id: nimbus.id, patch: { model: null } });
    expect(asked).toEqual([nimbus.id, nimbus.id]);
    facade.setEffort('high');
    expect(updates.patches.at(-1)).toEqual({ id: nimbus.id, patch: { effort: 'high' } });
    expect(asked).toEqual([nimbus.id, nimbus.id]);
    facade.updateBot(nimbus.id, { agent: 'claude' });
    expect(asked).toEqual([nimbus.id, nimbus.id, nimbus.id]);
    facade.selectBot(pebble.id);
    expect(facade.models()).toBeNull();
    expect(facade.modelsLoaded()).toBe(true);
    expect(facade.botModelLabel()).toBe('Claude · sonnet');
  });

  it("keeps the new provider's models when the old provider's slower list lands last", () => {
    const claude = {
      provider: 'claude',
      models: [{ id: 'opus', label: 'Opus 5.5' }],
      defaultId: 'opus',
      efforts: [],
      defaultEffort: null,
    };
    const opencode = {
      provider: 'opencode',
      models: [{ id: 'opencode-go/kimi-k3', label: 'OpenCode Go/Kimi K3' }],
      defaultId: null,
      efforts: [],
      defaultEffort: null,
    };
    const replies: Subject<ModelList>[] = [];
    TestBed.overrideProvider(GatewayInfoPort, {
      useValue: {
        modelLabel: () => of('Claude · sonnet'),
        agents: () => of([]),
        models: () => {
          const reply = new Subject<ModelList>();
          replies.push(reply);
          return reply;
        },
      },
    });
    lists.bots = [nimbus];
    const facade = TestBed.inject(BotsFacade);
    facade.loadBots();
    facade.selectBot(nimbus.id);
    facade.updateBot(nimbus.id, { agent: 'opencode' });
    expect(facade.models()).toBeNull();
    expect(facade.modelsLoaded()).toBe(false);
    replies.at(-1)?.next(opencode);
    replies[0]?.next(claude);
    expect(facade.models()).toEqual(opencode);
  });

  it('sends each message with the device the app read, and none before it was read (ADR 0245)', () => {
    lists.bots = [nimbus];
    const facade = TestBed.inject(BotsFacade);
    facade.loadBots();
    facade.selectBot(nimbus.id);
    facade.send('first');
    expect(send.devices.at(-1)).toBeUndefined();
    send.turns.complete();
    const device: DeviceDescriptor = {
      kind: 'desktop',
      name: 'MacBook Demo',
      os: 'macOS',
      computerId: 'aaaa1111-2222-4333-8444-555555555555',
    };
    TestBed.inject(DeviceOriginStore).update('DEVICE', { data: device });
    facade.send('second');
    expect(send.devices.at(-1)).toEqual(device);
  });

  it('sends a reply with the message it answers, toggles a reaction, and forwards to another bot', () => {
    const pebble = { ...nimbus, id: '11111111-2222-4333-8444-555555555555', name: 'Pebble' };
    lists.bots = [nimbus, pebble];
    const facade = TestBed.inject(BotsFacade);
    facade.loadBots();
    facade.selectBot(nimbus.id);
    const liked = { ...hello, botId: nimbus.id, reactions: ['👍' as const] };
    facade.replyTo(liked);
    expect(facade.replyingTo()?.id).toBe(liked.id);
    facade.send('Brew 2 cups', undefined, false);
    expect(send.sent.at(-1)).toEqual({ botId: nimbus.id, content: 'Brew 2 cups' });
    expect(facade.replyingTo()?.id).toBe(liked.id);
    send.turns.next({ messages: [hello], pendingApproval: null });
    send.turns.complete();
    facade.send('Why?');
    expect(send.sent.at(-1)).toEqual({ botId: nimbus.id, content: 'Why?', replyToId: liked.id });
    expect(facade.replyingTo()).toBeNull();

    send.turns.next({ messages: [hello], pendingApproval: null });
    send.turns.complete();

    facade.react(liked, '👍');
    facade.react(liked, '❤️');
    expect(actions.reacted).toEqual([[], ['👍', '❤️']]);

    facade.forward(liked, pebble.id);
    expect(facade.selectedBotId()).toBe(pebble.id);
    expect(send.sent.at(-1)).toEqual({
      botId: pebble.id,
      content: `Forwarded from Nimbus:\n\n${liked.content}`,
    });

    facade.deleteMessage(liked);
    expect(actions.removed).toEqual([liked.id]);
  });

  it('draws your message at once, before the gateway acknowledges it', () => {
    const facade = TestBed.inject(BotsFacade);
    facade.selectBot(nimbus.id);
    facade.send('hello fauve');
    expect(facade.inflight().map((entry) => entry.content)).toEqual(['hello fauve']);
    expect(facade.queued()).toEqual([]);
    send.turns.next({ messages: [hello], pendingApproval: null });
    expect(facade.inflight()).toEqual([]);
  });

  it('holds a message behind a busy golem in the outbox, not in the drawn copy', () => {
    const facade = TestBed.inject(BotsFacade);
    facade.selectBot(nimbus.id);
    facade.send('first');
    facade.send('second');
    expect(facade.inflight().map((entry) => entry.content)).toEqual(['first']);
    expect(facade.queued().map((entry) => entry.content)).toEqual(['second']);
  });

  it('reloads the transcript when a turn ends, so a reaction made during it stays', () => {
    const facade = TestBed.inject(BotsFacade);
    facade.selectBot(nimbus.id);
    facade.send('hello fauve');
    facade.react(hello, '👍');
    const before = loads.loads;
    send.turns.next({ messages: [hello], pendingApproval: null });
    send.turns.complete();
    expect(loads.loads).toBe(before + 1);
  });

  it('keeps a streaming reply distinct from its caption, then clears its result on a new turn', () => {
    const facade = TestBed.inject(BotsFacade);
    facade.selectBot(nimbus.id);
    facade.send('hello fauve');
    send.turns.next({
      messages: [hello],
      pendingApproval: null,
      source: 'tool',
      status: 'Searching the web',
    });
    expect(facade.activityFor(nimbus.id)).toBe('search');
    send.turns.next({
      messages: [hello, echo],
      pendingApproval: null,
      source: 'delta',
      status: 'Checking',
      streaming: true,
    });
    expect(facade.activityFor(nimbus.id)).toBe('write');
    expect(facade.liveStatus()).toBe('Checking');
    send.turns.next({ messages: [hello, echo], pendingApproval: null, done: true });
    send.turns.complete();
    expect(facade.lastTurnResult()?.result).toBe('done');
    facade.send('again');
    expect(facade.lastTurnResult()).toBeNull();
    send.turns.next({ messages: [hello, echo], pendingApproval: null });
    send.turns.complete();
    expect(facade.lastTurnResult()).toBeNull();
  });

  it('never signals success after a declined action, even when the stream stores its reply', () => {
    const facade = TestBed.inject(BotsFacade);
    facade.selectBot(nimbus.id);
    facade.send('hello fauve');
    send.turns.next({ messages: [hello], pendingApproval: approval });
    facade.decide(approval.id, 'deny');
    send.turns.next({ messages: [hello, echo], pendingApproval: null, done: true });
    send.turns.complete();
    expect(facade.lastTurnResult()).toBeNull();
  });

  it('distinguishes a stopped turn from a failed turn and clears the gesture on switching chats', () => {
    const facade = TestBed.inject(BotsFacade);
    facade.selectBot(nimbus.id);
    facade.send('hello fauve');
    send.turns.error(new GatewayRequestError('chat_error', 'Stopped by you'));
    expect(facade.lastTurnResult()?.result).toBe('interrupted');
    facade.send('again');
    send.turns.error(new GatewayRequestError('chat_error', 'Could not finish'));
    expect(facade.lastTurnResult()?.result).toBe('error');
    facade.selectBot('another');
    expect(facade.lastTurnResult()).toBeNull();
  });

  it('marks a bot busy while its turn is open and while an approval is pending', () => {
    const facade = TestBed.inject(BotsFacade);
    facade.selectBot(nimbus.id);
    facade.send('hello fauve');
    expect(facade.busyIds().has(nimbus.id)).toBe(true);
    send.turns.next({ messages: [hello], pendingApproval: approval });
    send.turns.complete();
    expect(facade.busyIds().has(nimbus.id)).toBe(true);
    facade.decide(approval.id, 'deny');
    expect(facade.busyIds().has(nimbus.id)).toBe(false);
  });

  it('marks a bot busy while the gateway says it works on a turn this window did not start', () => {
    const facade = TestBed.inject(BotsFacade);
    facade.markWorking(nimbus.id, true);
    expect(facade.busyIds().has(nimbus.id)).toBe(true);
    expect(facade.turnIds().has(nimbus.id)).toBe(true);
    expect(facade.elsewhereIds().has(nimbus.id)).toBe(true);

    facade.selectBot(nimbus.id);
    facade.send('hello fauve');
    expect(facade.elsewhereIds().has(nimbus.id)).toBe(false);
    send.turns.next({ messages: [hello], pendingApproval: null });
    send.turns.complete();
    expect(facade.elsewhereIds().has(nimbus.id)).toBe(true);

    facade.markWorking(nimbus.id, false);
    expect(facade.busyIds().has(nimbus.id)).toBe(false);

    facade.markWorking(nimbus.id, true);
    facade.forgetWorking();
    expect(facade.busyIds().has(nimbus.id)).toBe(false);
  });

  it('names the turns the open golem runs, and forgets them once it stops working', () => {
    const facade = TestBed.inject(BotsFacade);
    expect(facade.openTurns()).toEqual([]);

    facade.selectBot(nimbus.id);
    facade.markWorking(nimbus.id, true);
    facade.markTurns(nimbus.id, [buildTurn, briefTurn]);
    expect(facade.openTurns()).toEqual([buildTurn, briefTurn]);

    facade.markWorking(nimbus.id, false);
    expect(facade.openTurns()).toEqual([]);

    facade.markWorking(nimbus.id, true);
    facade.markTurns(nimbus.id, [buildTurn]);
    facade.forgetWorking();
    expect(facade.openTurns()).toEqual([]);
  });

  it('stops the chosen turn and waits for the gateway list before offering another stop', () => {
    const facade = TestBed.inject(BotsFacade);
    facade.selectBot(nimbus.id);
    facade.markWorking(nimbus.id, true);
    facade.markTurns(nimbus.id, [buildTurn, briefTurn]);

    facade.stopTurn(buildTurn.id);
    expect(stops.calls).toEqual([{ botId: nimbus.id, turnId: buildTurn.id }]);
    expect(facade.stoppingTurn()).toBe(buildTurn.id);

    facade.stopTurn(briefTurn.id);
    expect(stops.calls).toHaveLength(1);

    stops.replies[0]?.next([briefTurn]);
    stops.replies[0]?.complete();
    expect(facade.openTurns()).toEqual([briefTurn]);
    expect(facade.stoppingTurn()).toBeNull();
  });

  it('treats a turn the gateway no longer runs as stopped, and reports any other failure', () => {
    const facade = TestBed.inject(BotsFacade);
    facade.selectBot(nimbus.id);
    facade.markTurns(nimbus.id, [buildTurn]);

    stops.reply = throwError(() => new GatewayRequestError('turn_not_found', 'gone'));
    facade.stopTurn(buildTurn.id);
    expect(facade.stoppingTurn()).toBeNull();
    expect(facade.error()).toBeNull();

    stops.reply = throwError(() => new Error('Could not stop that work'));
    facade.stopTurn(buildTurn.id);
    expect(facade.stoppingTurn()).toBeNull();
    expect(facade.error()).toBe('Could not stop that work');
  });

  it('holds the reload guard while a turn is on its way', () => {
    const facade = TestBed.inject(BotsFacade);
    const guard = TestBed.inject(ReloadGuard);
    facade.selectBot(nimbus.id);
    facade.send('hello fauve');
    TestBed.tick();
    expect(guard.busy()).toBe(true);
    send.turns.next({ messages: [hello], pendingApproval: null });
    send.turns.complete();
    TestBed.tick();
    expect(guard.busy()).toBe(false);
  });

  it('shows the gateway error instead of an empty cached list', () => {
    lists.failure = new GatewayRequestError('unavailable', 'Gateway unavailable');
    const facade = TestBed.inject(BotsFacade);
    facade.loadBots();
    expect(facade.error()).toBe('Gateway unavailable');
    expect(facade.connectionStatus()).toBe('Gateway unavailable');
    expect(facade.bots()).toEqual([]);
  });

  it('reports the connected gateway and the bot count', () => {
    const facade = TestBed.inject(BotsFacade);
    facade.loadBots();
    expect(facade.connectionStatus()).toBe('Connected to http://127.0.0.1:4937 (0 agents)');

    lists.bots = [nimbus];
    TestBed.inject(GatewayConnection).save('http://100.64.0.2:4937');
    facade.reconnect();
    expect(facade.connectionStatus()).toBe('Connected to http://100.64.0.2:4937 (1 agent)');
  });

  it('keeps the latest bot list when an older request finishes last', () => {
    lists.hold = true;
    const facade = TestBed.inject(BotsFacade);
    facade.loadBots();
    const first = lists.pending[0];
    lists.bots = [nimbus];
    TestBed.inject(GatewayConnection).save('http://100.64.0.2:4937');
    facade.reconnect();
    const second = lists.pending[1];
    if (first === undefined || second === undefined) {
      throw new Error('both lists should be in flight');
    }
    second.next([nimbus]);
    second.complete();
    first.next([]);
    first.complete();
    expect(facade.connectionStatus()).toBe('Connected to http://100.64.0.2:4937 (1 agent)');
    expect(facade.bots()).toEqual([nimbus]);
  });

  it('queues a message sent while a turn is running and sends it after the turn', () => {
    const facade = TestBed.inject(BotsFacade);
    facade.loadBots();
    facade.selectBot(nimbus.id);
    facade.send('first');
    expect(send.sent).toHaveLength(1);

    facade.send('second');
    expect(send.sent).toHaveLength(1);
    expect(facade.queued().map((entry) => entry.content)).toEqual(['second']);
    expect(send.steered).toEqual([]);

    send.turns.next({ messages: [hello], pendingApproval: null });
    send.turns.complete();
    expect(send.sent).toHaveLength(2);
    expect(send.sent.at(-1)).toEqual({ botId: nimbus.id, content: 'second' });
  });

  describe('steering a running turn', () => {
    const steeredRow: ChatMessage = { ...hello, id: 'steered-row', content: 'second' };

    const running = (): BotsFacade => {
      const facade = TestBed.inject(BotsFacade);
      facade.loadBots();
      facade.selectBot(nimbus.id);
      facade.send('first');
      send.turns.next({ messages: [hello], pendingApproval: null });
      return facade;
    };

    const answer = (index: number, message: ChatMessage | null): void => {
      const steer = send.steers[index];
      if (steer === undefined) {
        throw new Error(`steer ${index} was not sent`);
      }
      steer.next(message);
      steer.complete();
    };

    it('keeps an accepted voice follow-up out of the chat across older stream snapshots and the final reply', () => {
      const facade = TestBed.inject(BotsFacade);
      facade.loadBots();
      facade.selectBot(nimbus.id);
      const callId = crypto.randomUUID();
      const say = (text: string) =>
        facade.send(text, undefined, false, undefined, undefined, callId);
      say('first');
      say('second');
      expect(send.steered).toHaveLength(0);
      send.turns.next({ messages: [hello], pendingApproval: null });
      expect(send.steered).toHaveLength(1);
      const follow = { ...steeredRow, spoken: true as const };
      answer(0, follow);
      expect(facade.queued()).toHaveLength(0);
      expect(facade.messages()).not.toContainEqual(follow);
      send.turns.next({ messages: [hello], pendingApproval: null });
      expect(facade.messages()).not.toContainEqual(follow);
      send.turns.next({ messages: [hello, follow], pendingApproval: null });
      expect(facade.messages()).toEqual([hello]);
      send.turns.complete();
    });

    it('keeps a written follow-up out of unrelated steering and its excerpts out of persistent storage', () => {
      const facade = running();
      const callId = crypto.randomUUID();
      const interrupted = [{ role: 'user' as const, text: 'Private call excerpt' }];
      facade.followUp('Add prices', nimbus.id, crypto.randomUUID(), {
        callId,
        interrupted,
        expires: Date.now() + 60_000,
      });
      expect(send.steered).toHaveLength(0);
      expect(facade.queued()[0]).toMatchObject({ followUpCallId: callId, content: 'Add prices' });
      expect(JSON.stringify(facade.queued())).not.toContain('Private call excerpt');
      send.turns.complete();
      expect(send.speech.at(-1)).toEqual({ callId, followUp: interrupted });
      send.turns.complete();
    });

    it('matches queued and steered work to the same call request', () => {
      const facade = TestBed.inject(BotsFacade);
      facade.loadBots();
      facade.selectBot(nimbus.id);
      const callId = crypto.randomUUID();
      const requestId = crypto.randomUUID();
      const events: unknown[] = [];
      const sub = facade.speech.subscribe((event) => events.push(event));
      facade.send('first', undefined, false, undefined, undefined, callId);
      facade.send('second', undefined, false, undefined, undefined, callId, nimbus.id, requestId);
      send.turns.next({ messages: [hello], pendingApproval: null });
      answer(0, { ...steeredRow, spoken: true });
      expect(events).toEqual(
        ['queued', 'steered'].map((state) => ({
          callId,
          event: { type: 'voice.delivery', state, requestId },
        })),
      );
      sub.unsubscribe();
      send.turns.complete();
    });

    it('omits voice rows and their quotes while keeping written results', () => {
      const facade = running();
      const spoken = { ...steeredRow, spoken: true as const };
      const result = { ...hello, role: 'assistant' as const, content: 'Saved' };
      send.turns.next({
        messages: [spoken, { ...result, replyToId: spoken.id }],
        pendingApproval: null,
      });
      expect(facade.messages()).toEqual([result]);
      send.turns.complete();
    });

    it('does not steer a message from another place into the current request', () => {
      const facade = running();
      const place = { kind: 'plugins', id: 'agenda' } as const;
      const home = TestBed.inject(HomeViewState);
      home.onStage.set({ botId: nimbus.id, place });
      facade.send('What is next?');
      expect(send.steered).toEqual([]);
      home.onStage.set(null);
      send.turns.complete();
      expect(send.viewed).toEqual([undefined, place]);
      send.turns.next({ messages: [hello], requestMessageIds: [hello.id], pendingApproval: null });
      expect(facade.messagePlace(hello.id)).toEqual(place);
      facade.resetConnection();
      expect(facade.messagePlace(hello.id)).toBeUndefined();
    });

    it('queues a board message separately from an unrelated turn', () => {
      const facade = running();
      const place = { kind: 'boards', id: 'web' } as const;
      const home = TestBed.inject(HomeViewState);
      home.onStage.set({ botId: nimbus.id, place });
      facade.send('Review this board');
      expect(send.steered).toEqual([]);
      home.onStage.set(null);
      send.turns.complete();
      expect(send.viewed).toEqual([undefined, place]);
      expect(facade.sendingTurn()?.boardId).toBe('web');
    });

    it('sends a message into the running turn instead of starting a second one', () => {
      const facade = running();
      facade.send('second');
      const entry = facade.queued()[0];
      expect(send.steered).toEqual([
        { botId: nimbus.id, content: 'second', requestId: entry?.id ?? '' },
      ]);
      expect(facade.steering()).toBe(entry?.id);

      facade.undoSend(entry?.id ?? '');
      expect(facade.queued()).toHaveLength(1);

      answer(0, steeredRow);
      expect(facade.steering()).toBeNull();
      expect(facade.queued()).toEqual([]);

      send.turns.complete();
      expect(send.sent).toHaveLength(1);
    });

    it('keeps a refused message waiting and sends it after the turn under the same id', () => {
      const facade = running();
      facade.send('second');
      const id = facade.queued()[0]?.id;
      answer(0, null);
      expect(facade.steering()).toBeNull();
      expect(facade.queued().map((entry) => entry.content)).toEqual(['second']);
      expect(send.sent).toHaveLength(1);

      send.turns.complete();
      expect(send.sent.at(-1)).toEqual({ botId: nimbus.id, content: 'second' });
      expect(send.requestIds.at(-1)).toBe(id);
    });

    it('steers one message at a time, in the order they were sent', () => {
      const facade = running();
      facade.send('second');
      facade.send('third');
      expect(send.steered.map((steer) => steer.content)).toEqual(['second']);

      answer(0, steeredRow);
      expect(send.steered.map((steer) => steer.content)).toEqual(['second', 'third']);
      expect(facade.queued().map((entry) => entry.content)).toEqual(['third']);

      answer(1, { ...steeredRow, id: 'steered-third', content: 'third' });
      expect(facade.queued()).toEqual([]);
    });

    it('does not steer a later message past a refused one', () => {
      const facade = running();
      facade.send('second');
      facade.send('third');
      answer(0, null);
      expect(send.steered.map((steer) => steer.content)).toEqual(['second']);
      expect(facade.queued().map((entry) => entry.content)).toEqual(['second', 'third']);
    });

    it('sends the message as a turn when the running one ended before the answer', () => {
      const facade = running();
      facade.send('second');
      send.turns.complete();
      expect(send.sent).toHaveLength(1);

      send.steers[0]?.error(unavailable());
      expect(facade.steering()).toBeNull();
      expect(send.sent.at(-1)).toEqual({ botId: nimbus.id, content: 'second' });
    });

    it('stops waiting for an answer that never comes, and sends the message after the turn', () => {
      vi.useFakeTimers();
      try {
        const facade = running();
        facade.send('second');
        const id = facade.queued()[0]?.id;
        vi.advanceTimersByTime(8000);
        expect(facade.steering()).toBeNull();
        expect(facade.queued().map((entry) => entry.content)).toEqual(['second']);

        send.turns.complete();
        expect(send.sent.at(-1)).toEqual({ botId: nimbus.id, content: 'second' });
        expect(send.requestIds.at(-1)).toBe(id);
      } finally {
        vi.useRealTimers();
      }
    });

    it('holds a waiting command while a message is on its way into the turn', () => {
      const facade = running();
      facade.send('second');
      facade.send('/do write_file notes/a.txt hi');
      const command = facade.queued()[1];
      send.turns.complete();
      facade.sendNow(command?.id ?? '');
      expect(send.sent).toHaveLength(1);

      answer(0, steeredRow);
      facade.sendNow(command?.id ?? '');
      expect(send.sent.at(-1)?.content).toBe('/do write_file notes/a.txt hi');
    });

    it('leaves the new server alone when the answer comes after a switch', () => {
      const facade = running();
      facade.send('second');
      TestBed.inject(GatewayConnection).save('http://100.64.0.2:4937');
      facade.reconnect();
      expect(facade.steering()).toBeNull();
      const sent = send.sent.length;

      answer(0, null);
      expect(send.sent).toHaveLength(sent);
      expect(facade.steering()).toBeNull();
    });

    it('tells the caller when a queued message needs a connection', () => {
      const facade = running();
      send.turns.error(unavailable());
      const events: unknown[] = [];
      const sub = facade.speech.subscribe((event) => events.push(event));
      const callId = crypto.randomUUID();
      const requestId = crypto.randomUUID();
      facade.send('second', undefined, false, undefined, undefined, callId, nimbus.id, requestId);
      expect(events).toEqual([
        { callId, event: { type: 'voice.delivery', requestId, state: 'queued', offline: true } },
      ]);
      sub.unsubscribe();
    });

    it('never steers while offline', () => {
      const facade = running();
      send.turns.error(unavailable());
      facade.send('second');
      expect(send.steered).toEqual([]);
    });

    it('never steers a message aimed at a session: it goes out as its own send, with its target', () => {
      const facade = running();
      facade.send('for the report', undefined, true, 'new');
      expect(send.steered).toEqual([]);
      expect(facade.queued()).toHaveLength(1);
      send.turns.complete();
      expect(send.sessions).toEqual([undefined, 'new']);
    });

    it('never steers a command', () => {
      const facade = running();
      facade.send('/do write_file notes/hello.txt hello');
      expect(send.steered).toEqual([]);
      expect(facade.queued()).toHaveLength(1);
    });

    it('sends a message for another bot as its own turn, never as a steer', () => {
      const facade = running();
      const otherId = '9f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';
      facade.selectBot(otherId);
      facade.send('for the other one');
      expect(send.steered).toEqual([]);
      expect(send.sent.at(-1)).toEqual({ botId: otherId, content: 'for the other one' });
      expect(facade.queued()).toEqual([]);
    });
  });

  describe('two golems answering at once', () => {
    const pebble: Bot = {
      ...nimbus,
      id: '11111111-2222-4333-8444-555555555555',
      name: 'Pebble',
    };
    const pebbleHello: ChatMessage = {
      ...hello,
      id: '22222222-3333-4444-8555-666666666666',
      botId: pebble.id,
      content: 'hello pebble',
    };

    const open = (): BotsFacade => {
      lists.bots = [nimbus, pebble];
      const facade = TestBed.inject(BotsFacade);
      facade.loadBots();
      facade.selectBot(nimbus.id);
      return facade;
    };

    it('keeps a streaming turn out of the store until it ends, so a token never copies the store', () => {
      const facade = open();
      facade.send('hello fauve');
      loads.messages = [hello, echo];
      const writes = messageWrites(facade);

      for (let length = 1; length <= 50; length++) {
        send.turns.next({
          messages: [hello, { ...echo, id: 'draft', content: 'Echo'.padEnd(length, '.') }],
          pendingApproval: null,
          draftId: 'draft',
          streaming: true,
        });
      }

      expect(facade.messages().at(-1)?.content).toBe('Echo'.padEnd(50, '.'));
      expect(writes()).toBe(0);

      send.turns.next({ messages: [hello, echo], pendingApproval: null });
      send.turns.complete();

      expect(facade.store.get('MESSAGES').for(nimbus.id)().data).toEqual([hello, echo]);
      expect(facade.messages()).toEqual([hello, echo]);
      expect(writes()).toBeLessThanOrEqual(2);
    });

    it('starts the other golem at once instead of holding it behind the running turn', () => {
      const facade = open();
      facade.send('for nimbus');
      facade.selectBot(pebble.id);
      facade.send('for pebble');

      expect(send.sent).toEqual([
        { botId: nimbus.id, content: 'for nimbus' },
        { botId: pebble.id, content: 'for pebble' },
      ]);
      expect(facade.queued()).toEqual([]);
      expect(facade.busyIds()).toEqual(new Set([nimbus.id, pebble.id]));
    });

    it('steers each golem message into its own running turn', () => {
      const facade = open();
      facade.send('nimbus first');
      send.streams[0]?.next({ messages: [hello], pendingApproval: null });
      facade.selectBot(pebble.id);
      facade.send('pebble first');
      send.streams[1]?.next({ messages: [pebbleHello], pendingApproval: null });

      facade.send('pebble second');
      facade.selectBot(nimbus.id);
      facade.send('nimbus second');

      expect(send.steered.map(({ botId, content }) => [botId, content])).toEqual([
        [pebble.id, 'pebble second'],
        [nimbus.id, 'nimbus second'],
      ]);
      send.steers[0]?.next({ ...pebbleHello, id: 'pebble-steered', content: 'pebble second' });
      send.steers[0]?.complete();
      send.steers[1]?.next({ ...hello, id: 'nimbus-steered', content: 'nimbus second' });
      send.steers[1]?.complete();
      expect(facade.queued()).toEqual([]);
    });

    it('keeps the order of each golem when a turn ends', () => {
      const facade = open();
      facade.send('nimbus first');
      facade.send('nimbus second');
      facade.send('nimbus third');
      facade.selectBot(pebble.id);
      facade.send('pebble first');
      expect(send.sent.map(({ content }) => content)).toEqual(['nimbus first', 'pebble first']);

      send.streams[0]?.next({ messages: [hello], pendingApproval: null });
      send.streams[0]?.complete();
      expect(send.sent.map(({ content }) => content)).toEqual([
        'nimbus first',
        'pebble first',
        'nimbus second',
      ]);
      send.streams[2]?.next({ messages: [hello], pendingApproval: null });
      send.streams[2]?.complete();
      expect(send.sent.at(-1)?.content).toBe('nimbus third');
    });

    it('keeps progress tied to its call even while another golem is selected', () => {
      const facade = open();
      const callId = crypto.randomUUID();
      facade.send('Find a train', undefined, false, undefined, undefined, callId);
      facade.selectBot(pebble.id);
      facade.send('hello pebble');
      send.streams[0]?.next({
        messages: [hello],
        pendingApproval: null,
        status: 'Recherche sur le web',
        source: 'tool',
      });
      send.streams[1]?.next({
        messages: [pebbleHello],
        pendingApproval: null,
        status: 'Reading a file',
        source: 'tool',
      });
      expect(facade.callWork(callId)?.step.prop).toBe('search');
      expect(facade.callWork('other-call')).toBeNull();
      expect(facade.liveStatus()).toBe('Reading a file');
      send.streams[0]?.complete();
      expect(facade.callWork(callId)).toBeNull();
    });

    it('shows each golem its own status, draft, and messages while both run', () => {
      const facade = open();
      facade.send('hello fauve');
      facade.selectBot(pebble.id);
      facade.send('hello pebble');

      const nimbusDraft: ChatMessage = { ...echo, id: 'draft-nimbus', content: 'Echo: he' };
      const pebbleDraft: ChatMessage = { ...echo, id: 'draft-pebble', content: 'Pong: he' };
      send.streams[0]?.next({
        messages: [hello, nimbusDraft],
        pendingApproval: null,
        draftId: nimbusDraft.id,
        streaming: true,
        status: 'Reading notes',
      });
      send.streams[1]?.next({
        messages: [pebbleHello, pebbleDraft],
        pendingApproval: null,
        draftId: pebbleDraft.id,
        streaming: true,
        status: 'Checking mail',
      });

      expect(facade.liveStatus()).toBe('Checking mail');
      expect(facade.draftId()).toBe(pebbleDraft.id);
      expect(facade.messages().map(({ content }) => content)).toEqual(['hello pebble', 'Pong: he']);
      facade.selectBot(nimbus.id);
      expect(facade.messages().map(({ content }) => content)).toEqual(['hello fauve', 'Echo: he']);
      facade.selectBot(pebble.id);

      send.streams[1]?.next({
        messages: [pebbleHello],
        pendingApproval: null,
        status: 'Sending mail',
      });
      facade.selectBot(nimbus.id);
      expect(facade.liveStatus()).toBe('Reading notes');
      facade.selectBot(pebble.id);
      expect(facade.liveStatus()).toBe('Sending mail');
      expect(facade.busyIds()).toEqual(new Set([nimbus.id, pebble.id]));
    });

    it('queues an image for a busy golem and sends it, with its picture, after the current reply', () => {
      const facade = open();
      expect(facade.send('nimbus running')).toBe(true);
      facade.selectBot(pebble.id);
      expect(facade.send('pebble with a picture', 'cG5n')).toBe(true);
      expect(send.images).toEqual([undefined, 'cG5n']);

      facade.selectBot(nimbus.id);
      expect(facade.send('nimbus with a picture', 'cG5n')).toBe(true);
      expect(facade.error()).toBeNull();
      expect(send.sent).toHaveLength(2);
      expect(facade.queued()).toEqual([
        expect.objectContaining({ content: 'nimbus with a picture', image: true }),
      ]);
      const stored = localStorage.getItem('fauve.outbox.none') ?? '';
      expect(stored).toContain('"image":true');
      expect(stored).not.toContain('cG5n');

      send.streams[0]?.next({ messages: [hello], pendingApproval: null });
      send.streams[0]?.complete();
      expect(send.sent.at(-1)).toEqual({ botId: nimbus.id, content: 'nimbus with a picture' });
      expect(send.images.at(-1)).toBe('cG5n');
      expect(send.requestIds.at(-1)).toBe(JSON.parse(stored)[0]?.id as string | undefined);
    });

    it('queues a file for a busy golem, in order behind a text, and sends it with its bytes', () => {
      const facade = open();
      const file = { name: 'notes.pdf', mimeType: 'application/pdf', dataBase64: 'JVBERi0=' };
      expect(facade.send('nimbus running')).toBe(true);
      facade.selectBot(pebble.id);
      expect(facade.send('File', undefined, true, undefined, [file])).toBe(true);
      expect(send.files).toEqual([undefined, [file]]);

      facade.selectBot(nimbus.id);
      expect(facade.send('first after')).toBe(true);
      expect(facade.send('File', undefined, true, undefined, [file])).toBe(true);
      expect(facade.queued().map(({ content, file: name }) => [content, name])).toEqual([
        ['first after', undefined],
        ['File', 'notes.pdf'],
      ]);
      expect(localStorage.getItem('fauve.outbox.none')).not.toContain('JVBERi0=');

      send.streams[0]?.next({ messages: [hello], pendingApproval: null });
      send.streams[0]?.complete();
      expect(send.sent.at(-1)?.content).toBe('first after');
      expect(send.files.at(-1)).toBeUndefined();
      send.turns.next({ messages: [hello], pendingApproval: null });
      send.turns.complete();
      expect(send.sent.at(-1)?.content).toBe('File');
      expect(send.files.at(-1)).toEqual([file]);
      send.turns.next({ messages: [hello], pendingApproval: null });
      expect(facade.queued()).toEqual([]);
    });

    it('never steers a queued image into the running turn', () => {
      const facade = open();
      facade.send('nimbus running');
      send.streams[0]?.next({ messages: [hello], pendingApproval: null });
      facade.send('look at this', 'cG5n');
      expect(send.steered).toEqual([]);
      expect(facade.queued()).toHaveLength(1);
    });

    it('frees an undone image, so nothing sends it later', () => {
      const facade = open();
      facade.send('nimbus running');
      facade.send('never mind', 'cG5n');
      facade.undoSend(facade.queued()[0]?.id ?? '');
      send.streams[0]?.complete();
      expect(send.sent.map(({ content }) => content)).toEqual(['nimbus running']);
    });

    it('holds at most the payload limit of queued images', () => {
      const facade = open();
      facade.send('nimbus running');
      for (let index = 0; index < payloadLimit; index += 1) {
        expect(facade.send(`picture ${index}`, 'cG5n')).toBe(true);
      }
      expect(facade.send('one more', 'cG5n')).toBe(false);
      expect(facade.error()).toBe(
        `At most ${payloadLimit} photos or files can wait for the current reply. Undo one first.`,
      );
      expect(facade.send('words only')).toBe(true);
    });

    it('holds a reload while a queued image waits only in memory', () => {
      const facade = open();
      const guard = TestBed.inject(ReloadGuard);
      facade.send('nimbus running');
      facade.send('look', 'cG5n');
      send.streams[0]?.complete();
      TestBed.tick();
      expect(guard.busy()).toBe(true);
      send.turns.next({ messages: [hello], pendingApproval: null });
      send.turns.complete();
      TestBed.tick();
      expect(guard.busy()).toBe(false);
    });

    it('lets a held command go out while another golem answers', () => {
      const facade = open();
      facade.send('nimbus running');
      facade.send('/do write_file notes/a.txt hi');
      const command = facade.queued()[0];
      send.streams[0]?.next({ messages: [hello], pendingApproval: null });
      send.streams[0]?.complete();
      expect(send.sent).toHaveLength(1);

      facade.selectBot(pebble.id);
      facade.send('pebble running');
      facade.sendNow(command?.id ?? '');
      expect(send.sent.at(-1)).toEqual({
        botId: nimbus.id,
        content: '/do write_file notes/a.txt hi',
      });
    });

    it('cuts both running turns on a reconnect and sends each message again only once', () => {
      const facade = open();
      facade.send('for nimbus');
      facade.selectBot(pebble.id);
      facade.send('for pebble');
      const before = send.sent.length;

      facade.reconnect();
      expect(send.sent.slice(before).map(({ content }) => content)).toEqual([
        'for nimbus',
        'for pebble',
      ]);
    });

    it('sends a cut message again before the message that waited behind it', () => {
      const facade = open();
      facade.send('a1');
      facade.send('a2');
      const before = send.sent.length;

      facade.reconnect();
      expect(send.sent.slice(before).map(({ content }) => content)).toEqual(['a1']);
      facade.selectBot(nimbus.id);
      expect(facade.queued().map(({ content }) => content)).toEqual(['a1', 'a2']);
      expect(facade.delivering()).toBe(facade.queued()[0]?.id);
    });

    it("still sends a golem's next message when its taken steer starts another golem's", () => {
      const facade = open();
      facade.send('nimbus first');
      send.streams[0]?.next({ messages: [hello], pendingApproval: null });
      facade.selectBot(pebble.id);
      facade.send('pebble first');
      send.streams[1]?.next({ messages: [pebbleHello], pendingApproval: null });
      facade.send('pebble second');
      send.steers[0]?.next(null);
      send.steers[0]?.complete();

      facade.selectBot(nimbus.id);
      facade.send('nimbus second');
      facade.send('nimbus third');
      const nimbusSteer = send.steered.findIndex(({ content }) => content === 'nimbus second');
      expect(nimbusSteer).toBeGreaterThanOrEqual(0);
      const pebbleAgain = send.steered.map(({ botId }) => botId).lastIndexOf(pebble.id);
      expect(pebbleAgain).toBeGreaterThan(0);
      send.steers[pebbleAgain]?.next(null);
      send.steers[pebbleAgain]?.complete();
      send.streams[0]?.complete();
      send.steers[nimbusSteer]?.next({ ...hello, id: 'nimbus-steered', content: 'nimbus second' });
      send.steers[nimbusSteer]?.complete();

      expect(send.sent.at(-1)).toEqual({ botId: nimbus.id, content: 'nimbus third' });
    });

    it("keeps a golem's live approval card when the owner comes back to it", () => {
      const facade = open();
      facade.send('needs approval');
      send.streams[0]?.next({ messages: [hello], pendingApproval: approval });
      expect(facade.liveApproval()?.id).toBe(approval.id);

      facade.selectBot(pebble.id);
      expect(facade.liveApproval()).toBeNull();
      facade.selectBot(nimbus.id);
      expect(facade.liveApproval()?.id).toBe(approval.id);
    });
  });

  it('replaces the transcript with each streamed snapshot', () => {
    const facade = TestBed.inject(BotsFacade);
    facade.selectBot(nimbus.id);
    facade.send('hello fauve');
    send.turns.next({ messages: [hello], pendingApproval: null });
    send.turns.next({ messages: [hello, echo], pendingApproval: null });
    expect(facade.messages().map((message) => message.content)).toEqual([
      'hello fauve',
      'Echo: hello fauve',
    ]);
  });

  it('shows what the bot is doing until the reply streams and the turn ends', () => {
    const facade = TestBed.inject(BotsFacade);
    facade.selectBot(nimbus.id);
    facade.send('hello fauve');
    expect(facade.liveStatus()).toBeNull();
    send.turns.next({ messages: [hello], pendingApproval: null, status: 'Working through it' });
    expect(facade.liveStatus()).toBe('Working through it');
    send.turns.next({
      messages: [hello, { ...echo, content: 'Ec' }],
      pendingApproval: null,
      streaming: true,
      status: null,
    });
    expect(facade.liveStatus()).toBeNull();
    expect(facade.messages().at(-1)?.content).toBe('Ec');
    send.turns.next({ messages: [hello], pendingApproval: null, status: 'Read notes.md' });
    send.turns.complete();
    expect(facade.liveStatus()).toBeNull();
  });

  it('drops a card from the chat when its decision is refused and the gateway no longer lists it', () => {
    const facade = TestBed.inject(BotsFacade);
    approvals.pending = [approval];
    facade.selectBot(nimbus.id);
    expect(facade.chatApprovals()).toEqual([approval]);

    decisions.hold = true;
    facade.decide(approval.id, 'approve_once');
    approvals.pending = [];
    decisions.pending.error(new Error('Approval expired'));

    expect(facade.error()).toBe('Approval expired');
    expect(facade.chatApprovals()).toEqual([]);
  });

  it('holds the next request for half a second after a decision, so a double click answers one', () => {
    vi.useFakeTimers();
    try {
      const facade = TestBed.inject(BotsFacade);
      approvals.pending = [approval];
      facade.selectBot(nimbus.id);
      expect(facade.decisionsHeld()).toBe(false);

      decisions.hold = true;
      facade.decide(approval.id, 'approve_once');
      expect(facade.decisionsHeld()).toBe(true);
      vi.advanceTimersByTime(400);
      decisions.pending.next();
      vi.advanceTimersByTime(499);
      expect(facade.decisionsHeld()).toBe(true);
      vi.advanceTimersByTime(1);
      expect(facade.decisionsHeld()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('holds the next request again when a decision is refused late', () => {
    vi.useFakeTimers();
    try {
      const facade = TestBed.inject(BotsFacade);
      approvals.pending = [approval];
      facade.selectBot(nimbus.id);

      decisions.hold = true;
      facade.decide(approval.id, 'approve_once');
      vi.advanceTimersByTime(900);
      expect(facade.decisionsHeld()).toBe(false);
      decisions.pending.error(new Error('Approval expired'));
      expect(facade.decisionsHeld()).toBe(true);
      vi.advanceTimersByTime(500);
      expect(facade.decisionsHeld()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('never offers a decided card again while the pending list reloads', () => {
    const facade = TestBed.inject(BotsFacade);
    approvals.pending = [approval];
    facade.selectBot(nimbus.id);
    facade.send('/do write_file notes/hello.txt hello');
    send.turns.next({ messages: [hello], pendingApproval: approval });
    expect(facade.chatApprovals()).toEqual([approval]);

    approvals.held = new Subject<Approval[]>();
    facade.decide(approval.id, 'approve_once');
    expect(facade.chatApprovals()).toEqual([]);
    expect(facade.approvalIds().has(nimbus.id)).toBe(false);
  });

  it('keeps a list that answers late from bringing back a decided card', () => {
    const facade = TestBed.inject(BotsFacade);
    approvals.pending = [approval];
    facade.selectBot(nimbus.id);
    expect(facade.chatApprovals()).toEqual([approval]);

    approvals.holdEach = true;
    facade.loadPending();
    facade.decide(approval.id, 'approve_once');
    expect(approvals.requests).toHaveLength(2);
    approvals.requests[1]?.next([]);
    approvals.requests[0]?.next([approval]);

    expect(facade.chatApprovals()).toEqual([]);
  });

  it('holds the live approval until the turn finishes or the user decides', () => {
    const facade = TestBed.inject(BotsFacade);
    approvals.pending = [approval];
    facade.selectBot(nimbus.id);
    expect(facade.chatApprovals()).toEqual([approval]);

    facade.send('/do write_file notes/hello.txt hello');
    send.turns.next({ messages: [hello], pendingApproval: approval });
    expect(facade.liveApproval()).toEqual(approval);

    approvals.pending = [];
    facade.decide(approval.id, 'approve_once');
    expect(decisions.calls).toEqual([{ id: approval.id, decision: 'approve_once' }]);
    expect(facade.liveApproval()).toBeNull();
    expect(facade.chatApprovals()).toEqual([]);

    send.turns.next({
      messages: [hello, { ...echo, content: 'Wrote notes/hello.txt in the sandbox.' }],
      pendingApproval: null,
    });
    expect(facade.messages().at(-1)?.content).toBe('Wrote notes/hello.txt in the sandbox.');
  });

  it('keeps a decided card gone while the turn still carries it', () => {
    const facade = TestBed.inject(BotsFacade);
    approvals.pending = [];
    facade.selectBot(nimbus.id);
    facade.send('/do write_file notes/hello.txt hello');
    send.turns.next({ messages: [hello], pendingApproval: approval });
    expect(facade.liveApproval()).toEqual(approval);

    facade.decide(approval.id, 'approve_once');
    expect(facade.liveApproval()).toBeNull();
    send.turns.next({ messages: [hello], pendingApproval: approval, status: 'Writing the file' });
    expect(facade.liveApproval()).toBeNull();
    expect(facade.chatApprovals()).toEqual([]);
    expect(facade.approvalIds().has(nimbus.id)).toBe(false);
  });

  it('leaves no card when a turn is cut while one waits', () => {
    const facade = TestBed.inject(BotsFacade);
    approvals.pending = [];
    facade.selectBot(nimbus.id);
    facade.send('/do write_file notes/hello.txt hello');
    send.turns.next({ messages: [hello], pendingApproval: approval });

    send.turns.error(unavailable());

    expect(facade.liveApproval()).toBeNull();
    expect(facade.chatApprovals()).toEqual([]);
  });

  it('keeps a card the gateway still lists when a turn is cut', () => {
    const facade = TestBed.inject(BotsFacade);
    facade.selectBot(nimbus.id);
    facade.send('/do write_file notes/hello.txt hello');
    send.turns.next({ messages: [hello], pendingApproval: approval });

    approvals.pending = [approval];
    send.turns.error(new Error('The gateway stopped the turn'));

    expect(facade.liveApproval()).toBeNull();
    expect(facade.chatApprovals()).toEqual([approval]);
  });

  it('keeps a card after a turn that ends normally, since the gateway still waits on it', () => {
    const facade = TestBed.inject(BotsFacade);
    approvals.pending = [];
    facade.selectBot(nimbus.id);
    facade.send('/do write_file notes/hello.txt hello');
    send.turns.next({ messages: [hello], pendingApproval: approval });

    send.turns.complete();

    expect(facade.chatApprovals()).toEqual([approval]);
    expect(facade.busyIds().has(nimbus.id)).toBe(true);
  });

  it('shows no card that is not this golem’s own pending one', () => {
    const facade = TestBed.inject(BotsFacade);
    approvals.pending = [];
    facade.selectBot(nimbus.id);
    facade.send('/do write_file notes/hello.txt hello');

    send.turns.next({
      messages: [hello],
      pendingApproval: { ...approval, botId: '11111111-2222-4333-8444-555555555555' },
    });
    expect(facade.liveApproval()).toBeNull();
    expect(facade.chatApprovals()).toEqual([]);

    send.turns.next({ messages: [hello], pendingApproval: { ...approval, status: 'approved' } });
    expect(facade.liveApproval()).toBeNull();
    expect(facade.chatApprovals()).toEqual([]);
  });

  it('tells who listens about a new approval card once and about the reply that ends a turn', () => {
    const facade = TestBed.inject(BotsFacade);
    const seen: Attention[] = [];
    facade.attention.subscribe((item) => seen.push(item));
    facade.selectBot(nimbus.id);
    facade.send('/do write_file notes/hello.txt hello');
    send.turns.next({ messages: [hello], pendingApproval: approval });
    send.turns.next({ messages: [hello], pendingApproval: approval });
    send.turns.next({
      messages: [hello, { ...echo, content: 'Wro' }],
      pendingApproval: null,
      streaming: true,
    });
    expect(seen).toEqual([{ kind: 'approval', botId: nimbus.id, approval }]);
    send.turns.next({ messages: [hello, echo], pendingApproval: null });
    send.turns.complete();
    expect(seen).toEqual([
      { kind: 'approval', botId: nimbus.id, approval },
      { kind: 'reply', botId: nimbus.id, message: echo, direct: true },
    ]);
  });

  it('dismisses a live approval card immediately on 409 expired or not_pending and blocks resurrection', () => {
    const facade = TestBed.inject(BotsFacade);
    approvals.pending = [];
    facade.selectBot(nimbus.id);
    facade.send('/do write_file notes/hello.txt hello');
    send.turns.next({ messages: [hello], pendingApproval: approval });
    expect(facade.chatApprovals()).toEqual([approval]);

    decisions.hold = true;
    facade.decide(approval.id, 'approve_once');
    expect(facade.decidingIds().has(approval.id)).toBe(true);
    decisions.pending.error(new GatewayRequestError('expired', 'Approval expired'));

    expect(facade.decidingIds().has(approval.id)).toBe(false);
    expect(facade.liveApproval()).toBeNull();
    expect(facade.chatApprovals()).toEqual([]);
    expect(facade.pendingApprovals()).toEqual([]);
    expect(facade.approvalIds().has(nimbus.id)).toBe(false);

    // Subsequent stale stream chunks carrying the expired card must not resurrect it.
    send.turns.next({ messages: [hello], pendingApproval: approval, status: 'Working' });
    expect(facade.liveApproval()).toBeNull();
    expect(facade.chatApprovals()).toEqual([]);
  });

  it('keeps a live approval card retryable after a transient unavailable error', () => {
    const facade = TestBed.inject(BotsFacade);
    approvals.pending = [approval];
    facade.selectBot(nimbus.id);
    facade.send('/do write_file notes/hello.txt hello');
    send.turns.next({ messages: [hello], pendingApproval: approval });

    decisions.hold = true;
    facade.decide(approval.id, 'approve_once');
    decisions.pending.error(unavailable());

    expect(facade.chatApprovals()).toEqual([approval]);
  });

  it('dismisses cards across all views when another device settles or expires an approval via SSE', () => {
    const facade = TestBed.inject(BotsFacade);
    const settled: string[] = [];
    facade.approvalSettled.subscribe((id) => settled.push(id));
    approvals.pending = [approval];
    facade.selectBot(nimbus.id);
    facade.send('/do write_file notes/hello.txt hello');
    send.turns.next({ messages: [hello], pendingApproval: approval });
    expect(facade.chatApprovals()).toEqual([approval]);
    expect(facade.pendingApprovals()).toEqual([approval]);

    facade.applyApprovalChange(nimbus.id, approval.id, 'approved');

    expect(facade.liveApproval()).toBeNull();
    expect(facade.chatApprovals()).toEqual([]);
    expect(facade.pendingApprovals()).toEqual([]);
    expect(facade.approvalIds().size).toBe(0);
    expect(settled).toEqual([approval.id]);

    // Stale stream chunks or an older pending list cannot resurrect the settled card.
    send.turns.next({ messages: [hello], pendingApproval: approval, status: 'Continuing' });
    expect(facade.chatApprovals()).toEqual([]);
  });

  it('loads pending approvals across all bots on SSE creation and preserves delegated/parallel live cards', () => {
    const facade = TestBed.inject(BotsFacade);
    const otherBotId = '11111111-2222-4333-8444-555555555555';
    const second: Approval = {
      ...approval,
      id: 'dddddddd-eeee-4fff-8000-222222222222',
      botId: otherBotId,
      createdAt: '2026-11-03T21:00:05.000Z',
    };
    approvals.pending = [second];
    facade.selectBot(nimbus.id);
    expect(facade.chatApprovals()).toEqual([]);
    expect(facade.pendingApprovals()).toEqual([second]);
    expect(facade.approvalIds().has(otherBotId)).toBe(true);

    // Parallel approvals on the same turn: settling one keeps the other.
    const parallelA: Approval = {
      ...approval,
      id: 'eeeeeeee-ffff-4000-8111-333333333331',
      botId: nimbus.id,
    };
    const parallelB: Approval = {
      ...approval,
      id: 'eeeeeeee-ffff-4000-8111-333333333332',
      botId: nimbus.id,
      createdAt: '2026-11-03T21:06:10.000Z',
    };
    approvals.pending = [];
    facade.send('/do parallel');
    send.turns.next({
      messages: [hello],
      pendingApproval: parallelB,
      pendingApprovals: [parallelA, parallelB],
    });
    expect(facade.chatApprovals().map((item) => item.id)).toEqual([parallelA.id, parallelB.id]);

    send.turns.next({
      messages: [hello],
      pendingApproval: parallelB,
      pendingApprovals: [parallelB],
      settledApprovalIds: [parallelA.id],
    });
    expect(facade.chatApprovals().map((item) => item.id)).toEqual([parallelB.id]);
  });

  it('reconciles stale live approvals on syncOpen while preserving newer live cards', () => {
    const facade = TestBed.inject(BotsFacade);
    approvals.pending = [];
    facade.selectBot(nimbus.id);
    facade.send('/do write_file notes/hello.txt hello');
    send.turns.next({ messages: [hello], pendingApproval: approval });
    expect(facade.chatApprovals()).toEqual([approval]);

    const newer: Approval = {
      ...approval,
      id: 'ffffffff-1111-4222-8333-444444444444',
      createdAt: '2026-11-03T21:07:00.000Z',
    };
    approvals.holdEach = true;
    // Server starts reconciling via syncOpen while a newer live approval arrives on the stream.
    facade.syncOpen();
    const syncRequest = approvals.requests.at(-1);
    if (!syncRequest) throw new Error('expected pending approvals request');
    send.turns.next({
      messages: [hello],
      pendingApproval: newer,
      pendingApprovals: [approval, newer],
    });
    const followUpRequest = approvals.requests.at(-1);
    if (!followUpRequest || followUpRequest === syncRequest) {
      throw new Error('expected follow-up pending approvals request');
    }
    // Stale pre-arrival response from syncOpen must not wipe the newer card.
    syncRequest.next([]);
    syncRequest.complete();
    expect(facade.chatApprovals()).toEqual([approval, newer]);

    // Follow-up response inherits sticky reconcileLive: pre-sync stale card is pruned, newer stays.
    followUpRequest.next([newer]);
    followUpRequest.complete();
    expect(facade.chatApprovals()).toEqual([newer]);
    expect(facade.liveApproval()).toEqual(newer);

    // Even without a follow-up request, a live card observed after syncOpen started survives an empty sync.
    const latest: Approval = {
      ...approval,
      id: 'ffffffff-1111-4222-8333-555555555555',
      createdAt: '2026-11-03T21:08:00.000Z',
    };
    facade.syncOpen();
    const secondSync = approvals.requests.at(-1);
    if (!secondSync) throw new Error('expected second sync request');
    send.turns.next({
      messages: [hello],
      pendingApproval: newer,
      pendingApprovals: [latest, newer],
    });
    secondSync.next([]);
    secondSync.complete();
    expect(facade.chatApprovals()).toEqual([latest]);
    expect(facade.liveApproval()).toEqual(latest);
  });

  it('keeps an in-flight pending refresh alive when another approval settles over SSE', () => {
    const facade = TestBed.inject(BotsFacade);
    const second: Approval = {
      ...approval,
      id: 'ffffffff-2222-4333-8444-555555555555',
      createdAt: '2026-11-03T21:08:00.000Z',
    };
    approvals.holdEach = true;
    facade.selectBot(nimbus.id);
    const request = approvals.requests.at(-1);
    if (!request) throw new Error('expected pending approvals request');

    facade.applyApprovalChange(nimbus.id, approval.id, 'approved');
    request.next([approval, second]);
    request.complete();

    expect(facade.pendingApprovals()).toEqual([second]);
    expect(facade.chatApprovals()).toEqual([second]);
  });

  it('cancels in-flight approval reads and decisions when the server connection resets', () => {
    const facade = TestBed.inject(BotsFacade);
    approvals.pending = [approval];
    facade.selectBot(nimbus.id);
    expect(facade.pendingApprovals()).toEqual([approval]);

    approvals.holdEach = true;
    decisions.hold = true;
    facade.loadPending();
    const staleList = approvals.requests.at(-1);
    if (!staleList) throw new Error('expected held pending request');
    facade.decide(approval.id, 'approve_once');
    expect(facade.decidingIds().has(approval.id)).toBe(true);

    facade.resetConnection();
    expect(facade.decidingIds().size).toBe(0);
    expect(facade.pendingApprovals()).toEqual([]);

    staleList.next([approval]);
    decisions.pending.error(new Error('old server decision failed'));

    expect(facade.pendingApprovals()).toEqual([]);
    expect(facade.error()).toBeNull();
  });

  it('tells who listens about the reply of a session whose turn ended on the gateway', () => {
    const facade = TestBed.inject(BotsFacade);
    lists.bots = [nimbus];
    facade.loadBots();
    facade.selectBot(nimbus.id);
    const seen: Attention[] = [];
    facade.attention.subscribe((item) => seen.push(item));
    const sessionTurn = (id: string, sessionId: string): BotTurn => ({
      id,
      kind: 'chat',
      label: 'Fix CI',
      startedAt: '2026-11-25T10:00:00.000Z',
      sessionId,
    });
    const answered = {
      ...echo,
      id: 'reply-ci',
      sessionId: 'session-ci',
      createdAt: '2026-11-25T10:00:05.000Z',
    };
    loads.messages = [
      { ...hello, sessionId: 'session-ci' },
      answered,
      { ...hello, id: 'asked-board', sessionId: 'session-board' },
    ];
    facade.markTurns(nimbus.id, [
      sessionTurn('t-ci', 'session-ci'),
      sessionTurn('t-board', 'session-board'),
      buildTurn,
    ]);
    expect(seen).toEqual([]);
    facade.markWorking(nimbus.id, false);
    facade.markTurns(nimbus.id, []);
    expect(seen).toEqual([{ kind: 'reply', botId: nimbus.id, message: answered }]);
    expect(facade.openTurns()).toEqual([]);

    facade.markTurns(nimbus.id, [
      { ...sessionTurn('t-late', 'session-ci'), startedAt: '2026-11-25T11:00:00.000Z' },
    ]);
    facade.markTurns(nimbus.id, []);
    expect(seen).toHaveLength(1);

    facade.markTurns(nimbus.id, [sessionTurn('t-again', 'session-ci')]);
    facade.stopTurn('t-again');
    facade.markTurns(nimbus.id, []);
    expect(seen).toHaveLength(1);

    lists.bots = [{ ...nimbus, notificationLevel: 'sparse' }];
    facade.loadBots();
    facade.markTurns(nimbus.id, [sessionTurn('t-sparse', 'session-ci')]);
    facade.markTurns(nimbus.id, []);
    expect(seen).toHaveLength(1);
  });

  it('announces only the requested approval while it is still pending', () => {
    const facade = TestBed.inject(BotsFacade);
    const seen: Attention[] = [];
    facade.attention.subscribe((item) => seen.push(item));
    approvals.pending = [approval];
    facade.announceApproval(nimbus.id, 'stale');
    facade.announceApproval(nimbus.id, approval.id);
    approvals.pending = [];
    facade.announceApproval(nimbus.id, approval.id);
    expect(seen).toEqual([{ kind: 'approval', botId: nimbus.id, approval }]);
  });

  it('uses the exact session reply and verdict even after a newer message or a level change', () => {
    const facade = TestBed.inject(BotsFacade);
    lists.bots = [{ ...nimbus, notificationLevel: 'sparse' }];
    facade.loadBots();
    const seen: Attention[] = [];
    facade.attention.subscribe((item) => seen.push(item));
    const turn: BotTurn = {
      id: 't',
      kind: 'chat',
      label: 'CI',
      sessionId: 'ci',
      startedAt: echo.createdAt,
    };
    const reply = { ...echo, sessionId: 'ci' };
    loads.messages = [reply, { ...hello, sessionId: 'ci' }];
    facade.markTurns(nimbus.id, [turn]);
    facade.markTurns(nimbus.id, [], { turnId: turn.id, messageId: reply.id, notify: true });
    facade.markWorking(nimbus.id, false);
    expect(seen).toEqual([{ kind: 'reply', botId: nimbus.id, message: reply, notify: true }]);

    lists.bots = [nimbus];
    facade.loadBots();
    loads.messages = [reply];
    facade.markTurns(nimbus.id, [turn]);
    facade.markTurns(nimbus.id, [], { turnId: turn.id, messageId: reply.id, notify: false });
    expect(seen).toHaveLength(1);
  });

  it('tells nobody about a turn that ends without a reply', () => {
    const facade = TestBed.inject(BotsFacade);
    const seen: Attention[] = [];
    facade.attention.subscribe((item) => seen.push(item));
    facade.selectBot(nimbus.id);
    facade.send('hello fauve');
    send.turns.next({ messages: [hello], pendingApproval: null });
    send.turns.complete();
    expect(seen).toEqual([]);
  });

  it('ignores a second decision while the first request is open', () => {
    const facade = TestBed.inject(BotsFacade);
    decisions.hold = true;
    facade.selectBot(nimbus.id);
    facade.send('/do write_file notes/hello.txt hello');
    send.turns.next({ messages: [hello], pendingApproval: approval });
    expect(facade.liveApproval()).toEqual(approval);

    facade.decide(approval.id, 'approve_once');
    facade.decide(approval.id, 'deny');
    expect(decisions.calls).toEqual([{ id: approval.id, decision: 'approve_once' }]);
    expect(facade.liveApproval()).toEqual(approval);

    decisions.pending.next();
    decisions.pending.complete();
    expect(facade.liveApproval()).toBeNull();
  });

  it('refreshes the selected agent’s context when a parallel session finishes', () => {
    const facade = TestBed.inject(BotsFacade);
    const context = TestBed.inject(BotContextPort) as FakeBotContext;
    facade.selectBot(nimbus.id);
    const before = context.calls;
    const turn = { ...buildTurn, sessionId: 'session-ci' };
    facade.markTurns('other', [turn]);
    facade.markTurns('other', []);
    facade.markTurns(nimbus.id, [turn]);
    expect(context.calls).toBe(before);
    facade.markTurns(nimbus.id, []);
    facade.markTurns(nimbus.id, []);
    expect(context.calls).toBe(before + 1);
  });

  it('loads bot context on select and records a takeover', () => {
    const facade = TestBed.inject(BotsFacade);
    facade.selectBot(nimbus.id);
    expect(facade.context().memory).toBe('No memory yet');
    facade.takeover();
    expect(facade.context().browserPhase).toBe('taken_over');
    facade.releaseBrowser();
    expect(facade.context().browserPhase).toBe('running');
  });

  it('opens a closed bot browser for the owner and shows it opening at once', () => {
    const facade = TestBed.inject(BotsFacade);
    const context = TestBed.inject(BotContextPort) as FakeBotContext;
    facade.selectBot(nimbus.id);
    facade.openBrowser('https://example.com/');
    expect(context.opened).toEqual(['https://example.com/']);
    expect(facade.browserChanging()).toBe('open');
    context.openReply.next('taken_over');
    expect(facade.browserChanging()).toBeNull();
    expect(facade.context().browserPhase).toBe('taken_over');
  });

  it('reads the browser status again when opening it fails', () => {
    const facade = TestBed.inject(BotsFacade);
    const context = TestBed.inject(BotContextPort) as FakeBotContext;
    facade.selectBot(nimbus.id);
    const loads = context.calls;
    facade.openBrowser();
    context.openReply.error(new Error('The browser failed to open'));
    expect(facade.browserChanging()).toBeNull();
    expect(context.calls).toBe(loads + 1);
  });

  it('starts a sign-in on the host and gives the profile back on Done', () => {
    const facade = TestBed.inject(BotsFacade);
    const context = TestBed.inject(BotContextPort) as FakeBotContext;
    facade.selectBot(nimbus.id);
    facade.startSignIn('x.com');
    expect(context.signIns).toEqual(['x.com']);
    expect(facade.browserChanging()).toBe('sign-in');
    context.signInReply.next('signing_in');
    expect(facade.browserChanging()).toBeNull();
    expect(facade.context().browserPhase).toBe('signing_in');
    facade.finishSignIn();
    expect(context.finishes).toBe(1);
    expect(facade.context().browserPhase).toBe('closed');
  });

  it('takes Done quietly when the owner already quit the plain Chrome at the host', () => {
    const facade = TestBed.inject(BotsFacade);
    const context = TestBed.inject(BotContextPort) as FakeBotContext;
    facade.selectBot(nimbus.id);
    const loads = context.calls;
    context.finishReply = throwError(
      () => new GatewayRequestError('browser_not_signing_in', 'The browser is not signing in'),
    );
    facade.finishSignIn();
    expect(facade.error()).toBeNull();
    expect(context.calls).toBe(loads + 1);
  });

  it('says why a sign-in did not start, and reads the browser status again', () => {
    const facade = TestBed.inject(BotsFacade);
    const context = TestBed.inject(BotContextPort) as FakeBotContext;
    facade.selectBot(nimbus.id);
    const loads = context.calls;
    facade.startSignIn();
    context.signInReply.error(new Error('Google Chrome is not installed'));
    expect(facade.browserChanging()).toBeNull();
    expect(facade.error()).toBe('Google Chrome is not installed');
    expect(context.calls).toBe(loads + 1);
  });

  it('reloads context after a routine is created', () => {
    const facade = TestBed.inject(BotsFacade);
    facade.selectBot(nimbus.id);
    const before = context.calls;
    facade.createRoutine({
      name: 'Hourly',
      kind: 'cron',
      schedule: '0 * * * *',
      prompt: 'check the port',
      quiet: true,
    });
    expect(context.created).toEqual([{ botId: nimbus.id, name: 'Hourly' }]);
    expect(context.calls).toBe(before + 1);
  });

  it('reloads context after a routine is deleted', () => {
    const facade = TestBed.inject(BotsFacade);
    facade.selectBot(nimbus.id);
    const before = context.calls;
    facade.deleteRoutine(hourly.id);
    expect(context.deleted).toEqual([{ botId: nimbus.id, routineId: hourly.id }]);
    expect(context.calls).toBe(before + 1);
  });

  it("holds a new webhook's secret once, and forgets it on Done, another golem or another server", () => {
    const facade = TestBed.inject(BotsFacade);
    facade.selectBot(nimbus.id);
    facade.createRoutine({ name: 'Cron', kind: 'cron', schedule: '0 * * * *', prompt: 'p' });
    expect(facade.issuedHookSecret()).toBeNull();
    facade.createRoutine({ name: 'Teams', kind: 'webhook', prompt: 'p' });
    expect(facade.issuedHookSecret()).toEqual({
      routineId: 'routine-new',
      secret: context.nextSecret,
    });
    facade.dismissHookSecret();
    expect(facade.issuedHookSecret()).toBeNull();

    facade.renewHookSecret('routine-new');
    expect(context.renewed).toEqual([{ botId: nimbus.id, routineId: 'routine-new' }]);
    expect(facade.issuedHookSecret()?.secret).toBe('whsec_renewed-secret-shown-once-0000000000000');
    facade.deleteRoutine('routine-new');
    expect(facade.issuedHookSecret()).toBeNull();

    facade.renewHookSecret('routine-new');
    facade.selectBot(nimbus.id);
    expect(facade.issuedHookSecret()).not.toBeNull();
    facade.selectBot('another-golem');
    expect(facade.issuedHookSecret()).toBeNull();

    facade.renewHookSecret('routine-new');
    expect(facade.issuedHookSecret()).not.toBeNull();
    facade.resetConnection();
    expect(facade.issuedHookSecret()).toBeNull();
  });

  it('saves a routine edit, then closes the form and reloads context', () => {
    const facade = TestBed.inject(BotsFacade);
    facade.selectBot(nimbus.id);
    const before = context.calls;
    let saved = 0;
    facade.updateRoutine(hourly.id, { prompt: 'check the mail' }, () => (saved += 1));
    expect(context.updated).toEqual([
      { botId: nimbus.id, routineId: hourly.id, prompt: 'check the mail' },
    ]);
    expect(saved).toBe(1);
    expect(context.calls).toBe(before + 1);
  });

  it('keeps the routine form open and says why when the edit fails', () => {
    const facade = TestBed.inject(BotsFacade);
    facade.selectBot(nimbus.id);
    context.updateReply = new Subject<void>();
    let saved = 0;
    facade.updateRoutine(hourly.id, { schedule: 'nope' }, () => (saved += 1));
    context.updateReply.error(new Error('Schedule must be a five-field cron expression'));
    expect(saved).toBe(0);
    expect(facade.error()).toBe('Schedule must be a five-field cron expression');
  });

  it('keeps the newest routine list when an older load returns later', () => {
    const first = new Subject<BotContextView>();
    const second = new Subject<BotContextView>();
    context.queued.push(first, second);
    const facade = TestBed.inject(BotsFacade);
    facade.selectBot(nimbus.id);
    facade.createRoutine({
      name: 'Hourly',
      kind: 'cron',
      schedule: '0 * * * *',
      prompt: 'check the port',
      quiet: true,
    });
    second.next({ ...emptyContext, routines: [hourly] });
    second.complete();
    first.next(emptyContext);
    first.complete();
    expect(facade.context().routines).toEqual([hourly]);
  });

  it('says what is open beside the companion, and only to the companion', () => {
    lists.bots = [nimbus];
    const facade = TestBed.inject(BotsFacade);
    const home = TestBed.inject(HomeViewState);
    const place = { kind: 'boards', id: 'web' } as const;
    facade.loadBots();
    facade.selectBot(nimbus.id);
    home.onStage.set({ botId: nimbus.id, place });
    facade.send('start the first card');
    home.onStage.set({ botId: 'moss', place });
    send.turns.next({ messages: [hello, echo], pendingApproval: null });
    send.turns.complete();
    facade.send('and you?');
    home.onStage.set({ botId: nimbus.id, place: null });
    send.turns.next({ messages: [hello, echo], pendingApproval: null });
    send.turns.complete();
    facade.send('good night');
    expect(send.viewed).toEqual([place, undefined, undefined]);
    home.onStage.set(null);
  });

  it('keeps a message the gateway never acknowledged in the outbox, across a restart', () => {
    lists.bots = [nimbus];
    const facade = TestBed.inject(BotsFacade);
    facade.loadBots();
    facade.selectBot(nimbus.id);
    facade.replyTo(hello);
    facade.send('are you there?');
    send.turns.error(unavailable());

    expect(facade.offline()).toBe(true);
    expect(facade.error()).toBeNull();
    expect(facade.queued()).toEqual([
      expect.objectContaining({
        botId: nimbus.id,
        content: 'are you there?',
        replyToId: hello.id,
      }),
    ]);
    const stored = Object.keys(localStorage).filter((key) => key.startsWith('fauve.outbox.'));
    expect(stored).toHaveLength(1);

    facade.send('second');
    expect(send.sent).toHaveLength(1);
    expect(facade.queued().map((entry) => entry.content)).toEqual(['are you there?', 'second']);
  });

  it('asks again, with the same request id, for the reply to a message stored before the server went away', () => {
    vi.useFakeTimers();
    try {
      const facade = TestBed.inject(BotsFacade);
      facade.loadBots();
      facade.selectBot(nimbus.id);
      facade.send('hello fauve');
      send.turns.next({ messages: [hello], pendingApproval: null });
      send.turns.error(unavailable());
      expect(facade.offline()).toBe(true);
      expect(facade.queued()).toEqual([]);
      expect(facade.queuedTotal()).toBe(0);
      expect(facade.queuedBotIds().size).toBe(0);

      vi.advanceTimersByTime(5000);
      expect(facade.offline()).toBe(false);
      expect(send.sent).toEqual([
        { botId: nimbus.id, content: 'hello fauve' },
        { botId: nimbus.id, content: 'hello fauve' },
      ]);
      expect(send.requestIds[1]).toBe(send.requestIds[0]);
      send.turns.next({ messages: [hello], pendingApproval: null });
      send.turns.complete();
      expect(Object.keys(localStorage).some((key) => key.startsWith('fauve.outbox.'))).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps an image cut off before its ack in memory and sends it with its picture when the server is back', () => {
    vi.useFakeTimers();
    try {
      const facade = TestBed.inject(BotsFacade);
      facade.loadBots();
      facade.selectBot(nimbus.id);
      facade.send('see this', 'cG5n');
      send.turns.error(unavailable());
      expect(facade.offline()).toBe(true);
      expect(facade.error()).toBeNull();
      expect(facade.queued()).toEqual([
        expect.objectContaining({ content: 'see this', image: true }),
      ]);
      expect(localStorage.getItem('fauve.outbox.none')).not.toContain('cG5n');

      vi.advanceTimersByTime(5000);
      expect(send.sent.map(({ content }) => content)).toEqual(['see this', 'see this']);
      expect(send.images).toEqual(['cG5n', 'cG5n']);
      expect(send.requestIds[1]).toBe(send.requestIds[0]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('says so when a queued image was lost in a reload, instead of dropping it silently', () => {
    localStorage.setItem(
      'fauve.outbox.none',
      JSON.stringify([
        {
          id: 'lost-1',
          botId: nimbus.id,
          content: 'look at this bug',
          image: true,
          createdAt: '2026-12-01T10:00:00.000Z',
        },
        {
          id: 'text-1',
          botId: nimbus.id,
          content: 'and fix it',
          createdAt: '2026-12-01T10:00:01.000Z',
        },
      ]),
    );
    const facade = TestBed.inject(BotsFacade);
    expect(facade.error()).toBe(
      '"look at this bug" lost its image when the app reloaded, so it was not sent. Send it again.',
    );
    facade.loadBots();
    facade.selectBot(nimbus.id);
    expect(send.sent.map(({ content }) => content)).toEqual(['and fix it']);
  });

  it('names the file a reload lost', () => {
    localStorage.setItem(
      'fauve.outbox.none',
      JSON.stringify([
        {
          id: 'lost-2',
          botId: nimbus.id,
          content: 'File',
          file: 'notes.pdf',
          createdAt: '2026-12-01T10:00:00.000Z',
        },
      ]),
    );
    const facade = TestBed.inject(BotsFacade);
    expect(facade.error()).toBe(
      '"File" lost its file notes.pdf when the app reloaded, so it was not sent. Send it again.',
    );
    expect(localStorage.getItem('fauve.outbox.none')).toBeNull();
  });

  it('never sends an acknowledged command again on its own', () => {
    const facade = TestBed.inject(BotsFacade);
    facade.loadBots();
    facade.selectBot(nimbus.id);
    facade.send('/do write_file a.txt hi');
    send.turns.next({ messages: [hello], pendingApproval: null });
    send.turns.error(unavailable());
    expect(Object.keys(localStorage).some((key) => key.startsWith('fauve.outbox.'))).toBe(false);
  });

  it('retries while offline and sends each golem its outbox once the server is back', () => {
    vi.useFakeTimers();
    try {
      const pebble = { ...nimbus, id: '11111111-2222-4333-8444-555555555555', name: 'Pebble' };
      lists.bots = [nimbus, pebble];
      const facade = TestBed.inject(BotsFacade);
      facade.loadBots();
      facade.selectBot(nimbus.id);
      facade.send('first');
      send.turns.error(unavailable());
      lists.failure = unavailable();
      facade.selectBot(pebble.id);
      facade.send('second');
      expect(send.sent).toHaveLength(1);

      vi.advanceTimersByTime(5000);
      expect(facade.offline()).toBe(true);
      expect(facade.bots()).toEqual([nimbus, pebble]);

      lists.failure = null;
      vi.advanceTimersByTime(5000);
      expect(facade.offline()).toBe(false);
      expect(send.sent.slice(1)).toEqual([
        { botId: nimbus.id, content: 'first' },
        { botId: pebble.id, content: 'second' },
      ]);
      expect(facade.queuedTotal()).toBe(2);

      send.streams[1]?.next({ messages: [{ ...hello, content: 'first' }], pendingApproval: null });
      send.streams[1]?.complete();
      send.streams[2]?.next({ messages: [], pendingApproval: null });
      send.streams[2]?.complete();
      expect(facade.queuedTotal()).toBe(0);

      vi.advanceTimersByTime(500);
      const calls = lists.calls;
      vi.advanceTimersByTime(15000);
      expect(lists.calls).toBe(calls);
      expect(Object.keys(localStorage).some((key) => key.startsWith('fauve.outbox.'))).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('undoes a queued message so it is never sent', () => {
    vi.useFakeTimers();
    try {
      const facade = TestBed.inject(BotsFacade);
      facade.loadBots();
      facade.selectBot(nimbus.id);
      facade.send('never mind');
      send.turns.error(unavailable());
      const entry = facade.queued()[0];
      if (entry === undefined) {
        throw new Error('the message should be queued');
      }
      facade.undoSend(entry.id);
      expect(facade.queued()).toEqual([]);
      vi.advanceTimersByTime(5000);
      expect(facade.offline()).toBe(false);
      expect(send.sent).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('frees the next message when the gateway kills a turn after its ack', () => {
    const facade = TestBed.inject(BotsFacade);
    facade.loadBots();
    facade.selectBot(nimbus.id);
    facade.send('first');
    send.turns.next({ messages: [hello], pendingApproval: null });
    send.turns.error(new GatewayRequestError('chat_error', 'ACP agent failed'));

    facade.send('second');
    expect(send.sent.at(-1)).toEqual({ botId: nimbus.id, content: 'second' });
  });

  it('says so when a message resent for its reply was cut off again', () => {
    vi.useFakeTimers();
    try {
      const facade = TestBed.inject(BotsFacade);
      facade.loadBots();
      facade.selectBot(nimbus.id);
      facade.send('hello fauve');
      send.turns.next({ messages: [hello], pendingApproval: null });
      send.turns.error(unavailable());
      vi.advanceTimersByTime(5000);
      send.turns.next({ messages: [hello], pendingApproval: null });
      send.turns.error(
        new GatewayRequestError(
          'chat_error',
          'This message was cut off before its reply. Send it again.',
        ),
      );
      expect(facade.error()).toBe(
        '"hello fauve" got no reply: This message was cut off before its reply. Send it again.',
      );
      expect(send.sent).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('drops a queued message the gateway refuses before its ack and says why', () => {
    vi.useFakeTimers();
    try {
      const facade = TestBed.inject(BotsFacade);
      facade.loadBots();
      facade.selectBot(nimbus.id);
      const place = { kind: 'boards', id: 'release' } as const;
      const home = TestBed.inject(HomeViewState);
      home.onStage.set({ botId: nimbus.id, place });
      facade.send('too long', undefined, false, 'one');
      home.onStage.set(null);
      send.turns.error(unavailable());
      vi.advanceTimersByTime(5000);
      expect(send.sent).toHaveLength(2);
      send.turns.error(new GatewayRequestError('chat_error', 'Message is too long'));
      expect(facade.queued()).toEqual([]);
      expect(facade.error()).toBe('Message is too long');
      expect(facade.errorFor(place, 'one')).toBe('Message is too long');
      expect(facade.errorFor(place, 'two')).toBeNull();
      expect(facade.errorFor({ kind: 'boards', id: 'other' }, null)).toBeNull();
      expect(send.sent).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('names the agent a signed-out chat error stopped, and forgets it on the next send or with its server', () => {
    vi.useFakeTimers();
    try {
      const facade = TestBed.inject(BotsFacade);
      facade.loadBots();
      facade.selectBot(nimbus.id);
      expect(facade.signedOutAgent()).toBeNull();
      facade.send('hello fauve', undefined, false, 'one');
      send.turns.error(
        new GatewayRequestError(
          'chat_error',
          'Mistral Vibe is not signed in on the host. Sign it in from Providers.',
          'vibe',
        ),
      );
      expect(facade.signedOutFor(null, 'two')).toBeNull();
      expect(facade.signedOutFor(null, 'one')).toEqual(facade.signedOutAgent());
      expect(facade.signedOutAgent()).toEqual({
        agent: 'vibe',
        message: 'Mistral Vibe is not signed in on the host. Sign it in from Providers.',
      });
      facade.send('again');
      expect(facade.signedOutAgent()).toBeNull();
      send.turns.error(new GatewayRequestError('chat_error', 'The model provider failed'));
      expect(facade.signedOutAgent()).toBeNull();
      facade.send('once more');
      send.turns.error(new GatewayRequestError('chat_error', 'Sign it in', 'vibe'));
      expect(facade.signedOutAgent()).not.toBeNull();
      facade.resetConnection();
      expect(facade.signedOutAgent()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('drops a queued message whose turn ends without an ack instead of sending it again', () => {
    vi.useFakeTimers();
    try {
      const facade = TestBed.inject(BotsFacade);
      facade.loadBots();
      facade.selectBot(nimbus.id);
      facade.send('lost');
      send.turns.error(unavailable());
      vi.advanceTimersByTime(5000);
      send.turns.complete();
      expect(facade.queued()).toEqual([]);
      expect(send.sent).toHaveLength(2);
      expect(facade.error()).toBe('The server did not accept a waiting message');
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps a queued command until the user sends it', () => {
    vi.useFakeTimers();
    try {
      const facade = TestBed.inject(BotsFacade);
      facade.loadBots();
      facade.selectBot(nimbus.id);
      facade.send('/do write_file notes/a.txt hi');
      send.turns.error(unavailable());
      facade.send('plain');
      vi.advanceTimersByTime(5000);
      expect(send.sent.slice(1)).toEqual([{ botId: nimbus.id, content: 'plain' }]);
      send.turns.next({ messages: [], pendingApproval: null });
      send.turns.complete();
      expect(send.sent).toHaveLength(2);
      const command = facade.queued()[0];
      if (command === undefined) {
        throw new Error('the command should wait');
      }
      facade.sendNow(command.id);
      expect(send.sent.at(-1)?.content).toBe('/do write_file notes/a.txt hi');
      send.turns.next({ messages: [], pendingApproval: null });
      expect(facade.queued()).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('refuses a message once the outbox is full', () => {
    const facade = TestBed.inject(BotsFacade);
    facade.loadBots();
    facade.selectBot(nimbus.id);
    facade.send('0');
    send.turns.error(unavailable());
    for (let index = 1; index < 50; index += 1) {
      facade.send(String(index));
    }
    expect(facade.queuedTotal()).toBe(50);
    facade.send('one too many');
    expect(facade.queuedTotal()).toBe(50);
    expect(facade.error()).toContain('At most 50 messages');
  });

  it('does not count a message waiting only for its reply against the outbox limit', () => {
    const facade = TestBed.inject(BotsFacade);
    facade.loadBots();
    facade.selectBot(nimbus.id);
    facade.send('stored already');
    send.turns.next({ messages: [hello], pendingApproval: null });
    send.turns.error(unavailable());
    for (let index = 0; index < 50; index += 1) {
      facade.send(String(index));
    }
    expect(facade.queuedTotal()).toBe(50);
    expect(facade.error()).toBeNull();
  });

  it('resets offline, the retry, and the outbox when the server changes', async () => {
    vi.useFakeTimers();
    try {
      const connection = TestBed.inject(GatewayConnection);
      const first = await connection.addServer('One', 'http://127.0.0.1:4937', '');
      const second = await connection.addServer('Two', 'http://100.64.0.2:4937', '');
      const facade = TestBed.inject(BotsFacade);
      facade.reconnect();
      facade.selectBot(nimbus.id);
      facade.send('for the first server');
      send.turns.error(unavailable());
      expect(facade.offline()).toBe(true);

      await connection.activate(second);
      facade.reconnect();
      expect(facade.offline()).toBe(false);
      expect(facade.queuedTotal()).toBe(0);
      const calls = lists.calls;
      vi.advanceTimersByTime(15000);
      expect(lists.calls).toBe(calls);
      expect(send.sent).toHaveLength(1);

      await connection.activate(first);
      facade.reconnect();
      expect(send.sent.at(-1)).toEqual({ botId: nimbus.id, content: 'for the first server' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('forgets the golems the old server said were working when the server changes', async () => {
    const connection = TestBed.inject(GatewayConnection);
    await connection.addServer('One', 'http://127.0.0.1:4937', '');
    const second = await connection.addServer('Two', 'http://100.64.0.2:4937', '');
    const facade = TestBed.inject(BotsFacade);
    facade.markWorking(nimbus.id, true);

    await connection.activate(second);
    facade.reconnect();

    expect(facade.busyIds().has(nimbus.id)).toBe(false);
  });

  it('forgets the golems and the open conversation of the last server once it is removed', async () => {
    const connection = TestBed.inject(GatewayConnection);
    const id = await connection.addServer('One', 'http://127.0.0.1:4937', '');
    loads.messages = [hello];
    const facade = TestBed.inject(BotsFacade);
    facade.reconnect();
    facade.selectBot(nimbus.id);
    expect(facade.messages()).toEqual([hello]);
    facade.replyTo(hello);
    expect(facade.replyingTo()).toEqual(hello);

    await connection.removeServer(id);
    facade.resetConnection();
    expect(facade.bots()).toEqual([]);
    expect(facade.selectedBotId()).toBeNull();
    expect(facade.messages()).toEqual([]);

    await connection.addServer('Two', 'http://100.64.0.2:4937', '');
    loads.messages = [];
    const calls = lists.calls;
    facade.loadBots();
    expect(lists.calls).toBe(calls + 1);
    facade.selectBot(nimbus.id);
    expect(facade.messages()).toEqual([]);
    expect(facade.replyingTo()).toBeNull();
  });

  it('ignores what a removed server still answers', () => {
    const facade = TestBed.inject(BotsFacade);
    facade.loadBots();
    lists.hold = true;
    loads.hold = true;
    facade.selectBot(nimbus.id);
    TestBed.inject(BotsStore).invalidateCacheFor('BOTS');
    facade.loadBots();

    facade.resetConnection();
    lists.pending[0]!.next([nimbus]);
    expect(facade.bots()).toEqual([]);

    lists.hold = false;
    facade.loadBots();
    facade.selectBot(nimbus.id);
    loads.pending[0]!.next([hello]);
    expect(facade.messages()).toEqual([]);
    loads.pending[1]!.next([echo]);
    expect(facade.messages()).toEqual([echo]);
  });

  it('shows no failure of a server that was removed while its golems loaded', () => {
    const facade = TestBed.inject(BotsFacade);
    lists.hold = true;
    facade.loadBots();
    facade.resetConnection();
    lists.pending[0]!.error(unavailable());
    expect(facade.error()).toBeNull();
    expect(facade.connectionStatus()).toBeNull();
  });

  it('keeps a late failure of a removed server away from the next one', () => {
    const facade = TestBed.inject(BotsFacade);
    facade.loadBots();
    loads.hold = true;
    facade.selectBot(nimbus.id);

    facade.resetConnection();
    loads.hold = false;
    loads.messages = [echo];
    facade.loadBots();
    facade.selectBot(nimbus.id);
    loads.pending[0]!.error(new Error('old host'));
    expect(facade.messages()).toEqual([echo]);
    expect(facade.error()).toBeNull();
  });

  it('never revives or sends an outbox after its server URL changes', async () => {
    vi.useFakeTimers();
    try {
      const connection = TestBed.inject(GatewayConnection);
      const id = await connection.addServer('One', 'http://127.0.0.1:4937', '');
      const facade = TestBed.inject(BotsFacade);
      facade.reconnect();
      facade.selectBot(nimbus.id);
      facade.send('/do write_file notes/a.txt hi');
      send.turns.error(unavailable());
      vi.advanceTimersByTime(5000);
      expect(facade.offline()).toBe(false);
      facade.send('hangs');
      expect(send.sent).toHaveLength(2);

      await connection.updateServer(id, 'One', 'http://100.64.0.2:4937', '', true);
      facade.reconnect();
      vi.advanceTimersByTime(15000);
      expect(localStorage.getItem(`fauve.outbox.${id}`)).toBeNull();
      expect(facade.queuedTotal()).toBe(0);
      expect(send.sent).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps queued messages in memory and sends them in order when storage refuses writes', () => {
    vi.useFakeTimers();
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    try {
      const facade = TestBed.inject(BotsFacade);
      facade.loadBots();
      facade.selectBot(nimbus.id);
      facade.send('first');
      send.turns.error(unavailable());
      facade.send('second');
      expect(facade.queued().map((entry) => entry.content)).toEqual(['first', 'second']);

      vi.advanceTimersByTime(5000);
      expect(send.sent.at(-1)).toEqual({ botId: nimbus.id, content: 'first' });
      send.turns.next({ messages: [], pendingApproval: null });
      send.turns.complete();
      expect(send.sent.at(-1)).toEqual({ botId: nimbus.id, content: 'second' });
      send.turns.next({ messages: [], pendingApproval: null });
      send.turns.complete();
      expect(send.sent).toHaveLength(3);
      expect(facade.queued()).toEqual([]);
    } finally {
      write.mockRestore();
      vi.useRealTimers();
    }
  });

  it('queues a message in flight during a server switch for the server it was sent to', async () => {
    const connection = TestBed.inject(GatewayConnection);
    const first = await connection.addServer('One', 'http://127.0.0.1:4937', '');
    const second = await connection.addServer('Two', 'http://100.64.0.2:4937', '');
    const facade = TestBed.inject(BotsFacade);
    facade.reconnect();
    facade.selectBot(nimbus.id);
    facade.send('in flight');
    await connection.activate(second);
    facade.reconnect();
    expect(send.turns.observed).toBe(false);
    expect(facade.queuedTotal()).toBe(0);
    expect(localStorage.getItem(`fauve.outbox.${first}`)).toContain('in flight');
    expect(localStorage.getItem(`fauve.outbox.${second}`)).toBeNull();
  });

  it('asks for a bot before sending', () => {
    const facade = TestBed.inject(BotsFacade);
    facade.send('hello fauve');
    expect(facade.error()).toBe('Select an agent first');
    expect(facade.messages()).toEqual([]);
  });
});

function messageWrites(facade: BotsFacade): () => number {
  const update = vi.spyOn(facade.store, 'update');
  return () => update.mock.calls.filter(([key]) => key === 'MESSAGES').length;
}
