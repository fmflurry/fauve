import { DestroyRef, Directive, inject } from '@angular/core';
import { CdkDrag } from '@angular/cdk/drag-drop';
import { touchDragDelay } from '@/modules/bots/core/rules/long-press';

@Directive({
  selector: '[cdkDrag][fauveLongPressDrag]',
  host: { class: 'long-press-drag' },
})
export class LongPressDrag {
  constructor() {
    const drag = inject(CdkDrag, { self: true });
    drag.dragStartDelay = touchDragDelay;
    const started = drag.started.subscribe(({ event }) => {
      if (typeof TouchEvent !== 'undefined' && event instanceof TouchEvent) {
        navigator.vibrate?.(8);
      }
    });
    inject(DestroyRef).onDestroy(() => started.unsubscribe());
  }
}
