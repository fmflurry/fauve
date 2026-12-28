import { messageMaxLength } from '@fauve/shared';
import {
  blank,
  clampNormal,
  classIn,
  firstNonBlank,
  lineDown,
  lineEnd,
  lineMotion,
  lineNumbered,
  lineStart,
  nextWord,
  previousWord,
  previousWordEnd,
  repeat,
  wordEnd,
  type Change,
  type Motion,
  type Span,
} from './vim-text';
import { findMotion, reversed, type VimFind } from './vim-find';
import { joinLines, type VimTransform } from './vim-edits';
import { matchingBracket, textObject } from './vim-objects';

export type VimMode = 'insert' | 'normal' | 'visual' | 'visual-line';

export type VimState = {
  readonly mode: VimMode;
  readonly pending: string;
  readonly anchor: number;
};

export type VimBuffer = { readonly text: string; readonly caret: number };

export type VimRegister = { readonly text: string; readonly linewise: boolean };

export type VimKey = { readonly key: string; readonly ctrl: boolean };

export type { VimFind } from './vim-find';
export type { VimTransform } from './vim-edits';

export type VimChange = Change;

export type VimEffect = {
  readonly state: VimState;
  readonly caret: number;
  readonly changes: readonly VimChange[];
  readonly transform: VimTransform | null;
  readonly yank: (Span & { readonly linewise: boolean }) | null;
  readonly history: 'undo' | 'redo' | null;
  readonly selection: Span | null;
  readonly find: VimFind | null;
};

export const vimStart: VimState = { mode: 'insert', pending: '', anchor: 0 };

type Operator = 'd' | 'c' | 'y' | 'gu' | 'gU' | 'g~';
type CaseOperator = 'gu' | 'gU' | 'g~';

const caseKinds: Readonly<Record<CaseOperator, VimTransform['kind']>> = {
  gu: 'lower',
  gU: 'upper',
  'g~': 'toggle',
};

function isCaseOperator(op: Operator): op is CaseOperator {
  return op === 'gu' || op === 'gU' || op === 'g~';
}

const pendingShape = /^([1-9]\d*)?(d|c|y|gu|gU|g~)?([1-9]\d*)?([gfFtTria])?$/u;
const findKinds: ReadonlySet<string> = new Set(['f', 'F', 't', 'T']);

function isFindKind(key: string): key is VimFind['kind'] {
  return findKinds.has(key);
}

function oneCharacter(char: string): boolean {
  const code = char.charCodeAt(0);
  return char.length === 1 && code >= 0x20 && code !== 0x7f && !/\p{Cf}/u.test(char);
}

export function vimKey(
  state: VimState,
  buffer: VimBuffer,
  key: VimKey,
  register: VimRegister | null,
  lastFind: VimFind | null = null,
): VimEffect | null {
  const { text } = buffer;
  const caret = Math.min(Math.max(buffer.caret, 0), text.length);
  if (state.mode === 'insert') {
    if (key.key === 'Escape' || (key.ctrl && key.key === '[')) {
      return effect('normal', caret > lineStart(text, caret) ? caret - 1 : caret);
    }
    return null;
  }
  if (state.mode === 'visual' || state.mode === 'visual-line') {
    return visualKey(state, text, caret, key, register, lastFind);
  }
  return normalKey(state.pending, text, caret, key, register, lastFind);
}

function normalKey(
  pending: string,
  text: string,
  at: number,
  key: VimKey,
  register: VimRegister | null,
  lastFind: VimFind | null,
): VimEffect | null {
  const parts = pendingShape.exec(pending) ?? [];
  const first = parts[1];
  const op = parts[2] as Operator | undefined;
  const second = parts[3];
  const prefix = parts[4];
  const g = prefix === 'g';
  const stay = effect('normal', at);
  if (vimModifiers.has(key.key)) {
    return pending === '' ? null : { ...stay, state: waiting('normal', pending) };
  }
  if (key.ctrl) {
    if (key.key === 'r' && pending === '') {
      return { ...stay, history: 'redo' };
    }
    return pending === '' ? null : stay;
  }
  if (key.key === 'Escape') {
    return pending === '' ? null : stay;
  }
  const counted = first !== undefined || second !== undefined;
  const count = Math.min(Number(first ?? 1) * Number(second ?? 1), messageMaxLength);
  if (prefix !== undefined && !g) {
    return characterKey(text, at, op, prefix, key.key, count) ?? stay;
  }
  const name = aliases[key.key] ?? key.key;
  if (g && op === undefined && (name === 'u' || name === 'U' || name === '~')) {
    return { ...stay, state: waiting('normal', pending + name) };
  }
  if (prefix === undefined) {
    if (/^\d$/u.test(name) && (name !== '0' || (op === undefined ? first : second))) {
      return { ...stay, state: waiting('normal', pending + name) };
    }
    if (
      op === undefined &&
      second === undefined &&
      (name === 'd' || name === 'c' || name === 'y')
    ) {
      return { ...stay, state: waiting('normal', pending + name) };
    }
    const takesCharacter =
      name === 'g' ||
      findKinds.has(name) ||
      (name === 'r' && op === undefined) ||
      ((name === 'i' || name === 'a') && op !== undefined);
    if (takesCharacter) {
      return { ...stay, state: waiting('normal', pending + name) };
    }
  }
  if (name.length > 1 && !g) {
    return pending === '' ? null : stay;
  }
  const command = g ? `g${name}` : name;
  if (op !== undefined) {
    if (command === op || (op.length === 2 && command === op.charAt(1))) {
      return operate(text, at, op, lineMotion(text, at, count - 1));
    }
    const motion = motionFor(text, at, command, count, counted, op, lastFind);
    const stuck =
      (command === 'j' || command === 'k') &&
      motion !== null &&
      lineStart(text, motion.to) === lineStart(text, at);
    return motion === null || stuck ? stay : operate(text, at, op, motion);
  }
  const motion = motionFor(text, at, command, count, counted, undefined, lastFind);
  if (motion !== null) {
    return effect('normal', clampNormal(text, motion.to));
  }
  return commandOf(text, at, command, count, register) ?? stay;
}

function characterKey(
  text: string,
  at: number,
  op: Operator | undefined,
  prefix: string,
  char: string,
  count: number,
): VimEffect | null {
  if (!oneCharacter(char)) {
    return null;
  }
  if (prefix === 'r') {
    return replaceCharacters(text, at, char, count);
  }
  if (!isFindKind(prefix)) {
    if (op === undefined) {
      return null;
    }
    const span = textObject(text, at, prefix === 'a', char, count);
    return span === null ? null : operateSpan(text, at, op, span);
  }
  const find: VimFind = { kind: prefix, char };
  const motion = findMotion(text, at, find, count, false);
  if (motion === null) {
    return { ...effect('normal', at), find };
  }
  const moved =
    op === undefined
      ? effect('normal', clampNormal(text, motion.to))
      : operate(text, at, op, motion);
  return { ...moved, find };
}

function replaceCharacters(
  text: string,
  at: number,
  char: string,
  count: number,
): VimEffect | null {
  if (at + count > lineEnd(text, at)) {
    return null;
  }
  return {
    ...effect('normal', at + count - 1),
    changes: [{ start: at, end: at + count, insert: char.repeat(count) }],
  };
}

function operateSpan(text: string, at: number, op: Operator, span: Span): VimEffect {
  if (span.end <= span.start) {
    return op === 'c' ? effect('insert', span.start) : effect('normal', clampNormal(text, at));
  }
  return operate(text, span.start, op, { to: span.end - 1, inclusive: true, linewise: false });
}

function motionFor(
  text: string,
  at: number,
  command: string,
  count: number,
  counted: boolean,
  op: Operator | undefined,
  lastFind: VimFind | null,
): Motion | null {
  if (command === ';' || command === ',') {
    if (lastFind === null) {
      return null;
    }
    const find = command === ',' ? { ...lastFind, kind: reversed[lastFind.kind] } : lastFind;
    return findMotion(text, at, find, count, true);
  }
  return motionOf(text, at, command, count, counted, op);
}

export const vimModifiers: ReadonlySet<string> = new Set([
  'Shift',
  'Control',
  'Alt',
  'Meta',
  'CapsLock',
]);

function waiting(mode: VimMode, pending: string, anchor = 0): VimState {
  return { mode, pending, anchor };
}

const visualPending = /^([1-9]\d*)?([gfFtTiar])?$/u;

const visualAliases: Readonly<Record<string, string>> = {
  ArrowLeft: 'h',
  ArrowRight: 'l',
  ArrowDown: 'j',
  ArrowUp: 'k',
  Home: '0',
  End: '$',
};

function visualKey(
  state: VimState,
  text: string,
  head: number,
  key: VimKey,
  register: VimRegister | null,
  lastFind: VimFind | null,
): VimEffect | null {
  const { anchor, pending } = state;
  const lines = state.mode === 'visual-line';
  const stay = (to = head, from = anchor, mode: VimMode = state.mode, wait = ''): VimEffect =>
    visualEffect(text, mode, from, to, wait);
  const leave = effect('normal', clampNormal(text, head));
  if (vimModifiers.has(key.key)) {
    return stay(head, anchor, state.mode, pending);
  }
  if (key.key === 'Escape' || (key.ctrl && key.key === '[')) {
    return pending === '' ? leave : stay();
  }
  if (key.ctrl) {
    return stay();
  }
  const parts = visualPending.exec(pending) ?? [];
  const first = parts[1];
  const prefix = parts[2];
  const g = prefix === 'g';
  const counted = first !== undefined;
  const count = Math.min(Number(first ?? 1), messageMaxLength);
  if (prefix !== undefined && !g) {
    return visualCharacterKey(text, state.mode, anchor, head, prefix, key.key, count) ?? stay();
  }
  const name = visualAliases[key.key] ?? aliases[key.key] ?? key.key;
  if (prefix === undefined) {
    if (/^\d$/u.test(name) && (name !== '0' || first !== undefined)) {
      return stay(head, anchor, state.mode, pending + name);
    }
    if (name === 'g' || findKinds.has(name) || name === 'i' || name === 'a' || name === 'r') {
      return stay(head, anchor, state.mode, pending + name);
    }
  }
  if (name.length > 1 && !g) {
    return pending === '' && (name === 'Tab' || name === 'Enter') ? null : stay();
  }
  const command = g ? `g${name}` : name;
  const motion = motionFor(text, head, command, count, counted, undefined, lastFind);
  if (motion !== null) {
    return stay(clampNormal(text, motion.to));
  }
  const selected: Motion = { to: head, inclusive: true, linewise: lines };
  const whole: Motion = { to: head, inclusive: true, linewise: true };
  switch (command) {
    case 'v':
      return lines ? stay(head, anchor, 'visual') : leave;
    case 'V':
      return lines ? leave : stay(head, anchor, 'visual-line');
    case 'o':
      return stay(anchor, head);
    case 'd':
    case 'x':
      return operate(text, anchor, 'd', selected);
    case 'D':
    case 'X':
      return operate(text, anchor, 'd', whole);
    case 'c':
    case 's':
      return operate(text, anchor, 'c', selected);
    case 'C':
    case 'S':
    case 'R':
      return operate(text, anchor, 'c', whole);
    case 'y':
      return operate(text, anchor, 'y', selected);
    case 'Y':
      return operate(text, anchor, 'y', whole);
    case 'p':
    case 'P':
      return register === null || register.text === ''
        ? stay()
        : replaceSelection(text, anchor, head, lines, register, command === 'p');
    case 'u':
    case 'U':
    case '~': {
      const kind = command === 'u' ? 'lower' : command === 'U' ? 'upper' : 'toggle';
      const span = visualSpan(text, lines, anchor, head);
      return {
        ...effect('normal', clampNormal(text, span.start)),
        transform: { ...span, kind, char: '' },
      };
    }
    case 'J':
    case 'gJ': {
      const from = Math.min(anchor, head);
      const to = Math.max(anchor, head);
      const lineCount = text.slice(lineStart(text, from), lineEnd(text, to)).split('\n').length;
      const joined = joinLines(text, from, lineCount, command === 'J');
      return joined === null
        ? leave
        : { ...effect('normal', joined.caret), changes: joined.changes };
    }
    default:
      return stay();
  }
}

function visualCharacterKey(
  text: string,
  mode: VimMode,
  anchor: number,
  head: number,
  prefix: string,
  char: string,
  count: number,
): VimEffect | null {
  if (!oneCharacter(char)) {
    return null;
  }
  if (prefix === 'r') {
    const span = visualSpan(text, mode === 'visual-line', anchor, head);
    return {
      ...effect('normal', clampNormal(text, span.start)),
      transform: { ...span, kind: 'fill', char },
    };
  }
  if (!isFindKind(prefix)) {
    const span = textObject(text, head, prefix === 'a', char, count);
    return span === null || span.end <= span.start
      ? null
      : visualEffect(text, 'visual', span.start, span.end - 1, '');
  }
  const find: VimFind = { kind: prefix, char };
  const motion = findMotion(text, head, find, count, false);
  const to = motion === null ? head : clampNormal(text, motion.to);
  return { ...visualEffect(text, mode, anchor, to, ''), find };
}

function visualSpan(text: string, lines: boolean, anchor: number, head: number): Span {
  const from = Math.min(anchor, head);
  const to = Math.max(anchor, head);
  return lines
    ? { start: lineStart(text, from), end: lineEnd(text, to) }
    : { start: from, end: Math.min(text.length, to + 1) };
}

function visualEffect(
  text: string,
  mode: VimMode,
  anchor: number,
  head: number,
  pending: string,
): VimEffect {
  return {
    state: waiting(mode, pending, anchor),
    caret: head,
    changes: [],
    transform: null,
    yank: null,
    history: null,
    selection: visualSpan(text, mode === 'visual-line', anchor, head),
    find: null,
  };
}

function replaceSelection(
  text: string,
  anchor: number,
  head: number,
  lines: boolean,
  register: VimRegister,
  swap: boolean,
): VimEffect {
  const span = visualSpan(text, lines, anchor, head);
  const ownLines = register.linewise && !lines;
  const insert = ownLines ? `\n${register.text}\n` : register.text;
  const caret =
    lines || register.linewise
      ? span.start + (ownLines ? 1 : 0)
      : span.start + Math.max(0, insert.length - 1);
  return {
    ...effect('normal', caret),
    changes: [{ ...span, insert }],
    yank: swap ? { ...span, linewise: lines } : null,
  };
}

const aliases: Readonly<Record<string, string>> = { Backspace: 'h', ' ': 'l', Delete: 'x' };

function motionOf(
  text: string,
  at: number,
  command: string,
  count: number,
  counted: boolean,
  op: Operator | undefined,
): Motion | null {
  const charwise = (to: number, inclusive = false): Motion => ({ to, inclusive, linewise: false });
  switch (command) {
    case 'h':
      return charwise(Math.max(lineStart(text, at), at - count));
    case 'l':
      return charwise(Math.min(lineEnd(text, at), at + count));
    case '0':
      return charwise(lineStart(text, at));
    case '^':
      return charwise(firstNonBlank(text, at));
    case '$':
      return charwise(lineEnd(text, lineDown(text, at, count - 1)));
    case 'w':
    case 'W': {
      const big = command === 'W';
      if (op === 'c' && at < text.length && !blank.test(text.charAt(at))) {
        const sameWord = classIn(text.charAt(at + 1), big) === classIn(text.charAt(at), big);
        const last = at + 1 < text.length && sameWord ? wordEnd(text, at, big) : at;
        return charwise(
          repeat(count - 1, last, (from) => wordEnd(text, from, big)),
          true,
        );
      }
      const to = repeat(count, at, (from) => nextWord(text, from, big));
      const crossed = text.lastIndexOf('\n', to - 1);
      return charwise(op !== undefined && crossed >= at ? crossed : to);
    }
    case 'e':
    case 'E':
      return charwise(
        repeat(count, at, (from) => wordEnd(text, from, command === 'E')),
        true,
      );
    case 'b':
    case 'B':
      return charwise(repeat(count, at, (from) => previousWord(text, from, command === 'B')));
    case 'ge':
    case 'gE':
      return charwise(
        repeat(count, at, (from) => previousWordEnd(text, from, command === 'gE')),
        true,
      );
    case '%': {
      const to = matchingBracket(text, at);
      return to === null ? null : charwise(to, true);
    }
    case 'j':
      return lineMotion(text, at, count);
    case 'k':
      return lineMotion(text, at, -count);
    case 'G':
      return {
        to: firstNonBlank(text, counted ? lineNumbered(text, count) : lineStart(text, text.length)),
        inclusive: false,
        linewise: true,
      };
    case 'gg':
      return {
        to: firstNonBlank(text, lineNumbered(text, counted ? count : 1)),
        inclusive: false,
        linewise: true,
      };
    default:
      return null;
  }
}

function commandOf(
  text: string,
  at: number,
  command: string,
  count: number,
  register: VimRegister | null,
): VimEffect | null {
  const end = lineEnd(text, at);
  switch (command) {
    case 'i':
      return effect('insert', at);
    case 'a':
      return effect('insert', Math.min(at + 1, end));
    case 'I':
      return effect('insert', firstNonBlank(text, at));
    case 'A':
      return effect('insert', end);
    case 'o':
      return { ...effect('insert', end + 1), changes: [{ start: end, end, insert: '\n' }] };
    case 'O': {
      const start = lineStart(text, at);
      return { ...effect('insert', start), changes: [{ start, end: start, insert: '\n' }] };
    }
    case 'x':
      return at >= end
        ? null
        : operate(text, at, 'd', {
            to: Math.min(end, at + count),
            inclusive: false,
            linewise: false,
          });
    case 'X':
      return operate(text, at, 'd', {
        to: Math.max(lineStart(text, at), at - count),
        inclusive: false,
        linewise: false,
      });
    case 'D':
      return operate(text, at, 'd', { to: end, inclusive: false, linewise: false });
    case 'C':
      return operate(text, at, 'c', { to: end, inclusive: false, linewise: false });
    case 's':
      return operate(text, at, 'c', {
        to: Math.min(end, at + count),
        inclusive: false,
        linewise: false,
      });
    case 'S':
      return operate(text, at, 'c', lineMotion(text, at, count - 1));
    case 'Y':
      return operate(text, at, 'y', lineMotion(text, at, count - 1));
    case 'p':
    case 'P':
      return register === null || register.text === ''
        ? null
        : paste(text, at, register, count, command === 'p');
    case 'u':
      return { ...effect('normal', at), history: 'undo' };
    case '~': {
      const stop = Math.min(end, at + count);
      return at >= end
        ? null
        : {
            ...effect('normal', clampNormal(text, stop)),
            transform: { start: at, end: stop, kind: 'toggle', char: '' },
          };
    }
    case 'J':
    case 'gJ': {
      const joined = joinLines(text, at, count, command === 'J');
      return joined === null
        ? null
        : { ...effect('normal', joined.caret), changes: joined.changes };
    }
    case 'v':
      return visualEffect(text, 'visual', at, at, '');
    case 'V':
      return visualEffect(text, 'visual-line', at, at, '');
    default:
      return null;
  }
}

function operate(text: string, at: number, op: Operator, motion: Motion): VimEffect {
  if (isCaseOperator(op)) {
    return changeCase(text, at, op, motion);
  }
  if (motion.linewise) {
    const start = lineStart(text, Math.min(at, motion.to));
    const end = lineEnd(text, Math.max(at, motion.to));
    const yank = { start, end, linewise: true };
    if (op === 'y') {
      return { ...effect('normal', clampNormal(text, Math.min(at, motion.to))), yank };
    }
    if (op === 'c') {
      return { ...effect('insert', start), changes: [{ start, end, insert: '' }], yank };
    }
    const span =
      end < text.length ? { start, end: end + 1 } : { start: Math.max(0, start - 1), end };
    const after = text.slice(0, span.start) + text.slice(span.end);
    const caret = firstNonBlank(after, Math.min(span.start, after.length));
    return {
      ...effect('normal', clampNormal(after, caret)),
      changes: [{ ...span, insert: '' }],
      yank,
    };
  }
  const start = Math.min(at, motion.to);
  const end = Math.min(text.length, Math.max(at, motion.to) + (motion.inclusive ? 1 : 0));
  if (end <= start) {
    return op === 'c' ? effect('insert', at) : effect('normal', clampNormal(text, at));
  }
  const yank = { start, end, linewise: false };
  if (op === 'y') {
    return { ...effect('normal', clampNormal(text, start)), yank };
  }
  const after = text.slice(0, start) + text.slice(end);
  return {
    ...effect(op === 'c' ? 'insert' : 'normal', op === 'c' ? start : clampNormal(after, start)),
    changes: [{ start, end, insert: '' }],
    yank,
  };
}

function changeCase(text: string, at: number, op: CaseOperator, motion: Motion): VimEffect {
  const start = motion.linewise
    ? lineStart(text, Math.min(at, motion.to))
    : Math.min(at, motion.to);
  const end = motion.linewise
    ? lineEnd(text, Math.max(at, motion.to))
    : Math.min(text.length, Math.max(at, motion.to) + (motion.inclusive ? 1 : 0));
  const caret = clampNormal(text, motion.linewise ? Math.min(at, motion.to) : start);
  if (end <= start) {
    return effect('normal', clampNormal(text, at));
  }
  return { ...effect('normal', caret), transform: { start, end, kind: caseKinds[op], char: '' } };
}

function paste(
  text: string,
  at: number,
  register: VimRegister,
  count: number,
  after: boolean,
): VimEffect {
  const fit = Math.ceil(
    messageMaxLength / Math.max(1, register.text.length + (register.linewise ? 1 : 0)),
  );
  const copies = Array.from({ length: Math.min(count, fit) }, () => register.text);
  if (register.linewise) {
    const lines = copies.join('\n');
    if (after) {
      const end = lineEnd(text, at);
      return { ...effect('normal', end + 1), changes: [{ start: end, end, insert: `\n${lines}` }] };
    }
    const start = lineStart(text, at);
    return { ...effect('normal', start), changes: [{ start, end: start, insert: `${lines}\n` }] };
  }
  const insert = copies.join('');
  const emptyLine = lineStart(text, at) === lineEnd(text, at);
  const start = after && !emptyLine ? Math.min(at + 1, lineEnd(text, at)) : at;
  return {
    ...effect('normal', start + insert.length - 1),
    changes: [{ start, end: start, insert }],
  };
}

function effect(mode: VimMode, caret: number): VimEffect {
  return {
    state: waiting(mode, ''),
    caret,
    changes: [],
    transform: null,
    yank: null,
    history: null,
    selection: null,
    find: null,
  };
}
