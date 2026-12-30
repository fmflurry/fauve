import type { CutKind } from './stones';

/** How finely a kind of machine draws the golem. */
export type Grade = {
  /** Pixels of the canvas for one of the page, at most. */
  readonly sharpest: number;
  /** Pixels of the whole canvas, at most. */
  readonly pixels: number;
  readonly shadow: number;
  readonly mirror: number;
  /** Layers of grain in the stone. */
  readonly grain: number;
  /** How finely the stones are cut. The light on their edges is worked out for each pixel anyway. */
  readonly cut: CutKind;
  /** Share of the moss that grows. */
  readonly moss: number;
};

export type Quality = 'high' | 'phone' | 'low';

export const grades: Readonly<Record<Quality, Grade>> = {
  high: {
    sharpest: 2,
    pixels: 4_200_000,
    shadow: 2048,
    mirror: 1024,
    grain: 4,
    cut: 'fine',
    moss: 1,
  },
  // The screen is dense and close to the eye, the golem small on it: all goes to its surface.
  phone: {
    sharpest: 3,
    pixels: 4_200_000,
    shadow: 1536,
    mirror: 512,
    grain: 4,
    cut: 'plain',
    moss: 1,
  },
  low: {
    sharpest: 1.6,
    pixels: 2_400_000,
    shadow: 1024,
    mirror: 512,
    grain: 3,
    cut: 'plain',
    moss: 0.37,
  },
};

/**
 * Safari hides its memory and caps the cores it admits to, so a touch screen counts as able until it
 * says otherwise. `FramePace` draws fewer pixels on one that is not.
 */
export function qualityOf(machine: {
  readonly touch: boolean;
  readonly cores: number | undefined;
  /** In gigabytes. */
  readonly memory: number | undefined;
}): Quality {
  if (machine.touch) return (machine.memory ?? 8) <= 4 ? 'low' : 'phone';
  return (machine.cores ?? 8) < 6 ? 'low' : 'high';
}

export function sharpness(
  grade: Grade,
  size: { readonly width: number; readonly height: number },
  ratio: number,
): number {
  const area = Math.max(1, size.width * size.height);
  return Math.min(ratio, grade.sharpest, Math.sqrt(grade.pixels / area));
}
