import { translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  afterNextRender,
  inject,
  input,
  output,
} from '@angular/core';
import { closeOnBack } from '@/core/screen-history';

let nextId = 0;

@Component({
  selector: 'fauve-confirm-dialog',
  templateUrl: './confirm-dialog.component.html',
  styleUrl: '../delete-bot-dialog/delete-bot-dialog.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ConfirmDialog {
  protected readonly tr = translate;
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly returnFocus =
    document.activeElement instanceof HTMLElement ? document.activeElement : null;

  readonly id = `confirm-${++nextId}`;
  readonly heading = input.required<string>();
  readonly body = input.required<string>();
  readonly cancelLabel = input<string>();
  readonly retryLabel = input<string>();
  readonly retried = output();
  readonly alternativeLabel = input<string>();
  readonly alternativeChosen = output();
  readonly warning = input(false);
  readonly confirmLabel = input<string>();
  readonly confirmed = output();
  readonly cancelled = output();

  constructor() {
    closeOnBack(() => this.cancel());
    afterNextRender(() =>
      this.host.nativeElement.querySelector<HTMLButtonElement>('.actions button')?.focus(),
    );
  }

  cancel(): void {
    this.cancelled.emit();
    if (this.returnFocus?.isConnected === true) {
      this.returnFocus.focus();
    }
  }

  confirm(): void {
    this.confirmed.emit();
  }

  trap(event: Event): void {
    const controls = this.host.nativeElement.querySelectorAll<HTMLElement>(
      '.dialog a[href], .dialog button',
    );
    const first = controls[0];
    const last = controls[controls.length - 1];
    if (
      !(event instanceof KeyboardEvent) ||
      event.key !== 'Tab' ||
      first === undefined ||
      last === undefined
    ) {
      return;
    }
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }
}
