import { translate } from '@/core/i18n';
import { Preferences } from '@/core/preferences';
import { actionLabels } from '../../core/rules/work-activity';
import { ActivityFacade } from '@/modules/bots/application/facades/activity.facade';
import { ActivityUseCase } from '@/modules/bots/application/use-cases/activity.use-case';
import { ActivityPort } from '@/modules/bots/core/ports/activity.port';
import { ActivityGatewayAdapter } from '@/modules/bots/infrastructure/adapters/activity-gateway.adapter';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  inject,
  input,
  linkedSignal,
  signal,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { CdkDrag, CdkDropList, CdkDropListGroup, type CdkDragDrop } from '@angular/cdk/drag-drop';
import {
  botDescriptionMaxLength,
  botGroupMaxLength,
  doctorGolemId,
  type Bot,
  type BotLayout,
} from '@fauve/shared';
import { ContextMenu, type ContextMenuItem } from '@/context-menu/context-menu';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { GolemFocusFacade } from '@/modules/bots/application/facades/golem-focus.facade';
import { rowTime } from '@/modules/bots/core/rules/row-time';
import {
  addSection,
  deleteSection,
  dropIndex,
  homeOf,
  layoutOf,
  listIds,
  listOf,
  moveBot,
  renameSection,
  sectionKey,
  sidebarBots,
  stepBot,
  stepSection,
  type ListKey,
} from '@/modules/bots/core/rules/sidebar-sections';
import { SidebarState } from '@/modules/bots/core/rules/sidebar-state';
import { BotAvatar } from '@/modules/bots/presentation/bot-avatar/bot-avatar.component';
import { inputValue } from '@/modules/bots/presentation/input-value';
import { LongPressDrag } from '@/modules/bots/presentation/long-press-drag.directive';
import { ProjectFocusPicker } from '@/modules/bots/presentation/project-focus/project-focus.component';

type SidebarList = {
  readonly key: ListKey | 'generalists';
  readonly name: string;
  readonly label: string;
  readonly section: boolean;
  readonly bots: Bot[];
};

type ShownSidebar = {
  readonly lists: SidebarList[];
  readonly collapsed: ReadonlySet<string>;
};

@Component({
  selector: 'fauve-bot-list',
  imports: [
    BotAvatar,
    CdkDropListGroup,
    CdkDropList,
    CdkDrag,
    LongPressDrag,
    NgTemplateOutlet,
    ProjectFocusPicker,
  ],
  templateUrl: './bot-list.component.html',
  styleUrl: './bot-list.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.bot-list-offline]': 'offline()' },
  providers: [
    ActivityFacade,
    ActivityUseCase,
    { provide: ActivityPort, useClass: ActivityGatewayAdapter },
  ],
})
export class BotList {
  protected readonly tr = translate;

  private readonly facade = inject(BotsFacade);
  private readonly activity = inject(ActivityFacade);
  readonly backgroundCounts = computed(
    () =>
      new Map((this.activity.counts()?.golems ?? []).map((entry) => [entry.botId, entry.running])),
  );
  protected readonly focus = inject(GolemFocusFacade);
  private readonly contextMenu = inject(ContextMenu);
  private readonly sidebar = inject(SidebarState);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  readonly query = input.required<string>();
  readonly golemsOnly = input(false);
  readonly sectionMaxLength = botGroupMaxLength;
  readonly descriptionMaxLength = botDescriptionMaxLength;
  readonly doctorGolemId = doctorGolemId;
  readonly describingId = signal<string | null>(null);
  readonly descriptionDraft = signal('');
  readonly namingSection = signal<string | null>(null);
  readonly sectionDraft = signal('');
  readonly sectionError = signal<string | null>(null);
  readonly announcement = signal('');
  readonly selectedBotId = this.facade.selectedBotId;
  readonly discreet = inject(Preferences).discreetGolems;
  activityLabel(id: string): string {
    if (this.approvalIds().has(id)) return translate('Waiting for approval');
    return actionLabels[this.facade.activityFor(id)];
  }
  readonly busyIds = this.facade.busyIds;
  readonly approvalIds = this.facade.approvalIds;
  readonly offline = this.facade.offline;
  readonly queuedBotIds = this.facade.queuedBotIds;
  readonly searching = computed(() => this.query().trim().length > 0);
  readonly dragOff = computed(() => this.golemsOnly() || this.searching() || this.focus.narrowed());
  private readonly layout = computed(() => layoutOf(this.facade.bots(), this.facade.sections()));
  private readonly view = this.focus.view(this.query);
  private readonly liveLists = computed<SidebarList[]>(() => {
    if (this.golemsOnly()) {
      const view = sidebarBots(this.facade.bots(), this.facade.sections(), this.query());
      const bots = [
        ...view.pinned,
        ...view.ungrouped,
        ...view.sections.flatMap((section) => section.bots),
      ];
      return [
        {
          key: 'ungrouped',
          name: translate('Agents'),
          label: translate('Agents'),
          section: false,
          bots,
        },
      ];
    }
    const view = this.view();
    const lists: SidebarList[] = [
      {
        key: 'pinned',
        name: translate('Pinned'),
        label: translate('Pinned agents'),
        section: false,
        bots: view.pinned,
      },
      {
        key: 'ungrouped',
        name: translate('Agents'),
        label: translate('Agents'),
        section: false,
        bots: view.ungrouped,
      },
      ...view.sections.map((section) => ({
        key: sectionKey(section.name),
        name: section.name,
        label: section.name,
        section: true,
        bots: section.bots,
      })),
      ...(view.generalists === null
        ? []
        : [
            {
              key: 'generalists' as const,
              name: translate('Generalists'),
              label: translate('Generalist agents'),
              section: false,
              bots: view.generalists,
            },
          ]),
    ];
    return view.generalists === null
      ? lists
      : lists.filter((list) => list.key === 'generalists' || list.bots.length > 0);
  });
  protected readonly dragging = signal(false);
  /**
   * When rows change, the drag library does not measure the other lists again, and it never reports
   * the end of a drag whose row was removed, so new rows and folded sections wait for the drop.
   */
  private readonly shown = linkedSignal<{ live: ShownSidebar; held: boolean }, ShownSidebar>({
    source: () => ({
      live: { lists: this.liveLists(), collapsed: this.sidebar.collapsed() },
      held: this.dragging(),
    }),
    computation: ({ live, held }, shown) => (held && shown ? shown.value : live),
  });
  readonly lists = computed(() => this.shown().lists);
  readonly collapsed = computed(() => this.shown().collapsed);
  /** Pixels per frame: at the library's 2, a drag needs half a minute to cross a long sidebar. */
  protected readonly dragScrollStep = 8;
  private readonly now = signal(new Date());
  readonly rowTimes = computed(() => {
    const now = this.now();
    return new Map(this.facade.bots().map((bot) => [bot.id, rowTime(bot.lastMessageAt, now)]));
  });

  constructor() {
    const clock = setInterval(() => this.now.set(new Date()), 60_000);
    inject(DestroyRef).onDestroy(() => clearInterval(clock));
  }

  rowLabel(bot: Bot): string {
    return (
      bot.name +
      (this.approvalIds().has(bot.id)
        ? translate(', waiting for approval')
        : this.busyIds().has(bot.id)
          ? ', working'
          : '') +
      (this.offline() ? ', offline' : '') +
      ((this.backgroundCounts().get(bot.id) ?? 0) > 0
        ? translate(', {0} running in the background', this.backgroundCounts().get(bot.id))
        : '') +
      (this.queuedBotIds().has(bot.id) ? ', queued' : '')
    );
  }

  selectBot(botId: string): void {
    if (this.sidebar.phone() && this.sidebar.open()) {
      this.facade.selectBot(botId);
    } else {
      this.facade.openBot(botId);
    }
    this.sidebar.showChat();
  }

  pin(bot: Bot): void {
    const layout = this.layout();
    const to: ListKey = bot.pinned ? homeOf(layout, bot) : 'pinned';
    this.save(
      moveBot(layout, bot.id, to, listIds(layout, to).length),
      bot.pinned ? translate('Unpinned {0}', bot.name) : translate('Pinned {0}', bot.name),
    );
  }

  private sidebarTop = 0;

  rememberDragPosition(): void {
    this.sidebarTop = this.host.nativeElement.closest('aside')?.scrollTop ?? 0;
  }

  protected dragStarted(): void {
    this.dragging.set(true);
    this.restoreDragPosition();
  }

  private restoreDragPosition(): void {
    const panel = this.host.nativeElement.closest('aside');
    if (panel) panel.scrollTop = this.sidebarTop;
  }

  dropped(
    event: CdkDragDrop<ListKey | 'generalists', ListKey | 'generalists', string>,
    shown: readonly Bot[],
  ): void {
    const botId = event.item.data;
    const bot = this.facade.bots().find((entry) => entry.id === botId);
    if (
      bot === undefined ||
      (event.previousContainer === event.container && event.previousIndex === event.currentIndex)
    ) {
      return;
    }
    const to = event.container.data;
    if (to === 'generalists') {
      return;
    }
    const layout = this.layout();
    const shownIds = shown.map((entry) => entry.id);
    const index = dropIndex(shownIds, listIds(layout, to), botId, event.currentIndex);
    const moved = moveBot(layout, botId, to, index);
    if (listOf(moved, botId) === null) {
      this.announcement.set(
        translate('{0} no longer exists; {1} did not move', this.listName(to), bot.name),
      );
      return;
    }
    this.save(moved, translate('Moved {0} to {1}', bot.name, this.listName(to)));
  }

  toggleSection(name: string): void {
    this.sidebar.toggleSection(name);
  }

  botMenu(event: MouseEvent, bot: Bot): void {
    const layout = this.layout();
    const here = listOf(layout, bot.id);
    const up = stepBot(layout, bot.id, -1);
    const down = stepBot(layout, bot.id, 1);
    const targets: ListKey[] = bot.pinned
      ? []
      : [
          'ungrouped' as const,
          ...layout.sections.map((section) => sectionKey(section.name)),
        ].filter((key) => key !== here);
    const items: ContextMenuItem[] = [
      { label: translate('Open|action'), run: () => this.selectBot(bot.id) },
      { label: bot.pinned ? translate('Unpin') : translate('Pin'), run: () => this.pin(bot) },
      ...(up === null
        ? []
        : [
            {
              label: translate('Move up'),
              run: () => this.save(up, translate('Moved {0} up', bot.name)),
            },
          ]),
      ...(down === null
        ? []
        : [
            {
              label: translate('Move down'),
              run: () => this.save(down, translate('Moved {0} down', bot.name)),
            },
          ]),
      ...targets.map((key) => ({
        label: translate('Move to {0}', this.listName(key)),
        run: () =>
          this.save(
            moveBot(layout, bot.id, key, listIds(layout, key).length),
            translate('Moved {0} to {1}', bot.name, this.listName(key)),
          ),
      })),
      { label: translate('Set description'), run: () => this.startDescription(bot) },
      ...(bot.id === doctorGolemId
        ? []
        : [{ label: translate('Delete agent…'), run: () => this.facade.askDelete(bot) }]),
    ];
    this.contextMenu.offer(event, items);
  }

  sectionMenu(event: MouseEvent, name: string): void {
    const layout = this.layout();
    const up = stepSection(layout, name, -1);
    const down = stepSection(layout, name, 1);
    this.contextMenu.offer(event, [
      { label: translate('Rename section'), run: () => this.startRename(name) },
      { label: translate('Delete section'), run: () => this.removeSection(name) },
      ...(up === null
        ? []
        : [
            {
              label: translate('Move section up'),
              run: () => this.save(up, translate('Moved {0} up', name)),
            },
          ]),
      ...(down === null
        ? []
        : [
            {
              label: translate('Move section down'),
              run: () => this.save(down, translate('Moved {0} down', name)),
            },
          ]),
    ]);
  }

  startNewSection(): void {
    this.startNaming('', '');
  }

  startRename(name: string): void {
    this.startNaming(name, name);
  }

  onSectionDraft(event: Event): void {
    this.sectionDraft.set(inputValue(event));
    this.sectionError.set(null);
  }

  saveSection(event: Event): void {
    event.preventDefault();
    const from = this.namingSection();
    const name = this.sectionDraft().trim();
    if (from === null) {
      return;
    }
    if (name.length === 0 || name === from) {
      this.namingSection.set(null);
      return;
    }
    const layout = this.layout();
    const next = from === '' ? addSection(layout, name) : renameSection(layout, from, name);
    if (next === null) {
      this.sectionError.set(translate('A section named {0} already exists.', name));
      return;
    }
    this.namingSection.set(null);
    if (from !== '') {
      this.sidebar.renameSection(from, name);
    }
    this.save(
      next,
      from === ''
        ? translate('Created section {0}', name)
        : translate('Renamed {0} to {1}', from, name),
    );
  }

  cancelSection(): void {
    this.namingSection.set(null);
  }

  removeSection(name: string): void {
    this.save(
      deleteSection(this.layout(), name),
      translate('Deleted section {0}; its agents moved to Agents', name),
    );
  }

  startDescription(bot: Bot): void {
    this.namingSection.set(null);
    this.describingId.set(bot.id);
    this.descriptionDraft.set(bot.description ?? '');
  }

  onDescriptionDraft(event: Event): void {
    this.descriptionDraft.set(inputValue(event));
  }

  saveDescription(event: Event): void {
    event.preventDefault();
    const botId = this.describingId();
    if (botId === null) {
      return;
    }
    const text = this.descriptionDraft().trim();
    this.facade.updateBot(botId, { description: text.length === 0 ? null : text });
    this.describingId.set(null);
  }

  private startNaming(section: string, draft: string): void {
    this.describingId.set(null);
    this.sectionError.set(null);
    this.namingSection.set(section);
    this.sectionDraft.set(draft);
    afterNextRender(
      () => this.host.nativeElement.querySelector<HTMLInputElement>('.group-form input')?.focus(),
      { injector: this.injector },
    );
  }

  private save(layout: BotLayout, said: string): void {
    this.facade.saveLayout(layout);
    this.announcement.set(said);
  }

  private listName(key: ListKey): string {
    return key === 'pinned'
      ? translate('Pinned')
      : key === 'ungrouped'
        ? translate('Agents')
        : key.slice(8);
  }
}
