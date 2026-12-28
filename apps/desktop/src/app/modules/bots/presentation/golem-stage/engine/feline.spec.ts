import { felineAppearance, felineKinds, mascotAppearance, type BotAppearance } from '@fauve/shared';
import { Box3, Mesh, Texture, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { createFeline } from './feline';

const sculpt = (saved: BotAppearance) => {
  const look = mascotAppearance('spec', saved);
  if (!look.species) throw new Error('not a feline');
  return createFeline(look, look.species, new Texture());
};

const sizeOf = (saved: BotAppearance) => {
  const feline = sculpt(saved);
  const box = new Box3().setFromObject(feline.group);
  feline.dispose();
  return { box, size: box.getSize(new Vector3()) };
};

describe('Le Fat Chaton', () => {
  const chaton = felineAppearance('fat-chaton');

  it('is a loaf: wider than tall, and resting on the ground', () => {
    const { box, size } = sizeOf(chaton);
    expect(size.x).toBeGreaterThan(size.y);
    expect(Math.abs(box.min.y)).toBeLessThan(0.15);
    expect(size.y).toBeLessThan(sizeOf(felineAppearance('lynx')).size.y);
  });

  it('is carved without a broken point, at rest and while it waves', () => {
    const feline = sculpt(chaton);
    for (const delight of [0, 0.9]) {
      feline.animate(1.3, 0.2, 0.1, delight);
      feline.group.traverse((part) => {
        if (!(part instanceof Mesh)) return;
        const points = Array.from(part.geometry.getAttribute('position').array as Float32Array);
        expect(points.every(Number.isFinite)).toBe(true);
        expect(part.position.toArray().every(Number.isFinite)).toBe(true);
      });
    }
    feline.dispose();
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
