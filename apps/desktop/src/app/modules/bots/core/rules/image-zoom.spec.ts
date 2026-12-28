import {
  atFitScale,
  canPan,
  canPullToClose,
  doubleTapZoom,
  glideStep,
  isLong,
  pullCloses,
  clampOffset,
  fitScale,
  fitZoom,
  maxZoom,
  minZoom,
  offImage,
  panBy,
  wheelFactor,
  zoomAt,
  zoomTo,
} from '@/modules/bots/core/rules/image-zoom';

const stage = { width: 800, height: 600 };
const tall = { width: 1000, height: 3000 };
const small = { width: 200, height: 100 };

describe('image zoom', () => {
  it('fits the whole image, and never draws a small one past its own pixels', () => {
    expect(fitScale(tall, stage)).toBe(0.2);
    expect(fitScale(small, stage)).toBe(1);
    expect(fitScale({ width: 0, height: 0 }, stage)).toBe(1);
    expect(fitZoom(tall, stage)).toEqual({ scale: 0.2, x: 0, y: 0, fitted: true });
  });

  it('keeps the point under the pointer still while it zooms', () => {
    const start = fitZoom(tall, stage);
    const at = { x: 0, y: -200 };
    const zoomed = zoomAt(start, 2, at, tall, stage);
    expect(zoomed.scale).toBe(0.4);
    expect(zoomed.fitted).toBe(false);
    expect((at.y - zoomed.y) / zoomed.scale).toBeCloseTo((at.y - start.y) / start.scale);
  });

  it('stays between the smallest and largest zoom, and can always zoom out to fit', () => {
    const start = fitZoom(small, stage);
    expect(zoomAt(start, 1000, { x: 0, y: 0 }, small, stage).scale).toBe(maxZoom);
    expect(zoomAt(start, 0.0001, { x: 0, y: 0 }, small, stage).scale).toBe(minZoom);
    const huge = { width: 100_000, height: 100_000 };
    const fit = fitScale(huge, stage);
    expect(zoomAt(fitZoom(huge, stage), 0.5, { x: 0, y: 0 }, huge, stage).scale).toBe(fit);
  });

  it('zooms to an exact scale', () => {
    expect(zoomTo(fitZoom(tall, stage), 1, { x: 0, y: 0 }, tall, stage).scale).toBe(1);
  });

  it('drags the image no further than its edges, and keeps a fitting axis centred', () => {
    const actual = zoomTo(fitZoom(tall, stage), 1, { x: 0, y: 0 }, tall, stage);
    const dragged = panBy(actual, { x: 5000, y: -5000 }, tall, stage);
    expect(dragged.x).toBe(100);
    expect(dragged.y).toBe(-1200);
    const fitted = fitZoom(tall, stage);
    const still = panBy(fitted, { x: 300, y: 300 }, tall, stage);
    expect(still.x).toBe(0);
    expect(still.y).toBe(0);
  });

  it('stays fitted after a move that changed nothing, so it still follows the window', () => {
    const fitted = fitZoom(tall, stage);
    expect(panBy(fitted, { x: 2, y: -1 }, tall, stage).fitted).toBe(true);
    expect(zoomAt(fitted, 1, { x: 40, y: 40 }, tall, stage).fitted).toBe(true);
    expect(panBy(fitted, { x: 2, y: -1 }, tall, stage)).toBe(fitted);
  });

  it('pulls the image back in when a zoom out leaves it past an edge', () => {
    const offset = clampOffset({ scale: 0.2, x: 400, y: -900, fitted: false }, tall, stage);
    expect(offset.x).toBe(0);
    expect(offset.y).toBe(0);
  });

  it('turns a wheel notch into a zoom out, and a pinch counts more than a scroll', () => {
    expect(wheelFactor(100, false)).toBeLessThan(1);
    expect(wheelFactor(-100, false)).toBeGreaterThan(1);
    expect(wheelFactor(-10, true)).toBeGreaterThan(wheelFactor(-10, false));
  });

  it('lets a drag move the image only when it is larger than the stage', () => {
    expect(canPan(fitZoom(tall, stage), tall, stage)).toBe(false);
    expect(canPan({ scale: 1, x: 0, y: 0, fitted: false }, tall, stage)).toBe(true);
  });

  describe('on a phone', () => {
    const phone = { width: 390, height: 780 };
    const sheet = { width: 390, height: 4998 };

    it('reads a long image by its width, top first, and fits any other whole', () => {
      expect(isLong(sheet, phone)).toBe(true);
      expect(isLong(small, phone)).toBe(false);
      expect(isLong({ width: 1170, height: 2532 }, phone)).toBe(false);
      expect(fitZoom(sheet, phone, 'reading')).toEqual({
        scale: 1,
        x: 0,
        y: 2109,
        fitted: true,
      });
      expect(fitZoom(sheet, phone, 'whole').scale).toBeCloseTo(780 / 4998);
      expect(fitZoom(small, phone, 'reading')).toEqual(fitZoom(small, phone));
      expect(fitZoom({ width: 1170, height: 14994 }, phone, 'reading').scale).toBeCloseTo(1 / 3);
    });

    it('zooms twice as large on a double tap at the fit scale, and back from any other', () => {
      const fitted = fitZoom(tall, stage);
      const zoomed = doubleTapZoom(fitted, { x: 0, y: -200 }, tall, stage, 'whole');
      expect(zoomed.scale).toBe(0.4);
      expect(atFitScale(zoomed, tall, stage, 'whole')).toBe(false);
      expect(doubleTapZoom(zoomed, { x: 0, y: -200 }, tall, stage, 'whole')).toEqual(fitted);
      const read = { scale: 2, x: 0, y: 0, fitted: false };
      const back = doubleTapZoom(read, { x: 0, y: 0 }, sheet, phone, 'reading');
      expect(back).toEqual({ scale: 1, x: 0, y: 0, fitted: false });
    });

    it('lets a pull close only from the fit scale with the top edge in view', () => {
      const top = fitZoom(sheet, phone, 'reading');
      expect(canPullToClose(top, sheet, phone, 'reading')).toBe(true);
      expect(canPullToClose({ ...top, y: 0 }, sheet, phone, 'reading')).toBe(false);
      expect(canPullToClose(fitZoom(tall, stage), tall, stage, 'whole')).toBe(true);
      expect(canPullToClose({ scale: 1, x: 0, y: 1200, fitted: false }, tall, stage, 'whole')).toBe(
        false,
      );
      expect(pullCloses(130, 0)).toBe(true);
      expect(pullCloses(60, 1)).toBe(true);
      expect(pullCloses(60, 0.1)).toBe(false);
      expect(pullCloses(20, 3)).toBe(false);
    });

    it('slows a glide down frame after frame', () => {
      const first = glideStep({ x: 0, y: 2 }, 16);
      expect(first.by).toEqual({ x: 0, y: 32 });
      expect(first.velocity.y).toBeCloseTo(1.9);
      expect(glideStep(first.velocity, 32).velocity.y).toBeCloseTo(1.9 * 0.95 ** 2);
    });
  });

  it('tells a click on the stage around the image from one on the image', () => {
    const zoom = { scale: 2, x: 50, y: -20, fitted: false };
    expect(offImage(zoom, small, { x: 50, y: -20 })).toBe(false);
    expect(offImage(zoom, small, { x: 249, y: 79 })).toBe(false);
    expect(offImage(zoom, small, { x: 251, y: 0 })).toBe(true);
    expect(offImage(zoom, small, { x: 0, y: 81 })).toBe(true);
    expect(offImage(zoom, small, { x: -151, y: 0 })).toBe(true);
  });
});
