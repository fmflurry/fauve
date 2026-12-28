export type KeyEvent = {
  readonly key: string;
  readonly code: string;
  readonly windowsVirtualKeyCode: number;
  readonly modifiers: number;
  readonly text: string | undefined;
};

const named: Readonly<Record<string, { code: string; keyCode: number; text?: string }>> = {
  Enter: { code: 'Enter', keyCode: 13, text: '\r' },
  Tab: { code: 'Tab', keyCode: 9 },
  Escape: { code: 'Escape', keyCode: 27 },
  Backspace: { code: 'Backspace', keyCode: 8 },
  Delete: { code: 'Delete', keyCode: 46 },
  ArrowUp: { code: 'ArrowUp', keyCode: 38 },
  ArrowDown: { code: 'ArrowDown', keyCode: 40 },
  ArrowLeft: { code: 'ArrowLeft', keyCode: 37 },
  ArrowRight: { code: 'ArrowRight', keyCode: 39 },
  Home: { code: 'Home', keyCode: 36 },
  End: { code: 'End', keyCode: 35 },
  PageUp: { code: 'PageUp', keyCode: 33 },
  PageDown: { code: 'PageDown', keyCode: 34 },
  Space: { code: 'Space', keyCode: 32, text: ' ' },
};

const modifierBits: Readonly<Record<string, number>> = {
  Alt: 1,
  Control: 2,
  Ctrl: 2,
  Meta: 4,
  Cmd: 4,
  Shift: 8,
};

export function keyEvent(name: string): KeyEvent | string {
  const parts = name.split('+');
  const main = name.endsWith('++') ? '+' : (parts.pop() ?? '');
  if (name.endsWith('++')) {
    parts.splice(parts.length - 2);
  }
  let modifiers = 0;
  for (const part of parts) {
    const bit = modifierBits[part];
    if (bit === undefined) {
      return `Unknown modifier: ${part}.`;
    }
    modifiers |= bit;
  }
  const shortcut = (modifiers & (2 | 4)) !== 0;
  const known = named[main === ' ' ? 'Space' : main];
  if (known !== undefined) {
    return {
      key: main === 'Space' ? ' ' : main,
      code: known.code,
      windowsVirtualKeyCode: known.keyCode,
      modifiers,
      text: shortcut ? undefined : known.text,
    };
  }
  if ([...main].length !== 1) {
    return `Unknown key: ${main}.`;
  }
  const upper = main.toUpperCase();
  const letter = /^[A-Z]$/.test(upper);
  const digit = /^[0-9]$/.test(main);
  return {
    key: main,
    code: letter ? `Key${upper}` : digit ? `Digit${main}` : '',
    windowsVirtualKeyCode: letter || digit ? upper.charCodeAt(0) : 0,
    modifiers,
    text: shortcut ? undefined : main,
  };
}
