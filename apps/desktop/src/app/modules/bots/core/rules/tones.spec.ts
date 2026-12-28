import { glowColors, mascotColors, mossColors } from '@fauve/shared';
import { describe, expect, it } from 'vitest';
import { toneColor, toneOf } from '@/modules/bots/core/rules/tones';

const light = { saturation: 1, from: 0.5, to: 0.8 };

describe('tones', () => {
  it('mixes a color inside the range', () => {
    expect(toneColor({ hue: 0, shade: 0 }, light)).toBe('#ff0000');
    expect(toneColor({ hue: 120, shade: 0 }, light)).toBe('#00ff00');
    expect(toneColor({ hue: 240, shade: 100 }, light)).toBe('#9999ff');
    expect(toneColor({ hue: 360, shade: 0 }, light)).toBe('#ff0000');
    expect(toneColor({ hue: 90, shade: 50 }, { saturation: 0, from: 0, to: 1 })).toBe('#808080');
  });

  it('finds the sliders of a color that was mixed', () => {
    for (const tone of [
      { hue: 0, shade: 0 },
      { hue: 45, shade: 60 },
      { hue: 200, shade: 30 },
      { hue: 310, shade: 90 },
    ]) {
      const back = toneOf(toneColor(tone, light), light);
      expect(Math.abs(back.hue - tone.hue)).toBeLessThanOrEqual(1);
      expect(Math.abs(back.shade - tone.shade)).toBeLessThanOrEqual(1);
    }
  });

  it('starts from any color the golem may have, even outside the range', () => {
    for (const color of [...mascotColors, ...mossColors, ...glowColors, '#000000', '#ffffff']) {
      const { hue, shade } = toneOf(color, light);
      expect(hue).toBeGreaterThanOrEqual(0);
      expect(hue).toBeLessThanOrEqual(360);
      expect(shade).toBeGreaterThanOrEqual(0);
      expect(shade).toBeLessThanOrEqual(100);
    }
  });
});
