import { withoutInterfaces } from '@fauve/shared';
import { plainText } from '@/modules/bots/presentation/chat-page/bot-letter';

export function messageExcerpt(content: string, max = 120): string {
  const line = plainText(withoutInterfaces(content)).replace(/\s+/g, ' ').trim();
  const points = Array.from(line);
  return points.length > max ? `${points.slice(0, max).join('')}…` : line;
}
