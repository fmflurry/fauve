import {
  beginLongPress,
  holdLongPress,
  holdsFirst,
  longPressMs,
  longPressSlopPx,
  moveLongPress,
  touchDragDelay,
} from '@/modules/bots/core/rules/long-press';

const press = () => beginLongPress({ x: 100, y: 200, at: 1000 });

describe('long press', () => {
  it('makes only a finger wait', () => {
    expect(holdsFirst('touch')).toBe(true);
    expect(holdsFirst('pen')).toBe(false);
    expect(holdsFirst('mouse')).toBe(false);
    expect(holdsFirst('')).toBe(false);
    expect(touchDragDelay).toEqual({ touch: longPressMs, mouse: 0 });
  });

  it('starts pending, and holds only once the finger rested long enough', () => {
    expect(press().state).toBe('pending');
    expect(holdLongPress(press(), 1000 + longPressMs - 1).state).toBe('pending');
    expect(holdLongPress(press(), 1000 + longPressMs).state).toBe('held');
  });

  it('drops a press that slid past the slop before the hold, as a scroll', () => {
    expect(moveLongPress(press(), 100 + longPressSlopPx, 200).state).toBe('pending');
    expect(moveLongPress(press(), 103, 200 + longPressSlopPx).state).toBe('dropped');
    const dropped = moveLongPress(press(), 100, 260);
    expect(holdLongPress(dropped, 1000 + longPressMs).state).toBe('dropped');
  });

  it('keeps a held press whatever the finger does next', () => {
    const held = holdLongPress(press(), 1000 + longPressMs);
    expect(moveLongPress(held, 400, 600).state).toBe('held');
  });
});
