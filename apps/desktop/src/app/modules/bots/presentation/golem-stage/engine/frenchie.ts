import {
  BufferAttribute,
  Color,
  MathUtils,
  SplineCurve,
  Vector2,
  Vector3,
  type BufferGeometry,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { patch } from './stones';

const { abs, cos, sin, max, PI } = Math;
const TAU = 2 * PI;

const blue = new Color('#1c3fb0');
const white = new Color('#f3f5ff');
const red = new Color('#d81e2c');
const felt = new Color('#20264a');
const crust = new Color('#c07a2c');
const toasted = new Color('#8f4f1b');
const crumb = new Color('#f7dfae');

/** Colors every point, so that one material dresses the whole cat. */
function dye(geo: BufferGeometry, color: (point: number) => Color): BufferGeometry {
  const { count } = geo.getAttribute('position');
  const paint = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) color(i).toArray(paint, i * 3);
  return geo.setAttribute('color', new BufferAttribute(paint, 3));
}

/** A felt beret that slouches towards -x. Its band is the origin. */
export function beret(): BufferGeometry {
  const profile = new SplineCurve(
    [
      [0.5, -0.16],
      [0.53, -0.04],
      [0.55, 0.02],
      [0.67, 0.05],
      [0.72, 0.17],
      [0.64, 0.34],
      [0.4, 0.45],
      [0.001, 0.47],
    ].map(([r, y]) => new Vector2(r, y)),
  );
  const cloth = patch(
    44,
    26,
    (u, t) => {
      const a = u * TAU;
      const { x: r, y } = profile.getPoint(t);
      const loose = MathUtils.smoothstep(y, 0, 0.2) * (r / 0.72);
      const slouch = max(0, -cos(a)) * loose;
      const fold = 1 + 0.025 * loose * sin(5 * a + 0.6) + 0.015 * loose * sin(9 * a);
      const point = new Vector3(
        r * fold * cos(a) * (1 + 0.24 * slouch),
        y - 0.17 * slouch,
        r * fold * sin(a),
      );
      return [point, t < 0.4 ? 0.45 : 0];
    },
    true,
  );
  return dye(cloth, () => felt);
}

/** A tricolor bandana around the neck, blue, white and red from left to right, tied under the chin. */
export function bandana(): BufferGeometry {
  const neck = (a: number) =>
    new Vector3(1.13 * cos(a), 1.34 - 0.18 * max(0, sin(a)) ** 4, 0.16 + 0.97 * sin(a));
  const roll = (from: number, to: number, color: Color) =>
    dye(
      patch(
        Math.ceil((to - from) * 12),
        20,
        (u, t) => {
          const a = from + (to - from) * u,
            b = t * TAU;
          const crease = sin(4 * b + 1.6 * sin(3 * a));
          const fold = 1 + 0.09 * crease;
          const out = new Vector3(cos(a), 0, sin(a));
          return [
            neck(a)
              .addScaledVector(out, 0.12 * fold * cos(b))
              .add(new Vector3(0, 0.125 * fold * sin(b), 0)),
            0.3 * max(0, -crease),
          ];
        },
        true,
      ),
      () => color,
    );
  const knot = neck(PI / 2).add(new Vector3(0, -0.01, 0.12));
  const end = (side: number, color: Color) =>
    dye(
      patch(12, 14, (u, t) => {
        const wide = 0.135 * sin(PI * Math.min(1, 0.12 + t * 0.62)) * (t > 0.7 ? (1 - t) / 0.3 : 1);
        const b = u * TAU;
        const along = new Vector3(side * 0.5 * t, -0.23 * t, 0.05 * sin(PI * t) - 0.06 * t);
        const across = new Vector3(0.42, side * 0.91, 0);
        return [
          knot
            .clone()
            .add(along)
            .addScaledVector(across, wide * cos(b))
            .add(new Vector3(0, 0, 0.035 * sin(b) + 0.02 * sin(6 * t + 2 * cos(b)))),
        ];
      }),
      () => color,
    );
  const tie = dye(
    patch(20, 16, (u, t) => {
      const a = u * TAU,
        b = t * PI;
      const pinch = 1 + 0.09 * sin(5 * a);
      return [
        knot
          .clone()
          .add(
            new Vector3(
              0.095 * pinch * cos(a) * sin(b),
              0.125 * cos(b),
              0.1 * pinch * sin(a) * sin(b),
            ),
          ),
        0.3 * max(0, -sin(5 * a)),
      ];
    }),
    () => white,
  );
  const third = Math.acos(0.37);
  const pieces = [
    roll(-third, third, red),
    roll(third, PI - third, white),
    roll(PI - third, PI + third, blue),
    roll(PI + third, TAU - third, white),
    end(-1, blue),
    end(1, red),
    tie,
  ];
  const cloth = mergeGeometries(pieces);
  pieces.forEach((geo) => geo.dispose());
  return cloth;
}

/** A baguette along x, with its cuts facing +z. */
export function baguette(): BufferGeometry {
  const cuts: number[] = [];
  const tips: number[] = [];
  const loaf = patch(110, 26, (u, t) => {
    const a = t * TAU - PI;
    const tip = abs(2 * u - 1);
    const at = u * 6.4 + a * 0.5;
    const near = abs(at - Math.floor(at) - 0.5);
    const face =
      MathUtils.smoothstep(1.05 - abs(a), 0, 0.3) * MathUtils.smoothstep(0.93 - tip, 0, 0.1);
    const cut = (1 - MathUtils.smoothstep(near, 0.13, 0.2)) * face;
    const lip = Math.exp(-(((near - 0.24) / 0.05) ** 2)) * face;
    cuts.push(cut);
    tips.push(tip);
    const r = 0.155 * (1 - tip ** 4.5) ** 0.5 * (1 - 0.1 * cut + 0.09 * lip) + 0.0005;
    return [new Vector3(2 * u - 1, r * sin(a) - 0.05 * tip * tip, r * cos(a)), 0];
  });
  return dye(loaf, (i) =>
    crust
      .clone()
      .lerp(toasted, 0.75 * (tips[i] ?? 0) ** 6)
      .lerp(crumb, cuts[i] ?? 0),
  );
}
