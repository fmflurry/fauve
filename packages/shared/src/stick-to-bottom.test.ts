import { describe, expect, it } from 'vitest';
import {
  distanceToBottom,
  isAtBottom,
  StickToBottom,
  stickToBottomPx,
  watchReaderScroll,
  type ScrollElement,
} from './stick-to-bottom.js';

const box = (scrollTop: number, scrollHeight = 2000) => ({
  scrollTop,
  scrollHeight,
  clientHeight: 600,
});

describe('distanceToBottom and isAtBottom', () => {
  it('reads the distance to the end, never below zero', () => {
    expect(distanceToBottom(box(1400))).toBe(0);
    expect(distanceToBottom(box(1000))).toBe(400);
    expect(distanceToBottom(box(1500))).toBe(0);
  });

  it('counts the last 48 px as the end', () => {
    expect(stickToBottomPx).toBe(48);
    expect(isAtBottom(box(1400 - 47))).toBe(true);
    expect(isAtBottom(box(1400 - 48))).toBe(false);
    expect(isAtBottom(box(1300), 160)).toBe(true);
  });
});

describe('StickToBottom', () => {
  it('follows from the start', () => {
    const stick = new StickToBottom();
    expect(stick.following).toBe(true);
    expect(stick.shouldPin).toBe(true);
  });

  it('stops following when the reader scrolls up, even a few pixels from the end', () => {
    const stick = new StickToBottom();
    stick.placed(box(1400));
    stick.scrolled(box(1395));
    expect(stick.following).toBe(false);
  });

  it('keeps following through the echo of its own pin while the reply grows', () => {
    const stick = new StickToBottom();
    stick.placed(box(1400));
    stick.scrolled(box(1400, 2100));
    expect(stick.following).toBe(true);
    stick.placed(box(1500, 2100));
    stick.scrolled(box(1500, 2100));
    expect(stick.following).toBe(true);
  });

  it('keeps following when the box shrinks under a reader at the end and clamps them up', () => {
    const stick = new StickToBottom();
    stick.placed(box(1400));
    stick.scrolled(box(1300, 1900));
    expect(stick.following).toBe(true);
  });

  it('stays put while the reader reads above, whatever grows below', () => {
    const stick = new StickToBottom();
    stick.placed(box(1400));
    stick.scrolled(box(600));
    stick.scrolled(box(600, 3000));
    stick.scrolled(box(600, 4000));
    expect(stick.shouldPin).toBe(false);
  });

  it('follows again once the reader scrolls back down into the last 48 px', () => {
    const stick = new StickToBottom();
    stick.placed(box(1400));
    stick.scrolled(box(600));
    stick.scrolled(box(1300));
    expect(stick.following).toBe(false);
    stick.scrolled(box(1380));
    expect(stick.following).toBe(true);
  });

  it('does not take a slow scroll up inside the last 48 px for a return', () => {
    const stick = new StickToBottom();
    stick.placed(box(1400));
    for (const top of [1397, 1394, 1391, 1388]) {
      stick.scrolled(box(top));
      expect(stick.following).toBe(false);
    }
  });

  it('stops at once on an intent to go up, before any scroll event', () => {
    const stick = new StickToBottom();
    stick.intendUp(box(1400));
    expect(stick.shouldPin).toBe(false);
  });

  it('ignores an intent to go up in a box with nowhere to go', () => {
    const stick = new StickToBottom();
    stick.intendUp({ scrollTop: 0, scrollHeight: 300, clientHeight: 600 });
    expect(stick.following).toBe(true);
  });

  it('pins nothing while held, and follows on release only at the end', () => {
    const stick = new StickToBottom();
    stick.hold();
    expect(stick.following).toBe(true);
    expect(stick.shouldPin).toBe(false);
    stick.letGo(box(1400));
    expect(stick.shouldPin).toBe(true);

    stick.hold();
    stick.scrolled(box(900));
    stick.letGo(box(900));
    expect(stick.shouldPin).toBe(false);
  });

  it('ignores a release with nothing held', () => {
    const stick = new StickToBottom();
    stick.placed(box(1400));
    stick.scrolled(box(1380));
    expect(stick.following).toBe(false);
    stick.letGo(box(1380));
    expect(stick.following).toBe(false);
  });

  it('follows again on a send or an opened chat, and lets go of a hold', () => {
    const stick = new StickToBottom();
    stick.hold();
    stick.release();
    stick.follow();
    expect(stick.shouldPin).toBe(true);
  });

  it('reads a jump as following only when it lands at the end', () => {
    const stick = new StickToBottom();
    stick.jumped(box(0));
    expect(stick.following).toBe(false);
    stick.scrolled(box(0));
    expect(stick.following).toBe(false);
    stick.jumped(box(1400));
    expect(stick.following).toBe(true);
  });
});

function element(start = box(1400)) {
  const listeners = new Map<string, ((event: unknown) => void)[]>();
  const documentListeners = new Map<string, ((event: unknown) => void)[]>();
  const target = (map: typeof listeners) => ({
    addEventListener: (type: string, listener: (event: unknown) => void) => {
      map.set(type, [...(map.get(type) ?? []), listener]);
    },
    removeEventListener: (type: string, listener: (event: unknown) => void) => {
      map.set(
        type,
        (map.get(type) ?? []).filter((entry) => entry !== listener),
      );
    },
  });
  const el = {
    ...start,
    clientWidth: 590,
    getBoundingClientRect: () => ({ left: 10 }),
    ...target(listeners),
    ownerDocument: target(documentListeners),
  };
  const fire = (type: string, event: unknown = {}, map = listeners) => {
    for (const listener of map.get(type) ?? []) {
      listener(event);
    }
  };
  return {
    el: el as typeof el & ScrollElement,
    fire,
    fireDocument: (type: string, event: unknown = {}) => fire(type, event, documentListeners),
    count: () =>
      [...listeners.values(), ...documentListeners.values()].reduce(
        (sum, list) => sum + list.length,
        0,
      ),
  };
}

describe('watchReaderScroll', () => {
  it('stops following on a wheel up, not on a wheel down or a pinch', () => {
    const { el, fire } = element();
    const stick = new StickToBottom();
    watchReaderScroll(el, stick);
    fire('wheel', { deltaY: 40 });
    fire('wheel', { deltaY: -40, ctrlKey: true });
    expect(stick.following).toBe(true);
    fire('wheel', { deltaY: -4 });
    expect(stick.following).toBe(false);
  });

  it('stops following on an up key, unless the key edits text', () => {
    const { el, fire } = element();
    const stick = new StickToBottom();
    watchReaderScroll(el, stick);
    fire('keydown', { key: 'ArrowUp', target: { tagName: 'TEXTAREA' } });
    fire('keydown', { key: 'PageUp', target: { isContentEditable: true } });
    fire('keydown', { key: ' ' });
    fire('keydown', { key: 'ArrowDown', target: null });
    expect(stick.following).toBe(true);
    fire('keydown', { key: ' ', shiftKey: true, target: { tagName: 'LI' } });
    expect(stick.following).toBe(false);
    stick.follow();
    fire('keydown', { key: 'Home' });
    expect(stick.following).toBe(false);
  });

  it('holds while a finger is down, and reads its direction', () => {
    const { el, fire } = element();
    const stick = new StickToBottom();
    watchReaderScroll(el, stick);
    fire('touchstart', { touches: [{ clientY: 300 }] });
    expect(stick.shouldPin).toBe(false);
    fire('touchmove', { touches: [{ clientY: 280 }] });
    expect(stick.following).toBe(true);
    fire('touchmove', { touches: [] });
    fire('touchmove', { touches: [{ clientY: 320 }] });
    expect(stick.following).toBe(false);
    fire('touchend', { touches: [{ clientY: 320 }] });
    expect(stick.shouldPin).toBe(false);
    el.scrollTop = 1000;
    fire('touchend', { touches: [] });
    expect(stick.shouldPin).toBe(false);

    stick.follow();
    fire('touchstart', { touches: [] });
    el.scrollTop = 1400;
    fire('touchcancel');
    expect(stick.shouldPin).toBe(true);
  });

  it('holds while the scroll bar is grabbed, and lets go on the document', () => {
    const { el, fire, fireDocument } = element();
    const stick = new StickToBottom();
    watchReaderScroll(el, stick);
    fire('pointerdown', { target: el, clientX: 300 });
    expect(stick.shouldPin).toBe(true);
    fire('pointerdown', { target: {}, clientX: 605 });
    expect(stick.shouldPin).toBe(true);
    fire('pointerdown', { target: el, clientX: 605 });
    expect(stick.shouldPin).toBe(false);
    fireDocument('pointerup');
    expect(stick.shouldPin).toBe(true);
    fire('pointerdown', { target: el, clientX: 605 });
    fireDocument('pointercancel');
    expect(stick.shouldPin).toBe(true);
  });

  it('reads each scroll event and tells the caller', () => {
    const { el, fire } = element();
    const stick = new StickToBottom();
    stick.placed(el);
    let changes = 0;
    watchReaderScroll(el, stick, () => changes++);
    el.scrollTop = 900;
    fire('scroll');
    expect(stick.following).toBe(false);
    expect(changes).toBe(1);
  });

  it('works on an element with no document, and stops watching', () => {
    const { el, fire, count } = element();
    const bare: ScrollElement = { ...el, ownerDocument: null };
    const stick = new StickToBottom();
    const stop = watchReaderScroll(bare, stick);
    stop();
    fire('wheel', { deltaY: -40 });
    expect(stick.following).toBe(true);
    const stopAll = watchReaderScroll(el, stick);
    expect(count()).toBeGreaterThan(0);
    stopAll();
    expect(count()).toBe(0);
  });
});
