import { DestroyRef, Directive, inject, input, output, signal } from '@angular/core';
import { longPressMs, longPressSlopPx } from '@/modules/bots/core/rules/long-press';
import { replyDistancePx, replyMaxPx } from '@/modules/bots/core/rules/swipe';

@Directive({
  selector: 'button[fauveRoutineGesture]',
  host: {
    '(pointerdown)': 'start($event)',
    '(pointermove)': 'move($event)',
    '(pointerup)': 'end($event)',
    '(pointercancel)': 'reset()',
    '(contextmenu)': 'context($event)',
    '(click)': 'click($event)',
    '[style.transform]': "offset() ? 'translateX(' + offset() + 'px)' : null",
    '[class.dragging]': 'offset() !== 0',
    '[class.ready]': 'ready()',
  },
})
export class RoutineGesture {
  readonly direction = input.required<1 | -1 | 0>({ alias: 'fauveRoutineGesture' });
  readonly mark = output();
  readonly activate = output();
  protected readonly offset = signal(0);
  private pointer?: PointerEvent;
  private timer?: ReturnType<typeof setTimeout>;
  private suppressClick = false;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.reset());
  }

  protected start(event: PointerEvent): void {
    this.reset();
    this.suppressClick = false;
    if (!this.direction() || !event.isPrimary || event.pointerType === 'mouse') return;
    this.pointer = event;
    this.timer = setTimeout(() => {
      if (this.direction()) this.commit();
    }, longPressMs);
  }

  protected move(event: PointerEvent): void {
    const start = this.pointer;
    if (!start || event.pointerId !== start.pointerId) return;
    const dx = event.clientX - start.clientX;
    const dy = event.clientY - start.clientY;
    if (!this.suppressClick && Math.hypot(dx, dy) <= longPressSlopPx) return;
    clearTimeout(this.timer);
    this.suppressClick = true;
    const sign = this.direction();
    if (dx * sign <= Math.abs(dy)) return this.reset();
    this.offset.set(sign * Math.min(Math.abs(dx), replyMaxPx));
  }

  protected ready(): boolean {
    return this.offset() * this.direction() >= replyDistancePx;
  }

  protected end(event: PointerEvent): void {
    if (this.pointer?.pointerId !== event.pointerId) return;
    this.move(event);
    if (this.ready()) this.commit();
    else this.reset();
  }

  protected context(event: Event): void {
    event.preventDefault();
    if (!this.suppressClick && this.direction()) this.commit();
  }

  protected click(event: MouseEvent): void {
    if (!this.suppressClick || event.detail === 0) this.activate.emit();
  }

  private commit(): void {
    this.suppressClick = true;
    this.reset();
    this.mark.emit();
  }

  protected reset(): void {
    clearTimeout(this.timer);
    this.pointer = undefined;
    this.offset.set(0);
  }
}
