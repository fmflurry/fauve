import type { BoardSummary, SketchSummary } from '@fauve/shared';
import { describe, expect, it } from 'vitest';
import { tagListLabel, taggedChoices } from './tag-choices';

const at = '2026-11-26T10:00:00.000Z';

function board(id: string, name: string): BoardSummary {
  return {
    id,
    name,
    description: '',
    autoRun: false,
    defaultGolemId: null,
    scope: 'personal',
    color: null,
    manualGolemIds: [],
    golemIds: [],
    channelId: null,
    createdAt: at,
    updatedAt: at,
    counts: { backlog: 0, todo: 0, running: 0, review: 0, done: 0, failed: 0 },
    blockedCount: 0,
  };
}

function sketch(id: string, title: string): SketchSummary {
  return {
    id,
    title,
    boardId: null,
    boardName: null,
    cardId: null,
    cardTitle: null,
    screenshotId: null,
    mode: null,
    golemId: null,
    diagram: '',
    diagramStatus: null,
    diagramError: null,
    createdAt: at,
    updatedAt: at,
  };
}

const boards = [board('b1', 'Shop'), board('b2', 'Blog')];
const sketches = [sketch('s1', 'Checkout flow'), sketch('s2', 'Payment states')];

const labels = (query: string): string[] =>
  taggedChoices(boards, sketches, query).map((choice) => choice.label);

describe('taggedChoices', () => {
  it('offers every board and sketch after a bare @, named by kind', () => {
    expect(labels('')).toEqual([
      'Board: Shop',
      'Board: Blog',
      'Sketch: Checkout flow',
      'Sketch: Payment states',
    ]);
  });

  it('narrows to the boards, then to one, as the tag is typed', () => {
    expect(labels('b')).toEqual(['Board: Shop', 'Board: Blog']);
    expect(labels('board/')).toEqual(['Board: Shop', 'Board: Blog']);
    expect(labels('board/sh')).toEqual(['Board: Shop']);
    expect(labels('BOARD/BLOG')).toEqual(['Board: Blog']);
  });

  it('narrows to the sketches, then to one', () => {
    expect(labels('sk')).toEqual(['Sketch: Checkout flow', 'Sketch: Payment states']);
    expect(labels('sketch/pay')).toEqual(['Sketch: Payment states']);
    expect(labels('sketch/')).toEqual(['Sketch: Checkout flow', 'Sketch: Payment states']);
  });

  it('offers nothing for a name nobody has', () => {
    expect(labels('board/zzz')).toEqual([]);
    expect(labels('sketch/zzz')).toEqual([]);
  });

  it('keeps the list short', () => {
    const many = Array.from({ length: 9 }, (_, index) => board(`b${index}`, `Board ${index}`));
    expect(taggedChoices(many, sketches, 'board/')).toHaveLength(5);
    expect(taggedChoices(boards, sketches, 'sketch/')).toHaveLength(2);
  });

  it('names the tag each choice writes', () => {
    expect(taggedChoices(boards, sketches, 'board/sh')[0]).toMatchObject({ tag: '@board/Shop ' });
    expect(taggedChoices(boards, sketches, 'sketch/ch')[0]).toMatchObject({
      tag: '@sketch/Checkout flow ',
    });
  });
});

describe('tagListLabel', () => {
  it('names what the list offers, and only what it offers', () => {
    expect(tagListLabel(0, 0)).toBe('Golems to tag');
    expect(tagListLabel(2, 0)).toBe('Golems and boards to tag');
    expect(tagListLabel(0, 2)).toBe('Golems and sketches to tag');
    expect(tagListLabel(2, 2)).toBe('Golems, boards, and sketches to tag');
  });
});
