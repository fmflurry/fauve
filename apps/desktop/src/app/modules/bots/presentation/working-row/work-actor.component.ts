import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { mascotAppearance, type BotAppearance } from '@fauve/shared';
import { Preferences } from '@/core/preferences';
import type { WorkPose } from '../../core/rules/work-activity';
import { BotAvatar } from '../bot-avatar/bot-avatar.component';

let nextActor = 0;
@Component({
  selector: 'fauve-work-actor',
  imports: [BotAvatar],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './work-actor.component.html',
  styleUrl: './work-actor.component.css',
  host: {
    'aria-hidden': 'true',
    '[attr.data-pose]': 'pose()',
    '[class.discreet]': 'discreet()',
    '[style.--shell]': 'look().color',
    '[style.--light]': 'look().eyes',
  },
})
export class WorkActor {
  readonly botId = input.required<string>();
  readonly appearance = input<BotAppearance | null>(null);
  readonly pose = input.required<WorkPose>();
  readonly compact = input(false);
  readonly preferences = inject(Preferences);
  readonly discreet = computed(() => this.compact() || this.preferences.discreetGolems());
  readonly look = computed(() => mascotAppearance(this.botId(), this.appearance()));
  readonly moving = computed(
    () => !this.discreet() && !['approval', 'interrupted', 'done', 'error'].includes(this.pose()),
  );
  readonly uid = 'worker-' + nextActor++;
  readonly brass = 'url(#' + this.uid + '-brass)';
  readonly glove = '#' + this.uid + '-glove';
}
