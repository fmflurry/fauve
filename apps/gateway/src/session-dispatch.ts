import { PassThrough } from 'node:stream';
import {
  acceptMessage,
  codeCommand,
  notifies,
  parseSendMessageRequest,
  stripHiddenText,
  sessionIntentMaxLength,
  sessionLine,
  sessionQuestionMaxLength,
  sessionTitleMaxLength,
  sessionsOpenMax,
  sessionsRunningMax,
  type Bot,
  type ChatMessage,
  type DeviceDescriptor,
  type MessageAttachment,
  type RouteChoice,
  type RouteDecider,
  type RouteMode,
  type RouteTarget,
  type ServerEvent,
  type SessionList,
  type Place,
  viewedBoard,
} from '@fauve/shared';
import type { BotTurns } from './bot-turns.js';
import { companionOf } from './companion.js';
import {
  agentSessionRotation,
  botProvider,
  briefQuestionEnabled,
  isPlainChat,
  ownerStoppedReason,
  promptReplacedReason,
  runChatTurn,
  type ChatTurnDeps,
  type ChatTurnInput,
  type SteerTurn,
  type TurnSession,
} from './chat-turn.js';
import { followUp, quickAnswer, quickCommand, unavailable } from './live-followup.js';
import { effectiveAgent } from './model-catalog.js';
import { mergeNotesAbove, routingArchive, routingHistory } from './orchestrator.js';
import { printable } from './printable.js';
import {
  cleanCard,
  entitiesOf,
  recallInstruction,
  sessionCardInstruction,
  siblingSessionsBlock,
} from './session-card.js';
import { agentSessionKeptMs, closeDue, evictable } from './session-prune.js';
import {
  applyRoutePolicy,
  isFollowUp,
  routeByRule,
  routeByTopic,
  routeContinuation,
  type RouteOutcome,
  type RouterAnswer,
} from './session-router.js';
import type { ArchiveEntry, SessionRow } from './session-store.js';
import type { BotStore } from './store.js';
import { questionCandidate, type QuestionClass } from './question-classifier.js';
import { redactOwnerMessage } from './owner-secrets.js';
import { standaloneGreeting, standaloneDefinition } from './small-talk.js';
import { sessionWarmKey } from './warm-agents.js';

type VoiceContext = Pick<
  ChatTurnInput,
  'interrupted' | 'voiceRemarks' | 'voiceUpdate' | 'voiceTask'
>;
type VoiceStream = PassThrough & { worker: boolean };
type CallDelivery = { stream?: VoiceStream; context: VoiceContext };
export type DispatchInput = VoiceContext & {
  readonly voiceCallId?: string;
  readonly followUpCallId?: string;
  readonly voiceCall?: boolean | 'worker';
  readonly botId: string;
  readonly content: string;
  readonly replyToId: string | null;
  readonly screenshotId: string | null;
  readonly attachments?: readonly MessageAttachment[];
  readonly requestId: string;
  readonly explicit: string | null;
  readonly sourceDeviceId?: string | null;
  readonly device?: DeviceDescriptor | null;
  readonly viewing?: Place | null;
};

export type DispatcherOptions = {
  readonly store: BotStore;
  readonly turns: BotTurns;
  readonly deps: () => ChatTurnDeps;
  readonly cancelled?: (message: ChatMessage) => void;
  readonly orchestrates?: (botId: string) => boolean;
  readonly prepareRouter?: (bot: Bot) => Promise<void>;
  readonly route?: (
    bot: Bot,
    input: {
      readonly sessions: readonly SessionRow[];
      readonly archive: readonly ArchiveEntry[];
      readonly message: ChatMessage;
      readonly startedAt: number;
      readonly classify?: boolean;
      readonly recent: readonly ChatMessage[];
    },
  ) => Promise<RouterAnswer | null>;
  readonly merge?: (
    bot: Bot,
    session: SessionRow,
    notes: readonly string[],
  ) => Promise<string | null>;
  readonly forgetWarm?: (key: string) => void;
  readonly attention?: (botId: string) => void;
  readonly maxRunning?: number;
  readonly steerTimeoutMs?: number;
  readonly log?: (line: string) => void;
};

type Queued = {
  readonly classification?: QuestionClass;
  readonly waited?: readonly ChatMessage[];
  readonly message: ChatMessage;
  readonly requestId: string;
  readonly voice?: VoiceContext;
};

type SideAnswer = { messageId: string; answer: Promise<ServerEvent[]> };

type Running = {
  readonly stop: AbortController;
  readonly requestId: string;
  steer: SteerTurn | null;
  redirect?: Queued;
  finished: Promise<void>;
  readonly queue: Queued[];
  readonly steered: Queued[];
};

export type PickResult = 'ok' | 'not_found' | 'unknown_session' | 'full';

const newChoiceTitle = 'New session';
const voiceCallTitle = 'Voice call';
const fullEvidence = 'full';
const movedEvidence = 'moved';

export function withSession(store: BotStore, botId: string, sessionId: string): BotStore {
  const tag = (message: ChatMessage): ChatMessage =>
    message.botId === botId && message.sessionId === undefined
      ? { ...message, sessionId }
      : message;
  const tagged = Object.create(store) as BotStore;
  tagged.appendMessage = (message, callId) => store.appendMessage(tag(message), callId);
  tagged.appendRequestMessage = (message, requestId, callId) =>
    store.appendRequestMessage(tag(message), requestId, callId);
  return tagged;
}

export class SessionDispatcher {
  private readonly questions = new Map<string, SideAnswer>();
  private readonly chains = new Map<string, Promise<unknown>>();
  private readonly running = new Map<string, Running>();
  private readonly waiting = new Map<string, (Queued & { readonly sessionId: string })[]>();

  constructor(private readonly options: DispatcherOptions) {}

  hasWork(): boolean {
    return (
      this.questions.size > 0 ||
      this.chains.size > 0 ||
      this.running.size > 0 ||
      [...this.waiting.values()].some((rows) => rows.length > 0)
    );
  }

  private prepare(bot: Bot) {
    void this.options
      .prepareRouter?.(bot)
      .catch(() => this.log(`router: bot=${bot.id} preparation failed`));
  }

  private get limit(): number {
    return (
      this.options.store.readSettings().sessionsRunningMax ??
      this.options.maxRunning ??
      sessionsRunningMax
    );
  }

  limitChanged(): void {
    for (const botId of new Set([...this.waiting.keys(), ...this.options.turns.working()])) {
      const bot = this.options.store.getBot(botId);
      if (bot) {
        this.drain(bot);
        this.options.store.touchSessions(botId);
      } else {
        this.waiting.delete(botId);
      }
    }
  }

  list(botId: string, prepare = false): SessionList {
    if (prepare && !this.chains.has(botId)) {
      const bot = this.options.store.getBot(botId);
      if (bot) {
        const firstQuestion =
          briefQuestionEnabled(bot, this.options.deps()) &&
          !this.options.store.golemShared(botId) &&
          !this.options.turns.has(botId);
        if (
          firstQuestion ||
          (this.options.orchestrates?.(botId) && this.options.store.hasSessions(botId))
        )
          this.prepare(bot);
        void this.prepareWorker(bot, firstQuestion);
      }
    }
    // Route history records the original decision. Only the live queues tell
    // reconnecting clients which messages are still waiting.
    const queued: NonNullable<SessionList['queued']> = [];
    const sessions = this.options.store.listSessions(botId).map(publicSession);
    const limit = this.limit;
    for (const { message } of this.waiting.get(botId) ?? [])
      queued.push({ messageId: message.id, reason: 'capacity', limit });
    let working = 0;
    for (const session of sessions) {
      const turn = this.running.get(session.id);
      if (!turn) continue;
      working++;
      for (const { message } of turn.queue) queued.push({ messageId: message.id, reason: 'busy' });
    }
    return {
      ...(working >= limit ? { atCapacity: limit } : {}),
      ...(queued.length ? { queued } : {}),
      sessions,
      choices: this.options.store.pendingChoices(botId),
    };
  }

  private async prepareWorker(bot: Bot, forQuestion = false): Promise<void> {
    if (this.options.turns.has(bot.id) || this.options.store.golemShared(bot.id)) return;
    try {
      const provider = botProvider(this.options.deps(), bot);
      if (typeof provider !== 'string') await provider.prepareWorker?.(bot.id, forQuestion);
    } catch {
      this.log('worker preparation failed for ' + bot.id);
    }
  }

  working(botId: string): number {
    return this.options.store
      .listOpenSessions(botId)
      .filter((session) => this.running.has(session.id)).length;
  }

  async *dispatch(input: DispatchInput): AsyncGenerator<ServerEvent> {
    const { store } = this.options;
    const deps = this.options.deps();
    const bot = store.getBot(input.botId);
    if (bot === null) {
      yield { type: 'chat.error', requestId: input.requestId, message: 'Agent not found' };
      return;
    }
    const fresh =
      (bot.templateId === 'coder' && input.explicit == null && codeCommand(input.content)) ||
      /^\/new\s+\S/.test(input.content.trim());
    const content = fresh ? input.content.trim().replace(/^\/new\s+/, '') : input.content;
    const parsed = parseSendMessageRequest({ content });
    if (!parsed.success) {
      const message =
        stripHiddenText(content).trim().length === 0 ? 'Message is empty' : 'Message is too long';
      yield { type: 'chat.error', requestId: input.requestId, message };
      return;
    }
    const known = store.getChatRequest(bot.id, input.requestId);
    if (known !== null) {
      yield* this.again(
        bot,
        input.requestId,
        known.messageId,
        parsed.data.content,
        fresh ? 'new' : input.explicit,
      );
      return;
    }
    const startedAt = performance.now();
    const message = store.appendRequestMessage(
      {
        id: deps.ids(),
        botId: bot.id,
        role: 'user',
        ...(input.voiceCall || input.voiceCallId ? { spoken: true as const } : {}),
        content: parsed.data.content,
        createdAt: deps.clock().toISOString(),
        sourceDeviceId: input.sourceDeviceId ?? null,
        screenshotId: input.screenshotId,
        replyToId: input.replyToId,
        boardId: viewedBoard(input.viewing),
        ...(input.attachments !== undefined && input.attachments.length > 0
          ? { attachments: [...input.attachments] }
          : {}),
        ...(input.device ? { device: input.device } : {}),
      },
      input.requestId,
      input.voiceCallId ?? input.followUpCallId,
    );
    deps.stage?.look(message.id, input.viewing ?? null);
    yield { type: 'chat.ack', requestId: input.requestId, userMessage: message };
    const explicit = fresh ? 'new' : input.explicit;
    // A voice caller follows its worker on this request. Release the routing lock
    // before waiting so the owner can still steer or stop the running session.
    const speech = input.voiceCall
      ? Object.assign(new PassThrough({ objectMode: true }), {
          worker: input.voiceCall === 'worker',
        })
      : undefined;
    const delivery: CallDelivery | undefined =
      speech || input.followUpCallId
        ? {
            stream: speech,
            context: {
              voiceRemarks: input.voiceRemarks,
              voiceUpdate: input.voiceUpdate,
              voiceTask: input.voiceTask,
              interrupted: input.interrupted,
            },
          }
        : undefined;
    try {
      const events = await this.dispatchRoute(
        bot,
        message,
        input.requestId,
        explicit,
        delivery,
        startedAt,
      );
      if (
        !message.spoken &&
        !(briefQuestionEnabled(bot, deps)
          ? questionCandidate(message)
          : standaloneGreeting(message) || standaloneDefinition(message)) &&
        events.some((event) => event.type === 'chat.routed' || event.type === 'chat.route_choice')
      ) {
        this.prepare(bot);
      }
      yield* events;
      if (
        speech &&
        events.some((e) => e.type === 'chat.routed' && (e.mode === 'new' || e.mode === 'resumed'))
      ) {
        yield* speech as AsyncIterable<ServerEvent>;
      }
    } finally {
      speech?.destroy();
    }
  }

  private async *again(
    bot: Bot,
    requestId: string,
    messageId: string,
    content: string,
    explicit: string | null,
  ): AsyncGenerator<ServerEvent> {
    const { store } = this.options;
    const user = store.getMessage(bot.id, messageId);
    if (user === null) {
      yield { type: 'chat.error', requestId, message: 'That message was deleted' };
      return;
    }
    if (user.content !== content) {
      yield { type: 'chat.error', requestId, message: 'This requestId belongs to another message' };
      return;
    }
    yield { type: 'chat.ack', requestId, userMessage: user };
    // A prior send may have assigned a session but still be waiting for
    // steering to settle. Read the recorded mode inside the routing lock.
    yield* await this.dispatchRoute(bot, user, requestId, explicit);
  }

  private decided(bot: Bot, user: ChatMessage, requestId: string): ServerEvent[] | null {
    const { store } = this.options;
    const route = store.routeOf(user.id);
    if (route === null && user.sessionId === undefined) {
      return null;
    }
    if (route !== null && route.mode === 'asked' && user.sessionId === undefined) {
      return route.choices !== undefined && route.choices.length > 0
        ? [{ type: 'chat.route_choice', requestId, messageId: user.id, choices: route.choices }]
        : [];
    }
    const at = user.sessionId ?? route?.sessionId ?? null;
    const session = at === null ? null : store.getSession(at);
    const events: ServerEvent[] = [
      {
        type: 'chat.routed',
        requestId,
        sessionId: session?.id ?? null,
        title: session?.title ?? '',
        mode: route === null || route.mode === 'asked' ? 'resumed' : route.mode,
        by: route?.by ?? 'rule',
      },
    ];
    const replyId = store.getChatRequest(bot.id, requestId)?.replyId ?? null;
    const reply = replyId === null ? null : store.getMessage(bot.id, replyId);
    if (reply !== null) {
      events.push({ type: 'chat.done', requestId, assistantMessage: reply });
    }
    return events;
  }

  async pick(botId: string, messageId: string, to: RouteTarget | null): Promise<PickResult> {
    const { store } = this.options;
    return this.serial(botId, async (): Promise<PickResult> => {
      const bot = store.getBot(botId);
      const message = bot === null ? null : store.getMessage(botId, messageId);
      if (
        bot === null ||
        message === null ||
        message.role !== 'user' ||
        !isPlainChat(message.content, botId)
      ) {
        return 'not_found';
      }
      if (to === null) {
        const pending = store.requestOfMessage(botId, messageId);
        if (
          message.sessionId !== undefined ||
          store.routeOf(messageId)?.mode !== 'asked' ||
          !store.deleteBotMessage(botId, messageId)
        )
          return 'not_found';
        if (pending) store.finishChatRequest(botId, pending, null);
        this.options.cancelled?.(message);
        store.touchSessions(botId);
        return 'ok';
      }
      const target = to === 'new' ? null : store.getSession(to);
      if (to !== 'new' && (target === null || target.botId !== botId || target.kind !== 'worker')) {
        return 'unknown_session';
      }
      const requestId = store.requestOfMessage(botId, messageId) ?? this.options.deps().ids();
      const route = store.routeOf(messageId);
      const from = message.sessionId ?? null;
      const opened =
        route !== null &&
        (route.correctedTo === null
          ? route.mode === 'new' && route.sessionId === from
          : route.correctedTo === 'new');
      if (from !== null && (from === to || (to === 'new' && opened))) {
        return 'ok';
      }
      if ((to === 'new' || target?.state === 'closed') && !this.hasRoom(botId)) {
        return 'full';
      }
      if (from !== null) {
        await this.retract(bot, from, message, requestId, opened);
        store.correctRoute(messageId, to);
      }
      const current = store.getMessage(botId, messageId);
      if (current === null) {
        return 'not_found';
      }
      const evidence = from === null ? 'picked' : movedEvidence;
      const outcome: RouteOutcome =
        target === null
          ? { kind: 'new', title: null, intent: null, evidence }
          : {
              kind: target.state === 'closed' ? 'reopen' : 'session',
              sessionId: target.id,
              evidence,
            };
      await this.apply(bot, current, requestId, outcome, 'owner', '');
      return 'ok';
    });
  }

  private async retract(
    bot: Bot,
    sessionId: string,
    message: ChatMessage,
    requestId: string,
    opened: boolean,
  ): Promise<void> {
    const { store } = this.options;
    const waiting = this.waiting.get(bot.id);
    if (waiting !== undefined) {
      this.waiting.set(
        bot.id,
        waiting.filter((entry) => entry.message.id !== message.id),
      );
    }
    const running = this.running.get(sessionId);
    if (running === undefined) {
      return;
    }
    const queuedAt = running.queue.findIndex((entry) => entry.message.id === message.id);
    if (queuedAt !== -1) {
      running.queue.splice(queuedAt, 1);
      return;
    }
    if (running.requestId === requestId) {
      running.stop.abort(ownerStoppedReason);
      running.queue.unshift(...running.steered.splice(0));
      if (opened && running.queue.length === 0) {
        store.closeSession(sessionId, this.options.deps().clock().toISOString());
      }
      return;
    }
    const steeredAt = running.steered.findIndex((entry) => entry.message.id === message.id);
    if (steeredAt !== -1) {
      running.steered.splice(steeredAt, 1);
    }
    await this.steerInto(running, {
      content: `Ignore my message "${sessionLine(message.content, 120)}": it was meant for another task.`,
      replyToId: null,
      requestId: this.options.deps().ids(),
      sourceDeviceId: message.sourceDeviceId,
      unstored: true,
    });
  }

  private serial<T>(botId: string, work: () => Promise<T>): Promise<T> {
    const previous = this.chains.get(botId) ?? Promise.resolve();
    const next = previous.then(work, work);
    const settled = next.then(
      () => undefined,
      () => undefined,
    );
    this.chains.set(botId, settled);
    void settled.then(() => {
      if (this.chains.get(botId) === settled) {
        this.chains.delete(botId);
      }
    });
    return next;
  }

  // Reserve the answer under the routing lock, but release it before the
  // model runs. Retries of the same request join the original answer.
  private async dispatchRoute(
    bot: Bot,
    message: ChatMessage,
    requestId: string,
    explicit: string | null,
    speech?: CallDelivery,
    startedAt = performance.now(),
  ): Promise<ServerEvent[]> {
    const result = await this.serial(bot.id, () =>
      this.route(bot, message, requestId, explicit, speech, startedAt),
    );
    return Array.isArray(result) ? result : result.answer;
  }

  private ask(bot: Bot, message: ChatMessage, requestId: string, session?: SessionRow): SideAnswer {
    const pending = this.questions.get(bot.id);
    const turn = session && this.options.turns.list(bot.id).find((t) => t.sessionId === session.id);
    const queued =
      this.list(bot.id).queued?.some((row) => row.messageId === message.replyToId) ?? false;
    const result = pending
      ? Promise.resolve('Quick Ask is busy. Try /btw again in a moment.')
      : quickAnswer(this.options.deps(), bot, message, session, turn, queued).catch(
          () => unavailable,
        );
    const answer = result
      .then((text) => {
        if (!this.options.store.getMessage(bot.id, message.id)) return [];
        return this.apply(
          bot,
          message,
          requestId,
          { kind: 'self', text },
          'rule',
          '',
          undefined,
          'quick',
        );
      })
      .finally(() => {
        if (!pending) this.questions.delete(bot.id);
      });
    const side = { messageId: message.id, answer };
    if (!pending) this.questions.set(bot.id, side);
    return side;
  }

  private async route(
    bot: Bot,
    message: ChatMessage,
    requestId: string,
    explicit: string | null,
    speech?: CallDelivery,
    startedAt = performance.now(),
  ): Promise<ServerEvent[] | SideAnswer> {
    const { store } = this.options;
    const pending = this.questions.get(bot.id);
    if (pending?.messageId === message.id) return pending;
    const stored = store.getMessage(bot.id, message.id);
    const known = stored === null ? [] : this.decided(bot, stored, requestId);
    if (known !== null) {
      return known;
    }
    const now = this.options.deps().clock();
    this.prune(now);
    const open = store.listOpenSessions(bot.id);
    const own = (id: string | null | undefined): SessionRow | null => {
      const session = id === null || id === undefined ? null : store.getSession(id);
      return session !== null && session.botId === bot.id && session.kind === 'worker'
        ? session
        : null;
    };
    const replied =
      message.replyToId === null || message.replyToId === undefined
        ? null
        : store.getMessage(bot.id, message.replyToId);
    // Written follow-ups carry the same scoped call ID without a spoken flag.
    const callSession = store.voiceSession(message.id);
    const voiceSession = own(callSession);
    const replySession = own(replied?.sessionId);
    const selected = explicit === 'new' ? 'new' : own(explicit);
    const active = open.filter((row) => this.running.has(row.id));
    const newest = () =>
      own(routingHistory(store, message, now).findLast((row) => row.role === 'user')?.sessionId);
    if (!speech && quickCommand.test(message.content.trim())) {
      const context = message.replyToId ? replySession : explicit ? own(explicit) : newest();
      return this.ask(bot, message, requestId, context ?? undefined);
    }
    const plain =
      !speech &&
      callSession === undefined &&
      !message.screenshotId &&
      !message.attachments?.length &&
      !message.content.trimStart().startsWith('/');
    const cue = plain && active.length ? followUp(message.content) : null;
    if (callSession !== undefined && !selected && !replySession && !voiceSession) {
      return this.apply(
        bot,
        message,
        requestId,
        { kind: 'new', title: null, intent: null, evidence: 'voice' },
        'rule',
        '',
        speech,
      );
    }
    const rule = routeByRule({
      content: message.content,
      replySession,
      voiceSession,
      explicit: selected,
      sessions: open,
      now,
    });
    // A shared issue number identifies a subject, not necessarily a job.
    // Let the router decide whether the new request needs the running worker.
    const sharedSubject =
      plain &&
      rule?.to === 'session' &&
      rule.evidence.startsWith('entity:') &&
      this.running.has(rule.session.id) &&
      cue !== 'correction' &&
      cue !== 'dependency';
    if (rule !== null && !sharedSubject) {
      const outcome: RouteOutcome =
        rule.to === 'new'
          ? { kind: 'new', title: null, intent: null, evidence: rule.evidence }
          : {
              kind: rule.session.state === 'closed' ? 'reopen' : 'session',
              sessionId: rule.session.id,
              evidence: cue === 'dependency' || cue === 'correction' ? cue : rule.evidence,
            };
      return this.apply(bot, message, requestId, outcome, 'rule', '', speech);
    }
    if (
      plain &&
      active.length === 1 &&
      active[0] &&
      (cue === 'correction' || cue === 'dependency')
    ) {
      return this.apply(
        bot,
        message,
        requestId,
        { kind: 'session', sessionId: active[0].id, evidence: cue },
        'rule',
        '',
      );
    }
    const archive = routingArchive(store, message, now);
    const semantic = briefQuestionEnabled(bot, this.options.deps());
    const independent =
      !explicit &&
      !speech &&
      !store.golemShared(bot.id) &&
      open.every((row) => row.state === 'idle' && row.done && !row.openQuestion) &&
      ![...open, ...archive].some(
        (row) => row.title.trim().toLowerCase() === message.content.trim().toLowerCase(),
      ) &&
      open.length < sessionsOpenMax;
    const classify =
      semantic &&
      independent &&
      questionCandidate(message) &&
      (bot.templateId !== 'coder' || store.readSettings().companionId === bot.id) &&
      redactOwnerMessage(store, bot.id, message.content) === message.content;
    if (!classify && open.length === 0 && archive.length === 0) {
      return this.apply(
        bot,
        message,
        requestId,
        { kind: 'new', title: null, intent: null, evidence: 'empty' },
        'rule',
        '',
        speech,
      );
    }
    const topic = routeByTopic(message.content, open, archive);
    if (topic) return this.apply(bot, message, requestId, topic, 'rule', '', speech);
    const recent = routingHistory(store, message, now);
    if (!semantic) {
      const continuation = routeContinuation(message.content, open, recent, now);
      if (continuation)
        return this.apply(bot, message, requestId, continuation, 'rule', '', speech);
      if (
        independent &&
        bot.templateId !== 'coder' &&
        (standaloneGreeting(message) || standaloneDefinition(message))
      ) {
        return this.apply(
          bot,
          message,
          requestId,
          {
            kind: 'new',
            title: null,
            intent: null,
            evidence: standaloneGreeting(message) ? 'greeting' : 'definition',
          },
          'rule',
          '',
        );
      }
    }
    let answer: RouterAnswer | null = null;
    if (this.options.route !== undefined) {
      try {
        const decision = this.options.route(bot, {
          sessions: open,
          archive,
          message,
          startedAt,
          classify,
          recent,
        });
        // Give the router priority over the speculative blank session in a small pool.
        if (!message.spoken) void this.prepareWorker(bot, classify);
        answer = await decision;
      } catch (error) {
        this.log(`router: bot=${bot.id} threw: ${printable(String(error))}`);
      }
    }
    let outcome = applyRoutePolicy(
      answer,
      store.listOpenSessions(bot.id),
      message.content,
      archive,
      recent,
      now,
      classify,
    );
    if (!speech && active.length) {
      const atCapacity = this.working(bot.id) >= this.limit;
      const target =
        outcome.kind === 'session'
          ? own(outcome.sessionId)
          : outcome.kind === 'new' &&
              (atCapacity || (outcome.evidence === 'unmatched' && (cue || active.length === 1)))
            ? active.length === 1
              ? active[0]
              : newest()
            : null;
      if (
        target &&
        this.running.has(target.id) &&
        (outcome.kind === 'session' || outcome.kind === 'new')
      ) {
        const evidence = outcome.evidence;
        const intent = isFollowUp(evidence) ? evidence : cue;
        if (!atCapacity && (evidence === 'parallel' || (sharedSubject && intent === 'parallel'))) {
          outcome = { kind: 'new', title: null, intent: null, evidence: 'parallel' };
        } else {
          outcome = { kind: 'session', sessionId: target.id, evidence: intent ?? evidence };
        }
      }
    }
    this.log(
      `router: bot=${bot.id} decision=${outcome.kind} reason=${outcome.kind === 'self' ? 'self' : outcome.evidence.split(':')[0]}`,
    );
    const ack = answer?.kind === 'ask' && outcome.kind !== 'ask' ? '' : (answer?.ack ?? '');
    return this.apply(bot, message, requestId, outcome, 'orchestrator', ack, speech);
  }

  private async apply(
    bot: Bot,
    message: ChatMessage,
    requestId: string,
    outcome: RouteOutcome,
    by: RouteDecider,
    ack: string,
    speech?: CallDelivery,
    interaction?: 'quick',
  ): Promise<ServerEvent[]> {
    const { store } = this.options;
    const deps = this.options.deps();
    const nowIso = deps.clock().toISOString();
    const said = ack.length > 0 ? { ack } : {};
    if (outcome.kind === 'self') {
      const quick = interaction === 'quick';
      const reply = store.appendMessage({
        id: deps.ids(),
        botId: bot.id,
        role: 'assistant',
        content: outcome.text,
        boardId: message.boardId,
        ...(quick ? { replyToId: message.id } : {}),
        createdAt: nowIso,
        sourceDeviceId: null,
        screenshotId: null,
      });
      store.finishChatRequest(bot.id, requestId, reply.id);
      store.recordRoute(
        {
          id: deps.ids(),
          botId: bot.id,
          messageId: message.id,
          sessionId: null,
          mode: 'answered',
          by,
          evidence: quick ? 'quick' : 'self',
        },
        nowIso,
      );
      return [
        { type: 'chat.routed', requestId, sessionId: null, title: '', mode: 'answered', by },
        { type: 'chat.done', requestId, assistantMessage: reply },
      ];
    }
    if (outcome.kind === 'ask') {
      const choices: RouteChoice['choices'] = [
        ...outcome.sessionIds.flatMap((id) => {
          const session = store.getSession(id);
          return session === null ? [] : [{ to: session.id, title: session.title }];
        }),
        ...(outcome.evidence === fullEvidence
          ? []
          : [{ to: 'new' as const, title: newChoiceTitle }]),
      ];
      store.recordRoute(
        {
          id: deps.ids(),
          botId: bot.id,
          messageId: message.id,
          sessionId: null,
          mode: 'asked',
          by,
          evidence: outcome.evidence,
          choices,
        },
        nowIso,
      );
      return [{ type: 'chat.route_choice', requestId, messageId: message.id, choices, ...said }];
    }
    let session: SessionRow | null;
    let opened = false;
    const full = (): Promise<ServerEvent[]> =>
      this.apply(
        bot,
        message,
        requestId,
        {
          kind: 'ask',
          sessionIds: store
            .listOpenSessions(bot.id)
            .slice(0, sessionsOpenMax)
            .map((row) => row.id),
          evidence: fullEvidence,
        },
        by,
        '',
      );
    if (outcome.kind === 'new') {
      if (!this.hasRoom(bot.id)) {
        return full();
      }
      session = store.openSession(
        {
          id: deps.ids(),
          botId: bot.id,
          kind: 'worker',
          title:
            outcome.title ??
            (message.spoken ? voiceCallTitle : sessionLine(message.content, sessionTitleMaxLength)),
          intent: outcome.intent ?? sessionLine(message.content, sessionIntentMaxLength),
          ...this.adopted(bot, deps),
        },
        nowIso,
      );
      opened = true;
    } else {
      session = store.getSession(outcome.sessionId);
      if (session !== null && session.state === 'closed') {
        if (!this.hasRoom(bot.id)) {
          return full();
        }
        store.reopenSession(session.id, nowIso);
        session = store.getSession(session.id);
      }
    }
    if (session === null) {
      return this.apply(
        bot,
        message,
        requestId,
        { kind: 'ask', sessionIds: [], evidence: 'invalid' },
        by,
        '',
      );
    }
    const mode = await this.deliver(
      bot,
      session,
      message,
      requestId,
      opened,
      ack,
      !!message.spoken &&
        ['topic', 'match', 'continuation', 'dependency'].includes(outcome.evidence),
      speech,
      outcome.kind === 'new' ? outcome.classification : undefined,
    );
    if (outcome.evidence !== movedEvidence) {
      store.recordRoute(
        {
          id: deps.ids(),
          botId: bot.id,
          messageId: message.id,
          sessionId: session.id,
          mode,
          by,
          evidence: outcome.evidence,
        },
        nowIso,
      );
    }
    return [
      {
        type: 'chat.routed',
        requestId,
        sessionId: session.id,
        title: session.title,
        mode,
        by,
        ...said,
      },
    ];
  }

  private adopted(
    bot: Bot,
    deps: ChatTurnDeps,
  ): {
    adopt?: {
      agent: string | null;
      generation: number;
      session: NonNullable<ReturnType<BotStore['getAgentSession']>>;
    };
  } {
    const { store } = this.options;
    if (store.hasSessions(bot.id)) {
      return {};
    }
    const agent = effectiveAgent(bot, deps.defaultAgent);
    const legacy = store.getAgentSession(bot.id, agent);
    if (legacy === null || agentSessionRotation(legacy, deps.clock()) !== null) {
      return {};
    }
    return { adopt: { agent, generation: store.agentGeneration(bot.id) ?? 0, session: legacy } };
  }

  private async deliver(
    bot: Bot,
    session: SessionRow,
    message: ChatMessage,
    requestId: string,
    opened: boolean,
    ack: string,
    waitForVoice: boolean,
    speech?: CallDelivery,
    classification?: QuestionClass,
  ): Promise<RouteMode> {
    const { store } = this.options;
    const nowIso = this.options.deps().clock().toISOString();
    store.setMessageSession(message.id, session.id);
    store.ownerWrote(session.id, message.content, nowIso);
    store.addSessionEntities(session.id, entitiesOf(message.content));
    const tagged = { ...message, sessionId: session.id };
    // The response stream closes before a queued request runs.
    const queued = {
      message: tagged,
      classification,
      requestId,
      voice: speech?.context,
    };
    const running = this.running.get(session.id);
    const textOnly = !message.screenshotId && !message.attachments?.length;
    if (running && textOnly && !waitForVoice) {
      const taken = await this.steerInto(running, {
        content: message.content,
        replyToId: message.replyToId ?? null,
        requestId,
        sourceDeviceId: message.sourceDeviceId,
        stored: tagged,
        correction: !message.spoken,
      });
      if (taken) {
        this.options.turns.followBoard(bot.id, running.stop, tagged.boardId, tagged.content);
        running.steered.push({ message: tagged, requestId });
        return 'steered';
      }
    }
    if (running?.stop.signal.aborted) await running.finished;
    const current = this.running.get(session.id);
    if (current && !message.spoken) {
      // Text injection cannot carry files. Replace the prompt in the same slot
      // when we need the full payload or the worker cannot take a live change.
      current.redirect = queued;
      current.stop.abort(promptReplacedReason);
      await current.finished;
      return 'steered';
    }
    if (current !== undefined) {
      current.queue.push(queued);
      store.touchSessions(bot.id);
      return 'queued';
    }
    if (this.working(bot.id) >= this.limit) {
      this.waitForSlot(bot.id, session.id, [queued]);
      return 'queued';
    }
    this.start(bot, session, queued, [], ack, speech?.stream);
    return opened ? 'new' : 'resumed';
  }

  private async steerInto(running: Running, message: Parameters<SteerTurn>[0]): Promise<boolean> {
    const steer = running.steer;
    if (steer === null) {
      return false;
    }
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), this.options.steerTimeoutMs ?? 5_000);
    try {
      return (await steer({ ...message, signal: stop.signal })) !== null;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  private turnSession(bot: Bot, session: SessionRow, redirected: boolean): TurnSession {
    const { store } = this.options;
    return {
      id: session.id,
      botId: bot.id,
      warmKey: sessionWarmKey(bot.id, session.id),
      stored: (agent, generation) => store.sessionAgent(session.id, agent, generation),
      save: (agent, generation, ended) =>
        store.saveSessionAgent(session.id, agent, generation, ended),
      clear: () => store.clearSessionAgent(session.id),
      context: ({ recall }) =>
        [
          sessionCardInstruction(store.getSession(session.id) ?? session),
          redirected
            ? 'A new message interrupted this task. Address it now and continue the unfinished work unless the owner changed or stopped it. Check what already happened. Do not repeat completed actions.'
            : '',
          siblingSessionsBlock(
            store
              .listOpenSessions(bot.id)
              .filter((other) => other.id !== session.id && this.running.has(other.id)),
          ),
          recall ? recallInstruction : '',
        ]
          .filter((part) => part.length > 0)
          .join('\n\n'),
      finish: (card, reply, question) => {
        const parsed = cleanCard(card, reply);
        const clean = question
          ? { ...parsed, question: sessionLine(question, sessionQuestionMaxLength), done: false }
          : parsed;
        const nowIso = this.options.deps().clock().toISOString();
        store.updateSessionCard(session.id, clean, nowIso);
        const state = clean.question === null ? 'idle' : 'waiting';
        store.setSessionState(session.id, state, nowIso);
        return state;
      },
    };
  }

  private start(
    bot: Bot,
    session: SessionRow,
    first: Queued,
    also: readonly string[],
    status: string,
    speech?: VoiceStream,
    interrupted?: Running,
  ): void {
    const { store, turns } = this.options;
    const base = this.options.deps();
    const stop = new AbortController();
    const entry: Running = {
      stop,
      requestId: first.requestId,
      steer: null,
      queue: interrupted?.queue ?? [],
      steered: [],
      finished: Promise.resolve(),
    };
    this.running.set(session.id, entry);
    store.setSessionState(session.id, 'running', base.clock().toISOString());
    const { message } = first;
    const voiceSession = session.title.toLowerCase() === voiceCallTitle.toLowerCase();
    const label = message.boardId && !voiceSession ? message.content : session.title;
    const companion = !message.spoken && companionOf(store)?.id === bot.id;
    const leave = turns.join(bot.id, stop, {
      kind: 'chat',
      receipts: companion
        ? [...(first.waited ?? []), message]
            .filter((row) => row.boardId === message.boardId)
            .reduce(acceptMessage, [])
        : undefined,
      label:
        !message.spoken && voiceSession
          ? sessionLine(redactOwnerMessage(store, bot.id, message.content), sessionTitleMaxLength)
          : label,
      sessionId: session.id,
      boardId: message.boardId,
      status: status.length > 0 ? status : 'Starting',
    });
    const deps: ChatTurnDeps = {
      ...base,
      store: withSession(base.store, bot.id, session.id),
      session: {
        ...this.turnSession(bot, session, !!interrupted),
        classification: first.classification,
      },
      pushReply: true,
      steerable: (target, steer) => {
        if (target !== bot.id) {
          return base.steerable?.(target, steer) ?? (() => undefined);
        }
        entry.steer = steer;
        return () => {
          if (entry.steer === steer) {
            entry.steer = null;
          }
        };
      },
    };
    entry.finished = (async () => {
      let replyId: string | null = null;
      let notify: boolean | undefined;
      try {
        for await (const event of runChatTurn(
          deps,
          {
            botId: bot.id,
            content: message.content,
            replyToId: message.replyToId ?? null,
            screenshotId: message.screenshotId,
            requestId: first.requestId,
            preview: (text) => turns.setPreview(bot.id, stop, text),
            ...first.voice,
            voiceCall:
              speech?.worker || (!speech && message.spoken) ? 'worker' : speech !== undefined,
            sourceDeviceId: message.sourceDeviceId,
            waited: first.waited,
            signal: stop.signal,
            durable: true,
          },
          message,
        )) {
          if (entry.redirect) continue;
          if (companion) turns.receive(bot.id, stop, event);
          if (speech && !speech.destroyed && event.type !== 'chat.ack') speech.write(event);
          if (event.type === 'chat.status') {
            turns.setStatus(bot.id, stop, event.status);
          } else if (event.type === 'approval.required') {
            this.options.attention?.(bot.id);
            const asking = store.getBot(event.approval.botId);
            if (
              (!speech || speech.destroyed) &&
              asking &&
              notifies(asking.notificationLevel, { kind: 'attention' })
            ) {
              turns.requestApproval(asking.id, event.approval.id);
            }
          } else if (event.type === 'chat.done') {
            replyId = event.assistantMessage.id;
            notify = event.notify;
          } else if (event.type === 'chat.error' && store.getBot(bot.id) !== null) {
            deps.store.appendMessage({
              id: base.ids(),
              botId: bot.id,
              role: 'assistant',
              content: event.message,
              boardId: (entry.steered.at(-1)?.message ?? message).boardId,
              createdAt: base.clock().toISOString(),
              sourceDeviceId: null,
              screenshotId: null,
            });
          }
        }
      } catch (error) {
        this.log(`session ${session.id}: its turn failed: ${printable(String(error))}`);
      } finally {
        speech?.end();
        leave(
          replyId === null
            ? undefined
            : {
                messageId: replyId,
                notify: notify ?? store.getBot(bot.id)?.notificationLevel === 'full',
              },
        );
        this.running.delete(session.id);
        const redirect = entry.redirect;
        const live = redirect && store.getBot(bot.id);
        const target = redirect && store.getSession(session.id);
        if (redirect && live && target) {
          const prior = [first, ...entry.steered];
          const waited = [...(first.waited ?? []), ...prior.map((row) => row.message)];
          this.start(
            live,
            target,
            { ...redirect, waited },
            [...also, ...prior.map((row) => row.requestId)],
            '',
            undefined,
            entry,
          );
        } else {
          this.ended(bot.id, session.id, entry.queue, also, replyId);
        }
        // The card may already have changed to idle while the turn still held its slot.
        store.touchSessions(bot.id);
      }
    })();
  }

  private ended(
    botId: string,
    sessionId: string,
    queue: readonly Queued[],
    also: readonly string[],
    replyId: string | null,
  ): void {
    const { store } = this.options;
    for (const requestId of also) {
      store.finishChatRequest(botId, requestId, replyId);
    }
    const bot = store.getBot(botId);
    const session = store.getSession(sessionId);
    if (bot === null) {
      this.waiting.delete(botId);
      return;
    }
    if (session !== null && session.state === 'running') {
      store.setSessionState(
        sessionId,
        session.openQuestion === null ? 'idle' : 'waiting',
        this.options.deps().clock().toISOString(),
      );
    }
    const last = queue.at(-1);
    if (last !== undefined && session !== null) {
      // A lower limit never interrupts a live turn. Its follow-ups must wait
      // for a free slot just like messages sent after the settings change.
      if (this.working(botId) >= this.limit) {
        this.waitForSlot(botId, sessionId, queue);
        return;
      }
      if (session.state === 'closed') {
        store.reopenSession(sessionId, this.options.deps().clock().toISOString());
      }
      this.start(
        bot,
        store.getSession(sessionId) ?? session,
        { ...last, waited: queue.slice(0, -1).map((entry) => entry.message) },
        queue.slice(0, -1).map((entry) => entry.requestId),
        '',
      );
      return;
    }
    this.drain(bot);
  }

  private waitForSlot(botId: string, sessionId: string, entries: readonly Queued[]): void {
    const waiting = this.waiting.get(botId) ?? [];
    for (const entry of entries) waiting.push({ ...entry, sessionId });
    this.waiting.set(botId, waiting);
    this.options.store.touchSessions(botId);
  }

  private drain(bot: Bot): void {
    const { store } = this.options;
    const waiting = this.waiting.get(bot.id) ?? [];
    while (waiting.length > 0 && this.working(bot.id) < this.limit) {
      const next = waiting.shift();
      if (next === undefined) {
        break;
      }
      const running = this.running.get(next.sessionId);
      if (running !== undefined) {
        running.queue.push(next);
        continue;
      }
      const session = store.getSession(next.sessionId);
      if (session === null) {
        store.finishChatRequest(bot.id, next.requestId, null);
        continue;
      }
      if (session.state === 'closed') {
        store.reopenSession(session.id, this.options.deps().clock().toISOString());
      }
      this.start(bot, session, next, [], '');
      // Later messages for this session now wait for its turn, not capacity.
      const turn = this.running.get(next.sessionId);
      if (turn) {
        for (let i = 0; i < waiting.length;) {
          if (waiting[i]?.sessionId === next.sessionId) turn.queue.push(...waiting.splice(i, 1));
          else i++;
        }
      }
    }
    if (waiting.length === 0) {
      this.waiting.delete(bot.id);
    }
  }

  private busy(sessionId: string): boolean {
    return (
      this.running.has(sessionId) ||
      [...this.waiting.values()].some((entries) =>
        entries.some((entry) => entry.sessionId === sessionId),
      )
    );
  }

  private makeRoom(botId: string): void {
    const { store } = this.options;
    const victim = evictable(store.listOpenSessions(botId), (id) => this.busy(id));
    if (victim !== null) {
      this.close(victim, this.options.deps().clock());
    }
  }

  private hasRoom(botId: string): boolean {
    this.makeRoom(botId);
    return this.options.store.listOpenSessions(botId).length < sessionsOpenMax;
  }

  private close(session: SessionRow, now: Date): boolean {
    const { store } = this.options;
    if (this.busy(session.id) || !store.closeSession(session.id, now.toISOString())) {
      return false;
    }
    this.options.forgetWarm?.(sessionWarmKey(session.botId, session.id));
    const notes = store.sessionNotes(session.id);
    const bot = store.getBot(session.botId);
    if (this.options.merge !== undefined && bot !== null && notes.length > mergeNotesAbove) {
      void this.options
        .merge(bot, session, notes)
        .then((digest) => {
          if (digest !== null && store.getSession(session.id)?.state === 'closed') {
            store.setSessionDigest(session.id, digest);
          }
        })
        .catch(() => undefined);
    }
    this.log(`session closed: bot=${session.botId} session=${session.id} notes=${notes.length}`);
    return true;
  }

  closeByOwner(botId: string, sessionId: string): boolean {
    const session = this.options.store.getSession(sessionId);
    return session !== null && session.botId === botId
      ? this.close(session, this.options.deps().clock())
      : false;
  }

  reopenByOwner(botId: string, sessionId: string): boolean {
    const { store } = this.options;
    const session = store.getSession(sessionId);
    if (
      session === null ||
      session.botId !== botId ||
      session.state !== 'closed' ||
      !this.hasRoom(botId)
    ) {
      return false;
    }
    store.reopenSession(sessionId, this.options.deps().clock().toISOString());
    return true;
  }

  prune(now: Date = this.options.deps().clock()): number {
    const { store } = this.options;
    let closed = 0;
    for (const session of store.listAllOpenSessions()) {
      if (this.busy(session.id)) {
        continue;
      }
      if (session.state === 'running') {
        store.setSessionState(
          session.id,
          session.openQuestion === null ? 'idle' : 'waiting',
          session.lastActivityAt,
        );
        continue;
      }
      if (closeDue(session, now) !== null && this.close(session, now)) {
        closed += 1;
      }
    }
    store.dropOldAgentSessions(new Date(now.getTime() - agentSessionKeptMs).toISOString());
    return closed;
  }

  owns(botId: string, messageId: string): boolean {
    const { store } = this.options;
    const message = store.getMessage(botId, messageId);
    return (
      message !== null &&
      (message.sessionId !== undefined ||
        store.routeOf(messageId) !== null ||
        quickCommand.test(message.content.trim()) ||
        (this.options.orchestrates?.(botId) === true && isPlainChat(message.content, botId)))
    );
  }

  async resume(now: Date): Promise<number> {
    const { store } = this.options;
    this.prune(now);
    const since = new Date(now.getTime() - 86_400_000).toISOString();
    const bySession = new Map<string, Queued[]>();
    const unrouted: { readonly bot: Bot; readonly entry: Queued }[] = [];
    let started = 0;
    for (const request of store.listUnfinishedChatRequests(since)) {
      const message = store.getMessage(request.botId, request.messageId);
      if (message === null || !this.owns(request.botId, request.messageId)) {
        continue;
      }
      if (message.sessionId === undefined) {
        const bot = store.routeOf(message.id) === null ? store.getBot(request.botId) : null;
        if (bot !== null && store.claimChatRequest(request.botId, request.requestId)) {
          unrouted.push({ bot, entry: { message, requestId: request.requestId } });
        }
        continue;
      }
      if (!store.claimChatRequest(request.botId, request.requestId)) {
        continue;
      }
      const rows = bySession.get(message.sessionId) ?? [];
      rows.push({ message, requestId: request.requestId });
      bySession.set(message.sessionId, rows);
    }
    for (const [sessionId, rows] of bySession) {
      const session = store.getSession(sessionId);
      const bot = session === null ? null : store.getBot(session.botId);
      const last = rows.at(-1);
      if (session === null || bot === null || last === undefined) {
        continue;
      }
      await this.serial(bot.id, async () => {
        if (session.state === 'closed') {
          store.reopenSession(session.id, now.toISOString());
        }
        const fresh = store.getSession(session.id) ?? session;
        const running = this.running.get(fresh.id);
        if (running !== undefined) {
          running.queue.push(...rows);
          store.touchSessions(bot.id);
          return;
        }
        const also = rows.slice(0, -1).map((row) => row.requestId);
        if (this.working(bot.id) >= this.limit) {
          this.waitForSlot(bot.id, fresh.id, rows);
          return;
        }
        this.start(bot, fresh, last, also, '');
      });
      started += 1;
    }
    for (const { bot, entry } of unrouted) {
      try {
        await this.dispatchRoute(bot, entry.message, entry.requestId, null);
        started += 1;
      } catch (error) {
        this.log(`resume: bot=${bot.id} could not route a message: ${printable(String(error))}`);
      }
    }
    return started;
  }

  private log(line: string): void {
    (this.options.log ?? ((text: string) => process.stderr.write(`${text}\n`)))(line);
  }
}

export function publicSession(session: SessionRow): SessionList['sessions'][number] {
  const { kind: _kind, lastOwner: _lastOwner, ...shown } = session;
  return shown;
}
