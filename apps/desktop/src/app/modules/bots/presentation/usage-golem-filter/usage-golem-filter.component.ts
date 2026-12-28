import { translate } from '@/core/i18n';
import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { percent } from '@/modules/bots/core/rules/token-usage-charts';
import { exactTokens, formatTokens } from '@/modules/bots/core/rules/token-usage-view';
import type { UsageGolemChoice } from '@/modules/bots/core/rules/usage-filter';
import { BotAvatar } from '@/modules/bots/presentation/bot-avatar/bot-avatar.component';

@Component({
  selector: 'fauve-usage-golem-filter',
  imports: [BotAvatar],
  template: `
    <div class="head">
      <h3 class="group" id="usage-golems-title">{{ tr('By agent') }}</h3>
      <button
        type="button"
        class="all"
        data-usage-all-golems
        [class.active]="!filtered()"
        [attr.aria-pressed]="!filtered()"
        (click)="all.emit()"
      >
        {{ tr('All agents') }}
      </button>
    </div>
    <p class="hint">
      {{
        filtered()
          ? tr('{0} of {1} selected · Totals include all agents', picked(), choices().length)
          : tr('Click an agent to filter the dashboard')
      }}
    </p>
    <ul class="rows" aria-labelledby="usage-golems-title">
      @for (golem of choices(); track golem.id) {
        <li>
          <button
            type="button"
            class="row"
            [class.picked]="golem.picked"
            [class.dim]="filtered() && !golem.picked"
            [attr.aria-pressed]="golem.picked"
            [attr.data-usage-golem]="golem.id"
            [style.--bot-edge]="golem.color"
            [attr.aria-label]="tr('{0}, {1} tokens', golem.name, format(golem.total))"
            (click)="toggled.emit(golem.id)"
          >
            <span class="golem-tag">
              <fauve-bot-avatar
                aria-hidden="true"
                [botId]="golem.id"
                [appearance]="golem.appearance"
              />
              <span class="golem-tag-name">{{ golem.name }}</span>
            </span>
            <span class="value" [title]="exact(golem.total)">{{ format(golem.total) }}</span>
            <span class="share">{{ pct(golem.total === null ? null : golem.share) }}</span>
            <span class="bar" [style.width.%]="bar(golem)"></span>
          </button>
        </li>
      } @empty {
        <li class="quiet">{{ tr('No agent worked in this period.') }}</li>
      }
    </ul>
  `,
  styleUrls: ['../usage-controls.css', './usage-golem-filter.component.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UsageGolemFilter {
  protected readonly tr = translate;

  readonly choices = input.required<readonly UsageGolemChoice[]>();
  readonly toggled = output<string>();
  readonly all = output<void>();

  readonly picked = computed(() => this.choices().filter((golem) => golem.picked).length);
  readonly filtered = computed(() => this.picked() > 0);
  private readonly most = computed(() =>
    Math.max(0, ...this.choices().map((golem) => golem.total ?? 0)),
  );
  readonly format = formatTokens;
  readonly exact = exactTokens;
  readonly pct = percent;

  bar(golem: UsageGolemChoice): number {
    const most = this.most();
    return most > 0 ? ((golem.total ?? 0) / most) * 100 : 0;
  }
}
