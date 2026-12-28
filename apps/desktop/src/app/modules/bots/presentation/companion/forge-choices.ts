import { translate } from '@/core/i18n';
import {
  auraKinds,
  defaultSculpt,
  felineAppearance,
  gazeKinds,
  glowColors,
  mascotColors,
  mascotShapes,
  mossColors,
  sigilKinds,
  sproutKinds,
  stoneKinds,
  type AuraKind,
  type BotAppearance,
  type GazeKind,
  type Sculpt,
  type StoneKind,
} from '@fauve/shared';
import type { ToneRange } from '@/modules/bots/core/rules/tones';

export type ForgeStep = 'body' | 'stone' | 'light' | 'soul' | 'presets';

export const forgeSteps: readonly {
  readonly id: ForgeStep;
  readonly label: string;
  /** What the step asks of an owner who makes a golem. */
  readonly asks: string;
}[] = [
  {
    id: 'body',
    get label() {
      return translate('Body');
    },
    get asks() {
      return translate('What shape is it?');
    },
  },
  {
    id: 'stone',
    get label() {
      return translate('Stone');
    },
    get asks() {
      return translate('What is it made of?');
    },
  },
  {
    id: 'light',
    get label() {
      return translate('Light');
    },
    get asks() {
      return translate('What shines inside?');
    },
  },
  {
    id: 'soul',
    get label() {
      return translate('Soul');
    },
    get asks() {
      return translate('Who is it?');
    },
  },
  {
    id: 'presets',
    get label() {
      return translate('Presets');
    },
    get asks() {
      return translate('Your presets');
    },
  },
];

export const forgeNames = [
  'Moss',
  'Pip',
  'Onyx',
  'Ember',
  'Juno',
  'Flint',
  'Basil',
  'Opal',
  'Tuff',
  'Quill',
  'Nova',
  'Bram',
] as const;

export type NamedColor = { readonly color: string; readonly name: string };

const named = (colors: readonly string[], names: readonly string[]): readonly NamedColor[] =>
  colors.map((color, index) => ({ color, name: names[index] ?? color }));

export const tints = named(mascotColors, [
  'Clay',
  'Ash',
  'Sand',
  'Flint',
  'Copper',
  'Slate',
  'Chalk',
  'Umber',
  'Lichen',
]);
export const mosses = named(mossColors, ['Meadow', 'Forest', 'Spring', 'Fern']);
export const lights = named(glowColors, ['Ember', 'Honey', 'Lagoon', 'Sky', 'Rose', 'Violet']);

export const tintRange: ToneRange = { saturation: 0.28, from: 0.3, to: 0.78 };
export const mossRange: ToneRange = { saturation: 0.46, from: 0.26, to: 0.66 };
export const lightRange: ToneRange = { saturation: 1, from: 0.56, to: 0.8 };

/** The same news, as each manner would tell it. */
export const mannerVoices: Readonly<Record<string, string>> = {
  get warm() {
    return translate('It is fixed, and you can breathe. I kept an eye on it for you.');
  },
  get direct() {
    return translate('Fixed. Merged. Next?');
  },
  get playful() {
    return translate('The bug hid well. I am better at hide and seek.');
  },
  get calm() {
    return translate('It is fixed. One risk remains: very old phones.');
  },
};

/** What turns around the golem, on a 48 by 48 picture. */
export const auraMarks: Record<AuraKind, { readonly path: string; readonly dots: string }> = {
  halo: { path: 'M6 27C6 20 42 12 42 20S6 35 6 27Z', dots: 'M37 15.5h.01' },
  embers: { path: '', dots: 'M14 33h.01M20 22h.01M25 36h.01M29 14h.01M33 27h.01M22 11h.01' },
  none: { path: 'M12 36L36 12', dots: '' },
};

/** Swatches for the stones: a hint of what the light does on them. */
export const stoneFaces: Record<StoneKind, string> = {
  granite: 'radial-gradient(circle at 32% 26%, #d3b7a4, #9a7a67 55%, #54443b)',
  sandstone:
    'repeating-linear-gradient(8deg, #0000 0 5px, #6b442533 5px 7px), radial-gradient(circle at 32% 26%, #efcf9f, #c39a68 55%, #6f5435)',
  basalt: 'radial-gradient(circle at 32% 26%, #7d7875, #464240 50%, #1d1b1b)',
  marble:
    'linear-gradient(118deg, #0000 46%, #8d847d66 48%, #0000 52%), radial-gradient(circle at 32% 26%, #ffffff, #e2d9d1 55%, #8d847d)',
  obsidian: 'radial-gradient(circle at 34% 22%, #e9e6ff 0 5%, #55505f 12%, #1b1920 45%, #08070a)',
};

/** Half a visor, from its middle: one eye. */
export const gazePaths: Record<GazeKind, string> = {
  round: 'M9 7.5V12.5',
  bright: 'M9 5V15',
  gentle: 'M6.5 12.5Q9 7 11.5 12.5',
  keen: 'M6 8L12 11',
};

/** The look a golem has before anyone shapes it: the one of the app icon. */
export function firstLook(): BotAppearance {
  return felineAppearance('lynx');
}

export function sculptOf(look: BotAppearance): Sculpt {
  return look.sculpt ?? defaultSculpt;
}

export function randomLook(random: () => number = Math.random): BotAppearance {
  const one = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)] as T;
  return {
    shape: one(mascotShapes),
    color: one(mascotColors),
    moss: one(mossColors),
    eyes: one(glowColors),
    sprout: one(sproutKinds),
    sculpt: {
      stone: one(stoneKinds),
      sigil: one(sigilKinds),
      gaze: one(gazeKinds),
      aura: one(auraKinds),
    },
  };
}
