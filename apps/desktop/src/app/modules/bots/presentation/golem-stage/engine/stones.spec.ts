import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { anatomy } from './anatomy';
import { bevel, carve, cuts, FacetMap, shareless } from './stones';

describe('carve', () => {
  const plan = anatomy('round', 7);
  const map = new FacetMap(plan.body);
  const geometry = carve(plan.body, cuts.rough, map);
  const { data, width } = map.texture.image as { data: Float32Array; width: number };
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  const row = geometry.getAttribute('aRow');

  /** What the shader works out for a point of a stone. */
  const surface = (vertex: number) => {
    const start = row.getX(vertex) * width * 4;
    const texel = (at: number) => new Vector3().fromArray(data, start + at * 4);
    const reach = new Vector3().fromBufferAttribute(position, vertex).sub(texel(0));
    const slope = new Vector3();
    let sum = 0;
    for (let index = 1; index <= (data[start + 3] ?? 0); index += 1) {
      const facet = texel(index);
      const along = reach.dot(facet);
      if (along < shareless) continue;
      sum += along ** bevel;
      slope.addScaledVector(facet, along ** (bevel - 1));
    }
    return { sum, slope: slope.normalize() };
  };

  it('gives the shader the facets that make the surface it carved', () => {
    for (let vertex = 0; vertex < position.count; vertex += 1) {
      const { sum, slope } = surface(vertex);
      expect(sum).toBeCloseTo(1, 1);
      const carved = new Vector3().fromBufferAttribute(normal, vertex);
      expect(slope.dot(carved)).toBeGreaterThan(0.999);
    }
  });

  it('gives each stone its own row', () => {
    const rows = new Set(Array.from({ length: row.count }, (_, vertex) => row.getX(vertex)));
    expect(rows.size).toBe(plan.body.length);
  });
});
