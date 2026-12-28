import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  untracked,
  viewChild,
} from '@angular/core';
import { BrowserControlFacade } from '@/modules/bots/application/facades/browser-control.facade';
import { BrowserLive } from '@/modules/bots/presentation/browser-live/browser-live.component';

@Component({
  selector: 'fauve-browser-control',
  templateUrl: './browser-control.component.html',
  styleUrl: './browser-control.component.css',
  imports: [BrowserLive],
  providers: [BrowserControlFacade],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BrowserControl {
  private readonly control = inject(BrowserControlFacade);
  private readonly live = viewChild(BrowserLive);
  private entered = false;

  readonly botId = this.control.shown;
  readonly takenOver = computed(() => {
    const botId = this.botId();
    return botId !== null && this.control.phase(botId) === 'taken_over';
  });

  constructor() {
    effect(() => {
      const live = this.live();
      if (live === undefined) {
        this.entered = false;
        return;
      }
      const theatre = live.theatre();
      untracked(() => {
        if (!this.entered) {
          this.entered = true;
          live.enterTheatre();
        } else if (!theatre) {
          this.control.leave();
        }
      });
    });
  }

  release(botId: string): void {
    this.control.release(botId);
  }
}
