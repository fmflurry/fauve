import { translate } from '@/core/i18n';
import { copyText } from '@/context-menu/clipboard';
import type { ContextMenuItem } from '@/context-menu/context-menu';

export type MessageAnswers = {
  readonly react: () => void;
  readonly reply?: () => void;
  readonly forward?: () => void;
};

export function answerItems(answers: MessageAnswers): ContextMenuItem[] {
  return [
    { label: translate('React…'), run: answers.react },
    ...(answers.reply ? [{ label: translate('Reply'), run: answers.reply }] : []),
    ...(answers.forward === undefined
      ? []
      : [{ label: translate('Forward…'), run: answers.forward }]),
  ];
}

export function copyItem(text: string): ContextMenuItem {
  return { label: translate('Copy message'), run: () => copyText(text) };
}

export function openMenuUnder(event: MouseEvent): void {
  const button = event.currentTarget;
  if (!(button instanceof HTMLElement)) {
    return;
  }
  const box = button.getBoundingClientRect();
  button.dispatchEvent(
    new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      clientX: box.left,
      clientY: box.bottom,
    }),
  );
}
