import { translate } from '@/core/i18n';
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { DomSanitizer, type SafeResourceUrl } from '@angular/platform-browser';
import { openExternal } from '@/context-menu/clipboard';
import { GatewayConnection } from '@/connection/gateway-connection';
import { QuickPlay, watchUrl, youtubeEmbedUrl } from '@/modules/bots/core/rules/quick-play';

@Component({
  selector: 'fauve-mini-player',
  templateUrl: './mini-player.component.html',
  styleUrl: './mini-player.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MiniPlayer {
  protected readonly tr = translate;

  private readonly quickPlay = inject(QuickPlay);
  private readonly connection = inject(GatewayConnection);
  private readonly sanitizer = inject(DomSanitizer);

  readonly current = this.quickPlay.current;
  readonly expanded = this.quickPlay.expanded;
  readonly src = computed<SafeResourceUrl | null>(() => {
    const video = this.current();
    const url = video === null ? null : youtubeEmbedUrl(this.connection.url(), video);
    return url === null ? null : this.sanitizer.bypassSecurityTrustResourceUrl(url);
  });
  readonly label = computed(() => {
    const video = this.current();
    return video === null ? '' : (video.title ?? translate('YouTube video {0}', video.id));
  });

  toggleSize(): void {
    this.quickPlay.toggleExpanded();
  }

  close(): void {
    this.quickPlay.stop();
  }

  openOnYoutube(): void {
    const video = this.current();
    if (video !== null) {
      openExternal(watchUrl(video)).catch(() => undefined);
    }
  }
}
