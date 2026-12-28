export const longPressMs = 350;
export const longPressSlopPx = 8;
export const touchDragDelay = { touch: longPressMs, mouse: 0 } as const;

export function holdsFirst(pointerType: string): boolean {
  return pointerType === 'touch';
}

export type LongPress = {
  readonly startX: number;
  readonly startY: number;
  readonly startedAt: number;
  readonly state: 'pending' | 'held' | 'dropped';
};

export function beginLongPress(point: {
  readonly x: number;
  readonly y: number;
  readonly at: number;
}): LongPress {
  return { startX: point.x, startY: point.y, startedAt: point.at, state: 'pending' };
}

export function moveLongPress(press: LongPress, x: number, y: number): LongPress {
  if (press.state !== 'pending') {
    return press;
  }
  const far = Math.hypot(x - press.startX, y - press.startY) > longPressSlopPx;
  return far ? { ...press, state: 'dropped' } : press;
}

export function holdLongPress(press: LongPress, at: number): LongPress {
  if (press.state !== 'pending' || at - press.startedAt < longPressMs) {
    return press;
  }
  return { ...press, state: 'held' };
}
