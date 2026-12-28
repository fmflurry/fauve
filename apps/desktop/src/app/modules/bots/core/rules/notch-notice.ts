import {
  messageMaxLength,
  notifies,
  parseBotAppearance,
  type Approval,
  type BotAppearance,
  withoutInterfaces,
} from '@fauve/shared';
import type { Bot, ChatMessage } from '@/modules/bots/core/models/bot.model';

export type Attention =
  | {
      readonly kind: 'reply';
      readonly botId: string;
      readonly message: ChatMessage;
      readonly notify?: boolean;
      /** The answer to a message that the owner sent to this golem from here. */
      readonly direct?: true;
    }
  | { readonly kind: 'approval'; readonly botId: string; readonly approval: Approval };

export function attentionNotifies(bot: Bot, attention: Attention): boolean {
  if (attention.kind === 'reply') {
    return attention.notify ?? notifies(bot.notificationLevel, { kind: 'reply', asked: true });
  }
  return notifies(bot.notificationLevel, { kind: 'attention' });
}

export type NotchNotice = {
  readonly botId: string;
  readonly name: string;
  readonly appearance: BotAppearance | null;
  readonly kind: Attention['kind'];
  readonly text: string;
};

export type NotchReply = { readonly botId: string; readonly text: string };

export const notchTextMax = 600;
const nameMax = 80;
const parseMax = notchTextMax * 4;

export function notchNotice(bot: Bot, attention: Attention): NotchNotice {
  return {
    botId: bot.id,
    name: bot.name,
    appearance: bot.appearance,
    kind: attention.kind,
    text: capped(
      attention.kind === 'reply'
        ? plainText(withoutInterfaces(attention.message.content))
        : oneLine(attention.approval.argsSummary),
    ),
  };
}

export function parseNotchNotice(value: unknown): NotchNotice | null {
  if (!isRecord(value)) {
    return null;
  }
  const { botId, name, kind, text, appearance } = value;
  if (
    typeof botId !== 'string' ||
    botId.length === 0 ||
    typeof name !== 'string' ||
    name.length === 0 ||
    name.length > nameMax ||
    (kind !== 'reply' && kind !== 'approval') ||
    typeof text !== 'string' ||
    Array.from(text).length > notchTextMax + 1
  ) {
    return null;
  }
  const look = parseBotAppearance(appearance);
  return { botId, name, kind, text, appearance: look.success ? look.data : null };
}

export function parseNotchReply(value: unknown, botIds: ReadonlySet<string>): NotchReply | null {
  if (!isRecord(value) || typeof value['botId'] !== 'string' || typeof value['text'] !== 'string') {
    return null;
  }
  const botId = value['botId'];
  const text = value['text'].trim();
  if (!botIds.has(botId) || text.length === 0 || text.length > messageMaxLength) {
    return null;
  }
  return { botId, text };
}

function plainText(content: string): string {
  const points = Array.from(content);
  const cut = points.length > parseMax;
  const head = points.slice(0, parseMax).join('');
  const lastBreak = head.lastIndexOf('\n');
  const read = cut && lastBreak > 0 ? head.slice(0, lastBreak) : head;
  const text = read
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(>\s*)+/, ''))
    .filter((line) => !/^\s*(```|~~~)/.test(line) && !/^\s*([-*_])(\s*\1){2,}\s*$/.test(line))
    .map((line) =>
      oneLine(
        line
          .replace(/^\s*[-*+]\s+/, '• ')
          .replace(/!?\[([^[\]]*)\]\([^()]*\)/g, '$1')
          .replace(/[`*#>]/g, ''),
      ),
    )
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return cut && !text.endsWith('…') ? `${text}…` : text;
}

function oneLine(content: string): string {
  return content.replace(/\s+/g, ' ').trim();
}

function capped(text: string): string {
  const points = Array.from(text);
  return points.length > notchTextMax
    ? `${points.slice(0, notchTextMax).join('').trimEnd()}…`
    : text;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
