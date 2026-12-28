import type { BotAppearance } from './protocol.js';

export const felineKinds = [
  'guepard',
  'lynx',
  'panthere',
  'tigre',
  'lion',
  'once',
  'caracal',
  'puma',
  'fat-chaton',
] as const;
export type FelineKind = (typeof felineKinds)[number];

export const earKinds = ['round', 'pointed', 'small', 'tufted', 'plumed'] as const;
export const tailKinds = ['curved', 'bob', 'ringed', 'bushy', 'tassel'] as const;
export const coatKinds = [
  'plain',
  'spots',
  'stripes',
  'rosettes',
  'sunset',
  'dappled',
  'graphite',
  'gold',
  'mask',
] as const;
export const ruffKinds = ['smooth', 'tufts', 'fluffy', 'mane'] as const;

export type FelineTraits = {
  ears: (typeof earKinds)[number];
  tail: (typeof tailKinds)[number];
  coat: (typeof coatKinds)[number];
  ruff: (typeof ruffKinds)[number];
  accent: string;
};

export const felineLooks = {
  guepard: {
    name: 'Cheetah',
    hue: '#d88835',
    dark: '#62371f',
    paw: '#ffd187',
    glow: '#ffac37',
    tail: -1,
    eye: 1,
    lean: 0.119,
    seed: 1,
    traits: { ears: 'round', tail: 'ringed', coat: 'spots', ruff: 'smooth' },
    tempo: 1.16,
    stone: 'sandstone',
  },
  lynx: {
    name: 'Lynx',
    hue: '#d4b99e',
    dark: '#76523e',
    paw: '#f6ddc4',
    glow: '#ff9b2f',
    tail: 1,
    eye: 0,
    lean: -0.034,
    seed: 2,
    traits: { ears: 'tufted', tail: 'bob', coat: 'dappled', ruff: 'tufts' },
    tempo: 0.95,
    stone: 'granite',
  },
  panthere: {
    name: 'Black panther',
    hue: '#302e3a',
    dark: '#1d1a26',
    paw: '#555163',
    glow: '#41efea',
    tail: 1,
    eye: 0,
    lean: -0.075,
    seed: 3,
    traits: { ears: 'round', tail: 'curved', coat: 'graphite', ruff: 'smooth' },
    tempo: 0.82,
    stone: 'obsidian',
  },
  tigre: {
    name: 'Tiger',
    hue: '#e97424',
    dark: '#381e19',
    paw: '#ffedcf',
    glow: '#bff857',
    tail: -1,
    eye: 0,
    lean: 0.033,
    seed: 4,
    traits: { ears: 'round', tail: 'ringed', coat: 'stripes', ruff: 'fluffy' },
    tempo: 1.05,
    stone: 'sandstone',
  },
  lion: {
    name: 'Lion',
    hue: '#edaf53',
    dark: '#843917',
    paw: '#ffd697',
    glow: '#ffb228',
    tail: -1,
    eye: 0,
    lean: -0.02,
    seed: 5,
    traits: { ears: 'round', tail: 'tassel', coat: 'gold', ruff: 'mane' },
    tempo: 0.78,
    stone: 'sandstone',
  },
  once: {
    name: 'Snow leopard',
    hue: '#ccd6e2',
    dark: '#526078',
    paw: '#f7f8ff',
    glow: '#66baff',
    tail: 1,
    eye: 0,
    lean: -0.085,
    seed: 6,
    traits: { ears: 'small', tail: 'bushy', coat: 'rosettes', ruff: 'fluffy' },
    tempo: 0.9,
    stone: 'marble',
  },
  caracal: {
    name: 'Caracal',
    hue: '#bf6641',
    dark: '#342128',
    paw: '#ffe5c9',
    glow: '#ff7798',
    tail: 1,
    eye: 0,
    lean: -0.048,
    seed: 7,
    traits: { ears: 'plumed', tail: 'curved', coat: 'mask', ruff: 'smooth' },
    tempo: 1.08,
    stone: 'sandstone',
  },
  puma: {
    name: 'Puma',
    hue: '#bf9367',
    dark: '#523c32',
    paw: '#ffe0b6',
    glow: '#bb97ff',
    tail: -1,
    eye: 1,
    lean: 0.09,
    seed: 8,
    traits: { ears: 'round', tail: 'curved', coat: 'plain', ruff: 'smooth' },
    tempo: 0.92,
    stone: 'granite',
  },
  'fat-chaton': {
    name: 'Le Fat Chaton',
    hue: '#ff832b',
    dark: '#ac351d',
    paw: '#fff0cc',
    glow: '#ffb52e',
    tail: 1,
    eye: 1,
    lean: -0.035,
    seed: 9,
    traits: { ears: 'pointed', tail: 'ringed', coat: 'sunset', ruff: 'smooth' },
    tempo: 0.72,
    stone: 'sandstone',
  },
} as const;

export const botNameMaxLength = 80;
export const mascotShapes = ['round', 'tall', 'wide', 'chunky', 'peak', 'pebble'] as const;
export const sproutKinds = ['leaf', 'clover', 'mushroom', 'crystal', 'flower'] as const;

export type MascotShape = (typeof mascotShapes)[number];

export type SproutKind = (typeof sproutKinds)[number];

export const stoneKinds = ['granite', 'sandstone', 'basalt', 'marble', 'obsidian'] as const;
export const sigilKinds = [
  'spiral',
  'sun',
  'bolt',
  'leaf',
  'wave',
  'heart',
  'eye',
  'none',
] as const;
export const gazeKinds = ['round', 'bright', 'gentle', 'keen'] as const;
export const auraKinds = ['halo', 'embers', 'none'] as const;

export type StoneKind = (typeof stoneKinds)[number];
export type SigilKind = (typeof sigilKinds)[number];
export type GazeKind = (typeof gazeKinds)[number];
export type AuraKind = (typeof auraKinds)[number];

/** What only the sculpted golem shows. A flat look ignores it. */
export type Sculpt = {
  stone: StoneKind;
  sigil: SigilKind;
  gaze: GazeKind;
  aura: AuraKind;
};

export const defaultSculpt: Sculpt = {
  stone: 'granite',
  sigil: 'spiral',
  gaze: 'round',
  aura: 'halo',
};

// Older saved profiles only stored their species. Resolve missing traits from its preset.
export function felineTraits(look: Pick<BotAppearance, 'species' | 'traits'>): FelineTraits {
  const preset = felineLooks[look.species ?? 'lynx'];
  const overrides = look.traits;
  return {
    ears: overrides?.ears ?? preset.traits.ears,
    tail: overrides?.tail ?? preset.traits.tail,
    coat: overrides?.coat ?? preset.traits.coat,
    ruff: overrides?.ruff ?? preset.traits.ruff,
    accent: overrides?.accent ?? preset.paw,
  };
}

export function sameFeline(a: BotAppearance, b: BotAppearance): boolean {
  if (a.species !== b.species) return false;
  if (!a.species) return true;
  const left = felineTraits(a),
    right = felineTraits(b);
  return (
    left.ears === right.ears &&
    left.tail === right.tail &&
    left.ruff === right.ruff &&
    left.coat === right.coat &&
    left.accent === right.accent
  );
}

export function felineAppearance(species: FelineKind): BotAppearance {
  const preset = felineLooks[species];
  return {
    species,
    shape: species === 'fat-chaton' ? 'chunky' : 'round',
    moss: mossColors[0],
    sprout: 'leaf',
    color: preset.hue,
    eyes: preset.glow,
    sculpt: {
      ...defaultSculpt,
      sigil: species === 'fat-chaton' ? 'heart' : defaultSculpt.sigil,
      stone: preset.stone,
      gaze: preset.eye ? 'bright' : 'round',
    },
  };
}

export const mascotColors = [
  '#b08a72',
  '#9c8f86',
  '#c2a184',
  '#8a7d74',
  '#a77b5c',
  '#7f8a8c',
  '#b5a99a',
  '#94735f',
  '#8e8a7a',
] as const;

export const mossColors = ['#6f9e3a', '#4f8a3c', '#93bd55', '#3f7a40'] as const;

export const fauveAccent = '#ff9a3c';

export const glowColors = [
  fauveAccent,
  '#ffc94a',
  '#5ee0c8',
  '#7fb2ff',
  '#ff7eb6',
  '#b98cff',
] as const;

export const fauveFace = '#10151d';

export type MascotAppearance = {
  species?: FelineKind | undefined;
  traits?: BotAppearance['traits'];
  shape: MascotShape;
  color: string;
  moss: string;
  eyes: string;
  sprout: SproutKind;
  face: string;
  seed: number;
  sculpt?: Sculpt | undefined;
};

function pick<T>(items: readonly T[], value: number): T {
  const item = items[value % items.length];
  if (item === undefined) {
    throw new Error('empty palette');
  }
  return item;
}

export function mascotAppearance(id: string, saved: BotAppearance | null = null): MascotAppearance {
  let hash = 2166136261;
  for (let index = 0; index < id.length; index += 1) {
    hash ^= id.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  const value = hash >>> 0;
  if (saved !== null) {
    return { ...saved, face: fauveFace, seed: (value % 997) + 1 };
  }
  return {
    shape: pick(mascotShapes, value),
    color: pick(mascotColors, value >>> 3),
    moss: pick(mossColors, value >>> 7),
    eyes: pick(glowColors, value >>> 10),
    sprout: pick(sproutKinds, value >>> 13),
    face: fauveFace,
    seed: (value % 997) + 1,
  };
}

export const mascotBodies: Record<MascotShape, { path: string; top: number }> = {
  round: { path: '21,11 43,11 51,15 55,23 55,34 48,41 16,41 9,34 9,23 13,15', top: 11 },
  tall: { path: '19,9 45,9 51,15 51,37 46,43 18,43 13,37 13,15', top: 9 },
  wide: { path: '12,14 52,14 59,21 59,34 53,40 11,40 5,34 5,21', top: 14 },
  chunky: { path: '13,13 51,13 56,18 56,37 51,42 13,42 8,37 8,18', top: 13 },
  peak: { path: '29,9 35,9 51,16 54,23 54,35 46,42 18,42 10,35 10,23 13,16', top: 9 },
  pebble: { path: '19,15 45,15 51,18 55,30 52,37 45,40 19,40 12,37 9,30 13,18', top: 15 },
};

export const mascotParts = {
  chassis: 'M12 41H52V47H47V54H17V47H12ZM20 53H28V59H20ZM36 53H44V59H36Z',
  boots: 'M17 56H29V61H15V58ZM47 56H35V61H49V58Z',
  arm: 'M6 38H13L16 41V51L13 54H6L3 51V41Z',
  cuff: 'M4 47H15V50H4Z',
  plate: 'M18 40H46V50L42 54H22L18 50Z',
  bevel: 'M6 39H13L14 40.5H6V46H4V41Z',
  shade: 'M19 48H45V50L42 53H22ZM16 59H28V60.5H16ZM36 59H48V60.5H36Z',
  vents: 'M21 45H26V47H21ZM21 49H26V50H21ZM38 45H43V47H38ZM38 49H43V50H38Z',
  face: 'M20 19H44Q50 19 50 25V31Q50 37 44 37H20Q14 37 14 31V25Q14 19 20 19Z',
  glass: 'M16 30V25Q16 21 21 21H35L26 30ZM29 30L38 21H43L34 30Z',
  eyes: ['M25 25V31', 'M39 25V31'],
  mark: 'M32 44L36 48L32 52L28 48Z',
} as const;

/** `moss` and `eyes` take the look's color; any other value is a literal fill. */
export type SproutPaint = 'moss' | 'eyes' | `#${string}`;

export type SproutPart<Paint = SproutPaint> =
  | { kind: 'stem'; d: string }
  | { kind: 'path'; d: string; fill: Paint }
  | { kind: 'circle'; cx: number; cy: number; r: number; fill: Paint }
  | {
      kind: 'ellipse';
      cx: number;
      cy: number;
      rx: number;
      ry: number;
      rotate: number;
      fill: Paint;
    }
  | {
      kind: 'rect';
      x: number;
      y: number;
      width: number;
      height: number;
      rx: number;
      fill: Paint;
    }
  | { kind: 'polygon'; points: string; fill: Paint; opacity: number };

export const mossTuft = { cx: 29, cy: 13, rx: 7, ry: 2.6 } as const;

export const sproutParts: Record<SproutKind, readonly SproutPart[]> = {
  leaf: [
    { kind: 'stem', d: 'M31 12.5c.4-2.6 1.6-4.4 2.8-6' },
    { kind: 'ellipse', cx: 36.4, cy: 5.6, rx: 3.2, ry: 1.7, rotate: -28, fill: 'moss' },
    { kind: 'ellipse', cx: 31.6, cy: 6.8, rx: 2.6, ry: 1.4, rotate: 28, fill: 'moss' },
  ],
  clover: [
    { kind: 'stem', d: 'M31 12v-4' },
    { kind: 'circle', cx: 29.2, cy: 6.6, r: 2.1, fill: 'moss' },
    { kind: 'circle', cx: 32.8, cy: 6.6, r: 2.1, fill: 'moss' },
    { kind: 'circle', cx: 31, cy: 4, r: 2.1, fill: 'moss' },
  ],
  mushroom: [
    { kind: 'rect', x: 30, y: 7.5, width: 2.4, height: 5, rx: 1, fill: '#efe3cf' },
    { kind: 'path', d: 'M26.5 8.4a4.7 4 0 0 1 9.4 0z', fill: '#d9534f' },
    { kind: 'circle', cx: 29.6, cy: 6.4, r: 0.8, fill: '#fff4e6' },
    { kind: 'circle', cx: 32.6, cy: 5.8, r: 0.7, fill: '#fff4e6' },
  ],
  crystal: [
    { kind: 'polygon', points: '31,2 34,7 31,12 28,7', fill: 'eyes', opacity: 0.9 },
    { kind: 'polygon', points: '35.5,6 37.5,9 35.5,12 33.5,9', fill: 'eyes', opacity: 0.7 },
  ],
  flower: [
    { kind: 'stem', d: 'M31 12V7' },
    { kind: 'circle', cx: 31, cy: 3.4, r: 1.6, fill: 'eyes' },
    { kind: 'circle', cx: 33.4, cy: 5.2, r: 1.6, fill: 'eyes' },
    { kind: 'circle', cx: 28.6, cy: 5.2, r: 1.6, fill: 'eyes' },
    { kind: 'circle', cx: 31, cy: 7, r: 1.6, fill: 'eyes' },
    { kind: 'circle', cx: 31, cy: 5.2, r: 1.1, fill: '#fff4c2' },
  ],
};

/** The look's sprout with every fill resolved to a color. A stem has no fill: renderers stroke it with the moss. */
export function paintSprout(look: MascotAppearance): SproutPart<string>[] {
  const color = (paint: SproutPaint): string =>
    paint === 'moss' ? look.moss : paint === 'eyes' ? look.eyes : paint;
  return sproutParts[look.sprout].map((part) =>
    'fill' in part ? { ...part, fill: color(part.fill) } : part,
  );
}
