import { mascotAppearance } from '@fauve/shared';
import { chipBotsOf, sameChipBots } from '@/modules/bots/core/rules/chip-bots';

const look = mascotAppearance('b1', null);
const bot = { id: 'b1', name: 'Writer', appearance: look, mood: 'sunny' };

describe('chip bots', () => {
  it('keeps only what a chip draws, in the list order', () => {
    expect(chipBotsOf([bot, { id: 'b2', name: 'Tester', appearance: null }])).toEqual([
      { id: 'b1', name: 'Writer', appearance: look },
      { id: 'b2', name: 'Tester', appearance: null },
    ]);
  });

  it('is the same list while no id, name, or look changes', () => {
    const chips = chipBotsOf([bot]);
    const busy = { ...bot, mood: 'busy' };
    expect(sameChipBots(chips, chipBotsOf([busy]))).toBe(true);
    expect(sameChipBots(chips, chipBotsOf([{ ...bot, appearance: { ...look } }]))).toBe(true);
    expect(sameChipBots(chips, chipBotsOf([{ ...bot, name: 'Writer 2' }]))).toBe(false);
    expect(sameChipBots(chips, chipBotsOf([{ ...bot, id: 'b3' }]))).toBe(false);
    expect(
      sameChipBots(chips, chipBotsOf([{ ...bot, appearance: { ...look, eyes: '#000' } }])),
    ).toBe(false);
    expect(sameChipBots(chips, [])).toBe(false);
  });
});
