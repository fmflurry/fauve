import { PluginSkeleton } from '../user-plugins/plugin-skeleton.component';
import { translate } from '@/core/i18n';
import { PluginMark } from '../places/plugin-mark.component';
import { agendaId } from '@fauve/shared';
import { UserPluginsFacade } from '@/modules/bots/application/facades/user-plugins.facade';
import { PluginAdmin } from '../user-plugins/plugin-admin.component';
import { PluginEditor } from '../user-plugins/plugin-editor.component';
import { ChangeDetectionStrategy, Component, signal, inject, computed } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { ShoppingFacade } from '@/modules/bots/application/facades/shopping.facade';
import { followShopping } from './plugin-connection';

@Component({
  selector: 'fauve-plugins-settings',
  providers: [ShoppingFacade, UserPluginsFacade],
  imports: [PluginSkeleton, PluginMark, RouterLink, PluginEditor, PluginAdmin],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let agenda = plugins.agenda();
    @if (agenda && agendaDetails()) {
      <button class="back" (click)="agendaDetails.set(false)">{{ tr('‹ All plugins') }}</button>
      <h2><fauve-plugin-mark [kind]="agendaId" /> {{ tr('Fauve Calendar') }}</h2>
      <section>
        <label class="row"
          ><span
            ><strong>{{ tr('Enable Calendar') }}</strong>
            <small>{{
              tr(
                'See your events on all devices. Disabling Calendar pauses reminders and actions and keeps your data.'
              )
            }}</small></span
          >
          <input
            type="checkbox"
            role="switch"
            #enableAgenda
            [attr.aria-label]="tr('Enable Calendar')"
            [checked]="agenda.enabled"
            [disabled]="plugins.busy()"
            (change)="
              enableAgenda.checked = agenda.enabled;
              plugins.configureAgenda({
                type: 'enable',
                revision: agenda.revision,
                enabled: !agenda.enabled,
              })
            "
        /></label>
        <label class="row"
          ><span
            ><strong>{{ tr('Agent access') }}</strong>
            <small>{{
              tr(
                'In private chats, MCP agents can read your calendar and connected calendars. They can create, edit or delete events according to the permissions of each calendar. Scheduled routines of private agents can only read events. Plugin records keep their own permissions.'
              )
            }}</small></span
          >
          <input
            type="checkbox"
            role="switch"
            #allowAgents
            [attr.aria-label]="tr('Agent access')"
            [checked]="agenda.enabled && agenda.agents"
            [disabled]="!agenda.enabled || plugins.busy()"
            (change)="
              allowAgents.checked = agenda.agents;
              plugins.configureAgenda({
                type: 'agents',
                revision: agenda.revision,
                agents: !agenda.agents,
              })
            "
        /></label>
      </section>
      @if (agenda.enabled) {
        <a routerLink="/plugins" [queryParams]="{ plugin: agendaId }">{{
          tr('Open Fauve Calendar ↗')
        }}</a>
        <p>
          {{ tr('Choose Sources in Calendar to connect Mac calendars or dated plugin records.') }}
        </p>
      }
    } @else if (editing() || selected()) {
      <button class="back" (click)="back()">{{ tr('‹ All plugins') }}</button>
      @if (editing()) {
        <fauve-plugin-editor (installed)="open($event, true)" />
      } @else if (selected(); as plugin) {
        @if (created()) {
          <p role="status">
            {{
              tr(
                'Your plugin is ready. Open it to add your first record or choose which agents can help.'
              )
            }}
          </p>
        }
        <fauve-plugin-admin [plugin]="plugin" (removed)="back()" />
      }
    } @else if (shop.list(); as state) {
      @if (!details()) {
        <p>{{ tr('Choose a plugin to manage its status and permissions.') }}</p>
        <button
          class="row entry plugin-stone"
          (click)="details.set(true)"
          [attr.aria-label]="tr('Shopping List')"
        >
          <span class="icon" aria-hidden="true"><fauve-plugin-mark kind="shopping" /></span>
          <span
            ><strong>{{ tr('Shopping List') }}</strong
            ><small>{{ tr('Shopping lists and store mode') }}</small></span
          >
          <span class="status" [class.on]="state.enabled">{{
            state.enabled ? tr('Enabled') : tr('Disabled')
          }}</span>
          <span aria-hidden="true">›</span>
        </button>
        @if (agenda) {
          <button
            class="row entry plugin-stone"
            (click)="agendaDetails.set(true)"
            [attr.aria-label]="tr('Fauve Calendar')"
          >
            <span class="icon" aria-hidden="true"><fauve-plugin-mark [kind]="agendaId" /></span>
            <span
              ><strong>{{ tr('Fauve Calendar') }}</strong
              ><small>{{ tr('Calendars, reminders and routines') }}</small></span
            >
            <span class="status" [class.on]="agenda.enabled">{{
              agenda.enabled ? tr('Enabled') : tr('Disabled')
            }}</span>
            <span aria-hidden="true">›</span>
          </button>
        } @else if (plugins.agendaError()) {
          <p role="alert">{{ plugins.agendaError() }}</p>
          <button (click)="plugins.refreshAgenda()">{{ tr('Try again') }}</button>
        }
        @if (
          (plugins.loading() && !plugins.installed().length) || (plugins.agendaLoading() && !agenda)
        ) {
          <fauve-plugin-skeleton shape="details" />
        }
        @for (plugin of plugins.installed(); track plugin.manifest.id) {
          <button class="row entry plugin-stone" (click)="open(plugin.manifest.id)">
            <span class="icon" aria-hidden="true">◇</span
            ><span
              ><strong>{{ plugin.manifest.name }}</strong
              ><small>{{ plugin.manifest.description }}</small></span
            >
            <span class="status" [class.on]="plugin.enabled">{{
              plugin.enabled ? tr('Enabled') : tr('Disabled')
            }}</span
            ><span aria-hidden="true">›</span>
          </button>
        }
        <button class="primary" (click)="editing.set(true)">
          {{ tr('+ Create or import a plugin') }}
        </button>
        <a class="market" routerLink="/settings" [queryParams]="{ section: 'marketplace' }">{{
          tr('Marketplace ↗')
        }}</a>
      } @else {
        <button class="back" (click)="details.set(false)">{{ tr('‹ All plugins') }}</button>
        <h2><fauve-plugin-mark kind="shopping" /> {{ tr('Shopping List') }}</h2>
        <section>
          <label class="row"
            ><span
              ><strong>{{ tr('Enable Shopping List') }}</strong
              ><small>{{
                tr(
                  'Available in Plugins and in private chats. Disabling the plugin keeps your lists.'
                )
              }}</small></span
            >
            <input
              type="checkbox"
              role="switch"
              [attr.aria-label]="tr('Enable Shopping List')"
              [checked]="state.enabled"
              [disabled]="busy()"
              (change)="shop.change({ type: 'enable', enabled: !state.enabled })"
          /></label>
          <label class="row"
            ><span
              ><strong>{{ tr('Agent access') }}</strong
              ><small>{{
                tr(
                  'In private chats, MCP agents can read, create, edit and delete lists and items. When you add items, Ollama uses your request and the aisles of that list to sort them on the host. Aisles you picked yourself stay the same.'
                )
              }}</small></span
            >
            <input
              type="checkbox"
              role="switch"
              [attr.aria-label]="tr('Agent access')"
              [checked]="state.enabled && state.agents"
              [disabled]="!state.enabled || busy()"
              (change)="shop.change({ type: 'agents', agents: !state.agents })"
          /></label>
        </section>
        @if (state.enabled) {
          <a routerLink="/plugins">{{ tr('Open Shopping List ↗') }}</a>
          <a
            class="market"
            routerLink="/plugins"
            [queryParams]="{ plugin: 'shopping' }"
            fragment="appearance"
            >{{ tr('Customize the display ↗') }}</a
          >
        }
      }
    } @else if (!shop.error()) {
      <fauve-plugin-skeleton />
      @if (!shop.connected()) {
        <p>{{ tr('Connecting to the gateway…') }}</p>
      }
    }
    @if (plugins.error() && !editing()) {
      <p role="alert">{{ plugins.error() }}</p>
    }
    @if (plugins.message()) {
      <p role="status">{{ plugins.message() }}</p>
    }
    @if (shop.error()) {
      <p role="alert">{{ shop.error() }}</p>
      <button (click)="shop.refresh()">{{ tr('Try again') }}</button>
    }
  `,
  styleUrl: '../places/plugin-stone.css',
  styles: `
    .entry,
    .back {
      margin-bottom: 0.75rem;
      overflow-wrap: anywhere;
    }
    .market {
      margin-left: 1rem;
    }
    p,
    small,
    .back {
      color: var(--muted);
    }
    small {
      display: block;
      line-height: 1.55;
      margin-top: 0.25rem;
      font-size: 0.85rem;
    }
    section {
      border: 1px solid color-mix(in srgb, var(--accent) 15%, var(--glass-edge, var(--line)));
      border-radius: 1.4rem;
      background:
        radial-gradient(
          22rem 10rem at top right,
          color-mix(in srgb, var(--accent) 10%, transparent),
          transparent
        ),
        var(--glass, var(--bg-raised));
      box-shadow: var(--bevel);
    }
    .row {
      display: flex;
      flex-direction: row;
      align-items: center;
      text-align: left;
      width: 100%;
      gap: 1rem;
      padding: 1.15rem;
      cursor: pointer;
      color: var(--text);
      font-size: 0.96rem;
    }

    :host {
      font-family: var(--voice, ui-rounded, 'Avenir Next', system-ui, sans-serif);
    }

    .row .icon {
      flex: none;
      display: grid;
      place-items: center;
      height: 2.8rem;
      width: 2.8rem;
      border-radius: 1rem;
      color: var(--accent);
      background: color-mix(in srgb, var(--accent) 14%, transparent);
      font-size: 1.55rem;
    }
    label + label {
      border-top: 1px solid var(--line);
    }
    .back {
      border: none;
      background: none;
      padding: 0.25rem 0;
    }
    .status {
      white-space: nowrap;
      font-size: 0.8rem;
      margin-left: auto;
      color: var(--muted);
    }
    [role='status'] {
      color: var(--green);
      line-height: 1.55;
      margin: 0 0 1rem;
    }
    .on {
      color: var(--green);
    }
    input {
      margin-left: auto;
      appearance: none;
      flex: none;
      width: 2.7rem;
      height: 1.55rem;
      padding: 0.18rem;
      border: none;
      background: var(--muted);
      border-radius: 2rem;
      cursor: pointer;
    }
    input:before {
      display: block;
      content: '';
      background: white;
      width: 1.19rem;
      height: 1.19rem;
      border-radius: 50%;
    }
    input:checked {
      background: var(--accent);
    }
    input:checked:before {
      transform: translateX(1.15rem);
    }
    input:disabled {
      opacity: 0.5;
    }
    a {
      display: inline-block;
      color: var(--accent);
      margin-top: 1rem;
    }
    @media (max-width: 480px) {
      .row {
        gap: 0.65rem;
        padding: 1rem;
      }
      .entry small {
        display: none;
      }
    }
  `,
})
export class PluginsSettings {
  protected readonly tr = translate;

  readonly plugins = inject(UserPluginsFacade);
  readonly agendaDetails = signal(false);
  readonly agendaId = agendaId;
  readonly editing = signal(inject(ActivatedRoute).snapshot.fragment === 'create-plugin');
  readonly created = signal(false);
  readonly id = signal('');
  readonly selected = computed(() =>
    this.plugins.installed().find((p) => p.manifest.id === this.id()),
  );
  back() {
    this.open('');
  }
  open(id: string, created = false) {
    this.created.set(created);
    this.plugins.message.set('');
    this.plugins.error.set('');
    this.editing.set(false);
    this.id.set(id);
  }
  readonly shop = followShopping();
  readonly details = signal(false);
  busy() {
    return !this.shop.connected() || !!this.shop.pending().length;
  }
}
