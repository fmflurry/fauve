export function shortcutDefaults(apple: boolean) {
  const mod = apple ? 'Super+' : 'Ctrl+';
  return {
    settings: mod + 'Comma',
    search: mod + 'K',
    sidebar: mod + 'B',
    region: apple ? 'Alt+Space' : 'Ctrl+Shift+Space',
  };
}
export function shortcutFrom(event: KeyboardEvent): string | null {
  if (
    event.defaultPrevented ||
    event.code.startsWith('Numpad') ||
    event.isComposing ||
    event.repeat ||
    !(event.ctrlKey || event.metaKey || event.altKey) ||
    event.getModifierState('AltGraph')
  )
    return null;
  const key =
    event.key === ' '
      ? 'Space'
      : event.key === ','
        ? 'Comma'
        : /^[a-z0-9]$/i.test(event.key)
          ? event.key.toUpperCase()
          : /^(Key[A-Z]|Digit[0-9])$/.test(event.code)
            ? event.code.slice(-1)
            : null;
  if (!key) return null;
  return [
    event.ctrlKey && 'Ctrl',
    event.altKey && 'Alt',
    event.shiftKey && 'Shift',
    event.metaKey && 'Super',
    key,
  ]
    .filter(Boolean)
    .join('+');
}
