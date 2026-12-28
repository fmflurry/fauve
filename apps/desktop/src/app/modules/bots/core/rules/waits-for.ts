import { translate } from '@/core/i18n';
import { boardColumns, type BoardCard, type BoardColumn } from '@fauve/shared';
import { searchKey } from '@/modules/bots/core/rules/archive-search';
import { dependencyChoices } from '@/modules/bots/core/rules/board-view';

export type WaitedCard = {
  readonly id: string;
  readonly title: string;
  readonly column: BoardColumn | null;
  readonly state: 'open' | 'done' | 'archived' | 'missing';
};

export function waitedCards(
  dependsOn: readonly string[],
  cards: readonly BoardCard[],
  archived: readonly BoardCard[],
): readonly WaitedCard[] {
  const onBoard = new Map(cards.map((card) => [card.id, card]));
  const inArchive = new Map(archived.map((card) => [card.id, card]));
  return dependsOn.map((id) => {
    const card = onBoard.get(id);
    if (card !== undefined) {
      return {
        id,
        title: card.title,
        column: card.column,
        state: card.column === 'done' ? 'done' : 'open',
      };
    }
    const gone = inArchive.get(id);
    return gone === undefined
      ? { id, title: translate('A card no longer on the board'), column: null, state: 'missing' }
      : { id, title: gone.title, column: gone.column, state: 'archived' };
  });
}

export function waitChoices(cards: readonly BoardCard[], cardId: string): readonly BoardCard[] {
  return dependencyChoices(cards, cardId)
    .filter((card) => card.column !== 'done')
    .sort(
      (left, right) =>
        boardColumns.indexOf(left.column) - boardColumns.indexOf(right.column) ||
        left.position - right.position,
    );
}

export function filterWaitChoices(
  choices: readonly BoardCard[],
  query: string,
  columnLabel: (column: BoardColumn) => string,
): readonly BoardCard[] {
  const words = searchKey(query)
    .split(' ')
    .filter((word) => word.length > 0);
  if (words.length === 0) {
    return choices;
  }
  return choices.filter((card) => {
    const haystack = searchKey(`${card.title}\n${columnLabel(card.column)}`);
    return words.every((word) => haystack.includes(word));
  });
}

export function applyWaitPicks(
  current: readonly string[],
  offered: readonly string[],
  picked: readonly string[],
): readonly string[] {
  const offeredSet = new Set(offered);
  const pickedSet = new Set(picked);
  const kept = current.filter((id) => !offeredSet.has(id) || pickedSet.has(id));
  const keptSet = new Set(kept);
  const added = offered.filter((id) => pickedSet.has(id) && !keptSet.has(id));
  return [...kept, ...added];
}
