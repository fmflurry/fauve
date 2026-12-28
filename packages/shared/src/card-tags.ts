import { cardTagKey } from './boards.js';
import { textHash } from './projects.js';

export type KnownCardTag = {
  readonly name: string;
  readonly meaning: string;
  /** The light of the tag, as the eyes are the light of a golem. */
  readonly color: string;
};

export const knownCardTags = [
  { name: 'ready', meaning: 'Can go to To do', color: '#63e6a4' },
  { name: 'waiting', meaning: 'Something must come first', color: '#ffc35c' },
  { name: 'frozen', meaning: 'On ice, not now', color: '#86cfff' },
  { name: 'idea', meaning: 'Not decided yet', color: '#c7a0ff' },
  { name: 'bug', meaning: 'Something is broken', color: '#ff8a80' },
] as const satisfies readonly KnownCardTag[];

/** None of these is close to the light of a known tag. */
export const cardTagColors = [
  '#5fe0d8',
  '#ff9ccf',
  '#d8e56b',
  '#9db2ff',
  '#ffa874',
  '#e2d2b4',
] as const;

export function knownCardTag(tag: string): KnownCardTag | null {
  const key = cardTagKey(tag);
  return knownCardTags.find((known) => known.name === key) ?? null;
}

export function cardTagColor(tag: string): string {
  return (
    knownCardTag(tag)?.color ??
    cardTagColors[textHash(cardTagKey(tag)) % cardTagColors.length] ??
    cardTagColors[0]
  );
}
