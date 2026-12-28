import { translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  afterNextRender,
  input,
  output,
  viewChild,
} from '@angular/core';
import { closeOnBack } from '@/core/screen-history';

let nextId = 0;

@Component({
  selector: 'fauve-sheet-dialog',
  template: `
    <dialog
      #dialog
      [attr.aria-labelledby]="id"
      (cancel)="cancel($event)"
      (click)="backdrop($event)"
    >
      <header>
        <h2 [id]="id">{{ heading() }}</h2>
        <button type="button" class="icon" [attr.aria-label]="tr('Close')" (click)="closed.emit()">
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
        </button>
      </header>
      <ng-content />
    </dialog>
  `,
  styles: `
    dialog {
      box-sizing: border-box;
      width: min(42rem, calc(100vw - 2rem));
      max-height: min(44rem, calc(100dvh - 4rem));
      margin: 2rem auto auto;
      padding: 0.9rem 1rem 1rem;
      border: 1px solid var(--line);
      border-radius: var(--slab);
      background: var(--bg-raised);
      color: var(--text);
      box-shadow: 0 1.5rem 4rem rgba(0, 0, 0, 0.5);
    }
    dialog[open] {
      display: flex;
      flex-direction: column;
      gap: 0.7rem;
    }
    dialog::backdrop {
      background: rgba(0, 0, 0, 0.55);
    }
    header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.5rem;
    }
    h2 {
      margin: 0;
      font-size: 1rem;
    }
    svg {
      fill: none;
      stroke: currentColor;
      stroke-width: 1.6;
      stroke-linecap: round;
    }
    @media (max-width: 700px) {
      dialog {
        width: 100vw;
        max-width: none;
        height: 100dvh;
        max-height: none;
        margin: 0;
        padding: calc(env(safe-area-inset-top) + 0.6rem) 0.8rem
          calc(env(safe-area-inset-bottom) + 0.8rem);
        border: 0;
        border-radius: 0;
      }
      .icon {
        width: 2.75rem;
        height: 2.75rem;
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SheetDialog {
  protected readonly tr = translate;

  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  readonly id = `sheet-${++nextId}`;
  readonly heading = input.required<string>();
  readonly closed = output();

  constructor() {
    closeOnBack(() => this.closed.emit());
    afterNextRender(() => {
      const dialog = this.dialog().nativeElement;
      if (typeof dialog.showModal === 'function') {
        dialog.showModal();
      } else {
        dialog.setAttribute('open', '');
      }
    });
  }

  protected cancel(event: Event): void {
    event.preventDefault();
    this.closed.emit();
  }

  protected backdrop(event: Event): void {
    if (event.target === this.dialog().nativeElement) {
      this.closed.emit();
    }
  }
}
