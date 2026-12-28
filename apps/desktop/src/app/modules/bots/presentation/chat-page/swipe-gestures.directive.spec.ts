import { Component, signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { SwipeGestures } from '@/modules/bots/presentation/chat-page/swipe-gestures.directive';

@Component({
  imports: [SwipeGestures],
  template: `
    <main
      [fauveSwipeGestures]="on()"
      (swipeBack)="backs.set(backs() + 1)"
      (swipeReply)="replied.set($event)"
    >
      <ol class="transcript">
        <li data-message-id="m1" data-swipe-reply><p class="words">Hello</p></li>
        <li data-message-id="m2" data-swipe-reply><pre>const wide = 1;</pre></li>
        <li data-message-id="draft"><p class="draft">Writing…</p></li>
      </ol>
      <textarea aria-label="Message"></textarea>
    </main>
  `,
})
class Host {
  readonly on = signal(true);
  readonly backs = signal(0);
  readonly replied = signal<string | null>(null);
}

function pointer(
  target: Element,
  type: string,
  x: number,
  y = 200,
  pointerType = 'touch',
): PointerEvent {
  const event = new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    pointerId: 7,
    isPrimary: true,
    pointerType,
    clientX: x,
    clientY: y,
  });
  target.dispatchEvent(event);
  return event;
}

function drag(target: Element, from: number, to: number, pointerType = 'touch', dy = 0): void {
  pointer(target, 'pointerdown', from, 200, pointerType);
  pointer(target, 'pointermove', from + (to - from) / 2, 200 + dy / 2, pointerType);
  pointer(target, 'pointermove', to, 200 + dy, pointerType);
  pointer(target, 'pointerup', to, 200 + dy, pointerType);
}

describe('SwipeGestures', () => {
  let fixture: ComponentFixture<Host>;
  let host: Host;
  const el = (selector: string): HTMLElement =>
    fixture.nativeElement.querySelector(selector) as HTMLElement;

  beforeEach(() => {
    fixture = TestBed.createComponent(Host);
    host = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('goes back when a finger swipes from the left edge', () => {
    drag(el('.words'), 4, 160);
    expect(host.backs()).toBe(1);
    expect(host.replied()).toBeNull();
  });

  it('replies to a stored message a finger swipes across', () => {
    drag(el('.words'), 120, 220);
    expect(host.replied()).toBe('m1');
    expect(host.backs()).toBe(0);
  });

  it('moves the message with the finger, then puts it back', () => {
    const row = el('li[data-message-id="m1"]');
    pointer(row, 'pointerdown', 120);
    pointer(row, 'pointermove', 200);
    expect(row.style.transform).toBe('translateX(80px)');
    expect(row.classList.contains('swipe-ready')).toBe(true);
    pointer(row, 'pointercancel', 200);
    expect(row.style.transform).toBe('');
    expect(row.classList.contains('swiping')).toBe(false);
    expect(host.replied()).toBeNull();
  });

  it('never swipes with a mouse', () => {
    drag(el('.words'), 4, 200, 'mouse');
    drag(el('.words'), 120, 220, 'mouse');
    expect(host.backs()).toBe(0);
    expect(host.replied()).toBeNull();
  });

  it('cancels a swipe when leaving phone layout and listens again on return', () => {
    const row = el('li[data-message-id="m1"]');
    pointer(row, 'pointerdown', 120);
    pointer(row, 'pointermove', 200);
    host.on.set(false);
    fixture.detectChanges();
    expect(row.style.transform).toBe('');
    expect(row.classList.contains('swipe-ready')).toBe(false);
    host.on.set(true);
    fixture.detectChanges();
    pointer(row, 'pointerup', 200);
    expect(host.replied()).toBeNull();
    drag(row, 4, 160);
    expect(host.backs()).toBe(1);
  });

  it('leaves code that scrolls sideways, a draft, and the message field alone', () => {
    drag(el('pre'), 120, 220);
    drag(el('.draft'), 120, 220);
    drag(el('textarea'), 4, 200);
    expect(host.replied()).toBeNull();
    expect(host.backs()).toBe(0);
  });

  it('lets a scroll be a scroll', () => {
    drag(el('.words'), 120, 150, 'touch', 120);
    drag(el('.words'), 4, 30, 'touch', 160);
    expect(host.replied()).toBeNull();
    expect(host.backs()).toBe(0);
  });

  it('does nothing when the chat is not on a phone', () => {
    host.on.set(false);
    fixture.detectChanges();
    drag(el('.words'), 4, 200);
    drag(el('.words'), 120, 220);
    expect(host.backs()).toBe(0);
    expect(host.replied()).toBeNull();
  });
});
