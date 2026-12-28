import { translate } from '@/core/i18n';
import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  type TemplateRef,
  afterNextRender,
  input,
  output,
  viewChild,
} from '@angular/core';
import { closeOnBack } from '@/core/screen-history';

@Component({
  selector: 'fauve-routine-reader',
  imports: [NgTemplateOutlet],
  templateUrl: './routine-reader.component.html',
  styleUrl: './routine-reader.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RoutineReader {
  protected readonly tr = translate;

  readonly name = input.required<string>();
  readonly byline = input.required<string>();
  readonly body = input.required<TemplateRef<unknown>>();
  readonly origin = input.required<HTMLElement>();
  readonly closed = output();
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private motion?: Animation;

  constructor() {
    closeOnBack(() => this.close());
    afterNextRender(() => {
      const dialog = this.dialog().nativeElement;
      dialog.showModal();
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;

      const card = this.origin().getBoundingClientRect();
      const offset = card.top + card.height / 2 - dialog.clientHeight / 2;
      this.motion = dialog.animate(
        [
          { transform: `translateY(${offset}px) scale(0.9)`, opacity: 0 },
          { transform: 'none', opacity: 1 },
        ],
        { duration: 320, easing: 'cubic-bezier(0.2, 0.7, 0.2, 1)' },
      );
    });
  }

  protected close(): void {
    const finish = () => {
      this.dialog().nativeElement.close();
      this.closed.emit();
    };
    if (!this.motion) return finish();
    if (this.motion.playbackRate < 0) return;
    this.motion.onfinish = finish;
    this.motion.updatePlaybackRate(-1.5);
    this.motion.play();
  }
}
