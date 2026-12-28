import {
  sketchPageMaxSize,
  sketchTextMaxLength,
  sketchWorldMax,
  type SketchInk,
  type SketchShape,
} from '@fauve/shared';
import type { BoardDoc } from './sketch-board';

export type PageSize = { readonly width: number; readonly height: number };

function within(value: number, low: number, high: number, decimals: number): number {
  const scale = 10 ** decimals;
  return Math.min(Math.max(Math.round(value * scale) / scale, low), high);
}

const world = (value: number): number => within(value, -sketchWorldMax, sketchWorldMax, 1);

function storedShape(shape: SketchShape): SketchShape {
  if (shape.kind === 'text') {
    return {
      kind: 'text',
      colour: shape.colour,
      size: within(shape.size, 6, 200, 1),
      from: [world(shape.from[0]), world(shape.from[1])],
      text: shape.text.slice(0, sketchTextMaxLength),
    };
  }
  return {
    kind: shape.kind,
    colour: shape.colour,
    width: within(shape.width, 0.5, 40, 2),
    from: [world(shape.from[0]), world(shape.from[1])],
    to: [world(shape.to[0]), world(shape.to[1])],
  };
}

export function storedInk(page: PageSize, doc: BoardDoc): SketchInk {
  const side = (value: number): number =>
    Math.min(Math.max(Math.round(value), 0), sketchPageMaxSize);
  return {
    width: side(page.width),
    height: side(page.height),
    strokes: doc.strokes.map((stroke) => ({
      colour: stroke.colour,
      erase: stroke.erase,
      points: stroke.points.map(([x, y, width]): [number, number, number] => [
        world(x),
        world(y),
        within(width, 0.1, 40, 2),
      ]),
    })),
    shapes: doc.shapes.map(storedShape),
  };
}
