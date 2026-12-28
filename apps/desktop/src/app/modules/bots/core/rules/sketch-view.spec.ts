import type { SketchSummary } from '@fauve/shared';
import { describe, expect, it } from 'vitest';
import { defaultSketchTitle, sketchFilters, sketchPlace, sketchesIn } from './sketch-view';

const at = '2026-11-26T10:00:00.000Z';

function sketch(id: string, patch: Partial<SketchSummary> = {}): SketchSummary {
  return {
    id,
    title: id,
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
    ...patch,
  };
}

const loose = sketch('Loose idea');
const onShop = sketch('Checkout flow', { boardId: 'shop', boardName: 'Shop' });
const onCard = sketch('Payment states', {
  boardId: 'shop',
  boardName: 'Shop',
  cardId: 'pay',
  cardTitle: 'Payment',
});
const onBlog = sketch('Layout', { boardId: 'blog', boardName: 'Blog' });
const all = [loose, onShop, onCard, onBlog];

describe('sketchPlace', () => {
  it('says where a sketch sits', () => {
    expect(sketchPlace(loose)).toBe('Not on a board');
    expect(sketchPlace(onShop)).toBe('Shop');
    expect(sketchPlace(onCard)).toBe('Shop › Payment');
  });
});

describe('sketchFilters', () => {
  it('offers every sketch, the ones on no board, then each board that has some', () => {
    expect(sketchFilters(all)).toEqual([
      { id: 'all', label: 'All sketches', count: 4 },
      { id: 'loose', label: 'Not on a board', count: 1 },
      { id: 'blog', label: 'Blog', count: 1 },
      { id: 'shop', label: 'Shop', count: 2 },
    ]);
  });

  it('offers only the two fixed filters with no sketch on a board', () => {
    expect(sketchFilters([loose]).map((filter) => filter.id)).toEqual(['all', 'loose']);
  });
});

describe('sketchesIn', () => {
  it('keeps the sketches of one filter', () => {
    expect(sketchesIn(all, 'all')).toEqual(all);
    expect(sketchesIn(all, 'loose')).toEqual([loose]);
    expect(sketchesIn(all, 'shop')).toEqual([onShop, onCard]);
    expect(sketchesIn(all, 'gone')).toEqual([]);
  });
});

describe('defaultSketchTitle', () => {
  it('names a new sketch by the day and the minute it starts', () => {
    expect(defaultSketchTitle(new Date(2026, 10, 26, 9, 5))).toBe('Sketch 26 Nov 09:05');
  });
});
