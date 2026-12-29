import {
  BufferGeometry,
  DataTexture,
  Float32BufferAttribute,
  FloatType,
  RGBAFormat,
  Vector3,
} from 'three';

/** A flat face of a stone: every point `p` of the stone keeps `p · normal <= offset`. */
export type Facet = { readonly normal: Vector3; readonly offset: number };

export type Stone = {
  readonly center: Vector3;
  /** Facets around the center, so each offset is positive. */
  readonly facets: readonly Facet[];
  /** 0 to 1, varies the tint and the flight of each stone. */
  readonly variation: number;
};

export type Random = () => number;

/** Mulberry32: the same seed always carves the same golem. */
export function seededRandom(seed: number): Random {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

export function jittered(normal: Vector3, amount: number, random: Random): Vector3 {
  return new Vector3(random() - 0.5, random() - 0.5, random() - 0.5)
    .multiplyScalar(amount * 2)
    .add(normal)
    .normalize();
}

/** A boulder: directions spread over a sphere, each cut at its own depth. */
export function boulder(
  center: Vector3,
  radii: Vector3,
  random: Random,
  cuts = 15,
  roughness = 0.16,
): Stone {
  const golden = Math.PI * (3 - Math.sqrt(5));
  const facets: Facet[] = [];
  for (let index = 0; index < cuts; index += 1) {
    const y = 1 - (2 * (index + 0.5)) / cuts;
    const ring = Math.sqrt(1 - y * y);
    const turn = golden * index;
    const direction = jittered(
      new Vector3(Math.cos(turn) * ring, y, Math.sin(turn) * ring),
      0.2,
      random,
    );
    const support = Math.hypot(direction.x * radii.x, direction.y * radii.y, direction.z * radii.z);
    facets.push({ normal: direction, offset: support * (0.86 - random() * roughness) });
  }
  return { center, facets, variation: random() };
}

/**
 * The facets of every stone of a golem, one row each, for the shader: a bevel worked out for each
 * pixel is clean, where the triangles would show as teeth along the light of an edge.
 *
 * The first texel of a row is the center of the stone and its count of facets. The next ones are
 * the facets, each divided by its offset, with a number of its own.
 */
export class FacetMap {
  readonly texture: DataTexture;
  private readonly rows: ReadonlyMap<Stone, number>;
  private readonly data: Float32Array;
  private readonly wide: number;

  constructor(stones: readonly Stone[]) {
    this.rows = new Map(stones.map((stone, row) => [stone, row]));
    this.wide = 1 + Math.max(0, ...stones.map((stone) => stone.facets.length));
    this.data = new Float32Array(this.wide * Math.max(1, stones.length) * 4);
    this.texture = new DataTexture(
      this.data,
      this.wide,
      Math.max(1, stones.length),
      RGBAFormat,
      FloatType,
    );
  }

  /** Gives back the row of the stone. */
  keep(stone: Stone, facets: readonly Vector3[]): number {
    const row = this.rows.get(stone) ?? 0;
    const start = row * this.wide * 4;
    this.data.set([...stone.center.toArray(), facets.length], start);
    facets.forEach((facet, index) => {
      const own = (stone.variation * 97.3 + index * 0.618034) % 1;
      this.data.set([...facet.toArray(), own], start + (index + 1) * 4);
    });
    this.texture.needsUpdate = true;
    return row;
  }
}

/** How much the faces of a stone melt into each other: sharper as it grows. */
export const bevel = 26;
/** A facet whose plane lies further out than the surface by 1 / `shareless` has no visible share. */
export const shareless = 0.8;

/**
 * How finely a stone is cut: where the points lie along each edge of a face, and on the way from
 * its edge (1) to its middle (0). Both crowd near the edges, where the stone is round.
 */
export type Cut = { readonly along: readonly number[]; readonly inward: readonly number[] };

export const cuts = {
  fine: { along: [0, 0.04, 0.12, 0.3, 0.5, 0.7, 0.88, 0.96], inward: [1, 0.96, 0.88, 0.6] },
  plain: { along: [0, 0.07, 0.3, 0.7, 0.93], inward: [1, 0.95, 0.72] },
  rough: { along: [0, 0.15, 0.85], inward: [1, 0.88] },
} as const satisfies Record<string, Cut>;
export type CutKind = keyof typeof cuts;

/** The outline of one face: a square on its plane, cut by all the other planes. */
function outline(face: Vector3, facets: readonly Vector3[]): Vector3[] {
  const normal = face.clone().normalize();
  const middle = normal.clone().divideScalar(face.length());
  const side = new Vector3(0.31, 0.92, 0.24).cross(normal).normalize().multiplyScalar(4);
  const over = normal.clone().cross(side);
  let corners = [side, over, side.clone().negate(), over.clone().negate()].map((way) =>
    way.clone().add(middle),
  );
  for (const facet of facets) {
    if (facet === face) continue;
    const kept: Vector3[] = [];
    corners.forEach((corner, index) => {
      const next = corners[(index + 1) % corners.length] ?? corner;
      const here = 1 - corner.dot(facet);
      const there = 1 - next.dot(facet);
      if (here >= 0) kept.push(corner);
      if (here >= 0 !== there >= 0) kept.push(corner.clone().lerp(next, here / (here - there)));
    });
    corners = kept;
  }
  return corners;
}

/** Covers one face with triangles that end on its edges, as directions from the middle of the stone. */
function cover(corners: readonly Vector3[], cut: Cut, points: Vector3[], index: number[]): void {
  const middle = new Vector3();
  for (const corner of corners) middle.addScaledVector(corner, 1 / corners.length);
  const rim = corners.flatMap((corner, order) => {
    const next = corners[(order + 1) % corners.length] ?? corner;
    return cut.along.map((at) => corner.clone().lerp(next, at));
  });
  const start = points.length;
  for (const share of cut.inward) {
    for (const point of rim) points.push(middle.clone().lerp(point, share));
  }
  points.push(middle);
  const count = rim.length;
  cut.inward.forEach((_, ring) => {
    for (let at = 0; at < count; at += 1) {
      const next = (at + 1) % count;
      const outer = start + ring * count;
      if (ring === cut.inward.length - 1) {
        index.push(outer + at, outer + next, points.length - 1);
        continue;
      }
      const inner = outer + count;
      index.push(outer + at, outer + next, inner + at, inner + at, outer + next, inner + next);
    }
  });
}

/**
 * Turns stones into one mesh. The faces of a stone meet in a soft bevel: the surface along a
 * direction is a smooth minimum of the facets.
 *
 * `aStone` holds the center of the stone and its variation, `aRow` its row in the facet map.
 */
export function carve(stones: readonly Stone[], cut: Cut, map: FacetMap): BufferGeometry {
  const position: number[] = [];
  const normal: number[] = [];
  const stoneData: number[] = [];
  const rows: number[] = [];
  const index: number[] = [];
  const slope = new Vector3();
  const place = new Vector3();
  for (const stone of stones) {
    const facets = stone.facets.map((facet) =>
      facet.normal.clone().divideScalar(Math.max(facet.offset, 0.012)),
    );
    // A facet that lies behind the others has no face, and no share in the stone.
    const faces = facets
      .map((facet) => ({ facet, corners: outline(facet, facets) }))
      .filter(({ corners }) => corners.length > 2);
    const shown = faces.map(({ facet }) => facet);
    const row = map.keep(stone, shown);
    const points: Vector3[] = [];
    const base = position.length / 3;
    const own: number[] = [];
    for (const { corners } of faces) cover(corners, cut, points, own);
    for (const point of points) {
      const direction = point.normalize();
      let sum = 0;
      slope.set(0, 0, 0);
      for (const facet of shown) {
        const along = direction.dot(facet);
        if (along <= 0) continue;
        const weight = along ** bevel;
        sum += weight;
        slope.addScaledVector(facet, weight / along);
      }
      place.copy(direction).multiplyScalar(sum ** (-1 / bevel));
      position.push(...place.add(stone.center).toArray());
      normal.push(...slope.normalize().toArray());
      stoneData.push(...stone.center.toArray(), stone.variation);
      rows.push(row);
    }
    for (const corner of own) index.push(base + corner);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(normal, 3));
  geometry.setAttribute('aStone', new Float32BufferAttribute(stoneData, 4));
  geometry.setAttribute('aRow', new Float32BufferAttribute(rows, 1));
  geometry.setIndex(index);
  geometry.computeBoundingSphere();
  return geometry;
}

/** A smooth sheet, sampled from 0 to 1 both ways, with how dark each point sits in a seam. */
export function patch(
  w: number,
  h: number,
  sample: (u: number, t: number) => [Vector3, number?],
  flip = false,
): BufferGeometry {
  const a = [],
    c = [],
    idx = [];
  for (let i = 0; i <= w; i++)
    for (let j = 0; j <= h; j++) {
      const [p, b = 0] = sample(i / w, j / h);
      a.push(p.x, p.y, p.z);
      c.push(b);
      if (i < w && j < h) {
        const n = i * (h + 1) + j,
          m = n + h + 1;
        idx.push(...(flip ? [n, n + 1, m, m, n + 1, m + 1] : [n, m, n + 1, m, m + 1, n + 1]));
      }
    }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(a, 3));
  geo.setAttribute('occl', new Float32BufferAttribute(c, 1));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}
