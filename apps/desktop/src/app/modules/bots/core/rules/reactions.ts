import type { MessageReaction } from '@fauve/shared';

export function toggledReactions(
  current: readonly MessageReaction[] | undefined,
  reaction: MessageReaction,
): MessageReaction[] {
  const list = current ?? [];
  return list.includes(reaction) ? list.filter((value) => value !== reaction) : [...list, reaction];
}
