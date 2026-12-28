import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  untracked,
} from '@angular/core';
import { mascotAppearance, type BotAppearance } from '@fauve/shared';
import { HomeViewState } from '@/modules/bots/core/rules/home-view';
import { PlaceStage } from '@/modules/bots/core/rules/places';
import { BotAvatar } from '@/modules/bots/presentation/bot-avatar/bot-avatar.component';
import { PortraitStudio } from './portrait-studio';

/**
 * A golem small, in the stone of the companion: its picture, or a pebble with its eyes until the
 * stage has drawn it. Where no stage can draw it, it is the flat golem of the lists.
 */
@Component({
  selector: 'fauve-golem-portrait',
  imports: [BotAvatar],
  template: `
    @if (picture(); as source) {
      <img [src]="source" alt="" />
    } @else if (expected()) {
      <span class="pebble"><i></i><i></i></span>
    } @else {
      <fauve-bot-avatar [botId]="botId()" [appearance]="appearance()" [busy]="busy()" />
    }
  `,
  styleUrl: './golem-portrait.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[class.busy]': 'busy() && (picture() !== null || expected())',
    '[style.--stone]': 'look().color',
    '[style.--light]': 'look().eyes',
  },
})
export class GolemPortrait {
  private readonly studio = inject(PortraitStudio);
  private readonly home = inject(HomeViewState);
  private readonly beside = inject(PlaceStage, { optional: true }) !== null;
  readonly botId = input.required<string>();
  readonly appearance = input<BotAppearance | null>(null);
  readonly busy = input(false);
  /** Of stone everywhere, for what is not a page beside the companion. */
  readonly stone = input(false);

  private readonly carved = computed(() => this.stone() || this.beside);
  protected readonly look = computed(() => mascotAppearance(this.botId(), this.appearance()));
  protected readonly picture = computed(() =>
    this.carved() ? this.studio.picture(this.look()) : null,
  );
  /** The stage of the companion is there to draw it. */
  protected readonly expected = computed(
    () =>
      (this.beside || (this.stone() && this.home.onStage() !== null)) &&
      !this.studio.refused(this.look()),
  );

  constructor() {
    effect(() => {
      const look = this.look();
      if (this.carved() && this.picture() === null) untracked(() => this.studio.ask(look));
    });
  }
}
