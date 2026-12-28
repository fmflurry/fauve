import { describe, expect, it } from 'vitest';
import {
  maxScrollHeight,
  pagesFor,
  pagesToDrop,
  rowAt,
  rowTop,
  sessionWindow,
  type WindowInput,
} from '@/modules/bots/core/rules/session-window';

const base: WindowInput = {
  scrollTop: 0,
  viewport: 500,
  rowHeight: 50,
  total: 1000,
  open: null,
  detail: 0,
  overscan: 2,
};

describe('the windowed session list (ADR 0262)', () => {
  it('draws only the rows in view, and a few around them', () => {
    expect(sessionWindow(base)).toEqual({ first: 0, last: 13, top: 0, height: 50_000 });
    expect(sessionWindow({ ...base, scrollTop: 1_025 })).toEqual({
      first: 18,
      last: 33,
      top: 900,
      height: 50_000,
    });
    expect(sessionWindow({ ...base, total: 0 })).toEqual({ first: 0, last: 0, top: 0, height: 0 });
    expect(sessionWindow({ ...base, total: 3 }).last).toBe(3);
  });

  it('makes room for the one open row', () => {
    const open = { ...base, open: 4, detail: 120 };
    expect(rowTop(4, open)).toBe(200);
    expect(rowTop(5, open)).toBe(370);
    expect(rowAt(260, open)).toBe(4);
    expect(rowAt(300, open)).toBe(4);
    expect(rowAt(371, open)).toBe(5);
    expect(sessionWindow(open).height).toBe(50_120);
    expect(sessionWindow({ ...open, scrollTop: 1_000 })).toMatchObject({ first: 15, top: 870 });
  });

  it('scales a million rows into a scrollbar a browser can lay out', () => {
    const million = { ...base, total: 1_000_000 };
    const top = sessionWindow(million);
    expect(top.height).toBe(maxScrollHeight);
    const bottom = sessionWindow({ ...million, scrollTop: maxScrollHeight - 500 });
    expect(bottom.last).toBe(1_000_000);
    expect(bottom.first).toBeGreaterThan(999_980);
    const middle = sessionWindow({ ...million, scrollTop: 4_000_000 });
    expect(middle.first).toBeGreaterThan(499_000);
    expect(middle.first).toBeLessThan(501_000);
    expect(middle.top).toBeGreaterThan(4_000_000 - 3 * 50);
    expect(middle.top).toBeLessThanOrEqual(4_000_000);
  });

  it('asks for the pages in view and drops the furthest ones', () => {
    expect(pagesFor(0, 0)).toEqual([]);
    expect(pagesFor(190, 230)).toEqual([0, 1]);
    expect(pagesFor(400, 420)).toEqual([2]);
    expect(pagesToDrop([0, 1, 2, 3, 50], 2, 3)).toEqual([50, 0]);
    expect(pagesToDrop([1, 2], 2, 3)).toEqual([]);
  });
});
