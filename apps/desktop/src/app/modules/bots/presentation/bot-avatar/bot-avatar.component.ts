import type { WorkPose } from '../../core/rules/work-activity';
import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import {
  mascotAppearance,
  felinePortrait,
  mascotBodies,
  mascotParts,
  mossTuft,
  paintSprout,
  type BotAppearance,
} from '@fauve/shared';

@Component({
  selector: 'fauve-bot-avatar',
  templateUrl: './bot-avatar.component.html',
  styleUrls: ['./bot-avatar.component.css', './bot-avatar.comet.css', './bot-avatar.motion.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[class.alive]': 'alive()',
    '[class.busy]': 'busy()',
    '[class.comet]': 'busy() && !pose()',
    '[attr.data-pose]': 'pose()',
    '[class.pin]': 'size() === "pin"',
    '[attr.data-bot-id]': 'botId()',
    '[style.--glow]': 'look().eyes',
  },
})
export class BotAvatar {
  readonly botId = input.required<string>();
  readonly alive = input(false);
  readonly busy = input(false);
  readonly pose = input<WorkPose | 'dot' | 'attention' | 'quiet' | null>(null);
  readonly size = input<'row' | 'pin'>('row');
  readonly appearance = input<BotAppearance | null>(null);
  readonly look = computed(() => mascotAppearance(this.botId(), this.appearance()));
  readonly portraitMode = input<'auto' | 'illustrated'>('auto');
  readonly portrait = computed(() => felinePortrait(this.look(), this.portraitMode()));
  readonly body = computed(() => mascotBodies[this.look().shape]);
  readonly sprout = computed(() => paintSprout(this.look()));
  readonly parts = mascotParts;
  readonly tuft = mossTuft;
  readonly sproutShift = computed(() => `translate(0 ${this.body().top - 11})`);
}
