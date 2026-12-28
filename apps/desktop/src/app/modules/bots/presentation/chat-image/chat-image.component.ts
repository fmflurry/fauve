import { translate } from '@/core/i18n';
import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  type ElementRef,
  afterRenderEffect,
  computed,
  input,
  output,
  viewChild,
} from '@angular/core';
import type { ImageSize } from '@/core/preferences';
import { copyHint, copyLabel, type CopyOutcome } from '@/modules/bots/core/rules/attachment-copy';
import { toggledImageSize, type ShownImageSize } from '@/modules/bots/core/rules/image-size';

@Component({
  selector: 'fauve-chat-image',
  imports: [NgTemplateOutlet],
  templateUrl: './chat-image.component.html',
  styleUrl: './chat-image.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChatImage {
  protected readonly tr = translate;

  readonly src = input.required<string | null>();
  readonly name = input.required<string>();
  readonly alt = input.required<string>();
  readonly size = input.required<ImageSize>();
  readonly openable = input(true);
  readonly copyState = input<CopyOutcome | null>(null);
  readonly showAs = input<ShownImageSize>('small');
  readonly outsideTitle = input<string | null>(null);

  readonly sizeChange = output<ImageSize>();
  readonly opened = output<void>();
  readonly copyFile = output<void>();
  readonly openOutside = output<void>();

  readonly full = computed(() => this.size() === 'full');
  readonly copyText = computed(() => copyLabel(this.copyState()));
  readonly copyTitle = computed(() => copyHint(this.copyState()) ?? this.copyText());

  private readonly line = viewChild<ElementRef<HTMLButtonElement>>('line');
  private readonly hide = viewChild<ElementRef<HTMLButtonElement>>('hide');
  private focusAfterSwap = false;

  constructor() {
    afterRenderEffect(() => {
      const target = this.size() === 'hidden' ? this.line() : this.hide();
      if (this.focusAfterSwap && target !== undefined) {
        this.focusAfterSwap = false;
        target.nativeElement.focus();
      }
    });
  }

  toggleSize(): void {
    const size = this.size();
    if (size !== 'hidden') {
      this.sizeChange.emit(toggledImageSize(size));
    }
  }

  fold(): void {
    this.focusAfterSwap = true;
    this.sizeChange.emit('hidden');
  }

  show(): void {
    this.focusAfterSwap = true;
    this.sizeChange.emit(this.showAs());
  }
}
