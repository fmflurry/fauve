export type BrowserCommand = 'back' | 'forward' | 'reload' | 'focusAddress' | 'exit';

export function browserCommand(event: {
  readonly key: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
}): BrowserCommand | null {
  if (event.key === 'Escape') {
    return 'exit';
  }
  if (event.altKey) {
    if (event.key === 'ArrowLeft') {
      return 'back';
    }
    return event.key === 'ArrowRight' ? 'forward' : null;
  }
  if (!event.ctrlKey && !event.metaKey) {
    return null;
  }
  switch (event.key.toLowerCase()) {
    case 'r':
      return 'reload';
    case 'l':
      return 'focusAddress';
    case '[':
      return 'back';
    case ']':
      return 'forward';
    default:
      return null;
  }
}
