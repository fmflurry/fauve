import { translate } from '@/core/i18n';
import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { mascotAppearance, type BotAppearance } from '@fauve/shared';
import { ActivityFilterState } from '@/modules/bots/core/rules/activity-filter';
import { otherFilterKey, type GolemFilterEntry } from '@/modules/bots/core/rules/activity-view';
import { BotAvatar } from '@/modules/bots/presentation/bot-avatar/bot-avatar.component';

export type GolemFilterView = GolemFilterEntry & { readonly appearance: BotAppearance | null };

@Component({
  selector: 'fauve-activity-filter',
  imports: [BotAvatar],
  templateUrl: './activity-filter.component.html',
  styleUrl: './activity-filter.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ActivityFilter {
  protected readonly tr = translate;

  private readonly state = inject(ActivityFilterState);
  readonly entries = input.required<readonly GolemFilterView[]>();
  readonly hidden = this.state.hidden;
  readonly other = otherFilterKey;
  readonly anyHidden = computed(() => this.entries().some((entry) => this.hidden().has(entry.key)));

  color(entry: GolemFilterView): string {
    return entry.key === otherFilterKey
      ? 'var(--muted)'
      : mascotAppearance(entry.key, entry.appearance).eyes;
  }

  label(entry: GolemFilterView): string {
    const shown = this.hidden().has(entry.key) ? 'hidden' : 'shown';
    const active = entry.active > 0 ? `, ${entry.active} running` : '';
    return `${entry.title}: ${entry.total} item${entry.total === 1 ? '' : 's'}${active}, ${shown}`;
  }

  toggle(key: string): void {
    this.state.toggle(key);
  }

  showAll(): void {
    this.state.showAll();
  }
}
