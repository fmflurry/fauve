import { HarnessLogo } from '../harness-logo.directive';
import { translate } from '@/core/i18n';
import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { percent, type ShareRow } from '@/modules/bots/core/rules/token-usage-charts';
import { exactTokens, formatTokens } from '@/modules/bots/core/rules/token-usage-view';

@Component({
  imports: [HarnessLogo],
  selector: 'fauve-usage-ranking',
  template: `
    <h3 class="group">{{ heading() }}</h3>
    @if (stacked() && whole().length > 0) {
      <div class="whole" role="img" [attr.aria-label]="heading() + ': ' + summary()">
        @for (row of whole(); track row.id) {
          <span
            [style.flex-grow]="row.share"
            [style.background]="tone(row.slot)"
            [title]="row.label + ': ' + pct(row.share)"
          ></span>
        }
      </div>
    }
    <ol class="rows">
      @for (row of shown(); track row.id; let index = $index) {
        <li [attr.data-rank]="row.id">
          @if (stacked()) {
            <span class="legend">
              <span class="swatch" [style.background]="tone(row.slot)"></span>
              @if (providers()) {
                <fauve-harness-logo [agent]="row.id" />
              }
            </span>
          } @else {
            <span class="rank">{{ index + 1 }}</span>
          }
          <span class="label" [title]="row.label + ' · ' + row.detail">
            <span class="name">{{ row.label }}</span>
            @if (row.detail) {
              <span class="detail">{{ row.detail }}</span>
            }
          </span>
          <span class="value" [title]="exact(row.total)">{{ format(row.total) }}</span>
          <span class="share" [title]="tr('{0} of period tokens', pct(row.share))">{{
            pct(row.share)
          }}</span>
        </li>
      } @empty {
        <li class="quiet">{{ empty() ?? tr('Nothing in this period.') }}</li>
      }
    </ol>
    @if (rows().length > shown().length) {
      <p class="more">{{ tr('+ {0} more', rows().length - shown().length) }}</p>
    }
  `,
  styleUrls: ['../usage-controls.css', './usage-ranking.component.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UsageRanking {
  protected readonly tr = translate;

  readonly heading = input.required<string>();
  readonly rows = input.required<readonly ShareRow[]>();
  readonly stacked = input(false);
  readonly providers = input(false);
  readonly limit = input(6);
  readonly empty = input<string>();

  readonly shown = computed(() => this.rows().slice(0, this.limit()));
  readonly whole = computed(() => this.rows().filter((row) => (row.share ?? 0) > 0));
  readonly summary = computed(() =>
    this.whole()
      .map((row) => `${row.label} ${percent(row.share)}`)
      .join(', '),
  );
  readonly format = formatTokens;
  readonly exact = exactTokens;
  readonly pct = percent;

  tone(slot: number): string {
    return `var(--s${slot})`;
  }
}
