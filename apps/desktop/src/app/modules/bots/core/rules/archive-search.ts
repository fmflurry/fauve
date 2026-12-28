import type { BoardCard } from '@fauve/shared';

export function searchKey(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

export function filterArchive(
  cards: readonly BoardCard[],
  query: string,
  golemName: (golemId: string) => string | null,
): readonly BoardCard[] {
  const words = searchKey(query)
    .split(' ')
    .filter((word) => word.length > 0);
  if (words.length === 0) {
    return cards;
  }
  return cards.filter((card) => {
    const haystack = searchKey(
      [
        card.title,
        card.description,
        card.golemId === null ? '' : (golemName(card.golemId) ?? ''),
        card.priority,
        ...card.tags,
        card.lastRun?.result ?? '',
      ].join('\n'),
    );
    return words.every((word) => haystack.includes(word));
  });
}
