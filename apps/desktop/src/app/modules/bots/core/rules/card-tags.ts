import { translate } from '@/core/i18n';
import {
  cardTagColor,
  cardTagKey,
  cardTagShape,
  cardTagsMax,
  knownCardTag,
  knownCardTags,
  parseCardTags,
  type BoardCard,
  type BoardColumn,
} from '@fauve/shared';
import { matchesName, rankedByName } from '@/modules/bots/core/rules/name-search';

type Lit = { readonly column: BoardColumn; readonly tags: readonly string[] };

export type TagLook = {
  readonly key: string;
  readonly label: string;
  readonly color: string;
  /** Drawn in a 24 by 24 box, so a tag never tells itself by its color alone. */
  readonly sigil: string;
  readonly meaning: string | null;
};

export type BoardTag = { readonly tag: string; readonly cards: number };

const sigils: ReadonlyMap<string, string> = new Map([
  ['ready', 'M8 5l11 7-11 7z'],
  [
    'waiting',
    'M6.5 3.5h11M6.5 20.5h11M8 3.5c0 4.5 4 5 4 8.5s-4 4-4 8.5M16 3.5c0 4.5-4 5-4 8.5s4 4 4 8.5',
  ],
  [
    'frozen',
    'M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9M9.5 4.5L12 7l2.5-2.5M9.5 19.5L12 17l2.5 2.5',
  ],
  ['idea', 'M12 3c.9 5.4 3.6 8.1 9 9-5.4.9-8.1 3.6-9 9-.9-5.4-3.6-8.1-9-9 5.4-.9 8.1-3.6 9-9z'],
  [
    'bug',
    'M8 10h8v5a4 4 0 0 1-8 0zM9.5 10V8.5a2.5 2.5 0 0 1 5 0V10M8 12L4 9.5M16 12l4-2.5M8 16l-4 2.5M16 16l4 2.5',
  ],
]);
/** The stone on the chest of a golem, for a tag of the owner's own. */
const ownSigil = 'M12 4l7 8-7 8-7-8z';

export function tagLook(tag: string): TagLook {
  const key = cardTagKey(tag);
  return {
    key,
    label: tag,
    color: cardTagColor(tag),
    sigil: sigils.get(key) ?? ownSigil,
    meaning: knownCardTag(tag)?.meaning ?? null,
  };
}

export function hasTag(tags: readonly string[], tag: string): boolean {
  const key = cardTagKey(tag);
  return tags.some((entry) => cardTagKey(entry) === key);
}

/** The tags on these cards: the known ones in their order, then the others by name. */
export function boardTags(cards: readonly Pick<BoardCard, 'tags'>[]): BoardTag[] {
  const found = new Map<string, BoardTag>();
  for (const tag of cards.flatMap((card) => card.tags)) {
    const key = cardTagKey(tag);
    const seen = found.get(key);
    found.set(key, { tag: seen?.tag ?? tag, cards: (seen?.cards ?? 0) + 1 });
  }
  return [...found]
    .sort(([left], [right]) => rank(left) - rank(right) || left.localeCompare(right))
    .map(([, entry]) => entry);
}

function rank(key: string): number {
  const at = knownCardTags.findIndex((tag) => tag.name === key);
  return at === -1 ? knownCardTags.length : at;
}

/** What the owner can press: the known tags, the ones of this board, and the ones of the card. */
export function tagChoices(tags: readonly string[], onBoard: readonly string[]): string[] {
  const choices: string[] = [];
  for (const tag of [...knownCardTags.map(({ name }) => name), ...onBoard, ...tags]) {
    if (!hasTag(choices, tag)) {
      choices.push(tag);
    }
  }
  return choices;
}

/** The choices the typed words call: by name, then the typed one if it is new, then by meaning. */
export function calledTags(choices: readonly string[], typed: string): string[] {
  const name = typed.trim();
  if (name === '') {
    return [...choices];
  }
  const key = cardTagKey(name);
  const exact = choices.filter((tag) => cardTagKey(tag) === key);
  const others = choices.filter((tag) => cardTagKey(tag) !== key);
  const named = rankedByName(others, name, (tag) => tag);
  return [
    ...exact,
    ...named,
    ...(exact.length === 0 ? [name] : []),
    ...others.filter(
      (tag) => !named.includes(tag) && matchesName(knownCardTag(tag)?.meaning ?? '', name),
    ),
  ];
}

export function withoutTag(tags: readonly string[], tag: string): string[] {
  const key = cardTagKey(tag);
  return tags.filter((entry) => cardTagKey(entry) !== key);
}

export function tagsFull(tags: readonly string[]): boolean {
  return tags.length >= cardTagsMax;
}

export type TagAdd =
  | { readonly tags: readonly string[]; readonly problem: null }
  | { readonly tags: null; readonly problem: string };

/** Adds what the owner typed, in the spelling the board already uses for it. */
export function addTag(
  tags: readonly string[],
  typed: string,
  choices: readonly string[] = [],
): TagAdd {
  const key = cardTagKey(typed);
  const refused = (problem: string): TagAdd => ({ tags: null, problem });
  if (key === '') {
    return refused(translate('Write a name for the tag.'));
  }
  if (hasTag(tags, typed)) {
    return refused(translate('This card already has that tag.'));
  }
  if (tagsFull(tags)) {
    return refused(translate('A card holds {0} tags at most.', cardTagsMax));
  }
  const tag = choices.find((entry) => cardTagKey(entry) === key) ?? typed;
  const next = parseCardTags([...tags, tag]);
  return next.success
    ? { tags: next.data, problem: null }
    : refused(translate('A tag is {0}.', cardTagShape));
}

export type CardLight = 'golem' | 'review' | 'failed' | 'frozen' | 'tag' | 'none';

/**
 * One light a stone: the work comes first, and a tag only lights a card that is at rest. Ice takes
 * the light away, whatever the other tags.
 */
export function cardLight({ column, tags }: Lit): CardLight {
  switch (column) {
    case 'running':
      return 'golem';
    case 'review':
    case 'failed':
      return column;
    case 'done':
      return 'none';
    default:
      return hasTag(tags, 'frozen') ? 'frozen' : tags.length > 0 ? 'tag' : 'none';
  }
}

/** The color of the light a card has from its tags, if that is where its light comes from. */
export function tagLight(card: Lit): string | null {
  const [first] = card.tags;
  switch (cardLight(card)) {
    case 'frozen':
      return cardTagColor('frozen');
    case 'tag':
      return first === undefined ? null : cardTagColor(first);
    default:
      return null;
  }
}
