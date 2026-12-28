import { translate } from '@/core/i18n';
import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { TokenUsageHour } from '@fauve/shared/token-usage';
import { usageHeatmap, weekdays } from '@/modules/bots/core/rules/token-usage-charts';
import { formatTokens } from '@/modules/bots/core/rules/token-usage-view';

@Component({
  selector: 'fauve-usage-heatmap',
  template: `
    <h3 class="group">{{ tr('Activity by hour') }}</h3>
    <div class="map" role="table" [attr.aria-label]="tr('Tokens by weekday and hour')">
      <span></span>
      @for (hour of hours; track hour) {
        <span class="hour" role="columnheader">{{ hour % 6 === 0 ? hour : '' }}</span>
      }
      @for (row of cells(); track $index) {
        <span class="day" role="rowheader">{{ days[$index] }}</span>
        @for (cell of row; track cell.hour) {
          <span
            class="cell"
            role="cell"
            [attr.data-level]="cell.level"
            [title]="tip(days[cell.weekday] ?? '', cell.hour, cell.total, cell.turns)"
          ></span>
        }
      }
    </div>
    <p class="scale" aria-hidden="true">
      {{ tr('Less') }}
      @for (level of levels; track level) {
        <span class="cell" [attr.data-level]="level"></span>
      }
      {{ tr('More') }}
    </p>
  `,
  styleUrls: ['../usage-controls.css', './usage-heatmap.component.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UsageHeatmap {
  protected readonly tr = translate;

  readonly hourly = input.required<readonly TokenUsageHour[]>();
  readonly hours = Array.from({ length: 24 }, (_, hour) => hour);
  readonly days = weekdays;
  readonly levels = [0, 1, 2, 3, 4];
  readonly cells = computed(() => usageHeatmap(this.hourly()));

  tip(day: string, hour: number, total: number, turns: number): string {
    const span = `${String(hour).padStart(2, '0')}:00–${String(hour + 1).padStart(2, '0')}:00`;
    return `${day} ${span}: ${formatTokens(total)} tokens, ${turns} ${turns === 1 ? 'turn' : 'turns'}`;
  }
}
