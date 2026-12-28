import { translate } from '@/core/i18n';
import { PluginUpgrade } from './plugin-upgrade.component';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import type { UserPlugin } from '@fauve/shared';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { CompanionFacade } from '@/modules/bots/application/facades/companion.facade';
import { ShoppingFacade } from '@/modules/bots/application/facades/shopping.facade';
import { UserPluginsFacade } from '@/modules/bots/application/facades/user-plugins.facade';

@Component({
  selector: 'fauve-plugin-admin',
  imports: [RouterLink, PluginUpgrade],
  styleUrl: './user-plugins.css',
  template: `
    @let p = plugin();
    <h2>{{ tr('{0} · v{1}', p.manifest.name, p.manifest.version) }}</h2>
    <p>{{ p.manifest.description }}</p>
    <section>
      <label class="check"
        ><input
          type="checkbox"
          role="switch"
          [checked]="p.enabled"
          [disabled]="plugins.busy()"
          (change)="
            plugins.change({
              type: 'enable',
              pluginId: p.manifest.id,
              revision: p.revision,
              enabled: !p.enabled,
            })
          "
        />{{ tr('Enable plugin') }}</label
      >
      @if (p.enabled) {
        <a routerLink="/plugins" [queryParams]="{ plugin: p.manifest.id }">{{
          tr('Open {0} ↗', p.manifest.name)
        }}</a>
        <a routerLink="/plugins" [queryParams]="{ plugin: p.manifest.id }" fragment="appearance">{{
          tr('Customize the display ↗')
        }}</a>
      }
    </section>
    @if (upgrading()) {
      <fauve-plugin-upgrade [plugin]="p" (cancel)="upgrading.set(false)" />
    } @else {
      <button (click)="upgrading.set(true)">{{ tr('Edit fields and view') }}</button>
    }
    <section>
      <h3>{{ tr('Golem access') }}</h3>
      <p>
        {{
          tr('Choose which golems can read, add, edit and delete your records in private chats.')
        }}
      </p>
      @if (companion.golem(); as golem) {
        <label class="check"
          ><input type="checkbox" checked disabled />{{
            tr('{0}, your golem, always has access', golem.name)
          }}</label
        >
      }
      @for (bot of privateBots(); track bot.id) {
        <label class="check"
          ><input
            type="checkbox"
            [checked]="p.grants.includes(bot.id)"
            [disabled]="plugins.busy()"
            (change)="grant(bot.id, !p.grants.includes(bot.id))"
          />{{ bot.name }}</label
        >
      } @empty {
        <p>{{ tr('No private golem available.') }}</p>
      }
      @if (p.enabled && (p.grants.length || companion.golem())) {
        <p>{{ tr('Try it in a chat with an authorized golem using an MCP agent.') }}</p>
        <strong>{{ tr('“What can I do with {0}?”', p.manifest.name) }}</strong>
      }
    </section>
    <details>
      <summary>{{ tr('Export or publish') }}</summary>
      <p>
        {{
          tr(
            'Only the manifest below will be shared. Check its contents. Records and permissions stay on your server.'
          )
        }}
      </p>
      <textarea
        readonly
        [attr.aria-label]="tr('Manifest to share')"
        #code
        rows="8"
        [value]="manifest()"
        (click)="code.select()"
      ></textarea>
      <div class="bar">
        <button (click)="download()">{{ tr('Download JSON') }}</button>
        @if (confirming() === 'publish') {
          <button class="primary" [disabled]="plugins.busy()" (click)="publish()">
            {{ tr('Confirm publication') }}
          </button>
          <button (click)="confirming.set('')">{{ tr('Undo') }}</button>
        } @else {
          <button (click)="confirming.set('publish')">{{ tr('Publish to Marketplace') }}</button>
        }
      </div>
      <p>{{ tr('Visible to users of the same shared catalog.') }}</p>
    </details>
    <div class="bar">
      @if (confirming() === 'remove') {
        <p>
          {{
            tr(
              'Delete this plugin and its {0} records from this server? This cannot be undone.',
              p.rows.length
            )
          }}
        </p>
        <button class="danger" [disabled]="plugins.busy()" (click)="uninstall()">
          {{ tr('Confirm uninstall') }}
        </button>
        <button (click)="confirming.set('')">{{ tr('Undo') }}</button>
      } @else {
        <button class="danger" (click)="confirming.set('remove')">{{ tr('Uninstall') }}</button>
      }
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PluginAdmin {
  protected readonly tr = translate;

  readonly plugins = inject(UserPluginsFacade);
  /** It presents every enabled plugin, so the server asks no grant of it. */
  readonly companion = inject(CompanionFacade);
  readonly plugin = input.required<UserPlugin>();
  readonly removed = output<void>();
  private readonly bots = inject(BotsFacade);
  private readonly shop = inject(ShoppingFacade);
  readonly privateBots = computed(() =>
    this.bots
      .bots()
      .filter(
        (bot) =>
          bot.id !== this.companion.golem()?.id &&
          !this.shop.list()?.sharedBotIds?.includes(bot.id),
      ),
  );
  readonly upgrading = signal(false);
  readonly confirming = signal('');
  readonly manifest = computed(() => JSON.stringify(this.plugin().manifest, null, 2));
  async publish() {
    await this.plugins.market(this.plugin());
    this.confirming.set('');
  }
  grant(botId: string, allow: boolean) {
    const p = this.plugin();
    void this.plugins.change({
      type: 'grant',
      pluginId: p.manifest.id,
      revision: p.revision,
      botId,
      allow,
    });
  }
  async uninstall() {
    const p = this.plugin();
    if (
      await this.plugins.change({
        type: 'uninstall',
        pluginId: p.manifest.id,
        revision: p.revision,
      })
    )
      this.removed.emit();
  }
  download() {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([this.manifest()], { type: 'application/json' }));
    link.download = this.plugin().manifest.id + '.plugin.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
}
