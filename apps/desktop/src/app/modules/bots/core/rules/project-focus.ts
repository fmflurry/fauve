import { translate } from '@/core/i18n';
import { Injectable, signal } from '@angular/core';
import {
  boardScopes,
  type BoardScope,
  type BoardSummary,
  type ChannelSummary,
} from '@fauve/shared';

export type FocusScope = 'all' | BoardScope;

export type ProjectFocus = {
  readonly scope: FocusScope;
  readonly boardIds: readonly string[];
};

export const emptyFocus: ProjectFocus = { scope: 'all', boardIds: [] };

export const projectFocusKey = 'fauve.projectFocus';

const focusScopes: readonly FocusScope[] = ['all', ...boardScopes];

export function isFocusEmpty(focus: ProjectFocus): boolean {
  return focus.scope === 'all' && focus.boardIds.length === 0;
}

export function readFocus(raw: string | null): ProjectFocus {
  if (raw === null) {
    return emptyFocus;
  }
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null) {
      return emptyFocus;
    }
    const { scope, boardIds } = value as Record<string, unknown>;
    return {
      scope: focusScopes.includes(scope as FocusScope) ? (scope as FocusScope) : 'all',
      boardIds: Array.isArray(boardIds)
        ? [...new Set(boardIds.filter((id): id is string => typeof id === 'string'))].slice(0, 50)
        : [],
    };
  } catch {
    return emptyFocus;
  }
}

export function focusedBoards<T extends Pick<BoardSummary, 'id' | 'scope'>>(
  boards: readonly T[],
  focus: ProjectFocus,
): T[] {
  const inScope = boards.filter((board) => focus.scope === 'all' || board.scope === focus.scope);
  const known = focus.boardIds.filter((id) => boards.some((board) => board.id === id));
  return known.length === 0 ? inScope : inScope.filter((board) => known.includes(board.id));
}

export function focusedBoardIds(
  boards: readonly Pick<BoardSummary, 'id' | 'scope'>[],
  focus: ProjectFocus,
): ReadonlySet<string> | null {
  return isFocusEmpty(focus)
    ? null
    : new Set(focusedBoards(boards, focus).map((board) => board.id));
}

export function channelInFocus(
  channel: Pick<ChannelSummary, 'boardId'>,
  focused: ReadonlySet<string> | null,
): boolean {
  return focused === null || (channel.boardId !== null && focused.has(channel.boardId));
}

export function focusOnScope(scope: FocusScope): ProjectFocus {
  return { scope, boardIds: [] };
}

export function toggleFocusBoard(focus: ProjectFocus, boardId: string): ProjectFocus {
  return {
    ...focus,
    boardIds: focus.boardIds.includes(boardId)
      ? focus.boardIds.filter((id) => id !== boardId)
      : [...focus.boardIds, boardId],
  };
}

export function focusLabel(
  boards: readonly Pick<BoardSummary, 'id' | 'scope' | 'name'>[],
  focus: ProjectFocus,
): string {
  if (isFocusEmpty(focus)) {
    return translate('All projects');
  }
  const shown = focusedBoards(boards, focus);
  const known = focus.boardIds.some((id) => boards.some((board) => board.id === id));
  if (!known) {
    return focus.scope === 'work' ? translate('Work') : translate('Personal');
  }
  if (shown.length === 1) {
    return shown[0]?.name ?? translate('One project');
  }
  return `${shown.length} projects`;
}

@Injectable({ providedIn: 'root' })
export class ProjectFocusState {
  readonly focus = signal<ProjectFocus>(load());

  set(focus: ProjectFocus): void {
    this.focus.set(focus);
    try {
      localStorage.setItem(projectFocusKey, JSON.stringify(focus));
    } catch {
      // Kept for this session only.
    }
  }

  clear(): void {
    this.set(emptyFocus);
  }
}

function load(): ProjectFocus {
  try {
    return readFocus(localStorage.getItem(projectFocusKey));
  } catch {
    return emptyFocus;
  }
}
