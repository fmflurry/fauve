import { cardTagColors, knownCardTags, mascotAppearance, type BoardColumn } from '@fauve/shared';
import { contrastRatio, mixHex } from '@/core/rules/color.rule';
import { themes } from '@/core/themes';
import {
  addTag,
  boardTags,
  calledTags,
  cardLight,
  hasTag,
  tagChoices,
  tagLight,
  tagLook,
  tagsFull,
  withoutTag,
} from '@/modules/bots/core/rules/card-tags';

const known = knownCardTags.map(({ name }) => name);

describe('how a tag looks', () => {
  it('gives each known tag its own light, its own sigil, and a meaning', () => {
    const looks = known.map(tagLook);
    expect(new Set(looks.map((look) => look.color)).size).toBe(known.length);
    expect(new Set(looks.map((look) => look.sigil)).size).toBe(known.length);
    expect(looks.every((look) => (look.meaning ?? '') !== '')).toBe(true);
  });

  it('keeps the look of a tag whatever its case, and the spelling of the owner', () => {
    expect(tagLook('Frozen')).toEqual({ ...tagLook('frozen'), label: 'Frozen' });
    expect(tagLook('Design').color).toBe(tagLook('design').color);
  });

  it('draws a tag of the owner with the stone of a golem, and gives it no meaning', () => {
    const look = tagLook('design');
    expect(look.meaning).toBeNull();
    expect(known.map((name) => tagLook(name).sigil)).not.toContain(look.sigil);
    expect(tagLook('phone').sigil).toBe(look.sigil);
  });

  it('draws that stone too for a word every object answers to', () => {
    for (const word of ['constructor', '__proto__', 'hasOwnProperty']) {
      expect(tagLook(word)).toMatchObject({ sigil: tagLook('design').sigil, meaning: null });
    }
  });
});

/**
 * The shares are the ones in the styles of the sigil and of the stone, with the light there is at
 * the place of the words: a title is at the top or just under a tag, a mark on the face or the foot.
 */
describe('what is written on a stone', () => {
  const lights = [...knownCardTags.map(({ color }) => color), ...cardTagColors];
  const golems = Array.from({ length: 60 }, (_, index) => mascotAppearance(`golem ${index}`));
  const stones = [...new Set(golems.map((golem) => golem.color))];
  const eyes = [...new Set(golems.map((golem) => golem.eyes))];

  const tooLow = (words: Readonly<Record<string, string>>, faces: readonly string[]): string[] =>
    Object.entries(words).flatMap(([word, color]) =>
      faces
        .filter((face) => contrastRatio(color, face) < 4.5)
        .map((face) => `${word} ${color} on ${face}: ${contrastRatio(color, face).toFixed(2)}`),
    );

  it.each(themes.map(({ id, colors }) => [id, colors] as const))(
    'has AA contrast in %s',
    (_id, { bg, bgRaised, text, muted, warn, red, accent }) => {
      const ink = mixHex(text, '#ffffff', 0.7);
      const quiet = mixHex(muted, ink, 0.3);
      const marks = {
        quiet,
        warn: mixHex(warn, ink, 0.7),
        urgent: mixHex(red, ink, 0.38),
        link: mixHex(accent, ink, 0.42),
      };
      const top = (face: string): string => mixHex(face, '#ffffff', 0.93);
      const foot = (face: string): string => mixHex(face, '#000000', 0.9);

      const rock = mixHex(bgRaised, bg, 0.6);
      const free = stones.map((stone) => mixHex(stone, rock, 0.15));
      const sunk = stones.map((stone) => mixHex(stone, bg, 0.09));
      const laid = stones.map((stone) => mixHex(stone, bg, 0.07));
      expect(tooLow({ title: ink }, [...free, ...sunk].map(top))).toEqual([]);
      const tagged = [...free, ...sunk].flatMap((face) =>
        lights.map((light) => mixHex(light, face, 0.12)),
      );
      expect(tooLow({ title: ink }, tagged)).toEqual([]);
      expect(tooLow(marks, [...free, ...sunk, ...laid])).toEqual([]);

      const toReview = free.map((face) => mixHex(warn, foot(face), 0.12));
      expect(tooLow(marks, toReview)).toEqual([]);
      const broken = free.map((face) => mixHex(red, face, 0.06));
      expect(tooLow({ failed: mixHex(red, ink, 0.45) }, broken)).toEqual([]);
      for (const eye of eyes) {
        const working = free.map((face) => mixHex(eye, foot(face), 0.11));
        const said = { quiet: mixHex(muted, ink, 0.15), running: mixHex(eye, ink, 0.4) };
        expect(tooLow({ ...marks, ...said }, working)).toEqual([]);
      }

      const ice = tagLook('frozen').color;
      const dull = mixHex(muted, ink, 0.6);
      const cold = mixHex(ice, mixHex(bgRaised, bg, 0.3), 0.05);
      const frozen = { ...marks, quiet: dull, title: mixHex(ice, dull, 0.18) };
      expect(tooLow(frozen, [top(cold)])).toEqual([]);

      const slot = mixHex(bg, '#000000', 0.42);
      const names = Object.fromEntries(lights.map((light) => [light, mixHex(light, text, 0.72)]));
      expect(tooLow({ ...names, out: mixHex(muted, text, 0.72) }, [slot])).toEqual([]);
    },
  );
});

describe('the tags of a board', () => {
  it('counts the cards of each tag, the known ones first and in their order', () => {
    expect(
      boardTags([
        { tags: ['phone', 'frozen'] },
        { tags: ['Ready'] },
        { tags: ['ready', 'design'] },
        { tags: [] },
      ]),
    ).toEqual([
      { tag: 'Ready', cards: 2 },
      { tag: 'frozen', cards: 1 },
      { tag: 'design', cards: 1 },
      { tag: 'phone', cards: 1 },
    ]);
  });

  it('offers the known tags, then the ones of the board and of the card, each one once', () => {
    expect(tagChoices(['Mine', 'READY'], ['design', 'Idea'])).toEqual([...known, 'design', 'Mine']);
  });
});

describe('finding a tag by what is typed', () => {
  const choices = [...known, 'design system', 'design', 'read later'];

  it('gives every choice until something is typed', () => {
    expect(calledTags(choices, '  ')).toEqual(choices);
  });

  it('puts the names first, then a new tag, then the tags that only mean it', () => {
    expect(calledTags(choices, 'read')).toEqual(['ready', 'read later', 'read']);
    expect(calledTags(choices, 'not')).toEqual(['not', 'frozen', 'idea']);
    expect(calledTags(choices, ' Phone ')).toEqual(['Phone']);
  });

  it('puts the exact name first, and makes no second tag of it', () => {
    expect(calledTags(choices, 'DESIGN')).toEqual(['design', 'design system']);
  });
});

describe('tagging a card', () => {
  it('adds a tag, trimmed, in the spelling the board already uses', () => {
    expect(addTag(['idea'], '  Design ', ['design'])).toEqual({
      tags: ['idea', 'design'],
      problem: null,
    });
    expect(addTag([], ' Phone ')).toEqual({ tags: ['Phone'], problem: null });
  });

  it('says why it refuses a tag', () => {
    expect(addTag([], '   ').problem).toBe('Write a name for the tag.');
    expect(addTag(['Ready'], 'ready').problem).toBe('This card already has that tag.');
    expect(addTag(['a', 'b', 'c'], 'd').problem).toBe('A card holds 3 tags at most.');
    const unreadable = 'A tag is 1 to 24 visible characters, with at most 4 accents on a letter.';
    expect(addTag([], 'x'.repeat(25)).problem).toBe(unreadable);
    expect(addTag([], 'q' + '\u0323'.repeat(5)).problem).toBe(unreadable);
  });

  it('finds and takes off a tag whatever its case', () => {
    expect(hasTag(['Ready'], 'ready')).toBe(true);
    expect(withoutTag(['Ready', 'idea'], 'READY')).toEqual(['idea']);
    expect([tagsFull(['a', 'b']), tagsFull(['a', 'b', 'c'])]).toEqual([false, true]);
  });
});

describe('the light of a card', () => {
  const light = (column: BoardColumn, tags: string[] = ['ready']) => cardLight({ column, tags });

  it('comes from the tag only while the card is at rest', () => {
    expect([light('backlog'), light('blocked'), light('todo')]).toEqual(['tag', 'tag', 'tag']);
    expect([light('running'), light('review'), light('failed')]).toEqual([
      'golem',
      'review',
      'failed',
    ]);
  });

  it('is ice on a card at rest with the tag frozen, wherever the tag stands', () => {
    expect(light('backlog', ['ready', 'Frozen'])).toBe('frozen');
    expect(light('blocked', ['frozen'])).toBe('frozen');
    expect([light('running', ['frozen']), light('done', ['frozen'])]).toEqual(['golem', 'none']);
  });

  it('has the color of the first tag, or of ice, and none that comes from the work', () => {
    const color = (column: BoardColumn, ...tags: string[]) => tagLight({ column, tags });
    expect(color('todo', 'idea', 'ready')).toBe(tagLook('idea').color);
    expect(color('backlog', 'ready', 'frozen')).toBe(tagLook('frozen').color);
    expect([color('running', 'ready'), color('done', 'ready'), color('todo')]).toEqual([
      null,
      null,
      null,
    ]);
  });

  it('is out on a done card, and on a card at rest with no tag', () => {
    expect([light('done'), light('todo', [])]).toEqual(['none', 'none']);
  });
});
