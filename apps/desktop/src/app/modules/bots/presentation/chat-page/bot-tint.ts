import { mixHex } from '@/core/rules/color.rule';
import { defaultTheme } from '@/core/themes';

const bubbleShare = 0.22;

export function botBubble(color: string, base: string = defaultTheme.colors.bubble): string {
  return mixHex(color, base, bubbleShare);
}
