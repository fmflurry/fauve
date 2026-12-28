import { NgComponentOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  PendingTasks,
  afterNextRender,
  effect,
  inject,
  signal,
  type Type,
} from '@angular/core';
import { HomeViewState, InHome, type HomeView } from '@/modules/bots/core/rules/home-view';
import { ChatPage } from '@/modules/bots/presentation/chat-page/chat-page.component';

type OtherView = Exclude<HomeView, 'golems'>;
type Shown = { readonly view: HomeView; readonly page: Type<unknown> | null };

const prefetchDelayMs = 1500;

const pages: Record<OtherView, () => Promise<Type<unknown>>> = {
  plugins: () =>
    import('@/modules/bots/presentation/shopping/plugins-page.component').then(
      (m) => m.PluginsPage,
    ),
  boards: () =>
    import('@/modules/bots/presentation/boards-page/boards-page.component').then(
      (module) => module.BoardsPage,
    ),
  sketches: () =>
    import('@/modules/bots/presentation/sketches-page/sketches-page.component').then(
      (module) => module.SketchesPage,
    ),
  channels: () =>
    import('@/modules/bots/presentation/channels-page/channels-page.component').then(
      (module) => module.ChannelsPage,
    ),
};

@Component({
  selector: 'fauve-home-page',
  imports: [ChatPage, NgComponentOutlet],
  providers: [{ provide: InHome, useValue: true }],
  template: `
    @if (shown().view === 'golems') {
      <fauve-chat-page />
    } @else if (shown().page; as page) {
      <ng-container *ngComponentOutlet="page" />
    }
  `,
  styles: `
    :host {
      display: block;
      height: var(--workspace-height, auto);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HomePage {
  protected readonly home = inject(HomeViewState);
  protected readonly shown = signal<Shown>({ view: this.home.view(), page: null });
  private readonly loaded = new Map<OtherView, Type<unknown>>();
  private readonly tasks = inject(PendingTasks);
  private readonly destroyRef = inject(DestroyRef);

  constructor() {
    effect(() => {
      const view = this.home.view();
      if (view === 'golems') {
        this.shown.set({ view, page: null });
        return;
      }
      const page = this.loaded.get(view);
      if (page !== undefined) {
        this.shown.set({ view, page });
        return;
      }
      const loading = this.tasks.add();
      void this.load(view)
        .then((component) => {
          if (this.home.view() === view) {
            this.shown.set({ view, page: component });
          }
        })
        .catch(() => this.home.select('golems'))
        .finally(loading);
    });
    afterNextRender(() => {
      const timer = setTimeout(() => {
        for (const view of Object.keys(pages) as OtherView[]) {
          this.load(view).catch(() => undefined);
        }
      }, prefetchDelayMs);
      this.destroyRef.onDestroy(() => clearTimeout(timer));
    });
  }

  private async load(view: OtherView): Promise<Type<unknown>> {
    const known = this.loaded.get(view);
    if (known !== undefined) {
      return known;
    }
    const page = await pages[view]();
    this.loaded.set(view, page);
    return page;
  }
}
