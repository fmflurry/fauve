import { Matrix4, Sphere, Vector3, type Object3D, type Ray } from 'three';
import type { Anatomy } from './anatomy';
import { bodyPart, type Part } from './play';
import type { Stone } from './stones';

/** A place where a hand can take the golem: a ball, stretched by `size`, that moves with `on`. */
export type Hold = {
  /** Null for the body, whose part depends on where it is touched. */
  readonly part: Part | null;
  readonly on: Object3D;
  readonly at: Vector3;
  readonly size: Vector3;
};

/** Every hold is this ball, stretched and moved. */
const ball = new Sphere(new Vector3(), 1);

/** The part that a ray meets first. */
export function partUnder(ray: Ray, holds: readonly Hold[]): Part | null {
  let part: Part | null = null;
  let nearest = Infinity;
  for (const hold of holds) {
    const place = new Matrix4().makeScale(hold.size.x, hold.size.y, hold.size.z);
    place.setPosition(hold.at).premultiply(hold.on.matrixWorld);
    const hit = ray
      .clone()
      .applyMatrix4(place.clone().invert())
      .intersectSphere(ball, new Vector3());
    if (hit === null) continue;
    const far = hit.clone().applyMatrix4(place).distanceTo(ray.origin);
    if (far >= nearest) continue;
    nearest = far;
    part = hold.part ?? bodyPart(hit);
  }
  return part;
}

export function holdsOf(
  plan: Anatomy,
  torso: Object3D,
  left: Object3D,
  right: Object3D,
  legs: readonly Object3D[],
  /** How much lower than planned the head sits. */
  sink = 0,
): Hold[] {
  const holds: Hold[] = [
    { part: null, on: torso, at: new Vector3(0, -sink, 0), size: plan.shell.size },
    {
      part: 'head',
      on: torso,
      at: plan.crown.clone().add(new Vector3(0, 0.2 - sink, 0)),
      size: new Vector3(0.36, 0.36, 0.36),
    },
  ];
  const add = (part: Part, on: Object3D | undefined, stone: Stone | undefined): void => {
    if (on !== undefined && stone !== undefined)
      holds.push({ part, on, at: stone.center, size: sizeOf(stone) });
  };
  add('left hand', left, plan.arms.left.at(-1));
  add('right hand', right, plan.arms.right.at(-1));
  add('foot', legs[0], plan.legs.left[0]);
  add('foot', legs[1], plan.legs.right[0]);
  return holds;
}

/** As far as the furthest face of the stone. */
function sizeOf({ facets }: Stone): Vector3 {
  return new Vector3().setScalar(Math.max(...facets.map((facet) => facet.offset)));
}
