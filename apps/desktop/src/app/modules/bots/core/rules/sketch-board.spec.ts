import type { SketchInk, SketchShape, SketchStroke } from '@fauve/shared';
import { describe, expect, it } from 'vitest';
import {
  boardBounds,
  boardFromInk,
  clampZoom,
  draggedEnough,
  emptyBoard,
  eraseAt,
  exportCamera,
  exportFrame,
  fitCamera,
  gridGap,
  hitsShape,
  historyMax,
  itemAt,
  maxZoom,
  minZoom,
  moveItem,
  panBy,
  record,
  redo,
  removeItem,
  shapeBounds,
  shapeFrom,
  startHistory,
  textSize,
  toScreen,
  toWorld,
  undo,
  visibleBounds,
  zoomAt,
  zoomBy,
  type BoardDoc,
  type Camera,
} from './sketch-board';

const line = (points: [number, number, number][], erase = false): SketchStroke => ({
  colour: '#1f2937',
  erase,
  points,
});

const box = (from: [number, number], to: [number, number]): SketchShape => ({
  kind: 'rect',
  colour: '#1d4ed8',
  width: 2,
  from,
  to,
});

describe('world and screen', () => {
  const camera: Camera = { x: -100, y: 50, zoom: 2 };

  it('maps a world point to the screen and back', () => {
    expect(toScreen(camera, { x: 0, y: 50 })).toEqual({ x: 200, y: 0 });
    expect(toWorld(camera, { x: 200, y: 0 })).toEqual({ x: 0, y: 50 });
    const spot = { x: 12.5, y: -7 };
    const back = toWorld(camera, toScreen(camera, spot));
    expect(back.x).toBeCloseTo(spot.x);
    expect(back.y).toBeCloseTo(spot.y);
  });

  it('is the identity at the home camera, so an old page draws where it was drawn', () => {
    expect(toScreen({ x: 0, y: 0, zoom: 1 }, { x: 20, y: 30 })).toEqual({ x: 20, y: 30 });
  });

  it('pans in every direction: the world follows the hand at any zoom', () => {
    expect(panBy(camera, 40, -20)).toEqual({ x: -120, y: 60, zoom: 2 });
    expect(panBy({ x: 0, y: 0, zoom: 0.5 }, -10, 10)).toEqual({ x: 20, y: -20, zoom: 0.5 });
  });

  it('zooms about the cursor: the world under it stays under it', () => {
    const cursor = { x: 300, y: 120 };
    const before = toWorld(camera, cursor);
    const zoomed = zoomBy(camera, 1.5, cursor);
    expect(zoomed.zoom).toBe(3);
    const after = toWorld(zoomed, cursor);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
  });

  it('keeps the zoom between its limits', () => {
    expect(clampZoom(100)).toBe(maxZoom);
    expect(clampZoom(0.001)).toBe(minZoom);
    expect(clampZoom(Number.NaN)).toBe(1);
    expect(zoomAt(camera, 50, { x: 0, y: 0 }).zoom).toBe(maxZoom);
    expect(zoomBy({ x: 0, y: 0, zoom: minZoom }, 0.5, { x: 10, y: 10 })).toEqual({
      x: 0,
      y: 0,
      zoom: minZoom,
    });
  });

  it('tells which part of the world the screen shows', () => {
    expect(visibleBounds(camera, { width: 400, height: 200 })).toEqual({
      minX: -100,
      minY: 50,
      maxX: 100,
      maxY: 150,
    });
  });

  it('widens the dot grid as the board zooms out', () => {
    expect(gridGap(1)).toBe(28);
    expect(gridGap(0.4)).toBe(112);
    expect(gridGap(0.1)).toBe(448);
  });
});

describe('fit all', () => {
  const viewport = { width: 1000, height: 600 };

  it('centres the drawing and shrinks it until it shows whole', () => {
    const camera = fitCamera({ minX: 0, minY: 0, maxX: 3000, maxY: 1000 }, viewport, 50);
    expect(camera.zoom).toBeCloseTo(0.3);
    const centre = toScreen(camera, { x: 1500, y: 500 });
    expect(centre.x).toBeCloseTo(500);
    expect(centre.y).toBeCloseTo(300);
  });

  it('never enlarges a small drawing past 100%', () => {
    expect(fitCamera({ minX: 10, minY: 10, maxX: 20, maxY: 20 }, viewport).zoom).toBe(1);
  });

  it('goes home on a blank board, and stops at the smallest zoom on a huge one', () => {
    expect(fitCamera(null, viewport)).toEqual({ x: 0, y: 0, zoom: 1 });
    expect(fitCamera({ minX: -500_000, minY: 0, maxX: 500_000, maxY: 10 }, viewport).zoom).toBe(
      minZoom,
    );
  });
});

describe('old sketches', () => {
  const old: SketchInk = {
    width: 640,
    height: 480,
    strokes: [
      line([
        [20, 30, 3],
        [40, 60, 3],
      ]),
      line([[30, 40, 2]], true),
    ],
  };

  it('reads screen-coordinate ink as world coordinates, unchanged, with no shapes', () => {
    const doc = boardFromInk(old);
    expect(doc.strokes).toBe(old.strokes);
    expect(doc.shapes).toEqual([]);
    const first = doc.strokes[0]?.points[0];
    expect(first && toScreen({ x: 0, y: 0, zoom: 1 }, { x: first[0], y: first[1] })).toEqual({
      x: 20,
      y: 30,
    });
  });

  it('bounds an old page by its picture and its ink, not by its paper-coloured eraser', () => {
    expect(boardBounds(boardFromInk(old))).toEqual({
      minX: 18.5,
      minY: 28.5,
      maxX: 41.5,
      maxY: 61.5,
    });
    expect(boardBounds(boardFromInk(old), { width: 640, height: 480 })).toEqual({
      minX: 0,
      minY: 0,
      maxX: 640,
      maxY: 480,
    });
  });

  it('opens a missing ink as a blank board', () => {
    expect(boardFromInk(null)).toEqual(emptyBoard);
    expect(boardBounds(emptyBoard)).toBeNull();
  });
});

describe('undo and redo', () => {
  it('steps back and forward, and a new step drops what was undone', () => {
    let history = startHistory('a');
    history = record(history, 'b');
    history = record(history, 'c');
    history = undo(history);
    expect(history.present).toBe('b');
    history = redo(history);
    expect(history.present).toBe('c');
    history = undo(undo(history));
    expect(history.present).toBe('a');
    history = record(history, 'd');
    expect(history.future).toEqual([]);
    expect(redo(history)).toBe(history);
  });

  it('does nothing with nothing to undo or redo, and records no step for no change', () => {
    const history = startHistory('a');
    expect(undo(history)).toBe(history);
    expect(redo(history)).toBe(history);
    expect(record(history, 'a')).toBe(history);
  });

  it('keeps only so many steps back', () => {
    let history = startHistory(0);
    for (let step = 1; step <= historyMax + 20; step += 1) {
      history = record(history, step);
    }
    expect(history.past).toHaveLength(historyMax);
    expect(history.past[0]).toBe(20);
  });
});

describe('shape tools', () => {
  it('drags a box, an ellipse, a line, and an arrow from one spot to another', () => {
    for (const kind of ['rect', 'ellipse', 'line', 'arrow'] as const) {
      expect(shapeFrom(kind, { x: 10, y: 20 }, { x: 70, y: -5 }, '#b91c1c', 4)).toEqual({
        kind,
        colour: '#b91c1c',
        width: 4,
        from: [10, 20],
        to: [70, -5],
      });
    }
  });

  it('makes a square, a circle, and a line on an eighth of a turn with shift', () => {
    expect(shapeFrom('rect', { x: 0, y: 0 }, { x: 40, y: -10 }, '#1f2937', 2, true).to).toEqual([
      40, -40,
    ]);
    expect(shapeFrom('ellipse', { x: 0, y: 0 }, { x: -5, y: 30 }, '#1f2937', 2, true).to).toEqual([
      -30, 30,
    ]);
    const snapped = shapeFrom('line', { x: 0, y: 0 }, { x: 100, y: 8 }, '#1f2937', 2, true).to;
    expect(snapped[0]).toBeCloseTo(Math.hypot(100, 8));
    expect(snapped[1]).toBeCloseTo(0);
  });

  it('takes a tiny drag for a click, measured on the screen', () => {
    expect(draggedEnough({ x: 0, y: 0 }, { x: 1, y: 1 }, 1)).toBe(false);
    expect(draggedEnough({ x: 0, y: 0 }, { x: 1, y: 1 }, 4)).toBe(true);
  });

  it('bounds a shape, an arrow with its head, and text by its lines', () => {
    expect(shapeBounds(box([50, 40], [10, 0]))).toEqual({ minX: 9, minY: -1, maxX: 51, maxY: 41 });
    const arrow = shapeBounds({
      kind: 'arrow',
      colour: '#1f2937',
      width: 2,
      from: [0, 0],
      to: [100, 0],
    });
    expect(arrow.maxX).toBeGreaterThan(100 + 1);
    expect(
      shapeBounds({ kind: 'text', colour: '#1f2937', size: 20, from: [5, 5], text: 'ab\nabcd' }),
    ).toEqual({ minX: 5, minY: 5, maxX: 5 + 4 * 12, maxY: 5 + 2 * 25 });
    expect(textSize(4)).toBe(24);
  });

  it('hits a box and an ellipse on their outline, a line along it, and text inside it', () => {
    const rect = box([0, 0], [100, 50]);
    expect(hitsShape(rect, { x: 50, y: 1 }, 2)).toBe(true);
    expect(hitsShape(rect, { x: 50, y: 25 }, 2)).toBe(false);
    const ellipse: SketchShape = {
      kind: 'ellipse',
      colour: '#1f2937',
      width: 2,
      from: [0, 0],
      to: [100, 50],
    };
    expect(hitsShape(ellipse, { x: 100, y: 25 }, 2)).toBe(true);
    expect(hitsShape(ellipse, { x: 50, y: 25 }, 2)).toBe(false);
    const text: SketchShape = {
      kind: 'text',
      colour: '#1f2937',
      size: 20,
      from: [0, 0],
      text: 'Hi',
    };
    expect(hitsShape(text, { x: 10, y: 10 }, 0)).toBe(true);
  });
});

describe('picking, moving, and erasing', () => {
  const doc: BoardDoc = {
    strokes: [
      line([
        [0, 0, 2],
        [100, 0, 2],
      ]),
      line([[50, 0, 2]], true),
    ],
    shapes: [box([-10, -10], [10, 10])],
  };

  it('picks the topmost item, a shape over ink, and never an old eraser stroke', () => {
    expect(itemAt(doc, { x: 10, y: 0 }, 2)).toEqual({ type: 'shape', index: 0 });
    expect(itemAt(doc, { x: 60, y: 1 }, 2)).toEqual({ type: 'stroke', index: 0 });
    expect(itemAt(doc, { x: 60, y: 30 }, 2)).toBeNull();
  });

  it('moves a stroke or a shape by a world offset', () => {
    const moved = moveItem(doc, { type: 'shape', index: 0 }, 5, -5);
    expect(moved.shapes[0]).toMatchObject({ from: [-5, -15], to: [15, 5] });
    expect(moved.strokes).toBe(doc.strokes);
    const ink = moveItem(doc, { type: 'stroke', index: 0 }, 1, 2);
    expect(ink.strokes[0]?.points).toEqual([
      [1, 2, 2],
      [101, 2, 2],
    ]);
  });

  it('erases whole items it touches, and nothing on empty paper', () => {
    const erased = eraseAt(doc, { x: 80, y: 0 }, 3);
    expect(erased.strokes).toHaveLength(1);
    expect(erased.strokes[0]?.erase).toBe(true);
    expect(erased.shapes).toHaveLength(1);
    expect(eraseAt(doc, { x: 500, y: 500 }, 3)).toBe(doc);
    expect(removeItem(doc, { type: 'shape', index: 0 }).shapes).toEqual([]);
  });
});

describe('export', () => {
  it('crops the picture to the drawing, with a margin of paper', () => {
    const doc: BoardDoc = {
      strokes: [],
      shapes: [box([-1000, 200], [-800, 300])],
    };
    const frame = exportFrame(boardBounds(doc), 24, 2);
    expect(frame).toEqual({
      bounds: { minX: -1025, minY: 175, maxX: -775, maxY: 325 },
      scale: 2,
      width: 500,
      height: 300,
    });
    const camera = exportCamera(frame!);
    expect(toScreen(camera, { x: -1025, y: 175 })).toEqual({ x: 0, y: 0 });
  });

  it('keeps a far-flung drawing within the largest picture side', () => {
    const frame = exportFrame({ minX: 0, minY: 0, maxX: 20_000, maxY: 100 }, 0, 2, 4096);
    expect(frame?.width).toBe(4096);
    expect(frame?.scale).toBeCloseTo(4096 / 20_000);
  });

  it('has no picture for a blank board', () => {
    expect(exportFrame(null)).toBeNull();
  });
});
