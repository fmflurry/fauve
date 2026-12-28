import type { ChatMessage } from '../models/bot.model';
import type { ChipBot } from './chip-bots';

/** Both queued and waited asks are stored as "To <one-line name>: <request>". */
export function chatHandoff(message: ChatMessage, bots: readonly ChipBot[]) {
  const { content } = message;
  if (message.role !== 'assistant' || !content.startsWith('To ')) return null;

  const handoff = namedPeer(content.slice(3), message.botId, bots);
  return handoff ? { recipient: handoff.peer, text: handoff.text } : null;
}

/** Sent rows name the recipient, live ask labels name the sender. Names can contain ": ". */
export function namedPeer(content: string, botId: string, bots: readonly ChipBot[]) {
  let peer: ChipBot | undefined;
  let start = 0;
  for (const bot of bots) {
    if (bot.id === botId) continue;
    const prefix = `${bot.name.replace(/\s+/g, ' ').trim()}: `;
    if (prefix.length > start && content.startsWith(prefix)) {
      peer = bot;
      start = prefix.length;
    }
  }
  if (!peer) return null;
  const text = content.slice(start);
  return text.trim() ? { peer, text } : null;
}
