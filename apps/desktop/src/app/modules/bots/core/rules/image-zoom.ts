export type Size = { readonly width: number; readonly height: number };
export type Point = { readonly x: number; readonly y: number };

export type ImageZoom = {
  readonly scale: number;
  readonly x: number;
  readonly y: number;
  readonly fitted: boolean;
};

export const maxZoom = 10;
export const minZoom = 0.05;
export const zoomStep = 1.25;

export function fitScale(image: Size, stage: Size): number {
  if (image.width <= 0 || image.height <= 0 || stage.width <= 0 || stage.height <= 0) {
    return 1;
  }
  return Math.min(1, stage.width / image.width, stage.height / image.height);
}

export type FitMode = 'whole' | 'reading';

export function isLong(image: Size, stage: Size): boolean {
  return image.height > image.width && image.width * fitScale(image, stage) < stage.width / 2;
}

export function fitZoom(image: Size, stage: Size, mode: FitMode = 'whole'): ImageZoom {
  if (mode === 'reading' && isLong(image, stage)) {
    const scale = Math.min(1, stage.width / image.width);
    return { scale, x: 0, y: Math.max(0, (image.height * scale - stage.height) / 2), fitted: true };
  }
  return { scale: fitScale(image, stage), x: 0, y: 0, fitted: true };
}

export function atFitScale(zoom: ImageZoom, image: Size, stage: Size, mode: FitMode): boolean {
  const fit = fitZoom(image, stage, mode).scale;
  return Math.abs(zoom.scale - fit) <= fit * 0.001;
}

export function doubleTapZoom(
  zoom: ImageZoom,
  at: Point,
  image: Size,
  stage: Size,
  mode: FitMode,
): ImageZoom {
  const fit = fitZoom(image, stage, mode);
  if (atFitScale(zoom, image, stage, mode)) {
    return zoomTo(zoom, fit.scale * 2, at, image, stage);
  }
  const back = zoomTo(zoom, fit.scale, at, image, stage);
  return back.x === fit.x && back.y === fit.y ? fit : back;
}

export function canPullToClose(zoom: ImageZoom, image: Size, stage: Size, mode: FitMode): boolean {
  const above = Math.max(0, (image.height * zoom.scale - stage.height) / 2);
  return atFitScale(zoom, image, stage, mode) && zoom.y >= above - 0.5;
}

export const pullCloseDistance = 120;
const pullFlickDistance = 40;
const pullFlickSpeed = 0.6;

export function pullCloses(pull: number, speed: number): boolean {
  return pull >= pullCloseDistance || (pull >= pullFlickDistance && speed >= pullFlickSpeed);
}

export const glideMinSpeed = 0.02;
const glideFriction = 0.95;

export function glideStep(
  velocity: Point,
  ms: number,
): { readonly by: Point; readonly velocity: Point } {
  const decay = glideFriction ** (ms / 16);
  return {
    by: { x: velocity.x * ms, y: velocity.y * ms },
    velocity: { x: velocity.x * decay, y: velocity.y * decay },
  };
}

function clampScale(scale: number, image: Size, stage: Size): number {
  const lowest = Math.min(minZoom, fitScale(image, stage));
  return Math.min(maxZoom, Math.max(lowest, scale));
}

export function clampOffset(zoom: ImageZoom, image: Size, stage: Size): ImageZoom {
  const room = (length: number, view: number): number => Math.max(0, (length - view) / 2);
  const limit = (value: number, bound: number): number =>
    Math.min(bound, Math.max(-bound, value)) || 0;
  return {
    ...zoom,
    x: limit(zoom.x, room(image.width * zoom.scale, stage.width)),
    y: limit(zoom.y, room(image.height * zoom.scale, stage.height)),
  };
}

export function zoomAt(
  zoom: ImageZoom,
  factor: number,
  at: Point,
  image: Size,
  stage: Size,
): ImageZoom {
  const scale = clampScale(zoom.scale * factor, image, stage);
  const ratio = scale / zoom.scale;
  return keepFitted(
    zoom,
    clampOffset(
      {
        scale,
        x: at.x - (at.x - zoom.x) * ratio,
        y: at.y - (at.y - zoom.y) * ratio,
        fitted: false,
      },
      image,
      stage,
    ),
  );
}

export function zoomTo(
  zoom: ImageZoom,
  scale: number,
  at: Point,
  image: Size,
  stage: Size,
): ImageZoom {
  return zoomAt(zoom, scale / zoom.scale, at, image, stage);
}

export function panBy(zoom: ImageZoom, by: Point, image: Size, stage: Size): ImageZoom {
  return keepFitted(
    zoom,
    clampOffset({ ...zoom, x: zoom.x + by.x, y: zoom.y + by.y, fitted: false }, image, stage),
  );
}

function keepFitted(before: ImageZoom, after: ImageZoom): ImageZoom {
  const same = after.scale === before.scale && after.x === before.x && after.y === before.y;
  return same ? before : after;
}

export function wheelFactor(deltaY: number, pinch: boolean): number {
  return Math.exp(-deltaY * (pinch ? 0.01 : 0.002));
}

export function canPan(zoom: ImageZoom, image: Size, stage: Size): boolean {
  return image.width * zoom.scale > stage.width || image.height * zoom.scale > stage.height;
}

export function offImage(zoom: ImageZoom, image: Size, at: Point): boolean {
  return (
    Math.abs(at.x - zoom.x) > (image.width * zoom.scale) / 2 ||
    Math.abs(at.y - zoom.y) > (image.height * zoom.scale) / 2
  );
}
