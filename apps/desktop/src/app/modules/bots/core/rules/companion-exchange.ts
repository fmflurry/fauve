import { splitInterfaces } from '@fauve/shared';
import type { ChatMessage } from '@/modules/bots/core/models/bot.model';
import { chatHandoff, handoffRows } from './chat-handoff';
import type { ChipBot } from './chip-bots';

/** The last thing said between the owner and their companion, short enough to be spoken. */
export type Exchange = {
  readonly asked: string | null;
  readonly reply: string | null;
  readonly handoff?: ChipBot;
  readonly pending?: boolean;
  /** The reply needs the page of the conversation: it is long, or it shows more than words. */
  readonly rich: boolean;
  readonly replyId: string | null;
};

const spokenMax = 420;
const letter = /^From .+ \(another bot, not the owner\):/;
const shows = /```|^\s*\|.+\|\s*$|!\[[^\]]*\]\(/m;

export function lastExchange(
  messages: readonly ChatMessage[],
  since: string,
  plain: (text: string) => string,
  bots: readonly ChipBot[] = [],
): Exchange | null {
  const recent = messages.filter(
    (message) =>
      message.createdAt >= since &&
      (message.role === 'assistant' ||
        (message.origin !== 'routine' && !letter.test(message.content))),
  );
  const last = recent.at(-1);
  if (last === undefined) return null;
  if (last.role === 'user') {
    return { asked: plain(last.content), reply: null, rich: false, replyId: null };
  }
  const before = recent.at(-2);
  const asked = before?.role === 'user' ? plain(before.content) : null;
  const handoff = chatHandoff(last, bots);
  if (handoff) {
    if (last !== messages.at(-1)) return null;
    const { rows, foldedInto } = handoffRows(messages, bots);
    const pending = rows.get(foldedInto.get(last.id) ?? last.id)?.pending;
    return {
      asked,
      reply: null,
      handoff: handoff.recipient,
      pending,
      rich: false,
      replyId: last.id,
    };
  }
  const parts = splitInterfaces(last.content);
  const words = parts.map((part) => (part.kind === 'markdown' ? part.text : '')).join('\n');
  return {
    asked,
    reply: plain(words),
    rich:
      words.length > spokenMax ||
      parts.some((part) => part.kind !== 'markdown') ||
      shows.test(words) ||
      (last.attachments?.length ?? 0) > 0 ||
      last.screenshotId !== null,
    replyId: last.id,
  };
}

/** The last message the owner has seen, and the one before it. */
export type Seen = { readonly id: string; readonly before: string | null };

export function seenUpTo(messages: readonly ChatMessage[]): Seen | null {
  const last = messages.at(-1);
  return last === undefined ? null : { id: last.id, before: messages.at(-2)?.id ?? null };
}

/**
 * What came after it. By id, because the clocks of two devices can differ. A reply that was still
 * being written gets another id once it is whole: then it is the reply after the message before.
 */
export function afterSeen(
  messages: readonly ChatMessage[],
  seen: Seen | null,
): readonly ChatMessage[] {
  if (seen === null) return messages;
  const at = messages.findIndex((message) => message.id === seen.id);
  if (at !== -1) return messages.slice(at + 1);
  const next = messages.findIndex((message) => message.id === seen.before) + 1;
  if (next === 0 && seen.before !== null) return messages;
  return messages.slice(messages[next]?.role === 'assistant' ? next + 1 : next);
}
