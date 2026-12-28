import { translate } from '@/core/i18n';
import { splitInterfaces } from '@fauve/shared';
import { letterPeek } from '@/modules/bots/presentation/chat-page/bot-letter';

export function routinePreview(output: string): string {
  const words = splitInterfaces(output).map((part) => {
    if (part.kind === 'markdown') return part.text;
    if (part.kind === 'ui') return part.spec?.title;
    if (part.kind === 'app') return part.title;
    return null;
  });
  return letterPeek(words.join('\n')) || translate('Open report');
}
