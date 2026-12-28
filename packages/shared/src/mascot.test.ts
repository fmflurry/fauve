import { describe, expect, it } from 'vitest';
import {
  felineKinds,
  felineLooks,
  glowColors,
  fauveFace,
  mascotAppearance,
  mascotColors,
  mossColors,
  paintSprout,
} from './mascot.js';
import { botAppearanceSchema, mascotShapes, sproutKinds } from './protocol.js';

describe('mascotAppearance', () => {
  it('retains the chosen feline through validation and rejects unknown species', () => {
    const base = { shape: 'round', moss: '#82a22f', sprout: 'leaf' };
    for (const species of felineKinds) {
      const preset = felineLooks[species];
      const saved = botAppearanceSchema.parse({
        ...base,
        species,
        color: preset.hue,
        eyes: preset.glow,
      });
      expect(mascotAppearance('cat', saved).species).toBe(species);
      expect(botAppearanceSchema.safeParse({ ...saved, species: 'unknown' }).success).toBe(false);
    }
  });

  it('keeps the same stone golem for one id', () => {
    const first = mascotAppearance('6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6');
    expect(mascotAppearance('6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6')).toEqual(first);
    expect(mascotShapes).toContain(first.shape);
    expect(mascotColors).toContain(first.color);
    expect(mossColors).toContain(first.moss);
    expect(glowColors).toContain(first.eyes);
    expect(sproutKinds).toContain(first.sprout);
    expect(first.face).toBe(fauveFace);
    expect(first.seed).toBeGreaterThan(0);
  });

  it('uses a saved look over the one derived from the id and keeps the seed', () => {
    const id = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';
    const saved = {
      shape: 'pebble',
      color: '#123456',
      moss: '#abcdef',
      eyes: '#5ee0c8',
      sprout: 'flower',
    } as const;
    expect(mascotAppearance(id, saved)).toEqual({
      ...saved,
      face: fauveFace,
      seed: mascotAppearance(id).seed,
    });
    expect(mascotAppearance(id, null)).toEqual(mascotAppearance(id));
  });

  it('gives two ids a different look', () => {
    const nimbus = mascotAppearance('6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6');
    const pebble = mascotAppearance('11111111-2222-4333-8444-555555555555');
    expect(nimbus.shape === pebble.shape && nimbus.color === pebble.color).toBe(false);
  });

  it('spreads many bots over every shape, glow, and sprout', () => {
    const looks = Array.from({ length: 200 }, (_, index) =>
      mascotAppearance(`00000000-0000-4000-8000-${String(index).padStart(12, '0')}`),
    );
    expect(new Set(looks.map((look) => look.shape)).size).toBe(mascotShapes.length);
    expect(new Set(looks.map((look) => look.eyes)).size).toBe(glowColors.length);
    expect(new Set(looks.map((look) => look.sprout)).size).toBe(sproutKinds.length);
  });
});

describe('paintSprout', () => {
  it('paints a sprout with the moss, the glow, or a literal color', () => {
    const id = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';
    const look = (sprout: 'clover' | 'crystal' | 'mushroom') =>
      mascotAppearance(id, {
        shape: 'round',
        color: '#111111',
        moss: '#222222',
        eyes: '#333333',
        sprout,
      });
    expect(paintSprout(look('clover'))).toContainEqual({
      kind: 'circle',
      cx: 31,
      cy: 4,
      r: 2.1,
      fill: '#222222',
    });
    expect(
      paintSprout(look('crystal')).every((part) => 'fill' in part && part.fill === '#333333'),
    ).toBe(true);
    expect(paintSprout(look('mushroom'))).toContainEqual(
      expect.objectContaining({ kind: 'path', fill: '#d9534f' }),
    );
  });
});
