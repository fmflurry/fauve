import { mascotShapes } from '@fauve/shared';
import { Box3, Color, InstancedMesh, Material, Mesh, type BufferGeometry } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { anatomy } from './anatomy';
import { carve, cuts, FacetMap } from './stones';
import { WorkProps } from './work-props';

function setup(shape: (typeof mascotShapes)[number], seed = 41) {
  const plan = anatomy(shape, seed);
  const facets = new FacetMap(plan.arms.right);
  const hand = carve(plan.arms.right, cuts.fine, facets);
  const props = new WorkProps(plan, new Color('#5ee0c8'), hand);
  const palm = hand.boundingBox?.max.y;
  hand.dispose();
  facets.texture.dispose();
  if (palm === undefined) throw new Error('Missing bounds for hand');
  return { props, palm, plan };
}

describe('work props', () => {
  it.each(mascotShapes)('holds one tool at a time and puts it away on a %s golem', (shape) => {
    const { props } = setup(shape);
    for (const action of ['search', 'read', 'laptop', 'write', 'hourglass'] as const) {
      props.update(action, 0, 1);
      expect(props.group.children.filter((child) => child.visible)).toHaveLength(1);
      expect(props.right.z).toBeGreaterThan(0);
    }
    props.update(null, 0, 1);
    expect(props.group.children.some((child) => child.visible)).toBe(false);
    props.dispose();
  });

  it.each(mascotShapes)('types with both hands below the %s visor', (shape) => {
    const { props, plan } = setup(shape);
    props.update('laptop', 0, 1);
    const laptop = props.group.children.find((child) => child.visible);
    if (!laptop) throw new Error('Missing laptop');
    const bounds = new Box3().setFromObject(laptop, true);
    expect(bounds.max.y).toBeLessThan(plan.visor.center.y);
    expect(bounds.min.y).toBeGreaterThan(-plan.standing);
    const left = props.left.y;
    const right = props.right.y;
    props.update('laptop', 0.1, 1);
    expect((props.left.y - left) * (props.right.y - right)).toBeLessThan(0);
    props.dispose();
  });

  it.each(mascotShapes)('keeps the whole hourglass above the %s hand through a flip', (shape) => {
    const { props, palm } = setup(shape, 15);
    props.update('hourglass', 33, 1);
    const glass = props.group.children.find((child) => child.visible);
    if (!glass) throw new Error('Missing hourglass');
    const start = glass.rotation.z;
    const bounds = new Box3();
    for (let frame = 0; frame <= 100; frame++) {
      props.update('hourglass', 33 + frame / 20, 1);
      bounds.setFromObject(glass, true);
      expect(bounds.min.y).toBeGreaterThan(props.right.y + WorkProps.gripLift + palm);
      if (frame === 80) expect(glass.rotation.z).toBe(start);
      if (frame === 92) expect(glass.rotation.z - start).toBeCloseTo(Math.PI / 2);
    }
    expect(glass.rotation.z - start).toBeCloseTo(Math.PI);
    props.update(null, 39, 1);
    props.update('hourglass', 40, 1);
    expect(glass.rotation.z).toBe(start);
    props.dispose();
  });

  it('releases all geometries and materials when the look changes', () => {
    const { props } = setup('round', 15);
    const parts = new Set<BufferGeometry | Material | InstancedMesh>();
    props.group.traverse((part) => {
      if (part instanceof InstancedMesh) parts.add(part);
      if (part instanceof Mesh) {
        parts.add(part.geometry);
        parts.add(part.material);
      }
    });
    const spies = [...parts].map((part) => vi.spyOn(part, 'dispose'));
    expect(spies.length).toBeGreaterThan(0);
    props.dispose();
    spies.forEach((spy) => expect(spy).toHaveBeenCalledTimes(1));
  });
});
