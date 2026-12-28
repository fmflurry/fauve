import type { Face } from './moods';

/** What a hand can reach. `side` is the rest of the body, its back too. */
export type Part = 'head' | 'face' | 'belly' | 'side' | 'left hand' | 'right hand' | 'foot';

/** The part at a point of the body, seen as a ball of radius 1 that faces +z. */
export function bodyPart({ x, y, z }: Record<'x' | 'y' | 'z', number>): Part {
  if (y > 0.55) return 'head';
  if (z < 0.35) return 'side';
  if (y < -0.3) return Math.abs(x) < 0.6 ? 'belly' : 'side';
  return Math.abs(x) < 0.68 ? 'face' : 'side';
}

/** A value on a spring: it overshoots a little, then stops for good. */
class Spring {
  at = 0;
  pace = 0;

  constructor(
    private readonly stiff: number,
    private readonly damp: number,
  ) {}

  step(goal: number, tick: number): void {
    this.pace += ((goal - this.at) * this.stiff - this.pace * this.damp) * tick;
    this.at += this.pace * tick;
  }

  get still(): boolean {
    return Math.abs(this.at) < 0.002 && Math.abs(this.pace) < 0.02;
  }

  rest(): void {
    this.at = 0;
    this.pace = 0;
  }
}

/** The motion is worked out in equal steps no longer than this, whatever the rate of the screen. */
const longest = 1 / 120;
const turnaround = Math.PI * 2;
/**
 * The golem gets dizzy once what it turns beyond `fast`, in radians a second, adds up to `tooMuch`
 * radians.
 */
const fast = 3.5;
const tooMuch = 9.5;
const weight = 13;
/** How high the golem can be lifted, however far the hand goes. */
const highest = 0.7;

/** The golem in the hands of its owner: what it adds to the pose of its mood. */
export class Play {
  /** Around itself, in radians. 0 faces the owner. */
  turn = 0;
  /** Above the ground. */
  lift = 0;
  /** Seconds left with its head spinning. */
  dizzy = 0;
  /** 0 to 1: a hand is close. */
  near = 0;
  readonly squash = new Spring(210, 13);
  readonly lean = new Spring(90, 8);
  readonly tilt = new Spring(90, 8);
  readonly left = new Spring(120, 13);
  readonly right = new Spring(120, 13);
  private noticed = false;
  private held: { readonly turn: number; x: number; y: number } | null = null;
  private spin = 0;
  private fall = 0;
  private whirl = 0;
  private startled = 0;
  private giggle = 0;
  private greeting: { readonly hand: 'left' | 'right'; time: number } | null = null;
  private clock = 0;

  notice(on: boolean): void {
    this.noticed = on;
  }

  grab(): void {
    this.held = { turn: this.turn, x: 0, y: 0 };
    this.spin = 0;
    this.fall = 0;
  }

  /** How far the hand has gone since it took the golem: `x` as a turn in radians, `y` in the units of the scene. */
  drag(x: number, y: number): void {
    if (this.held === null) return;
    this.held.x = x;
    this.held.y = y;
  }

  release(): void {
    this.held = null;
  }

  /** Each part has its own answer. Gives back whether the golem raises both arms for joy. */
  touch(part: Part, calm: boolean): boolean {
    if (part === 'face') {
      this.startled = 0.7;
      if (!calm) this.lean.pace = -2.6;
      return false;
    }
    if (calm) return true;
    switch (part) {
      case 'head':
        this.squash.pace = 1.5;
        break;
      case 'belly':
        this.giggle = 1.1;
        break;
      case 'side':
        this.spin = 9;
        break;
      case 'left hand':
      case 'right hand':
        this.greeting = { hand: part === 'left hand' ? 'left' : 'right', time: 0.9 };
        return false;
      case 'foot':
        this.fall = 2.6;
        break;
      default: {
        const unreachable: never = part;
        return unreachable;
      }
    }
    return true;
  }

  get moving(): boolean {
    const { squash, lean, tilt, left, right } = this;
    return (
      this.held !== null ||
      this.turn !== 0 ||
      this.spin !== 0 ||
      this.lift > 0 ||
      this.fall !== 0 ||
      this.dizzy > 0 ||
      this.startled > 0 ||
      this.giggle > 0 ||
      this.greeting !== null ||
      ![squash, lean, tilt, left, right].every((spring) => spring.still)
    );
  }

  /** The face that goes with it, or null for the one of the mood. */
  get face(): Face | null {
    if (this.dizzy > 0) return 'wondering';
    if (this.greeting !== null) return 'happy';
    return this.startled > 0 || this.lift > 0.1 ? 'wide' : null;
  }

  /** How far the arms fly out: from the turn, and from the ground that is gone. */
  get flung(): number {
    return Math.min(1.2, Math.abs(this.spin) * 0.1 + this.lift * 1.1);
  }

  step(real: number, calm: boolean): void {
    this.near += ((this.noticed ? 1 : 0) - this.near) * Math.min(1, real * 6);
    this.dizzy = Math.max(0, this.dizzy - real);
    this.startled = Math.max(0, this.startled - real);
    this.giggle = Math.max(0, this.giggle - real);
    if (this.greeting !== null) {
      this.greeting.time -= real;
      if (this.greeting.time <= 0) this.greeting = null;
    }
    if (calm) {
      this.turn = this.held === null ? 0 : this.held.turn + this.held.x;
      return;
    }
    const span = Math.min(real, 0.1);
    const steps = Math.ceil(span / longest - 1e-6);
    for (let step = 0; step < steps; step += 1) this.tick(span / steps);
    this.settle();
  }

  private tick(tick: number): void {
    this.clock += tick;
    const { held } = this;
    if (held === null) {
      // Thrown fast, it goes on turning. Once it slows down, it finds its owner again.
      const home = around(this.turn);
      const calmer = 1 / (1 + (this.spin / 3) ** 2);
      this.spin += (-home * 26 * calmer - this.spin * (0.9 + 6.2 * calmer)) * tick;
      this.turn += this.spin * tick;
      this.drop(tick);
    } else {
      const goal = held.turn + held.x;
      const before = this.turn;
      this.turn += (goal - this.turn) * share(30, tick);
      this.spin += ((this.turn - before) / tick - this.spin) * share(15, tick);
      const up = held.y > 0 ? highest * (1 - Math.exp(-held.y / highest)) : 0;
      this.lift += (up - this.lift) * share(15, tick);
    }
    this.whirl = Math.max(0, this.whirl + (Math.abs(this.spin) - fast) * tick);
    if (this.whirl > tooMuch) {
      this.whirl = 0;
      this.dizzy = 2.6;
    }
    const pressed = held !== null && held.y < 0 ? 0.17 * (1 - Math.exp(held.y / 0.5)) : 0;
    this.squash.step(pressed, tick);
    const drunk = Math.min(1, this.dizzy) * 0.13;
    const laugh = Math.min(1, this.giggle * 1.6) * 0.075;
    this.tilt.step(Math.sin(this.clock * 5) * drunk + Math.sin(this.clock * 34) * laugh, tick);
    this.lean.step(Math.cos(this.clock * 4.1) * drunk * 0.6, tick);
    this.left.step(this.greeting?.hand === 'left' ? 2.2 : 0, tick);
    this.right.step(this.greeting?.hand === 'right' ? 2.2 : 0, tick);
  }

  private drop(tick: number): void {
    if (this.lift === 0 && this.fall === 0) return;
    this.fall -= weight * tick;
    this.lift += this.fall * tick;
    if (this.lift > 0) return;
    const hit = -this.fall;
    this.lift = 0;
    this.fall = hit > 1.1 ? hit * 0.3 : 0;
    this.squash.pace += Math.min(2.6, hit * 0.7);
  }

  private settle(): void {
    if (this.held !== null) return;
    if (Math.abs(around(this.turn)) < 0.002 && Math.abs(this.spin) < 0.02) {
      this.turn = 0;
      this.spin = 0;
    }
    for (const spring of [this.squash, this.lean, this.tilt, this.left, this.right]) {
      if (spring.still) spring.rest();
    }
  }
}

/** How much of a way is left behind in `time`, at a pace of `rate`. */
function share(rate: number, time: number): number {
  return 1 - Math.exp(-rate * time);
}

/** The same angle, between half a turn back and half a turn forth. */
function around(angle: number): number {
  return angle - Math.round(angle / turnaround) * turnaround;
}
