import { translate } from '@/core/i18n';
import { chatHistory } from '../../core/rules/chat-history';
import type { VoiceEvent } from '../../core/ports/voice.port';
import {
  workAction,
  type WorkSource,
  type TurnResult,
  type WorkAction,
} from '../../core/rules/work-activity';
import { companionStep, type CompanionWorkStep } from '../../core/rules/companion-activity';
import {
  DestroyRef,
  Injectable,
  computed,
  effect,
  inject,
  signal,
  linkedSignal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ReloadGuard } from '@/core/reload-guard';
import { ScreenHistory } from '@/core/screen-history';
import {
  isSpecialist,
  viewedBoard,
  agentSignedOutCode,
  doctorGolemId,
  type AgentSignIn,
  type AgentSummary,
  type Approval,
  type ApprovalDecisionName,
  type ApprovalEventStatus,
  type Bot,
  type CallExcerpts,
  type BotLayout,
  type BotTurn,
  type RequestReceipt,
  type SessionReply,
  type DeviceDescriptor,
  type ChatMessage,
  type ServerEvent,
  type CreateRoutineRequest,
  type UpdateRoutineRequest,
  type MessageReaction,
  type ModelList,
  type OwnerFile,
  type Place,
} from '@fauve/shared';
import {
  Loading,
  SkipIfCached,
  defaultErrorNormalizer,
  immutable,
  syncToKeyedStore,
  syncToStore,
} from 'flurryx';
import { keepRows, writeOnSettle } from '@/modules/bots/application/store/live-turn';
import {
  EMPTY,
  Subject,
  of,
  throwError,
  catchError,
  filter,
  finalize,
  map,
  switchMap,
  takeUntil,
  tap,
  timeout,
  type Observable,
  type Subscription,
} from 'rxjs';
import { GatewayConnection } from '@/connection/gateway-connection';
import { ProviderSignInFacade } from '@/modules/bots/application/facades/provider-sign-in.facade';
import { CreateBotUseCase } from '@/modules/bots/application/use-cases/create-bot.use-case';
import { UpdateBotUseCase } from '@/modules/bots/application/use-cases/update-bot.use-case';
import { BotLayoutUseCase } from '@/modules/bots/application/use-cases/bot-layout.use-case';
import { DecideApprovalUseCase } from '@/modules/bots/application/use-cases/decide-approval.use-case';
import { ListApprovalsUseCase } from '@/modules/bots/application/use-cases/list-approvals.use-case';
import { ListAgentsUseCase } from '@/modules/bots/application/use-cases/list-agents.use-case';
import { AgentSignInUseCase } from '@/modules/bots/application/use-cases/agent-sign-in.use-case';
import { ListModelsUseCase } from '@/modules/bots/application/use-cases/list-models.use-case';
import { LoadModelLabelUseCase } from '@/modules/bots/application/use-cases/load-model-label.use-case';
import { LoadBotContextUseCase } from '@/modules/bots/application/use-cases/load-bot-context.use-case';
import { ListBotsUseCase } from '@/modules/bots/application/use-cases/list-bots.use-case';
import { LoadMessagesUseCase } from '@/modules/bots/application/use-cases/load-messages.use-case';
import { DeviceOriginStore } from '@/modules/bots/application/store/device-origin.store';
import {
  SendMessageUseCase,
  rest,
} from '@/modules/bots/application/use-cases/send-message.use-case';
import { StopTurnUseCase } from '@/modules/bots/application/use-cases/stop-turn.use-case';
import { MessageActionsUseCase } from '@/modules/bots/application/use-cases/message-actions.use-case';
import { ComposerDraftsFacade } from './composer-drafts.facade';
import { BotsStore } from '@/modules/bots/application/store/bots.store';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';
import {
  carriesPayload,
  loadOutbox,
  needsConfirm,
  outboxCap,
  outboxLimit,
  payloadLimit,
  saveOutbox,
  splitPayload,
  type OutboxEntry,
  type OutboxPayload,
} from '@/modules/bots/core/rules/outbox';
import type { BotContextView, IssuedHookSecret } from '@/modules/bots/core/ports/bot-context.port';
import type { BotUpdate } from '@/modules/bots/core/ports/update-bot.port';
import { applyLayout } from '@/modules/bots/core/rules/sidebar-sections';
import { belongsHere, samePlace } from '@/modules/bots/core/rules/places';
import { HomeViewState } from '@/modules/bots/core/rules/home-view';
import { chipBotsOf, sameChipBots } from '@/modules/bots/core/rules/chip-bots';
import type { Attention } from '@/modules/bots/core/rules/notch-notice';

type Origin = Pick<OutboxEntry, 'botId' | 'sessionId' | 'viewing'>;

// Keep routing information with a failed send without retaining attachments or message text.
function originOf({ botId, sessionId, viewing }: Origin): Origin {
  return { botId, ...(sessionId ? { sessionId } : {}), ...(viewing ? { viewing } : {}) };
}

export type ModelChoice = Pick<BotUpdate, 'agent' | 'model' | 'effort'>;

export type BrowserChange = 'takeover' | 'release' | 'open' | 'sign-in' | 'sign-in-done';

@Injectable()
export class BotsFacade {
  readonly store = inject(BotsStore);
  private readonly composerDrafts = inject(ComposerDraftsFacade);
  private readonly deviceOrigin = inject(DeviceOriginStore);
  private readonly screens = inject(ScreenHistory);
  private readonly listBotsUseCase = inject(ListBotsUseCase);
  private readonly createBotUseCase = inject(CreateBotUseCase);
  private readonly updateBotUseCase = inject(UpdateBotUseCase);
  private readonly layoutUseCase = inject(BotLayoutUseCase);
  private readonly sectionsState = signal<string[]>([]);
  private readonly deleteRequestState = signal<Bot | null>(null);
  private readonly pendingLayout = signal<BotLayout | null>(null);
  private layoutSaves = 0;
  private readonly loadMessagesUseCase = inject(LoadMessagesUseCase);
  private readonly sendMessageUseCase = inject(SendMessageUseCase);
  private readonly stopTurnUseCase = inject(StopTurnUseCase);
  private readonly messageActionsUseCase = inject(MessageActionsUseCase);
  private readonly replyingToState = signal<ChatMessage | null>(null);
  readonly replyingTo = computed(() => {
    const target = this.replyingToState();
    return target !== null && target.botId === this.selected() ? target : null;
  });
  private readonly listApprovalsUseCase = inject(ListApprovalsUseCase);
  private readonly decideApprovalUseCase = inject(DecideApprovalUseCase);
  private readonly contextUseCase = inject(LoadBotContextUseCase);
  private readonly modelLabelUseCase = inject(LoadModelLabelUseCase);
  private readonly listAgentsUseCase = inject(ListAgentsUseCase);
  private readonly agentSignInUseCase = inject(AgentSignInUseCase);
  private readonly listModelsUseCase = inject(ListModelsUseCase);
  private readonly providerSignIn = inject(ProviderSignInFacade);
  private readonly connection = inject(GatewayConnection);
  private readonly home = inject(HomeViewState);
  private readonly selected = signal<string | null>(null);
  private readonly connectionStatusState = signal<string | GatewayRequestError | null>(null);
  private readonly localError = signal<string | null>(null);
  private readonly signedOutAgentState = signal<{
    readonly error: { readonly agent: string; readonly message: string };
    readonly origin: Origin;
  } | null>(null);
  readonly browserChanging = signal<BrowserChange | null>(null);
  readonly issuedHookSecret = signal<IssuedHookSecret | null>(null);
  private readonly liveApprovals = signal<ReadonlyMap<string, LiveApprovalEntry>>(new Map());
  private readonly settledApprovalIds = signal<ReadonlySet<string>>(new Set());
  private readonly approvalObservedAt = new Map<string, number>();
  private readonly announcedApprovalIds = new Set<string>();
  private approvalsInitialized = false;
  private pendingReconcile = false;
  private expiryRecheckTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly liveTurns = signal<ReadonlyMap<string, readonly ChatMessage[]>>(new Map());
  private readonly draftIds = signal<ReadonlyMap<string, string>>(new Map());
  private readonly liveStatuses = signal<
    ReadonlyMap<string, { text: string; source?: WorkSource }>
  >(new Map());
  private readonly resultState = signal<{ botId: string; result: TurnResult } | null>(null);
  private resultTimer?: ReturnType<typeof setTimeout>;
  readonly lastTurnResult = this.resultState.asReadonly();

  private clearResult(): void {
    clearTimeout(this.resultTimer);
    this.resultState.set(null);
  }
  private showResult(botId: string, result: TurnResult): void {
    if (this.selected() !== botId || this.sendingIds().has(botId)) return;
    this.clearResult();
    this.resultState.set({ botId, result });
    this.resultTimer = setTimeout(() => this.clearResult(), result === 'done' ? 1450 : 2200);
  }
  private readonly pendingState = signal<Approval[]>([]);
  private readonly contextState = signal<BotContextView>(emptyContext);
  private readonly decisionsInFlight = new Set<string>();
  private readonly decidingIdsState = signal<ReadonlySet<string>>(new Set());
  readonly decidingIds = this.decidingIdsState.asReadonly();
  private decisionsHeldTimer?: ReturnType<typeof setTimeout>;
  private readonly decisionsHeldState = signal(false);
  readonly decisionsHeld = this.decisionsHeldState.asReadonly();
  private readonly sendingIds = signal<
    ReadonlyMap<
      string,
      {
        id: string;
        startedAt: number;
        receipts?: readonly RequestReceipt[];
        callId?: string;
        boardId?: string;
        viewing?: Place;
        sessionId?: string;
      }
    >
  >(new Map());
  readonly sendingTurn = computed(() => {
    const id = this.selected();
    return id === null ? null : (this.sendingIds().get(id) ?? null);
  });
  /** Calls can hand a request to another golem while the selected chat stays put. */
  callWork(callId: string): CompanionWorkStep | null {
    for (const [botId, turn] of this.sendingIds()) {
      if (turn.callId !== callId || this.liveApprovalOf(botId)) continue;
      const status = this.liveStatusOf(botId);
      return {
        id: turn.id,
        startedAt: turn.startedAt,
        step: companionStep(status?.text ?? null, status?.source),
      };
    }
    return null;
  }

  private readonly gatewayWorkingIds = signal<ReadonlySet<string>>(new Set());
  private readonly gatewayTurnsState = signal<ReadonlyMap<string, readonly BotTurn[]>>(new Map());
  readonly turns = this.gatewayTurnsState.asReadonly();
  private readonly stoppingTurnState = signal<ReadonlyMap<string, string>>(new Map());
  private readonly modelLabelState = signal('');
  private readonly agentsState = signal<AgentSummary[]>([]);
  private readonly agentsFailedState = signal(false);
  private readonly signInsState = signal<Readonly<Record<string, readonly AgentSignIn[]>>>({});
  private readonly signingInState = signal<string | null>(null);
  private readonly signInErrorState = signal<string | null>(null);
  private readonly signInsFailedState = signal<Readonly<Record<string, string>>>({});
  private readonly browseState = signal<{
    readonly botId: string;
    readonly agent: string;
    readonly list: ModelList | null;
    readonly loaded: boolean;
    readonly model?: string | null;
    readonly effort?: string | null;
    readonly error: string | null;
    readonly signedOut?: boolean;
  } | null>(null);
  private browseTicket = 0;
  private readonly savingState = signal<{
    readonly botId: string;
    readonly ticket: number;
    readonly patch: ModelChoice;
  } | null>(null);
  private savingTicket = 0;
  private readonly saveErrorState = signal<{
    readonly botId: string;
    readonly message: string;
  } | null>(null);
  private readonly modelsState = signal<{
    readonly botId: string;
    readonly list: ModelList | null;
    readonly loadingEfforts?: boolean;
    readonly error: string | null;
    readonly signedOut?: boolean;
  } | null>(null);
  private outboxConnection = this.connection.activeId();
  private readonly outboxState = signal<OutboxEntry[]>(loadOutbox(this.outboxConnection));
  private readonly payloads = signal<ReadonlyMap<string, OutboxPayload>>(new Map());
  // Only the call ID goes to the durable outbox. The words expire even if the device stays offline.
  private readonly followUpContext = new Map<
    string,
    { interrupted: CallExcerpts; expires: number }
  >();
  private readonly followUpTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly messageCacheOrder: string[] = [];
  private readonly offlineState = signal(false);
  private readonly deliveringByBot = signal<ReadonlyMap<string, string>>(new Map());
  private readonly steeringByBot = signal<ReadonlyMap<string, string>>(new Map());
  private readonly steerSubscriptions = new Set<Subscription>();
  private readonly noticeState = signal<{ message: string; origin: Origin | null } | null>(null);
  private readonly deliveries = new Set<Delivery>();
  private readonly inflightState = signal<readonly OutboxEntry[]>([]);
  private readonly sendsState = signal(0);
  readonly sends = this.sendsState.asReadonly();
  private resetting = false;
  private memoryOnly = false;
  private retryTimer: ReturnType<typeof setInterval> | null = null;
  private contextRequest = 0;
  private readonly messageReads = new Map<string, number>();
  private readonly refreshing = new Map<string, { again: boolean }>();
  private readonly latestReadUpdates = new Map<string, symbol>();
  private readStateRevision = 0;
  private readonly readStateChanges = new Map<string, number>();
  private listRefreshTimer: ReturnType<typeof setTimeout> | null = null;
  private listSubscription: Subscription | null = null;
  private listGeneration = 0;
  private readonly serverLeft = new Subject<void>();
  private readonly accountRequests = new Map<string, symbol>();
  private readonly speechSubject = new Subject<{ callId: string; event: VoiceEvent }>();
  readonly speech = this.speechSubject.asObservable();
  private readonly attentionSubject = new Subject<Attention>();
  readonly attention = this.attentionSubject.asObservable();
  private readonly approvalSettledSubject = new Subject<string>();
  readonly approvalSettled = this.approvalSettledSubject.asObservable();

  constructor() {
    const guard = inject(ReloadGuard);
    effect(() => guard.hold('golem-drafts', this.composerDrafts.pending()));
    effect(() =>
      guard.hold('sending', this.sendingIds().size > 0 || this.waitingPayloads().length > 0),
    );
    this.dropLostPayloads();
    this.providerSignIn.signedIn.pipe(takeUntilDestroyed()).subscribe(() => this.afterSignIn());
    inject(DestroyRef).onDestroy(() => {
      guard.hold('sending', false);
      guard.hold('golem-drafts', false);
      this.stopRetry();
      this.listSubscription?.unsubscribe();
      this.listSubscription = null;
      const cut = [...this.deliveries];
      this.deliveries.clear();
      this.resetting = true;
      try {
        for (const delivery of cut) {
          delivery.subscription?.unsubscribe();
        }
      } finally {
        this.resetting = false;
      }
      for (const timer of this.followUpTimers.values()) {
        clearTimeout(timer);
      }
      this.followUpTimers.clear();
      this.followUpContext.clear();
      for (const subscription of this.steerSubscriptions) {
        subscription.unsubscribe();
      }
      this.steerSubscriptions.clear();
      this.serverLeft.next();
      this.serverLeft.complete();
      this.speechSubject.complete();
      this.attentionSubject.complete();
      this.approvalSettledSubject.complete();
      clearTimeout(this.decisionsHeldTimer);
      if (this.expiryRecheckTimer !== null) {
        clearTimeout(this.expiryRecheckTimer);
        this.expiryRecheckTimer = null;
      }
      this.clearResult();
      if (this.listRefreshTimer !== null) {
        clearTimeout(this.listRefreshTimer);
        this.listRefreshTimer = null;
      }
    });
  }

  private readonly specialistKey = computed(
    () => 'fauve.specialists.' + this.connection.activeId(),
  );
  readonly showAllGolems = linkedSignal(() => {
    try {
      return localStorage.getItem(this.specialistKey()) === 'on';
    } catch {
      return false;
    }
  });
  toggleSpecialists() {
    this.showAllGolems.update((value) => !value);
    try {
      localStorage.setItem(this.specialistKey(), this.showAllGolems() ? 'on' : 'off');
    } catch {
      /* Session only when storage is disabled. */
    }
    if (this.showAllGolems()) {
      this.store.invalidateCacheFor('BOTS');
      this.loadBots();
    }
  }
  readonly bots = computed(() => {
    const stored = this.store.get('BOTS')().data ?? [];
    const pending = this.pendingLayout();
    const all = pending === null ? stored : applyLayout(stored, pending);
    return this.showAllGolems() ? all : all.filter((bot) => !isSpecialist(bot));
  });
  readonly chipBots = computed(() => chipBotsOf(this.bots()), { equal: sameChipBots });
  readonly sections = computed(
    () => this.pendingLayout()?.sections.map((section) => section.name) ?? this.sectionsState(),
  );
  readonly selectedBotId = computed(() => this.selected());
  readonly liveApproval = computed(() => this.liveApprovalOf(this.selected()));
  readonly liveStatus = computed(() => this.liveStatusOf(this.selected())?.text ?? null);
  readonly statusSource = computed(() => this.liveStatusOf(this.selected())?.source);
  activityFor(botId: string): WorkAction {
    const turns = this.gatewayTurnsState().get(botId) ?? [];
    if (turns.length > 1) return 'work';
    const turn = turns[0];
    const live = this.liveStatusOf(botId);
    if (live) return workAction(live.text, live.source, turn?.label);
    if (turn?.status) return workAction(turn.status, undefined, turn.label);
    return this.sendingIds().has(botId) ? 'read' : 'work';
  }
  readonly draftId = computed(() => this.draftIdOf(this.selected()));
  /** Single canonical list of pending approvals across all visible bots. */
  readonly pendingApprovals = computed<readonly Approval[]>(() => {
    const settled = this.settledApprovalIds();
    const byId = new Map<string, Approval>();
    for (const approval of this.pendingState()) {
      if (approval.status === 'pending' && !settled.has(approval.id)) {
        byId.set(approval.id, approval);
      }
    }
    for (const { approval } of this.liveApprovals().values()) {
      if (approval.status === 'pending' && !settled.has(approval.id) && !byId.has(approval.id)) {
        byId.set(approval.id, approval);
      }
    }
    return [...byId.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  });
  readonly chatApprovals = computed(() => {
    const botId = this.selected();
    return botId === null
      ? []
      : this.pendingApprovals().filter((approval) => approval.botId === botId);
  });
  readonly context = this.contextState.asReadonly();
  readonly connectionStatus = computed(() => {
    const status = this.connectionStatusState();
    return status instanceof GatewayRequestError ? status.message : status;
  });
  readonly modelLabel = this.modelLabelState.asReadonly();
  readonly agents = this.agentsState.asReadonly();
  readonly agentsFailed = this.agentsFailedState.asReadonly();
  readonly signIns = this.signInsState.asReadonly();
  readonly signingIn = this.signingInState.asReadonly();
  readonly signInError = this.signInErrorState.asReadonly();
  readonly signInsFailed = this.signInsFailedState.asReadonly();
  readonly models = computed(() => {
    const loaded = this.modelsState();
    return loaded !== null && loaded.botId === this.selected() ? loaded.list : null;
  });
  readonly browsing = computed(() => {
    const browse = this.browseState();
    return browse !== null && browse.botId === this.selected() ? browse : null;
  });
  readonly saving = computed(() => {
    const saving = this.savingState();
    return saving !== null && saving.botId === this.selected() ? saving.patch : null;
  });
  readonly saveError = computed(() => {
    const failed = this.saveErrorState();
    return failed !== null && failed.botId === this.selected() ? failed.message : null;
  });
  readonly modelsError = computed(() => {
    const loaded = this.modelsState();
    return loaded !== null && loaded.botId === this.selected() ? loaded.error : null;
  });
  readonly modelsSignedOut = computed(() => {
    const loaded = this.modelsState();
    return loaded !== null && loaded.botId === this.selected() && loaded.signedOut === true;
  });
  readonly modelsLoaded = computed(() => this.modelsState()?.botId === this.selected());
  readonly loadingEfforts = computed(
    () => this.modelsLoaded() && this.modelsState()?.loadingEfforts === true,
  );
  readonly offline = this.offlineState.asReadonly();
  private sentDevice(): DeviceDescriptor | undefined {
    return this.deviceOrigin.get('DEVICE')().data ?? undefined;
  }

  private readonly unsent = computed(() => this.outboxState().filter((entry) => !entry.stored));
  private readonly waitingPayloads = computed(() =>
    this.unsent().filter((entry) => carriesPayload(entry)),
  );
  readonly queued = computed(() =>
    this.unsent().filter((entry) => entry.botId === this.selected()),
  );
  readonly queuedTotal = computed(() => this.unsent().length);
  readonly inflight = computed(() => {
    const botId = this.selected();
    return botId === null ? [] : this.inflightState().filter((entry) => entry.botId === botId);
  });
  readonly queuedBotIds = computed(() => new Set(this.unsent().map((entry) => entry.botId)));
  readonly delivering = computed(() => this.deliveringEntryOf(this.selected()));
  readonly steering = computed(() => this.steeringEntryOf(this.selected()));
  readonly botModelLabel = computed(() => {
    const bot = this.bots().find((entry) => entry.id === this.selected());
    const agent = bot?.agent ?? null;
    const model = bot?.model ?? null;
    const effort = bot?.effort ?? null;
    const agentLabel =
      agent === null
        ? null
        : (this.agentsState().find((entry) => entry.id === agent)?.label ?? agent);
    const effortLabel =
      effort === null
        ? ''
        : ` · ${this.models()?.efforts.find((entry) => entry.id === effort)?.label ?? effort}`;
    if (model === null) {
      return `${agentLabel ?? this.modelLabel()}${effortLabel}`;
    }
    const modelLabel = this.models()?.models.find((entry) => entry.id === model)?.label ?? model;
    return `${agentLabel ?? 'Claude'} · ${modelLabel}${effortLabel}`;
  });
  readonly approvalIds = computed<ReadonlySet<string>>(
    () => new Set(this.pendingApprovals().map((approval) => approval.botId)),
  );
  readonly turnIds = computed<ReadonlySet<string>>(
    () => new Set([...this.sendingIds().keys(), ...this.gatewayWorkingIds()]),
  );
  readonly elsewhereIds = computed<ReadonlySet<string>>(
    () => new Set([...this.gatewayWorkingIds()].filter((id) => !this.sendingIds().has(id))),
  );
  readonly busyIds = computed(() => new Set([...this.approvalIds(), ...this.turnIds()]));
  readonly openTurns = computed<readonly BotTurn[]>(() => {
    const botId = this.selected();
    return botId === null ? [] : (this.gatewayTurnsState().get(botId) ?? []);
  });
  readonly stoppingTurn = computed<string | null>(() => {
    const botId = this.selected();
    return botId === null ? null : (this.stoppingTurnState().get(botId) ?? null);
  });
  private readonly history = computed(() => {
    const botId = this.selected();
    return botId === null ? null : this.store.get('MESSAGES').for(botId)();
  });
  readonly historyStatus = computed(() => {
    const history = this.history();
    const error = history?.errors?.[0];
    if (error) return error.code === 'unavailable' ? 'stale' : 'error';
    if (history?.isLoading && history.data === undefined) return 'loading';
    return 'ready';
  });
  readonly connectionProblem = computed(() =>
    this.offline() ||
    isUnavailable(this.connectionStatusState()) ||
    this.historyStatus() === 'stale'
      ? translate('Connection problem. Your message list is out of date.')
      : null,
  );
  private readonly allRows = computed(() => {
    const botId = this.selected();
    if (botId === null) {
      return [];
    }
    return this.liveTurns().get(botId) ?? this.history()?.data ?? [];
  });
  readonly messages = computed(() => chatHistory(this.allRows()));

  // A non-board reply can only be attributed by the client that saw its request stream.
  private readonly messagePlaces = new Map<string, Place>();

  messagePlace(id: string): Place | undefined {
    return this.messagePlaces.get(id);
  }

  private rememberPlace(place: Place, ids: readonly string[]): void {
    for (const id of ids) this.messagePlaces.set(id, place);
    for (const oldest of this.messagePlaces.keys()) {
      if (this.messagePlaces.size <= 300) break;
      this.messagePlaces.delete(oldest);
    }
  }

  isCallRequest(id: string): boolean {
    return this.allRows().some((row) => row.id === id && row.spoken);
  }
  readonly error = computed(() => {
    const notice = this.noticeState();
    if (notice !== null) {
      return notice.message;
    }
    if (this.offlineState()) {
      return null;
    }
    const local = this.localError();
    if (local !== null) {
      return local;
    }
    const listError = this.store.get('BOTS')().errors?.[0]?.message;
    if (listError !== undefined) {
      return listError;
    }
    return this.historyStatus() === 'error' ? (this.history()?.errors?.[0]?.message ?? null) : null;
  });
  readonly signedOutAgent = computed(() => this.signedOutAgentState()?.error ?? null);

  private setNotice(message: string, entry?: Origin): void {
    this.noticeState.set({ message, origin: entry ? originOf(entry) : null });
  }

  private matches(origin: Origin | null, place: Place | null, session: string | null): boolean {
    return (
      origin?.botId === this.selected() &&
      (!session || origin.sessionId === session) &&
      belongsHere(origin.viewing, place)
    );
  }

  errorFor(place: Place | null, session: string | null): string | null {
    if (!place && !session) return this.error();
    const notice = this.noticeState();
    return notice && this.matches(notice.origin, place, session) ? notice.message : null;
  }

  signedOutFor(place: Place | null, session: string | null) {
    if (!place && !session) return this.signedOutAgent();
    const out = this.signedOutAgentState();
    return out && this.matches(out.origin, place, session) ? out.error : null;
  }

  @SkipIfCached('BOTS', (facade: BotsFacade) => facade.store)
  @Loading('BOTS', (facade: BotsFacade) => facade.store)
  loadBots(): void {
    const generation = ++this.listGeneration;
    const readStateAtStart = this.readStateRevision;
    this.listSubscription?.unsubscribe();
    const url = this.connection.current();
    const previous = this.store.get('BOTS')().data;
    this.listSubscription = this.listBotsUseCase
      .execute()
      .pipe(
        filter(() => generation === this.listGeneration),
        map((bots) => this.reconcileReadUpdates(bots, readStateAtStart)),
        tap((bots) => {
          // Connection checks use this internal prefix in every language.
          this.connectionStatusState.set(
            `Connected to ${url} (${bots.length} ${bots.length === 1 ? 'agent' : 'agents'})`,
          );
          this.stopRetry();
          const wasOffline = this.offlineState();
          if (wasOffline) {
            this.offlineState.set(false);
            const open = this.selected();
            if (open !== null) {
              this.refreshMessages(open);
            }
          }
          if (!this.approvalsInitialized || wasOffline) {
            this.approvalsInitialized = true;
            this.loadPending({ reconcileLive: true });
          }
          this.loadGatewayInfo(generation);
        }),
        syncToStore(this.store, 'BOTS'),
        tap(() => {
          if (this.layoutSaves === 0) {
            this.pendingLayout.set(null);
          }
          this.flushOutbox();
        }),
        catchError((error: unknown) => {
          if (generation !== this.listGeneration) {
            return EMPTY;
          }
          if (this.layoutSaves === 0) {
            this.pendingLayout.set(null);
          }
          this.connectionStatusState.set(
            error instanceof GatewayRequestError ? error : connectionFailure(error),
          );
          if (!isUnavailable(error)) {
            this.offlineState.set(false);
            this.stopRetry();
            return EMPTY;
          }
          this.retryWhileOffline();
          if (previous !== undefined) {
            this.offlineState.set(true);
            this.store.update('BOTS', {
              data: previous,
              isLoading: false,
              status: 'Success',
              errors: undefined,
            });
          }
          return EMPTY;
        }),
      )
      .subscribe();
  }

  createBot(name: string, description?: string): void {
    this.localError.set(null);
    this.createBotUseCase.execute(name, description).subscribe({
      next: (bot) => {
        this.store.invalidateCacheFor('BOTS');
        this.loadBots();
        this.selectBot(bot.id);
      },
      error: (error: unknown) => {
        this.localError.set(
          error instanceof Error ? error.message : translate('Could not create the agent'),
        );
      },
    });
  }

  createFromTemplate(
    name: string,
    description: string | undefined,
    patch: Pick<BotUpdate, 'appearance' | 'agent' | 'capabilities'>,
    done: (error: string | null, created?: boolean) => void,
    template?: import('@fauve/shared').CreateBotRequest['template'],
    options?: { readonly select?: boolean; readonly refresh?: boolean },
  ): void {
    this.localError.set(null);
    const shouldRefresh = options?.refresh !== false;
    const shouldSelect = options?.select !== false;
    let created = false;
    this.createBotUseCase
      .execute(name, description, template)
      .pipe(
        switchMap((bot) => {
          created = true;
          return this.updateBotUseCase.execute(bot.id, patch);
        }),
      )
      .subscribe({
        next: (bot) => {
          this.store.invalidateCacheFor('BOTS');
          if (shouldRefresh) {
            this.loadBots();
          }
          if (shouldSelect) {
            this.selectBot(bot.id);
          }
          done(null);
        },
        error: (error: unknown) => {
          if (created) {
            this.store.invalidateCacheFor('BOTS');
            if (shouldRefresh) {
              this.loadBots();
            }
          }
          done(
            error instanceof Error ? error.message : translate('Could not create the agent'),
            created,
          );
        },
      });
  }

  /** A golem another call just saved: shown at once, then read again with the list. */
  keepBot(saved: Bot): void {
    const bots = this.store.get('BOTS')().data ?? [];
    this.store.update('BOTS', {
      data: bots.some((bot) => bot.id === saved.id)
        ? bots.map((bot) => (bot.id === saved.id ? saved : bot))
        : [...bots, saved],
    });
    this.store.invalidateCacheFor('BOTS');
    this.loadBots();
  }

  openBot(botId: string): void {
    const left = this.selected();
    if (left !== null && left !== botId) {
      this.screens.open(() => {
        if (this.bots().some((bot) => bot.id === left)) {
          this.selectBot(left);
        }
      });
    }
    this.selectBot(botId);
  }

  selectBot(botId: string): void {
    if (this.selected() !== botId) {
      this.clearResult();
      this.issuedHookSecret.set(null);
    }
    this.localError.set(null);
    this.browseProvider(null);
    this.savingState.set(null);
    this.afterModels = undefined;
    this.selected.set(botId);
    this.loadMessages(botId);
    this.loadPending(botId);
    this.loadContext(botId);
    this.loadModels(botId);
    this.updateBot(botId, { read: true });
  }

  retryMessages(): void {
    const botId = this.selected();
    if (botId !== null && !this.offlineState()) this.loadMessages(botId);
  }

  browseProvider(agent: string | null, model?: string | null): void {
    const botId = this.selected();
    const ticket = ++this.browseTicket;
    if (botId === null || agent === null) {
      this.browseState.set(null);
      return;
    }
    const previous = this.browsing();
    const list = model !== undefined && previous?.agent === agent ? previous.list : null;
    const choice = model === undefined ? { botId, agent } : { botId, agent, model };
    if (model === null && list !== null && previous?.model === undefined) {
      this.browseState.set({ ...choice, list, loaded: true, error: null });
      return;
    }
    this.browseState.set({ ...choice, list, loaded: false, error: null });
    const done = (list: ModelList | null, failure?: unknown): void => {
      if (ticket === this.browseTicket) {
        this.browseState.set({ ...choice, list, loaded: true, ...modelListFailure(failure) });
      }
    };
    this.listModelsUseCase.forProvider(agent, model, 'bot').subscribe({
      next: (list) => done(list),
      error: (error: unknown) => done(null, error),
    });
  }

  chooseModel(agent: string, model: string | null): void {
    const botId = this.selected();
    const browse = this.browsing();
    const ticket = this.browseTicket;
    const effort = browse?.agent === agent && browse.model === model ? browse.effort : undefined;
    this.saveChoice({ agent, model, ...(effort !== undefined ? { effort } : {}) }, () => {
      if (this.browseTicket === ticket && this.browseState()?.botId === botId) {
        this.browseProvider(null);
      }
    });
  }

  setModel(model: string | null): void {
    this.saveChoice({ model });
  }

  setEffort(effort: string | null): void {
    const browse = this.browsing();
    if (browse !== null) {
      if (browse.loaded && browse.model !== undefined) {
        this.browseState.set({ ...browse, effort });
      }
      return;
    }
    this.saveChoice({ effort });
  }

  private saveChoice(patch: ModelChoice, onSettled?: () => void): void {
    const botId = this.selected();
    if (botId === null) {
      return;
    }
    const ticket = ++this.savingTicket;
    this.savingState.set({ botId, ticket, patch });
    this.saveErrorState.set(null);
    const settle = (): void => {
      if (this.savingState()?.ticket === ticket) {
        this.savingState.set(null);
      }
    };
    this.updateBot(
      botId,
      patch,
      (message) => {
        if (this.savingTicket === ticket) {
          this.saveErrorState.set({ botId, message });
        }
        settle();
      },
      () => {
        settle();
        onSettled?.();
      },
    );
  }

  private modelsTicket = 0;
  private afterModels: (() => void) | undefined;
  private pendingTicket = 0;

  private loadModels(botId: string, onLoaded?: () => void): void {
    const ticket = ++this.modelsTicket;
    // A refresh can supersede the post-save read. Its result must still finish the save.
    if (onLoaded) this.afterModels = onLoaded;
    const land = (list: ModelList | null, failure?: unknown): void => {
      if (ticket === this.modelsTicket && this.selected() === botId) {
        this.modelsState.set({ botId, list, ...modelListFailure(failure) });
        const settled = this.afterModels;
        this.afterModels = undefined;
        settled?.();
      }
    };
    this.listModelsUseCase.execute(botId).subscribe({
      next: (list) => land(list),
      error: (error: unknown) => land(null, error),
    });
  }

  private afterSignIn(): void {
    const browse = this.browseState();
    if (
      this.modelsSignedOut() ||
      (browse !== null && browse.botId === this.selected() && browse.signedOut === true)
    ) {
      this.retryModels();
    }
  }

  retryModels(): void {
    const botId = this.selected();
    if (botId === null) {
      return;
    }
    this.modelsState.set(null);
    this.loadModels(botId);
    const browse = this.browseState();
    if (browse?.botId === botId) {
      this.browseProvider(browse.agent, browse.model);
    }
  }

  updateBot(
    botId: string,
    patch: BotUpdate,
    onFailed?: (message: string) => void,
    onSettled?: () => void,
  ): void {
    const keys = Object.keys(patch);
    const readOnly = patch.read !== undefined && keys.length === 1;
    const choiceOnly = keys.every((key) => key === 'agent' || key === 'model' || key === 'effort');
    const connection = this.connection.activeId();
    const url = this.connection.current();
    const revision = Symbol();
    if (readOnly) {
      this.latestReadUpdates.set(botId, revision);
    }
    this.updateBotUseCase
      .execute(botId, patch)
      .pipe(
        finalize(() => {
          if (readOnly && this.latestReadUpdates.get(botId) === revision) {
            this.latestReadUpdates.delete(botId);
          }
        }),
      )
      .subscribe({
        next: (saved) => {
          if (
            (readOnly && this.latestReadUpdates.get(botId) !== revision) ||
            ((readOnly || choiceOnly) &&
              (connection !== this.connection.activeId() || url !== this.connection.current()))
          ) {
            onSettled?.();
            return;
          }
          const bots = this.store.get('BOTS')().data;
          if (bots !== undefined) {
            this.store.update('BOTS', {
              data: bots.map((bot) => {
                if (bot.id !== saved.id) {
                  return bot;
                }
                if (readOnly) {
                  return laterMessage(bot, saved) ? bot : readRow(bot, saved);
                }
                return saved;
              }),
            });
          }
          if (readOnly) {
            this.readStateChanges.set(botId, ++this.readStateRevision);
            this.store.invalidateCacheFor('BOTS');
            this.scheduleListRefresh();
          } else if (
            !choiceOnly ||
            !bots?.some((bot) => bot.id === saved.id) ||
            !this.listSubscription?.closed ||
            this.offlineState()
          ) {
            // A choice changes just the row returned by PATCH. Live sync will reconcile
            // the list. Replace any older list request that could overwrite this row.
            this.store.invalidateCacheFor('BOTS');
            this.loadBots();
          }
          if (patch.agent !== undefined && botId === this.selected()) {
            this.modelsState.set(null);
            this.loadModels(botId, onSettled);
          } else {
            if (patch.model !== undefined && botId === this.selected()) {
              // The save is complete. Keep the catalog usable while the agent
              // reports the new model's efforts, which can take several seconds.
              this.modelsState.update((state) =>
                state?.botId === botId ? { ...state, loadingEfforts: true } : state,
              );
              this.loadModels(botId);
            }
            onSettled?.();
          }
        },
        error: (error: unknown) => {
          const message =
            error instanceof Error ? error.message : translate('Could not update the agent');
          // Marking the chat read runs alongside the history request. Its failure
          // must not leave a second, permanent network error above the transcript.
          if (!readOnly || !patch.read || !isUnavailable(error)) this.localError.set(message);
          onFailed?.(message);
        },
      });
  }

  replyTo(message: ChatMessage | null): void {
    this.replyingToState.set(message);
  }

  react(message: ChatMessage, reaction: MessageReaction): void {
    const current =
      this.store
        .get('MESSAGES')
        .for(message.botId)()
        .data?.find((row) => row.id === message.id) ?? message;
    this.messageActionsUseCase.react(current, reaction).subscribe({
      next: () => this.refreshMessages(message.botId),
      error: (error: unknown) => {
        this.localError.set(error instanceof Error ? error.message : translate('Could not react'));
      },
    });
  }

  deleteMessage(message: ChatMessage): void {
    if (this.replyingToState()?.id === message.id) {
      this.replyingToState.set(null);
    }
    this.messageActionsUseCase.remove(message).subscribe({
      complete: () => {
        this.refreshMessages(message.botId);
        this.store.invalidateCacheFor('BOTS');
        this.loadBots();
      },
      error: (error: unknown) => {
        this.localError.set(
          error instanceof Error ? error.message : translate('Could not delete the message'),
        );
      },
    });
  }

  forward(message: ChatMessage, targetBotId: string): void {
    const source =
      this.bots().find((bot) => bot.id === message.botId)?.name ?? translate('a different agent');
    this.forwardText(source, message.content, targetBotId);
  }

  forwardText(source: string, content: string, targetBotId: string): void {
    this.selectBot(targetBotId);
    this.send(`Forwarded from ${source}:\n\n${content}`, undefined, false);
  }

  private liveApprovalOf(botId: string | null): Approval | null {
    if (botId === null) {
      return null;
    }
    const settled = this.settledApprovalIds();
    let match: Approval | null = null;
    for (const { approval } of this.liveApprovals().values()) {
      if (approval.botId === botId && approval.status === 'pending' && !settled.has(approval.id)) {
        match = approval;
      }
    }
    return match;
  }

  private rememberSettled(approvalId: string): boolean {
    if (this.settledApprovalIds().has(approvalId)) {
      return false;
    }
    this.settledApprovalIds.update((all) => {
      const next = new Set(all);
      next.add(approvalId);
      for (const oldest of next) {
        if (next.size <= maxTrackedApprovalIds) break;
        next.delete(oldest);
      }
      return next;
    });
    return true;
  }

  private rememberAnnounced(approvalId: string): boolean {
    if (this.announcedApprovalIds.has(approvalId)) {
      return false;
    }
    this.announcedApprovalIds.add(approvalId);
    for (const oldest of this.announcedApprovalIds) {
      if (this.announcedApprovalIds.size <= maxTrackedApprovalIds) break;
      this.announcedApprovalIds.delete(oldest);
    }
    return true;
  }

  private dismissApproval(approvalId: string): void {
    const fresh = this.rememberSettled(approvalId);
    this.approvalObservedAt.delete(approvalId);
    if (this.liveApprovals().has(approvalId)) {
      this.liveApprovals.update((all) => {
        if (!all.has(approvalId)) return all;
        const next = new Map(all);
        next.delete(approvalId);
        return next;
      });
    }
    this.pendingState.update((list) =>
      list.some((item) => item.id === approvalId)
        ? list.filter((item) => item.id !== approvalId)
        : list,
    );
    if (fresh) {
      this.approvalSettledSubject.next(approvalId);
    }
    this.armExpiryRecheck();
  }

  private pruneObservedApprovals(): void {
    if (this.approvalObservedAt.size === 0) {
      return;
    }
    const active = new Set(this.pendingApprovals().map((item) => item.id));
    for (const id of this.approvalObservedAt.keys()) {
      if (!active.has(id)) {
        this.approvalObservedAt.delete(id);
      }
    }
  }

  private armExpiryRecheck(): void {
    this.pruneObservedApprovals();
    if (this.expiryRecheckTimer !== null) {
      clearTimeout(this.expiryRecheckTimer);
      this.expiryRecheckTimer = null;
    }
    const pending = this.pendingApprovals();
    if (pending.length === 0 || this.offlineState()) {
      return;
    }
    const now = Date.now();
    let soonestDelay = Number.POSITIVE_INFINITY;
    for (const item of pending) {
      const expiresMs = Date.parse(item.expiresAt);
      if (!Number.isFinite(expiresMs)) {
        continue;
      }
      let delay: number;
      if (expiresMs > now) {
        delay = expiresMs - now + expiryRecheckGraceMs;
      } else {
        // Client clock ahead of gateway or static test fixture: never hide locally or tight-loop;
        // recheck once after the card's relative TTL from first observation.
        const createdMs = Date.parse(item.createdAt);
        const ttlMs = Number.isFinite(createdMs) ? Math.max(5_000, expiresMs - createdMs) : 60_000;
        const observedAt = this.approvalObservedAt.get(item.id) ?? now;
        const targetAt = observedAt + Math.min(ttlMs, 600_000) + 1_000;
        if (targetAt <= now) {
          continue;
        }
        delay = targetAt - now;
      }
      if (delay < soonestDelay) {
        soonestDelay = delay;
      }
    }
    if (!Number.isFinite(soonestDelay)) {
      return;
    }
    this.expiryRecheckTimer = setTimeout(
      () => {
        this.expiryRecheckTimer = null;
        if (!this.offlineState() && this.pendingApprovals().length > 0) {
          this.loadPending({ reconcileLive: true });
        }
      },
      Math.min(soonestDelay, maxTimerMs),
    );
  }

  private liveStatusOf(botId: string | null) {
    return botId === null ? null : (this.liveStatuses().get(botId) ?? null);
  }

  private draftIdOf(botId: string | null): string | null {
    return botId === null ? null : (this.draftIds().get(botId) ?? null);
  }

  private deliveringEntryOf(botId: string | null): string | null {
    return botId === null ? null : (this.deliveringByBot().get(botId) ?? null);
  }

  private steeringEntryOf(botId: string | null): string | null {
    return botId === null ? null : (this.steeringByBot().get(botId) ?? null);
  }

  private forgetTurns(botId: string): void {
    if (!this.gatewayTurnsState().has(botId)) {
      this.clearStopping(botId);
      return;
    }
    this.gatewayTurnsState.update((all) => {
      const next = new Map(all);
      next.delete(botId);
      return next;
    });
    this.clearStopping(botId);
  }

  private setStopping(botId: string, turnId: string): void {
    this.stoppingTurnState.update((all) => {
      const next = new Map(all);
      next.set(botId, turnId);
      return next;
    });
  }

  private clearStopping(botId: string): void {
    if (!this.stoppingTurnState().has(botId)) {
      return;
    }
    this.stoppingTurnState.update((all) => {
      const next = new Map(all);
      next.delete(botId);
      return next;
    });
  }

  private setDeliveryLiveApprovals(deliveryId: string, incoming: readonly Approval[]): void {
    const settled = this.settledApprovalIds();
    const now = Date.now();
    const valid = incoming.filter(
      (approval) => approval.status === 'pending' && !settled.has(approval.id),
    );
    this.liveApprovals.update((all) => {
      const next = new Map(all);
      for (const [id, entry] of next) {
        if (entry.deliveryId === deliveryId) {
          next.delete(id);
        }
      }
      for (const approval of valid) {
        const previous = all.get(approval.id);
        next.set(approval.id, {
          approval,
          deliveryId,
          ticket: previous?.ticket ?? this.pendingTicket,
        });
        if (!this.approvalObservedAt.has(approval.id)) {
          this.approvalObservedAt.set(approval.id, now);
        }
      }
      return next;
    });
    this.armExpiryRecheck();
  }

  private clearDeliveryLiveApprovals(deliveryId: string, botId?: string): void {
    this.liveApprovals.update((all) => {
      let changed = false;
      const next = new Map(all);
      for (const [id, entry] of next) {
        if (
          entry.deliveryId === deliveryId ||
          (botId !== undefined && entry.approval.botId === botId)
        ) {
          next.delete(id);
          changed = true;
        }
      }
      return changed ? next : all;
    });
    this.armExpiryRecheck();
  }

  private setLiveStatus(botId: string, status: string | null, source?: WorkSource): void {
    this.liveStatuses.update((all) => {
      const current = all.get(botId);
      if (status === null ? !current : current?.text === status && current.source === source)
        return all;
      const next = new Map(all);
      if (status === null) {
        next.delete(botId);
      } else {
        next.set(botId, { text: status, ...(source ? { source } : {}) });
      }
      return next;
    });
  }

  private setDraft(botId: string, draftId: string | null): void {
    this.draftIds.update((all) => {
      const next = new Map(all);
      if (draftId === null) {
        next.delete(botId);
      } else {
        next.set(botId, draftId);
      }
      return next;
    });
  }

  private setDelivering(botId: string, entryId: string | null): void {
    this.deliveringByBot.update((all) => {
      const next = new Map(all);
      if (entryId === null) {
        next.delete(botId);
      } else {
        next.set(botId, entryId);
      }
      return next;
    });
  }

  private setSteering(botId: string, entryId: string | null): void {
    this.steeringByBot.update((all) => {
      const next = new Map(all);
      if (entryId === null) {
        next.delete(botId);
      } else {
        next.set(botId, entryId);
      }
      return next;
    });
  }

  private clearInflight(entryId: string): void {
    this.inflightState.update((all) =>
      all.some((entry) => entry.id === entryId) ? all.filter((entry) => entry.id !== entryId) : all,
    );
  }

  private setLiveTurn(botId: string, messages: readonly ChatMessage[] | null): void {
    this.liveTurns.update((all) => {
      const next = new Map(all);
      if (messages === null) {
        next.delete(botId);
      } else {
        next.set(botId, messages);
      }
      return next;
    });
  }

  private setSending(botId: string, entry: OutboxEntry | null): void {
    this.sendingIds.update((all) => {
      const next = new Map(all);
      if (entry !== null) {
        const boardId = viewedBoard(entry.viewing);
        next.set(botId, {
          id: entry.id,
          startedAt: Date.now(),
          ...(entry.voiceCallId ? { callId: entry.voiceCallId } : {}),
          ...(boardId ? { boardId } : {}),
          ...(entry.viewing ? { viewing: entry.viewing } : {}),
          ...(entry.sessionId ? { sessionId: entry.sessionId } : {}),
        });
      } else {
        next.delete(botId);
      }
      return next;
    });
  }

  followUp(
    content: string,
    worker: string,
    id: string,
    call: { callId: string; interrupted: CallExcerpts; expires: number },
  ): boolean {
    if (call.interrupted.length) {
      this.followUpContext.set(id, call);
      const previousTimer = this.followUpTimers.get(id);
      if (previousTimer !== undefined) {
        clearTimeout(previousTimer);
      }
      const timer = setTimeout(
        () => {
          this.followUpTimers.delete(id);
          this.followUpContext.delete(id);
        },
        Math.max(0, call.expires - Date.now()),
      );
      this.followUpTimers.set(id, timer);
    }
    const accepted = this.send(
      content,
      undefined,
      false,
      undefined,
      undefined,
      undefined,
      worker,
      id,
      call.callId,
    );
    if (!accepted) {
      const timer = this.followUpTimers.get(id);
      if (timer !== undefined) {
        clearTimeout(timer);
        this.followUpTimers.delete(id);
      }
      this.followUpContext.delete(id);
    }
    return accepted;
  }

  send(
    content: string,
    screenshotPng?: string,
    replying: boolean | ChatMessage = true,
    sessionId?: string,
    attachments?: readonly OwnerFile[],
    voiceCallId?: string,
    workerId?: string,
    voiceRequestId?: string,
    followUpCallId?: string,
  ): boolean {
    const botId = workerId ?? this.selected();
    if (botId === null) {
      this.localError.set(translate('Select an agent first'));
      return false;
    }
    if (typeof replying === 'object' && replying.botId !== botId) return false;
    const replyToId =
      typeof replying === 'object' ? replying.id : replying ? this.replyingTo()?.id : undefined;
    const stage = this.home.onStage();
    const viewing = stage?.botId === botId ? stage.place : null;
    const origin: Origin = {
      botId,
      ...(sessionId === undefined ? {} : { sessionId }),
      ...(viewing === null || voiceCallId || followUpCallId ? {} : { viewing }),
    };
    const offline = this.offlineState();
    const waiting = offline || this.sendingIds().has(botId);
    if (
      waiting &&
      (screenshotPng !== undefined || (attachments?.length ?? 0) > 0) &&
      this.waitingPayloads().length >= payloadLimit
    ) {
      this.setNotice(
        translate(
          'At most {0} photos or files can wait for the current reply. Undo one first.',
          payloadLimit,
        ),
        origin,
      );
      return false;
    }
    if (
      waiting &&
      (this.unsent().length >= outboxLimit || this.outboxState().length >= outboxCap)
    ) {
      this.setNotice(
        translate('At most {0} messages can wait for the server. Undo one first.', outboxLimit),
        origin,
      );
      return false;
    }
    if (replying === true && replyToId !== undefined) {
      this.replyingToState.set(null);
    }
    this.noticeState.set(null);
    this.signedOutAgentState.set(null);
    const entry: OutboxEntry = {
      id: voiceRequestId ?? crypto.randomUUID(),
      ...(voiceCallId ? { voiceCallId } : {}),
      ...(followUpCallId ? { followUpCallId } : {}),
      ...origin,
      content,
      ...(replyToId === undefined ? {} : { replyToId }),
      ...(screenshotPng === undefined ? {} : { screenshotPng }),
      ...(attachments === undefined || attachments.length === 0 ? {} : { attachments }),
      createdAt: new Date().toISOString(),
    };
    this.sendsState.update((count) => count + 1);
    if (waiting) {
      const queued = this.holdPayload(entry);
      this.updateOutbox(this.outboxConnection, (rows) => [...rows, queued]);
      this.voiceDelivery(entry, 'queued');
      this.steerNext();
      return true;
    }
    this.deliver(entry, false);
    return true;
  }

  private voiceDelivery(entry: OutboxEntry, state: 'queued' | 'steered' | 'unconfirmed'): void {
    if (entry.voiceCallId)
      this.speechSubject.next({
        callId: entry.voiceCallId,
        event: {
          type: 'voice.delivery',
          requestId: entry.id,
          state,
          ...(state === 'queued' && this.offlineState() ? { offline: true } : {}),
        },
      });
  }

  private steerNext(onlyCallId?: string): boolean {
    const connectionId = this.outboxConnection;
    const active = this.connection.activeId();
    const running = new Map(
      [...this.deliveries]
        .filter((delivery) => delivery.acknowledged && delivery.connectionId === active)
        .map(({ entry }) => [entry.botId, entry.voiceCallId] as const),
    );
    const first = new Map<string, OutboxEntry>();
    for (const entry of this.readOutbox(connectionId)) {
      if (!first.has(entry.botId)) {
        first.set(entry.botId, entry);
      }
    }
    let started = false;
    for (const [botId, entry] of first) {
      if (
        // A follow-up from a different place needs a reply of its own.
        !samePlace(entry.viewing ?? null, this.sendingIds().get(botId)?.viewing ?? null) ||
        (onlyCallId !== undefined && entry.voiceCallId !== onlyCallId) ||
        !running.has(botId) ||
        entry.followUpCallId !== undefined ||
        (entry.voiceCallId !== undefined && running.get(botId) !== entry.voiceCallId) ||
        this.offlineState() ||
        this.steeringByBot().has(botId) ||
        needsConfirm(entry) ||
        entry.stored === true ||
        carriesPayload(entry) ||
        entry.sessionId !== undefined
      ) {
        continue;
      }
      this.startSteer(entry);
      started = true;
    }
    return started;
  }

  private startSteer(entry: OutboxEntry): void {
    const connectionId = this.outboxConnection;
    this.setSteering(entry.botId, entry.id);
    let settled = false;
    const settle = (taken: boolean): void => {
      if (settled) {
        return;
      }
      settled = true;
      if (taken) {
        this.updateOutbox(connectionId, (rows) => rows.filter((row) => row.id !== entry.id));
      }
      if (this.steeringByBot().get(entry.botId) !== entry.id) {
        return;
      }
      this.setSteering(entry.botId, null);
      if (taken) {
        this.steerNext();
      }
      this.flushOutbox();
    };
    const subscription = this.sendMessageUseCase
      .steer(
        entry.botId,
        entry.content,
        entry.replyToId,
        entry.id,
        this.sentDevice(),
        ...rest(entry.voiceCallId, entry.viewing),
      )
      .pipe(timeout(steerTimeoutMs))
      .subscribe({
        next: (message) => {
          if (message && entry.voiceCallId && connectionId === this.outboxConnection) {
            this.voiceDelivery(entry, 'steered');
          }
          settle(message !== null);
        },
        error: () => settle(false),
        complete: () => settle(false),
      });
    this.steerSubscriptions.add(subscription);
    subscription.add(() => this.steerSubscriptions.delete(subscription));
  }

  undoSend(entryId: string): void {
    const entry = this.outboxState().find((row) => row.id === entryId);
    if (
      entry !== undefined &&
      (this.deliveringByBot().get(entry.botId) === entryId ||
        this.steeringByBot().get(entry.botId) === entryId)
    ) {
      return;
    }
    this.noticeState.set(null);
    this.updateOutbox(this.outboxConnection, (rows) => rows.filter((row) => row.id !== entryId));
  }

  sendNow(entryId: string): void {
    const entry = this.outboxState().find((row) => row.id === entryId);
    if (
      entry === undefined ||
      this.offlineState() ||
      this.sendingIds().has(entry.botId) ||
      this.steeringByBot().has(entry.botId) ||
      this.lostPayload(entry)
    ) {
      return;
    }
    this.deliver(entry, true);
  }

  private flushOutbox(): void {
    for (const entry of this.readOutbox(this.outboxConnection)) {
      if (this.offlineState()) {
        return;
      }
      if (
        !this.readOutbox(this.outboxConnection).some((row) => row.id === entry.id) ||
        needsConfirm(entry) ||
        this.sendingIds().has(entry.botId) ||
        this.steeringByBot().has(entry.botId) ||
        this.lostPayload(entry)
      ) {
        continue;
      }
      this.deliver(entry, true);
    }
  }

  private deliver(entry: OutboxEntry, queued: boolean): void {
    const { botId } = entry;
    const callId = entry.voiceCallId;
    const saved = this.followUpContext.get(entry.id);
    const interrupted = saved && saved.expires > Date.now() ? saved.interrupted : [];
    const delivery: Delivery = {
      entry,
      connectionId: this.connection.activeId(),
      url: this.connection.current(),
      queued,
      acknowledged: false,
      subscription: null,
    };
    const current = (): boolean => delivery.connectionId === this.connection.activeId();
    if (queued) {
      this.setDelivering(botId, entry.id);
    } else {
      this.inflightState.update((all) => [...all, entry]);
    }
    this.localError.set(null);
    this.clearDeliveryLiveApprovals(entry.id, botId);
    if (this.selected() === botId) this.clearResult();
    this.setSending(botId, entry);
    let confirmed = false;
    let announcedApproval: string | null = null;
    let ending: ChatMessage | null = null;
    let endingNotifies: boolean | undefined;
    let settled = false;
    let shown: readonly ChatMessage[] | null = null;
    const settle = (): void => {
      if (settled) {
        return;
      }
      settled = true;
      if (shown !== null && this.liveTurns().get(botId) === shown) {
        this.setLiveTurn(botId, null);
      }
      this.deliveries.delete(delivery);
      this.clearInflight(entry.id);
      if (!current() || this.resetting) {
        return;
      }
      this.setSending(botId, null);
      this.setLiveStatus(botId, null);
      this.setDraft(botId, null);
      if (queued) {
        this.setDelivering(botId, null);
      }
      this.flushOutbox();
    };
    this.deliveries.add(delivery);
    const payload = this.payloads().get(entry.id);
    delivery.subscription = this.sendMessageUseCase
      .execute(
        botId,
        entry.content,
        entry.replyToId,
        entry.id,
        entry.screenshotPng ?? payload?.screenshotPng,
        entry.sessionId,
        entry.attachments ?? payload?.attachments,
        this.sentDevice(),
        ...rest(
          entry.followUpCallId
            ? { callId: entry.followUpCallId, followUp: interrupted }
            : callId
              ? {
                  callId,
                  event: (event: ServerEvent) => this.speechSubject.next({ callId, event }),
                }
              : undefined,
          entry.viewing,
        ),
      )
      .pipe(
        tap((snapshot) => {
          const sending = this.sendingIds().get(botId);
          if (
            sending?.id === entry.id &&
            snapshot.receipts &&
            sending.receipts !== snapshot.receipts
          ) {
            this.sendingIds.update((all) =>
              new Map(all).set(botId, { ...sending, receipts: snapshot.receipts }),
            );
          }
          if (entry.viewing && snapshot.requestMessageIds && current()) {
            this.rememberPlace(entry.viewing, snapshot.requestMessageIds);
          }
          if (!delivery.acknowledged) {
            this.followUpContext.delete(entry.id);
            delivery.acknowledged = true;
            this.clearInflight(entry.id);
            if (queued) {
              this.dropQueued(delivery);
            }
            // Speech can resume before the first acknowledgement arrives.
            if (callId && current()) this.steerNext(callId);
          }
          if (snapshot.settledApprovalIds?.length) {
            for (const settledId of snapshot.settledApprovalIds) {
              this.dismissApproval(settledId);
            }
          }
          const previous = this.liveApprovalOf(botId);
          const incoming =
            snapshot.pendingApprovals ??
            (snapshot.pendingApproval === null ? [] : [snapshot.pendingApproval]);
          this.setDeliveryLiveApprovals(entry.id, incoming);
          const shown = this.liveApprovalOf(botId);
          if (
            shown?.status === 'pending' &&
            shown.id !== announcedApproval &&
            this.rememberAnnounced(shown.id)
          ) {
            announcedApproval = shown.id;
            this.attentionSubject.next({ kind: 'approval', botId, approval: shown });
          }
          const approvalChanged = (shown?.id ?? null) !== (previous?.id ?? null);
          if (approvalChanged) {
            this.loadPending();
          }
          this.setLiveStatus(botId, snapshot.status ?? null, snapshot.source);
          confirmed = snapshot.done === true;
          this.setDraft(botId, snapshot.draftId ?? null);
          const last = snapshot.messages.at(-1);
          ending = last?.role === 'assistant' && snapshot.streaming !== true ? last : null;
          endingNotifies = snapshot.notify;
          if (approvalChanged || (last?.role === 'assistant' && snapshot.streaming !== true)) {
            this.loadContext(botId);
          }
        }),
        map((snapshot) => snapshot.messages),
        tap((messages) => {
          shown = messages;
          this.setLiveTurn(botId, messages);
        }),
        writeOnSettle((end) => this.writeMessages(botId, end)),
        finalize(settle),
      )
      .subscribe({
        error: (error: unknown) => {
          if (
            error instanceof GatewayRequestError &&
            error.code === 'chat_error' &&
            error.agent !== undefined
          ) {
            this.signedOutAgentState.set({
              error: { agent: error.agent, message: error.message },
              origin: originOf(entry),
            });
          }
          if (current()) this.voiceDelivery(entry, 'unconfirmed');
          if (isUnavailable(error)) {
            this.keepUnanswered(delivery);
            if (current()) {
              this.goOffline();
            }
          } else if (queued) {
            this.refuse(delivery, error);
          }
          if (current()) {
            this.clearDeliveryLiveApprovals(entry.id);
            if (!this.offlineState()) {
              this.loadPending();
            }
          }
          settle();
          if (current() && !this.offlineState()) {
            this.showResult(
              botId,
              error instanceof Error && error.message === 'Stopped by you'
                ? 'interrupted'
                : 'error',
            );
            this.refreshMessages(botId);
          }
        },
        complete: () => {
          if (queued && !delivery.acknowledged) {
            this.refuse(delivery, null);
          }
          this.signedOutAgentState.set(null);
          settle();
          if (!current()) {
            return;
          }
          if (confirmed && announcedApproval === null && delivery.acknowledged && ending !== null)
            this.showResult(botId, 'done');
          if (delivery.acknowledged && ending !== null) {
            this.attentionSubject.next({
              kind: 'reply',
              botId,
              message: ending,
              direct: true,
              ...(endingNotifies === undefined ? {} : { notify: endingNotifies }),
            });
          }
          this.refreshMessages(botId);
          if (this.selected() === botId) {
            this.updateBot(botId, { read: true });
          }
        },
      });
  }

  private keepUnanswered(delivery: Delivery): void {
    if (!delivery.acknowledged) {
      if (!delivery.queued) {
        this.queueAgain(delivery, false);
      }
    } else if (!needsConfirm(delivery.entry)) {
      this.queueAgain(delivery, true);
    }
  }

  private queueAgain(delivery: Delivery, stored: boolean): void {
    const { connectionId, entry } = delivery;
    const url =
      connectionId === null
        ? this.connection.current()
        : this.connection.connections().find((row) => row.id === connectionId)?.url;
    if (url !== delivery.url) {
      return;
    }
    const {
      screenshotPng: _image,
      attachments: _files,
      image: _imageMark,
      file: _fileMark,
      ...withoutPayload
    } = entry;
    const kept: OutboxEntry = stored
      ? { ...withoutPayload, stored: true }
      : this.holdPayload(entry);
    this.updateOutbox(connectionId, (rows) => {
      if (rows.some((row) => row.id === entry.id)) {
        return rows;
      }
      const used = stored ? rows.length : rows.filter((row) => !row.stored).length;
      if (used >= (stored ? outboxCap : outboxLimit)) {
        this.setNotice(
          translate('Could not keep "{0}": the outbox is full.', excerpt(entry.content)),
          entry,
        );
        return rows;
      }
      const at = rows.findIndex((row) => row.botId === entry.botId);
      return at === -1 ? [...rows, kept] : [...rows.slice(0, at), kept, ...rows.slice(at)];
    });
    if (!this.readOutbox(connectionId).some((row) => row.id === entry.id)) {
      this.forgetPayloads([entry.id]);
    }
  }

  private holdPayload(entry: OutboxEntry): OutboxEntry {
    const split = splitPayload(entry);
    const { payload } = split;
    if (payload !== null) {
      this.payloads.update((all) => new Map(all).set(entry.id, payload));
    }
    return split.entry;
  }

  private forgetPayloads(ids: readonly string[]): void {
    for (const id of ids) this.followUpContext.delete(id);
    if (!ids.some((id) => this.payloads().has(id))) {
      return;
    }
    this.payloads.update((all) => {
      const next = new Map(all);
      for (const id of ids) {
        next.delete(id);
      }
      return next;
    });
  }

  private lostPayload(entry: OutboxEntry): boolean {
    if (!carriesPayload(entry) || this.payloads().has(entry.id)) {
      return false;
    }
    this.updateOutbox(this.outboxConnection, (rows) => rows.filter((row) => row.id !== entry.id));
    this.setNotice(lostPayloadNotice([entry]), entry);
    return true;
  }

  private dropLostPayloads(): void {
    const lost = this.readOutbox(this.outboxConnection).filter(
      (entry) => !entry.stored && carriesPayload(entry) && !this.payloads().has(entry.id),
    );
    if (lost.length === 0) {
      return;
    }
    const ids = new Set(lost.map((entry) => entry.id));
    this.updateOutbox(this.outboxConnection, (rows) => rows.filter((row) => !ids.has(row.id)));
    this.setNotice(lostPayloadNotice(lost), lost.length === 1 ? lost[0] : undefined);
  }

  private dropQueued(delivery: Delivery): void {
    this.updateOutbox(delivery.connectionId, (rows) =>
      rows.filter((row) => row.id !== delivery.entry.id),
    );
  }

  private refuse(delivery: Delivery, error: unknown): void {
    this.dropQueued(delivery);
    if (delivery.connectionId !== this.connection.activeId()) {
      return;
    }
    const reason =
      error instanceof Error && error.message.length > 0
        ? error.message
        : translate('The server did not accept a waiting message');
    this.setNotice(
      delivery.acknowledged
        ? translate('"{0}" got no reply: {1}', excerpt(delivery.entry.content), reason)
        : reason,
      delivery.entry,
    );
  }

  private updateOutbox(
    connectionId: string | null,
    change: (rows: OutboxEntry[]) => OutboxEntry[],
  ): void {
    const previous = this.readOutbox(connectionId);
    const next = change(previous);
    const saved = saveOutbox(connectionId, next);
    const kept = new Set(next.map((row) => row.id));
    this.forgetPayloads(previous.filter((row) => !kept.has(row.id)).map((row) => row.id));
    if (connectionId === this.outboxConnection) {
      this.outboxState.set(next);
      this.memoryOnly ||= !saved;
    }
  }

  private readOutbox(connectionId: string | null): OutboxEntry[] {
    return this.memoryOnly && connectionId === this.outboxConnection
      ? this.outboxState()
      : loadOutbox(connectionId);
  }

  private goOffline(): void {
    this.offlineState.set(true);
    this.connectionStatusState.set('Gateway unavailable');
    this.retryWhileOffline();
  }

  private retryWhileOffline(): void {
    this.retryTimer ??= setInterval(() => {
      if (this.listSubscription && !this.listSubscription.closed) return;
      this.store.invalidateCacheFor('BOTS');
      this.loadBots();
    }, retryIntervalMs);
  }

  private stopRetry(): void {
    if (this.retryTimer !== null) {
      clearInterval(this.retryTimer);
      this.retryTimer = null;
    }
  }

  resetConnection(): void {
    for (const timer of this.followUpTimers.values()) {
      clearTimeout(timer);
    }
    this.followUpTimers.clear();
    this.followUpContext.clear();
    this.messageCacheOrder.length = 0;
    this.accountRequests.clear();
    this.signInsState.set({});
    this.signingInState.set(null);
    this.signInErrorState.set(null);
    this.signInsFailedState.set({});
    this.memoryOnly = false;
    this.outboxState.set(loadOutbox(this.outboxConnection));
    const cut = [...this.deliveries];
    this.deliveries.clear();
    this.resetting = true;
    try {
      for (const delivery of cut) {
        this.keepUnanswered(delivery);
      }
      for (const delivery of cut) {
        delivery.subscription?.unsubscribe();
      }
    } finally {
      this.resetting = false;
    }
    for (const subscription of this.steerSubscriptions) {
      subscription.unsubscribe();
    }
    this.steerSubscriptions.clear();
    this.deliveringByBot.set(new Map());
    this.steeringByBot.set(new Map());
    this.inflightState.set([]);
    this.sendingIds.set(new Map());
    this.gatewayWorkingIds.set(new Set());
    this.liveApprovals.set(new Map());
    this.settledApprovalIds.set(new Set());
    this.approvalObservedAt.clear();
    this.announcedApprovalIds.clear();
    this.approvalsInitialized = false;
    this.pendingReconcile = false;
    if (this.expiryRecheckTimer !== null) {
      clearTimeout(this.expiryRecheckTimer);
      this.expiryRecheckTimer = null;
    }
    this.decisionsInFlight.clear();
    this.decidingIdsState.set(new Set());
    this.liveStatuses.set(new Map());
    this.clearResult();
    this.draftIds.set(new Map());
    this.liveTurns.set(new Map());
    this.messagePlaces.clear();
    this.refreshing.clear();
    this.messageReads.clear();
    this.stopRetry();
    this.offlineState.set(false);
    this.noticeState.set(null);
    if (this.listRefreshTimer !== null) {
      clearTimeout(this.listRefreshTimer);
      this.listRefreshTimer = null;
    }
    this.readStateChanges.clear();
    this.latestReadUpdates.clear();
    this.outboxConnection = this.connection.activeId();
    this.memoryOnly = false;
    this.outboxState.set(loadOutbox(this.outboxConnection));
    this.dropLostPayloads();
    this.forgetServer();
  }

  private forgetServer(): void {
    this.listGeneration += 1;
    this.listSubscription?.unsubscribe();
    this.serverLeft.next();
    this.localError.set(null);
    this.signedOutAgentState.set(null);
    this.connectionStatusState.set(null);
    this.modelLabelState.set('');
    this.modelsTicket += 1;
    this.afterModels = undefined;
    this.modelsState.set(null);
    this.sectionsState.set([]);
    this.pendingLayout.set(null);
    this.agentsState.set([]);
    this.agentsFailedState.set(false);
    this.pendingTicket += 1;
    this.pendingReconcile = false;
    this.pendingState.set([]);
    this.contextState.set(emptyContext);
    this.replyingToState.set(null);
    this.issuedHookSecret.set(null);
    this.savingTicket += 1;
    this.saveErrorState.set(null);
    this.selected.set(null);
    this.store.invalidateCacheFor('BOTS');
    this.store.invalidateCacheFor('MESSAGES');
    this.store.clearAll();
  }

  loadPending(target?: string | null | { readonly reconcileLive?: boolean }): void {
    if (typeof target === 'object' && target !== null && target.reconcileLive === true) {
      this.pendingReconcile = true;
    }
    const ticket = ++this.pendingTicket;
    const connection = this.connection.activeId();
    this.listApprovalsUseCase
      .execute()
      .pipe(takeUntil(this.serverLeft))
      .subscribe({
        next: (approvals) => {
          if (ticket !== this.pendingTicket || connection !== this.connection.activeId()) {
            return;
          }
          const reconcileLive = this.pendingReconcile;
          this.pendingReconcile = false;
          const settled = this.settledApprovalIds();
          const valid = approvals.filter(
            (item) => item.status === 'pending' && !settled.has(item.id),
          );
          const now = Date.now();
          for (const item of valid) {
            if (!this.approvalObservedAt.has(item.id)) {
              this.approvalObservedAt.set(item.id, now);
            }
          }
          this.pendingState.set(valid);
          if (reconcileLive) {
            const activeIds = new Set(valid.map((item) => item.id));
            for (const [id, entry] of this.liveApprovals()) {
              if (entry.ticket < ticket && !activeIds.has(id)) {
                this.dismissApproval(id);
              }
            }
          }
          this.armExpiryRecheck();
        },
        error: () => undefined,
      });
  }

  applyApprovalChange(_botId: string, approvalId: string, status: ApprovalEventStatus): void {
    if (status !== 'pending') {
      this.dismissApproval(approvalId);
      return;
    }
    if (this.settledApprovalIds().has(approvalId)) {
      return;
    }
    if (!this.pendingApprovals().some((item) => item.id === approvalId)) {
      this.loadPending();
    }
  }

  // The next request takes the place of the one just answered, so the second half of a
  // double click must not answer it. Browsers guard their own prompts for the same 500 ms.
  private holdDecisions(): void {
    clearTimeout(this.decisionsHeldTimer);
    this.decisionsHeldState.set(true);
    this.decisionsHeldTimer = setTimeout(() => this.decisionsHeldState.set(false), 500);
  }

  decide(approvalId: string, decision: ApprovalDecisionName): void {
    if (this.decisionsInFlight.has(approvalId) || this.settledApprovalIds().has(approvalId)) {
      return;
    }
    this.decisionsInFlight.add(approvalId);
    this.decidingIdsState.set(new Set(this.decisionsInFlight));
    this.holdDecisions();
    this.localError.set(null);
    const finish = (): void => {
      this.decisionsInFlight.delete(approvalId);
      this.decidingIdsState.set(new Set(this.decisionsInFlight));
      this.holdDecisions();
    };
    this.decideApprovalUseCase
      .execute(approvalId, decision)
      .pipe(takeUntil(this.serverLeft))
      .subscribe({
        next: () => {
          finish();
          this.dismissApproval(approvalId);
          this.loadPending();
        },
        error: (error: unknown) => {
          finish();
          if (isTerminalApprovalError(error)) {
            this.dismissApproval(approvalId);
          }
          this.localError.set(
            error instanceof Error ? error.message : translate('Could not record the decision'),
          );
          if (!this.offlineState() && !isUnavailable(error)) {
            this.loadPending({ reconcileLive: true });
          }
        },
      });
  }

  createRoutine(input: CreateRoutineRequest): void {
    const botId = this.selected();
    if (botId === null) {
      this.localError.set(translate('Select an agent first'));
      return;
    }
    this.localError.set(null);
    this.contextUseCase.createRoutine(botId, input).subscribe({
      next: (issued) => {
        if (this.selected() === botId) {
          this.issuedHookSecret.set(issued);
          this.loadContext(botId);
        }
      },
      error: (error: unknown) => {
        this.localError.set(
          error instanceof Error ? error.message : translate('Could not create the routine'),
        );
      },
    });
  }

  updateRoutine(routineId: string, patch: UpdateRoutineRequest, onSaved?: () => void): void {
    const botId = this.selected();
    if (botId === null) {
      this.localError.set(translate('Select an agent first'));
      return;
    }
    this.localError.set(null);
    this.contextUseCase.updateRoutine(botId, routineId, patch).subscribe({
      next: () => {
        onSaved?.();
        if (this.selected() === botId) {
          this.loadContext(botId);
        }
      },
      error: (error: unknown) => {
        this.localError.set(
          error instanceof Error ? error.message : translate('Could not save the routine'),
        );
      },
    });
  }

  renewHookSecret(routineId: string): void {
    const botId = this.selected();
    if (botId === null) {
      this.localError.set(translate('Select an agent first'));
      return;
    }
    this.localError.set(null);
    this.contextUseCase.renewHookSecret(botId, routineId).subscribe({
      next: (issued) => {
        if (this.selected() === botId) {
          this.issuedHookSecret.set(issued);
          this.loadContext(botId);
        }
      },
      error: (error: unknown) => {
        this.localError.set(
          error instanceof Error ? error.message : translate('Could not renew the secret'),
        );
      },
    });
  }

  dismissHookSecret(): void {
    this.issuedHookSecret.set(null);
  }

  deleteRoutine(routineId: string): void {
    if (this.issuedHookSecret()?.routineId === routineId) {
      this.issuedHookSecret.set(null);
    }
    const botId = this.selected();
    if (botId === null) {
      this.localError.set(translate('Select an agent first'));
      return;
    }
    this.localError.set(null);
    this.contextUseCase.deleteRoutine(botId, routineId).subscribe({
      next: () => {
        if (this.selected() === botId) {
          this.loadContext(botId);
        }
      },
      error: (error: unknown) => {
        this.localError.set(
          error instanceof Error ? error.message : translate('Could not delete the routine'),
        );
      },
    });
  }

  takeover(): void {
    this.changeBrowser('takeover');
  }

  releaseBrowser(): void {
    this.changeBrowser('release');
  }

  openBrowser(url?: string): void {
    this.changeBrowser('open', url);
  }

  startSignIn(url?: string): void {
    this.changeBrowser('sign-in', url);
  }

  finishSignIn(): void {
    this.changeBrowser('sign-in-done');
  }

  browserPhaseFor(botId: string): string | null {
    return this.selected() === botId ? this.contextState().browserPhase : null;
  }

  noteBrowserPhase(botId: string, phase: string): void {
    if (this.selected() === botId) {
      this.contextState.update((current) => ({ ...current, browserPhase: phase }));
    }
  }

  private changeBrowser(action: BrowserChange, url?: string): void {
    const botId = this.selected();
    if (botId === null) {
      this.localError.set(translate('Select an agent first'));
      return;
    }
    const request = this.browserRequest(action, botId, url);
    this.browserChanging.set(action);
    request.subscribe({
      next: (phase) => {
        this.browserChanging.set(null);
        if (this.selected() === botId) {
          this.contextState.update((current) => ({ ...current, browserPhase: phase }));
        }
      },
      error: (error: unknown) => {
        this.browserChanging.set(null);
        if (action !== 'takeover' && action !== 'release' && this.selected() === botId) {
          this.refreshContext(botId);
        }
        if (
          action === 'sign-in-done' &&
          error instanceof GatewayRequestError &&
          error.code === 'browser_not_signing_in'
        ) {
          return;
        }
        this.localError.set(
          error instanceof Error ? error.message : translate('Could not change the browser'),
        );
      },
    });
  }

  private browserRequest(action: BrowserChange, botId: string, url?: string): Observable<string> {
    switch (action) {
      case 'open':
        return this.contextUseCase.open(botId, url);
      case 'takeover':
        return this.contextUseCase.takeover(botId);
      case 'release':
        return this.contextUseCase.release(botId);
      case 'sign-in':
        return this.contextUseCase.startSignIn(botId, url);
      case 'sign-in-done':
        return this.contextUseCase.finishSignIn(botId);
    }
  }

  refreshServerInfo(): void {
    this.loadGatewayInfo(this.listGeneration);
    const botId = this.selected();
    if (botId !== null) {
      this.loadModels(botId);
    }
  }

  private reconcileReadUpdates(bots: readonly Bot[], started: number): Bot[] {
    const cached = new Map((this.store.get('BOTS')().data ?? []).map((bot) => [bot.id, bot]));
    return bots.map((bot) => {
      const current = cached.get(bot.id);
      if (current === undefined || (this.readStateChanges.get(bot.id) ?? 0) <= started) {
        return bot;
      }
      return laterMessage(bot, current) ? bot : readRow(bot, current);
    });
  }

  private scheduleListRefresh(): void {
    if (this.listRefreshTimer !== null) {
      return;
    }
    this.listRefreshTimer = setTimeout(() => {
      this.listRefreshTimer = null;
      this.loadBots();
    }, listRefreshDelayMs);
  }

  refreshContext(botId: string): void {
    this.loadContext(botId);
  }

  syncBot(botId: string): void {
    this.store.invalidateCacheFor('BOTS');
    this.scheduleListRefresh();
    if (this.offlineState() || this.sendingIds().has(botId)) {
      return;
    }
    const held = this.store.get('MESSAGES').for(botId)().data !== undefined;
    if (botId === this.selected() || held) {
      this.refreshMessages(botId);
    }
  }

  markWorking(botId: string, working: boolean): void {
    const ids = this.gatewayWorkingIds();
    if (ids.has(botId) !== working) {
      const next = new Set(ids);
      if (working) {
        next.add(botId);
      } else {
        next.delete(botId);
      }
      this.gatewayWorkingIds.set(next);
    }
    if (!working) {
      this.markTurns(botId, []);
    }
  }

  markTurns(botId: string, turns: readonly BotTurn[], reply?: SessionReply): void {
    const stopped = this.stoppingTurnState().get(botId);
    const ended = (this.gatewayTurnsState().get(botId) ?? []).flatMap((turn) =>
      turn.sessionId !== undefined &&
      turn.id !== stopped &&
      !turns.some((running) => running.id === turn.id)
        ? [
            {
              sessionId: turn.sessionId,
              startedAt: turn.startedAt,
              reply: reply?.turnId === turn.id ? reply : undefined,
            },
          ]
        : [],
    );
    if (ended.length > 0) {
      this.announceSessionReplies(botId, ended);
      // A routed send finishes before its worker can update memory or skills.
      if (this.selected() === botId) this.loadContext(botId);
    }
    this.gatewayTurnsState.update((all) => {
      if (all.get(botId) === turns || (turns.length === 0 && !all.has(botId))) {
        return all;
      }
      const next = new Map(all);
      if (turns.length === 0) {
        next.delete(botId);
      } else {
        next.set(botId, turns);
      }
      return next;
    });
    const stopping = this.stoppingTurnState().get(botId);
    if (stopping !== undefined && !turns.some((turn) => turn.id === stopping)) {
      this.clearStopping(botId);
    }
  }

  stopTurn(turnId: string): void {
    const botId = this.selected();
    if (botId === null || this.stoppingTurnState().has(botId)) {
      return;
    }
    this.localError.set(null);
    this.setStopping(botId, turnId);
    this.stopTurnUseCase.execute(botId, turnId).subscribe({
      next: (turns) => this.markTurns(botId, turns),
      error: (error: unknown) => {
        this.clearStopping(botId);
        if (error instanceof GatewayRequestError && error.code === 'turn_not_found') {
          return;
        }
        this.localError.set(
          error instanceof Error ? error.message : translate('Could not stop that work'),
        );
      },
    });
  }

  forgetWorking(): void {
    if (this.gatewayWorkingIds().size > 0) {
      this.gatewayWorkingIds.set(new Set());
    }
    if (this.gatewayTurnsState().size > 0) {
      this.gatewayTurnsState.set(new Map());
    }
    if (this.stoppingTurnState().size > 0) {
      this.stoppingTurnState.set(new Map());
    }
  }

  syncOpen(): void {
    this.loadPending({ reconcileLive: true });
    const open = this.selected();
    if (open !== null) {
      this.syncBot(open);
      return;
    }
    this.store.invalidateCacheFor('BOTS');
    this.scheduleListRefresh();
  }

  private loadContext(botId: string): void {
    const request = ++this.contextRequest;
    this.contextUseCase.execute(botId).subscribe({
      next: (context) => {
        if (this.selected() === botId && request === this.contextRequest) {
          this.contextState.set(context);
        }
      },
      error: () => undefined,
    });
  }

  readonly deleteRequest = this.deleteRequestState.asReadonly();

  askDelete(bot: Bot): void {
    if (bot.id !== doctorGolemId) {
      this.deleteRequestState.set(bot);
    }
  }

  cancelDelete(): void {
    this.deleteRequestState.set(null);
  }

  confirmDelete(): void {
    const bot = this.deleteRequestState();
    if (bot === null) {
      return;
    }
    this.deleteRequestState.set(null);
    const draftKey = this.composerDrafts.key(bot.id);
    this.updateBotUseCase.remove(bot.id).subscribe({
      next: () => {
        this.composerDrafts.clear(draftKey);
        this.updateOutbox(this.outboxConnection, (rows) =>
          rows.filter((row) => row.botId !== bot.id),
        );
        if (this.selected() === bot.id) {
          const next = this.bots().find((entry) => entry.id !== bot.id);
          if (next === undefined) {
            this.selected.set(null);
          } else {
            this.selectBot(next.id);
          }
        }
        this.store.invalidateCacheFor('BOTS');
        this.loadBots();
      },
      error: (error: unknown) => {
        this.localError.set(
          error instanceof Error ? error.message : translate('Could not delete the agent'),
        );
      },
    });
  }

  saveLayout(layout: BotLayout): void {
    this.pendingLayout.set(layout);
    this.layoutSaves += 1;
    this.layoutUseCase.save(layout).subscribe({
      next: (sections) => {
        this.layoutSaves -= 1;
        this.sectionsState.set(sections);
        this.store.invalidateCacheFor('BOTS');
        this.loadBots();
      },
      error: (error: unknown) => {
        this.layoutSaves -= 1;
        if (this.layoutSaves === 0) {
          this.pendingLayout.set(null);
        }
        this.localError.set(
          error instanceof Error ? error.message : translate('Could not save the order'),
        );
        this.store.invalidateCacheFor('BOTS');
        this.loadBots();
      },
    });
  }

  private loadGatewayInfo(generation: number): void {
    this.layoutUseCase.sections().subscribe({
      next: (sections) => {
        if (generation === this.listGeneration) {
          this.sectionsState.set(sections);
        }
      },
      error: () => undefined,
    });
    this.modelLabelUseCase.execute().subscribe({
      next: (label) => {
        if (generation === this.listGeneration) {
          this.modelLabelState.set(label);
        }
      },
      error: () => undefined,
    });
    this.listAgentsUseCase.execute().subscribe({
      next: (agents) => {
        if (generation === this.listGeneration) {
          this.agentsState.set(agents);
          this.agentsFailedState.set(false);
        }
      },
      error: () => {
        if (generation === this.listGeneration) {
          this.agentsState.set([]);
          this.agentsFailedState.set(true);
        }
      },
    });
  }

  loadSignIns(agent: string): void {
    if (this.accountRequests.has(agent)) {
      return;
    }
    const request = Symbol();
    this.accountRequests.set(agent, request);
    this.agentSignInUseCase.list(agent).subscribe({
      next: (accounts) => {
        if (this.accountRequests.get(agent) === request) {
          this.accountRequests.delete(agent);
          this.setAccounts(agent, accounts);
        }
      },
      error: (error: unknown) => {
        if (this.accountRequests.get(agent) === request) {
          this.accountRequests.delete(agent);
          this.signInsFailedState.update((all) => ({ ...all, [agent]: signInsFailure(error) }));
        }
      },
    });
  }

  private setAccounts(agent: string, accounts: AgentSignIn[]): void {
    this.signInsState.update((all) => ({ ...all, [agent]: accounts }));
    this.signInsFailedState.update((all) =>
      Object.fromEntries(Object.entries(all).filter(([id]) => id !== agent)),
    );
  }

  signIn(agent: string, account: string, key: string): void {
    const request = Symbol();
    this.accountRequests.set(agent, request);
    this.signingInState.set(account);
    this.signInErrorState.set(null);
    this.agentSignInUseCase.signIn(agent, account, key).subscribe({
      next: (accounts) => {
        if (this.accountRequests.get(agent) === request) {
          this.accountRequests.delete(agent);
          this.setAccounts(agent, accounts);
          this.signingInState.set(null);
          this.retryModels();
        }
      },
      error: (error: unknown) => {
        if (this.accountRequests.get(agent) === request) {
          this.accountRequests.delete(agent);
          this.signInErrorState.set(
            error instanceof Error ? error.message : translate('The sign-in did not go through'),
          );
          this.signingInState.set(null);
        }
      },
    });
  }

  reconnect(): void {
    this.resetConnection();
    this.loadBots();
  }

  announceApproval(botId: string, approvalId: string): void {
    if (this.settledApprovalIds().has(approvalId) || this.announcedApprovalIds.has(approvalId)) {
      return;
    }
    const existing = this.pendingApprovals().find(
      (item) => item.id === approvalId && item.botId === botId && item.status === 'pending',
    );
    if (existing !== undefined) {
      if (this.rememberAnnounced(existing.id)) {
        this.attentionSubject.next({ kind: 'approval', botId, approval: existing });
      }
      return;
    }
    const connection = this.connection.activeId();
    const ticket = ++this.pendingTicket;
    this.listApprovalsUseCase
      .execute()
      .pipe(takeUntil(this.serverLeft))
      .subscribe({
        next: (approvals) => {
          if (connection !== this.connection.activeId()) return;
          const settled = this.settledApprovalIds();
          const valid = approvals.filter(
            (item) => item.status === 'pending' && !settled.has(item.id),
          );
          if (ticket === this.pendingTicket) {
            const now = Date.now();
            for (const item of valid) {
              if (!this.approvalObservedAt.has(item.id)) {
                this.approvalObservedAt.set(item.id, now);
              }
            }
            this.pendingState.set(valid);
            this.armExpiryRecheck();
          }
          const approval = valid.find((item) => item.id === approvalId && item.botId === botId);
          if (approval && this.rememberAnnounced(approval.id)) {
            this.attentionSubject.next({ kind: 'approval', botId, approval });
          }
        },
        error: () => undefined,
      });
  }

  private announceSessionReplies(
    botId: string,
    ended: readonly {
      readonly sessionId: string;
      readonly startedAt: string;
      readonly reply?: SessionReply;
    }[],
  ): void {
    const connection = this.connection.activeId();
    const full = this.bots().find((bot) => bot.id === botId)?.notificationLevel === 'full';
    const announced = ended.filter(({ reply }) => reply?.notify ?? full);
    if (!announced.length) {
      return;
    }
    this.loadMessagesUseCase.execute(botId).subscribe({
      next: (messages) => {
        if (connection !== this.connection.activeId()) return;
        const told = new Set<string>();
        for (const { sessionId, startedAt, reply } of announced) {
          const last = reply
            ? messages.find(
                (message) => message.id === reply.messageId && message.sessionId === sessionId,
              )
            : messages.filter((message) => message.sessionId === sessionId).at(-1);
          if (
            last?.role === 'assistant' &&
            !told.has(last.id) &&
            (reply || Date.parse(last.createdAt) >= Date.parse(startedAt))
          ) {
            told.add(last.id);
            this.attentionSubject.next({
              kind: 'reply',
              botId,
              message: last,
              ...(reply && { notify: reply.notify }),
            });
          }
        }
      },
      error: () => undefined,
    });
  }

  private readMessages(botId: string): Observable<ChatMessage[]> {
    const read = (this.messageReads.get(botId) ?? 0) + 1;
    this.messageReads.set(botId, read);
    const current = () => this.messageReads.get(botId) === read;
    return this.loadMessagesUseCase.execute(botId).pipe(
      filter(current),
      catchError((error: unknown) => (current() ? throwError(() => error) : EMPTY)),
      takeUntil(this.serverLeft),
    );
  }

  private refreshMessages(botId: string): void {
    const running = this.refreshing.get(botId);
    if (running !== undefined) {
      running.again = true;
      return;
    }
    const state = { again: false };
    this.refreshing.set(botId, state);
    this.readMessages(botId)
      .pipe(
        finalize(() => {
          if (this.refreshing.get(botId) !== state) {
            return;
          }
          this.refreshing.delete(botId);
          if (state.again) {
            this.refreshMessages(botId);
          }
        }),
      )
      .subscribe({
        next: (messages) => {
          const held = this.store.get('MESSAGES').for(botId)();
          const rows = keepRows(held.data, messages);
          if (!held.isLoading && held.errors === undefined && rows === held.data) {
            return;
          }
          this.writeMessages(botId, of(rows));
        },
        error: (error: unknown) =>
          this.writeMessages(
            botId,
            throwError(() => error),
          ),
      });
  }

  private writeMessages(botId: string, end: Observable<ChatMessage[]>): void {
    end
      .pipe(
        map((rows) => immutable(rows)),
        tap(() => this.touchMessageCache(botId)),
        syncToKeyedStore(this.store, 'MESSAGES', botId, {
          completeOnFirstEmission: false,
          errorNormalizer: gatewayErrors,
        }),
      )
      .subscribe({ error: () => undefined });
  }

  private touchMessageCache(botId: string): void {
    const existing = this.messageCacheOrder.indexOf(botId);
    if (existing !== -1) {
      this.messageCacheOrder.splice(existing, 1);
    }
    this.messageCacheOrder.push(botId);
    if (this.messageCacheOrder.length <= maxCachedMessageBots) {
      return;
    }
    const protectedBots = new Set<string>([botId]);
    const selected = this.selected();
    if (selected !== null) protectedBots.add(selected);
    const onStage = this.home.onStage()?.botId;
    if (onStage) protectedBots.add(onStage);
    for (const id of this.sendingIds().keys()) protectedBots.add(id);
    for (const id of this.liveTurns().keys()) protectedBots.add(id);
    for (const entry of this.outboxState()) protectedBots.add(entry.botId);
    for (let index = 0; index < this.messageCacheOrder.length;) {
      if (this.messageCacheOrder.length <= maxCachedMessageBots) {
        break;
      }
      const candidate = this.messageCacheOrder[index]!;
      if (protectedBots.has(candidate)) {
        index += 1;
        continue;
      }
      this.messageCacheOrder.splice(index, 1);
      this.store.clearKeyedOne('MESSAGES', candidate);
    }
  }

  @SkipIfCached('MESSAGES', (facade: BotsFacade) => facade.store)
  @Loading('MESSAGES', (facade: BotsFacade) => facade.store)
  private loadMessages(botId: string): void {
    this.writeMessages(botId, this.readMessages(botId));
  }
}

const retryIntervalMs = 5000;
const steerTimeoutMs = 8000;
const maxCachedMessageBots = 12;
const maxTrackedApprovalIds = 256;
const expiryRecheckGraceMs = 500;
const maxTimerMs = 2_147_483_647;

type LiveApprovalEntry = {
  readonly approval: Approval;
  readonly deliveryId: string;
  readonly ticket: number;
};

function isTerminalApprovalError(error: unknown): boolean {
  return (
    error instanceof GatewayRequestError &&
    (error.code === 'not_pending' ||
      error.code === 'expired' ||
      error.code === 'approval_not_found')
  );
}

function lostPayloadNotice(lost: readonly OutboxEntry[]): string {
  if (lost.length > 1) {
    return translate(
      '{0} waiting messages lost their image or file when the app reloaded, so they were not sent. Send them again.',
      lost.length,
    );
  }
  const [entry] = lost;
  const what =
    entry?.file === undefined ? translate('its image') : translate('its file {0}', entry.file);
  return translate(
    '"{0}" lost {1} when the app reloaded, so it was not sent. Send it again.',
    excerpt(entry?.content ?? ''),
    what,
  );
}

type Delivery = {
  readonly entry: OutboxEntry;
  readonly connectionId: string | null;
  readonly url: string;
  readonly queued: boolean;
  acknowledged: boolean;
  subscription: Subscription | null;
};

function gatewayErrors(error: unknown) {
  return error instanceof GatewayRequestError
    ? [{ code: error.code, message: error.message }]
    : defaultErrorNormalizer(error);
}

function isUnavailable(error: unknown): boolean {
  return error instanceof GatewayRequestError && error.code === 'unavailable';
}

const listRefreshDelayMs = 300;

function laterMessage(left: Bot, right: Bot): boolean {
  if (left.lastMessageAt === null) {
    return false;
  }
  if (right.lastMessageAt === null) {
    return true;
  }
  return Date.parse(left.lastMessageAt) > Date.parse(right.lastMessageAt);
}

function readRow(bot: Bot, saved: Bot): Bot {
  return {
    ...bot,
    unread: saved.unread,
    lastMessage: saved.lastMessage,
    lastMessageAt: saved.lastMessageAt,
  };
}

function connectionFailure(error: unknown): string {
  return error instanceof Error && error.message.length > 0 ? error.message : 'Gateway unavailable';
}

const emptyContext: BotContextView = {
  memory: 'No memory yet',
  skills: 'No skills',
  mcp: 'No MCP servers',
  browserPhase: 'closed',
  workspace: 'No workspace files',
  routines: [],
};

function excerpt(content: string): string {
  const chars = Array.from(content);
  return chars.length > 40 ? `${chars.slice(0, 40).join('')}…` : content;
}

function modelListFailure(failure: unknown): {
  readonly error: string | null;
  readonly signedOut?: boolean;
} {
  if (failure === undefined) {
    return { error: null };
  }
  const error = modelListError(failure);
  return failure instanceof GatewayRequestError && failure.code === agentSignedOutCode
    ? { error, signedOut: true }
    : { error };
}

function modelListError(error: unknown): string | null {
  if (error instanceof GatewayRequestError && error.code === 'models_unsupported') {
    return null;
  }
  return error instanceof Error ? error.message : translate('The model list could not be read');
}

function signInsFailure(error: unknown): string {
  if (error instanceof GatewayRequestError && error.code === 'not_found') {
    return translate(
      'The host gateway is older than this app and cannot sign in to accounts. Update the gateway on the host.',
    );
  }
  return translate(
    "Could not check this provider's accounts: {0}",
    error instanceof Error ? error.message : translate('the gateway did not answer'),
  );
}
