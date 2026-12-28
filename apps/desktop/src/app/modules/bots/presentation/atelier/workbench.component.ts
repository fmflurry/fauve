import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import type { BotAppearance } from '@fauve/shared';
import { BotAvatar } from '@/modules/bots/presentation/bot-avatar/bot-avatar.component';

@Component({
  selector: 'fauve-workbench',
  imports: [BotAvatar],
  host: { 'aria-hidden': 'true' },
  templateUrl: './workbench.component.html',
  styles: `
    :host {
      display: block;
      position: relative;
      width: 15rem;
      aspect-ratio: 264 / 108;
      background: radial-gradient(ellipse at 55% 75%, #ee8b3038, transparent 70%);
      pointer-events: none;
    }
    svg {
      display: block;
      width: 100%;
    }
    fauve-bot-avatar {
      position: absolute;
      bottom: 17%;
      left: 37%;
      width: 31%;
      height: auto;
      aspect-ratio: 1;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Workbench {
  readonly botId = input.required<string>();
  readonly appearance = input<BotAppearance | null>(null);
}
