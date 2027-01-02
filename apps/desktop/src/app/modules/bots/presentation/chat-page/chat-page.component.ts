import { belongsHere, forPlace } from '../../core/rules/places';
import { companionReceipts } from '../../core/rules/companion-receipt';
import { HarnessLogo } from '../harness-logo.directive';
import { BookmarksFacade } from '../../application/facades/bookmarks.facade';
import { translate } from '@/core/i18n';
import { HostSignIn } from '@/modules/bots/presentation/host-sign-in/host-sign-in.component';
import { ShoppingFacade } from '@/modules/bots/application/facades/shopping.facade';
import { ShoppingListView } from '../shopping/shopping-list.component';
import { PluginsDialog } from '../shopping/plugins-dialog.component';
import { ContextGauge } from '@/modules/bots/presentation/context-gauge/context-gauge.component';
import { WorkActor } from '../working-row/work-actor.component';
import { Vignette } from '../atelier/vignette.component';
import { Forge } from '../atelier/forge.component';
import { HostUpdateCard } from '@/modules/bots/presentation/host-update/host-update.component';
import { TransferDialog } from '@/modules/bots/presentation/transfer-dialog/transfer-dialog.component';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  type ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { fileSize } from '@/modules/bots/presentation/chat-composer/file-attach';
import { CdkScrollable } from '@angular/cdk/scrolling';
import { NgTemplateOutlet } from '@angular/common';
import { DomSanitizer, type SafeResourceUrl } from '@angular/platform-browser';
import { Router, RouterLink } from '@angular/router';
import {
  messageMaxLength,
  shoppingReply,
  mascotAppearance,
  sessionStateLabel,
  type BotTurn,
  type GolemSession,
  type MessageAttachment,
  type MessageReaction,
  type RouteTarget,
  boardTag,
  sketchTag,
  taggedBoardNames,
  taggedSketchTitles,
  isAtBottom,
  StickToBottom,
  watchReaderScroll,
} from '@fauve/shared';
import { SOLO_CHAT } from '@/modules/bots/presentation/chat-page/solo-chat';
import { handoffRows } from '@/modules/bots/core/rules/chat-handoff';
import { HandoffButton } from './handoff-button.component';
import { botBubble } from '@/modules/bots/presentation/chat-page/bot-tint';
import {
  botLetter,
  senderPreview,
  plainText,
  type BotLetter,
} from '@/modules/bots/presentation/chat-page/bot-letter';
import type { ChatMessage } from '@/modules/bots/core/models/bot.model';
import { messageExcerpt } from '@/modules/bots/presentation/message-excerpt';
import { answerItems, copyItem, openMenuUnder } from '@/modules/bots/presentation/message-menu';
import {
  MessageQuickActions,
  MessageReactions,
  ReactionChoices,
} from '@/modules/bots/presentation/message-reactions/message-reactions.component';
import { openExternal } from '@/context-menu/clipboard';
import { handleRichClick } from '@/modules/bots/presentation/rich-click';
import { ContextMenu } from '@/context-menu/context-menu';
import { SessionsFacade } from '@/modules/bots/application/facades/sessions.facade';
import { TagsFacade } from '@/modules/bots/application/facades/tags.facade';
import { GolemFocusFacade } from '@/modules/bots/application/facades/golem-focus.facade';
import { sketchesProviders } from '@/modules/bots/sketches.providers';
import {
  SidePanelGrid,
  SidePanelResize,
  SidePanelToggle,
} from '@/modules/bots/presentation/side-panel/side-panel';
import { WorkspaceSwitch } from '@/modules/bots/presentation/workspace-switch/workspace-switch.component';
import { SessionStrip } from '@/modules/bots/presentation/session-strip/session-strip.component';
import { RouteChoiceCard } from '@/modules/bots/presentation/route-choice/route-choice.component';
import { Preferences, type ImageSize } from '@/core/preferences';
import { UpdateCheck } from '@/core/update-check';
import { activeRecord, needsConnectPrompt } from '@/connection/connection-book';
import { GatewayConnection, isTauriRuntime } from '@/connection/gateway-connection';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { SecretsUseCase } from '@/modules/bots/application/use-cases/secrets.use-case';
import { ComputersFacade } from '@/modules/bots/application/facades/computers.facade';
import { firstValueFrom } from 'rxjs';
import type { KeepSecret } from '@/modules/bots/presentation/gen-ui/gen-ui.component';
import { shownAttachmentBlob } from '@/modules/bots/core/rules/attachment-video';
import { serverInitials, sidebarConnection } from '@/modules/bots/core/rules/sidebar-connection';
import { ServerIconFacade } from '@/modules/bots/application/facades/server-icon.facade';
import { SidebarState } from '@/modules/bots/core/rules/sidebar-state';
import { golemMenu, type PanelTab } from '@/modules/bots/core/rules/panel-tabs';
import { needsConfirm, type OutboxEntry } from '@/modules/bots/core/rules/outbox';
import { messageTime } from '@/modules/bots/core/rules/row-time';
import { nameKey } from '@/modules/bots/core/rules/name-key';
import {
  earlierAnchor,
  transcriptPage,
  windowStart,
} from '@/modules/bots/core/rules/transcript-window';
import { friendlySkillName } from '@/modules/bots/core/rules/skill-name';
import { chosenImageSize, shownImageSize } from '@/modules/bots/core/rules/image-size';
import {
  copiedFileName,
  copyHint,
  copyLabel,
  type CopyOutcome,
} from '@/modules/bots/core/rules/attachment-copy';
import { copyAttachment } from '@/modules/bots/infrastructure/api/attachment-clipboard';
import {
  attachmentDownloadUrl,
  attachmentUrl,
  loadAttachment,
  saveBlob,
} from '@/modules/bots/infrastructure/api/attachment';
import { loadScreenshotBlob } from '@/modules/bots/infrastructure/api/screenshot';
import { pictureFile, pictureScreenshotId } from '@/modules/bots/core/rules/message-picture';
import { ApprovalCard } from '@/modules/bots/presentation/approval-card/approval-card.component';
import { AttachmentViewer } from '@/modules/bots/presentation/attachment-viewer/attachment-viewer.component';
import { AttachmentOpener } from '@/modules/bots/presentation/message-attachments/attachment-opener';
import { GolemGaze } from '@/modules/bots/presentation/bot-avatar/golem-gaze.directive';
import { BotAvatar } from '@/modules/bots/presentation/bot-avatar/bot-avatar.component';
import { MachineControlBanner } from '@/modules/bots/presentation/machine-control-banner/machine-control-banner.component';
import { ActivityBadge } from '@/modules/bots/presentation/activity-badge/activity-badge.component';
import { ActivityEntry } from '@/modules/bots/presentation/activity-entry/activity-entry.component';
import { BotList } from '@/modules/bots/presentation/bot-list/bot-list.component';
import { DeleteBotDialog } from '@/modules/bots/presentation/delete-bot-dialog/delete-bot-dialog.component';
import { BrowserControl } from '@/modules/bots/presentation/browser-control/browser-control.component';
import { BotPanel } from '@/modules/bots/presentation/bot-panel/bot-panel.component';
import { ChatComposer } from '@/modules/bots/presentation/chat-composer/chat-composer.component';
import { ChatImage } from '@/modules/bots/presentation/chat-image/chat-image.component';
import {
  MessageAttachments,
  type AttachmentView,
} from '@/modules/bots/presentation/message-attachments/message-attachments.component';
import { inputValue } from '@/modules/bots/presentation/input-value';
import { SwipeGestures } from '@/modules/bots/presentation/chat-page/swipe-gestures.directive';
import { MarkdownPipe } from '@/modules/bots/presentation/chat-page/markdown.pipe';
import { MentionChips } from '@/modules/bots/presentation/chat-page/mention-chips.directive';
import { LearnedSkillsPipe } from '@/modules/bots/presentation/chat-page/learned-skills';
import {
  InterfacesPipe,
  ListedAttachmentsPipe,
  YoutubeLinksPipe,
} from '@/modules/bots/presentation/chat-page/interfaces.pipe';
import { MessageInterface } from '@/modules/bots/presentation/message-interface/message-interface.component';
import { MiniPlayer } from '@/modules/bots/presentation/mini-player/mini-player.component';
import { YoutubeCard } from '@/modules/bots/presentation/youtube-card/youtube-card.component';
import { QuickPlay } from '@/modules/bots/core/rules/quick-play';
import {
  McpSignInCard,
  mcpSignInNames,
} from '@/modules/bots/presentation/mcp-sign-in-card/mcp-sign-in-card.component';
import { ModelPicker } from '@/modules/bots/presentation/model-picker/model-picker.component';
import { runningModelLabel } from '@/modules/bots/presentation/model-picker/model-sections';
import { HostMcpPanel } from '@/modules/bots/presentation/host-mcp/host-mcp.component';
import { ProviderUsagePanel } from '@/modules/bots/presentation/provider-usage/provider-usage.component';
import { ProviderUsageFacade } from '@/modules/bots/application/facades/provider-usage.facade';
import { ProviderSignInFacade } from '@/modules/bots/application/facades/provider-sign-in.facade';
import { UpdateBadge } from '@/modules/bots/presentation/update-badge/update-badge.component';
import { AwayRecap } from '@/modules/bots/presentation/away-recap/away-recap.component';
import { SearchFacade } from '@/modules/bots/application/facades/search.facade';
import { MessageTarget, showMessage } from '@/modules/bots/core/rules/message-target';
import { ClientShortcuts } from '@/core/client-shortcuts';

import { WorkingRow } from '@/modules/bots/presentation/working-row/working-row.component';

const copyShownMs = 1500;
const nearEdgePx = 160;
const showEarlierPx = 400;
const trimAfterPages = 3;

const sketchTagStart = sketchTag('');
const boardTagStart = boardTag('');

@Component({
  selector: 'fauve-chat-page',
  host: { '(document:keydown.escape)': 'escapeRoute($event)' },
  imports: [
    HarnessLogo,
    CdkScrollable,
    ContextGauge,
    WorkActor,
    Vignette,
    Forge,
    TransferDialog,
    MachineControlBanner,
    ActivityBadge,
    ActivityEntry,
    ShoppingListView,
    PluginsDialog,
    MessageQuickActions,
    MessageReactions,
    ReactionChoices,
    ApprovalCard,
    AttachmentViewer,
    BotAvatar,
    HandoffButton,
    GolemGaze,
    BotList,
    DeleteBotDialog,
    BrowserControl,
    BotPanel,
    ChatComposer,
    ChatImage,
    SwipeGestures,
    LearnedSkillsPipe,
    MarkdownPipe,
    MentionChips,
    InterfacesPipe,
    ListedAttachmentsPipe,
    YoutubeLinksPipe,
    MessageInterface,
    MessageAttachments,
    MiniPlayer,
    YoutubeCard,
    RouterLink,
    NgTemplateOutlet,
    WorkingRow,
    ModelPicker,
    McpSignInCard,
    HostSignIn,
    HostMcpPanel,
    ProviderUsagePanel,
    UpdateBadge,
    HostUpdateCard,
    AwayRecap,
    SessionStrip,
    RouteChoiceCard,
    WorkspaceSwitch,
    SidePanelGrid,
    SidePanelResize,
    SidePanelToggle,
  ],
  providers: [ShoppingFacade, sketchesProviders(), GolemFocusFacade],
  templateUrl: './chat-page.component.html',
  styleUrls: [
    './chat-page.component.css',
    './chat-page.tabs.css',
    './chat-page.transcript.css',
    './chat-page.queue.css',
    './chat-page.solo.css',
    './chat-page.loading.css',
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChatPage implements AttachmentView {
  protected readonly tr = translate;

  readonly shopping = inject(ShoppingFacade);
  readonly shoppingMessage = computed(
    () =>
      this.shownMessages()
        .filter(
          (message) =>
            message.role === 'assistant' &&
            (message.shoppingListId || message.content.startsWith(shoppingReply + ' · ')),
        )
        .at(-1)?.id,
  );
  readonly update = inject(UpdateCheck);
  private readonly connection = inject(GatewayConnection);
  private readonly facade = inject(BotsFacade);
  private readonly providerUsage = inject(ProviderUsageFacade);
  private readonly providerSignIn = inject(ProviderSignInFacade);
  private readonly router = inject(Router);
  protected readonly sessions = inject(SessionsFacade);
  private readonly tags = inject(TagsFacade);
  private readonly serverIcons = inject(ServerIconFacade);
  private readonly sidebar = inject(SidebarState);
  private readonly contextMenu = inject(ContextMenu);
  private readonly quickPlay = inject(QuickPlay);
  readonly preferences = inject(Preferences);
  private readonly injector = inject(Injector);
  private readonly secrets = inject(SecretsUseCase);
  private readonly computers = inject(ComputersFacade, { optional: true });
  private computersAsked = false;

  private readonly wantedMessage = inject(MessageTarget);
  readonly search = inject(SearchFacade, { optional: true });
  private readonly keys = inject(ClientShortcuts);
  readonly searchShortcut = computed(() => this.keys.label('search'));

  readonly friendlySkillName = friendlySkillName;
  readonly creating = signal(false);
  readonly query = signal('');
  readonly draftUrl = signal(this.connection.url());
  readonly draftToken = signal('');
  readonly draftServerName = signal('');
  readonly draftPairingCode = signal('');
  readonly connectError = signal<string | null>(null);
  readonly keychainError = this.connection.keychainError;
  readonly bots = this.facade.bots;
  protected readonly scope = computed(() => this.solo?.scope?.() ?? null);
  protected readonly contextual = computed(() => !!this.scope() || !!this.sessions.filter());
  readonly messages = computed(() =>
    forPlace(this.facade.messages(), this.scope(), this.sessions.filter()),
  );
  readonly quickLength = messageMaxLength - '/btw '.length;
  readonly quickFor = signal<string | null>(null);
  private readonly quickField = viewChild<ElementRef<HTMLInputElement>>('quickField');

  openQuickAsk(id: string): void {
    this.quickFor.set(id);
    afterNextRender(() => this.quickField()?.nativeElement.focus(), { injector: this.injector });
  }

  askNow(event: Event, message: ChatMessage, text: string): void {
    event.preventDefault();
    const question = text.trim();
    if (question && this.facade.send('/btw ' + question, undefined, message)) {
      this.quickFor.set(null);
      this.sessions.clearFilter();
    }
  }

  readonly sessionMarks = computed(() => {
    const known = this.sessions.byId();
    const marks = new Map<string, GolemSession>();
    let previous: string | undefined;
    for (const message of this.shownMessages()) {
      const session = message.sessionId === undefined ? undefined : known.get(message.sessionId);
      if (session !== undefined && message.sessionId !== previous) {
        marks.set(message.id, session);
      }
      previous = message.sessionId;
    }
    return marks;
  });
  readonly routeChoices = computed(() => {
    const choices = this.sessions.choices();
    if (choices.length === 0) {
      return [];
    }
    const rows = new Map(this.messages().map((message) => [message.id, message] as const));
    return choices.flatMap((choice) => {
      const message = rows.get(choice.messageId);
      if (!message && !this.contextual() && this.facade.isCallRequest(choice.messageId)) {
        return [{ ...choice, excerpt: translate('Voice call') }];
      }
      return message === undefined
        ? []
        : [{ ...choice, excerpt: messageExcerpt(message.content, 80) }];
    });
  });
  readonly sessionStateLabel = sessionStateLabel;
  private readonly windowAnchor = signal<string | null>(null);
  readonly earlierCount = computed(() => windowStart(this.messages(), this.windowAnchor()));
  readonly shownMessages = computed(() => {
    const start = this.earlierCount();
    return start === 0 ? this.messages() : this.messages().slice(start);
  });
  private showingEarlier = false;
  readonly signInNames = computed(() =>
    mcpSignInNames(
      this.messages()
        .filter((message) => message.role === 'assistant')
        .map((message) => message.content),
    ),
  );
  readonly liveStatus = this.facade.liveStatus;
  readonly error = computed(() => this.facade.errorFor(this.scope(), this.sessions.filter()));
  readonly chatSignIn = computed(() => {
    const out = this.facade.signedOutFor(this.scope(), this.sessions.filter());
    return out !== null && this.hostSignInAgents().includes(out.agent) ? out : null;
  });
  readonly selectedBotId = this.facade.selectedBotId;
  readonly chatApprovals = computed(() => {
    const approvals = this.solo?.approvals?.() ?? this.facade.chatApprovals();
    const session = this.sessions.filter();
    if (!session) return approvals;
    const live = this.facade.liveApproval();
    return live && this.facade.sendingTurn()?.sessionId === session
      ? approvals.filter((approval) => approval.id === live.id)
      : [];
  });
  readonly connectionStatus = this.facade.connectionStatus;
  protected readonly connectionProblem = this.facade.connectionProblem;
  protected readonly historyStatus = this.facade.historyStatus;
  protected readonly loadingMessages = computed(
    () =>
      !this.offline() &&
      !this.facade.messages().length &&
      !this.awaiting().length &&
      (this.historyStatus() === 'loading' ||
        (!this.selectedBotId() && (this.connectionStatus() === null || this.solo !== null))),
  );

  protected retryMessages(): void {
    this.facade.retryMessages();
  }

  readonly modelLabel = this.facade.botModelLabel;
  readonly models = this.facade.models;
  readonly modelsLoaded = this.facade.modelsLoaded;
  readonly loadingEfforts = this.facade.loadingEfforts;
  readonly modelsError = this.facade.modelsError;
  readonly modelsSignedOut = this.facade.modelsSignedOut;
  readonly hostSignIn = this.providerSignIn.signIn;
  readonly hostSignInAgents = computed(() =>
    this.providerUsage
      .providers()
      .filter((provider) => provider.canSignIn)
      .map((provider) => provider.id),
  );
  readonly browsing = this.facade.browsing;
  readonly signIns = this.facade.signIns;
  readonly signingIn = this.facade.signingIn;
  readonly signInError = this.facade.signInError;
  readonly signInsFailed = this.facade.signInsFailed;
  readonly saving = this.facade.saving;
  readonly saveError = this.facade.saveError;
  readonly agents = this.facade.agents;
  readonly agentsFailed = this.facade.agentsFailed;
  readonly offline = this.facade.offline;
  readonly queued = this.facade.queued;
  readonly delivering = this.facade.delivering;
  readonly steering = this.facade.steering;
  readonly inflight = this.facade.inflight;
  private inConversation(entry: OutboxEntry): boolean {
    const session = this.sessions.filter();
    return (!session || entry.sessionId === session) && belongsHere(entry.viewing, this.scope());
  }

  readonly awaiting = computed(() =>
    [...this.queued(), ...this.inflight()].filter(
      (row) => !row.voiceCallId && this.inConversation(row),
    ),
  );

  carried(entry: OutboxEntry): string | null {
    if (entry.image === true || entry.screenshotPng !== undefined) {
      return translate('Image');
    }
    return entry.file ?? (entry.attachments?.map((file) => file.name).join(', ') || null);
  }
  readonly inflightIds = computed(() => new Set(this.inflight().map((entry) => entry.id)));
  readonly sendingEntry = (entry: { readonly id: string }): boolean =>
    this.inflightIds().has(entry.id) ||
    this.delivering() === entry.id ||
    this.steering() === entry.id;
  readonly queuedSummary = computed(() => {
    const total = this.contextual()
      ? this.queued().filter((entry) => this.inConversation(entry)).length
      : this.facade.queuedTotal();
    if (total === 0) {
      return null;
    }
    const elsewhere = this.contextual() ? 0 : total - this.queued().length;
    return (
      (total === 1
        ? translate('1 message waiting to send')
        : translate('{0} messages waiting to send', total)) +
      (elsewhere > 0 ? translate(' ({0} for other agents)', elsewhere) : '')
    );
  });
  readonly picker = signal<{
    readonly messageId: string;
    readonly kind: 'react' | 'forward' | 'move';
  } | null>(null);
  readonly moveTargets = (message: ChatMessage): readonly GolemSession[] =>
    this.sessions.open().filter((session) => session.id !== message.sessionId);
  readonly forwardTargets = computed(() =>
    this.solo !== null ? [] : this.bots().filter((bot) => bot.id !== this.selectedBotId()),
  );
  readonly sketchTitles = this.tags.titles;
  readonly boardTitles = this.tags.boardTitles;
  readonly botNames = computed(() => this.bots().map((bot) => bot.name), {
    equal: (a, b) => a.length === b.length && a.every((name, index) => name === b[index]),
  });
  readonly chipBots = this.facade.chipBots;
  readonly selectedBot = computed(
    () => this.bots().find((bot) => bot.id === this.selectedBotId()) ?? null,
  );
  readonly botColors = computed(() => {
    const bot = this.selectedBot();
    if (bot === null) {
      return null;
    }
    const look = mascotAppearance(bot.id, bot.appearance);
    return {
      bubble: botBubble(look.eyes, this.preferences.theme().colors.bubble),
      edge: look.eyes,
    };
  });
  readonly botBubble = (color: string): string =>
    botBubble(color, this.preferences.theme().colors.bubble);
  readonly handoffs = computed(() => handoffRows(this.shownMessages(), this.chipBots()));
  readonly letters = computed(() => {
    const letters = new Map<
      string,
      BotLetter & {
        peek: string;
        botId: string;
        look: ReturnType<typeof mascotAppearance>;
      }
    >();
    for (const message of this.shownMessages()) {
      const letter = message.role === 'user' ? botLetter(message.content) : null;
      if (letter === null) {
        continue;
      }
      const sender = this.bots().find((bot) => nameKey(bot.name) === nameKey(letter.from));
      const botId = sender?.id ?? letter.from;
      letters.set(message.id, {
        ...letter,
        peek: senderPreview(letter),
        botId,
        look: mascotAppearance(botId, sender?.appearance ?? null),
      });
    }
    return letters;
  });
  readonly openLetters = signal<ReadonlySet<string>>(new Set());
  private readonly imageSizes = signal<ReadonlyMap<string, ImageSize>>(new Map());
  readonly shownImageSize = computed(() => shownImageSize(this.preferences.imageSize()));
  readonly selectedModel = computed(() => this.selectedBot()?.model ?? null);
  readonly headerModel = computed(() =>
    runningModelLabel(this.models(), this.selectedModel(), this.modelLabel()),
  );
  readonly selectedEffort = computed(() => this.selectedBot()?.effort ?? null);
  readonly server = computed(() => {
    const record = activeRecord({
      activeId: this.connection.activeId(),
      connections: this.connection.connections(),
    });
    return sidebarConnection(
      record === null ? null : record.name,
      this.connectionStatus(),
      this.serverIcons.name(),
    );
  });
  readonly serverInitials = computed(() => serverInitials(this.server().name));
  readonly serverIcon = this.serverIcons.icon;
  private readonly iconServer = computed(
    () => `${this.connection.activeId() ?? ''} ${this.connection.url()}`,
  );
  private readonly iconServerConnected = computed(() => this.server().state === 'connected');
  readonly serverLabel = computed(() => {
    const state = this.server().state;
    if (state === 'connected') {
      return translate('Connected');
    }
    if (state === 'checking') {
      return translate('Checking');
    }
    return translate('Unavailable');
  });
  readonly showPrompt = computed(
    () =>
      this.connection.connections().length === 0 ||
      (!this.offline() &&
        needsConnectPrompt(this.connection.connections().length, this.connectionStatus())),
  );
  readonly showStatus = computed(() => {
    const status = this.connectionStatus();
    if (status === null) {
      return false;
    }
    return !(this.connection.connections().length === 0 && status.startsWith('Connected to '));
  });
  protected readonly solo = inject(SOLO_CHAT);
  protected readonly bookmarks = inject(BookmarksFacade, { optional: true });
  readonly sidebarOpen = computed(() => this.solo === null && this.sidebar.open());
  readonly phone = this.sidebar.phone;
  readonly panelOpen = this.sidebar.panelOpen;
  readonly panelTab = this.sidebar.panelTab;
  readonly golemMenu = computed(() => golemMenu(this.facade.context(), this.sidebar.openTabs()));
  private readonly golemPopover = viewChild<ElementRef<HTMLElement>>('golemPopover');
  readonly busyIds = this.facade.busyIds;
  private readonly visibleTurns = computed(() =>
    forPlace(this.facade.openTurns(), this.scope(), this.sessions.filter()),
  );
  protected readonly receipts = computed(() =>
    this.solo
      ? companionReceipts(
          this.shownMessages(),
          this.visibleTurns(),
          this.facade.sendingTurn()?.receipts,
          this.sessions.queued(),
        )
      : null,
  );
  readonly working = computed(() => {
    if (this.contextual()) return this.visibleTurns().length > 0 && !this.chatApprovals().length;
    const id = this.selectedBotId();
    if (id === null || !this.facade.turnIds().has(id) || this.facade.liveApproval() !== null) {
      return false;
    }
    return !(this.facade.elsewhereIds().has(id) && this.chatApprovals().length > 0);
  });
  readonly workingStatus = computed(() => {
    const id = this.selectedBotId();
    const status = this.liveStatus();
    return status === null && id !== null && this.facade.elsewhereIds().has(id)
      ? translate('Working on it')
      : status;
  });
  private readonly turnStartedAt = signal(0);
  readonly lastTurnResult = this.facade.lastTurnResult;
  readonly resultText = {
    get done() {
      return translate('Reply received');
    },
    get interrupted() {
      return translate('Stopped');
    },
    get error() {
      return translate('Could not finish');
    },
  };
  readonly workingRows = computed(() => {
    const open = this.visibleTurns();
    const stopping = this.facade.stoppingTurn();
    const source = this.facade.statusSource();
    const requestId = this.facade.sendingTurn()?.id;
    const hasOwnRow = (turn: BotTurn) =>
      this.contextual() ||
      turn.sessionId !== undefined ||
      turn.kind === 'ask' ||
      turn.kind === 'tag';
    const turns = open.filter(hasOwnRow);
    if (turns.length === 0) {
      return [
        {
          key: requestId ?? open[0]?.id ?? 'turn',
          preview: undefined,
          status: this.workingStatus(),
          source,
          stopping: stopping !== null,
          label: open[0]?.label ?? null,
          startedAt: this.turnStartedAt(),
        },
      ];
    }
    const plain = open.find((turn) => !hasOwnRow(turn));
    return [
      ...turns.map((turn) => ({
        key: turn.id,
        stopping: turn.id === stopping,
        source: undefined,
        preview: turn.preview,
        status: turn.status ?? translate('Working on it'),
        label: turn.label,
        startedAt: Date.parse(turn.startedAt),
      })),
      ...(plain === undefined
        ? []
        : [
            {
              key: requestId ?? plain.id,
              source,
              stopping: plain.id === stopping,
              preview: undefined,
              status: this.workingStatus(),
              label: plain.label,
              startedAt: Date.parse(plain.startedAt),
            },
          ]),
    ];
  });
  private readonly workStartedAt = new Map<string, number>();
  private readonly transcript = viewChild<ElementRef<HTMLOListElement>>('transcript');
  readonly awayFromFirst = signal(false);
  readonly awayFromLatest = signal(false);
  private lastScrolledBot: string | null = null;
  private readonly stick = new StickToBottom();
  private lastSends = this.facade.sends();
  private revealing: { readonly messageId: string; readonly reaction: MessageReaction } | null =
    null;
  readonly screenshotUrls = signal<Readonly<Record<string, string>>>({});
  private readonly screenshotBlobs = signal<Readonly<Record<string, Blob | null>>>({});
  readonly pictures = computed<ReadonlyMap<string, MessageAttachment>>(() => {
    const blobs = this.screenshotBlobs();
    const pictures = new Map<string, MessageAttachment>();
    for (const message of this.messages()) {
      const id = message.screenshotId;
      if (id !== null && !pictures.has(id)) {
        pictures.set(id, pictureFile(id, message.role, blobs[id]?.size ?? 0));
      }
    }
    return pictures;
  });
  private readonly attachmentUrls = signal<Readonly<Record<string, string>>>({});
  private readonly attachmentBlobs = signal<Readonly<Record<string, Blob | null>>>({});
  private readonly attachmentPreviewUrls = signal<Readonly<Record<string, SafeResourceUrl | null>>>(
    {},
  );
  private readonly sanitizer = inject(DomSanitizer);
  private readonly destroyRef = inject(DestroyRef);
  readonly previewingAttachment = signal<string | null>(null);
  readonly outside = new AttachmentOpener(
    (file) => this.attachmentBlob(file),
    (file) => (pictureScreenshotId(file.id) === null ? null : this.attachmentSrc(file)),
  );
  private readonly viewingAttachmentId = signal<string | null>(null);
  readonly viewingAttachment = computed<MessageAttachment | null>(() => {
    const id = this.viewingAttachmentId();
    const picture = id === null ? null : pictureScreenshotId(id);
    if (picture !== null) {
      return this.pictures().get(picture) ?? null;
    }
    return id === null
      ? null
      : (this.messages()
          .flatMap((message) => message.attachments ?? [])
          .find((file) => file.id === id) ?? null);
  });
  private readonly requestedAttachments = new Set<string>();
  private readonly requestedScreenshots = new Set<string>();
  private attachmentGeneration = 0;
  private readonly copyStates = signal<Readonly<Record<string, CopyOutcome>>>({});
  private readonly copyResets = new Map<string, ReturnType<typeof setTimeout>>();
  readonly copyAnnouncement = signal('');

  constructor() {
    effect(() => {
      if (
        this.shownMessages().some(
          (message) =>
            message.content.includes(sketchTagStart) || message.content.includes(boardTagStart),
        )
      ) {
        untracked(() => this.tags.ensure());
      }
    });
    this.update.start();
    effect(() => {
      const all = this.messages();
      const anchor = this.windowAnchor();
      if (all.length === 0) {
        // A place can hide the private transcript without closing the page of history we opened.
        if (!this.scope()) this.windowAnchor.set(null);
      } else if (anchor === null || !all.some((message) => message.id === anchor)) {
        this.windowAnchor.set(all[windowStart(all, null)].id);
      }
    });
    let shownBefore: boolean | null = null;
    effect(() => {
      const listShown = this.sidebarOpen();
      if (!this.phone() || shownBefore === null || shownBefore === listShown) {
        shownBefore = listShown;
        return;
      }
      shownBefore = listShown;
      afterNextRender(
        () =>
          document
            .querySelector<HTMLElement>(listShown ? 'aside .home-title' : '.tabbar button.back')
            ?.focus({ preventScroll: true }),
        { injector: this.injector },
      );
    });
    effect(() => {
      const server = this.iconServer();
      const connected = this.iconServerConnected();
      untracked(() => this.serverIcons.follow(server, connected));
      this.shopping.follow(server, connected);
    });
    effect(() => {
      this.selectedBotId();
      untracked(() => this.releaseAttachments());
    });
    this.destroyRef.onDestroy(() => this.releaseAttachments());
    effect(() => {
      this.selectedBotId();
      this.picker.set(null);
      this.revealing = null;
      this.previewingAttachment.set(null);
      this.viewingAttachmentId.set(null);
    });
    effect(() => {
      if (this.picker() !== null) {
        afterNextRender(
          () => {
            const strip = document.querySelector<HTMLElement>('.message-picker');
            reveal(strip);
            strip?.querySelector('button')?.focus({ preventScroll: true });
          },
          { injector: this.injector },
        );
      }
    });
    effect(() => {
      const target = this.revealing;
      const message = this.messages().find((entry) => entry.id === target?.messageId);
      if (target === null || !message?.reactions?.includes(target.reaction)) {
        return;
      }
      this.revealing = null;
      afterNextRender(
        () =>
          reveal(
            document.querySelector<HTMLElement>(
              `li[data-message-id="${CSS.escape(target.messageId)}"] .message-reactions`,
            ),
          ),
        { injector: this.injector },
      );
    });
    effect(() => {
      const busy = this.facade.turnIds();
      const now = Date.now();
      for (const id of busy) {
        if (!this.workStartedAt.has(id)) {
          this.workStartedAt.set(id, now);
        }
      }
      for (const id of [...this.workStartedAt.keys()]) {
        if (!busy.has(id)) {
          this.workStartedAt.delete(id);
        }
      }
    });
    effect(() => {
      const botId = this.selectedBotId();
      if (botId === null || !this.working()) {
        return;
      }
      const start =
        this.facade.sendingTurn()?.startedAt ?? this.workStartedAt.get(botId) ?? Date.now();
      this.workStartedAt.set(botId, start);
      this.turnStartedAt.set(start);
    });
    effect(() => {
      this.messages();
      this.awaiting();
      this.chatApprovals();
      const botId = this.selectedBotId();
      const sends = this.facade.sends();
      const switched = botId !== this.lastScrolledBot;
      this.lastScrolledBot = botId;
      const sent = sends !== this.lastSends;
      this.lastSends = sends;
      if (switched || sent) {
        this.stick.follow();
      }
      const list = this.transcript()?.nativeElement;
      const nearBottom = list !== undefined && isAtBottom(list, nearEdgePx);
      if (
        nearBottom &&
        untracked(() => this.shownMessages().length) > trimAfterPages * transcriptPage
      ) {
        this.windowAnchor.set(null);
      }
      if (list !== undefined) {
        queueMicrotask(() => {
          if (this.stick.shouldPin) {
            this.pinToLatest(list);
          }
          this.measureEdges(list);
        });
      }
    });
    effect(() => {
      const wanted = this.wantedMessage.wanted();
      if (wanted?.kind !== 'chat' || wanted.placeId !== this.selectedBotId()) return;
      const index = this.messages().findIndex((message) => message.id === wanted.id);
      if (index !== -1) {
        untracked(() => this.reveal(wanted.id, index));
      } else if (this.sessions.filter() && this.facade.messages().some((m) => m.id === wanted.id)) {
        this.sessions.clearFilter();
      }
    });
    effect((onCleanup) => {
      const list = this.transcript()?.nativeElement;
      if (list !== undefined) {
        onCleanup(
          watchReaderScroll(list, this.stick, () => {
            this.measureEdges(list);
            if (list.scrollTop < showEarlierPx) this.showEarlier();
          }),
        );
      }
    });
    effect((onCleanup) => {
      const list = this.transcript()?.nativeElement;
      if (list === undefined || typeof ResizeObserver === 'undefined') {
        return;
      }
      const observer = new ResizeObserver(() => {
        if (this.stick.shouldPin) {
          this.pinToLatest(list);
        }
        this.measureEdges(list);
      });
      const rows = new MutationObserver((records) => {
        for (const record of records) {
          record.addedNodes.forEach((node) => node instanceof Element && observer.observe(node));
          record.removedNodes.forEach(
            (node) => node instanceof Element && observer.unobserve(node),
          );
        }
      });
      observer.observe(list);
      for (const row of Array.from(list.children)) {
        observer.observe(row);
      }
      rows.observe(list, { childList: true });
      onCleanup(() => {
        rows.disconnect();
        observer.disconnect();
      });
    });
    let revealedPreview: string | null = null;
    effect(() => {
      const id = this.previewingAttachment();
      if (id === null) {
        revealedPreview = null;
        return;
      }
      if (id === revealedPreview || !this.attachmentPreviewUrls()[id]) {
        return;
      }
      revealedPreview = id;
      afterNextRender(
        () => {
          reveal(document.getElementById(`attachment-${id}`));
          const list = this.transcript()?.nativeElement;
          if (list !== undefined) {
            this.measureEdges(list);
          }
        },
        { injector: this.injector },
      );
    });
    effect(() => {
      const shown = this.shownMessages();
      const visibleAttachments = new Set<string>();
      const files: MessageAttachment[] = [];
      for (const message of shown) {
        for (const file of message.attachments ?? []) {
          if (!visibleAttachments.has(file.id)) {
            visibleAttachments.add(file.id);
            if (!this.requestedAttachments.has(file.id)) {
              files.push(file);
            }
          }
        }
      }
      const viewing = untracked(() => this.viewingAttachmentId());
      untracked(() => this.pruneAttachments(visibleAttachments, viewing));
      const base = this.connection.url();
      const chat = this.selectedBotId();
      const generation = this.attachmentGeneration;
      for (const file of files) {
        this.requestedAttachments.add(file.id);
        void loadAttachment(attachmentUrl(base, file)).then(
          (blob) => {
            if (
              this.destroyRef.destroyed ||
              this.selectedBotId() !== chat ||
              this.attachmentGeneration !== generation
            ) {
              return;
            }
            const url = blob === null ? null : URL.createObjectURL(shownAttachmentBlob(file, blob));
            this.attachmentBlobs.update((current) => ({ ...current, [file.id]: blob }));
            this.attachmentUrls.update((current) => {
              const previous = current[file.id];
              if (previous && previous !== url && typeof URL.revokeObjectURL === 'function') {
                URL.revokeObjectURL(previous);
              }
              return { ...current, [file.id]: url ?? '' };
            });
            this.attachmentPreviewUrls.update((current) => ({
              ...current,
              [file.id]: url === null ? null : this.sanitizer.bypassSecurityTrustResourceUrl(url),
            }));
          },
          () => {
            if (
              this.destroyRef.destroyed ||
              this.selectedBotId() !== chat ||
              this.attachmentGeneration !== generation
            ) {
              return;
            }
            this.attachmentBlobs.update((current) => ({ ...current, [file.id]: null }));
            this.attachmentUrls.update((current) => ({ ...current, [file.id]: '' }));
            this.attachmentPreviewUrls.update((current) => ({ ...current, [file.id]: null }));
          },
        );
      }
    });
    effect(() => {
      const shown = this.shownMessages();
      const visibleScreenshots = new Set<string>();
      const pending: string[] = [];
      for (const message of shown) {
        const id = message.screenshotId;
        if (id !== null && !visibleScreenshots.has(id)) {
          visibleScreenshots.add(id);
          if (
            !this.requestedScreenshots.has(id) &&
            untracked(() => this.screenshotUrls()[id]) === undefined
          ) {
            pending.push(id);
          }
        }
      }
      const viewingId = untracked(() => this.viewingAttachmentId());
      const viewingScreenshot = viewingId === null ? null : pictureScreenshotId(viewingId);
      untracked(() => this.pruneScreenshots(visibleScreenshots, viewingScreenshot));
      const base = this.connection.url();
      const token = this.connection.token();
      const chat = this.selectedBotId();
      const generation = this.attachmentGeneration;
      for (const id of pending) {
        this.requestedScreenshots.add(id);
        void loadScreenshotBlob(base, token, id).then(
          (blob) => {
            if (
              this.destroyRef.destroyed ||
              this.selectedBotId() !== chat ||
              this.attachmentGeneration !== generation
            ) {
              return;
            }
            const url = blob === null ? '' : URL.createObjectURL(blob);
            this.screenshotBlobs.update((current) => ({ ...current, [id]: blob }));
            this.screenshotUrls.update((current) => {
              const previous = current[id];
              if (previous && previous !== url && typeof URL.revokeObjectURL === 'function') {
                URL.revokeObjectURL(previous);
              }
              return { ...current, [id]: url };
            });
          },
          () => {
            if (
              this.destroyRef.destroyed ||
              this.selectedBotId() !== chat ||
              this.attachmentGeneration !== generation
            ) {
              return;
            }
            this.screenshotBlobs.update((current) => ({ ...current, [id]: null }));
            this.screenshotUrls.update((current) => ({ ...current, [id]: '' }));
          },
        );
      }
    });
    void this.connection.prepare().then(() => {
      this.draftUrl.set(this.connection.url());
      if (this.connection.connections().length > 0) {
        this.facade.loadBots();
      }
    });
  }

  browse(agent: string | null, model?: string | null): void {
    this.facade.browseProvider(agent, model);
  }

  choose(choice: { readonly agent: string; readonly model: string | null }): void {
    this.facade.chooseModel(choice.agent, choice.model);
  }

  setModel(model: string | null): void {
    this.facade.setModel(model);
  }

  showEarlier(): void {
    const anchor = earlierAnchor(this.messages(), this.earlierCount());
    if (anchor === null || this.showingEarlier) {
      return;
    }
    const list = this.transcript()?.nativeElement;
    const before = list === undefined ? null : { height: list.scrollHeight, top: list.scrollTop };
    this.showingEarlier = true;
    this.windowAnchor.set(anchor);
    afterNextRender(
      () => {
        this.showingEarlier = false;
        if (list !== undefined && before !== null) {
          list.scrollTop = before.top + (list.scrollHeight - before.height);
          this.stick.placed(list);
          this.measureEdges(list);
        }
      },
      { injector: this.injector },
    );
  }

  private reveal(id: string, index: number): void {
    this.wantedMessage.want(null);
    this.showingEarlier = true;
    this.windowAnchor.set(this.messages()[Math.max(0, index - 10)]?.id ?? id);
    afterNextRender(
      () => {
        this.showingEarlier = false;
        const list = this.transcript()?.nativeElement;
        if (list !== undefined && showMessage(list, this.handoffs().foldedInto.get(id) ?? id)) {
          this.stick.jumped(list);
          this.measureEdges(list);
        }
      },
      { injector: this.injector },
    );
  }

  jumpToFirst(): void {
    const first = this.messages()[0];
    if (this.earlierCount() === 0 || first === undefined) {
      this.scrollTranscript(() => 0);
      return;
    }
    this.showingEarlier = true;
    this.windowAnchor.set(first.id);
    afterNextRender(
      () => {
        this.showingEarlier = false;
        this.scrollTranscript(() => 0);
      },
      { injector: this.injector },
    );
  }

  jumpToLatest(): void {
    this.scrollTranscript((list) => list.scrollHeight);
  }

  private scrollTranscript(top: (list: HTMLOListElement) => number): void {
    const list = this.transcript()?.nativeElement;
    if (list !== undefined) {
      list.scrollTop = top(list);
      this.stick.jumped(list);
      this.measureEdges(list);
    }
  }

  private pinToLatest(list: HTMLOListElement): void {
    list.scrollTop = list.scrollHeight;
    this.stick.placed(list);
  }

  private holdPlace(): void {
    this.stick.release();
  }

  private measureEdges(list: HTMLOListElement): void {
    this.awayFromFirst.set(list.scrollTop >= nearEdgePx);
    this.awayFromLatest.set(!isAtBottom(list));
  }

  retryModels(): void {
    this.facade.retryModels();
  }

  startHostSignIn(agent: string): void {
    this.providerSignIn.start(agent);
  }

  submitHostSignInCode(code: string): void {
    this.providerSignIn.submitCode(code);
  }

  confirmHostSignIn(): void {
    this.providerSignIn.confirm();
  }

  cancelHostSignIn(): void {
    this.providerSignIn.cancel();
  }

  loadSignIns(agent: string): void {
    this.facade.loadSignIns(agent);
  }

  signIn(request: {
    readonly agent: string;
    readonly account: string;
    readonly key: string;
  }): void {
    this.facade.signIn(request.agent, request.account, request.key);
  }

  setEffort(effort: string | null): void {
    this.facade.setEffort(effort);
  }

  onUrl(event: Event): void {
    this.draftUrl.set(inputValue(event));
  }

  onToken(event: Event): void {
    this.draftToken.set(inputValue(event));
  }

  onPairingCode(event: Event): void {
    this.draftPairingCode.set(inputValue(event));
  }

  onServerName(event: Event): void {
    this.draftServerName.set(inputValue(event));
  }

  openCreate(): void {
    this.creating.set(true);
  }

  onQuery(event: Event): void {
    this.query.set(inputValue(event));
  }

  goHome(): void {
    if (this.solo !== null) {
      this.solo.fold();
      return;
    }
    if (this.panelOpen()) {
      this.sidebar.togglePanel();
    }
    this.sidebar.setOpen(true);
  }

  togglePanel(): void {
    this.sidebar.togglePanel();
  }

  placeGolemMenu(event: Event): void {
    const trigger = event.currentTarget;
    const menu = this.golemPopover()?.nativeElement;
    if (!(trigger instanceof HTMLElement) || menu === undefined) {
      return;
    }
    const rect = trigger.getBoundingClientRect();
    menu.style.left = `${Math.max(8, Math.round(rect.left))}px`;
    menu.style.top = `${Math.round(rect.bottom + 6)}px`;
  }

  openPanelTab(tab: PanelTab): void {
    this.sidebar.openPanel(tab);
    this.golemPopover()?.nativeElement.hidePopover?.();
  }

  isCurrentTab(tab: PanelTab): boolean {
    return this.panelOpen() && this.panelTab() === tab;
  }

  openLink(event: Event): void {
    handleRichClick(event, {
      openBot: (tag) => this.openBot(tag),
      openCard: (project, card) => this.openCard(project, card),
      openSketch: (tag) => this.openSketch(tag),
      openBoard: (tag) => this.openBoard(tag),
      playLink: (href, title) => this.quickPlay.playLink(href, title),
    });
  }

  openCard(project: string, card: string): void {
    void this.router.navigate(['/boards'], { queryParams: { project, card } });
  }

  openBot(tag: string): void {
    const wanted = nameKey(tag.replace(/^@/, ''));
    const bot = this.bots().find((entry) => nameKey(entry.name) === wanted);
    if (bot === undefined) {
      return;
    }
    if (this.solo !== null) {
      this.solo.visit(bot.id);
      return;
    }
    this.facade.openBot(bot.id);
  }

  openSketch(tag: string): void {
    const title = taggedSketchTitles(tag, this.sketchTitles())[0];
    const sketch = this.tags.sketches().find((entry) => entry.title === title);
    if (sketch !== undefined) {
      void this.router.navigate(['/sketches', sketch.id]);
    }
  }

  openBoard(tag: string): void {
    const name = taggedBoardNames(tag, this.boardTitles())[0];
    const board = this.tags.boards().find((entry) => entry.name === name);
    if (board !== undefined) {
      void this.router.navigate(['/boards', board.id]);
    }
  }

  private readonly keepers = new Map<string, KeepSecret>();

  keepSecretFor(botId: string): KeepSecret {
    let keep = this.keepers.get(botId);
    if (keep === undefined) {
      keep = async (name, value, target) => {
        await firstValueFrom(this.secrets.saveForGolem(botId, name, value, target));
      };
      this.keepers.set(botId, keep);
    }
    return keep;
  }

  readonly computerName = (id: string): string | null => {
    const computers = this.computers;
    if (computers === null) {
      return null;
    }
    const found = computers.computers().find((computer) => computer.id === id);
    if (found === undefined && !this.computersAsked) {
      this.computersAsked = true;
      queueMicrotask(() => computers.load());
    }
    return found?.name ?? null;
  };

  private readonly composer = viewChild(ChatComposer);

  /** Words to start from. The owner finishes and sends them. */
  addRegion(file: File) {
    this.composer()?.addRegion(file);
  }

  focusComposer(): void {
    this.composer()?.focusDraft();
  }

  prefill(text: string): void {
    this.composer()?.restoreText(text);
  }

  escapeRoute(event: Event): void {
    const choice = this.routeChoices()[0];
    if (
      !choice ||
      event.defaultPrevented ||
      this.sessions.busy() ||
      document.querySelector('dialog[open], [aria-modal="true"], :popover-open')
    )
      return;
    event.preventDefault();
    this.cancelRoute(choice.messageId);
  }
  cancelRoute(messageId: string): void {
    const message = this.facade.messages().find((row) => row.id === messageId);
    if (message)
      this.sessions.pick(messageId, null, () => this.composer()?.restoreText(message.content));
  }
  sendFromInterface(text: string, sessionId?: string): void {
    const target =
      sessionId && this.sessions.open().some((row) => row.id === sessionId) ? sessionId : undefined;
    if (target) this.facade.send(text, undefined, false, target);
    else this.facade.send(text, undefined, false);
  }

  private readonly imageSources = new WeakMap<ChatMessage, (name: string) => string | null>();
  imageSource(message: ChatMessage): (name: string) => string | null {
    let source = this.imageSources.get(message);
    if (source === undefined) {
      source = (name: string): string | null => {
        const file = namedImage(message, name);
        return file === undefined ? null : this.attachmentSrc(file);
      };
      this.imageSources.set(message, source);
    }
    return source;
  }

  private readonly imageOpeners = new WeakMap<ChatMessage, (name: string) => void>();
  imageOpener(message: ChatMessage): (name: string) => void {
    let opener = this.imageOpeners.get(message);
    if (opener === undefined) {
      opener = (name: string): void => {
        const file = namedImage(message, name);
        if (file !== undefined) {
          this.openAttachment(file);
        }
      };
      this.imageOpeners.set(message, opener);
    }
    return opener;
  }

  openSkill(name: string): void {
    this.sidebar.openSkill(name);
  }

  openMemory(): void {
    this.sidebar.openPanel('memory');
  }

  imageSize(key: string): ImageSize {
    return chosenImageSize(this.imageSizes(), key, this.preferences.imageSize());
  }

  setImageSize(key: string, size: ImageSize): void {
    this.holdPlace();
    this.imageSizes.update((sizes) => new Map(sizes).set(key, size));
  }

  toggleLetter(messageId: string): void {
    this.holdPlace();
    this.openLetters.update((open) => {
      const next = new Set(open);
      if (!next.delete(messageId)) {
        next.add(messageId);
      }
      return next;
    });
  }

  isDraft(message: ChatMessage): boolean {
    return message.id === this.facade.draftId();
  }

  undoSend(entryId: string): void {
    this.facade.undoSend(entryId);
  }

  sendNow(entryId: string): void {
    this.facade.sendNow(entryId);
  }

  needsConfirm(entry: OutboxEntry): boolean {
    return needsConfirm(entry);
  }

  replyTo(message: ChatMessage): void {
    if (!this.solo?.reportReply()) this.facade.replyTo(message);
  }

  replyToId(id: string): void {
    const message = this.messages().find((entry) => entry.id === id);
    if (message !== undefined && !this.isDraft(message)) {
      this.replyTo(message);
    }
  }

  moreActions(event: MouseEvent): void {
    openMenuUnder(event);
  }

  readonly transfer = signal<ChatMessage | null>(null);
  readonly transferRows = computed(() =>
    this.facade.messages().filter((row) => !this.isDraft(row)),
  );
  messageMenu(event: MouseEvent, message: ChatMessage): void {
    const copy = copyItem(plainText(message.content));
    if (this.isDraft(message)) {
      this.contextMenu.offer(event, [copy]);
      return;
    }
    const unread = this.selectedBot()?.unread === true;
    const marks = this.bookmarks;
    const mark = marks?.byId().get(message.id);
    this.contextMenu.offer(event, [
      ...answerItems({
        react: () => this.picker.set({ messageId: message.id, kind: 'react' }),
        ...(this.solo?.reportReply() ? {} : { reply: () => this.replyTo(message) }),
        ...(this.forwardTargets().length > 0
          ? { forward: () => this.picker.set({ messageId: message.id, kind: 'forward' }) }
          : {}),
      }),
      ...(marks && !marks.saving()
        ? [
            {
              label: mark?.savedAt ? translate('Remove bookmark') : translate('Save for later'),
              run: () => marks.load({ messageId: message.id, saved: !mark?.savedAt }),
            },
          ]
        : []),
      ...(marks
        ? [
            {
              label: mark?.thread
                ? translate('Open thread · {0}', mark.thread.title)
                : translate('Create a thread'),
              run: () => marks.thread(message),
            },
          ]
        : []),
      { label: translate('Continue in a channel…'), run: () => this.transfer.set(message) },
      ...(message.role === 'user' && message.sessionId !== undefined
        ? [
            {
              label: translate('Move to another session…'),
              run: () => this.picker.set({ messageId: message.id, kind: 'move' }),
            },
          ]
        : []),
      copy,
      {
        label: this.preferences.showTimes() ? translate('Hide times') : translate('Show times'),
        run: () => this.preferences.showTimes.update((shown) => !shown),
      },
      {
        label: unread ? translate('Mark read') : translate('Mark unread'),
        run: () => this.facade.updateBot(message.botId, { read: unread }),
      },
      { label: translate('Delete message'), run: () => this.facade.deleteMessage(message) },
    ]);
  }

  moveTo(message: ChatMessage, to: RouteTarget): void {
    this.picker.set(null);
    this.sessions.pick(message.id, to);
  }

  react(message: ChatMessage, reaction: MessageReaction): void {
    this.picker.set(null);
    this.revealing = message.reactions?.includes(reaction)
      ? null
      : { messageId: message.id, reaction };
    this.facade.react(message, reaction);
  }

  forward(message: ChatMessage, botId: string): void {
    this.picker.set(null);
    this.facade.forward(message, botId);
  }

  messageTime(createdAt: string): string {
    return messageTime(createdAt, new Date());
  }

  quoteOf(messageId: string): string {
    const target = this.facade.messages().find((message) => message.id === messageId);
    return target === undefined ? translate('Deleted message') : messageExcerpt(target.content);
  }

  shotUrl(id: string | null): string | null {
    if (id === null) {
      return null;
    }
    const url = this.screenshotUrls()[id];
    return url !== undefined && url.length > 0 ? url : null;
  }

  attachmentSrc(file: MessageAttachment): string | null {
    const picture = pictureScreenshotId(file.id);
    if (picture !== null) {
      return this.shotUrl(picture);
    }
    const url = this.attachmentUrls()[file.id];
    return url !== undefined && url.length > 0 ? url : null;
  }

  private pruneAttachments(visible: ReadonlySet<string>, viewing: string | null): void {
    const urls = this.attachmentUrls();
    const stale = Object.keys(urls).filter((id) => !visible.has(id) && id !== viewing);
    if (stale.length === 0) {
      return;
    }
    const nextUrls = { ...urls };
    const nextBlobs = { ...this.attachmentBlobs() };
    const nextPreviews = { ...this.attachmentPreviewUrls() };
    for (const id of stale) {
      const url = nextUrls[id];
      if (url && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(url);
      }
      delete nextUrls[id];
      delete nextBlobs[id];
      delete nextPreviews[id];
      this.requestedAttachments.delete(id);
    }
    this.attachmentUrls.set(nextUrls);
    this.attachmentBlobs.set(nextBlobs);
    this.attachmentPreviewUrls.set(nextPreviews);
  }

  private pruneScreenshots(visible: ReadonlySet<string>, viewing: string | null): void {
    const urls = this.screenshotUrls();
    const stale = Object.keys(urls).filter((id) => !visible.has(id) && id !== viewing);
    if (stale.length === 0) {
      return;
    }
    const nextUrls = { ...urls };
    const nextBlobs = { ...this.screenshotBlobs() };
    for (const id of stale) {
      const url = nextUrls[id];
      if (url && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(url);
      }
      delete nextUrls[id];
      delete nextBlobs[id];
      this.requestedScreenshots.delete(id);
    }
    this.screenshotUrls.set(nextUrls);
    this.screenshotBlobs.set(nextBlobs);
  }

  private releaseAttachments(): void {
    this.attachmentGeneration += 1;
    for (const url of Object.values(this.attachmentUrls())) {
      if (url.length > 0 && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(url);
      }
    }
    for (const url of Object.values(this.screenshotUrls())) {
      if (url.length > 0 && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(url);
      }
    }
    this.requestedAttachments.clear();
    this.requestedScreenshots.clear();
    this.attachmentUrls.set({});
    this.attachmentBlobs.set({});
    this.attachmentPreviewUrls.set({});
    this.screenshotUrls.set({});
    this.screenshotBlobs.set({});
    for (const reset of this.copyResets.values()) {
      clearTimeout(reset);
    }
    this.copyResets.clear();
    this.copyStates.set({});
    this.copyAnnouncement.set('');
  }

  openAttachment(file: MessageAttachment): void {
    this.viewingAttachmentId.set(file.id);
  }

  closeAttachment(): void {
    this.viewingAttachmentId.set(null);
  }

  attachmentBlob(file: MessageAttachment): Blob | null | undefined {
    const picture = pictureScreenshotId(file.id);
    return picture === null ? this.attachmentBlobs()[file.id] : this.screenshotBlobs()[picture];
  }

  downloadAttachment(file: MessageAttachment): void {
    if (isTauriRuntime()) {
      if (this.canDownload(file)) {
        openExternal(attachmentDownloadUrl(this.connection.url(), file)).catch(() => undefined);
      }
      return;
    }
    const blob = this.attachmentBlob(file);
    if (blob !== null && blob !== undefined) {
      const picture = pictureScreenshotId(file.id) !== null;
      saveBlob(blob, picture ? copiedFileName(file, blob.type, false) : file.name);
    }
  }

  canDownload(file: MessageAttachment): boolean {
    return !isTauriRuntime() || pictureScreenshotId(file.id) === null;
  }

  copyAttachment(file: MessageAttachment): void {
    const blob = this.attachmentBlob(file);
    if (blob === undefined) {
      return;
    }
    const copy =
      blob === null ? Promise.resolve<CopyOutcome>('failed') : copyAttachment(file, blob);
    void copy.then((outcome) => {
      if (this.attachmentBlob(file) === blob) {
        this.showCopy(file, outcome);
      }
    });
  }

  copyState(file: MessageAttachment): CopyOutcome | null {
    return this.copyStates()[file.id] ?? null;
  }

  copyLabel(file: MessageAttachment): string {
    return copyLabel(this.copyState(file));
  }

  copyHint(file: MessageAttachment): string | null {
    return copyHint(this.copyState(file));
  }

  private showCopy(file: MessageAttachment, outcome: CopyOutcome): void {
    this.copyStates.update((current) => ({ ...current, [file.id]: outcome }));
    this.copyAnnouncement.set(
      `${copyLabel(outcome)} ${file.name}. ${copyHint(outcome) ?? ''}`.trim(),
    );
    clearTimeout(this.copyResets.get(file.id));
    this.copyResets.set(
      file.id,
      setTimeout(() => {
        this.copyResets.delete(file.id);
        this.copyStates.update((current) =>
          Object.fromEntries(Object.entries(current).filter(([id]) => id !== file.id)),
        );
        if (this.copyResets.size === 0) {
          this.copyAnnouncement.set('');
        }
      }, copyShownMs),
    );
  }

  attachmentPreview(file: MessageAttachment): SafeResourceUrl | null {
    return this.attachmentPreviewUrls()[file.id] ?? null;
  }

  toggleAttachmentPreview(file: MessageAttachment): void {
    this.holdPlace();
    this.previewingAttachment.update((current) => (current === file.id ? null : file.id));
  }

  attachmentSize(bytes: number): string {
    return fileSize(bytes);
  }

  async connect(event: Event): Promise<void> {
    event.preventDefault();
    const url = this.draftUrl();
    const code = this.draftPairingCode().trim();
    this.connectError.set(null);
    try {
      if (code.length > 0) {
        await this.connection.pair(url, code, this.draftServerName());
      } else {
        await this.connection.connect(url, this.draftToken(), this.draftServerName());
      }
    } catch (error: unknown) {
      this.connectError.set(
        error instanceof Error ? error.message : translate('The server could not be saved'),
      );
      return;
    }
    this.draftToken.set('');
    this.draftPairingCode.set('');
    this.facade.reconnect();
  }
}

function reveal(element: HTMLElement | null): void {
  const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  element?.scrollIntoView?.({ block: 'nearest', behavior: still ? 'auto' : 'smooth' });
}

function namedImage(message: ChatMessage, name: string): MessageAttachment | undefined {
  const base = name.split('/').pop() ?? name;
  return message.attachments?.find(
    (each) => each.kind === 'image' && (each.name === name || each.name === base),
  );
}
