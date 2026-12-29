import { Color, Vector3, type BufferGeometry } from 'three';
import { describe, expect, it } from 'vitest';
import { baguette, bandana, beret } from './frenchie';

/** Positive when the faces look outwards: a piece turned inside out would show its lining. */
function volume(geo: BufferGeometry): number {
  const at = geo.getAttribute('position');
  const order = geo.getIndex();
  if (!order) throw new Error('Missing index');
  const corner = (i: number) => new Vector3().fromBufferAttribute(at, order.getX(i));
  let sum = 0;
  for (let i = 0; i < order.count; i += 3)
    sum += corner(i).dot(corner(i + 1).cross(corner(i + 2))) / 6;
  return sum;
}

describe('the French touch', () => {
  // The limit of the bandana sits just under its volume: one knot turned over is enough to fail.
  it.each([
    ['beret', beret, 0.3],
    ['bandana', bandana, 0.315],
    ['baguette', baguette, 0.1],
  ])('turns the %s the right way out', (_, make, least) => {
    const piece = make();
    expect(volume(piece)).toBeGreaterThan(least);
    piece.dispose();
  });

  it('flies the flag the right way round: blue, white, then red', () => {
    const cloth = bandana();
    const at = cloth.getAttribute('position');
    const paint = cloth.getAttribute('color');
    const hue = (x: number) => {
      let front = -1;
      for (let i = 0; i < at.count; i += 1)
        if (Math.abs(at.getX(i) - x) < 0.05 && (front < 0 || at.getZ(i) > at.getZ(front)))
          front = i;
      return new Color().fromBufferAttribute(paint, front);
    };
    const [left, middle, right] = [hue(-0.75), hue(0), hue(0.75)];
    expect(left.b).toBeGreaterThan(2 * left.r);
    expect(Math.min(middle.r, middle.g, middle.b)).toBeGreaterThan(0.8);
    expect(right.r).toBeGreaterThan(2 * right.b);
    cloth.dispose();
  });
});
