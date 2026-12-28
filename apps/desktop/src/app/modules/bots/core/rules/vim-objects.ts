import { classIn, classOf, lineEnd, lineStart, type CharClass, type Span } from './vim-text';

export function textObject(
  text: string,
  at: number,
  around: boolean,
  object: string,
  count: number,
): Span | null {
  switch (object) {
    case 'w':
    case 'W':
      return wordObject(text, at, around, object === 'W', count);
    case '"':
    case "'":
    case '`':
      return quoteObject(text, at, around, object);
    case '(':
    case ')':
    case 'b':
      return pairObject(text, at, around, '(', ')', count);
    case '{':
    case '}':
    case 'B':
      return pairObject(text, at, around, '{', '}', count);
    case '[':
    case ']':
      return pairObject(text, at, around, '[', ']', count);
    case '<':
    case '>':
      return pairObject(text, at, around, '<', '>', count);
    default:
      return null;
  }
}

function lineClass(char: string, big: boolean): CharClass | 'line' {
  if (char === '\n') {
    return 'line';
  }
  return classIn(char, big);
}

function wordObject(
  text: string,
  at: number,
  around: boolean,
  big: boolean,
  count: number,
): Span | null {
  if (at >= text.length || text.charAt(at) === '\n') {
    return null;
  }
  const classAt = (index: number): CharClass | 'line' => lineClass(text.charAt(index), big);
  const onLine = (index: number): boolean =>
    index >= 0 && index < text.length && text.charAt(index) !== '\n';
  const runEnd = (index: number): number => {
    const kind = classAt(index);
    let end = index;
    while (onLine(end) && classAt(end) === kind) {
      end += 1;
    }
    return end;
  };
  const kind = classAt(at);
  let start = at;
  while (onLine(start - 1) && classAt(start - 1) === kind) {
    start -= 1;
  }
  let end = start;
  for (let index = 0; index < count && onLine(end); index += 1) {
    if (!around) {
      end = runEnd(end);
    } else if (kind === 'blank') {
      end = classAt(end) === 'blank' ? runEnd(end) : end;
      end = onLine(end) ? runEnd(end) : end;
    } else {
      end = classAt(end) === 'blank' ? end : runEnd(end);
      end = onLine(end) && classAt(end) === 'blank' ? runEnd(end) : end;
    }
  }
  const trailing = end > start && classAt(end - 1) === 'blank';
  if (around && kind !== 'blank' && !trailing) {
    let before = start;
    while (onLine(before - 1) && classAt(before - 1) === 'blank') {
      before -= 1;
    }
    if (before > lineStart(text, start)) {
      start = before;
    }
  }
  return { start, end };
}

function quoteObject(text: string, at: number, around: boolean, quote: string): Span | null {
  const first = lineStart(text, at);
  const end = lineEnd(text, at);
  const quotes: number[] = [];
  for (let index = first; index < end; index += 1) {
    if (text.charAt(index) === quote && text.charAt(index - 1) !== '\\') {
      quotes.push(index);
    }
  }
  const pair = quotePair(quotes, at, text.charAt(at) === quote);
  if (pair === null) {
    return null;
  }
  const [open, close] = pair;
  if (!around) {
    return { start: open + 1, end: close };
  }
  let after = close + 1;
  while (after < end && classOf(text.charAt(after)) === 'blank') {
    after += 1;
  }
  let before = open;
  while (after === close + 1 && before > first && classOf(text.charAt(before - 1)) === 'blank') {
    before -= 1;
  }
  return { start: before, end: after };
}

function quotePair(
  quotes: readonly number[],
  at: number,
  onQuote: boolean,
): readonly [number, number] | null {
  if (onQuote) {
    const index = quotes.indexOf(at);
    const open = index % 2 === 0 ? at : quotes[index - 1];
    const close = index % 2 === 0 ? quotes[index + 1] : at;
    return open === undefined || close === undefined ? null : [open, close];
  }
  const before = quotes.filter((index) => index < at).at(-1);
  const after = quotes.filter((index) => index > at);
  if (before !== undefined && after[0] !== undefined) {
    return [before, after[0]];
  }
  const [open, close] = after;
  return before === undefined && open !== undefined && close !== undefined ? [open, close] : null;
}

function pairObject(
  text: string,
  at: number,
  around: boolean,
  open: string,
  close: string,
  count: number,
): Span | null {
  let start: number;
  if (text.charAt(at) === open) {
    start = at;
  } else {
    start = openBefore(text, text.charAt(at) === close ? at - 1 : at, open, close);
  }
  for (let index = 1; index < count && start >= 0; index += 1) {
    start = openBefore(text, start - 1, open, close);
  }
  if (start < 0) {
    return null;
  }
  let depth = 0;
  for (let index = start + 1; index < text.length; index += 1) {
    const char = text.charAt(index);
    if (char === open) {
      depth += 1;
    } else if (char === close) {
      if (depth === 0) {
        return around ? { start, end: index + 1 } : innerPair(text, start, index);
      }
      depth -= 1;
    }
  }
  return null;
}

function openBefore(text: string, from: number, open: string, close: string): number {
  let depth = 0;
  for (let index = from; index >= 0; index -= 1) {
    const char = text.charAt(index);
    if (char === close) {
      depth += 1;
    } else if (char === open) {
      if (depth === 0) {
        return index;
      }
      depth -= 1;
    }
  }
  return -1;
}

function innerPair(text: string, open: number, close: number): Span {
  const closeLine = lineStart(text, close);
  const onOwnLines =
    text.charAt(open + 1) === '\n' &&
    closeLine > open + 1 &&
    text.slice(closeLine, close).trim().length === 0;
  return onOwnLines ? { start: open + 2, end: closeLine } : { start: open + 1, end: close };
}

const bracketPairs: Readonly<Record<string, readonly [string, string]>> = {
  '(': ['(', ')'],
  ')': ['(', ')'],
  '[': ['[', ']'],
  ']': ['[', ']'],
  '{': ['{', '}'],
  '}': ['{', '}'],
};

export function matchingBracket(text: string, at: number): number | null {
  const end = lineEnd(text, at);
  for (let index = at; index < end; index += 1) {
    const pair = bracketPairs[text.charAt(index)];
    if (pair !== undefined) {
      const span = pairObject(text, index, true, pair[0], pair[1], 1);
      if (span === null) {
        return null;
      }
      return text.charAt(index) === pair[0] ? span.end - 1 : span.start;
    }
  }
  return null;
}
