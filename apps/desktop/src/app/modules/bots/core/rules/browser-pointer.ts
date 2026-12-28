import { browserKeys, type BrowserInput } from '@fauve/shared';

export type FrameBox = {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
};

export type KeyPress = {
  readonly key: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
};

export function viewportPoint(
  clientX: number,
  clientY: number,
  box: FrameBox,
): { readonly x: number; readonly y: number } | null {
  const x = fraction(clientX, box.left, box.width);
  const y = fraction(clientY, box.top, box.height);
  if (x === null || y === null || x < 0 || x > 1 || y < 0 || y > 1) {
    return null;
  }
  return { x, y };
}

export function viewportPointClamped(
  clientX: number,
  clientY: number,
  box: FrameBox,
): { readonly x: number; readonly y: number } | null {
  const x = fraction(clientX, box.left, box.width);
  const y = fraction(clientY, box.top, box.height);
  if (x === null || y === null) {
    return null;
  }
  const clamp = (value: number): number => Math.min(1, Math.max(0, value));
  return { x: clamp(x), y: clamp(y) };
}

function fraction(client: number, origin: number, size: number): number | null {
  if (size <= 0) {
    return null;
  }
  return (client - origin) / size;
}

const allowedKeys: ReadonlySet<string> = new Set(browserKeys);

export function keyInput(event: KeyPress): BrowserInput | null {
  if (event.ctrlKey || event.metaKey || event.altKey) {
    return null;
  }
  const key = event.key === 'Tab' && event.shiftKey ? 'Shift+Tab' : event.key;
  if (allowedKeys.has(key)) {
    return { kind: 'key', key: key as (typeof browserKeys)[number] };
  }
  return [...event.key].length === 1 ? { kind: 'text', text: event.key } : null;
}

const wheelLinePx = 16;
const wheelNotchUnits = 120;
const wheelNotchPx = 100;

export function wheelDelta(
  delta: number,
  deltaMode: number,
  pagePx: number,
  legacyDelta = 0,
): number {
  if (!Number.isFinite(delta)) {
    return 0;
  }
  if (delta !== 0) {
    if (deltaMode === 1) {
      return delta * wheelLinePx;
    }
    if (deltaMode === 2) {
      return delta * (Number.isFinite(pagePx) ? pagePx : 0);
    }
    return delta;
  }
  if (!Number.isFinite(legacyDelta) || legacyDelta === 0) {
    return 0;
  }
  return (-legacyDelta / wheelNotchUnits) * wheelNotchPx;
}

export function legacyWheelDelta(event: object, axis: 'wheelDeltaX' | 'wheelDeltaY'): number {
  if (!(axis in event)) {
    return 0;
  }
  const value: unknown = Reflect.get(event, axis);
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

export const scrollDragSlopPx = 10;

export type ScrollDrag = {
  readonly x: number;
  readonly y: number;
  readonly originX: number;
  readonly originY: number;
  readonly scrolling: boolean;
};

export function beginScrollDrag(x: number, y: number): ScrollDrag {
  return { x, y, originX: x, originY: y, scrolling: false };
}

export function moveScrollDrag(
  drag: ScrollDrag,
  x: number,
  y: number,
): {
  readonly drag: ScrollDrag;
  readonly scroll: { readonly dx: number; readonly dy: number } | null;
} {
  const scrolling =
    drag.scrolling || Math.hypot(x - drag.originX, y - drag.originY) >= scrollDragSlopPx;
  if (!scrolling) {
    return { drag: { ...drag, x, y }, scroll: null };
  }
  const fromX = drag.scrolling ? drag.x : drag.originX;
  const fromY = drag.scrolling ? drag.y : drag.originY;
  return {
    drag: { x, y, originX: drag.originX, originY: drag.originY, scrolling: true },
    scroll: { dx: fromX - x, dy: fromY - y },
  };
}

export function softKeyInput(inputType: string): BrowserInput | null {
  switch (inputType) {
    case 'insertLineBreak':
    case 'insertParagraph':
      return { kind: 'key', key: 'Enter' };
    case 'deleteContentBackward':
      return { kind: 'key', key: 'Backspace' };
    case 'deleteContentForward':
      return { kind: 'key', key: 'Delete' };
    default:
      return null;
  }
}
