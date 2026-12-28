import { parseSketchInk, sketchWorldMax } from '@fauve/shared';
import { describe, expect, it } from 'vitest';
import { storedInk } from './sketch-ink';

describe('storedInk', () => {
  it('keeps a tenth of a unit of each point and a hundredth of its width', () => {
    const ink = storedInk(
      { width: 640, height: 480 },
      {
        strokes: [
          {
            colour: '#1f2937',
            erase: false,
            points: [
              [10.04, 12.26, 2.416],
              [11, 13, 3],
            ],
          },
        ],
        shapes: [],
      },
    );

    expect(ink).toEqual({
      width: 640,
      height: 480,
      strokes: [
        {
          colour: '#1f2937',
          erase: false,
          points: [
            [10, 12.3, 2.42],
            [11, 13, 3],
          ],
        },
      ],
      shapes: [],
    });
  });

  it('keeps ink far from the origin, within the world a board may hold', () => {
    const ink = storedInk(
      { width: 0, height: 0 },
      {
        strokes: [{ colour: '#1f2937', erase: false, points: [[-9000, 2_000_000, 0.01]] }],
        shapes: [],
      },
    );

    expect(ink.strokes[0]?.points[0]).toEqual([-9000, sketchWorldMax, 0.1]);
  });

  it('stores shapes in world units, and the gateway takes them', () => {
    const ink = storedInk(
      { width: 0, height: 0 },
      {
        strokes: [],
        shapes: [
          { kind: 'arrow', colour: '#1d4ed8', width: 4.444, from: [-1200.06, 5], to: [30, 40.04] },
          { kind: 'text', colour: '#1f2937', size: 24, from: [1.23, 4.56], text: 'Pay' },
        ],
      },
    );

    expect(ink.shapes).toEqual([
      { kind: 'arrow', colour: '#1d4ed8', width: 4.44, from: [-1200.1, 5], to: [30, 40] },
      { kind: 'text', colour: '#1f2937', size: 24, from: [1.2, 4.6], text: 'Pay' },
    ]);
    expect(parseSketchInk(ink).success).toBe(true);
  });

  it('keeps the page an old sketch was drawn on, within what a page may be', () => {
    expect(storedInk({ width: 640.4, height: 20_000 }, { strokes: [], shapes: [] })).toMatchObject({
      width: 640,
      height: 8000,
    });
  });
});
