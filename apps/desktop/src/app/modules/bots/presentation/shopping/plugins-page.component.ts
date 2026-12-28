import { PluginSkeleton } from '../user-plugins/plugin-skeleton.component';
import { translate } from '@/core/i18n';
import { PluginMark } from '../places/plugin-mark.component';
import { agendaId } from '@fauve/shared';
import { PluginCalendarView } from '../user-plugins/plugin-calendar.component';
import { PluginAppearance } from '../user-plugins/plugin-appearance.component';
import { UserPluginsFacade } from '@/modules/bots/application/facades/user-plugins.facade';
import { PluginPanel } from '../user-plugins/plugin-panel.component';
import { accentColors } from '../user-plugins/plugin-appearance';
import { PluginShelf, type PluginTile } from '../places/plugin-shelf.component';
import { PlaceStage, pluginTalk, pluginsTalk } from '@/modules/bots/core/rules/places';
import { ActivatedRoute } from '@angular/router';
import { ChangeDetectionStrategy, Component, effect, inject, computed } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { HomeViewState } from '@/modules/bots/core/rules/home-view';
import { ShoppingFacade } from '@/modules/bots/application/facades/shopping.facade';
import { SidebarState } from '@/modules/bots/core/rules/sidebar-state';
import { SidePanelGrid, SidePanelResize, SidePanelToggle } from '../side-panel/side-panel';
import { WorkspaceSwitch } from '../workspace-switch/workspace-switch.component';
import { ShoppingListView } from './shopping-list.component';
import { PluginsDialog } from './plugins-dialog.component';
import { followShopping } from './plugin-connection';

@Component({
  selector: 'fauve-plugins-page',
  hostDirectives: [SidePanelGrid],
  imports: [
    PluginSkeleton,
    PluginMark,
    RouterLink,
    WorkspaceSwitch,
    SidePanelResize,
    SidePanelToggle,
    ShoppingListView,
    PluginsDialog,
    PluginPanel,
    PluginAppearance,
    PluginShelf,
    PluginCalendarView,
  ],
  providers: [ShoppingFacade, UserPluginsFacade],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.staged]': 'staged !== null' },
  styleUrl: './plugins-page.staged.css',
  template: `
    @if (!staged && (sidebar.open() || sidebar.phone())) {
      <aside id="fauve-side-panel" aria-label="Plugins">
        <fauve-workspace-switch active="plugins" />
        <h1>Plugins</h1>
        @if (shop.list()?.enabled) {
          <a
            [class.selected]="!chosen() && !showAgenda()"
            routerLink="/plugins"
            [queryParams]="{ plugin: 'shopping' }"
            [attr.aria-current]="chosen() || showAgenda() ? null : 'page'"
            [attr.aria-label]="tr('Shopping List')"
            (click)="content.focus()"
          >
            <fauve-plugin-mark kind="shopping" /> {{ tr('Shopping List') }}
            <span class="count">{{ shop.remaining().length }}</span>
          </a>
        }
        @if (plugins.agenda()?.enabled) {
          <a
            routerLink="/plugins"
            [queryParams]="{ plugin: agendaId }"
            [class.selected]="showAgenda()"
            [attr.aria-current]="showAgenda() ? 'page' : null"
            (click)="content.focus()"
          >
            <fauve-plugin-mark [kind]="agendaId" /> {{ tr('Fauve Calendar') }}
          </a>
        }
        @for (plugin of plugins.active(); track plugin.manifest.id) {
          <a
            routerLink="/plugins"
            [queryParams]="{ plugin: plugin.manifest.id }"
            [class.selected]="chosen() === plugin"
            [attr.aria-current]="chosen() === plugin ? 'page' : null"
            (click)="content.focus()"
          >
            <span aria-hidden="true">{{ plugin.manifest.calendar ? '▦' : '◇' }}</span
            >{{ plugin.manifest.name }}
            @if (!plugin.manifest.calendar) {
              <span class="count">{{ plugin.rows.length }}</span>
            }
          </a>
        }
        <a
          class="create"
          routerLink="/settings"
          [queryParams]="{ section: 'plugins' }"
          fragment="create-plugin"
        >
          <span aria-hidden="true">＋</span> {{ tr('Create a plugin') }}
        </a>
        <a class="manage" routerLink="/settings" [queryParams]="{ section: 'plugins' }"
          >{{ tr('Manage plugins') }} <span aria-hidden="true">↗</span></a
        >
        @if (!sidebar.phone()) {
          <fauve-side-panel-resize />
        }
      </aside>
    }
    @if (!staged && !sidebar.phone()) {
      <fauve-side-panel-toggle controls="fauve-side-panel" />
    }
    <main>
      <div id="shopping" tabindex="-1" #content>
        @if (staged && opened() !== null) {
          <a class="to-shelf" routerLink="/plugins">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.5 5.5 8 12l6.5 6.5" /></svg>
            {{ tr('All plugins') }}
          </a>
        }
        @if (plugins.error()) {
          <p role="alert">{{ plugins.error() }}</p>
          <button (click)="plugins.retry()">{{ tr('Try again') }}</button>
        }
        @if (staged && opened() === null) {
          @if (shop.error()) {
            <p role="alert">{{ shop.error() }}</p>
            <button (click)="shop.refresh()">{{ tr('Try again') }}</button>
          }
          @if (plugins.agendaError()) {
            <p role="alert">{{ plugins.agendaError() }}</p>
            <button (click)="plugins.refreshAgenda()">{{ tr('Try again') }}</button>
          }
          @if (loadingView()) {
            <fauve-plugin-skeleton [shape]="tiles().length ? 'progress' : 'tiles'" />
          }
          @if (tiles().length || !loadingView()) {
            <fauve-plugin-shelf [tiles]="tiles()" />
          }
        } @else if (loadingView()) {
          <fauve-plugin-skeleton [shape]="selected() === agendaId ? 'calendar' : 'rows'" />
        } @else if (requestedPluginFailed()) {
          @if (!staged) {
            <a routerLink="/plugins">{{ tr('All plugins') }}</a>
          }
        } @else if (showAgenda()) {
          <fauve-plugin-calendar [agenda]="plugins.agenda()" [initialDay]="requestedDay()" />
        } @else if (selected() === agendaId) {
          @if (plugins.agendaError()) {
            <p role="alert">{{ plugins.agendaError() }}</p>
            <button (click)="plugins.refreshAgenda()">{{ tr('Try again') }}</button>
          } @else if (plugins.agenda()) {
            <h2>{{ tr('Fauve Calendar is disabled') }}</h2>
            <a routerLink="/settings" [queryParams]="{ section: 'plugins' }">{{
              tr('Manage plugins')
            }}</a>
          }
        } @else if (chosen(); as plugin) {
          @if (plugins.loading()) {
            <fauve-plugin-skeleton shape="progress" />
          }
          @for (item of [plugin]; track item.manifest.id) {
            <fauve-plugin-appearance #editor [plugin]="item" [editing]="!!panel.draft()">
              <fauve-plugin-panel
                #panel
                [plugin]="item"
                [requestedRow]="requestedRow()"
                [locked]="editor.open()"
                [preview]="editor.recordsPreview()"
              />
            </fauve-plugin-appearance>
          }
        } @else if (shop.list(); as state) {
          @if (state.enabled) {
            <fauve-plugin-appearance #editor [editing]="list.editingVisible()">
              <fauve-shopping-list
                #list
                mode="list"
                [inert]="editor.open()"
                [preview]="editor.shoppingPreview()"
              />
            </fauve-plugin-appearance>
            @if (shop.view()) {
              <fauve-plugins-dialog [workspace]="true" />
            }
          } @else {
            <h2>{{ tr('No active plugins') }}</h2>
            <p>{{ tr('Enable a plugin in Settings to see it here.') }}</p>
            <a routerLink="/settings" [queryParams]="{ section: 'plugins' }">{{
              tr('Manage plugins')
            }}</a>
          }
        } @else if (shop.error()) {
          <p role="alert">{{ shop.error() }}</p>
          <button (click)="shop.refresh()">{{ tr('Try again') }}</button>
        } @else {
          <fauve-plugin-skeleton />
          @if (!shop.connected()) {
            <p>{{ tr('Connecting to the gateway…') }}</p>
            <a routerLink="/" (click)="home.select('golems')">{{ tr('Back to golems') }}</a>
          }
        }
      </div>
    </main>
  `,
  styles: `
    :host {
      display: grid;
      position: relative;
      height: var(--workspace-height, var(--visual-height, 100dvh));
      color: var(--text);
      background: var(--bg);
    }
    aside {
      display: flex;
      flex-direction: column;
      gap: 0.7rem;
      position: relative;
      padding: 1rem 0.8rem 3.2rem;
      background:
        radial-gradient(
          19rem 14rem at top left,
          color-mix(in srgb, var(--accent) 8%, transparent),
          transparent
        ),
        var(--bg-sidebar);
      border-right: 1px solid var(--line);
      overflow: auto;
    }
    h1 {
      font-size: 0.78rem;
      color: var(--muted);
      margin: 1rem 0.6rem 0;
      text-transform: uppercase;
      letter-spacing: 0.07em;
    }
    a {
      color: var(--accent);
      text-decoration: none;
      font-size: 0.9rem;
    }
    aside a {
      overflow-wrap: anywhere;
      display: flex;
      align-items: center;
      gap: 0.65rem;
      padding: 0.75rem;
      color: var(--text);
      border-radius: 0.85rem 0.72rem 0.8rem 0.75rem;
    }
    aside a:hover {
      background: var(--stone-hover);
    }
    aside a.selected {
      background: var(--tab-face);
      box-shadow: var(--tab-light);
      font-weight: 600;
    }
    .count {
      margin-left: auto;
      color: var(--accent);
    }
    .create {
      color: var(--accent);
    }
    .manage {
      color: var(--muted);
      margin-top: auto;
    }
    .manage:hover {
      color: var(--text);
    }
    main {
      overflow: auto;
      min-width: 0;
      overscroll-behavior: contain;
    }
    #shopping {
      padding: clamp(1rem, 4vw, 3rem) 1rem 2rem;
      outline: none;
    }
    @media (max-width: 700px) {
      :host {
        grid-template-columns: 100%;
        grid-template-rows: auto minmax(0, 1fr);
        padding-top: env(safe-area-inset-top);
      }
      aside {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        max-height: 35dvh;
        gap: 0.3rem;
        border: 0;
        border-bottom: 1px solid var(--line);
        padding: 0.5rem 0.75rem;
      }
      fauve-workspace-switch {
        grid-column: 1/-1;
      }
      h1 {
        display: none;
      }
      aside a {
        font-size: 0.82rem;
        padding: 0.55rem 0.4rem;
        gap: 0.4rem;
      }

      .count {
        margin-left: 0;
      }
      main {
        padding-bottom: env(safe-area-inset-bottom);
      }
    }
  `,
})
export class PluginsPage {
  protected readonly tr = translate;

  protected readonly sidebar = inject(SidebarState);
  readonly shop = followShopping();
  readonly plugins = inject(UserPluginsFacade);
  protected readonly staged = inject(PlaceStage, { optional: true });
  private readonly route = inject(ActivatedRoute);
  private readonly query = toSignal(this.route.queryParamMap, {
    initialValue: this.route.snapshot.queryParamMap,
  });
  /** The plugin the address names. Beside the companion, none means all of them. */
  protected readonly opened = computed(() => this.query().get('plugin'));
  readonly selected = computed(() => this.query().get('plugin') ?? 'shopping');
  readonly agendaId = agendaId;
  readonly requestedRow = computed(() =>
    this.chosen()?.manifest.id === this.opened() ? this.query().get('row') : null,
  );
  readonly requestedDay = computed(() => this.query().get('day'));
  // The three sources arrive independently. Keep the requested view in place
  // until its own data arrives, even if another plugin is ready first.
  readonly loadingView = computed(() => {
    const shop = !this.shop.list() && !this.shop.error();
    const agenda = this.plugins.agendaLoading() && !this.plugins.agenda();
    const records = this.plugins.loading() && !this.plugins.active().length;
    if (this.staged && !this.opened()) return shop || agenda || records;
    if (this.selected() === agendaId) return agenda;
    if (this.selected() === 'shopping') {
      return (
        (shop && this.shop.connected()) ||
        (this.shop.list()?.enabled === false && (agenda || records))
      );
    }
    return (
      this.plugins.loading() &&
      !this.plugins.active().some((p) => p.manifest.id === this.selected())
    );
  });
  readonly requestedPluginFailed = computed(
    () =>
      !!this.plugins.error() &&
      this.selected() !== 'shopping' &&
      this.selected() !== agendaId &&
      !this.plugins.active().some((p) => p.manifest.id === this.selected()),
  );
  readonly showAgenda = computed(() => {
    const wanted = this.staged === null ? this.selected() : this.opened();
    return (
      !!this.plugins.agenda()?.enabled &&
      (wanted === agendaId ||
        (!this.shop.list()?.enabled &&
          !this.plugins.active().some((p) => p.manifest.id === wanted)))
    );
  });
  readonly chosen = computed(() => {
    if (this.showAgenda()) return null;
    const wanted = this.staged === null ? this.selected() : this.opened();
    return (
      this.plugins.active().find((p) => p.manifest.id === wanted) ??
      (this.shop.list()?.enabled ? null : (this.plugins.active()[0] ?? null))
    );
  });
  readonly home = inject(HomeViewState);
  protected readonly tiles = computed<PluginTile[]>(() => {
    const list = this.shop.list();
    return [
      ...(list?.enabled
        ? [
            {
              id: 'shopping',
              name: translate('Shopping List'),
              mark: '🧺',
              note: '',
              about: shoppingCount(this.shop.remaining().length),
              color: accentColors[list.template?.accent ?? 'default'] ?? 'var(--accent)',
            },
          ]
        : []),
      ...(this.plugins.agenda()?.enabled
        ? [
            {
              id: agendaId,
              name: translate('Fauve Calendar'),
              mark: '▦',
              note: translate('Events, reminders and routines'),
              about: translate('Calendar'),
              color: 'var(--accent)',
            },
          ]
        : []),
      ...this.plugins.active().map(({ manifest, rows, template }) => ({
        id: manifest.id,
        name: manifest.name,
        note: manifest.description,
        mark: manifest.calendar ? '▦' : manifest.name.charAt(0).toUpperCase(),
        about: manifest.calendar ? translate('Calendar') : entries(rows.length),
        color: accentColors[template?.accent ?? 'default'] ?? 'var(--accent)',
      })),
    ];
  });

  constructor() {
    effect(() => {
      const plugin = this.chosen();
      const list = this.shop.list();
      this.staged?.talk.set(
        this.loadingView() || this.requestedPluginFailed()
          ? null
          : this.opened() === null
            ? list == null
              ? null
              : pluginsTalk(this.tiles().length)
            : this.showAgenda()
              ? pluginTalk(translate('Fauve Calendar'), null)
              : plugin !== null
                ? pluginTalk(
                    plugin.manifest.name,
                    plugin.manifest.calendar ? null : plugin.rows.length,
                  )
                : list?.enabled
                  ? pluginTalk(translate('the shopping list'), this.shop.remaining().length)
                  : null,
      );
    });
  }
}

function shoppingCount(amount: number): string {
  if (amount === 0) return translate('Nothing to buy');
  return amount === 1 ? translate('1 thing to buy') : translate('{0} things to buy', amount);
}

function entries(amount: number): string {
  if (amount === 0) return translate('Nothing');
  return amount === 1 ? translate('1 entry') : translate('{0} entries', amount);
}
