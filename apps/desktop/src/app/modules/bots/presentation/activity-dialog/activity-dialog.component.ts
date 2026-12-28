import { translate } from '@/core/i18n';
import { Vignette } from '../atelier/vignette.component';
import { GatewayConnection, isTauriRuntime } from '@/connection/gateway-connection';
import { invoke } from '@tauri-apps/api/core';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { tmuxAttachCommand, type ActivityItem, type TmuxInputPart } from '@fauve/shared';
import { ActivityFacade } from '@/modules/bots/application/facades/activity.facade';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { ActivityFilterState } from '@/modules/bots/core/rules/activity-filter';
import {
  dialogStep,
  golemFilters,
  groupItems,
  itemTiming,
  kindWords,
  nextIndex,
  shownItems,
  stateWords,
  teleportCommand,
  cloudPage,
  visibleItems,
  type ActivityDialogEvent,
  type ActivityDialogState,
} from '@/modules/bots/core/rules/activity-view';
import { canSteer } from '@/modules/bots/core/rules/tmux-keys';
import {
  ActivityFilter,
  type GolemFilterView,
} from '@/modules/bots/presentation/activity-filter/activity-filter.component';
import { ActivityTerminal } from '@/modules/bots/presentation/activity-terminal/activity-terminal.component';

const wideQuery = '(min-width: 760px)';

@Component({
  selector: 'fauve-activity-dialog',
  imports: [Vignette, ActivityFilter, ActivityTerminal],
  templateUrl: './activity-dialog.component.html',
  styleUrls: [
    './activity-dialog.component.css',
    './activity-dialog.rows.css',
    './activity-dialog.detail.css',
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ActivityDialog {
  protected readonly tr = translate;

  private readonly facade = inject(ActivityFacade);
  private readonly bots = inject(BotsFacade);
  private readonly filter = inject(ActivityFilterState);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly listbox = viewChild<ElementRef<HTMLElement>>('listbox');

  readonly scope = input<readonly string[] | null>(null);
  readonly closed = output<void>();

  readonly kindWords = kindWords;
  readonly stateWords = stateWords;
  readonly state = signal<ActivityDialogState>({ open: true, view: 'list', focus: null });
  private readonly connection = inject(GatewayConnection);
  readonly full = signal(false);
  readonly launchError = signal(false);
  canOpen(item: ActivityItem): boolean {
    return (
      isTauriRuntime() && this.connection.mode() === 'host' && /^tmux:\$\d+@\d+$/.test(item.id)
    );
  }
  async openTerminal(item: ActivityItem): Promise<void> {
    if (!this.canOpen(item)) return;
    this.launchError.set(false);
    try {
      await invoke('open_tmux', { session: item.id.slice(6).split('@')[0] });
    } catch {
      this.launchError.set(true);
    }
  }
  readonly showAll = signal(false);
  readonly wide = signal(true);
  readonly copied = signal<string | null>(null);
  private readonly now = signal(Date.now());
  private chosen = false;

  readonly loaded = this.facade.loaded;
  readonly error = this.facade.error;
  readonly hasTmux = this.facade.hasTmux;

  private readonly names = computed(
    () => new Map(this.bots.bots().map((bot) => [bot.id, bot.name] as const)),
  );
  readonly scoped = computed(() => (this.showAll() ? null : this.scope()));
  readonly title = computed(() => {
    const scope = this.scoped();
    if (scope === null || scope.length !== 1) {
      return translate('Background work');
    }
    return translate(
      '{0} · background work',
      this.names().get(scope[0] ?? '') ?? translate('Agent'),
    );
  });
  private readonly scopedItems = computed(() =>
    visibleItems(this.facade.items(), this.scoped(), this.now() + this.facade.skew()),
  );
  readonly filters = computed<GolemFilterView[]>(() => {
    const looks = new Map(this.bots.bots().map((bot) => [bot.id, bot.appearance ?? null]));
    return golemFilters(
      this.scopedItems(),
      (botId) => this.names().get(botId) ?? translate('An agent'),
    ).map((entry) => ({ ...entry, appearance: looks.get(entry.key) ?? null }));
  });
  readonly items = computed(() =>
    this.multiGolem() ? shownItems(this.scopedItems(), this.filter.hidden()) : this.scopedItems(),
  );
  readonly allHidden = computed(() => this.scopedItems().length > 0 && this.items().length === 0);
  readonly groups = computed(() =>
    groupItems(this.items(), (botId) => this.names().get(botId) ?? translate('An agent')),
  );
  readonly order = computed(() => this.groups().flatMap((group) => group.items));
  readonly selectedId = computed(() => {
    const state = this.state();
    return state.open && state.view === 'detail' ? state.itemId : null;
  });
  readonly selected = computed(
    () => this.order().find((item) => item.id === this.selectedId()) ?? null,
  );
  readonly follow = computed(() => {
    const state = this.state();
    return state.open && state.view === 'detail' ? state.follow : true;
  });
  readonly focused = signal<string | null>(null);
  readonly focusedId = computed(
    () => this.focused() ?? this.selectedId() ?? this.order()[0]?.id ?? null,
  );
  readonly showList = computed(() => this.wide() || this.selectedId() === null);
  readonly showDetail = computed(() => this.wide() || this.selectedId() !== null);
  readonly multiGolem = computed(() => {
    const scope = this.scoped();
    return scope === null || scope.length > 1;
  });
  private readonly steerAsked = signal<string | null>(null);
  readonly steerable = computed(() => canSteer(this.selected()));
  readonly steering = computed(
    () => this.steerable() && this.steerAsked() !== null && this.steerAsked() === this.selectedId(),
  );
  readonly steerError = this.facade.steerError;

  constructor() {
    this.facade.watch();
    const clock = setInterval(() => this.now.set(Date.now()), 1_000);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(clock);
      this.facade.unwatch();
    });
    afterNextRender(() => {
      const media = globalThis.matchMedia?.(wideQuery);
      if (media !== undefined) {
        this.wide.set(media.matches);
        media.addEventListener('change', (event) => this.wide.set(event.matches));
      }
      const dialog = this.dialog().nativeElement;
      if (typeof dialog.showModal === 'function' && !dialog.open) {
        dialog.showModal();
      } else {
        dialog.setAttribute('open', '');
      }
      this.listbox()?.nativeElement.focus();
    });
    effect(() => {
      const ids = new Set(this.order().map((item) => item.id));
      const first =
        this.order().find((item) => item.kind === 'tmux' && item.state !== 'ended') ??
        this.order()[0];
      untracked(() => {
        if (this.facade.loaded()) {
          const selected = this.selectedId();
          const pane = selected?.startsWith('agent:')
            ? this.order().find((item) => item.tmux?.turnId === selected.slice(6))
            : undefined;
          if (pane) this.select(pane);
          this.step({ type: 'gone', ids });
        }
        if (!this.chosen && this.wide() && first !== undefined && this.selectedId() === null) {
          this.chosen = true;
          this.step({ type: 'select', itemId: first.id });
        }
      });
    });
  }

  step(event: ActivityDialogEvent): void {
    const next = dialogStep(this.state(), event);
    if (next === this.state()) {
      return;
    }
    this.state.set(next);
    if (!next.open) {
      this.facade.unwatch();
      const dialog = this.dialog().nativeElement;
      if (typeof dialog.close === 'function' && dialog.open) {
        dialog.close();
      }
      this.closed.emit();
    }
  }

  select(item: ActivityItem): void {
    this.chosen = true;
    this.focused.set(item.id);
    this.step({ type: 'select', itemId: item.id });
  }

  back(): void {
    const from = this.selectedId();
    this.step({ type: 'back' });
    this.focused.set(from);
    requestAnimationFrame(() => this.listbox()?.nativeElement.focus());
  }

  close(): void {
    this.step({ type: 'close' });
  }

  onCancel(event: Event): void {
    if (this.steering() && document.activeElement?.closest('[data-steer-input]')) {
      event.preventDefault();
      return;
    }
    if (!this.wide() && this.selectedId() !== null) {
      event.preventDefault();
      this.back();
      return;
    }
    event.preventDefault();
    this.close();
  }

  onClose(): void {
    if (this.state().open) {
      this.state.set({ open: false });
      this.facade.unwatch();
      this.closed.emit();
    }
  }

  backdrop(event: MouseEvent): void {
    if (event.target === this.dialog().nativeElement) {
      this.close();
    }
  }

  onListKey(event: KeyboardEvent): void {
    const order = this.order();
    const current = order.findIndex((item) => item.id === this.focusedId());
    if (event.key === 'Enter' || event.key === ' ') {
      const item = order[current];
      if (item !== undefined) {
        event.preventDefault();
        this.select(item);
      }
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      return;
    }
    event.preventDefault();
    const index = nextIndex(current, order.length, event.key);
    const item = order[index];
    if (item === undefined) {
      return;
    }
    this.focused.set(item.id);
    if (this.wide()) {
      this.select(item);
    }
    this.rowFor(item.id)?.scrollIntoView?.({ block: 'nearest' });
  }

  golem(item: ActivityItem): string {
    return item.botId === null
      ? translate('Other')
      : (this.names().get(item.botId) ?? translate('An agent'));
  }

  timing(item: ActivityItem): string {
    return itemTiming(item, this.now() + this.facade.skew());
  }

  rowLabel(item: ActivityItem): string {
    return [
      item.label,
      kindWords[item.kind],
      stateWords[item.state],
      this.multiGolem() ? this.golem(item) : null,
      this.timing(item),
      item.lastLine,
    ]
      .filter((part) => part !== null && part !== '')
      .join(', ');
  }

  attach(item: ActivityItem): string {
    return tmuxAttachCommand(item.tmux?.name ?? item.label);
  }

  readonly cloudPage = cloudPage;

  teleport(item: ActivityItem): string {
    return item.cloud === undefined ? '' : teleportCommand(item.cloud.sessionId);
  }

  copyAttach(item: ActivityItem): Promise<void> {
    return this.copy(`${item.id}:attach`, this.attach(item));
  }

  copyTeleport(item: ActivityItem): Promise<void> {
    return this.copy(`${item.id}:teleport`, this.teleport(item));
  }

  private async copy(key: string, command: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(command);
      this.copied.set(key);
    } catch {
      this.copied.set(null);
    }
    setTimeout(() => {
      if (this.copied() === key) {
        this.copied.set(null);
      }
    }, 2_000);
  }

  setSteering(on: boolean): void {
    this.steerAsked.set(on ? this.selectedId() : null);
  }

  releaseSteering(): void {
    this.setSteering(false);
    requestAnimationFrame(() =>
      this.dialog()
        .nativeElement.querySelector<HTMLElement>('[data-steer-mode="read-only"]')
        ?.focus(),
    );
  }

  steer(item: ActivityItem, parts: readonly TmuxInputPart[]): void {
    if (this.steering() && this.selectedId() === item.id) {
      this.facade.steer(item.id, parts);
    }
  }

  showAllGolems(): void {
    this.filter.showAll();
  }

  rowId(id: string): string {
    return `activity-row-${id.replace(/[^A-Za-z0-9_-]/g, '_')}`;
  }

  private rowFor(id: string): HTMLElement | null {
    return (
      this.listbox()?.nativeElement.querySelector<HTMLElement>(
        `[data-activity-row="${CSS.escape(id)}"]`,
      ) ?? null
    );
  }
}
