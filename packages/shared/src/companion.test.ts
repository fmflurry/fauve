import { describe, expect, it } from 'vitest';
import {
  companionCrew,
  companionManners,
  companionRequestSchema,
  crewTemplates,
  parseCompanionAnswer,
} from './companion.js';
import { defaultSculpt, mascotAppearance } from './mascot.js';
import { companionMannerMaxLength, companionMannerSchema, parseBotAppearance } from './protocol.js';

const flat = {
  shape: 'round',
  color: '#b08a72',
  moss: '#6f9e3a',
  eyes: '#ff9a3c',
  sprout: 'leaf',
} as const;

describe('companion request', () => {
  it('needs only a name and a look: a new golem, its crew behind it', () => {
    expect(companionRequestSchema.parse({ name: ' Moss ', appearance: flat })).toEqual({
      name: 'Moss',
      appearance: flat,
      manner: null,
      botId: null,
      crew: true,
    });
  });

  it('refuses a manner too long to be one, and a key it does not know', () => {
    const request = { name: 'Moss', appearance: flat };
    const long = 'a'.repeat(companionMannerMaxLength + 1);
    expect(companionRequestSchema.safeParse({ ...request, manner: long }).success).toBe(false);
    expect(companionRequestSchema.safeParse({ ...request, admin: true }).success).toBe(false);
  });

  it('offers manners the gateway accepts', () => {
    expect(
      companionManners.every(({ text }) => companionMannerSchema.safeParse(text).success),
    ).toBe(true);
  });

  it('finds every specialist of the crew in the Marketplace', () => {
    expect(crewTemplates.map((template) => template.id).sort()).toEqual([...companionCrew].sort());
  });

  it('reads no answer out of something else', () => {
    expect(parseCompanionAnswer({ bot: {}, settings: {}, added: [] })).toBeNull();
    expect(parseCompanionAnswer(null)).toBeNull();
  });
});

describe('sculpted look', () => {
  it('is kept with the look, and a look without one stays as it was', () => {
    const sculpted = { ...flat, sculpt: { ...defaultSculpt, stone: 'obsidian' } } as const;
    expect(parseBotAppearance(sculpted)).toEqual({ success: true, data: sculpted });
    expect(parseBotAppearance(flat)).toEqual({ success: true, data: flat });
    expect(mascotAppearance('moss', sculpted).sculpt?.stone).toBe('obsidian');
  });

  it('refuses a stone nobody can carve', () => {
    expect(
      parseBotAppearance({ ...flat, sculpt: { ...defaultSculpt, stone: 'cheese' } }).success,
    ).toBe(false);
  });
});
