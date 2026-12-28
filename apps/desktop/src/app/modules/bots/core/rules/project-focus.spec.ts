import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it } from 'vitest';
import type { BoardScope } from '@fauve/shared';
import {
  ProjectFocusState,
  channelInFocus,
  emptyFocus,
  focusLabel,
  focusOnScope,
  focusedBoardIds,
  focusedBoards,
  isFocusEmpty,
  projectFocusKey,
  readFocus,
  toggleFocusBoard,
} from '@/modules/bots/core/rules/project-focus';

const board = (id: string, scope: BoardScope) => ({ id, scope, name: id.toUpperCase() });
const boards = [board('shop', 'personal'), board('crm', 'work'), board('blog', 'personal')];

describe('the project focus', () => {
  it('shows everything when empty', () => {
    expect(isFocusEmpty(emptyFocus)).toBe(true);
    expect(focusedBoards(boards, emptyFocus)).toEqual(boards);
    expect(focusedBoardIds(boards, emptyFocus)).toBeNull();
    expect(focusLabel(boards, emptyFocus)).toBe('All projects');
  });

  it('keeps the personal or the work projects with a quick filter', () => {
    expect(focusedBoards(boards, focusOnScope('work')).map((entry) => entry.id)).toEqual(['crm']);
    expect(focusedBoards(boards, focusOnScope('personal')).map((entry) => entry.id)).toEqual([
      'shop',
      'blog',
    ]);
    expect(focusLabel(boards, focusOnScope('work'))).toBe('Work');
    expect(focusLabel(boards, focusOnScope('personal'))).toBe('Personal');
  });

  it('keeps the picked projects, in the boards order', () => {
    const picked = toggleFocusBoard(toggleFocusBoard(emptyFocus, 'blog'), 'shop');
    expect(focusedBoards(boards, picked).map((entry) => entry.id)).toEqual(['shop', 'blog']);
    expect(focusLabel(boards, picked)).toBe('2 projects');
    expect(focusLabel(boards, toggleFocusBoard(picked, 'blog'))).toBe('SHOP');
    expect(isFocusEmpty(toggleFocusBoard(toggleFocusBoard(emptyFocus, 'x'), 'x'))).toBe(true);
  });

  it('narrows a pick by the quick filter', () => {
    const focus = { scope: 'work' as const, boardIds: ['shop', 'crm'] };
    expect(focusedBoards(boards, focus).map((entry) => entry.id)).toEqual(['crm']);
  });

  it('ignores a picked board since deleted', () => {
    const focus = { scope: 'all' as const, boardIds: ['gone'] };
    expect(focusedBoards(boards, focus)).toEqual(boards);
    expect(focusedBoardIds(boards, focus)).toEqual(new Set(['shop', 'crm', 'blog']));
  });

  it('filters the channels by their board', () => {
    const focused = focusedBoardIds(boards, focusOnScope('work'));
    expect(channelInFocus({ boardId: 'crm' }, focused)).toBe(true);
    expect(channelInFocus({ boardId: 'shop' }, focused)).toBe(false);
    expect(channelInFocus({ boardId: null }, focused)).toBe(false);
    expect(channelInFocus({ boardId: null }, null)).toBe(true);
  });

  it('reads back only a focus this app wrote', () => {
    expect(readFocus(null)).toEqual(emptyFocus);
    expect(readFocus('nope')).toEqual(emptyFocus);
    expect(readFocus('42')).toEqual(emptyFocus);
    expect(readFocus('{"scope":"team","boardIds":["a","a",3]}')).toEqual({
      scope: 'all',
      boardIds: ['a'],
    });
    expect(readFocus('{"scope":"work"}')).toEqual({ scope: 'work', boardIds: [] });
  });
});

describe('ProjectFocusState', () => {
  afterEach(() => {
    localStorage.removeItem(projectFocusKey);
    TestBed.resetTestingModule();
  });

  it('keeps the focus on this device', () => {
    localStorage.removeItem(projectFocusKey);
    const state = TestBed.inject(ProjectFocusState);
    expect(state.focus()).toEqual(emptyFocus);
    state.set({ scope: 'work', boardIds: ['crm'] });
    expect(JSON.parse(localStorage.getItem(projectFocusKey) ?? '{}')).toEqual({
      scope: 'work',
      boardIds: ['crm'],
    });
    TestBed.resetTestingModule();
    expect(TestBed.inject(ProjectFocusState).focus()).toEqual({ scope: 'work', boardIds: ['crm'] });
    TestBed.inject(ProjectFocusState).clear();
    expect(localStorage.getItem(projectFocusKey)).toBe(JSON.stringify(emptyFocus));
  });
});
