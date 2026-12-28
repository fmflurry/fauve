import { translate } from '@/core/i18n';
import { CdkDrag } from '@angular/cdk/drag-drop';
import { ChangeDetectionStrategy, Component, inject, output } from '@angular/core';

export type CallSize = { width: number; height: number };

@Component({
  selector: 'fauve-call-resize',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <button
      type="button"
      [attr.aria-label]="tr('Resize call window')"
      [title]="tr('Drag or use arrow keys to resize. Double-click or press Enter to reset.')"
      (pointerdown)="start($event)"
      (pointermove)="move($event)"
      (lostpointercapture)="drag = null"
      (keydown)="key($event)"
      (dblclick)="resize.emit(null)"
      (click)="$event.detail === 0 && resize.emit(null)"
    >
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path
          d="M2 5l9 9M2 10l4 4"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
        />
      </svg>
    </button>
  `,
  styles: `
    button {
      position: absolute;
      bottom: 1px;
      left: 1px;
      display: grid;
      place-items: center;
      width: 2rem;
      height: 2rem;
      border-radius: 0 50% 0 1.5rem;
      color: var(--muted);
      background: transparent;
      border: none;
      padding: 0;
      cursor: nesw-resize;
      touch-action: none;
      user-select: none;
    }
    button:hover,
    button:focus-visible,
    button:active {
      color: var(--text);
      background: color-mix(in srgb, var(--text) 8%, transparent);
    }
    svg {
      width: 1rem;
    }
  `,
})
export class CallResize {
  protected readonly tr = translate;

  private readonly panel = inject(CdkDrag);
  readonly resize = output<CallSize | null>();
  protected drag: { id: number; x: number; y: number; rect: DOMRect } | null = null;

  protected start(event: PointerEvent): void {
    if (!event.isPrimary || event.button !== 0 || !(event.currentTarget instanceof HTMLElement))
      return;
    event.currentTarget.setPointerCapture(event.pointerId);
    this.drag = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      rect: this.panel.getRootElement().getBoundingClientRect(),
    };
  }

  protected move(event: PointerEvent): void {
    if (this.drag?.id !== event.pointerId) return;
    this.adjust(this.drag.rect, this.drag.x - event.clientX, event.clientY - this.drag.y);
  }

  protected key(event: KeyboardEvent): void {
    const dx = event.key === 'ArrowLeft' ? 16 : event.key === 'ArrowRight' ? -16 : 0;
    const dy = event.key === 'ArrowDown' ? 16 : event.key === 'ArrowUp' ? -16 : 0;
    if (!dx && !dy) return;
    event.preventDefault();
    this.adjust(this.panel.getRootElement().getBoundingClientRect(), dx, dy);
  }

  // The call is anchored at the top right, including after a CDK drag.
  private adjust(rect: DOMRect, dx: number, dy: number): void {
    const bounds = this.panel.getRootElement().parentElement!.getBoundingClientRect();
    this.resize.emit({
      width: Math.min(rect.right - bounds.left, Math.max(320, rect.width + dx)),
      height: Math.min(bounds.bottom - rect.top, Math.max(260, rect.height + dy)),
    });
  }
}
