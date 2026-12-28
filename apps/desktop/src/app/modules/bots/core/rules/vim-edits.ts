import { clampNormal, lineEnd, lineStart, type Change, type Span } from './vim-text';

export type VimTransform = Span & {
  readonly kind: 'lower' | 'upper' | 'toggle' | 'fill';
  readonly char: string;
};

export function transformCharacter(transform: VimTransform, char: string): string {
  const code = char.charCodeAt(0);
  if (char === '\n' || char === '\u0000' || (code >= 0xd800 && code <= 0xdfff)) {
    return char;
  }
  const next =
    transform.kind === 'fill'
      ? transform.char
      : transform.kind === 'lower' || (transform.kind === 'toggle' && char !== char.toLowerCase())
        ? char.toLowerCase()
        : char.toUpperCase();
  return next.length === 1 ? next : char;
}

const lineSpace = /[ \t\u00a0]/u;

export function joinLines(
  text: string,
  at: number,
  lines: number,
  spaced: boolean,
): { readonly changes: readonly Change[]; readonly caret: number } | null {
  const changes: Change[] = [];
  let removed = 0;
  let caret = at;
  let end = lineEnd(text, at);
  let nothingYet = end === lineStart(text, end);
  let endsInSpace = !nothingYet && lineSpace.test(text.charAt(end - 1));
  for (let index = 0; index < Math.max(1, lines - 1) && end < text.length; index += 1) {
    let next = end + 1;
    while (spaced && next < text.length && lineSpace.test(text.charAt(next))) {
      next += 1;
    }
    const nextEmpty = next >= text.length || text.charAt(next) === '\n';
    const glued = nothingYet || endsInSpace || nextEmpty || text.charAt(next) === ')';
    const insert = spaced && !glued ? ' ' : '';
    changes.push({ start: end, end: next, insert });
    caret = end - removed;
    removed += next - end - insert.length;
    end = lineEnd(text, next);
    if (nextEmpty) {
      endsInSpace = false;
    } else {
      nothingYet = false;
      endsInSpace = lineSpace.test(text.charAt(end - 1));
    }
  }
  if (changes.length === 0) {
    return null;
  }
  let joined = text;
  for (const change of [...changes].reverse()) {
    joined = joined.slice(0, change.start) + change.insert + joined.slice(change.end);
  }
  return { changes, caret: clampNormal(joined, caret) };
}
