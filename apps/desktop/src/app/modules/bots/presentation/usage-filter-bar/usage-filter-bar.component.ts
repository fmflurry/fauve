import { translate } from '@/core/i18n';
import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import type { TokenUsageFilter, TokenUsageType } from '@fauve/shared/token-usage';
import {
  isUsageFiltered,
  usageTypeOptions,
  type UsageGolemChoice,
} from '@/modules/bots/core/rules/usage-filter';
import { BotAvatar } from '@/modules/bots/presentation/bot-avatar/bot-avatar.component';

@Component({
  selector: 'fauve-usage-filter-bar',
  imports: [BotAvatar],
  template: `
    <div class="types segmented" role="group" [attr.aria-label]="tr('Show')">
      @for (option of types; track option.id) {
        <button
          type="button"
          [attr.data-usage-type]="option.id"
          [class.active]="option.id === filter().type"
          [attr.aria-pressed]="option.id === filter().type"
          (click)="typeChosen.emit(option.id)"
        >
          {{ option.label }}
        </button>
      }
    </div>
    @if (filtered()) {
      <div class="active" role="status" data-usage-active-filter>
        @if (filter().type !== 'all') {
          <span class="sr-only">{{ tr('{0} only', typeLabel()) }}</span>
        }
        @for (golem of picked(); track golem.id) {
          <button
            type="button"
            class="golem-tag"
            [style.--bot-edge]="golem.color"
            [attr.aria-label]="tr('Stop filtering by {0}', golem.name)"
            [attr.data-usage-picked]="golem.id"
            (click)="golemToggled.emit(golem.id)"
          >
            <fauve-bot-avatar
              aria-hidden="true"
              [botId]="golem.id"
              [appearance]="golem.appearance"
            />
            <span class="golem-tag-name">{{ golem.name }}</span>
            <span class="x" aria-hidden="true">×</span>
          </button>
        }
        <button type="button" class="clear" data-usage-clear-filter (click)="cleared.emit()">
          {{ tr('Clear filters') }}
        </button>
      </div>
    }
  `,
  styleUrls: ['../usage-controls.css', './usage-filter-bar.component.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UsageFilterBar {
  protected readonly tr = translate;

  readonly filter = input.required<TokenUsageFilter>();
  readonly choices = input.required<readonly UsageGolemChoice[]>();
  readonly typeChosen = output<TokenUsageType>();
  readonly golemToggled = output<string>();
  readonly cleared = output<void>();

  readonly types = usageTypeOptions;
  readonly filtered = computed(() => isUsageFiltered(this.filter()));
  readonly typeLabel = computed(
    () => usageTypeOptions.find((option) => option.id === this.filter().type)?.label ?? '',
  );
  readonly picked = computed(() => this.choices().filter((golem) => golem.picked));
}
