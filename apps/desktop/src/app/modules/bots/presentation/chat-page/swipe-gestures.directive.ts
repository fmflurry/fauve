import { Directive, ElementRef, effect, inject, input, output } from '@angular/core';
import {
  beginSwipe,
  endSwipe,
  moveSwipe,
  replyReady,
  swipeOffset,
  type SwipeTrack,
} from '@/modules/bots/core/rules/swipe';

const keepsTouch =
  'input, textarea, select, [contenteditable], pre, table, fauve-chat-composer, .message-picker, .message-actions, fauve-approval-card';
const keepsEdge = 'input, textarea, select, [contenteditable]';

@Directive({ selector: '[fauveSwipeGestures]' })
export class SwipeGestures {
  readonly enabled = input(false, { alias: 'fauveSwipeGestures' });
  readonly swipeBack = output<void>();
  readonly swipeReply = output<string>();

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private track: SwipeTrack | null = null;
  private pointer: number | null = null;
  private moved: HTMLElement | null = null;
  private messageId: string | null = null;

  constructor() {
    // A template listener would check the whole transcript on every pointer move.
    // Only a completed gesture needs to notify the chat.
    effect((cleanup) => {
      if (!this.enabled()) return;
      const listeners = new AbortController();
      const options = { passive: true, signal: listeners.signal };
      this.host.addEventListener('pointerdown', (event) => this.down(event), options);
      this.host.addEventListener('pointermove', (event) => this.move(event), options);
      this.host.addEventListener('pointerup', (event) => this.up(event), options);
      this.host.addEventListener('pointercancel', () => this.reset(), options);
      cleanup(() => {
        listeners.abort();
        this.reset();
      });
    });
  }

  private down(event: PointerEvent): void {
    if (
      !event.isPrimary ||
      (event.pointerType !== 'touch' && event.pointerType !== 'pen') ||
      !(event.target instanceof Element)
    ) {
      return;
    }
    this.reset();
    const target = event.target;
    const edgeOffset = event.clientX - this.host.getBoundingClientRect().left;
    const row = target.closest<HTMLElement>('.transcript > li[data-swipe-reply]');
    const onMessage =
      row !== null && this.host.contains(row) && target.closest(keepsTouch) === null;
    const track = beginSwipe(
      { x: event.clientX, y: event.clientY, at: event.timeStamp },
      { edgeOffset, onMessage },
    );
    if (track === null || (track.kind === 'back' && target.closest(keepsEdge) !== null)) {
      return;
    }
    this.track = track;
    this.pointer = event.pointerId;
    this.moved = track.kind === 'back' ? this.host : row;
    this.messageId = track.kind === 'reply' ? (row?.dataset['messageId'] ?? null) : null;
  }

  private move(event: PointerEvent): void {
    if (this.track === null || event.pointerId !== this.pointer) {
      return;
    }
    const wasReady = replyReady(this.track);
    this.track = moveSwipe(this.track, event.clientX, event.clientY);
    if (this.track.state === 'dropped') {
      this.reset();
      return;
    }
    if (this.track.state !== 'swiping' || this.moved === null) {
      return;
    }
    this.moved.classList.add('swiping');
    this.moved.style.transform = `translateX(${swipeOffset(this.track)}px)`;
    const ready = replyReady(this.track);
    this.moved.classList.toggle('swipe-ready', ready);
    if (ready && !wasReady) {
      navigator.vibrate?.(8);
    }
  }

  private up(event: PointerEvent): void {
    if (this.track === null || event.pointerId !== this.pointer) {
      return;
    }
    const done = endSwipe(this.track, event.timeStamp, this.host.clientWidth);
    const messageId = this.messageId;
    const moved = this.moved;
    this.reset();
    if (done === 'back' && moved !== null) {
      moved.style.transition = 'none';
      void moved.offsetWidth;
      moved.style.transition = '';
    }
    if (done === 'back') {
      this.swipeBack.emit();
    } else if (done === 'reply' && messageId !== null) {
      this.swipeReply.emit(messageId);
    }
  }

  private reset(): void {
    if (this.moved !== null) {
      this.moved.classList.remove('swiping', 'swipe-ready');
      this.moved.style.transform = '';
    }
    this.track = null;
    this.pointer = null;
    this.moved = null;
    this.messageId = null;
  }
}
