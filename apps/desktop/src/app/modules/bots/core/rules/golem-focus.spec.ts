import { describe, expect, it } from 'vitest';
import type { BoardScope } from '@fauve/shared';
import type { Bot } from '@/modules/bots/core/models/bot.model';
import { focusSidebar, golemFocus } from '@/modules/bots/core/rules/golem-focus';
import {
  emptyFocus,
  focusOnScope,
  toggleFocusBoard,
} from '@/modules/bots/core/rules/project-focus';
import type { SidebarView } from '@/modules/bots/core/rules/sidebar-sections';

const board = (id: string, scope: BoardScope, golemIds: string[]) => ({ id, scope, golemIds });
const boards = [board('shop', 'personal', ['ada', 'bea']), board('crm', 'work', ['bea', 'cy'])];
const bot = (id: string) => ({ id, name: id }) as Bot;
const view: SidebarView = {
  pinned: [bot('cy'), bot('dee')],
  ungrouped: [bot('ada'), bot('eli')],
  sections: [{ name: 'Work', bots: [bot('bea')] }],
};
const ids = (bots: readonly Bot[] | null) => bots?.map((entry) => entry.id) ?? null;

describe('the golems under a focus', () => {
  it('keeps every list as it was with an empty focus', () => {
    expect(golemFocus(boards, emptyFocus)).toBeNull();
    expect(focusSidebar(view, golemFocus(boards, emptyFocus), null)).toEqual({
      ...view,
      generalists: null,
    });
  });

  it('shows every golem while the projects are not read', () => {
    expect(golemFocus(null, focusOnScope('work'))).toBeNull();
  });

  it('keeps the golems of the projects in focus, hand-picked or from a card', () => {
    const focused = focusSidebar(
      view,
      golemFocus(boards, toggleFocusBoard(emptyFocus, 'shop')),
      null,
    );
    expect(ids(focused.pinned)).toEqual([]);
    expect(ids(focused.ungrouped)).toEqual(['ada']);
    expect(focused.sections.map((section) => ids(section.bots))).toEqual([['bea']]);
  });

  it('lists the golems of no project as generalists, in the sidebar order', () => {
    const focused = focusSidebar(view, golemFocus(boards, focusOnScope('work')), null);
    expect(ids(focused.pinned)).toEqual(['cy']);
    expect(ids(focused.generalists)).toEqual(['dee', 'eli']);
  });

  it('keeps the generalists listed when no project is in scope', () => {
    const noWork = boards.filter((entry) => entry.scope === 'personal');
    const focused = focusSidebar(view, golemFocus(noWork, focusOnScope('work')), null);
    expect([...ids(focused.pinned)!, ...ids(focused.ungrouped)!]).toEqual([]);
    expect(focused.sections).toEqual([]);
    expect(ids(focused.generalists)).toEqual(['cy', 'dee', 'eli']);
  });

  it('keeps the open chat golem in its list when it leaves the focus', () => {
    const focused = focusSidebar(view, golemFocus(boards, focusOnScope('work')), 'ada');
    expect(ids(focused.ungrouped)).toEqual(['ada']);
    expect(ids(focused.generalists)).toEqual(['dee', 'eli']);
  });
});
