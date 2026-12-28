import { shortcutDefaults, shortcutFrom } from '@/core/shortcut-rules';
const apple = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.userAgent);

export function isSearchShortcut(
  event: KeyboardEvent,
  onApple = apple,
  binding = shortcutDefaults(onApple).search,
): boolean {
  return (
    shortcutFrom(event) === binding &&
    document.querySelector('dialog[open], [aria-modal="true"]') === null
  );
}
