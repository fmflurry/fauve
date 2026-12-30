import { describe, expect, it } from 'vitest';
import {
  grades,
  qualityOf,
  sharpness,
} from '@/modules/bots/presentation/golem-stage/engine/grades';

describe('how finely a machine draws the golem', () => {
  const phone = { width: 430, height: 932 };

  it('takes an iPhone for able, although Safari admits to two cores only', () => {
    expect(qualityOf({ touch: true, cores: 2, memory: undefined })).toBe('phone');
    expect(qualityOf({ touch: true, cores: 8, memory: 3 })).toBe('low');
    expect(qualityOf({ touch: false, cores: 10, memory: undefined })).toBe('high');
    expect(qualityOf({ touch: false, cores: 4, memory: 8 })).toBe('low');
    expect(qualityOf({ touch: false, cores: undefined, memory: undefined })).toBe('high');
  });

  it('gives a dense phone all its pixels', () => {
    expect(sharpness(grades.phone, phone, 3)).toBe(3);
    expect(sharpness(grades.low, phone, 3)).toBe(1.6);
  });

  it('keeps a larger touch screen within its memory, and never draws more than the screen shows', () => {
    const tablet = { width: 1024, height: 1366 };
    const ratio = sharpness(grades.phone, tablet, 2);
    expect(ratio).toBeLessThan(2);
    expect(tablet.width * tablet.height * ratio ** 2).toBeCloseTo(grades.phone.pixels, 0);
    expect(sharpness(grades.phone, phone, 1)).toBe(1);
  });

  it('bounds WebGL pixel count on large high-DPI desktop displays', () => {
    const desktop = { width: 2560, height: 1440 };
    const highRatio = sharpness(grades.high, desktop, 2);
    expect(highRatio).toBeLessThan(2);
    expect(desktop.width * desktop.height * highRatio ** 2).toBeCloseTo(grades.high.pixels, 0);
    const lowRatio = sharpness(grades.low, desktop, 2);
    expect(desktop.width * desktop.height * lowRatio ** 2).toBeCloseTo(grades.low.pixels, 0);
  });
});
