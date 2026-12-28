import {
  felineAppearance,
  felineTraits,
  felineLooks,
  sameFeline,
  defaultSculpt,
  type MascotAppearance,
  type SigilKind,
} from './mascot.js';

export type FelineLayer = { d: string; fill: string; transform: string; opacity: number };

const earShapes = {
  round: 'M11 24C-1 6 16 3 22 17Z',
  small: 'M14 21C6 8 18 7 22 17Z',
  pointed: 'M10 24L9 6Q10 3 23 16Z',
  tufted: 'M10 24L11 9L8 1L14 8L16 3L17 11L23 16Z',
  plumed: 'M10 24L9 13Q8 7 4 1Q13 4 16 11L22 16Z',
};
const markings = {
  plain: 'M12 32L19 36L24 40L14 38Z',
  gold: 'M9 29L15 31L23 40L13 39Z',
  spots:
    'M11 26a2 2 0 1 0 4 0a2 2 0 1 0-4 0M18 17a1.7 1.7 0 1 0 3.4 0a1.7 1.7 0 1 0-3.4 0M20 31l2 1 -2 6 -2 -1Z',
  stripes: 'M10 22L17 25L9 25ZM10 29L18 29L10 32ZM21 14L27 20L25 13Z',
  rosettes:
    'M12 24a2.8 2.8 0 1 0 .1 0M12 25.5a1.3 1.3 0 1 1-.1 0M22 15a2 2 0 1 0 .1 0M15 31a2 2 0 1 0 .1 0',
  graphite: 'M10 25a2.5 2.5 0 1 0 .1 0M17 17a1.8 1.8 0 1 0 .1 0M16 33a1.8 1.8 0 1 0 .1 0',
  mask: 'M12 17L21 23L20 19L13 14Z',
  dappled: 'M11 26L12 21L15 22L16 26L13 28ZM20 16L25 15L23 18Z',
  sunset: 'M10 24H16V26H10ZM10 29H16V31H10ZM25 14H28V19H25ZM30 13H32V21H30Z',
};
const crowns = {
  leaf: 'M32 14Q23 11 24 6Q31 6 32 12Q33 5 41 5Q39 12 32 14Z',
  flower: 'M32 14Q30 15 30 11C24 13 24 6 28 7C26 2 33 2 33 6C37 1 41 8 37 9Q41 14 32 14Z',
  clover: 'M31 15L30 11C22 14 23 4 29 7C27 1 37 1 34 7C41 4 42 13 33 11L33 15Z',
  mushroom: 'M29 15V10H24C24 1 40 1 40 10H35V15Z',
  crystal: 'M27 14L25 8L29 3L33 10L37 5L39 10L35 14Z',
};
// Simple filled silhouettes stay legible on a small avatar.
const emblems: Record<SigilKind, string> = {
  none: '',
  heart: 'M32 55L27 50Q26 45 32 48Q38 45 37 50Z',
  bolt: 'M33 44L27 51H31L30 56L37 49H33Z',
  spiral: 'M27 45H37V55H27V49H33V51H29V53H35V47H27Z',
  sun: 'M32 43L34 47L38 46L37 50L39 53L34 53L32 57L30 53H25L28 50L26 46L30 47Z',
  eye: 'M25 50Q32 42 39 50Q32 58 25 50ZM30 50A2 2 0 1 0 34 50A2 2 0 1 0 30 50Z',
  leaf: 'M27 55Q25 45 38 44Q39 55 31 54L35 48Z',
  wave: 'M26 48Q29 44 32 48T38 48V51Q35 55 32 51T26 51Z',
};
const bodies = {
  round: [1, 1, 1],
  chunky: [1.49, 1.08, 1.1],
  wide: [1.32, 0.93, 1.12],
  tall: [0.82, 1.35, 0.91],
  peak: [1.08, 1.16, 0.85],
  pebble: [0.79, 0.77, 1],
} as const;

/** Shared paths for the small portrait in the web and native clients. */
export function felinePortrait(
  look: MascotAppearance,
  mode: 'auto' | 'illustrated' = 'auto',
): FelineLayer[] | null {
  if (!look.species) return null;
  const preset = felineAppearance(look.species);
  const { gaze, sigil } = look.sculpt ?? defaultSculpt;
  if (
    mode === 'auto' &&
    sameFeline(look, preset) &&
    look.color === preset.color &&
    look.eyes === preset.eyes &&
    look.moss === preset.moss &&
    look.shape === preset.shape &&
    look.sprout === preset.sprout &&
    gaze === preset.sculpt?.gaze &&
    sigil === preset.sculpt?.sigil
  )
    return null;
  const traits = felineTraits(look);
  const [width, height, head] = bodies[look.shape];
  const layers: FelineLayer[] = [];
  const add = (d: string, fill: string, transform = '', opacity = 1) =>
    layers.push({ d, fill, transform, opacity });
  const body = `translate(32 59) scale(${width} ${height}) translate(-32 -59)`;
  const face = `translate(32 ${28 + (1 - height) * 13}) scale(${head} .95) translate(-32 -28)`;
  const { color, eyes } = look;
  const { accent } = traits;
  const tail =
    traits.tail === 'bob'
      ? 'M40 55Q59 58 54 46Q52 42 49 48L42 49Z'
      : traits.tail === 'bushy'
        ? 'M42 57Q64 62 63 42Q61 31 54 34Q48 37 54 44Q56 51 41 48Z'
        : 'M40 56C65 59 66 30 55 35Q52 37 56 41C61 49 48 52 41 50Z';
  add(tail, color);
  if (traits.tail === 'tassel') add('M54 31Q68 35 55 44Q49 41 54 31Z', look.face);
  if (traits.tail === 'ringed')
    add('M55 41L61 40V43H56ZM53 49L58 52L55 54L50 51Z', look.face, '', 0.7);
  add('M16 51C16 26 48 26 48 51Q48 61 32 60Q16 61 16 51Z', color, body);
  add('M16 51Q34 61 48 48Q50 60 32 60Q16 61 16 51Z', look.face, body, 0.23);
  add('M23 51C23 38 41 38 41 51C41 60 23 60 23 51Z', accent, body, 0.9);
  if (sigil !== 'none') add(emblems[sigil], eyes, body);
  for (const mirror of ['', ' translate(64 0) scale(-1 1)']) {
    add('M16 59Q16 50 24 53Q30 55 27 61Q17 64 16 59Z', accent, body + mirror);
    add(earShapes[traits.ears], traits.ears === 'plumed' ? look.face : color, face + mirror);
    add('M13 21L13 12L19 18Z', accent, face + mirror);
    if (traits.ruff === 'tufts') add('M12 23L2 25L8 29L2 34L14 41L21 38Z', color, face + mirror);
    if (traits.ruff === 'fluffy') add('M12 23L4 33L10 32L7 39L22 39Z', accent, face + mirror);
    if (traits.ruff === 'mane')
      add(
        'M32 12L22 7L16 13L7 15L8 22L4 27L9 33L7 39L21 45L32 44Z',
        felineLooks[look.species].dark,
        face + mirror,
      );
  }
  add('M10 28Q10 12 32 12Q54 12 54 28Q54 42 32 42Q10 42 10 28Z', color, face);
  add('M11 31Q32 44 53 31Q51 42 32 42Q13 42 11 31Z', look.face, face, 0.24);
  add('M16 28C16 16 48 16 48 28C48 40 16 40 16 28Z', look.face, face);
  for (const mirror of ['', ' translate(64 0) scale(-1 1)']) {
    add(
      markings[traits.coat],
      ['gold', 'plain', 'graphite'].includes(traits.coat) ? accent : look.face,
      face + mirror,
      0.62,
    );
    const eye = {
      bright: 'M20 28Q24 19 28 28L26 29Q24 24 22 29Z',
      round: 'M22 26Q24 21 26 26V29Q24 34 22 29Z',
      keen: 'M21 23L27 27V30Q21 30 21 23Z',
      gentle: 'M21 27Q25 30 28 27L27 30Q22 32 21 27Z',
    };
    add(eye[gaze], eyes, face + mirror);
  }
  add('M28 31Q30 34 32 31Q34 34 36 31Q35 36 32 33Q29 36 28 31Z', eyes, face);
  add(
    crowns[look.sprout],
    look.sprout === 'crystal' || look.sprout === 'flower' ? eyes : look.moss,
    face,
  );
  return layers;
}
