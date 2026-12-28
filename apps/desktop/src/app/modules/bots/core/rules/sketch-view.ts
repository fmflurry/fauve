import { translate } from '@/core/i18n';
import type { SketchSummary } from '@fauve/shared';

export type SketchView = 'sketch' | 'diagram';

export type SketchFilter = {
  readonly id: string;
  readonly label: string;
  readonly count: number;
};

export const allSketches = 'all';
export const looseSketches = 'loose';

const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function sketchPlace(sketch: SketchSummary): string {
  if (sketch.boardName === null) {
    return translate('Not on a board');
  }
  return sketch.cardTitle === null ? sketch.boardName : `${sketch.boardName} › ${sketch.cardTitle}`;
}

export function sketchFilters(sketches: readonly SketchSummary[]): SketchFilter[] {
  const boards = new Map<string, SketchFilter>();
  for (const sketch of sketches) {
    if (sketch.boardId === null) {
      continue;
    }
    const known = boards.get(sketch.boardId);
    boards.set(sketch.boardId, {
      id: sketch.boardId,
      label: sketch.boardName ?? translate('Board'),
      count: (known?.count ?? 0) + 1,
    });
  }
  return [
    { id: allSketches, label: translate('All sketches'), count: sketches.length },
    {
      id: looseSketches,
      label: translate('Not on a board'),
      count: sketches.filter((sketch) => sketch.boardId === null).length,
    },
    ...[...boards.values()].sort((left, right) => left.label.localeCompare(right.label)),
  ];
}

export function sketchesIn(sketches: readonly SketchSummary[], filter: string): SketchSummary[] {
  if (filter === allSketches) {
    return [...sketches];
  }
  return sketches.filter((sketch) =>
    filter === looseSketches ? sketch.boardId === null : sketch.boardId === filter,
  );
}

export function defaultSketchTitle(now: Date): string {
  const two = (value: number): string => value.toString().padStart(2, '0');
  return `Sketch ${now.getDate()} ${months[now.getMonth()]} ${two(now.getHours())}:${two(now.getMinutes())}`;
}
