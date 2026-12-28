/** Where the golem stands on its canvas, and the share of it that it may fill. */
export type Spot = {
  readonly x: number;
  readonly y: number;
  readonly tall: number;
  readonly wide: number;
};

type Size = { readonly width: number; readonly height: number };

export type StageFrame = { readonly x: number; readonly y: number; readonly distance: number };

/** What the camera sees at the golem for one unit of distance: twice the tangent of half its angle. */
const seen = 0.48;
const golem = { height: 2.9, width: 3.5 };

export function stageFrame(spot: Spot, size: Size): StageFrame {
  const aspect = size.width / Math.max(1, size.height);
  return {
    x: spot.x,
    y: spot.y,
    distance: Math.max(
      golem.height / (seen * spot.tall),
      golem.width / (seen * aspect * spot.wide),
    ),
  };
}

const least = 0.18;

/**
 * In the middle of the height that the words leave, and never larger than it, unless so little is
 * left that the golem could not be recognized.
 */
export function standIn(
  room: { readonly from: number; readonly to: number; readonly x?: number },
  most: { readonly tall: number; readonly wide: number },
): Spot {
  const tall = Math.min(most.tall, Math.max(least, room.to - room.from));
  return {
    x: room.x ?? 0.5,
    y: Math.max(room.from + tall / 2, (room.from + room.to) / 2),
    tall,
    wide: most.wide,
  };
}

export function easeFrame(from: StageFrame, to: StageFrame, delta: number): StageFrame {
  const share = delta >= 1 ? 1 : 1 - Math.exp(-delta * 5.5);
  const near = (a: number, b: number): number => a + (b - a) * share;
  return {
    x: near(from.x, to.x),
    y: near(from.y, to.y),
    distance: near(from.distance, to.distance),
  };
}

/** Without a graphics card, every frame would hold the page for half a second. */
export function drawnByProcessor(renderer: string): boolean {
  return /swiftshader|llvmpipe|softpipe|software|basic render/i.test(renderer);
}

/** A picture of the canvas, moved and scaled from its top left corner. */
export type Shift = { readonly x: number; readonly y: number; readonly scale: number };

export const still: Shift = { x: 0, y: 0, scale: 1 };

/** Lays a canvas drawn for `to` so that the golem on it stands where `from` has it. */
export function shiftTo(from: StageFrame, to: StageFrame, size: Size): Shift {
  const scale = to.distance / from.distance;
  return {
    x: (from.x - to.x * scale) * size.width,
    y: (from.y - to.y * scale) * size.height,
    scale,
  };
}

/** Where the owner sees the golem of a shifted canvas. */
export function seenAt(frame: StageFrame, shift: Shift, size: Size): StageFrame {
  return {
    x: frame.x * shift.scale + shift.x / Math.max(1, size.width),
    y: frame.y * shift.scale + shift.y / Math.max(1, size.height),
    distance: frame.distance / shift.scale,
  };
}

/** A shift on its way to none. */
export function settling(shift: Shift, share: number): Shift {
  const left = 1 - share;
  return { x: shift.x * left, y: shift.y * left, scale: 1 + (shift.scale - 1) * left };
}

/** Too far to be reached by small steps: another view has opened. */
export function farFrom(a: StageFrame, b: StageFrame): boolean {
  return apart(a, b) > 0.05;
}

/** In shares of the page. The size of the golem counts for a third. */
export function apart(a: StageFrame, b: StageFrame): number {
  const larger = Math.max(a.distance, b.distance) / Math.min(a.distance, b.distance);
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y), (larger - 1) / 3);
}

const slowFrame = 1 / 38;
const quickFrame = 1 / 44;
const patience = 45;
const floor = 0.5;

/** Draws fewer pixels on a machine that cannot keep up, instead of fewer frames. */
export class FramePace {
  scale = 1;
  private slow = 0;
  private quick = 0;
  /** How many quick frames bring a step back. It doubles each time, so the canvas swings less and less. */
  private trial = 600;
  private readonly recent: number[] = [];
  private atFull = 0;
  /** Whether fewer pixels help is asked once, then not again before the machine keeps up. */
  private judged = false;

  /** True when the canvas must be sized again. */
  adapts(delta: number): boolean {
    if (delta < 0.5) this.recent.push(delta);
    if (this.recent.length > patience) this.recent.shift();
    this.slow = delta > slowFrame && delta < 0.5 ? this.slow + 1 : Math.max(0, this.slow - 2);
    this.quick = delta < quickFrame ? this.quick + 1 : Math.max(0, this.quick - 20);
    if (this.slow >= patience && !this.judged) return this.spare();
    if (this.quick < this.trial) return false;
    this.quick = 0;
    this.slow = 0;
    this.judged = false;
    if (this.scale === 1) return false;
    this.trial *= 2;
    this.scale = Math.min(1, this.scale / 0.8);
    return true;
  }

  private spare(): boolean {
    this.slow = 0;
    if (this.scale === 1) this.atFull = this.typical();
    if (this.scale > floor) {
      this.scale = Math.max(floor, this.scale * 0.8);
      return true;
    }
    // Half the pixels gained nothing: the browser itself holds the frames back, as an iPhone does to
    // save its battery. A blurred golem would not help.
    this.judged = true;
    if (this.typical() < this.atFull * 0.85) return false;
    this.scale = 1;
    return true;
  }

  /** The middle one of the last frames: a page that opens slows a few of them and says nothing. */
  private typical(): number {
    return [...this.recent].sort((a, b) => a - b)[this.recent.length >> 1] ?? 0;
  }
}
