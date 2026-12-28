import { translate } from '@/core/i18n';
import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { mascotAppearance } from '@fauve/shared';
import type { ChipBot } from '@/modules/bots/core/rules/chip-bots';
import { GolemPortrait } from '../golem-portrait/golem-portrait.component';

@Component({
  selector: 'fauve-handoff-button',
  imports: [GolemPortrait],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[style.--light]': 'light()' },
  templateUrl: './handoff-button.component.html',
  styleUrl: './handoff-button.component.css',
})
export class HandoffButton {
  protected readonly tr = translate;

  readonly recipient = input.required<ChipBot>();
  readonly expanded = input<boolean | null>(null);
  readonly controls = input<string>();
  readonly pressed = output<void>();
  protected readonly light = computed(() => {
    const bot = this.recipient();
    return mascotAppearance(bot.id, bot.appearance).eyes;
  });
}
