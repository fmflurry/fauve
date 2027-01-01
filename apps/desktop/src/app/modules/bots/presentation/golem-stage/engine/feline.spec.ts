import {
  felineAppearance,
  felineKinds,
  mascotAppearance,
  tailKinds,
  type BotAppearance,
} from '@fauve/shared';
import { Box3, Mesh, PlaneGeometry, Raycaster, ShaderMaterial, Texture, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { createFeline } from './feline';

const sculpt = (saved: BotAppearance) => {
  const look = mascotAppearance('spec', saved);
  if (!look.species) throw new Error('not a feline');
  return createFeline(look, look.species, new Texture());
};

const boxOf = (part: Parameters<Box3['setFromObject']>[0]) => new Box3().setFromObject(part);

const sizeOf = (saved: BotAppearance) => {
  const feline = sculpt(saved);
  const box = boxOf(feline.group);
  feline.dispose();
  return { box, size: box.getSize(new Vector3()) };
};

describe('Le Fat Chaton', () => {
  const chaton = felineAppearance('fat-chaton');

  it('is a loaf: wider than tall, and lower than a lynx', () => {
    const { size } = sizeOf(chaton);
    expect(size.x).toBeGreaterThan(size.y);
    expect(size.y).toBeLessThan(sizeOf(felineAppearance('lynx')).size.y);
  });

  it('stands on four paws, two on each side', () => {
    const feline = sculpt(chaton);
    feline.group.updateMatrixWorld(true);
    const boxes = feline.paws.map(boxOf);
    expect(boxes).toHaveLength(4);
    for (const box of boxes) expect(Math.abs(box.min.y)).toBeLessThan(0.1);
    const sides = boxes.map((box) => Math.sign(box.getCenter(new Vector3()).x));
    expect(sides.filter((side) => side > 0)).toHaveLength(2);
    feline.dispose();
  });

  it('raises a paw to wave, and nothing breaks on the way', () => {
    const feline = sculpt(chaton);
    const right = feline.paws[1];
    if (!right) throw new Error('Missing right paw');
    const reach = (delight: number) => {
      feline.animate(1.3, 0.2, 0.1, delight);
      feline.group.updateMatrixWorld(true);
      feline.group.traverse((part) =>
        expect(part.matrixWorld.elements.every(Number.isFinite)).toBe(true),
      );
      return boxOf(right).max.x;
    };
    expect(reach(0.9)).toBeGreaterThan(reach(0) + 0.3);
    feline.dispose();
  });

  it('puts away the baguette, types with alternating paws and returns to rest', () => {
    const feline = sculpt(chaton);
    const bread = feline.group.getObjectByName('baguette');
    const [left, right] = feline.paws;
    const resting = left.rotation.x;
    expect(bread?.visible).toBe(true);
    const type = (time: number) => {
      feline.animate(time);
      feline.useProp('laptop', time, 1);
      expect(bread?.visible).toBe(false);
      expect(left.rotation.x).toBeLessThan(resting);
      return left.rotation.x - right.rotation.x;
    };
    expect(type(0.1) * type(0.3)).toBeLessThan(0);
    feline.animate(0);
    feline.useProp('read', 0, 1);
    expect(bread?.visible).toBe(false);
    feline.useProp(null, 0, 0);
    expect(bread?.visible).toBe(true);
    expect(left.rotation.x).toBe(resting);
    feline.dispose();
  });

  it.each(['idle', 'waving'])('keeps its face and its heart in view when %s', (pose) => {
    const feline = sculpt(chaton);
    feline.animate(1.3, 0, 0, pose === 'waving' ? 0.9 : 0);
    feline.group.updateMatrixWorld(true);
    const solids: Mesh[] = [];
    feline.group.traverse((part) => {
      if (part instanceof Mesh) solids.push(part);
    });
    const seenAt = (x: number, y: number) => {
      const ray = new Raycaster(new Vector3(x, y, 6), new Vector3(0, 0, -1));
      const seen = ray.intersectObjects(solids, false)[0]?.object;
      return seen instanceof Mesh ? seen : undefined;
    };
    for (const [x, y] of [
      [-0.4, 1.9],
      [0.4, 1.9],
      [0, 1.65],
    ] as const)
      expect(seenAt(x, y)?.material).toBeInstanceOf(ShaderMaterial);
    for (const [x, y] of [
      [-0.16, 0.8],
      [0.16, 0.8],
      [0, 0.55],
    ] as const)
      expect(seenAt(x, y)?.geometry).toBeInstanceOf(PlaneGeometry);
    feline.dispose();
  });

  it.each(tailKinds)('shows its %s tail beside the body', (tail) => {
    const { box } = sizeOf({ ...chaton, traits: { tail } });
    // The flank ends at 1.66, and the tail is alone on this side.
    expect(box.max.x).toBeGreaterThan(1.9);
  });

  it('keeps its lower head to itself, even when another feline borrows its proportions', () => {
    const sinkOf = (saved: BotAppearance) => {
      const feline = sculpt(saved);
      feline.dispose();
      return feline.sink;
    };
    expect(sinkOf(chaton)).toBeGreaterThan(0);
    expect(sinkOf({ ...chaton, shape: 'tall' })).toBe(0);
    for (const species of felineKinds.filter((kind) => kind !== 'fat-chaton'))
      expect(sinkOf({ ...felineAppearance(species), shape: 'chunky' })).toBe(0);
  });
});

describe('the other felines', () => {
  const borrowed: BotAppearance = {
    ...felineAppearance('panthere'),
    shape: 'chunky',
    traits: { ears: 'pointed', tail: 'ringed', coat: 'sunset' },
  };
  it.each([
    ['a lynx', felineAppearance('lynx'), 52_684, 63_821.475],
    ['a panther that borrows from Le Fat Chaton', borrowed, 46_873, 54_834.409],
  ])('carves %s from the same stones as ever', (_, saved, stones, reach) => {
    const feline = sculpt(saved);
    let points = 0;
    let spread = 0;
    feline.group.traverse((part) => {
      if (!(part instanceof Mesh)) return;
      const { array, count } = part.geometry.getAttribute('position');
      points += count;
      for (const value of array) spread += Math.abs(value);
    });
    feline.dispose();
    expect(points).toBe(stones);
    expect(spread).toBeCloseTo(reach, 1);
  });
});
