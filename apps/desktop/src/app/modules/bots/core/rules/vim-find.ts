import { lineEnd, lineStart, type Motion } from './vim-text';

export type VimFind = { readonly kind: 'f' | 'F' | 't' | 'T'; readonly char: string };

export const reversed: Readonly<Record<VimFind['kind'], VimFind['kind']>> = {
  f: 'F',
  F: 'f',
  t: 'T',
  T: 't',
};

export function findMotion(
  text: string,
  at: number,
  find: VimFind,
  count: number,
  again: boolean,
): Motion | null {
  const forward = find.kind === 'f' || find.kind === 't';
  const till = find.kind === 't' || find.kind === 'T';
  const step = forward ? 1 : -1;
  const first = lineStart(text, at);
  const last = lineEnd(text, at) - 1;
  let found = at + (again && till ? step : 0);
  for (let index = 0; index < count; index += 1) {
    let next = found + step;
    while (next >= first && next <= last && text.charAt(next) !== find.char) {
      next += step;
    }
    if (next < first || next > last) {
      return null;
    }
    found = next;
  }
  const to = till ? found - step : found;
  if (till && to === at) {
    return { to: at, inclusive: false, linewise: false };
  }
  return { to, inclusive: forward, linewise: false };
}
