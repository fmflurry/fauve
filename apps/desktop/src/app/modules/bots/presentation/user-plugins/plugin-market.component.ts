import { PluginSkeleton } from './plugin-skeleton.component';
import { translate } from '@/core/i18n';
import { PluginImportReview } from './plugin-import-review.component';
import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { UserPluginsFacade } from '@/modules/bots/application/facades/user-plugins.facade';

@Component({
  selector: 'fauve-plugin-market',
  imports: [PluginSkeleton, PluginImportReview, RouterLink],
  providers: [UserPluginsFacade],
  styleUrl: './user-plugins.css',
  template: `
    <h3>Plugins</h3>
    <div class="bar">
      <a routerLink="/settings" [queryParams]="{ section: 'plugins' }">{{
        tr('Create, import or publish a plugin ↗')
      }}</a>
      <button [disabled]="plugins.busy()" (click)="plugins.market()">{{ tr('Refresh') }}</button>
    </div>
    @if (plugins.error()) {
      <p role="alert">{{ plugins.error() }}</p>
    }
    @if (plugins.catalogLoading()) {
      <fauve-plugin-skeleton [shape]="plugins.catalog().length ? 'progress' : 'rows'" />
    }
    @for (m of results(); track m.id + '@' + m.version) {
      <article>
        <strong>{{ tr('{0} · v{1}', m.name, m.version) }}</strong>
        <p>{{ m.description }}</p>
        @if (installed().has(m.id)) {
          <p>{{ tr('Already installed') }}</p>
        } @else if (review() === m) {
          <p>{{ tr('Fields · {0}', labels(m.fields)) }}</p>
          <fauve-plugin-import-review #checks [manifest]="m" [expanded]="true" />
          <p>{{ tr('Local installation without data or agent access.') }}</p>
          <div class="bar">
            <button
              class="primary"
              [disabled]="plugins.busy() || !checks.report().ok"
              (click)="plugins.change({ type: 'install', manifest: m })"
            >
              {{ tr('Install plugin') }}
            </button>
            <button (click)="review.set(null)">{{ tr('Undo') }}</button>
          </div>
        } @else {
          <button (click)="review.set(m)">{{ tr('Inspect plugin') }}</button>
        }
      </article>
    } @empty {
      @if (!plugins.catalogLoading() && !plugins.busy() && !plugins.error()) {
        <p>{{ tr('No matching plugins in this catalog.') }}</p>
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PluginMarket {
  protected readonly tr = translate;

  readonly plugins = inject(UserPluginsFacade);
  readonly query = input('');
  readonly review = signal<unknown>(null);
  readonly installed = computed(() => new Set(this.plugins.installed().map((p) => p.manifest.id)));
  readonly results = computed(() =>
    this.plugins
      .catalog()
      .filter((m) =>
        (m.name + ' ' + m.description).toLowerCase().includes(this.query().trim().toLowerCase()),
      ),
  );
  constructor() {
    this.plugins.browse();
  }
  labels(entries: { label: string }[]) {
    return entries.map((e) => e.label).join(', ');
  }
}
