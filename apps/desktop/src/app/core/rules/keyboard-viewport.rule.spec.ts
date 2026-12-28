import { describe, expect, it } from 'vitest';
import { viewportRepair, visualFrame } from '@/core/rules/keyboard-viewport.rule';

describe('viewportRepair', () => {
  const settled = {
    height: 844,
    tallest: 844,
    pageHeight: 844,
    offsetTop: 0,
    scale: 1,
    scrollY: 0,
  };

  it('leaves a settled viewport alone', () => {
    expect(viewportRepair(settled)).toEqual({ scroll: false, remeasure: false });
  });

  it('scrolls back a viewport the keyboard left panned', () => {
    expect(viewportRepair({ ...settled, offsetTop: 291 })).toEqual({
      scroll: true,
      remeasure: false,
    });
  });

  it('scrolls back a page that fits the screen but the keyboard left scrolled', () => {
    expect(viewportRepair({ ...settled, scrollY: 120 })).toEqual({
      scroll: true,
      remeasure: false,
    });
  });

  it('keeps where the owner scrolled a page longer than the screen', () => {
    expect(viewportRepair({ ...settled, pageHeight: 2400, scrollY: 900, offsetTop: 291 })).toEqual({
      scroll: false,
      remeasure: false,
    });
  });

  it('re-measures a viewport the keyboard left short', () => {
    expect(viewportRepair({ ...settled, height: 553, offsetTop: 291 })).toEqual({
      scroll: true,
      remeasure: true,
    });
  });

  it('re-measures a short viewport on a page longer than the screen too', () => {
    expect(viewportRepair({ ...settled, height: 553, pageHeight: 2400, scrollY: 900 })).toEqual({
      scroll: false,
      remeasure: true,
    });
  });

  it('leaves the pan of a zoomed-in view to the owner', () => {
    expect(viewportRepair({ ...settled, height: 553, offsetTop: 291, scale: 2 })).toEqual({
      scroll: false,
      remeasure: false,
    });
  });

  it('ignores a few pixels of rounding', () => {
    expect(viewportRepair({ ...settled, height: 841, offsetTop: 0.5 })).toEqual({
      scroll: false,
      remeasure: false,
    });
  });
});

describe('visualFrame', () => {
  const phone = { layoutHeight: 844, offsetTop: 0, height: 844, scale: 1 };

  it('fills the whole screen with no keyboard', () => {
    expect(visualFrame(phone)).toEqual({ top: 0, height: 844, keyboard: 0 });
  });

  it('stops above the iOS keyboard, which leaves the layout viewport full height', () => {
    expect(visualFrame({ ...phone, height: 508 })).toEqual({ top: 0, height: 508, keyboard: 336 });
  });

  it('follows the pan when the keyboard scrolled the view down the page', () => {
    expect(visualFrame({ ...phone, height: 508, offsetTop: 120.4 })).toEqual({
      top: 120,
      height: 508,
      keyboard: 216,
    });
  });

  it('counts a few pixels of rounding as no keyboard', () => {
    expect(visualFrame({ ...phone, height: 841.5 })).toEqual({ top: 0, height: 842, keyboard: 0 });
  });

  it('matches a layout viewport the keyboard already resized, as on Android', () => {
    expect(visualFrame({ ...phone, layoutHeight: 500, height: 500 })).toEqual({
      top: 0,
      height: 500,
      keyboard: 0,
    });
  });

  it('leaves the sheets alone while the owner pinches in', () => {
    expect(visualFrame({ ...phone, height: 400, scale: 2 })).toBeNull();
  });
});
