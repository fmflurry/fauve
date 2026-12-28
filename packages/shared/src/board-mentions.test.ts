import { describe, expect, it } from 'vitest';
import { cardMentions } from './board-mentions.js';

describe('card mentions', () => {
  it('reads a bare tag and a quoted tag, with spaces in either part', () => {
    expect(cardMentions('@card/Shop/Checkout page')).toEqual([
      { project: 'Shop', card: 'Checkout page', raw: '@card/Shop/Checkout page' },
    ]);
    expect(cardMentions('Look at @card/"My Shop"/"Checkout / page" now')).toEqual([
      { project: 'My Shop', card: 'Checkout / page', raw: '@card/"My Shop"/"Checkout / page"' },
    ]);
  });

  it('ends a tag at a line break or an explicit bar, and keeps each tag in order', () => {
    expect(cardMentions('@card/Shop/Auth API\nThen @card/Shop/Checkout| please')).toEqual([
      { project: 'Shop', card: 'Auth API', raw: '@card/Shop/Auth API' },
      { project: 'Shop', card: 'Checkout', raw: '@card/Shop/Checkout' },
    ]);
  });

  it('ignores a tag glued to a word and one with an empty part', () => {
    expect(cardMentions('mail@card/Shop/Auth')).toEqual([]);
    expect(cardMentions('@card//Auth')).toEqual([]);
    expect(cardMentions('@card/Shop/')).toEqual([]);
  });
});
