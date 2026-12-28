import { translate } from '@/core/i18n';
import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import type { YoutubeVideo } from '@fauve/shared';
import { openExternal } from '@/context-menu/clipboard';
import { QuickPlay, startLabel, watchUrl } from '@/modules/bots/core/rules/quick-play';

@Component({
  selector: 'fauve-youtube-card',
  templateUrl: './youtube-card.component.html',
  styleUrl: './youtube-card.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class YoutubeCard {
  protected readonly tr = translate;

  private readonly quickPlay = inject(QuickPlay);
  readonly video = input.required<YoutubeVideo>();
  readonly title = input<string | null>(null);

  readonly playing = computed(() => this.quickPlay.isPlaying(this.video().id));
  readonly label = computed(() => this.title() ?? translate('YouTube video {0}', this.video().id));
  readonly start = computed(() => startLabel(this.video().start));

  toggle(): void {
    if (this.playing()) {
      this.quickPlay.stop();
    } else {
      this.quickPlay.play(this.video(), this.title());
    }
  }

  openOnYoutube(): void {
    openExternal(watchUrl(this.video())).catch(() => undefined);
  }
}
