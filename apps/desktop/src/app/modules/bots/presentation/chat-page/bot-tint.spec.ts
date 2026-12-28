import { glowColors, mascotColors } from '@fauve/shared';
import { contrastRatio, mixHex } from '@/core/rules/color.rule';
import { defaultTheme, themes } from '@/core/themes';
import { botBubble } from './bot-tint';

describe('bot bubble tint', () => {
  it('keeps chat text at AA contrast for every glow and stone colour, and for white', () => {
    for (const color of [...mascotColors, ...glowColors, '#ffffff']) {
      expect(contrastRatio(defaultTheme.colors.text, botBubble(color))).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('keeps that contrast on every theme’s own bubble base', () => {
    for (const { name, colors } of themes) {
      for (const color of [...mascotColors, ...glowColors, '#ffffff']) {
        const ratio = contrastRatio(colors.text, botBubble(color, colors.bubble));
        expect(`${name} ${color} ${ratio >= 4.5}`).toBe(`${name} ${color} true`);
      }
    }
  });

  it('gives different glows different bubbles, apart from the user bubble', () => {
    const bubbles = new Set(glowColors.map((color) => botBubble(color)));
    expect(bubbles.size).toBe(glowColors.length);
    expect(bubbles.has(defaultTheme.colors.ownBubble)).toBe(false);
  });

  it('mixes hex colours by share, and reads a bad colour as grey', () => {
    expect(mixHex('#ffffff', '#000000', 0.5)).toBe('#808080');
    expect(mixHex('#ff0000', '#000000', 1)).toBe('#ff0000');
    expect(mixHex('nope', '#000000', 1)).toBe('#808080');
    expect(contrastRatio('#ffffff', '#000000')).toBeCloseTo(21, 5);
  });
});
