export const stickToBottomPx = 48;

export interface ScrollBox {
  readonly scrollTop: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
}

export function distanceToBottom(box: ScrollBox): number {
  return Math.max(0, box.scrollHeight - box.scrollTop - box.clientHeight);
}

export function isAtBottom(box: ScrollBox, threshold = stickToBottomPx): boolean {
  return distanceToBottom(box) < threshold;
}

export class StickToBottom {
  private follows = true;
  private holding = false;
  private lastTop: number | null = null;

  constructor(readonly threshold = stickToBottomPx) {}

  get following(): boolean {
    return this.follows;
  }

  get shouldPin(): boolean {
    return this.follows && !this.holding;
  }

  follow(): void {
    this.follows = true;
    this.holding = false;
  }

  release(): void {
    this.follows = false;
  }

  intendUp(box: ScrollBox): void {
    if (box.scrollTop > 0) {
      this.follows = false;
    }
  }

  hold(): void {
    this.holding = true;
  }

  letGo(box: ScrollBox): void {
    if (!this.holding) {
      return;
    }
    this.holding = false;
    if (isAtBottom(box, this.threshold)) {
      this.follows = true;
    }
    this.lastTop = box.scrollTop;
  }

  scrolled(box: ScrollBox): void {
    const top = box.scrollTop;
    const last = this.lastTop ?? top;
    this.lastTop = top;
    if (top < last && distanceToBottom(box) > 1) {
      this.follows = false;
    } else if (top > last && isAtBottom(box, this.threshold)) {
      this.follows = true;
    }
  }

  placed(box: ScrollBox): void {
    this.lastTop = box.scrollTop;
  }

  jumped(box: ScrollBox): void {
    this.placed(box);
    this.follows = isAtBottom(box, this.threshold);
  }
}

const upKeys = new Set(['ArrowUp', 'PageUp', 'Home']);

interface WheelLike {
  readonly deltaY: number;
  readonly ctrlKey?: boolean;
}
interface KeyLike {
  readonly key: string;
  readonly shiftKey?: boolean;
  readonly target?: unknown;
}
interface TouchLike {
  readonly touches: ArrayLike<{ readonly clientY: number }>;
}
interface PointerLike {
  readonly target?: unknown;
  readonly clientX: number;
}

interface EventTargetLike {
  addEventListener(
    type: string,
    listener: (event: unknown) => void,
    options?: { readonly passive?: boolean },
  ): void;
  removeEventListener(type: string, listener: (event: unknown) => void): void;
}

export interface ScrollElement extends ScrollBox, EventTargetLike {
  readonly clientWidth: number;
  readonly ownerDocument?: EventTargetLike | null;
  getBoundingClientRect(): { readonly left: number };
}

function editing(target: unknown): boolean {
  if (typeof target !== 'object' || target === null) {
    return false;
  }
  const element = target as { readonly tagName?: unknown; readonly isContentEditable?: unknown };
  return (
    element.isContentEditable === true ||
    element.tagName === 'INPUT' ||
    element.tagName === 'TEXTAREA' ||
    element.tagName === 'SELECT'
  );
}

export function watchReaderScroll(
  element: ScrollElement,
  stick: StickToBottom,
  changed: () => void = () => undefined,
): () => void {
  let touchY: number | null = null;
  const listeners: [string, (event: unknown) => void][] = [
    [
      'wheel',
      (raw) => {
        const event = raw as WheelLike;
        if (event.deltaY < 0 && event.ctrlKey !== true) {
          stick.intendUp(element);
        }
      },
    ],
    [
      'keydown',
      (raw) => {
        const event = raw as KeyLike;
        if (editing(event.target)) {
          return;
        }
        if (upKeys.has(event.key) || (event.key === ' ' && event.shiftKey === true)) {
          stick.intendUp(element);
        }
      },
    ],
    [
      'touchstart',
      (raw) => {
        const event = raw as TouchLike;
        touchY = event.touches[0]?.clientY ?? null;
        stick.hold();
      },
    ],
    [
      'touchmove',
      (raw) => {
        const event = raw as TouchLike;
        const y = event.touches[0]?.clientY;
        if (y !== undefined && touchY !== null && y > touchY) {
          stick.intendUp(element);
        }
        touchY = y ?? touchY;
      },
    ],
    [
      'touchend',
      (raw) => {
        const event = raw as TouchLike;
        if (event.touches.length === 0) {
          touchY = null;
          stick.letGo(element);
        }
      },
    ],
    [
      'touchcancel',
      () => {
        touchY = null;
        stick.letGo(element);
      },
    ],
    [
      'pointerdown',
      (raw) => {
        const event = raw as PointerLike;
        const left = element.getBoundingClientRect().left;
        if (event.target === element && event.clientX - left >= element.clientWidth) {
          stick.hold();
        }
      },
    ],
    [
      'scroll',
      () => {
        stick.scrolled(element);
        changed();
      },
    ],
  ];
  const releases: [string, (event: unknown) => void][] = [
    ['pointerup', () => stick.letGo(element)],
    ['pointercancel', () => stick.letGo(element)],
  ];
  const releaseTarget = element.ownerDocument ?? element;
  for (const [type, listener] of listeners) {
    element.addEventListener(type, listener, { passive: true });
  }
  for (const [type, listener] of releases) {
    releaseTarget.addEventListener(type, listener, { passive: true });
  }
  return () => {
    for (const [type, listener] of listeners) {
      element.removeEventListener(type, listener);
    }
    for (const [type, listener] of releases) {
      releaseTarget.removeEventListener(type, listener);
    }
  };
}
