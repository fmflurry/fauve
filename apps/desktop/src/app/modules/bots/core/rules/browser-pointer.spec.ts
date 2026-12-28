import {
  beginScrollDrag,
  keyInput,
  legacyWheelDelta,
  moveScrollDrag,
  scrollDragSlopPx,
  softKeyInput,
  viewportPoint,
  viewportPointClamped,
  wheelDelta,
} from '@/modules/bots/core/rules/browser-pointer';

const box = { left: 100, top: 50, width: 400, height: 200 };
const plain = { ctrlKey: false, metaKey: false, altKey: false, shiftKey: false };

describe('browser pointer', () => {
  it('maps a point on the shown frame to fractions of the page viewport', () => {
    expect(viewportPoint(300, 100, box)).toEqual({ x: 0.5, y: 0.25 });
    expect(viewportPoint(100, 50, box)).toEqual({ x: 0, y: 0 });
    expect(viewportPoint(500, 250, box)).toEqual({ x: 1, y: 1 });
  });

  it('ignores a point outside the frame or an empty frame', () => {
    expect(viewportPoint(99, 100, box)).toBeNull();
    expect(viewportPoint(300, 251, box)).toBeNull();
    expect(viewportPoint(0, 0, { left: 0, top: 0, width: 0, height: 0 })).toBeNull();
  });

  it('sends allowed keys as keys, characters as text, and shortcuts not at all', () => {
    expect(keyInput({ ...plain, key: 'Enter' })).toEqual({ kind: 'key', key: 'Enter' });
    expect(keyInput({ ...plain, key: 'Tab', shiftKey: true })).toEqual({
      kind: 'key',
      key: 'Shift+Tab',
    });
    expect(keyInput({ ...plain, key: 'é' })).toEqual({ kind: 'text', text: 'é' });
    expect(keyInput({ ...plain, key: 'A', shiftKey: true })).toEqual({ kind: 'text', text: 'A' });
    expect(keyInput({ ...plain, key: 'q', metaKey: true })).toBeNull();
    expect(keyInput({ ...plain, key: 'c', ctrlKey: true })).toBeNull();
    expect(keyInput({ ...plain, key: 'F5' })).toBeNull();
    expect(keyInput({ ...plain, key: 'Shift' })).toBeNull();
  });

  it('keeps a fractional wheel delta so a trackpad can add up, and scales lines and pages', () => {
    expect(wheelDelta(0.4, 0, 800)).toBe(0.4);
    expect(wheelDelta(3, 1, 800)).toBe(48);
    expect(wheelDelta(-1, 2, 800)).toBe(-800);
    expect(wheelDelta(4, 0, 800, -120)).toBe(4);
  });

  it('reads a legacy wheel notch when the event has no pixel delta', () => {
    expect(wheelDelta(0, 0, 800, 120)).toBe(-100);
    expect(wheelDelta(0, 0, 800, -240)).toBe(200);
    expect(legacyWheelDelta({ wheelDeltaY: 120 }, 'wheelDeltaY')).toBe(120);
    expect(legacyWheelDelta({}, 'wheelDeltaY')).toBe(0);
    expect(legacyWheelDelta({ wheelDeltaY: 'nope' }, 'wheelDeltaY')).toBe(0);
  });

  it('turns a finger drag into a scroll that follows the finger, after it leaves a tap', () => {
    const start = beginScrollDrag(100, 80);
    expect(moveScrollDrag(start, 100, 80 + scrollDragSlopPx - 1).scroll).toBeNull();
    const up = moveScrollDrag(start, 140, 80 - (scrollDragSlopPx + 20));
    expect(up.scroll).toEqual({ dx: -40, dy: scrollDragSlopPx + 20 });
    const next = moveScrollDrag(up.drag, 140, 80 - (scrollDragSlopPx + 28));
    expect(next.scroll).toEqual({ dx: 0, dy: 8 });
  });

  it('clamps a drag that slides off the frame and still ignores a click outside it', () => {
    expect(viewportPointClamped(-10, 400, box)).toEqual({ x: 0, y: 1 });
    expect(viewportPointClamped(0, 0, { left: 0, top: 0, width: 0, height: 0 })).toBeNull();
    expect(viewportPoint(300, 251, box)).toBeNull();
  });

  it("turns a phone keyboard's Enter and deletes into the page's keys", () => {
    expect(softKeyInput('insertLineBreak')).toEqual({ kind: 'key', key: 'Enter' });
    expect(softKeyInput('insertParagraph')).toEqual({ kind: 'key', key: 'Enter' });
    expect(softKeyInput('deleteContentBackward')).toEqual({ kind: 'key', key: 'Backspace' });
    expect(softKeyInput('deleteContentForward')).toEqual({ kind: 'key', key: 'Delete' });
  });

  it('leaves typed text and any other edit to the field', () => {
    expect(softKeyInput('insertText')).toBeNull();
    expect(softKeyInput('insertCompositionText')).toBeNull();
    expect(softKeyInput('formatBold')).toBeNull();
  });
});
