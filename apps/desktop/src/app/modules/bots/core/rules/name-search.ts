const atNameStart = 0;
const atWordStart = 1;
const insideWord = 2;

export function foldText(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

export function searchWords(query: string): readonly string[] {
  return foldText(query).split(/\s+/).filter(Boolean);
}

function wordPlace(name: string, word: string): number | null {
  if (name.startsWith(word)) {
    return atNameStart;
  }
  let at = name.indexOf(word);
  if (at === -1) {
    return null;
  }
  while (at !== -1) {
    if (!/[\p{L}\p{N}]/u.test(name.charAt(at - 1))) {
      return atWordStart;
    }
    at = name.indexOf(word, at + 1);
  }
  return insideWord;
}

export function nameMatch(text: string, query: string): number | null {
  return foldedNameMatch(foldText(text), searchWords(query));
}

export function foldedNameMatch(name: string, words: readonly string[]): number | null {
  let rank = 0;
  for (const word of words) {
    const place = wordPlace(name, word);
    if (place === null) {
      return null;
    }
    rank += place;
  }
  return rank;
}

export function matchesName(text: string, query: string): boolean {
  return nameMatch(text, query) !== null;
}

export function rankedByName<T>(
  items: readonly T[],
  query: string,
  textOf: (item: T) => string,
): T[] {
  const words = searchWords(query);
  if (words.length === 0) return [...items];
  return items
    .map((item, index) => ({ item, index, rank: foldedNameMatch(foldText(textOf(item)), words) }))
    .filter((entry): entry is { item: T; index: number; rank: number } => entry.rank !== null)
    .sort((left, right) => left.rank - right.rank || left.index - right.index)
    .map((entry) => entry.item);
}
