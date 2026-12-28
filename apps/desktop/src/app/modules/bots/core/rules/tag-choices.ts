import { translate } from '@/core/i18n';
import {
  boardTag,
  boardTagName,
  sketchTag,
  sketchTagName,
  type BoardSummary,
  type SketchSummary,
} from '@fauve/shared';

export type TagListChoice =
  | {
      readonly kind: 'board';
      readonly id: string;
      readonly name: string;
      readonly label: string;
      readonly tag: string;
    }
  | {
      readonly kind: 'sketch';
      readonly id: string;
      readonly title: string;
      readonly label: string;
      readonly tag: string;
    };

const boardsMax = 5;
const sketchesMax = 5;

export function taggedChoices(
  boards: readonly BoardSummary[],
  sketches: readonly SketchSummary[],
  query: string,
): TagListChoice[] {
  const typed = query.toLowerCase();
  const boardsNamed = boards
    .map((board) => ({
      kind: 'board' as const,
      id: board.id,
      name: board.name,
      label: translate('Board: {0}', board.name),
      tag: `${boardTag(board.name)} `,
    }))
    .filter((choice) => boardTagName(choice.name).toLowerCase().startsWith(typed))
    .slice(0, boardsMax);
  const sketchesNamed = sketches
    .map((sketch) => ({
      kind: 'sketch' as const,
      id: sketch.id,
      title: sketch.title,
      label: translate('Sketch: {0}', sketch.title),
      tag: `${sketchTag(sketch.title)} `,
    }))
    .filter((choice) => sketchTagName(choice.title).toLowerCase().startsWith(typed))
    .slice(0, sketchesMax);
  const choices: TagListChoice[] = [...boardsNamed, ...sketchesNamed];
  return choices;
}

export function tagListLabel(boards: number, sketches: number): string {
  if (boards > 0 && sketches > 0) {
    return translate('Agents, boards, and sketches to tag');
  }
  if (boards > 0) {
    return translate('Agents and boards to tag');
  }
  return sketches > 0 ? translate('Agents and sketches to tag') : translate('Agents to tag');
}
