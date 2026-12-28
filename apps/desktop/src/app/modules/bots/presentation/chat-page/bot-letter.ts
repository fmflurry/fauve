import { readReportTag, type ReportStatus } from '@fauve/shared';

const letterPattern =
  /^From (.+) \(another bot, not the owner\):(?: (task report \[(?:done|failed)\] #[0-9a-f]{1,8}))?\n<<(bot-[0-9a-f]+)>>\n([\s\S]*)\n<<\/\3>>$/;

export type BotLetter = {
  from: string;
  text: string;
  report?: { status: ReportStatus; id: string };
};

export function botLetter(content: string): BotLetter | null {
  const match = letterPattern.exec(content);
  if (match === null) {
    return null;
  }
  const report = match[2] === undefined ? null : readReportTag(match[2]);
  return {
    from: match[1] ?? '',
    text: match[4] ?? '',
    ...(report === null ? {} : { report }),
  };
}

export function plainText(content: string): string {
  const letter = botLetter(content);
  return letter === null ? content : `${letter.from}: ${letter.text}`;
}

const peekSource = 2000;

/** A golem sometimes opens with its own name, already printed above the preview. */
export function senderPreview(letter: BotLetter, max = 140): string {
  const text = letter.text.slice(0, peekSource).trimStart();
  const rest = text.slice(letter.from.length);
  const signed = text.startsWith(letter.from) && /^[.:]\s+\S/.test(rest);
  return letterPeek(signed ? rest.slice(1) : text, max);
}

export function letterPeek(text: string, max = 140): string {
  const line = text
    .slice(0, peekSource)
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s*(?:#{1,6}|>|[-*+]|\d+\.)\s+/gm, '')
    .replace(/`+|~~/g, '')
    .replace(
      /(?<![\p{L}\p{N}*_])[*_]+(?=[^\s*_/.,;:!?)\]}])|(?<=[^\s*_/([{])[*_]+(?![\p{L}\p{N}*_])/gu,
      '',
    )
    .replace(/\s+/g, ' ')
    .trim();
  const points = Array.from(line);
  return points.length > max ? `${points.slice(0, max).join('')}…` : line;
}
