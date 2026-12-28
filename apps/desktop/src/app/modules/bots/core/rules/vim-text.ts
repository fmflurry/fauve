export type Span = { readonly start: number; readonly end: number };

export type Change = Span & { readonly insert: string };

export type Motion = {
  readonly to: number;
  readonly inclusive: boolean;
  readonly linewise: boolean;
};

export const blank = /\s/u;
const wordChar = /[\p{L}\p{N}_]/u;

export function repeat(count: number, from: number, step: (at: number) => number): number {
  let at = from;
  for (let index = 0; index < count; index += 1) {
    at = step(at);
  }
  return at;
}

export function lineStart(text: string, at: number): number {
  return at <= 0 ? 0 : text.lastIndexOf('\n', at - 1) + 1;
}

export function lineEnd(text: string, at: number): number {
  const found = text.indexOf('\n', at);
  return found === -1 ? text.length : found;
}

export function clampNormal(text: string, at: number): number {
  const bounded = Math.min(Math.max(at, 0), text.length);
  const start = lineStart(text, bounded);
  return Math.min(bounded, Math.max(start, lineEnd(text, bounded) - 1));
}

export function firstNonBlank(text: string, at: number): number {
  const end = lineEnd(text, at);
  let index = lineStart(text, at);
  while (index < end && blank.test(text.charAt(index))) {
    index += 1;
  }
  return index;
}

export function lineDown(text: string, at: number, lines: number): number {
  let start = lineStart(text, at);
  for (let index = 0; index < Math.abs(lines); index += 1) {
    if (lines > 0) {
      const end = lineEnd(text, start);
      if (end >= text.length) {
        break;
      }
      start = end + 1;
    } else {
      if (start === 0) {
        break;
      }
      start = lineStart(text, start - 1);
    }
  }
  return start;
}

export function lineMotion(text: string, at: number, lines: number): Motion {
  const column = at - lineStart(text, at);
  const start = lineDown(text, at, lines);
  return {
    to: clampNormal(text, Math.min(start + column, lineEnd(text, start))),
    inclusive: false,
    linewise: true,
  };
}

export function lineNumbered(text: string, line: number): number {
  return lineDown(text, 0, line - 1);
}

export type CharClass = 'blank' | 'word' | 'mark' | 'card';

export function classOf(char: string): CharClass {
  if (char === '\u0000') {
    return 'card';
  }
  return blank.test(char) ? 'blank' : wordChar.test(char) ? 'word' : 'mark';
}

export function classIn(char: string, big: boolean): CharClass {
  if (!big) {
    return classOf(char);
  }
  return blank.test(char) ? 'blank' : 'word';
}

export function nextWord(text: string, at: number, big = false): number {
  let index = at;
  if (index >= text.length) {
    return text.length;
  }
  const start = classIn(text.charAt(index), big);
  if (start !== 'blank') {
    while (index < text.length && classIn(text.charAt(index), big) === start) {
      index += 1;
    }
  }
  while (index < text.length && classIn(text.charAt(index), big) === 'blank') {
    index += 1;
  }
  return index;
}

export function wordEnd(text: string, at: number, big = false): number {
  let index = at + 1;
  while (index < text.length && classIn(text.charAt(index), big) === 'blank') {
    index += 1;
  }
  if (index >= text.length) {
    return Math.max(0, text.length - 1);
  }
  const kind = classIn(text.charAt(index), big);
  while (index + 1 < text.length && classIn(text.charAt(index + 1), big) === kind) {
    index += 1;
  }
  return index;
}

export function previousWord(text: string, at: number, big = false): number {
  let index = at - 1;
  while (index > 0 && classIn(text.charAt(index), big) === 'blank') {
    index -= 1;
  }
  if (index <= 0) {
    return 0;
  }
  const kind = classIn(text.charAt(index), big);
  while (index > 0 && classIn(text.charAt(index - 1), big) === kind) {
    index -= 1;
  }
  return index;
}

export function previousWordEnd(text: string, at: number, big = false): number {
  let index = at;
  const kind = classIn(text.charAt(index), big);
  if (kind !== 'blank') {
    while (index > 0 && classIn(text.charAt(index - 1), big) === kind) {
      index -= 1;
    }
    index -= 1;
  }
  while (index > 0 && classIn(text.charAt(index), big) === 'blank') {
    index -= 1;
  }
  return Math.max(0, index);
}
