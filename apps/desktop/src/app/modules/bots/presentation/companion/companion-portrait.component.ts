import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { mascotAppearance, type BotAppearance } from '@fauve/shared';
import { BotAvatar } from '@/modules/bots/presentation/bot-avatar/bot-avatar.component';
import { readPortrait } from './portrait-album';

/** The companion as its stage last pictured it, or its flat drawing before that. */
@Component({
  selector: 'fauve-companion-portrait',
  imports: [BotAvatar],
  template: `
    @if (picture(); as source) {
      <img [src]="source" alt="" />
    } @else {
      <fauve-bot-avatar [botId]="botId()" [appearance]="appearance()" />
    }
  `,
  styles: `
    :host {
      display: block;
      flex: none;
      width: 2.4rem;
      height: 2.4rem;
    }
    img,
    fauve-bot-avatar {
      display: block;
      width: 100%;
      height: 100%;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CompanionPortrait {
  readonly botId = input.required<string>();
  readonly appearance = input<BotAppearance | null>(null);
  protected readonly picture = computed(() =>
    readPortrait(mascotAppearance(this.botId(), this.appearance())),
  );
}
