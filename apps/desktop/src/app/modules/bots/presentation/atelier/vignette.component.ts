import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import type { BotAppearance } from '@fauve/shared';
import { BotAvatar } from '../bot-avatar/bot-avatar.component';
@Component({
  selector: 'fauve-vignette',
  imports: [BotAvatar],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'aria-hidden': 'true', '[attr.data-scene]': 'scene()' },
  templateUrl: './vignette.component.html',
  styleUrl: './vignette.component.css',
})
export class Vignette {
  readonly scene = input.required<
    'chat' | 'sleep' | 'search' | 'files' | 'offline' | 'capsule' | 'repair' | 'repaired'
  >();
  readonly id = input('atelier');
  readonly appearance = input<BotAppearance | null>(null);
}
