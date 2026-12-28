import type { SketchShape, SketchStroke } from '@fauve/shared';
import {
  arrowHead,
  eraseWidthFactor,
  gridGap,
  textLineHeight,
  visibleBounds,
  type BoardDoc,
  type Bounds,
  type Camera,
  type Size,
} from '@/modules/bots/core/rules/sketch-board';
import type { PageSize } from '@/modules/bots/core/rules/sketch-ink';

export const paper = '#ffffff';
const dots = '#d9dde3';
const selectionColour = '#2563eb';
export const textFont = 'system-ui, -apple-system, "Segoe UI", sans-serif';

export type LiveStroke = Pick<SketchStroke, 'colour' | 'erase'> & {
  readonly points: readonly (readonly [number, number, number])[];
};

export type Scene = {
  readonly doc: BoardDoc;
  readonly camera: Camera;
  readonly viewport: Size;
  readonly density: number;
  readonly grid: boolean;
  readonly backdrop: { readonly image: CanvasImageSource; readonly page: PageSize } | null;
  readonly live: LiveStroke | null;
  readonly preview: SketchShape | null;
  readonly selection: Bounds | null;
};

export function paintScene(context: CanvasRenderingContext2D, scene: Scene): void {
  const { width, height } = context.canvas;
  context.save();
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.fillStyle = paper;
  context.fillRect(0, 0, width, height);
  const scale = scene.density * scene.camera.zoom;
  context.setTransform(scale, 0, 0, scale, -scene.camera.x * scale, -scene.camera.y * scale);
  if (scene.grid) {
    paintGrid(context, scene);
  }
  if (scene.backdrop !== null) {
    const { image, page } = scene.backdrop;
    context.drawImage(image, 0, 0, page.width, page.height);
  }
  for (const stroke of scene.doc.strokes) {
    paintStroke(context, stroke);
  }
  if (scene.live !== null) {
    paintStroke(context, scene.live);
  }
  for (const shape of scene.doc.shapes) {
    paintShape(context, shape);
  }
  if (scene.preview !== null) {
    paintShape(context, scene.preview);
  }
  if (scene.selection !== null) {
    paintSelection(context, scene.selection, scene.camera.zoom);
  }
  context.restore();
}

function paintGrid(context: CanvasRenderingContext2D, scene: Scene): void {
  const gap = gridGap(scene.camera.zoom);
  const seen = visibleBounds(scene.camera, scene.viewport);
  const radius = 1 / scene.camera.zoom;
  context.fillStyle = dots;
  context.beginPath();
  for (let x = Math.floor(seen.minX / gap) * gap; x <= seen.maxX; x += gap) {
    for (let y = Math.floor(seen.minY / gap) * gap; y <= seen.maxY; y += gap) {
      context.moveTo(x + radius, y);
      context.arc(x, y, radius, 0, Math.PI * 2);
    }
  }
  context.fill();
}

export function paintStroke(context: CanvasRenderingContext2D, stroke: LiveStroke): void {
  const colour = stroke.erase ? paper : stroke.colour;
  const factor = stroke.erase ? eraseWidthFactor : 1;
  context.strokeStyle = colour;
  context.fillStyle = colour;
  context.lineCap = 'round';
  context.lineJoin = 'round';
  const points = stroke.points;
  const first = points[0];
  if (first === undefined) {
    return;
  }
  if (points.length === 1) {
    context.beginPath();
    context.arc(first[0], first[1], (first[2] * factor) / 2, 0, Math.PI * 2);
    context.fill();
    return;
  }
  for (let index = 1; index < points.length; index += 1) {
    const from = points[index - 1];
    const to = points[index];
    if (from === undefined || to === undefined) {
      continue;
    }
    context.lineWidth = ((from[2] + to[2]) / 2) * factor;
    context.beginPath();
    context.moveTo(from[0], from[1]);
    context.lineTo(to[0], to[1]);
    context.stroke();
  }
}

export function paintShape(context: CanvasRenderingContext2D, shape: SketchShape): void {
  context.strokeStyle = shape.colour;
  context.fillStyle = shape.colour;
  if (shape.kind === 'text') {
    context.font = `${shape.size}px ${textFont}`;
    context.textBaseline = 'top';
    shape.text.split('\n').forEach((line, index) => {
      context.fillText(line, shape.from[0], shape.from[1] + index * shape.size * textLineHeight);
    });
    return;
  }
  context.lineWidth = shape.width;
  context.lineCap = 'round';
  context.lineJoin = 'round';
  const [x1, y1] = shape.from;
  const [x2, y2] = shape.to;
  context.beginPath();
  if (shape.kind === 'rect') {
    context.rect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
  } else if (shape.kind === 'ellipse') {
    context.ellipse(
      (x1 + x2) / 2,
      (y1 + y2) / 2,
      Math.abs(x2 - x1) / 2,
      Math.abs(y2 - y1) / 2,
      0,
      0,
      Math.PI * 2,
    );
  } else {
    context.moveTo(x1, y1);
    context.lineTo(x2, y2);
    if (shape.kind === 'arrow' && (x1 !== x2 || y1 !== y2)) {
      const angle = Math.atan2(y2 - y1, x2 - x1);
      const head = arrowHead(shape.width);
      for (const side of [-1, 1]) {
        context.moveTo(x2, y2);
        context.lineTo(
          x2 - head * Math.cos(angle + (side * Math.PI) / 7),
          y2 - head * Math.sin(angle + (side * Math.PI) / 7),
        );
      }
    }
  }
  context.stroke();
}

function paintSelection(context: CanvasRenderingContext2D, bounds: Bounds, zoom: number): void {
  const pad = 6 / zoom;
  context.strokeStyle = selectionColour;
  context.lineWidth = 1.5 / zoom;
  context.setLineDash([6 / zoom, 4 / zoom]);
  context.strokeRect(
    bounds.minX - pad,
    bounds.minY - pad,
    bounds.maxX - bounds.minX + 2 * pad,
    bounds.maxY - bounds.minY + 2 * pad,
  );
  context.setLineDash([]);
}
