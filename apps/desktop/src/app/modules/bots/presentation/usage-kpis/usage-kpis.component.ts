import { locale, translate } from '@/core/i18n';
import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { TokenUsageTotals } from '@fauve/shared/token-usage';
import { sparkline, type UsageBucket } from '@/modules/bots/core/rules/token-usage-charts';
import { exactTokens, formatTokens } from '@/modules/bots/core/rules/token-usage-view';

@Component({
  selector: 'fauve-usage-kpis',
  template: `
    <dl>
      @for (tile of tiles(); track tile.id) {
        <div [attr.data-kpi]="tile.id">
          <dt>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path [attr.d]="tile.icon" /></svg>
            {{ tile.label }}
          </dt>
          <dd [attr.title]="tile.title">{{ tile.value }}</dd>
          @if (tile.id === 'total' && trend()) {
            <svg class="spark" viewBox="0 0 100 32" preserveAspectRatio="none" aria-hidden="true">
              <path
                [attr.d]="trend() + 'V32H0Z'"
                fill="currentColor"
                fill-opacity=".09"
                stroke="none"
              />
              <path [attr.d]="trend()" vector-effect="non-scaling-stroke" />
            </svg>
          }
        </div>
      }
    </dl>
  `,
  styleUrl: './usage-kpis.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UsageKpis {
  readonly totals = input.required<TokenUsageTotals>();
  readonly days = input<readonly UsageBucket[]>([]);
  readonly sessionCount = input<number | null>(null);
  readonly trend = computed(() => {
    const values = this.days().map((day) => day.total);
    return values.length > 1 && values.some(Boolean) ? sparkline(values, 100, 32) : '';
  });

  readonly tiles = computed(() => {
    const { totalTokens, turns, unknownTurns } = this.totals();
    const known = turns - unknownTurns;
    const perTurn = totalTokens === null || known <= 0 ? null : Math.round(totalTokens / known);
    return [
      {
        id: 'total',
        label: translate('Total tokens'),
        icon: 'M12 2 2 7l10 5 10-5ZM2 12l10 5 10-5M2 17l10 5 10-5',
        value: formatTokens(totalTokens),
        title: exactTokens(totalTokens),
      },
      {
        id: 'turns',
        label: translate('Turns'),
        icon: 'M3 7h17l-4-4M21 17H4l4 4',
        value: turns.toLocaleString(locale()),
        title: null,
      },
      {
        id: 'sessions',
        label: translate('Sessions'),
        icon: 'M5 4h14q2 0 2 2v10q0 2-2 2H9l-6 4V6q0-2 2-2ZM8 9h8M8 13h5',
        value: this.sessionCount()?.toLocaleString(locale()) ?? '—',
        title: null,
      },
      {
        id: 'per-turn',
        label: translate('Tokens per turn'),
        icon: 'M3 18a10 10 0 1 1 18 0ZM12 14l5-6',
        value: formatTokens(perTurn),
        title: exactTokens(perTurn),
      },
    ];
  });
}
