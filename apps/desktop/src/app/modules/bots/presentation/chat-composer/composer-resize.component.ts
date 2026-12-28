import { translate } from '@/core/i18n';
import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

@Component({
  selector: 'fauve-composer-resize',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './composer-resize.component.html',
  styleUrl: './composer-resize.component.css',
})
export class ComposerResize {
  protected readonly tr = translate;
  readonly box = input.required<HTMLFormElement>();
  readonly resize = output<number | null>();
  protected drag: { id: number; bottom: number } | null = null;

  protected start(event: PointerEvent): void {
    if (!event.isPrimary || event.button !== 0 || !(event.currentTarget instanceof HTMLElement))
      return;
    // Keep the selection and the on-screen keyboard while dragging the top edge.
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    this.drag = { id: event.pointerId, bottom: event.clientY + this.box().offsetHeight };
  }

  protected move(event: PointerEvent): void {
    if (this.drag?.id !== event.pointerId) return;
    this.resize.emit(Math.max(0, this.drag.bottom - event.clientY));
  }

  protected key(event: KeyboardEvent): void {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    this.resize.emit(this.box().offsetHeight + (event.key === 'ArrowUp' ? 24 : -24));
  }
}
