import { translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, NavigationEnd, Router, RouterLink } from '@angular/router';
import { sketchTag, type SketchSummary } from '@fauve/shared';
import { filter, map, startWith } from 'rxjs';
import { copyText } from '@/context-menu/clipboard';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { SketchesFacade } from '@/modules/bots/application/facades/sketches.facade';
import { sketchesProviders } from '@/modules/bots/sketches.providers';
import { messageTime } from '@/modules/bots/core/rules/row-time';
import {
  allSketches,
  sketchFilters,
  sketchPlace,
  sketchesIn,
  type SketchView,
} from '@/modules/bots/core/rules/sketch-view';
import { ConfirmDialog } from '@/modules/bots/presentation/confirm-dialog/confirm-dialog.component';
import { SketchEditor } from '@/modules/bots/presentation/sketch-editor/sketch-editor.component';
import { HomeViewState, InHome } from '@/modules/bots/core/rules/home-view';
import {
  SidePanelGrid,
  SidePanelResize,
  SidePanelToggle,
} from '@/modules/bots/presentation/side-panel/side-panel';
import { PlaceStage, sketchesTalk } from '@/modules/bots/core/rules/places';
import { SidebarState } from '@/modules/bots/core/rules/sidebar-state';
import { WorkspaceSwitch } from '@/modules/bots/presentation/workspace-switch/workspace-switch.component';

@Component({
  selector: 'fauve-sketches-page',
  imports: [
    RouterLink,
    WorkspaceSwitch,
    SidePanelGrid,
    SidePanelResize,
    SidePanelToggle,
    SketchEditor,
    ConfirmDialog,
  ],
  providers: [sketchesProviders()],
  templateUrl: './sketches-page.component.html',
  styleUrls: ['./sketches-page.component.css', './sketches-page.staged.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.staged]': 'staged !== null' },
})
export class SketchesPage {
  protected readonly tr = translate;

  protected readonly inHome = inject(InHome);
  protected readonly staged = inject(PlaceStage, { optional: true });
  protected readonly sidebar = inject(SidebarState);
  protected readonly homeView = inject(HomeViewState);
  protected readonly facade = inject(SketchesFacade);
  private readonly router = inject(Router);
  private readonly bots = inject(BotsFacade);

  protected readonly filterId = signal<string>(allSketches);
  protected readonly filters = computed(() => sketchFilters(this.facade.sketches()));
  protected readonly activeFilter = computed(() =>
    this.filters().some((entry) => entry.id === this.filterId()) ? this.filterId() : allSketches,
  );
  protected readonly shown = computed(() =>
    sketchesIn(this.facade.sketches(), this.activeFilter()),
  );
  protected readonly creating = signal(false);
  protected readonly diagramSketchId = signal<string | null>(null);
  protected readonly deleting = signal<SketchSummary | null>(null);
  protected readonly announcement = signal('');
  private readonly routeId: () => string | null;
  protected readonly editing = computed<{
    readonly id: string | null;
    readonly view: SketchView;
  } | null>(() => {
    const id = this.routeId();
    if (id !== null) {
      return { id, view: this.diagramSketchId() === id ? 'diagram' : 'sketch' };
    }
    return this.creating() ? { id: null, view: 'sketch' } : null;
  });

  constructor() {
    effect(() => {
      const id = this.routeId();
      const sketch = this.facade.sketches().find((row) => row.id === id);
      this.staged?.talk.set(
        sketch
          ? { line: sketch.title, ideas: [] }
          : id === null && this.facade.listed()
            ? sketchesTalk(this.shown().length)
            : null,
      );
    });
    const route = inject(ActivatedRoute);
    this.routeId = toSignal(
      this.router.events.pipe(
        filter((event) => event instanceof NavigationEnd),
        startWith(null),
        map(() => route.firstChild?.snapshot?.paramMap.get('sketchId') ?? null),
      ),
      { initialValue: null },
    );
    this.facade.load();
    if (this.bots.bots().length === 0) {
      this.bots.loadBots();
    }
    effect(() => {
      const id = this.routeId();
      untracked(() => {
        if (id === null) {
          this.diagramSketchId.set(null);
        }
      });
    });
    effect(() => {
      const wanted = this.shown().map((sketch) => sketch.screenshotId);
      untracked(() => this.facade.wantPictures(wanted));
    });
  }

  protected pick(filterId: string): void {
    this.filterId.set(filterId);
  }

  protected picture(sketch: SketchSummary): string | null {
    const url = sketch.screenshotId === null ? '' : this.facade.pictures()[sketch.screenshotId];
    return url === undefined || url.length === 0 ? null : url;
  }

  protected place(sketch: SketchSummary): string {
    return sketchPlace(sketch);
  }

  protected when(sketch: SketchSummary): string {
    return messageTime(sketch.updatedAt, new Date());
  }

  protected newSketch(): void {
    this.creating.set(true);
  }

  protected openDiagram(sketch: SketchSummary): void {
    this.diagramSketchId.set(sketch.id);
    this.open(sketch);
  }

  protected open(sketch: SketchSummary): void {
    void this.router.navigate(['/sketches', sketch.id]);
  }

  protected closeEditor(said: string | null): void {
    this.creating.set(false);
    if (said !== null) {
      this.announcement.set(said);
    }
    if (this.routeId() !== null) {
      void this.router.navigate(['/sketches']);
    }
  }

  protected copyTag(sketch: SketchSummary): void {
    const tag = sketchTag(sketch.title);
    void copyText(tag).then(
      () => this.announcement.set(translate('{0} copied. Paste it in a chat message.', tag)),
      () => this.announcement.set(translate('The tag could not be copied.')),
    );
  }

  protected askDelete(sketch: SketchSummary): void {
    this.deleting.set(sketch);
  }

  protected cancelDelete(): void {
    this.deleting.set(null);
  }

  protected confirmDelete(): void {
    const sketch = this.deleting();
    this.deleting.set(null);
    if (sketch === null) {
      return;
    }
    this.facade.remove(
      sketch.id,
      () => this.announcement.set(`${sketch.title} deleted`),
      (message) => this.announcement.set(message),
    );
  }
}
