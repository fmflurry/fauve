import { translate } from '@/core/i18n';
import { ScreenHistory } from '@/core/screen-history';
import { deliveryLabel, type ChannelThreadEntry } from '@/modules/bots/core/rules/channel-outbox';
import {
  ChangeDetectionStrategy,
  Component,
  type ElementRef,
  Injector,
  afterNextRender,
  afterRenderEffect,
  DestroyRef,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, NavigationEnd, Router, RouterLink } from '@angular/router';
import {
  boardTag,
  channelActions,
  channelMessageMaxLength,
  channelNeedsParticipant,
  channelParticipantsMax,
  channelTitleMaxLength,
  type Bot,
  type ChannelMessage,
  type ChannelSummary,
  type MessageReaction,
  mascotAppearance,
  sketchTag,
  taggedBoardNames,
  taggedSketchTitles,
  StickToBottom,
  watchReaderScroll,
} from '@fauve/shared';
import { filter, map, startWith } from 'rxjs';
import { ContextMenu } from '@/context-menu/context-menu';
import { Preferences } from '@/core/preferences';
import { GatewayConnection } from '@/connection/gateway-connection';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { CompanionFacade } from '@/modules/bots/application/facades/companion.facade';
import { ChannelsFacade } from '@/modules/bots/application/facades/channels.facade';
import { ProviderUsageFacade } from '@/modules/bots/application/facades/provider-usage.facade';
import { HostSignIn } from '@/modules/bots/presentation/host-sign-in/host-sign-in.component';
import { TagsFacade } from '@/modules/bots/application/facades/tags.facade';
import { channelsProviders } from '@/modules/bots/channels.providers';
import {
  channelActivity,
  channelWork,
  channelRoleLabel,
  channelSignIns,
  channelStateLabel,
  participantIds,
} from '@/modules/bots/core/rules/channel-view';
import {
  channelWorkers,
  stopConfirmation,
  stopRequestGolem,
  stopStep,
  stopTargetLive,
  type ChannelWorkerView,
  type StopTarget,
} from '@/modules/bots/core/rules/channel-stop';
import { nameKey } from '@/modules/bots/core/rules/name-key';
import { messageTime } from '@/modules/bots/core/rules/row-time';
import { CompanionActivity } from '@/modules/bots/presentation/companion/companion-activity.component';
import { Workbench } from '@/modules/bots/presentation/atelier/workbench.component';
import { GolemPortrait } from '@/modules/bots/presentation/golem-portrait/golem-portrait.component';
import { MachineControlBanner } from '@/modules/bots/presentation/machine-control-banner/machine-control-banner.component';
import {
  ChatComposer,
  type ComposerSender,
} from '@/modules/bots/presentation/chat-composer/chat-composer.component';
import { AttachmentViewer } from '@/modules/bots/presentation/attachment-viewer/attachment-viewer.component';
import { AttachmentShelf } from '@/modules/bots/presentation/message-attachments/attachment-shelf';
import { MessageAttachments } from '@/modules/bots/presentation/message-attachments/message-attachments.component';
import { botBubble } from '@/modules/bots/presentation/chat-page/bot-tint';
import { MarkdownPipe } from '@/modules/bots/presentation/chat-page/markdown.pipe';
import { MentionChips } from '@/modules/bots/presentation/chat-page/mention-chips.directive';
import { ChannelEditDialog } from '@/modules/bots/presentation/channel-edit-dialog/channel-edit-dialog.component';
import { ConfirmDialog } from '@/modules/bots/presentation/confirm-dialog/confirm-dialog.component';
import { inputValue } from '@/modules/bots/presentation/input-value';
import { messageExcerpt } from '@/modules/bots/presentation/message-excerpt';
import { answerItems, copyItem, openMenuUnder } from '@/modules/bots/presentation/message-menu';
import {
  MessageQuickActions,
  MessageReactions,
  ReactionChoices,
} from '@/modules/bots/presentation/message-reactions/message-reactions.component';
import { handleRichClick } from '@/modules/bots/presentation/rich-click';
import { HomeViewState, InHome } from '@/modules/bots/core/rules/home-view';
import {
  ProjectFocusState,
  channelInFocus,
  focusedBoardIds,
  isFocusEmpty,
} from '@/modules/bots/core/rules/project-focus';
import { ProjectFocusPicker } from '@/modules/bots/presentation/project-focus/project-focus.component';
import {
  SidePanelGrid,
  SidePanelResize,
  SidePanelToggle,
} from '@/modules/bots/presentation/side-panel/side-panel';
import { MessageTarget, showMessage } from '@/modules/bots/core/rules/message-target';
import { PlaceStage, channelTalk, channelsTalk } from '@/modules/bots/core/rules/places';
import { BookmarksFacade } from '../../application/facades/bookmarks.facade';
import { ThreadShelf } from '../places/thread-shelf.component';
import { ChannelShelf } from '@/modules/bots/presentation/places/channel-shelf.component';
import { SidebarState } from '@/modules/bots/core/rules/sidebar-state';
import { WorkspaceSwitch } from '@/modules/bots/presentation/workspace-switch/workspace-switch.component';
import { sketchesProviders } from '@/modules/bots/sketches.providers';

type Person = { readonly id: string; readonly name: string; readonly golem: Bot | null };

const sketchTagStart = sketchTag('');
const boardTagStart = boardTag('');

@Component({
  selector: 'fauve-channels-page',
  imports: [
    MachineControlBanner,
    HostSignIn,
    RouterLink,
    NgTemplateOutlet,
    WorkspaceSwitch,
    ProjectFocusPicker,
    SidePanelGrid,
    SidePanelResize,
    SidePanelToggle,
    GolemPortrait,
    Workbench,
    CompanionActivity,
    ConfirmDialog,
    ChannelEditDialog,
    ChannelShelf,
    ThreadShelf,
    MarkdownPipe,
    MentionChips,
    ChatComposer,
    MessageAttachments,
    AttachmentViewer,
    MessageQuickActions,
    MessageReactions,
    ReactionChoices,
  ],
  providers: [channelsProviders(), sketchesProviders()],
  templateUrl: './channels-page.component.html',
  styleUrls: [
    './channels-page.component.css',
    './channels-page.editor.css',
    './channels-page.thread.css',
    './channels-page.actions.css',
    './channels-page.transcript.css',
    './channels-page.staged.css',
    './channels-page.phone.css',
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.staged]': 'asShelf' },
})
export class ChannelsPage {
  protected readonly tr = translate;

  protected readonly inHome = inject(InHome);
  protected readonly staged = inject(PlaceStage, { optional: true });
  private readonly route = inject(ActivatedRoute);
  protected readonly threads = this.route.snapshot?.routeConfig?.path === 'threads';
  protected readonly asShelf = this.threads || this.staged !== null;
  protected readonly listPath = this.threads ? '/threads' : '/channels';
  protected readonly bookmarks = inject(BookmarksFacade, { optional: true });
  protected readonly sidebar = inject(SidebarState);
  protected readonly homeView = inject(HomeViewState);
  private readonly companion = inject(CompanionFacade, { optional: true });
  protected readonly facade = inject(ChannelsFacade);
  private readonly usage = inject(ProviderUsageFacade);
  protected readonly signIns = computed(() =>
    channelSignIns(this.facade.thread(), this.usage.providers()),
  );
  private readonly bots = inject(BotsFacade);
  private readonly router = inject(Router);
  private readonly tags = inject(TagsFacade);
  private readonly preferences = inject(Preferences);
  protected readonly discreet = this.preferences.discreetGolems;
  private readonly connection = inject(GatewayConnection);
  private readonly injector = inject(Injector);
  private readonly contextMenu = inject(ContextMenu);
  private readonly tools = viewChild<ElementRef<HTMLElement>>('tools');
  private readonly transcript = viewChild<ElementRef<HTMLElement>>('transcript');
  private shownThread: string | null = null;
  private readonly stick = new StickToBottom();
  private rowsObserver: ResizeObserver | null = null;

  protected readonly titleMaxLength = channelTitleMaxLength;
  protected readonly messageMaxLength = channelMessageMaxLength;
  protected readonly participantsMax = channelParticipantsMax;
  protected readonly golems = computed(() => this.bots.bots());
  private readonly golemsById = computed(
    () => new Map(this.golems().map((golem) => [golem.id, golem])),
  );
  protected readonly botNames = computed(() => this.golems().map((golem) => golem.name), {
    equal: (a, b) => a.length === b.length && a.every((name, index) => name === b[index]),
  });
  protected readonly chipBots = this.bots.chipBots;
  protected readonly sketchTitles = this.tags.titles;
  protected readonly boardTitles = this.tags.boardTitles;
  protected readonly routeId: () => string | null;
  protected readonly announcement = signal('');
  private readonly focus = inject(ProjectFocusState);
  protected readonly projects = this.tags.boards;
  protected readonly collection = computed(() =>
    this.facade.channels().filter((entry) => this.isThread(entry) === this.threads),
  );
  private isThread(entry: ChannelSummary): boolean {
    // Older hosts only carry the link on the original message.
    return entry.messageThread ?? this.bookmarks?.threadSources().has(entry.id) ?? false;
  }
  protected readonly shownChannels = computed(() => {
    const focused = focusedBoardIds(this.projects(), this.focus.focus());
    return this.collection().filter((channel) => channelInFocus(channel, focused));
  });

  protected get intro() {
    return translate(
      'A channel is a lasting thread with several agents. The bearer replies to you and can ask the others to help.',
    );
  }

  protected readonly creating = signal(false);
  protected readonly newTitle = signal('');
  protected readonly newBearer = signal<string | null>(null);
  protected readonly newOthers = signal<readonly string[]>([]);
  protected readonly newMessage = signal('');
  protected readonly formError = signal<string | null>(null);
  protected readonly saving = signal(false);
  protected readonly newCount = computed(
    () => this.newOthers().filter((id) => id !== this.newBearer()).length + 1,
  );
  protected readonly canCreate = computed(
    () => this.newTitle().trim().length > 0 && this.newBearer() !== null && !this.saving(),
  );

  protected readonly reassigning = signal(false);
  protected readonly archiving = signal(false);
  protected readonly deleting = signal<ChannelSummary | null>(null);
  // Only the destination view may show actions or consume a pending message jump.
  protected readonly channel = computed(() => {
    const current = this.facade.channel();
    if (!current) return null;
    // An older host can omit the flag even for a direct link to a thread.
    const thread = current.messageThread ?? (this.threads || this.isThread(current));
    return thread === this.threads ? current : null;
  });
  protected readonly actions = computed(() => {
    const channel = this.channel();
    return channel === null ? null : channelActions(channel);
  });
  protected readonly bearer = computed(() => {
    const id = this.channel()?.bearerId ?? null;
    return id === null ? null : this.person(id);
  });
  protected readonly golemIds = computed(
    () => {
      const channel = this.channel();
      return channel === null ? [] : participantIds(channel);
    },
    { equal: (a, b) => a.length === b.length && a.every((id, at) => id === b[at]) },
  );
  protected readonly activity = computed(() =>
    channelActivity(this.facade.thread(), this.channel()?.working ?? [], this.golemIds()),
  );
  // Show one action for the current turn, including hand-offs to another participant.
  protected readonly headerWork = computed(() => {
    const id = this.routeId();
    if (!this.asShelf || !id || this.channel()?.id !== id) return [];
    const people = this.golemIds();
    const rows = this.activity().rows.filter((row) => row.message.channelId === id);
    const work = channelWork(rows, people.length === 1 ? people[0] : undefined);
    // A turn ID can repeat in another conversation or on another gateway.
    return work
      ? [{ ...work, key: this.storageKey(this.listPath + '/' + id) + '|' + work.id }]
      : [];
  });
  protected readonly participants = computed(() =>
    this.golemIds().map((id) => ({ ...this.person(id), working: this.activity().working.has(id) })),
  );
  protected readonly composerPlaceholder = computed(() => {
    const channel = this.channel();
    if (!this.actions()?.post)
      return this.threads
        ? translate('Reassign the thread to write.')
        : translate('Reassign the channel to write.');
    if (!channel?.running)
      return this.threads
        ? translate('Reply in this thread…')
        : translate('Write to {0}…', this.bearer()?.name ?? translate('the bearer'));
    const steering = channel.steering;
    if (steering === 'queue') return translate('Queue a message for the next turn…');
    if (typeof steering === 'object') {
      const worker = this.workers().find((entry) => entry.id === steering.steerTo);
      return worker
        ? translate('Steer {0}…', worker.name)
        : translate('Queue a message for the next turn…');
    }
    return translate('Add to the current turn…');
  });
  protected readonly post: ComposerSender = (message, sent) => {
    if (this.actions()?.post !== true) return;
    this.stick.follow();
    this.facade.post(message.text, sent, message.attachments);
  };
  protected readonly picker = signal<{
    readonly messageId: string;
    readonly kind: 'react' | 'forward';
  } | null>(null);
  protected readonly replyQuote = computed(() => {
    const target = this.facade.replyingTo();
    return target === null ? null : this.quote(target);
  });
  protected readonly files = new AttachmentShelf(
    computed(() =>
      (this.channel()?.messages ?? []).flatMap((message) => message.attachments ?? []),
    ),
  );
  protected readonly workers = computed(() => {
    const channel = this.channel();
    return channel === null
      ? []
      : channelWorkers(channel, (id) => this.golemsById().get(id)?.name ?? null);
  });
  protected readonly stopChoosing = signal(false);
  protected readonly stopTarget = signal<StopTarget | null>(null);
  protected readonly stopDialog = computed(() => {
    const target = this.stopTarget();
    return target === null
      ? null
      : stopConfirmation(target, this.bearer()?.name ?? translate('The bearer'));
  });
  protected readonly reassignChoices = computed(() => {
    const channel = this.channel();
    if (channel === null) return [];
    if (channelNeedsParticipant(channel)) {
      return this.golems().map((golem) => this.person(golem.id));
    }
    return this.participants().filter((person) => person.id !== channel.bearerId);
  });

  protected storageKey(id: string): string {
    return ['fauve.channel', this.connection.current(), this.connection.activeId?.(), id].join('|');
  }

  constructor() {
    this.usage.load();
    effect(() => {
      const channel = this.channel();
      const id = this.routeId();
      this.staged?.talk.set(
        channel !== null && channel.id === id
          ? channelTalk(channel, (id) => this.golemsById().get(id)?.name ?? null)
          : id === null && this.facade.listed()
            ? this.threads
              ? { line: translate('Pick a thread to continue the conversation.'), ideas: [] }
              : channelsTalk(this.collection())
            : null,
      );
    });
    const route = this.route;
    this.routeId = toSignal(
      this.router.events.pipe(
        filter((event) => event instanceof NavigationEnd),
        startWith(null),
        map(() => route.firstChild?.snapshot?.paramMap.get('channelId') ?? null),
      ),
      { initialValue: null },
    );
    // Preserve links shared before threads had their own address.
    effect(() => {
      const current = this.facade.channel();
      if (!current || current.id !== this.routeId() || this.channel()) return;
      const path = this.threads ? '/channels' : '/threads';
      void this.router.navigate([path, current.id], { replaceUrl: true });
    });
    let restore = !this.asShelf;
    effect(() => {
      const id = this.routeId();
      if (this.threads) return;
      const key = this.storageKey('last');
      try {
        if (id) {
          restore = false;
          localStorage.setItem(key, id);
        } else if (restore && this.collection().length > 0) {
          restore = false;
          const previous = localStorage.getItem(key);
          if (!this.creating() && this.collection().some((row) => row.id === previous)) {
            void this.router.navigate(['/channels', previous], { replaceUrl: true });
          }
        }
      } catch {
        /* A private browser may disable local storage. */
      }
    });
    const screens = inject(ScreenHistory);
    const destroyRef = inject(DestroyRef);
    afterRenderEffect(() => {
      const removed = this.facade.removed();
      if (removed) {
        try {
          localStorage.removeItem(this.storageKey(removed));
          const last = this.storageKey('last');
          if (localStorage.getItem(last) === removed) localStorage.removeItem(last);
        } catch {
          // A private browser may disable local storage.
        }
        if (this.routeId() !== removed) return;
        screens.navigateAfterClose(() => {
          if (destroyRef.destroyed || this.routeId() !== removed) return;
          void this.router.navigate([this.listPath], { replaceUrl: true });
        });
      }
    });
    this.facade.load();
    if (this.bots.bots().length === 0) {
      this.bots.loadBots();
    }
    effect(() => {
      const id = this.routeId();
      untracked(() => {
        this.files.release();
        this.tools()?.nativeElement.hidePopover?.();
        this.facade.open(id);
        this.picker.set(null);
        this.reassigning.set(false);
        this.archiving.set(false);
        this.deleting.set(null);
        this.stopChoosing.set(false);
        this.stopTarget.set(null);
        if (id !== null) {
          this.creating.set(false);
        }
      });
    });
    effect(() => {
      const channel = this.channel();
      const target = this.stopTarget();
      untracked(() => {
        if (channel === null || !channel.running) {
          this.stopChoosing.set(false);
        }
        if (target !== null && (channel === null || !stopTargetLive(target, channel))) {
          this.stopTarget.set(null);
          this.announcement.set(translate('The agent finished; nothing was stopped.'));
        }
      });
    });
    effect(() => {
      const files = (this.channel()?.messages ?? []).flatMap(
        (message) => message.attachments ?? [],
      );
      untracked(() => this.files.load(files));
    });
    effect((onCleanup) => {
      const list = this.transcript()?.nativeElement;
      if (list === undefined) {
        return;
      }
      this.stick.placed(list);
      const stop = watchReaderScroll(list, this.stick);
      const grown =
        typeof ResizeObserver === 'function' ? new ResizeObserver(() => this.followEnd()) : null;
      // The keyboard and a growing draft resize the viewport without resizing any message.
      grown?.observe(list);
      for (const row of Array.from(list.children)) {
        grown?.observe(row);
      }
      this.rowsObserver = grown;
      onCleanup(() => {
        stop();
        grown?.disconnect();
        this.rowsObserver = null;
      });
    });
    effect(() => {
      const channel = this.channel();
      this.facade.thread();
      const shown = this.shownThread;
      this.shownThread = channel === null ? null : channel.id;
      if (channel !== null && shown !== channel.id) {
        this.stick.follow();
      }
      if (channel !== null) {
        afterNextRender(
          () => {
            for (const row of Array.from(this.transcript()?.nativeElement.children ?? [])) {
              this.rowsObserver?.observe(row);
            }
            this.followEnd();
          },
          { injector: this.injector },
        );
      }
    });
    const target = inject(MessageTarget);
    effect(() => {
      const wanted = target.wanted();
      const ready = this.facade.thread().some((message) => message.id === wanted?.id);
      if (wanted?.kind !== 'channel' || wanted.placeId !== this.channel()?.id || !ready) {
        return;
      }
      afterNextRender(
        () => {
          const list = this.transcript()?.nativeElement;
          if (list !== undefined && showMessage(list, wanted.id)) {
            target.want(null);
            this.stick.jumped(list);
          }
        },
        { injector: this.injector },
      );
    });
    effect(() => {
      if (!isFocusEmpty(this.focus.focus())) {
        untracked(() => this.tags.ensure());
      }
    });
    effect(() => {
      const messages = this.channel()?.messages ?? [];
      if (
        messages.some(
          (message) =>
            message.text.includes(sketchTagStart) || message.text.includes(boardTagStart),
        )
      ) {
        untracked(() => this.tags.ensure());
      }
    });
  }

  protected ensureProjects(): void {
    this.tags.ensure();
  }

  protected stateLabel(channel: ChannelSummary): string {
    return channelStateLabel(channel);
  }

  protected roleLabel(message: ChannelMessage): string {
    return channelRoleLabel(message, this.channel()?.messages ?? []);
  }

  protected quoteOf(messageId: string): string {
    const target = this.channel()?.messages.find((message) => message.id === messageId);
    return target === undefined ? translate('Deleted message') : this.quote(target);
  }

  private quote(message: ChannelMessage): string {
    const author = message.authorKind === 'owner' ? translate('You') : message.authorName;
    const words =
      message.text.trim().length > 0
        ? message.text
        : (message.attachments?.[0]?.name ?? translate('A message with no words'));
    return `${author}: ${messageExcerpt(words)}`;
  }

  protected canAnswer(message: ChannelThreadEntry): boolean {
    return (
      this.channel()?.state !== 'archived' &&
      message.outbox === undefined &&
      message.role !== 'notice' &&
      message.status !== 'running'
    );
  }

  protected replyTo(message: ChannelMessage): void {
    this.picker.set(null);
    this.facade.replyTo(message);
  }

  protected cancelReply(): void {
    this.facade.replyTo(null);
  }

  protected react(message: ChannelMessage, reaction: MessageReaction): void {
    this.picker.set(null);
    this.facade.react(message, reaction);
  }

  protected toggleReactions(message: ChannelMessage): void {
    this.picker.update((open) =>
      open?.messageId === message.id && open.kind === 'react'
        ? null
        : { messageId: message.id, kind: 'react' },
    );
  }

  protected moreActions(event: MouseEvent): void {
    openMenuUnder(event);
  }

  protected messageMenu(event: MouseEvent, message: ChannelMessage): void {
    const words = message.text.trim().length > 0;
    this.contextMenu.offer(event, [
      ...(this.canAnswer(message)
        ? answerItems({
            react: () => this.picker.set({ messageId: message.id, kind: 'react' }),
            reply: () => this.replyTo(message),
            ...(words && this.golems().length > 0
              ? { forward: () => this.picker.set({ messageId: message.id, kind: 'forward' }) }
              : {}),
          })
        : []),
      ...(words ? [copyItem(message.text)] : []),
    ]);
  }

  protected forward(message: ChannelMessage, botId: string): void {
    this.picker.set(null);
    const author = message.authorKind === 'owner' ? translate('the owner') : message.authorName;
    const title = this.channel()?.title ?? 'a channel';
    this.bots.forwardText(translate('{0} in the channel {1}', author, title), message.text, botId);
    if (this.companion?.greets(botId) !== true) {
      this.homeView.select('golems');
    }
    void this.router.navigate(['/']);
  }

  protected when(at: string): string {
    return messageTime(at, new Date());
  }

  private followEnd(): void {
    const list = this.transcript()?.nativeElement;
    if (list !== undefined && this.stick.shouldPin) {
      list.scrollTop = list.scrollHeight;
      this.stick.placed(list);
    }
  }

  protected tint(message: ChannelMessage): { readonly bubble: string; readonly edge: string } {
    const golem = this.golem(message.botId);
    const look = mascotAppearance(message.botId ?? message.authorName, golem?.appearance ?? null);
    return {
      bubble: botBubble(look.eyes, this.preferences.theme().colors.bubble),
      edge: look.eyes,
    };
  }

  protected deliveryOf(message: ChannelThreadEntry): string | null {
    return deliveryLabel(message, (id) => this.person(id).name);
  }

  protected golem(botId: string | null): Bot | null {
    return botId === null ? null : (this.golemsById().get(botId) ?? null);
  }

  private person(id: string): Person {
    const golem = this.golemsById().get(id) ?? null;
    return { id, name: golem?.name ?? translate('Deleted agent'), golem };
  }

  protected open(channel: ChannelSummary): void {
    void this.router.navigate(['/channels', channel.id]);
  }

  protected openCard(): void {
    const channel = this.channel();
    if (channel?.boardId == null || channel.cardTitle === null) {
      return;
    }
    void this.router.navigate(['/boards', channel.boardId], {
      queryParams: { card: channel.cardTitle },
    });
  }

  protected openLink(event: Event): void {
    handleRichClick(event, {
      openBot: (tag) => this.openBot(tag),
      openCard: (project, card) => {
        void this.router.navigate(['/boards'], { queryParams: { project, card } });
      },
      openSketch: (tag) => this.openSketch(tag),
      openBoard: (tag) => this.openBoard(tag),
    });
  }

  private comeTo(botId: string): void {
    if (this.companion?.greets(botId) !== true) {
      this.bots.selectBot(botId);
      this.homeView.select('golems');
    }
  }

  private openBot(tag: string): void {
    const wanted = nameKey(tag.replace(/^@/, ''));
    const golem = this.golems().find((entry) => nameKey(entry.name) === wanted);
    if (golem !== undefined) {
      this.comeTo(golem.id);
      void this.router.navigate(['/']);
    }
  }

  private openSketch(tag: string): void {
    const title = taggedSketchTitles(tag, this.sketchTitles())[0];
    const sketch = this.tags.sketches().find((entry) => entry.title === title);
    if (sketch !== undefined) {
      void this.router.navigate(['/sketches', sketch.id]);
    }
  }

  private openBoard(tag: string): void {
    const name = taggedBoardNames(tag, this.boardTitles())[0];
    const board = this.tags.boards().find((entry) => entry.name === name);
    if (board !== undefined) {
      void this.router.navigate(['/boards', board.id]);
    }
  }

  protected newChannel(): void {
    this.newTitle.set('');
    this.newBearer.set(this.golems()[0]?.id ?? null);
    this.newOthers.set([]);
    this.newMessage.set('');
    this.formError.set(null);
    this.creating.set(true);
    if (this.routeId() !== null) {
      void this.router.navigate(['/channels']);
    }
  }

  protected cancelNew(): void {
    this.creating.set(false);
  }

  protected onNewTitle(event: Event): void {
    this.newTitle.set(inputValue(event));
  }

  protected onNewMessage(event: Event): void {
    this.newMessage.set(inputValue(event));
  }

  protected onBearer(event: Event): void {
    const id = inputValue(event);
    this.newBearer.set(id.length > 0 ? id : null);
    this.newOthers.update((list) => list.filter((entry) => entry !== id));
  }

  protected isOther(golemId: string): boolean {
    return golemId === this.newBearer() || this.newOthers().includes(golemId);
  }

  protected otherDisabled(golemId: string): boolean {
    return (
      golemId === this.newBearer() ||
      (!this.newOthers().includes(golemId) && this.newCount() >= channelParticipantsMax)
    );
  }

  protected onOther(golemId: string, event: Event): void {
    const checked = event.target instanceof HTMLInputElement && event.target.checked;
    this.newOthers.update((list) =>
      checked
        ? [...list.filter((id) => id !== golemId), golemId]
        : list.filter((id) => id !== golemId),
    );
  }

  protected create(event: Event): void {
    event.preventDefault();
    const bearerId = this.newBearer();
    const title = this.newTitle().trim();
    if (bearerId === null || title.length === 0 || this.saving()) {
      return;
    }
    const message = this.newMessage().trim();
    this.saving.set(true);
    this.formError.set(null);
    this.facade.create(
      {
        title,
        bearerId,
        participants: this.newOthers().filter((id) => id !== bearerId),
        ...(message.length > 0 ? { message } : {}),
      },
      (channel) => {
        this.saving.set(false);
        this.creating.set(false);
        this.announcement.set(`${channel.title} created`);
        void this.router.navigate(['/channels', channel.id]);
      },
      (problem) => {
        this.saving.set(false);
        this.formError.set(problem);
      },
    );
  }

  protected toggleReassign(): void {
    this.stopChoosing.set(false);
    this.reassigning.update((open) => !open);
  }

  protected startStop(): void {
    if (this.actions()?.stop !== true || this.facade.busy()) {
      return;
    }
    this.reassigning.set(false);
    const step = stopStep(this.workers());
    if (step.kind === 'choose') {
      this.stopChoosing.update((open) => !open);
      return;
    }
    this.stopChoosing.set(false);
    this.stopTarget.set(step.target);
  }

  protected chooseWorker(worker: ChannelWorkerView): void {
    this.stopChoosing.set(false);
    this.stopTarget.set({ kind: 'golem', worker });
  }

  protected chooseWholeTurn(): void {
    this.stopChoosing.set(false);
    this.stopTarget.set({ kind: 'turn' });
  }

  protected confirmStop(): void {
    const target = this.stopTarget();
    this.stopTarget.set(null);
    if (target !== null) {
      this.facade.stop(stopRequestGolem(target));
    }
  }

  protected appearanceOf(golemId: string): Bot['appearance'] | null {
    return this.golemsById().get(golemId)?.appearance ?? null;
  }

  protected placeActions(trigger: HTMLButtonElement, menu: HTMLElement): void {
    const rect = trigger.getBoundingClientRect();
    menu.style.top = `${rect.bottom + 5}px`;
    menu.style.right = `${document.documentElement.clientWidth - rect.right}px`;
  }

  protected reassign(golemId: string): void {
    this.reassigning.set(false);
    this.facade.reassign(golemId);
  }

  protected confirmArchive(): void {
    this.archiving.set(false);
    this.facade.archive();
  }
}
