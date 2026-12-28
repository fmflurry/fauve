import { contrastRatio } from '@/core/rules/color.rule';
import { defaultTheme, themeById, themes, type ThemeColors } from '@/core/themes';

const aa = 4.5;

function belowAa(pairs: readonly (readonly [keyof ThemeColors, keyof ThemeColors])[]): string[] {
  return themes.flatMap(({ name, colors }) =>
    pairs
      .map(([fore, back]) => ({ fore, back, ratio: contrastRatio(colors[fore], colors[back]) }))
      .filter(({ ratio }) => ratio < aa)
      .map(({ fore, back, ratio }) => `${name}: ${fore} on ${back} is ${ratio.toFixed(2)}`),
  );
}

describe('colour themes', () => {
  it('offers Fauve first as the default, then the editor themes, each id and name once', () => {
    expect(defaultTheme.id).toBe('fauve');
    expect(themes[0]).toBe(defaultTheme);
    const names = themes.map((theme) => theme.name);
    for (const name of ['Dracula', 'Night Owl', 'Cursor', 'Catppuccin Mocha']) {
      expect(names).toContain(name);
    }
    expect(new Set(themes.map((theme) => theme.id)).size).toBe(themes.length);
    expect(new Set(names).size).toBe(themes.length);
  });

  it('keeps text, quiet text, and error text at AA contrast on every surface of every theme', () => {
    const surfaces = ['bg', 'bgRaised', 'bgSidebar', 'bgInput'] as const;
    expect(
      belowAa([
        ...surfaces.flatMap((surface) => [['text', surface] as const, ['muted', surface] as const]),
        ['text', 'bgHover'],
        ['text', 'ownBubble'],
        ...(['bg', 'bgRaised', 'bgSidebar'] as const).map((surface) => ['red', surface] as const),
      ]),
    ).toEqual([]);
  });

  it('keeps the text on a primary button at AA contrast with the accent', () => {
    expect(belowAa([['onAccent', 'accent']])).toEqual([]);
  });

  it('reads an unknown or missing stored theme as Fauve', () => {
    expect(themeById('dracula').name).toBe('Dracula');
    expect(themeById('solarized-light')).toBe(defaultTheme);
    expect(themeById(null)).toBe(defaultTheme);
  });
});
