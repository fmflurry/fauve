import type { MascotShape } from '@fauve/shared';
import { Vector3 } from 'three';
import type { Grip } from './handset';
import { boulder, jittered, seededRandom, type Facet, type Random, type Stone } from './stones';

type Build = {
  readonly radii: readonly [number, number, number];
  /** 2 is an ellipsoid; higher squares the body off. */
  readonly power: number;
  /** Pulls the top in, for a peak, or out, for a flat brow. */
  readonly taper: number;
  readonly arm: number;
  readonly leg: number;
  readonly visor: { readonly wide: number; readonly tall: number; readonly lift: number };
};

const builds: Record<MascotShape, Build> = {
  round: {
    radii: [1.06, 1.0, 0.92],
    power: 2.3,
    taper: 0,
    arm: 0.36,
    leg: 0.36,
    visor: { wide: 1, tall: 1, lift: 0.1 },
  },
  tall: {
    radii: [0.92, 1.2, 0.86],
    power: 2.6,
    taper: 0.05,
    arm: 0.34,
    leg: 0.34,
    visor: { wide: 0.9, tall: 0.92, lift: 0.2 },
  },
  wide: {
    radii: [1.24, 0.9, 0.96],
    power: 2.7,
    taper: 0,
    arm: 0.36,
    leg: 0.38,
    visor: { wide: 1.12, tall: 1, lift: 0.08 },
  },
  chunky: {
    radii: [1.1, 1.0, 0.94],
    power: 3,
    taper: -0.02,
    arm: 0.42,
    leg: 0.42,
    visor: { wide: 1.02, tall: 0.95, lift: 0.12 },
  },
  peak: {
    radii: [1.04, 1.16, 0.92],
    power: 2.2,
    taper: 0.3,
    arm: 0.35,
    leg: 0.36,
    visor: { wide: 0.95, tall: 0.95, lift: 0.0 },
  },
  pebble: {
    radii: [1.16, 0.88, 0.98],
    power: 2.0,
    taper: 0.1,
    arm: 0.34,
    leg: 0.33,
    visor: { wide: 1.02, tall: 1.05, lift: 0.08 },
  },
};

/** Where each stone of the body sits, by hand, so the face stays framed whatever the seed. */
const masonry: readonly (readonly [number, number, number])[] = [
  // brow
  [-0.36, 0.86, 0.6],
  [0.42, 0.8, 0.64],
  [0.06, 1.1, 0.06],
  // cheeks
  [-1.06, 0.36, 0.42],
  [1.06, 0.42, 0.4],
  [-0.92, -0.36, 0.58],
  [0.94, -0.32, 0.56],
  // belly
  [0.04, -0.72, 0.84],
  [-0.62, -0.86, 0.3],
  [0.66, -0.84, 0.3],
  // back
  [-0.62, 0.74, -0.2],
  [0.66, 0.72, -0.22],
  [-1, 0.1, -0.2],
  [1, 0.12, -0.24],
  [-0.62, 0.3, -0.85],
  [0.6, 0.34, -0.85],
  [0, -0.24, -1],
  [-0.72, -0.5, -0.56],
  [0.74, -0.48, -0.56],
  [0, 0.76, -0.7],
  [0, -1, -0.2],
];

/** The smooth skin that the stones of the body are cut from. The shader draws the seams with it. */
export type Shell = {
  /** Half the width, height and depth of the body. */
  readonly size: Vector3;
  readonly power: number;
  readonly taper: number;
};

export type Anatomy = {
  readonly body: readonly Stone[];
  readonly arms: { readonly left: readonly Stone[]; readonly right: readonly Stone[] };
  readonly legs: { readonly left: readonly Stone[]; readonly right: readonly Stone[] };
  readonly rubble: readonly Stone[];
  readonly shell: Shell;
  readonly shoulder: Vector3;
  readonly hip: Vector3;
  /** From the shoulder to the palm of the right hand. */
  readonly hand: Vector3;
  readonly phone: { readonly ear: Grip; readonly off: Grip; readonly socket: Vector3 };
  /** Height of the soles below the center of the body. */
  readonly standing: number;
  readonly crown: Vector3;
  readonly visor: {
    readonly center: Vector3;
    readonly radii: Vector3;
    readonly width: number;
    readonly height: number;
  };
  readonly belly: { readonly center: Vector3; readonly size: number };
  /** 0 on the skin of the body, 1 deep in a seam. `inside` says the same in the shader. */
  readonly depth: (point: Vector3) => number;
};

const thickness = 0.42;

export function anatomy(shape: MascotShape, seed: number): Anatomy {
  const build = builds[shape];
  const random = seededRandom(seed * 7919 + 17);
  const [a, b, c] = build.radii;

  const surface = (direction: Vector3): Vector3 => {
    const d = direction.clone().normalize();
    const pull = 1 - build.taper * Math.max(0, d.y) ** 1.4;
    const x = Math.abs(d.x) / (a * pull);
    const y = Math.abs(d.y) / b;
    const z = Math.abs(d.z) / (c * pull);
    const reach = (x ** build.power + y ** build.power + z ** build.power) ** (-1 / build.power);
    return d.multiplyScalar(reach);
  };

  const outward = (direction: Vector3): Vector3 => {
    const d = direction.clone().normalize();
    const up = Math.abs(d.y) > 0.9 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0);
    const side = new Vector3().crossVectors(up, d).normalize();
    const over = new Vector3().crossVectors(d, side);
    const step = 0.03;
    const right = surface(d.clone().addScaledVector(side, step)).sub(
      surface(d.clone().addScaledVector(side, -step)),
    );
    const top = surface(d.clone().addScaledVector(over, step)).sub(
      surface(d.clone().addScaledVector(over, -step)),
    );
    return right.cross(top).normalize();
  };

  const { wide, tall, lift } = build.visor;
  const openings = [-0.56, -0.2, 0.2, 0.56].flatMap((x) =>
    [-0.09, 0.13].map((y) => surface(new Vector3(x * wide, lift + y * tall, 1))),
  );
  const seats = masonry.map(([x, y, z]) => {
    const raised = y > 0.5 ? 0.1 * tall + lift * 0.3 : y < -0.5 ? 0.05 * (1 - tall) : lift * 0.4;
    return new Vector3(x, y + raised, z).add(
      new Vector3(random() - 0.5, random() - 0.5, random() - 0.5).multiplyScalar(0.16),
    );
  });
  const seeds = seats.map(surface);

  const body = seats.map((seat, order): Stone => {
    const at = seeds[order] ?? surface(seat);
    const skin = outward(seat);
    const center = at.clone().addScaledVector(skin, -thickness * 0.5);
    const facets: Facet[] = [];
    const cut = (normal: Vector3, through: Vector3, gap: number): void => {
      const offset = normal.dot(through.clone().sub(center)) - gap;
      if (offset < 1.6) {
        facets.push({ normal, offset: Math.max(offset, 0.05) });
      }
    };
    const against = (other: Vector3, gap: number, share: number): void => {
      const normal = other.clone().sub(at);
      const distance = normal.length();
      if (distance > 1.7) {
        return;
      }
      normal.divideScalar(distance);
      cut(jittered(normal, 0.05, random), at.clone().lerp(other, share), gap);
    };
    seeds.forEach((other, index) => {
      if (index !== order) {
        against(other, 0.016, 0.5);
      }
    });
    for (const opening of openings) {
      against(opening, 0, 0.5 + 0.02 * (random() - 0.5));
    }
    const proud = random() * 0.05;
    cut(skin, at.clone().addScaledVector(skin, proud), 0);
    for (let face = 0; face < 7; face += 1) {
      const lean = jittered(seat.clone().normalize(), 0.34, random);
      const touch = surface(lean);
      cut(
        jittered(outward(lean), 0.09, random),
        touch.addScaledVector(outward(lean), proud - random() * 0.035),
        0,
      );
    }
    // Close the corners of the cell too, or a stone at a bend of the body grows a fin.
    seeds.forEach((other, index) => {
      if (index !== order && other.distanceTo(at) < 1.5) {
        const lean = at.clone().lerp(other, 0.55);
        cut(outward(lean), surface(lean), -0.012);
      }
    });
    cut(skin.clone().negate(), at.clone().addScaledVector(skin, -thickness), 0);
    return { center, facets, variation: random() };
  });

  const { arm, leg } = build;
  const limb = (side: number): { arms: Stone[]; legs: Stone[] } => ({
    arms: [
      boulder(
        new Vector3(side * arm * 0.12, -arm * 0.1, 0),
        new Vector3(arm * 0.62, arm * 0.6, arm * 0.6),
        random,
        12,
      ),
      boulder(
        new Vector3(side * arm * 0.95, -arm * 0.75, arm * 0.2),
        new Vector3(arm * 1.12, arm * 1.2, arm * 1.08),
        random,
        16,
      ),
    ],
    legs: [
      boulder(
        new Vector3(0, -leg * 0.62, 0.04),
        new Vector3(leg * 1.22, leg * 0.98, leg * 1.2),
        random,
        15,
        0.12,
      ),
    ],
  });
  const left = limb(-1);
  const right = limb(1);

  const depth = (point: Vector3): number => {
    const reach = surface(point).length();
    return Math.min(1, Math.max(0, (reach - point.length() - 0.02) / 0.26));
  };
  const visorAt = surface(new Vector3(0, lift, 1));
  const bellyAt = surface(new Vector3(0.02, -0.56, 0.86));

  const cheek = surface(new Vector3(0.86, 0.02, 0.66));

  return {
    body,
    arms: { left: left.arms, right: right.arms },
    legs: { left: left.legs, right: right.legs },
    rubble: rubble(random),
    shell: { size: new Vector3(a, b, c), power: build.power, taper: build.taper },
    shoulder: new Vector3(surface(new Vector3(1, -0.12, 0.2)).x * 1.02, -0.02 * b, 0.22),
    hip: new Vector3(a * 0.47, -b * 0.86, 0.08),
    hand: new Vector3(arm * 0.3, -arm * 0.75, arm * 0.95),
    phone: {
      ear: {
        at: cheek.clone().add(new Vector3(0.14, 0.02, 0.24)),
        turn: new Vector3(-0.42, -0.62, -0.22),
      },
      off: {
        at: new Vector3(cheek.x + 0.52, -0.1 * b, cheek.z + 0.2),
        turn: new Vector3(0, -0.9, -0.35),
      },
      socket: surface(new Vector3(0.7, -0.82, 0.62)),
    },
    standing: b * 0.86 + leg * 1.45,
    crown: surface(new Vector3(-0.22, 1, 0.24)),
    visor: {
      center: new Vector3(0, visorAt.y, 0),
      radii: new Vector3(a * 0.84, b * 0.8, c * 0.84),
      width: 0.7 * wide * a,
      height: 0.42 * tall * b,
    },
    belly: { center: bellyAt, size: 0.27 },
    depth,
  };
}

function rubble(random: Random): Stone[] {
  const places: readonly (readonly [number, number, number])[] = [
    [-1.72, 0.32, 0.2],
    [1.66, 0.26, 0.24],
    [2.02, 0.5, 0.1],
    [-2.06, -0.2, 0.08],
    [-1.36, 0.86, 0.07],
    [1.3, 0.92, 0.06],
  ];
  return places.map(([x, z, size]) => {
    const wide = size * (1.1 + random() * 0.5);
    return boulder(
      new Vector3(x + (random() - 0.5) * 0.2, size * 0.5, z),
      new Vector3(wide, size * 0.8, size),
      random,
      11,
    );
  });
}
