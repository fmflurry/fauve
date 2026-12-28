import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  cardTagKey,
  ownerColumns,
  parseBoard,
  parseBoardSummary,
  parseCardTags,
  parseCreateCardRequest,
  parseMoveCardRequest,
  parseUpdateCardRequest,
} from './boards.js';
import { cardTagColor, cardTagColors, knownCardTag, knownCardTags } from './card-tags.js';

const at = '2026-12-20T10:00:00.000Z';
const olderSummary = {
  id: 'b1',
  name: 'Shop',
  description: '',
  autoRun: false,
  createdAt: at,
  updatedAt: at,
  counts: { backlog: 2, todo: 1, running: 0, review: 0, done: 0, failed: 0 },
};

describe('the Blocked column', () => {
  it('takes a card the owner moves there', () => {
    expect(ownerColumns).toContain('blocked');
    expect(parseMoveCardRequest({ column: 'blocked', position: 0 }).success).toBe(true);
  });

  it('is never where a new card opens', () => {
    expect(parseCreateCardRequest({ title: 'Domain', column: 'blocked' }).success).toBe(false);
  });

  it('fills in only the missing counts on a board from an older gateway', () => {
    expect(parseBoardSummary(olderSummary).data?.blockedCount).toBe(0);
    const { todo: _todo, ...short } = olderSummary.counts;
    expect(parseBoardSummary({ ...olderSummary, counts: short }).data?.counts).toEqual({
      ...short,
      todo: 0,
    });
  });
});

describe('a board list read by an app older than the Blocked column', () => {
  const olderColumns = ['backlog', 'todo', 'running', 'review', 'done', 'failed'] as const;
  const olderReader = z.object({ counts: z.record(z.enum(olderColumns), z.number().int().min(0)) });

  it('still opens, whether or not a card is blocked', () => {
    const sent = parseBoardSummary({ ...olderSummary, blockedCount: 2 }).data;
    expect(sent?.blockedCount).toBe(2);
    expect(olderReader.safeParse(sent).success).toBe(true);
  });
});

describe('the tags of a card', () => {
  it('trims them and refuses a fourth, an empty, a long, and a hidden one', () => {
    expect(parseCardTags([' ready ', 'v2 launch']).data).toEqual(['ready', 'v2 launch']);
    expect(parseCardTags([]).data).toEqual([]);
    expect(parseCardTags(['a', 'b', 'c', 'd']).success).toBe(false);
    expect(parseCardTags(['  ']).success).toBe(false);
    expect(parseCardTags(['\u200b']).success).toBe(false);
    expect(parseCardTags(['x'.repeat(24)]).success).toBe(true);
    expect(parseCardTags(['x'.repeat(25)]).success).toBe(false);
    expect(parseCardTags(['two\nlines']).success).toBe(false);
    expect(parseCardTags('ready').success).toBe(false);
  });

  it('refuses a tag that shows nothing', () => {
    const blanks = ['\u3164', '\u115f', '\uffa0', '\u2800', 'ready\u034f', '\ufffc'];
    const blankSigns = ['\u{16fe4}', '\u{1d159}', '\u{13441}', '\u{13442}'];
    for (const blank of [...blanks, ...blankSigns]) {
      expect(parseCardTags([blank]).success, JSON.stringify(blank)).toBe(false);
    }
  });

  it('refuses a tag with no letter under its marks, and a pile of marks on one letter', () => {
    for (const marks of ['\u0301', '\u0301'.repeat(24), '\u0301 \u0301', 'a \u0301']) {
      expect(parseCardTags([marks]).success, JSON.stringify(marks)).toBe(false);
    }
    expect(parseCardTags(['q' + '\u0323\u0324\u0325\u0326']).success).toBe(true);
    expect(parseCardTags(['q' + '\u0323\u0324\u0325\u0326\u0327']).success).toBe(false);
  });

  it('takes a keycap, and words whose letters carry several marks', () => {
    const hindi = '\u0939\u093f\u0928\u094d\u0926\u0940';
    const burmese = '\u101c\u103b\u103e\u102d\u102f\u1037\u101d\u103e\u1000\u103a';
    for (const tag of ['1\ufe0f\u20e3', hindi, burmese]) {
      expect(parseCardTags([tag]).success, JSON.stringify(tag)).toBe(true);
    }
  });

  it('cleans a tag typed with up to 200 characters', () => {
    expect(parseCardTags(['ready' + ' '.repeat(195)]).data).toEqual(['ready']);
    expect(parseCardTags(['ready' + ' '.repeat(196)]).success).toBe(false);
  });

  it('refuses a huge tag at once, before it composes its letters', () => {
    const huge = 'a' + '\u0301\u0327'.repeat(48 * 1024);
    const start = performance.now();
    expect(parseCardTags([huge]).success).toBe(false);
    cardTagKey(huge);
    expect(performance.now() - start).toBeLessThan(1000);
  }, 60_000);

  it('stores one form of a tag: composed letters, single spaces, plain emoji', () => {
    expect(parseCardTags(['e\u0301te\u0301', 'design  review', '\u2764\ufe0f']).data).toEqual([
      '\u00e9t\u00e9',
      'design review',
      '\u2764',
    ]);
    expect(parseCardTags(['e\u0301'.repeat(24)]).success).toBe(true);
    expect(cardTagKey('\u2764\ufe0f')).toBe(cardTagKey('\u2764'));
    expect(cardTagKey('e\ufe0f\u0301')).toBe(cardTagKey('\u00e9'));
  });

  it('refuses the same tag twice, whatever its case and spaces', () => {
    expect(cardTagKey(' Design  Review ')).toBe('design review');
    expect(parseCardTags(['Ready', 'ready']).success).toBe(false);
    expect(parseCardTags(['design review', 'Design  review']).success).toBe(false);
  });

  it('takes them on a new card and on an edit, where an empty list clears them', () => {
    expect(parseCreateCardRequest({ title: 'Auth', tags: ['idea'] }).data?.tags).toEqual(['idea']);
    expect(parseUpdateCardRequest({ tags: [] }).data).toEqual({ tags: [] });
    expect(parseUpdateCardRequest({ tags: ['a', 'A'] }).success).toBe(false);
  });

  it('reads a card from an older gateway as a card with no tag', () => {
    const older = parseBoard({
      ...olderSummary,
      context: '',
      cards: [
        {
          id: 'c1',
          boardId: 'b1',
          title: 'Auth',
          description: '',
          column: 'todo',
          priority: 'normal',
          golemId: null,
          dependsOn: [],
          position: 0,
          runCount: 0,
          lastRun: null,
          archivedAt: null,
          createdAt: at,
          updatedAt: at,
        },
      ],
    });
    expect(older.data?.cards[0]?.tags).toEqual([]);
  });
});

describe('the light of a tag', () => {
  it('is fixed for a known tag, whatever its case', () => {
    expect(knownCardTags.map((tag) => tag.name)).toEqual([
      'ready',
      'waiting',
      'frozen',
      'idea',
      'bug',
    ]);
    expect(knownCardTag('Frozen')?.name).toBe('frozen');
    expect(cardTagColor('FROZEN')).toBe(cardTagColor('frozen'));
    expect(knownCardTag('design')).toBeNull();
  });

  it('does not take a word every object answers to for a known tag', () => {
    for (const word of ['constructor', '__proto__', 'toString']) {
      expect(knownCardTag(word)).toBeNull();
      expect(cardTagColors).toContain(cardTagColor(word));
    }
  });

  it('is stable for any other tag, and never the light of a known one', () => {
    expect(cardTagColor('Design')).toBe(cardTagColor(' design '));
    expect(cardTagColors).toContain(cardTagColor('design'));
    const known: string[] = knownCardTags.map((tag) => tag.color);
    expect(cardTagColors.filter((color) => known.includes(color))).toEqual([]);
  });
});
