import type { SketchInk, SketchShape, SketchShapeKind, SketchStroke } from '@fauve/shared';

export type Spot = { readonly x: number; readonly y: number };
export type Size = { readonly width: number; readonly height: number };
export type Camera = { readonly x: number; readonly y: number; readonly zoom: number };
export type Bounds = {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
};

export const minZoom = 0.1;
export const maxZoom = 8;
export const zoomStep = 1.25;
export const homeCamera: Camera = { x: 0, y: 0, zoom: 1 };

export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) {
    return 1;
  }
  return Math.min(Math.max(zoom, minZoom), maxZoom);
}

export function toScreen(camera: Camera, world: Spot): Spot {
  return { x: (world.x - camera.x) * camera.zoom, y: (world.y - camera.y) * camera.zoom };
}

export function toWorld(camera: Camera, screen: Spot): Spot {
  return { x: screen.x / camera.zoom + camera.x, y: screen.y / camera.zoom + camera.y };
}

export function panBy(camera: Camera, dx: number, dy: number): Camera {
  return { ...camera, x: camera.x - dx / camera.zoom, y: camera.y - dy / camera.zoom };
}

export function zoomAt(camera: Camera, zoom: number, screen: Spot): Camera {
  const next = clampZoom(zoom);
  const anchor = toWorld(camera, screen);
  return { x: anchor.x - screen.x / next, y: anchor.y - screen.y / next, zoom: next };
}

export function zoomBy(camera: Camera, factor: number, screen: Spot): Camera {
  return zoomAt(camera, camera.zoom * factor, screen);
}

export function fitCamera(bounds: Bounds | null, viewport: Size, padding = 48, most = 1): Camera {
  if (bounds === null || viewport.width <= 0 || viewport.height <= 0) {
    return homeCamera;
  }
  const width = Math.max(bounds.maxX - bounds.minX, 1);
  const height = Math.max(bounds.maxY - bounds.minY, 1);
  const room = {
    width: Math.max(viewport.width - 2 * padding, 1),
    height: Math.max(viewport.height - 2 * padding, 1),
  };
  const zoom = clampZoom(Math.min(most, room.width / width, room.height / height));
  const centre = { x: (bounds.minX + bounds.maxX) / 2, y: (bounds.minY + bounds.maxY) / 2 };
  return {
    x: centre.x - viewport.width / 2 / zoom,
    y: centre.y - viewport.height / 2 / zoom,
    zoom,
  };
}

export function visibleBounds(camera: Camera, viewport: Size): Bounds {
  return {
    minX: camera.x,
    minY: camera.y,
    maxX: camera.x + viewport.width / camera.zoom,
    maxY: camera.y + viewport.height / camera.zoom,
  };
}

export function gridGap(zoom: number): number {
  let gap = 28;
  while (gap * zoom < 12) {
    gap *= 4;
  }
  return gap;
}

export type BoardDoc = {
  readonly strokes: readonly SketchStroke[];
  readonly shapes: readonly SketchShape[];
};

export const emptyBoard: BoardDoc = { strokes: [], shapes: [] };

export function boardFromInk(ink: SketchInk | null | undefined): BoardDoc {
  if (ink === null || ink === undefined) {
    return emptyBoard;
  }
  return { strokes: ink.strokes, shapes: ink.shapes ?? [] };
}

export function pointCount(doc: BoardDoc): number {
  return doc.strokes.reduce((total, stroke) => total + stroke.points.length, 0);
}

export function isBlank(doc: BoardDoc): boolean {
  return doc.strokes.length === 0 && doc.shapes.length === 0;
}

export function unite(left: Bounds | null, right: Bounds | null): Bounds | null {
  if (left === null) {
    return right;
  }
  if (right === null) {
    return left;
  }
  return {
    minX: Math.min(left.minX, right.minX),
    minY: Math.min(left.minY, right.minY),
    maxX: Math.max(left.maxX, right.maxX),
    maxY: Math.max(left.maxY, right.maxY),
  };
}

function around(spots: readonly Spot[], reach: number): Bounds | null {
  let bounds: Bounds | null = null;
  for (const spot of spots) {
    bounds = unite(bounds, {
      minX: spot.x - reach,
      minY: spot.y - reach,
      maxX: spot.x + reach,
      maxY: spot.y + reach,
    });
  }
  return bounds;
}

export function strokeBounds(stroke: SketchStroke): Bounds | null {
  let bounds: Bounds | null = null;
  for (const [x, y, width] of stroke.points) {
    const reach = (width * (stroke.erase ? eraseWidthFactor : 1)) / 2;
    bounds = unite(bounds, { minX: x - reach, minY: y - reach, maxX: x + reach, maxY: y + reach });
  }
  return bounds;
}

export const textLineHeight = 1.25;
const textCharWidth = 0.6;

export function textBox(text: string, size: number): Size {
  const lines = text.split('\n');
  const longest = Math.max(...lines.map((line) => line.length), 1);
  return { width: longest * size * textCharWidth, height: lines.length * size * textLineHeight };
}

export function shapeBounds(shape: SketchShape): Bounds {
  if (shape.kind === 'text') {
    const box = textBox(shape.text, shape.size);
    return {
      minX: shape.from[0],
      minY: shape.from[1],
      maxX: shape.from[0] + box.width,
      maxY: shape.from[1] + box.height,
    };
  }
  const reach = shape.width / 2 + (shape.kind === 'arrow' ? arrowHead(shape.width) : 0);
  return (
    around(
      [
        { x: shape.from[0], y: shape.from[1] },
        { x: shape.to[0], y: shape.to[1] },
      ],
      reach,
    ) ?? { minX: 0, minY: 0, maxX: 0, maxY: 0 }
  );
}

export function boardBounds(doc: BoardDoc, page: Size | null = null): Bounds | null {
  let bounds: Bounds | null =
    page !== null && page.width > 0 && page.height > 0
      ? { minX: 0, minY: 0, maxX: page.width, maxY: page.height }
      : null;
  for (const stroke of doc.strokes) {
    if (!stroke.erase) {
      bounds = unite(bounds, strokeBounds(stroke));
    }
  }
  for (const shape of doc.shapes) {
    bounds = unite(bounds, shapeBounds(shape));
  }
  return bounds;
}

export type History<T> = {
  readonly past: readonly T[];
  readonly present: T;
  readonly future: readonly T[];
};

export const historyMax = 100;

export function startHistory<T>(present: T): History<T> {
  return { past: [], present, future: [] };
}

export function record<T>(history: History<T>, next: T): History<T> {
  if (next === history.present) {
    return history;
  }
  return {
    past: [...history.past, history.present].slice(-historyMax),
    present: next,
    future: [],
  };
}

export function undo<T>(history: History<T>): History<T> {
  const previous = history.past.at(-1);
  if (previous === undefined) {
    return history;
  }
  return {
    past: history.past.slice(0, -1),
    present: previous,
    future: [history.present, ...history.future],
  };
}

export function redo<T>(history: History<T>): History<T> {
  const next = history.future[0];
  if (next === undefined) {
    return history;
  }
  return {
    past: [...history.past, history.present],
    present: next,
    future: history.future.slice(1),
  };
}

export const boardTools = [
  'select',
  'hand',
  'pen',
  'eraser',
  'rect',
  'ellipse',
  'line',
  'arrow',
  'text',
] as const;
export type BoardTool = (typeof boardTools)[number];

export type DragShapeKind = Exclude<SketchShapeKind, 'text'>;
export type DragShape = Exclude<SketchShape, { kind: 'text' }>;
export type TextShape = Extract<SketchShape, { kind: 'text' }>;

export function isShapeTool(tool: BoardTool): tool is DragShapeKind {
  return tool === 'rect' || tool === 'ellipse' || tool === 'line' || tool === 'arrow';
}

export const strokeWidths = [2, 4, 8, 16] as const;
export const eraseWidthFactor = 6;

export function textSize(width: number): number {
  return 12 + width * 3;
}

export function arrowHead(width: number): number {
  return Math.max(10, width * 3.5);
}

export function shapeFrom(
  kind: DragShapeKind,
  from: Spot,
  to: Spot,
  colour: string,
  width: number,
  even = false,
): DragShape {
  let end = to;
  if (even) {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    if (kind === 'rect' || kind === 'ellipse') {
      const side = Math.max(Math.abs(dx), Math.abs(dy));
      end = { x: from.x + Math.sign(dx || 1) * side, y: from.y + Math.sign(dy || 1) * side };
    } else {
      const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
      const length = Math.hypot(dx, dy);
      end = { x: from.x + Math.cos(angle) * length, y: from.y + Math.sin(angle) * length };
    }
  }
  return { kind, colour, width, from: [from.x, from.y], to: [end.x, end.y] };
}

export function draggedEnough(from: Spot, to: Spot, zoom: number): boolean {
  return Math.hypot(to.x - from.x, to.y - from.y) * zoom >= 3;
}

export type BoardItem = { readonly type: 'stroke' | 'shape'; readonly index: number };

function segmentDistance(spot: Spot, from: Spot, to: Spot): number {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = dx * dx + dy * dy;
  const t =
    length === 0
      ? 0
      : Math.min(Math.max(((spot.x - from.x) * dx + (spot.y - from.y) * dy) / length, 0), 1);
  return Math.hypot(spot.x - (from.x + t * dx), spot.y - (from.y + t * dy));
}

export function hitsStroke(stroke: SketchStroke, spot: Spot, reach: number): boolean {
  const points = stroke.points;
  for (let index = 0; index < points.length; index += 1) {
    const here = points[index];
    if (here === undefined) {
      continue;
    }
    const next = points[index + 1] ?? here;
    const margin = reach + here[2] / 2;
    if (segmentDistance(spot, { x: here[0], y: here[1] }, { x: next[0], y: next[1] }) <= margin) {
      return true;
    }
  }
  return false;
}

export function hitsShape(shape: SketchShape, spot: Spot, reach: number): boolean {
  if (shape.kind === 'text') {
    const box = shapeBounds(shape);
    return (
      spot.x >= box.minX - reach &&
      spot.x <= box.maxX + reach &&
      spot.y >= box.minY - reach &&
      spot.y <= box.maxY + reach
    );
  }
  const margin = reach + shape.width / 2;
  const [x1, y1] = shape.from;
  const [x2, y2] = shape.to;
  if (shape.kind === 'line' || shape.kind === 'arrow') {
    return segmentDistance(spot, { x: x1, y: y1 }, { x: x2, y: y2 }) <= margin;
  }
  const minX = Math.min(x1, x2);
  const maxX = Math.max(x1, x2);
  const minY = Math.min(y1, y2);
  const maxY = Math.max(y1, y2);
  if (shape.kind === 'rect') {
    const corners = [
      { x: minX, y: minY },
      { x: maxX, y: minY },
      { x: maxX, y: maxY },
      { x: minX, y: maxY },
    ];
    return corners.some((corner, index) => {
      const next = corners[(index + 1) % corners.length] ?? corner;
      return segmentDistance(spot, corner, next) <= margin;
    });
  }
  const rx = Math.max((maxX - minX) / 2, 0.5);
  const ry = Math.max((maxY - minY) / 2, 0.5);
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const nx = (spot.x - cx) / rx;
  const ny = (spot.y - cy) / ry;
  const along = Math.hypot(nx, ny);
  if (along === 0) {
    return Math.min(rx, ry) <= margin;
  }
  const edge = { x: cx + (nx / along) * rx, y: cy + (ny / along) * ry };
  return Math.hypot(spot.x - edge.x, spot.y - edge.y) <= margin;
}

export function itemAt(doc: BoardDoc, spot: Spot, reach: number): BoardItem | null {
  for (let index = doc.shapes.length - 1; index >= 0; index -= 1) {
    const shape = doc.shapes[index];
    if (shape !== undefined && hitsShape(shape, spot, reach)) {
      return { type: 'shape', index };
    }
  }
  for (let index = doc.strokes.length - 1; index >= 0; index -= 1) {
    const stroke = doc.strokes[index];
    if (stroke !== undefined && !stroke.erase && hitsStroke(stroke, spot, reach)) {
      return { type: 'stroke', index };
    }
  }
  return null;
}

export function itemBounds(doc: BoardDoc, item: BoardItem): Bounds | null {
  if (item.type === 'shape') {
    const shape = doc.shapes[item.index];
    return shape === undefined ? null : shapeBounds(shape);
  }
  const stroke = doc.strokes[item.index];
  return stroke === undefined ? null : strokeBounds(stroke);
}

export function eraseAt(doc: BoardDoc, spot: Spot, reach: number): BoardDoc {
  const strokes = doc.strokes.filter((stroke) => stroke.erase || !hitsStroke(stroke, spot, reach));
  const shapes = doc.shapes.filter((shape) => !hitsShape(shape, spot, reach));
  if (strokes.length === doc.strokes.length && shapes.length === doc.shapes.length) {
    return doc;
  }
  return { strokes, shapes };
}

export function removeItem(doc: BoardDoc, item: BoardItem): BoardDoc {
  return item.type === 'shape'
    ? { ...doc, shapes: doc.shapes.filter((_, index) => index !== item.index) }
    : { ...doc, strokes: doc.strokes.filter((_, index) => index !== item.index) };
}

function moveSpot(spot: readonly [number, number], dx: number, dy: number): [number, number] {
  return [spot[0] + dx, spot[1] + dy];
}

export function moveItem(doc: BoardDoc, item: BoardItem, dx: number, dy: number): BoardDoc {
  if (item.type === 'shape') {
    return {
      ...doc,
      shapes: doc.shapes.map((shape, index) => {
        if (index !== item.index) {
          return shape;
        }
        return shape.kind === 'text'
          ? { ...shape, from: moveSpot(shape.from, dx, dy) }
          : { ...shape, from: moveSpot(shape.from, dx, dy), to: moveSpot(shape.to, dx, dy) };
      }),
    };
  }
  return {
    ...doc,
    strokes: doc.strokes.map((stroke, index) =>
      index === item.index
        ? {
            ...stroke,
            points: stroke.points.map(([x, y, width]): [number, number, number] => [
              x + dx,
              y + dy,
              width,
            ]),
          }
        : stroke,
    ),
  };
}

export type ExportFrame = {
  readonly bounds: Bounds;
  readonly scale: number;
  readonly width: number;
  readonly height: number;
};

export function exportFrame(
  content: Bounds | null,
  margin = 24,
  density = 2,
  maxSide = 4096,
): ExportFrame | null {
  if (content === null) {
    return null;
  }
  const bounds: Bounds = {
    minX: Math.floor(content.minX - margin),
    minY: Math.floor(content.minY - margin),
    maxX: Math.ceil(content.maxX + margin),
    maxY: Math.ceil(content.maxY + margin),
  };
  const width = bounds.maxX - bounds.minX;
  const height = bounds.maxY - bounds.minY;
  const scale = Math.min(density, maxSide / width, maxSide / height);
  return {
    bounds,
    scale,
    width: Math.max(Math.round(width * scale), 1),
    height: Math.max(Math.round(height * scale), 1),
  };
}

export function exportCamera(frame: ExportFrame): Camera {
  return { x: frame.bounds.minX, y: frame.bounds.minY, zoom: frame.scale };
}
