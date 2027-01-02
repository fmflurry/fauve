import { BookmarksFacade } from '../../application/facades/bookmarks.facade';
import { SavedMessages } from './saved-messages.component';
import { translate } from '@/core/i18n';
import { NgTemplateOutlet } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  afterRenderEffect,
  computed,
  effect,
  inject,
  linkedSignal,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { RouterLink, RouterOutlet } from '@angular/router';
import {
  mascotAppearance,
  viewedBoard,
  type BotAppearance,
  type CompanionResult,
  type Place,
  type PlaceKind,
} from '@fauve/shared';
import { ScreenHistory, type ScreenEntry } from '@/core/screen-history';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { CompanionFacade } from '@/modules/bots/application/facades/companion.facade';
import { SearchFacade } from '@/modules/bots/application/facades/search.facade';
import { SessionsFacade } from '@/modules/bots/application/facades/sessions.facade';
import { WorkFacade } from '@/modules/bots/application/facades/work.facade';
import { VoiceFacade } from '@/modules/bots/application/facades/voice.facade';
import { PlaceRoute } from '@/modules/bots/application/services/place-route';
import {
  companionMood,
  dayLine,
  greeting,
  readableGlow,
} from '@/modules/bots/core/rules/companion';
import {
  afterSeen,
  lastExchange,
  seenUpTo,
  type Seen,
} from '@/modules/bots/core/rules/companion-exchange';
import { GatewayConnection } from '@/connection/gateway-connection';
import { AgentConnections } from '../first-run/agent-connections.component';
import { HomeViewState, type Entry, type TalkPartner } from '@/modules/bots/core/rules/home-view';
import { MessageTarget } from '@/modules/bots/core/rules/message-target';
import {
  PlaceStage,
  belongsHere,
  forPlace,
  hasOwnConversation,
  placeLink,
  placeNames,
  samePlace,
  workIdeas,
  type Idea,
} from '@/modules/bots/core/rules/places';
import { SidePanelGrid, SidePanelResize } from '../side-panel/side-panel';
import { SidebarState } from '@/modules/bots/core/rules/sidebar-state';
import { Preferences } from '@/core/preferences';
import { companionStep, serverActivity } from '../../core/rules/companion-activity';
import { companionReceipts } from '../../core/rules/companion-receipt';
import { CompanionActivity } from './companion-activity.component';
import { workingStatusText } from '@/modules/bots/core/rules/working-status';
import { ApprovalCard } from '@/modules/bots/presentation/approval-card/approval-card.component';
import { AwayRecap } from '@/modules/bots/presentation/away-recap/away-recap.component';
import { letterPeek } from '@/modules/bots/presentation/chat-page/bot-letter';
import { ChatPage } from '@/modules/bots/presentation/chat-page/chat-page.component';
import { HandoffButton } from '@/modules/bots/presentation/chat-page/handoff-button.component';
import { splitLearnedSkills } from '@/modules/bots/presentation/chat-page/learned-skills';
import { SOLO_CHAT, type SoloChat } from '@/modules/bots/presentation/chat-page/solo-chat';
import { GolemStage } from '@/modules/bots/presentation/golem-stage/golem-stage.component';
import { UpdateBadge } from '@/modules/bots/presentation/update-badge/update-badge.component';
import { CompanionDock } from './companion-dock.component';
import { CompanionForge, type Forged } from './companion-forge.component';
import { Automations } from './automations.component';
import { PersonalFollowUps } from './personal-follow-ups.component';
import { CompanionResults } from './companion-results.component';
import { RoutineReply } from './routine-reply';
import { golemSpot, type Act, type Room, type Side } from './companion-stand';
import { CompanionWork } from './companion-work.component';
import { firstLook, type ForgeStep } from './forge-choices';
import { HeadingFocus } from './heading-focus';
import { PortraitStudio } from '@/modules/bots/presentation/golem-portrait/portrait-studio';
import { GolemPortrait } from '@/modules/bots/presentation/golem-portrait/golem-portrait.component';
import { RuneMark } from '@/modules/bots/presentation/rune/rune.component';
import { CallLine } from '@/modules/bots/presentation/voice-call/call-line';
import { keepPortrait, readPortrait } from './portrait-album';

const drowsyMs = 4 * 60_000;
const typingMs = 2500;
const helloMs = 7000;
const pleasedMs = 4000;
const spokenMax = 420;
const presentMs = 2600;
const slowMs = 6000;
const hourglassDelayMs = 3000;

type Said = {
  readonly asked: string | null;
  readonly replyId: string | null;
  readonly busy: boolean;
};

/**
 * The front door: one golem, alive, and everything else behind it. The boards, channels, sketches
 * and plugins open beside it, and it says a word about each.
 */
@Component({
  selector: 'fauve-companion-home',
  imports: [
    AgentConnections,
    ApprovalCard,
    AwayRecap,
    ChatPage,
    HandoffButton,
    CompanionActivity,
    CompanionDock,
    CompanionForge,
    CompanionResults,
    PersonalFollowUps,
    SavedMessages,
    Automations,
    CompanionWork,
    GolemPortrait,
    GolemStage,
    NgTemplateOutlet,
    RouterLink,
    RouterOutlet,
    SidePanelGrid,
    SidePanelResize,
    RuneMark,
    UpdateBadge,
  ],
  providers: [
    PlaceStage,
    BookmarksFacade,
    RoutineReply,
    {
      provide: SOLO_CHAT,
      useFactory: (): SoloChat => {
        const page = inject(CompanionHome);
        return {
          open: page.talking,
          aside: page.beside,
          scope: page.scope,
          approvals: page.chatApprovals,
          reportReply: page.report.active,
          fold: () => page.fold(),
          visit: (botId) => page.see(botId),
        };
      },
    },
  ],
  templateUrl: './companion-home.component.html',
  styleUrls: [
    './companion-home.component.css',
    './companion-home.words.css',
    './companion-home.bar.css',
    './companion-home.place.css',
    './companion-home.thread.css',
    './companion-home.call.css',
    './companion-home.phone.css',
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[attr.data-act]': 'act()',
    '[class.talking]': "side() === 'talk'",
    '[class.placed]': "side() === 'place' || side() === 'work'",
    '[class.working]': "side() === 'work'",
    '[class.on-call]': 'wire() !== null',
    '[class.unrolled]': 'unrolled()',
    '[class.threaded]': 'threaded()',
    '[class.full-thread]': 'fullThread()',
    '[class.phone]': 'phone()',
    '[class.paneled]': 'sidebar.panelOpen()',
    '[class.phone-plugins]': 'phonePlugins() && !sidebar.panelOpen()',
    '[style.--glow]': 'look().eyes',
    '[style.--accent]': 'light()',
    '(keydown)': 'stir()',
    '(document:keydown.escape)': 'escape($event)',
  },
})
export class CompanionHome {
  protected readonly tr = translate;

  protected readonly companion = inject(CompanionFacade);
  protected readonly bots = inject(BotsFacade);
  private readonly sessions = inject(SessionsFacade);
  protected readonly bookmarks = inject(BookmarksFacade);
  protected readonly voice = inject(VoiceFacade);
  protected readonly search = inject(SearchFacade, { optional: true });
  protected readonly sidebar = inject(SidebarState);
  private readonly home = inject(HomeViewState);
  private readonly connection = inject(GatewayConnection);
  private readonly pendingEntry = linkedSignal<Entry | null>(() => {
    this.companion.server();
    return null;
  });
  private readonly open = inject(PlaceRoute);
  private readonly stage = inject(PlaceStage);
  private readonly target = inject(MessageTarget);
  private readonly screens = inject(ScreenHistory);
  private readonly injector = inject(Injector);
  private readonly chat = viewChild(ChatPage);
  protected readonly automations = viewChild(Automations);
  protected addRegion(file: File) {
    if (this.bots.selectedBotId() !== this.companion.id()) return;
    this.unfold();
    this.chat()?.addRegion(file);
  }
  protected readonly followUps = viewChild(PersonalFollowUps);
  protected readonly deliveries = viewChild(CompanionResults);
  private readonly report = inject(RoutineReply);
  private readonly pencil = viewChild<ElementRef<HTMLElement>>('pencil');
  private readonly chatter = viewChild<ElementRef<HTMLElement>>('chatter');
  private readonly roller = viewChild<ElementRef<HTMLElement>>('roller');
  private readonly room = viewChild<ElementRef<HTMLElement>>('room');
  private readonly pane = viewChild<ElementRef<HTMLElement>>('pane');
  private readonly desk = viewChild<ElementRef<HTMLElement>>('desk');
  private readonly hand = viewChild<ElementRef<HTMLElement>>('hand');
  private readonly wayBack = viewChild<ElementRef<HTMLElement>>('wayBack');
  private readonly backdoor = viewChild<ElementRef<HTMLElement>>('backdoor');
  private readonly callLine = inject(CallLine);
  protected readonly wire = this.callLine.panel;
  protected readonly unrolled = this.callLine.unrolled;
  protected readonly studio = inject(PortraitStudio);
  private readonly free = signal<Room | null>(null);

  protected readonly phone = this.sidebar.phone;
  readonly talking = signal(false);
  protected readonly place = this.open.place;
  protected readonly boardId = computed(() => viewedBoard(this.place()));
  protected readonly resizable = computed(
    () => !!this.boardId() && this.side() === 'place' && !this.phone(),
  );
  // Private chat and In hand cover the place. Only board chat stays scoped when expanded.
  protected readonly scope = computed(() =>
    this.side() === 'place' || this.boardId() ? this.place() : null,
  );
  private readonly session = computed(() => (this.talking() ? this.sessions.filter() : null));
  protected readonly contextual = computed(() => !!this.scope() || !!this.session());
  protected readonly scopeKey = computed(() => {
    const place = this.scope();
    const path = place ? placeLink(place) : undefined;
    const session = this.session();
    return session ? (path ?? '') + '#' + session : path;
  });
  protected readonly jobs = computed(() =>
    forPlace(this.companion.jobs(), this.scope(), this.session()),
  );
  protected readonly approvals = computed(() =>
    this.contextual() ? [] : this.companion.approvals(),
  );
  private readonly messages = computed(() => {
    const place = this.scope();
    if (hasOwnConversation(place)) return [];
    const rows = this.bots.messages();
    if (!place || this.boardId()) return forPlace(rows, place, this.session());
    return rows.filter((row) => !row.boardId && belongsHere(this.bots.messagePlace(row.id), place));
  });
  protected readonly readingThread = computed(() => hasOwnConversation(this.place()));
  readonly beside = computed(() => this.place() !== null);
  private readonly presenting = signal(false);
  private readonly pictured = signal<unknown>(null);
  protected readonly working = signal(false);
  /** The golem whose work is shown first. */
  protected readonly seeing = signal<string | null>(null);
  private readonly draft = signal<BotAppearance>(firstLook());
  private readonly forging = this.companion.reshaping;
  /** Without the golem at hand, the forge would make a second one. */
  private readonly shaping = computed(() => this.forging() && this.companion.golem() !== null);
  /** A new golem was started, so the stones are no longer a pile. */
  private readonly begun = signal(false);
  protected readonly bench = signal<ForgeStep>('body');
  private readonly waking = signal(false);
  protected readonly collapsed = signal(false);
  private readonly greeted = signal<string | null>(null);
  private readonly typing = signal(false);
  private readonly drowsy = signal(false);
  private readonly pleased = signal(false);
  /** The golem should have been there by now. */
  protected readonly slow = signal(false);
  private readonly now = signal(new Date());
  private readonly since = signal<string | null>(null);
  private readonly seen = linkedSignal(() => {
    this.companion.server();
    return new Map<string | undefined, Seen>();
  });
  private readonly headings = new HeadingFocus();
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private typingTimer: ReturnType<typeof setTimeout> | undefined;
  private drowsyTimer: ReturnType<typeof setTimeout> | undefined;
  private screen: ScreenEntry | null = null;

  protected readonly act = computed<Act>(() => {
    if (this.waking()) return 'waking';
    if (this.shaping()) return 'forge';
    if (this.companion.stage() === 'loading' && this.offline() && this.bots.connectionProblem()) {
      return 'waiting';
    }
    if (this.companion.face() !== null) return 'home';
    if (this.companion.stage() !== 'none') return 'waiting';
    if (this.pendingEntry()) return 'agents';
    return this.begun() ? 'forge' : 'rubble';
  });
  protected readonly side = computed<Side>(() =>
    this.act() !== 'home'
      ? 'none'
      : this.talking()
        ? 'talk'
        : this.working()
          ? 'work'
          : this.place()
            ? 'place'
            : 'none',
  );
  protected readonly threaded = computed(() => this.side() === 'place' && this.readingThread());
  protected readonly fullThread = computed(() => this.threaded() && !this.wire() && !this.call());
  protected readonly chatLabel = computed(() =>
    this.talking()
      ? translate('Close the conversation')
      : this.threaded()
        ? translate('Message {0} privately', this.name())
        : translate('Open the conversation'),
  );
  protected readonly phonePlugins = computed(
    () => this.phone() && this.side() === 'place' && this.place()?.kind === 'plugins',
  );
  protected readonly name = computed(() => this.companion.face()?.name ?? '');
  /** What the conversation covers. */
  protected readonly behind = computed(() => {
    const place = this.place();
    return place === null ? translate('Home') : placeNames[place.kind];
  });
  protected readonly said = computed(() => (this.side() === 'place' ? this.stage.talk() : null));
  protected readonly ideas = computed<readonly Idea[]>(() => {
    if (this.side() === 'work' && !this.boardId()) return this.jobs().length > 0 ? workIdeas : [];
    return this.said()?.ideas ?? [];
  });
  protected readonly look = computed(() => {
    const act = this.act();
    const face = this.companion.face();
    return (act === 'home' || act === 'waiting') && face !== null
      ? mascotAppearance(face.id, face.appearance)
      : mascotAppearance(face?.id ?? 'companion', this.draft());
  });
  protected readonly light = computed(() => readableGlow(this.look().eyes));
  protected readonly pile = computed(
    () =>
      this.collapsed() ||
      this.act() === 'rubble' ||
      (this.act() === 'waiting' && this.companion.face() === null),
  );
  protected readonly offline = computed(() => {
    const status = this.bots.connectionStatus();
    return this.bots.offline() || (status !== null && !status.startsWith('Connected to '));
  });
  protected readonly call = computed(() => {
    const call = this.voice.onCall();
    return call !== null && call.botId === this.companion.id() ? call : null;
  });
  private readonly turns = computed(() =>
    forPlace(this.bots.openTurns(), this.scope(), this.session()),
  );
  private readonly sending = computed(() => {
    const turn = this.bots.sendingTurn();
    const session = this.session();
    if (session && turn?.sessionId !== session) return null;
    const id = this.boardId();
    if (id) return turn?.boardId === id ? turn : null;
    return belongsHere(turn?.viewing, this.scope()) ? turn : null;
  });
  private readonly chatApprovals = computed(() => {
    if (!this.contextual()) return this.bots.chatApprovals();
    // Pending approvals from other devices only identify the agent.
    const live = this.sending() && this.bots.liveApproval();
    return live ? this.bots.chatApprovals().filter((ask) => ask.id === live.id) : [];
  });
  protected readonly busy = computed(() =>
    this.contextual()
      ? this.sending() !== null || this.turns().length > 0
      : this.bots.turnIds().has(this.companion.id() ?? ''),
  );
  protected readonly statusSource = computed(() =>
    this.contextual() && !this.sending() ? undefined : this.bots.statusSource(),
  );
  private readonly doing = computed(() => {
    if (!this.busy()) return null;
    const source = this.statusSource();
    if (source === 'delta') return 'speaking';
    return source === 'tool' ? 'working' : 'thinking';
  });
  protected readonly discreet = inject(Preferences).discreetGolems;
  private readonly observedTurn = computed(() => {
    if (!this.busy()) return null;
    const turns = this.turns();
    const id = turns.length === 1 ? turns[0]?.id : 'busy';
    return [this.companion.id(), this.scopeKey(), id].join('/');
  });
  private readonly observedAt = computed(() => (this.observedTurn() === null ? null : Date.now()));
  protected readonly activity = computed(() => {
    if (this.act() !== 'home' || this.offline() || this.stuck()) return null;
    const call = this.call();
    if (call) return call.work ?? null;
    if (this.bots.selectedBotId() !== this.companion.id()) return null;
    const sending = this.sending();
    if (sending)
      return {
        ...sending,
        step: companionStep(this.bots.liveStatus(), this.bots.statusSource()),
      };
    const since = this.observedAt();
    if (since === null || (this.spoken() && this.side() !== 'talk')) return null;
    return serverActivity(this.turns(), since);
  });
  protected readonly receipt = computed(() => {
    if (this.call() || this.side() === 'talk' || this.spoken() || this.offline() || this.stuck())
      return null;
    if (this.bots.selectedBotId() !== this.companion.id()) return null;
    const last = this.messages().at(-1);
    if (!last || last.role !== 'user') return null;
    return companionReceipts(
      [last],
      this.turns(),
      this.sending()?.receipts,
      this.sessions.queued(),
    ).get(last.id);
  });
  private readonly visibleWork = computed(() => {
    const activity = this.activity();
    if (!activity || this.discreet()) return null;
    const mood = this.mood();
    if (!this.call() && mood !== 'thinking' && mood !== 'working' && mood !== 'speaking')
      return null;
    return activity;
  });
  private readonly waitingTurn = computed(() => {
    const work = this.visibleWork();
    return work?.step.action === 'wait' ? work.id : null;
  });
  private readonly waited = signal<string | null>(null);
  protected readonly prop = computed(() => {
    const waiting = this.waitingTurn();
    if (waiting !== null && waiting === this.waited()) return 'hourglass';
    return this.visibleWork()?.step.prop ?? null;
  });
  protected readonly status = computed(() => {
    const call = this.call();
    if (call !== null) return call.label;
    if (this.chatApprovals().length > 0) return translate('Waiting for your OK');
    if (this.offline()) return this.line();
    if (!this.busy()) return null;
    if (this.doing() === 'speaking') return null;
    if (this.contextual() && !this.sending()) return null;
    const live = this.bots.liveStatus();
    return live === null ? translate('Working on your request') : workingStatusText(live);
  });
  protected readonly mood = computed(() =>
    this.act() !== 'home'
      ? this.act() === 'waking'
        ? 'happy'
        : 'idle'
      : companionMood({
          offline: this.offline(),
          call: this.call()?.mood ?? null,
          dictating: this.voice.phase() === 'recording',
          typing: this.typing(),
          asking: this.asking(),
          doing: this.doing(),
          presenting: this.presenting(),
          finished: !this.contextual() && this.pleased(),
          drowsy: this.drowsy(),
        }),
  );
  // Unchanged activity from other devices must let the stage rest to draw chat portraits.
  protected readonly sparks = computed(
    () =>
      this.act() === 'home'
        ? this.jobs().map(({ id, color, waiting, label }) => ({ id, color, waiting, label }))
        : [],
    {
      equal: (a, b) =>
        a.length === b.length &&
        a.every(({ id, color, waiting, label }, i) => {
          const next = b[i];
          return (
            next?.id === id &&
            next.color === color &&
            next.waiting === waiting &&
            next.label === label
          );
        }),
    },
  );
  protected readonly spot = computed(() =>
    golemSpot({
      act: this.act(),
      side: this.side(),
      phone: this.phone(),
      near: this.bench() === 'light',
      call: this.call() !== null,
      room: this.free(),
      channel: this.readingThread(),
    }),
  );
  protected readonly exchange = computed(() => {
    const since = this.since();
    if (since === null || this.bots.selectedBotId() !== this.companion.id()) return null;
    return lastExchange(
      afterSeen(this.messages(), this.seen().get(this.scopeKey()) ?? null),
      since,
      (text) => letterPeek(splitLearnedSkills(text).markdown, spokenMax),
      this.bots.chipBots(),
    );
  });
  /** The words take one line. They stay so for the rest of the turn, and until the owner asks more. */
  protected readonly rolled = linkedSignal<Said, boolean>({
    source: () => {
      const exchange = this.exchange();
      return {
        asked: exchange?.asked ?? null,
        replyId: exchange?.replyId ?? null,
        busy: this.busy(),
      };
    },
    computation: (said, before) =>
      before !== undefined &&
      before.value &&
      (said.asked === null || said.asked === before.source.asked) &&
      (said.replyId === before.source.replyId || before.source.busy),
  });
  protected readonly hello = computed(
    () => this.greeted() ?? greeting(this.now().getHours(), this.companion.ownerName()),
  );
  protected readonly line = computed(() =>
    dayLine({
      offline: this.offline(),
      approvals: this.approvals().length + this.chatApprovals().length,
      jobs: this.jobs().length,
      results: this.deliveries()?.visibleCount() ?? 0,
    }),
  );
  /** Words the golem says large, under its feet. */
  protected readonly spoken = computed(() => {
    const exchange = this.exchange();
    if (exchange === null) return null;
    return exchange.reply;
  });
  protected readonly caption = computed(() => {
    const caption = this.call()?.caption;
    if (caption == null) return null;
    return caption.owner ? `“${caption.text}”` : caption.text;
  });
  /** Before anyone has said a word on the telephone. */
  protected readonly opening = computed(() =>
    this.call()?.mood === 'dialing'
      ? translate('One moment, I am picking up…')
      : translate('Go ahead, I am listening.'),
  );
  /** Only the conversation has the card or the sign-in the golem waits for. */
  protected readonly stuck = computed(() => {
    const approvals = this.chatApprovals();
    if (approvals.length) return approvals.map((approval) => approval.id).join(' ');
    return this.bots.signedOutFor(this.scope(), this.session())?.agent ?? null;
  });
  /** What only the conversation can settle, while something else is open beside the golem. */
  protected readonly held = computed(() => {
    const side = this.side();
    if (this.stuck() === null || (side !== 'place' && side !== 'work')) return null;
    return this.chatApprovals().length > 0 ? 'ok' : 'sign-in';
  });
  protected readonly asking = computed(
    () => this.chatApprovals().length > 0 || this.approvals().length > 0,
  );
  protected readonly loudness = this.voice.loudness;
  protected readonly unpictured = computed(
    () =>
      this.act() === 'home' &&
      this.pictured() !== this.look() &&
      readPortrait(this.look()) === null,
  );

  constructor() {
    // It follows the steps from now on, whether they are shown or not.
    inject(WorkFacade);
    // Time only a continuous, explicit wait. A long-running tool may still be making progress.
    effect((cleanup) => {
      const turn = this.waitingTurn();
      if (turn === null) return;
      const timer = setTimeout(() => this.waited.set(turn), hourglassDelayMs);
      cleanup(() => {
        clearTimeout(timer);
        this.waited.set(null);
      });
    });
    effect(() => {
      const golem = this.companion.golem();
      if (golem === null) return;
      untracked(() => {
        if (this.since() === null) {
          // Unread news is told at once; anything older stays in the conversation.
          this.since.set(
            golem.unread === true && golem.lastMessageAt != null
              ? golem.lastMessageAt
              : new Date().toISOString(),
          );
        }
        if (this.bots.selectedBotId() !== golem.id) this.bots.selectBot(golem.id);
      });
    });
    effect((cleanup) => {
      this.pleased.set(this.bots.lastTurnResult()?.result === 'done');
      const calm = setTimeout(() => this.pleased.set(false), pleasedMs);
      cleanup(() => clearTimeout(calm));
    });
    effect(() => {
      const wanted = this.target.wanted();
      if (wanted?.kind === 'chat' && wanted.placeId === this.companion.id()) {
        untracked(() => this.unfold());
      }
    });
    afterRenderEffect((cleanup) => {
      const room = this.room()?.nativeElement;
      const page = room?.offsetParent;
      this.side();
      if (room === undefined || page == null || typeof ResizeObserver === 'undefined') return;
      const sizes = new ResizeObserver(() => this.measure(room, page));
      sizes.observe(room);
      sizes.observe(page);
      cleanup(() => sizes.disconnect());
    });
    effect(() => {
      const other = this.home.talksElsewhere(this.companion.server(), this.companion.id());
      if (other) untracked(() => this.fold());
    });
    // The conversation opens by itself for what only it can show, and once for each: the owner may
    // close it again. A place and the work stay open, the golem says that it waits, and the
    // conversation is there on the way back.
    const shown: { stuck: string | null; rich: string | null } = { stuck: null, rich: null };
    effect(() => {
      const exchange = this.exchange();
      const stuck = this.stuck();
      const kind = stuck === null ? 'rich' : 'stuck';
      const cause = stuck ?? (exchange?.rich === true ? this.placeOf(exchange.replyId) : null);
      const side = this.side();
      if (this.act() !== 'home' || cause === null || cause === shown[kind]) return;
      const beside = side === 'place' || side === 'work';
      // It may be settled elsewhere before the way back.
      if (beside && kind === 'stuck') return;
      shown[kind] = cause;
      untracked(() => (beside ? this.home.keepUnread(this.partner()) : this.unfold()));
    });
    let before: Place | null = null;
    effect((cleanup) => {
      const place = this.place();
      const alone = place === null && before === null;
      before = place;
      if (alone) return;
      // Navigation must never mark an unseen reply in the destination as read.
      untracked(() => this.leave(false));
      if (place === null) return;
      if (!this.home.talkComesBack(place)) this.home.keepTalkAtHome();
      this.keepFocus();
      this.presenting.set(true);
      const rest = setTimeout(() => this.presenting.set(false), presentMs);
      cleanup(() => {
        clearTimeout(rest);
        this.presenting.set(false);
      });
    });
    // Whatever led away from the conversation leads back to it: a place, the work, the settings.
    // After the effect of the place, which closes what was open before.
    effect(() => {
      const place = this.place();
      if (this.act() !== 'home' || this.working()) return;
      if (this.home.talkComesBack(place)) untracked(() => this.unfold());
    });
    effect((cleanup) => {
      this.slow.set(false);
      if (this.act() !== 'waiting') return;
      const late = setTimeout(() => this.slow.set(true), slowMs);
      cleanup(() => clearTimeout(late));
    });
    this.open.shown.pipe(takeUntilDestroyed()).subscribe((shown) => {
      if (samePlace(this.place(), shown)) this.uncover();
      else this.closeScreen();
    });
    effect(() => {
      const botId = this.companion.id();
      this.home.onStage.set(
        this.act() === 'home' && botId !== null ? { botId, place: this.place() } : null,
      );
    });
    effect(() => {
      if (this.shaping()) untracked(() => this.take());
    });
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const stir = (): void => this.stir();
    // Outside of Angular's listeners, so a moving pointer does not check the page again.
    host.addEventListener('pointermove', stir, { passive: true });
    const clock = setInterval(() => this.now.set(new Date()), 60_000);
    this.stir();
    inject(DestroyRef).onDestroy(() => {
      this.headings.stop();
      host.removeEventListener('pointermove', stir);
      this.home.onStage.set(null);
      clearInterval(clock);
      clearTimeout(this.typingTimer);
      clearTimeout(this.drowsyTimer);
      this.timers.forEach((timer) => clearTimeout(timer));
      this.screen?.close();
      this.forging.set(false);
    });
  }

  /** Names a reply by the message before it: its own id changes once it is whole. */
  private placeOf(replyId: string | null): string | null {
    const messages = this.messages();
    const at = messages.findIndex((message) => message.id === replyId);
    return messages[at - 1]?.id ?? replyId;
  }

  private measure(room: HTMLElement, page: Element): void {
    const { width, height, left, top } = page.getBoundingClientRect();
    const box = room.getBoundingClientRect();
    // The conversation leaves the golem half of the page, and nothing to measure.
    if (width === 0 || height === 0 || box.width === 0) return;
    this.free.set({
      left: (box.left - left) / width,
      right: (box.right - left) / width,
      top: (box.top - top) / height,
      bottom: (box.bottom - top) / height,
    });
  }

  protected stir(): void {
    if (this.drowsy()) this.drowsy.set(false);
    clearTimeout(this.drowsyTimer);
    this.drowsyTimer = setTimeout(() => this.drowsy.set(true), drowsyMs);
  }

  protected typed(): void {
    this.typing.set(true);
    clearTimeout(this.typingTimer);
    this.typingTimer = setTimeout(() => this.typing.set(false), typingMs);
  }

  protected replyToReport(result: CompanionResult): void {
    this.report.start(result);
    this.unfold();
  }

  protected unfold(): void {
    if (this.talking() || this.act() !== 'home') return;
    this.leaveWork();
    this.home.openTalk(this.partner(), this.place());
    this.talking.set(true);
    this.coverScreen(() => this.fold());
  }

  /** Shows what is in hand beside the golem, and the work of one golem first. */
  see(golem: string | null = null): void {
    if (this.act() !== 'home') return;
    if (this.talking()) this.leave();
    this.seeing.set(golem);
    if (this.working()) return;
    this.working.set(true);
    this.coverScreen(() => this.leaveWork(true));
    afterNextRender(() => this.focusWork(), { injector: this.injector });
  }

  /** The owner pointed at the light of a job around the golem. */
  protected seeJob(id: string): void {
    const job = this.jobs().find((one) => one.id === id);
    if (job !== undefined) this.see(job.botId);
  }

  protected leaveWork(back = false): void {
    if (!this.working()) return;
    this.working.set(false);
    this.closeScreen();
    if (back) {
      // With nothing left in hand its button is gone, and the menu leads there too.
      const door = () => (this.hand() ?? this.backdoor())?.nativeElement;
      afterNextRender(() => door()?.focus({ preventScroll: true }), { injector: this.injector });
    }
  }

  private focusWork(): void {
    const heading = this.desk()?.nativeElement.querySelector('h1');
    if (heading == null) return;
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  }

  /** On a phone, the back gesture closes what covers the golem. */
  private coverScreen(back: () => void): void {
    if (!this.phone()) return;
    this.screen = this.screens.open(() => {
      this.screen = null;
      back();
    });
  }

  private closeScreen(): void {
    this.screen?.close();
    this.screen = null;
  }

  /** The conversation ends, and does not come back by itself. */
  fold(): void {
    this.home.endTalk();
    this.leave();
  }

  protected goBack(): void {
    this.fold();
    afterNextRender(() => this.chatter()?.nativeElement.focus({ preventScroll: true }), {
      injector: this.injector,
    });
  }

  /** Makes room for something else, and the conversation comes back after it. */
  private leave(clear = true): void {
    // Clear the conversation being closed, before the underlying place becomes visible.
    if (clear && !this.busy()) this.clear();
    this.report.cancel();
    this.leaveWork();
    // A session selected in private chat must not filter the next place's composer.
    if (this.session()) this.sessions.clearFilter();
    this.talking.set(false);
    this.closeScreen();
  }

  /** Shows the place that the conversation or the work covers. The conversation is open at home. */
  private uncover(): void {
    this.leave();
    this.home.keepTalkAtHome();
  }

  private partner(): TalkPartner | null {
    const face = this.companion.face();
    return face === null ? null : { server: this.companion.server(), botId: face.id };
  }

  protected putAway(): void {
    this.clear();
    this.home.answerRead();
  }

  private clear(): void {
    const last = seenUpTo(this.messages());
    if (!last) return;
    const seen = new Map(this.seen()).set(this.scopeKey(), last);
    // Dismiss the same preview on Home, without acknowledging a newer, unrelated reply.
    const latest = seenUpTo(this.bots.messages());
    if (latest?.id === last.id) seen.set(undefined, latest);
    this.seen.set(seen);
  }

  protected roll(up: boolean): void {
    this.rolled.set(up);
    afterNextRender(() => this.roller()?.nativeElement.focus({ preventScroll: true }), {
      injector: this.injector,
    });
  }

  protected escape(event: Event): void {
    if (
      event.defaultPrevented ||
      !(this.talking() || this.working()) ||
      document.querySelector('dialog[open], [aria-modal="true"], :popover-open')
    ) {
      return;
    }
    if (this.working()) this.leaveWork(true);
    else if (this.readingThread() || document.activeElement === this.wayBack()?.nativeElement)
      this.goBack();
    else this.fold();
  }

  protected suggest(text: string): void {
    if (this.phonePlugins() || this.threaded()) this.writeToCompanion(text);
    else this.chat()?.prefill(text);
  }

  protected writeToCompanion(text?: string): void {
    this.unfold();
    // The folded composer cannot take focus until the conversation is visible.
    afterNextRender(
      () => {
        if (text === undefined) this.chat()?.focusComposer();
        else this.chat()?.prefill(text);
      },
      { injector: this.injector },
    );
  }

  protected choose(kind: PlaceKind | null): void {
    const covered = this.talking() || this.working();
    const place = this.place();
    const underneath = (place?.kind ?? null) === kind && !(kind === 'threads' && place?.id);
    // In the conversation, the golem leads home. Anywhere else, it leads back to the conversation.
    if (kind === null && this.talking()) this.home.endTalk();
    if (underneath) this.uncover();
    // From the conversation or the work, the dock leads back to what was open under it, a board included.
    if (covered && underneath) return;
    // What covers the golem stays until the address changed, so nothing else shows in between.
    this.closeScreen();
    this.open.go(kind === null ? null : { kind, id: null });
  }

  protected lookOf(botId: string): BotAppearance | null {
    return this.bots.bots().find((bot) => bot.id === botId)?.appearance ?? null;
  }

  protected asker(botId: string): string {
    return this.bots.bots().find((bot) => bot.id === botId)?.name ?? translate('An agent');
  }

  protected backstage(): void {
    this.closeScreen();
    this.sidebar.setOpen(true);
    this.home.select('all-golems');
    this.open.go(null);
  }

  /** A page that changes takes the link that was followed with it, and the focus of the keyboard. */
  protected keepFocus(): void {
    afterNextRender(
      () => {
        const pane = this.pane()?.nativeElement;
        if (pane === undefined) this.headings.stop();
        else this.headings.moveTo(pane);
      },
      { injector: this.injector },
    );
  }

  protected openPanel(): void {
    this.sidebar.openPanel('golem');
  }

  protected begin(entry: Entry): void {
    this.pendingEntry.set(entry);
    const gateway = this.connection.activeId();
    if (gateway && this.home.agentsReviewedOn() === gateway) this.enter();
  }

  protected enter(): void {
    const entry = this.pendingEntry();
    this.pendingEntry.set(null);
    if (entry === 'workshop') this.home.enterBy(entry);
    else if (entry === 'companion') this.begun.set(true);
  }

  protected edit(): void {
    this.forging.set(true);
  }

  /** The forge starts from the golem as it is. */
  private take(): void {
    const golem = this.companion.golem();
    if (golem === null) return;
    const { shape, color, moss, eyes, sprout, sculpt, species, traits } = mascotAppearance(
      golem.id,
      golem.appearance,
    );
    this.draft.set({
      shape,
      color,
      moss,
      eyes,
      sprout,
      ...(traits === undefined ? {} : { traits }),
      ...(species === undefined ? {} : { species }),
      ...(sculpt === undefined ? {} : { sculpt }),
    });
    this.leave();
  }

  protected readonly forgeLook = this.draft.asReadonly();

  protected reshape(look: BotAppearance): void {
    this.draft.set(look);
  }

  protected leaveForge(): void {
    const changed = this.shaping();
    this.forging.set(false);
    this.begun.set(false);
    this.bench.set('body');
    if (changed) {
      afterNextRender(() => (this.pencil() ?? this.backdoor())?.nativeElement.focus(), {
        injector: this.injector,
      });
    }
  }

  protected forged({ name, manner, botId, crew }: Forged): void {
    const fresh = this.companion.golem() === null;
    this.companion.awaken({ name, manner, botId, crew, appearance: this.draft() }, () => {
      this.leaveForge();
      if (fresh) this.wake(name);
    });
  }

  /** The stones fall and rise again, with a name this time. */
  private wake(name: string): void {
    const owner = this.companion.ownerName();
    this.greeted.set(translate('Hello{0}. I am {1}.', owner === null ? '' : `, ${owner}`, name));
    this.waking.set(true);
    this.collapsed.set(true);
    this.later(420, () => this.collapsed.set(false));
  }

  protected picture(picture: string): void {
    this.pictured.set(this.look());
    keepPortrait(this.look(), picture);
  }

  protected woke(): void {
    if (!this.waking()) return;
    this.later(1500, () => this.waking.set(false));
    this.later(helloMs, () => this.greeted.set(null));
  }

  private later(ms: number, run: () => void): void {
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      run();
    }, ms);
    this.timers.add(timer);
  }
}
