import { waitingReporter } from '@fauve/shared';
import type { ChatMessage } from '../models/bot.model';
import type { ChipBot } from './chip-bots';

function oneLine(bot: ChipBot): string {
  return bot.name.replace(/\s+/g, ' ').trim();
}

export function chatHandoff(message: ChatMessage, bots: readonly ChipBot[]) {
  const { content } = message;
  if (message.role !== 'assistant') return null;
  const name = waitingReporter(content);
  if (name && !message.attachments?.length && !message.screenshotId && !message.replyToId) {
    const recipient = bots.find((bot) => bot.id !== message.botId && oneLine(bot) === name);
    if (recipient) return { recipient, text: null };
  }
  if (!content.startsWith('To ')) return null;

  const handoff = namedPeer(content.slice(3), message.botId, bots);
  return handoff ? { recipient: handoff.peer, text: handoff.text } : null;
}

type HandoffRow = {
  readonly recipient: ChipBot;
  readonly requests: readonly string[];
  readonly pending: boolean;
};

export function handoffRows(messages: readonly ChatMessage[], bots: readonly ChipBot[]) {
  const rows = new Map<string, HandoffRow>();
  const foldedInto = new Map<string, string>();
  const handoffs = messages.map((message) => chatHandoff(message, bots));
  const lastReply = handoffs.lastIndexOf(null);
  for (let start = 0; start < messages.length; start++) {
    const first = handoffs[start];
    if (!first) continue;
    const anchor = messages[start];
    const requests: string[] = [];
    let waiting = false;
    let end = start;
    while (end < messages.length) {
      const current = handoffs[end];
      const message = messages[end];
      if (
        !current ||
        current.recipient.id !== first.recipient.id ||
        message.botId !== anchor.botId ||
        message.sessionId !== anchor.sessionId ||
        message.boardId !== anchor.boardId ||
        message.origin !== anchor.origin ||
        (end > start &&
          (message.attachments?.length ||
            message.screenshotId ||
            message.replyToId ||
            message.reactions?.length))
      )
        break;
      if (current.text === null) waiting = true;
      else requests.push(current.text);
      end++;
    }
    if (waiting) {
      rows.set(anchor.id, { recipient: first.recipient, requests, pending: start > lastReply });
      for (let i = start + 1; i < end; i++) foldedInto.set(messages[i].id, anchor.id);
    } else {
      requests.forEach((text, index) => {
        rows.set(messages[start + index].id, {
          recipient: first.recipient,
          requests: [text],
          pending: false,
        });
      });
    }
    start = end - 1;
  }
  return { rows, foldedInto, visible: messages.filter((row) => !foldedInto.has(row.id)) };
}

/** Sent rows name the recipient, live ask labels name the sender. Names can contain ": ". */
export function namedPeer(content: string, botId: string, bots: readonly ChipBot[]) {
  let peer: ChipBot | undefined;
  let start = 0;
  for (const bot of bots) {
    if (bot.id === botId) continue;
    const prefix = `${oneLine(bot)}: `;
    if (prefix.length > start && content.startsWith(prefix)) {
      peer = bot;
      start = prefix.length;
    }
  }
  if (!peer) return null;
  const text = content.slice(start);
  return text.trim() ? { peer, text } : null;
}
