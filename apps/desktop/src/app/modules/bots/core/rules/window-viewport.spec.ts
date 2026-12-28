import { browserViewportLimits } from '@fauve/shared';
import { describe, expect, it } from 'vitest';
import { windowViewport } from '@/modules/bots/core/rules/window-viewport';

describe('windowViewport', () => {
  it('asks for the window itself when it fits inside the limit', () => {
    expect(windowViewport(1440, 900)).toEqual({ width: 1440, height: 900 });
    expect(windowViewport(512.6, 400.2)).toEqual({ width: 513, height: 400 });
  });

  it('keeps the window shape when it is larger than the limit', () => {
    expect(windowViewport(3840, 2160)).toEqual({
      width: browserViewportLimits.maxWidth,
      height: 1440,
    });
    expect(windowViewport(1600, 1600)).toEqual({ width: 1600, height: 1600 });
    expect(windowViewport(3000, 1600)).toEqual({ width: 2560, height: 1365 });
  });

  it('asks for nothing for an empty or too small window', () => {
    expect(windowViewport(0, 0)).toBeNull();
    expect(windowViewport(200, 900)).toBeNull();
    expect(windowViewport(900, 120)).toBeNull();
    expect(windowViewport(Number.NaN, 900)).toBeNull();
    expect(windowViewport(Number.POSITIVE_INFINITY, 900)).toBeNull();
  });

  it('asks for nothing when scaling would take a side under the minimum the gateway takes', () => {
    expect(windowViewport(3000, 280)).toBeNull();
    expect(windowViewport(320, 5000)).toBeNull();
  });
});
