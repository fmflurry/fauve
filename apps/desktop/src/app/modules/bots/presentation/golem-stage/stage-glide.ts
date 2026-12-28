import { settling, still, type Shift } from './stage-frame';

export const glideMs = 560;

const placed = ({ x, y, scale }: Shift): string => `translate(${x}px, ${y}px) scale(${scale})`;

/**
 * Moves the canvas as a finished picture. A phone does that by itself at the full rate of its
 * screen, as long as nothing is drawn meanwhile.
 */
export class Glide {
  private moving: Animation | null = null;
  private from = still;

  constructor(private readonly canvas: HTMLElement) {}

  /** How far the canvas is from its place now. */
  get shift(): Shift {
    const share = this.moving?.effect?.getComputedTiming().progress ?? 1;
    return settling(this.from, share);
  }

  start(from: Shift): void {
    this.moving?.cancel();
    this.from = from;
    this.moving = this.canvas.animate([{ transform: placed(from) }, { transform: placed(still) }], {
      duration: glideMs,
      easing: 'cubic-bezier(0.2, 0.7, 0.2, 1)',
    });
  }
}
