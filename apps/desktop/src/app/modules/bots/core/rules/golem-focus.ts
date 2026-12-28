import type { BoardSummary } from '@fauve/shared';
import type { Bot } from '@/modules/bots/core/models/bot.model';
import {
  focusedBoards,
  isFocusEmpty,
  type ProjectFocus,
} from '@/modules/bots/core/rules/project-focus';
import type { SidebarView } from '@/modules/bots/core/rules/sidebar-sections';

export type GolemFocus = {
  readonly inFocus: ReadonlySet<string>;
  readonly inProject: ReadonlySet<string>;
};

export type FocusedSidebarView = SidebarView & {
  readonly generalists: Bot[] | null;
};

export function golemFocus(
  boards: readonly Pick<BoardSummary, 'id' | 'scope' | 'golemIds'>[] | null,
  focus: ProjectFocus,
): GolemFocus | null {
  if (boards === null || isFocusEmpty(focus)) {
    return null;
  }
  const golemsOf = (list: readonly Pick<BoardSummary, 'golemIds'>[]) =>
    new Set(list.flatMap((board) => board.golemIds));
  return { inFocus: golemsOf(focusedBoards(boards, focus)), inProject: golemsOf(boards) };
}

export function focusSidebar(
  view: SidebarView,
  focus: GolemFocus | null,
  openGolemId: string | null,
): FocusedSidebarView {
  if (focus === null) {
    return { ...view, generalists: null };
  }
  const generalist = (bot: Bot) => !focus.inProject.has(bot.id);
  const keep = (bot: Bot) =>
    !generalist(bot) && (focus.inFocus.has(bot.id) || bot.id === openGolemId);
  return {
    pinned: view.pinned.filter(keep),
    ungrouped: view.ungrouped.filter(keep),
    sections: view.sections
      .map((section) => ({ name: section.name, bots: section.bots.filter(keep) }))
      .filter((section) => section.bots.length > 0),
    generalists: [
      ...view.pinned,
      ...view.ungrouped,
      ...view.sections.flatMap((section) => section.bots),
    ].filter(generalist),
  };
}
