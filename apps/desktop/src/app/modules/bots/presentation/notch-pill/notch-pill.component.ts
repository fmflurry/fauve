import { translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  DOCUMENT,
  DestroyRef,
  type ElementRef,
  effect,
  inject,
  viewChild,
} from '@angular/core';
import { messageMaxLength } from '@fauve/shared';
import { Preferences } from '@/core/preferences';
import { NotchWindowFacade } from '@/modules/bots/application/facades/notch-window.facade';
import { BotAvatar } from '@/modules/bots/presentation/bot-avatar/bot-avatar.component';

const windowClass = 'notch-window';

@Component({
  selector: 'fauve-notch-pill',
  imports: [BotAvatar],
  templateUrl: './notch-pill.component.html',
  styleUrl: './notch-pill.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown.escape)': 'onEscape()' },
})
export class NotchPill {
  protected readonly tr = translate;

  private readonly facade = inject(NotchWindowFacade);
  private readonly preferences = inject(Preferences);
  private readonly field = viewChild<ElementRef<HTMLTextAreaElement>>('field');
  private readonly pill = viewChild<ElementRef<HTMLElement>>('pill');

  readonly notice = this.facade.notice;
  readonly expanded = this.facade.expanded;
  readonly topInset = this.facade.topInset;
  readonly maxLength = messageMaxLength;

  constructor() {
    const root = inject(DOCUMENT).documentElement;
    root.classList.add(windowClass);
    inject(DestroyRef).onDestroy(() => root.classList.remove(windowClass));
    effect(() => this.field()?.nativeElement.focus());
    effect((onCleanup) => {
      const pill = this.pill()?.nativeElement;
      if (pill === undefined || typeof ResizeObserver === 'undefined') {
        return;
      }
      const observer = new ResizeObserver(() =>
        this.facade.resize(pill.offsetHeight - this.topInset()),
      );
      observer.observe(pill);
      onCleanup(() => observer.disconnect());
    });
    this.facade.start();
  }

  hover(inside: boolean): void {
    this.facade.hover(inside);
  }

  openReply(): void {
    this.facade.openReply();
  }

  open(): void {
    this.facade.open();
  }

  dismiss(): void {
    this.facade.dismiss();
  }

  send(): void {
    this.facade.send(this.field()?.nativeElement.value ?? '');
  }

  onFieldKey(event: KeyboardEvent): void {
    if (this.preferences.sends(event)) {
      event.preventDefault();
      this.send();
    }
  }

  onEscape(): void {
    if (this.expanded()) {
      this.facade.closeReply();
    } else {
      this.facade.dismiss();
    }
  }
}
