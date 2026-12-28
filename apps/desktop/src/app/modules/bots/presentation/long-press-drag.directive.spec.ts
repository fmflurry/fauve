import { CdkDrag, CdkDropList } from '@angular/cdk/drag-drop';
import { Component, signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { longPressMs } from '@/modules/bots/core/rules/long-press';
import { LongPressDrag } from '@/modules/bots/presentation/long-press-drag.directive';

@Component({
  imports: [CdkDropList, CdkDrag, LongPressDrag],
  template: `
    <ul cdkDropList>
      <li cdkDrag fauveLongPressDrag (cdkDragStarted)="starts.set(starts() + 1)">Builder</li>
      <li cdkDrag fauveLongPressDrag>Tester</li>
    </ul>
  `,
})
class Host {
  readonly starts = signal(0);
}

function touch(target: EventTarget, type: string, x: number, y: number): void {
  const event = new TouchEvent(type, { bubbles: true, cancelable: true });
  const point = { identifier: 0, clientX: x, clientY: y, pageX: x, pageY: y, radiusX: 10 };
  const points = type === 'touchend' ? [] : [point];
  Object.defineProperty(event, 'touches', { value: points });
  Object.defineProperty(event, 'targetTouches', { value: points });
  Object.defineProperty(event, 'changedTouches', { value: [point] });
  target.dispatchEvent(event);
}

function mouse(target: EventTarget, type: string, x: number, y: number): void {
  target.dispatchEvent(
    new MouseEvent(type, {
      bubbles: true,
      clientX: x,
      clientY: y,
      button: 0,
      buttons: 1,
      detail: 1,
    }),
  );
}

describe('LongPressDrag', () => {
  let fixture: ComponentFixture<Host>;
  let row: HTMLElement;

  beforeEach(() => {
    vi.useFakeTimers();
    fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    row = fixture.nativeElement.querySelector('li') as HTMLElement;
  });

  afterEach(async () => {
    touch(document, 'touchend', 0, 0);
    mouse(document, 'mouseup', 0, 0);
    vi.useRealTimers();
    await new Promise((settled) => setTimeout(settled));
    Reflect.deleteProperty(navigator, 'vibrate');
    TestBed.resetTestingModule();
  });

  it('lets the page pan from a row, which the CDK alone forbids', () => {
    expect(row.classList).toContain('long-press-drag');
  });

  it('picks nothing up when a finger only rests on a row', () => {
    touch(row, 'touchstart', 50, 50);
    vi.advanceTimersByTime(longPressMs * 2);

    expect(fixture.componentInstance.starts()).toBe(0);
  });

  it('picks a row up once the finger held, and the finger feels it', () => {
    const vibrate = vi.fn();
    Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true });

    touch(row, 'touchstart', 50, 50);
    vi.advanceTimersByTime(longPressMs);
    touch(document, 'touchmove', 50, 80);

    expect(fixture.componentInstance.starts()).toBe(1);
    expect(vibrate).toHaveBeenCalledWith(8);
  });

  it('leaves a finger that slides before the hold to scroll the list', () => {
    touch(row, 'touchstart', 50, 50);
    vi.advanceTimersByTime(longPressMs / 2);
    touch(document, 'touchmove', 50, 80);
    vi.advanceTimersByTime(longPressMs);
    touch(document, 'touchmove', 50, 120);

    expect(fixture.componentInstance.starts()).toBe(0);
  });

  it('drags at once with a mouse', () => {
    mouse(row, 'mousedown', 50, 50);
    mouse(document, 'mousemove', 50, 80);

    expect(fixture.componentInstance.starts()).toBe(1);
  });
});
