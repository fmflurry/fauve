import type { DraftPiece } from '@/modules/bots/core/models/composer-draft.model';
import { botNameMaxLength, mascotAppearance } from '@fauve/shared/mascot';
import type { ChipBot } from '@/modules/bots/core/rules/chip-bots';

const chipAttribute = 'data-tag';

export const caretHolder = '\u200b';

const endAttribute = 'data-draft-end';

function isEndMark(node: Node | null): node is HTMLElement {
  return node instanceof HTMLElement && node.nodeName === 'BR' && node.hasAttribute(endAttribute);
}

function endMarks(root: Node): HTMLElement[] {
  return root instanceof Element || root instanceof DocumentFragment
    ? [...root.querySelectorAll<HTMLElement>(`br[${endAttribute}]`)]
    : [];
}

export function withoutHolders(text: string): string {
  return text.replaceAll(caretHolder, '');
}

export type { ChipBot } from '@/modules/bots/core/rules/chip-bots';

type Kind = 'text' | 'chip' | 'break';

type DraftChar = {
  readonly char: string;
  readonly text: string;
  readonly kind: Kind;
  readonly node: Node;
  readonly offset: number;
  readonly at: number;
};

const blocks = new Set([
  'ADDRESS',
  'ARTICLE',
  'ASIDE',
  'BLOCKQUOTE',
  'DD',
  'DIV',
  'DL',
  'DT',
  'FIGCAPTION',
  'FIGURE',
  'FOOTER',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'HEADER',
  'LI',
  'MAIN',
  'NAV',
  'OL',
  'P',
  'PRE',
  'SECTION',
  'TABLE',
  'TD',
  'TH',
  'TR',
  'UL',
]);

const endsName = /[\s\p{P}]/u;
const wordChar = /[\p{L}\p{N}_]/u;

function ownerOf(root: Node): Document {
  return root.ownerDocument ?? document;
}

export function isChip(node: Node | null): node is HTMLElement {
  return (
    node instanceof HTMLElement &&
    node.classList.contains('golem-tag') &&
    node.getAttribute('contenteditable') === 'false' &&
    node.hasAttribute('data-bot-id') &&
    (node.getAttribute(chipAttribute) ?? '').length > 0
  );
}

export function chipName(chip: HTMLElement): string {
  return chip.getAttribute(chipAttribute) ?? '';
}

export function chipBot(chip: HTMLElement): string {
  return chip.getAttribute('data-bot-id') ?? '';
}

function caretOf(root: Node): { container: Node; offset: number } | null {
  const selection = root.ownerDocument?.getSelection() ?? null;
  if (selection === null || selection.rangeCount === 0) {
    return null;
  }
  const range = selection.getRangeAt(0);
  if (!root.contains(range.startContainer)) {
    return null;
  }
  return { container: range.startContainer, offset: range.startOffset };
}

function scan(
  root: Node,
  toCaret: boolean,
  caret = toCaret ? caretOf(root) : null,
): { chars: DraftChar[]; caret: number | null } {
  const chars: DraftChar[] = [];
  let caretRaw: number | null = null;
  let stopped = false;
  const push = (item: Omit<DraftChar, 'at'>): void => {
    chars.push({ ...item, at: chars.length });
  };
  const chipText = (chip: HTMLElement): string => `@${chipName(chip)}`;
  const visit = (node: Node): void => {
    if (stopped) {
      return;
    }
    if (isChip(node)) {
      push({ char: '@', text: chipText(node), kind: 'chip', node, offset: 0 });
      return;
    }
    if (isEndMark(node)) {
      return;
    }
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent ?? '';
      const cut =
        caret !== null && caret.container === node
          ? Math.min(caret.offset, text.length)
          : text.length;
      for (let index = 0; index < cut; index += 1) {
        const char = text.charAt(index);
        if (char === caretHolder) {
          continue;
        }
        const space = char === '\u00a0' ? ' ' : char;
        push({ char: space, text: space, kind: 'text', node, offset: index });
      }
      if (caret !== null && caret.container === node) {
        caretRaw = chars.length;
        stopped = true;
      }
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) {
      return;
    }
    if (node.nodeName === 'BR') {
      push({ char: '\n', text: '\n', kind: 'break', node, offset: 0 });
      return;
    }
    walk(node);
  };
  const walk = (node: Node): void => {
    const children = [...node.childNodes];
    for (let index = 0; index < children.length; index += 1) {
      const child = children[index] as Node;
      if (caret !== null && caret.container === node && index >= caret.offset) {
        caretRaw = chars.length;
        stopped = true;
        return;
      }
      const block = child.nodeType === Node.ELEMENT_NODE && blocks.has(child.nodeName);
      if (block && chars.length > 0 && chars[chars.length - 1]?.char !== '\n') {
        push({ char: '\n', text: '\n', kind: 'break', node, offset: index });
      }
      visit(child);
      if (block) {
        push({ char: '\n', text: '\n', kind: 'break', node, offset: index + 1 });
      }
    }
    if (!stopped && caret !== null && caret.container === node) {
      caretRaw = chars.length;
      stopped = true;
    }
  };
  walk(root);
  return { chars, caret: caretRaw };
}

function clean(chars: readonly DraftChar[]): DraftChar[] {
  const kept: DraftChar[] = [];
  let text = '';
  let breaks = 0;
  for (const item of chars) {
    if (item.kind === 'break') {
      breaks += 1;
      if (text.length === 0 || breaks > 2) {
        continue;
      }
    } else {
      breaks = 0;
    }
    kept.push(item);
    text += item.char;
  }
  while (text.endsWith('\n')) {
    text = text.slice(0, -1);
    kept.pop();
  }
  return kept;
}

export function draftText(root: Node): string {
  return joined(clean(scan(root, false).chars));
}

function joined(kept: readonly DraftChar[]): string {
  let text = '';
  for (let index = 0; index < kept.length; index += 1) {
    const item = kept[index] as DraftChar;
    text += item.text;
    const next = kept[index + 1];
    if (
      item.kind === 'chip' &&
      next !== undefined &&
      (next.kind === 'chip' || wordChar.test(next.char))
    ) {
      text += '\u00a0';
    }
  }
  return text;
}

function viewOf(chars: readonly DraftChar[]): string {
  return chars.map((item) => (item.kind === 'chip' ? '\u0000' : item.char)).join('');
}

export function draftEmpty(root: Node): boolean {
  return draftText(root).trim().length === 0;
}

export function draftLength(root: Node): number {
  return draftText(root).length;
}

function caretIndex(root: Node): number | null {
  const { caret } = scan(root, true);
  if (caret === null) {
    return null;
  }
  return clean(scan(root, false).chars).filter((item) => item.at < caret).length;
}

function readBeforeCaret(root: Node): { readonly view: string } | null {
  const index = caretIndex(root);
  if (index === null) {
    return null;
  }
  return { view: viewOf(clean(scan(root, false).chars).slice(0, index)) };
}

export type TypedTag = {
  readonly start: number;
  readonly query: string;
  readonly view: string;
};

export function typedTag(root: Node): TypedTag | null {
  const before = readBeforeCaret(root);
  if (before === null) {
    return null;
  }
  const start = before.view.lastIndexOf('@');
  if (start === -1 || (start > 0 && wordChar.test(before.view.charAt(start - 1)))) {
    return null;
  }
  const query = before.view.slice(start + 1);
  if (query.includes('\n') || query.length > botNameMaxLength) {
    return null;
  }
  return { start, query, view: before.view };
}

export function couldGrow(view: string, start: number, names: readonly string[]): boolean {
  const typed = view
    .slice(start + 1)
    .trimEnd()
    .toLowerCase();
  return names.some((name) => {
    const lower = name.toLowerCase();
    return lower.startsWith(typed) && lower.length > typed.length;
  });
}

export function nameAtEnd(view: string, start: number, names: readonly string[]): string | null {
  const sorted = [...names].sort((a, b) => b.length - a.length);
  for (const name of sorted) {
    if (name.trim().length === 0) {
      continue;
    }
    const end = start + 1 + name.length;
    if (view.slice(start + 1, end).toLowerCase() !== name.toLowerCase()) {
      continue;
    }
    const next = view.charAt(end);
    if (end >= view.length || endsName.test(next)) {
      return name;
    }
  }
  return null;
}

function pointBefore(item: DraftChar): { node: Node; offset: number } {
  if (item.kind === 'text') {
    return { node: item.node, offset: item.offset };
  }
  if (item.kind === 'break') {
    return { node: item.node, offset: item.offset };
  }
  const parent = item.node.parentNode ?? item.node;
  return { node: parent, offset: [...parent.childNodes].indexOf(item.node as ChildNode) };
}

function pointAfter(root: Node, item: DraftChar): { node: Node; offset: number } {
  if (item.kind === 'text') {
    return { node: item.node, offset: item.offset + 1 };
  }
  if (item.kind === 'break') {
    return { node: item.node, offset: item.offset };
  }
  let node = item.node;
  while (node !== root && node.nextSibling === null && node.parentNode !== null) {
    node = node.parentNode;
  }
  const parent = node === root ? null : node.parentNode;
  return parent === null
    ? { node: root, offset: root.childNodes.length }
    : { node: parent, offset: [...parent.childNodes].indexOf(node as ChildNode) + 1 };
}

function select(root: Node, range: Range): void {
  const selection = root.ownerDocument?.getSelection() ?? null;
  if (selection === null) {
    return;
  }
  selection.removeAllRanges();
  selection.addRange(range);
}

function rangeOf(root: Node, start: number, end: number): Range | null {
  const chars = clean(scan(root, false).chars);
  if (start < 0 || end <= start || end > chars.length) {
    return null;
  }
  const first = pointBefore(chars[start] as DraftChar);
  const last = pointAfter(root, chars[end - 1] as DraftChar);
  const range = ownerOf(root).createRange();
  range.setStart(first.node, first.offset);
  range.setEnd(last.node, last.offset);
  return range;
}

export function insertText(root: Node, text: string): boolean {
  const selection = root.ownerDocument?.getSelection() ?? null;
  if (selection === null || selection.rangeCount === 0) {
    return false;
  }
  const range = selection.getRangeAt(0);
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) {
    return false;
  }
  range.deleteContents();
  const node = ownerOf(root).createTextNode(text);
  range.insertNode(node);
  const after = ownerOf(root).createRange();
  after.setStart(node, text.length);
  after.collapse(true);
  select(root, after);
  return true;
}

export function caretIntoDraft(root: Node): void {
  if (caretOf(root) !== null) {
    return;
  }
  const end = ownerOf(root).createRange();
  const point = endOf(root);
  end.setStart(point.node, point.offset);
  end.collapse(true);
  select(root, end);
}

function endOf(root: Node): Point {
  const mark = endMarks(root).at(-1);
  return mark === undefined || mark.parentNode === null
    ? { node: root, offset: root.childNodes.length }
    : { node: mark.parentNode, offset: indexOf(mark) };
}

function markDraftEnd(root: Node): void {
  const last = scan(root, false).chars.at(-1);
  const after = last?.kind === 'text' && last.char === '\n' ? last.node : null;
  const marks = endMarks(root);
  const kept = after !== null && isEndMark(after.nextSibling) ? after.nextSibling : null;
  for (const mark of marks) {
    if (mark !== kept) {
      mark.remove();
    }
  }
  if (after !== null && kept === null) {
    const mark = ownerOf(root).createElement('br');
    mark.setAttribute(endAttribute, '');
    after.parentNode?.insertBefore(mark, after.nextSibling);
  }
}

/** Where the caret is in the draft: a point that stays in place while the draft around it changes. */
export function caretRange(root: Node): Range | null {
  if (caretOf(root) === null) {
    return null;
  }
  const range = root.ownerDocument?.getSelection()?.getRangeAt(0).cloneRange() ?? null;
  range?.collapse(false);
  return range;
}

/**
 * Adds words at a point, or at the end, and returns the point after them. Only a caret in use at
 * that very point follows: moving any other one takes the focus or breaks up what is being typed.
 */
export function insertWords(root: Node, point: Range | null, words: string, room: number): Range {
  const document = ownerOf(root);
  const at = point ?? document.createRange();
  // A draft written anew, as by an undo, throws the point back to its start.
  if (!root.contains(at.startContainer) || (at.startContainer === root && at.startOffset === 0)) {
    const end = endOf(root);
    at.setStart(end.node, end.offset);
    at.collapse(true);
  }
  const index = indexAt(root, at);
  const follows =
    document.activeElement === root &&
    document.getSelection()?.isCollapsed === true &&
    draftCaret(root) === index;
  const view = draftView(root);
  const lead = /\S$/u.test(view.slice(0, index)) ? ' ' : '';
  const trail = /^[^\s\p{P}]/u.test(view.slice(index)) ? ' ' : '';
  const text = (lead + words + trail).slice(0, room);
  const { startContainer: node, startOffset: offset } = at;
  // WebKit leaves a caret behind when the text node it is in gets split.
  if (isText(node) && offset < node.length) {
    node.insertData(offset, text);
  } else {
    at.insertNode(document.createTextNode(text));
  }
  moveTo(root, at, index + Math.min(text.length, lead.length + words.length));
  if (follows) {
    select(root, at.cloneRange());
  }
  return at;
}

/** How much of the draft is before a point, counted as in its view. */
function indexAt(root: Node, point: Range): number {
  const at = { container: point.startContainer, offset: point.startOffset };
  return scan(root, true, at).caret ?? 0;
}

function moveTo(root: Node, point: Range, index: number): void {
  const chars = scan(root, false).chars;
  const last = chars[index - 1];
  const to = last?.kind === 'text' ? pointAfter(root, last) : pointAt(root, chars, index);
  point.setStart(to.node, to.offset);
  point.collapse(true);
}

export function selectedDraftLength(root: Node): number {
  const selection = root.ownerDocument?.getSelection() ?? null;
  if (selection === null || selection.rangeCount === 0 || selection.isCollapsed) {
    return 0;
  }
  const range = selection.getRangeAt(0);
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) {
    return 0;
  }
  const host = ownerOf(root).createElement('div');
  host.append(range.cloneContents());
  return draftText(host).length;
}

export function chipOver(
  root: Node,
  start: number,
  end: number,
  bot: ChipBot,
  placeCaret = true,
): HTMLElement | null {
  const range = rangeOf(root, start, end);
  if (range === null) {
    return null;
  }
  const chip = buildChip(ownerOf(root), bot);
  range.deleteContents();
  range.insertNode(chip);
  for (const side of [chip.previousSibling, chip.nextSibling]) {
    if (side !== null && side.nodeType === Node.TEXT_NODE && (side.textContent ?? '') === '') {
      side.remove();
    }
  }
  let next = chip.nextSibling;
  const mark = isText(next) ? withoutHolders(next.data).charAt(0) : '';
  const besideMark = mark !== '' && !/\s/.test(mark);
  if (!besideMark && mark !== ' ') {
    const space = ownerOf(root).createTextNode(' ');
    chip.after(space);
    next = space;
  }
  if (placeCaret && next !== null) {
    const caret = ownerOf(root).createRange();
    caret.setStart(next, next.nodeType === Node.TEXT_NODE ? 1 : 0);
    caret.collapse(true);
    select(root, caret);
  }
  return chip;
}

export function textOver(root: Node, start: number, end: number, text: string): boolean {
  const range = rangeOf(root, start, end);
  if (range === null) {
    return false;
  }
  range.deleteContents();
  const node = ownerOf(root).createTextNode(text);
  range.insertNode(node);
  const after = ownerOf(root).createRange();
  after.setStart(node, text.length);
  after.collapse(true);
  select(root, after);
  return true;
}

function chipFrom(node: Node, offset: number, forward: boolean): HTMLElement | null {
  let candidate: Node | null;
  if (node.nodeType === Node.TEXT_NODE) {
    const text = node.textContent ?? '';
    const between = forward ? text.slice(offset) : text.slice(0, offset);
    if (withoutHolders(between).length > 0) {
      return null;
    }
    candidate = forward ? node.nextSibling : node.previousSibling;
  } else {
    candidate = forward ? (node.childNodes[offset] ?? null) : (node.childNodes[offset - 1] ?? null);
  }
  while (
    candidate !== null &&
    candidate.nodeType === Node.TEXT_NODE &&
    withoutHolders(candidate.textContent ?? '').length === 0
  ) {
    candidate = forward ? candidate.nextSibling : candidate.previousSibling;
  }
  return isChip(candidate) ? candidate : null;
}

export function chipBeside(root: Node, forward: boolean): HTMLElement | null {
  const selection = root.ownerDocument?.getSelection() ?? null;
  if (selection === null || selection.rangeCount === 0 || !selection.isCollapsed) {
    return null;
  }
  const range = selection.getRangeAt(0);
  if (!root.contains(range.startContainer)) {
    return null;
  }
  return chipFrom(range.startContainer, range.startOffset, forward);
}

type Point = { readonly node: Node; readonly offset: number };

function indexOf(node: Node): number {
  return node.parentNode === null ? 0 : [...node.parentNode.childNodes].indexOf(node as ChildNode);
}

function pointPast(chip: HTMLElement, forward: boolean): Point {
  const side = forward ? chip.nextSibling : chip.previousSibling;
  if (side !== null && side.nodeType === Node.TEXT_NODE) {
    const text = side.textContent ?? '';
    if (forward) {
      return { node: side, offset: text.startsWith(caretHolder) ? 1 : 0 };
    }
    return { node: side, offset: text.endsWith(caretHolder) ? text.length - 1 : text.length };
  }
  const parent = chip.parentNode ?? chip;
  return { node: parent, offset: indexOf(chip) + (forward ? 1 : 0) };
}

export function stepOverChip(root: Node, forward: boolean, extend: boolean): boolean {
  const selection = root.ownerDocument?.getSelection() ?? null;
  if (selection === null || selection.rangeCount === 0 || selection.focusNode === null) {
    return false;
  }
  if (!extend && !selection.isCollapsed) {
    return false;
  }
  if (!root.contains(selection.focusNode) || !root.contains(selection.anchorNode)) {
    return false;
  }
  const chip = chipFrom(selection.focusNode, selection.focusOffset, forward);
  if (chip === null) {
    return false;
  }
  const point = pointPast(chip, forward);
  if (extend) {
    selection.extend(point.node, point.offset);
  } else {
    selection.collapse(point.node, point.offset);
  }
  return true;
}

function isText(node: Node | null): node is Text {
  return node !== null && node.nodeType === Node.TEXT_NODE;
}

function holderOnly(node: Text): boolean {
  return node.data.length > 0 && withoutHolders(node.data).length === 0;
}

export function overWholeChips(root: Node, range: Range): boolean {
  const first = insideChip(root, range.startContainer);
  if (first !== null) {
    range.setStartBefore(first);
  }
  const last = insideChip(root, range.endContainer);
  if (last !== null) {
    range.setEndAfter(last);
  }
  return first !== null || last !== null;
}

function insideChip(root: Node, node: Node): HTMLElement | null {
  for (let at: Node | null = node; at !== null && at !== root; at = at.parentNode) {
    if (isChip(at)) {
      return at;
    }
  }
  return null;
}

function settledPoint(root: Node, from: Point): Point {
  let { node, offset } = from;
  const chip = insideChip(root, node);
  if (chip !== null) {
    node = chip.parentNode ?? root;
    offset = indexOf(chip) + 1;
  }
  if (node.nodeType === Node.ELEMENT_NODE) {
    const before = node.childNodes[offset - 1] ?? null;
    const after = node.childNodes[offset] ?? null;
    if (isText(after) && (isChip(before) || holderOnly(after))) {
      node = after;
      offset = 0;
    } else if (isText(before) && (isChip(after) || holderOnly(before))) {
      node = before;
      offset = before.data.length;
    }
  }
  if (!isText(node)) {
    return { node, offset };
  }
  const text = node.data;
  if (offset === text.length && isEndMark(node.nextSibling) && node.parentNode !== null) {
    return { node: node.parentNode, offset: indexOf(node) + 1 };
  }
  const afterChip = isChip(node.previousSibling);
  if (offset === 0 && afterChip && text.startsWith(caretHolder)) {
    return { node, offset: 1 };
  }
  const lone = afterChip && text === caretHolder;
  if (offset === text.length && !lone && isChip(node.nextSibling) && text.endsWith(caretHolder)) {
    return { node, offset: text.length - 1 };
  }
  return { node, offset };
}

export function settleCaret(root: Node): void {
  const selection = root.ownerDocument?.getSelection() ?? null;
  if (selection === null || selection.rangeCount === 0 || !selection.isCollapsed) {
    return;
  }
  const node = selection.focusNode;
  if (node === null || !root.contains(node)) {
    return;
  }
  const point = settledPoint(root, { node, offset: selection.focusOffset });
  if (point.node !== node || point.offset !== selection.focusOffset) {
    selection.collapse(point.node, point.offset);
  }
}

function textNodes(root: Node): Text[] {
  const found: Text[] = [];
  const walk = (node: Node): void => {
    for (const child of node.childNodes) {
      if (isText(child)) {
        found.push(child);
      } else if (!isChip(child)) {
        walk(child);
      }
    }
  };
  walk(root);
  return found;
}

function chipsOf(root: Node): HTMLElement[] {
  const found: HTMLElement[] = [];
  const walk = (node: Node): void => {
    for (const child of node.childNodes) {
      if (isChip(child)) {
        found.push(child);
      } else {
        walk(child);
      }
    }
  };
  walk(root);
  return found;
}

/** `kept` is a point that stays where it is in the text, though the text nodes are written anew. */
export function settleDraft(root: Node, kept: Range | null = null): void {
  const index = kept !== null && root.contains(kept.startContainer) ? indexAt(root, kept) : 0;
  const selection = root.ownerDocument?.getSelection() ?? null;
  const ends =
    selection !== null && selection.rangeCount > 0 && selection.anchorNode !== null
      ? {
          anchor: { node: selection.anchorNode, offset: selection.anchorOffset },
          focus: {
            node: selection.focusNode ?? selection.anchorNode,
            offset: selection.focusOffset,
          },
        }
      : null;
  const held = ends !== null && root.contains(ends.anchor.node) && root.contains(ends.focus.node);
  let anchor = held ? ends.anchor : null;
  let focus = held ? ends.focus : null;
  let moved = false;
  const rewrite = (node: Text, text: string, lead: number): void => {
    const carry = (point: Point | null): Point | null => {
      if (point === null || point.node !== node) {
        return point;
      }
      moved = true;
      const words = withoutHolders(node.data.slice(0, point.offset)).length;
      return { node, offset: Math.min(text.length, lead + words) };
    };
    const nextAnchor = carry(anchor);
    const nextFocus = carry(focus);
    node.data = text;
    anchor = nextAnchor;
    focus = nextFocus;
  };
  for (const node of textNodes(root)) {
    const words = withoutHolders(node.data);
    const startsLine = words.length === 0 || words.startsWith('\n');
    const endsLine = words.length === 0 || words.endsWith('\n');
    const lead = isChip(node.previousSibling) && startsLine;
    const trail = isChip(node.nextSibling) && endsLine;
    const text =
      words.length === 0
        ? lead || trail
          ? caretHolder
          : ''
        : `${lead ? caretHolder : ''}${words}${trail ? caretHolder : ''}`;
    if (text !== node.data) {
      rewrite(node, text, lead && words.length > 0 ? 1 : 0);
    }
    if (node.data === '' && anchor?.node !== node && focus?.node !== node) {
      node.remove();
    }
  }
  for (const chip of chipsOf(root)) {
    if (!isText(chip.previousSibling)) {
      chip.before(ownerOf(root).createTextNode(caretHolder));
    }
    if (!isText(chip.nextSibling)) {
      chip.after(ownerOf(root).createTextNode(caretHolder));
    }
  }
  if (moved && selection !== null && anchor !== null && focus !== null) {
    selection.setBaseAndExtent(anchor.node, anchor.offset, focus.node, focus.offset);
  }
  markDraftEnd(root);
  settleCaret(root);
  if (kept !== null && index > 0) {
    moveTo(root, kept, index);
  }
}

export function removeChip(root: Node, chip: HTMLElement): void {
  dropHolder(chip.previousSibling, false);
  dropHolder(chip.nextSibling, true);
  const range = ownerOf(root).createRange();
  range.setStartBefore(chip);
  range.collapse(true);
  const next = textOf(chip.nextSibling);
  const previous = textOf(chip.previousSibling);
  if (next.startsWith(' ')) {
    if (previous === '' || previous.endsWith(' ')) {
      trimStart(chip.nextSibling);
    }
  } else if (next === '' && previous.endsWith(' ')) {
    trimEnd(chip.previousSibling);
  }
  chip.remove();
  select(root, range);
}

function dropHolder(node: Node | null, atStart: boolean): void {
  if (!isText(node)) {
    return;
  }
  if (atStart ? node.data.startsWith(caretHolder) : node.data.endsWith(caretHolder)) {
    node.deleteData(atStart ? 0 : node.data.length - 1, 1);
  }
  if (node.data.length === 0) {
    node.remove();
  }
}

function textOf(node: Node | null): string {
  return node !== null && node.nodeType === Node.TEXT_NODE ? (node.textContent ?? '') : '';
}

function trimStart(node: Node | null): void {
  if (node !== null && node.nodeType === Node.TEXT_NODE) {
    const text = (node.textContent ?? '').slice(1);
    node.textContent = text;
    if (text.length === 0) {
      node.parentNode?.removeChild(node);
    }
  }
}

function trimEnd(node: Node | null): void {
  if (node !== null && node.nodeType === Node.TEXT_NODE) {
    const text = (node.textContent ?? '').slice(0, -1);
    node.textContent = text;
    if (text.length === 0) {
      node.parentNode?.removeChild(node);
    }
  }
}

function buildChip(document: Document, bot: ChipBot): HTMLElement {
  const chip = document.createElement('span');
  chip.className = 'golem-tag';
  chip.setAttribute(chipAttribute, bot.name);
  chip.setAttribute('data-bot-id', bot.id);
  chip.setAttribute('contenteditable', 'false');
  chip.style.setProperty('--bot-edge', mascotAppearance(bot.id, bot.appearance).eyes);
  const at = document.createElement('span');
  at.className = 'golem-tag-at';
  at.textContent = '@';
  const avatar = document.createElement('fauve-bot-avatar');
  const name = document.createElement('span');
  name.className = 'golem-tag-name';
  name.textContent = bot.name;
  chip.append(at, avatar, name);
  return chip;
}

export function draftView(root: Node): string {
  return viewOf(scan(root, false).chars);
}

export function draftCaret(root: Node): number | null {
  return scan(root, true).caret;
}

export function draftSlice(root: Node, start: number, end: number): string {
  return joined(scan(root, false).chars.slice(start, end));
}

function pointAt(root: Node, chars: readonly DraftChar[], index: number): Point {
  const item = chars[index];
  if (item === undefined) {
    return endOf(root);
  }
  if (item.kind === 'break' && item.node.nodeName === 'BR') {
    return { node: item.node.parentNode ?? root, offset: indexOf(item.node) };
  }
  return pointBefore(item);
}

export function placeDraftCaret(root: Node, index: number): void {
  const chars = scan(root, false).chars;
  const point = pointAt(root, chars, Math.min(Math.max(index, 0), chars.length));
  const selection = root.ownerDocument?.getSelection() ?? null;
  selection?.collapse(point.node, point.offset);
  settleCaret(root);
}

export function selectDraft(root: Node, start: number, end: number, backward: boolean): void {
  const chars = scan(root, false).chars;
  const from = pointAt(root, chars, Math.min(Math.max(start, 0), chars.length));
  const to = pointAt(root, chars, Math.min(Math.max(end, start), chars.length));
  const selection = root.ownerDocument?.getSelection() ?? null;
  if (backward) {
    selection?.setBaseAndExtent(to.node, to.offset, from.node, from.offset);
  } else {
    selection?.setBaseAndExtent(from.node, from.offset, to.node, to.offset);
  }
}

export function cursorRange(root: Node): Range | null {
  const selection = root.ownerDocument?.getSelection() ?? null;
  if (selection === null || selection.rangeCount === 0 || !selection.isCollapsed) {
    return null;
  }
  const caret = draftCaret(root);
  const item = caret === null ? undefined : scan(root, false).chars[caret];
  if (item === undefined || item.char === '\n') {
    return null;
  }
  const range = ownerOf(root).createRange();
  if (item.kind === 'chip') {
    range.selectNode(item.node);
  } else {
    range.setStart(item.node, item.offset);
    range.setEnd(item.node, item.offset + 1);
  }
  return range;
}

export function transformDraft(
  root: Node,
  start: number,
  end: number,
  map: (char: string) => string,
): void {
  for (const item of scan(root, false).chars.slice(start, end)) {
    if (item.kind !== 'text' || item.char === '\n' || !(item.node instanceof Text)) {
      continue;
    }
    const current = item.node.data.charAt(item.offset);
    const next = map(current);
    if (next.length === 1 && next !== current) {
      item.node.replaceData(item.offset, 1, next);
    }
  }
}

export function replaceDraft(root: Node, start: number, end: number, insert: string): void {
  const chars = scan(root, false).chars;
  const from = pointAt(root, chars, start);
  const to = end > start ? pointAt(root, chars, end) : from;
  const range = ownerOf(root).createRange();
  range.setStart(from.node, from.offset);
  range.setEnd(to.node, to.offset);
  range.deleteContents();
  if (insert.length > 0) {
    range.insertNode(ownerOf(root).createTextNode(insert));
  }
}

export type { DraftPiece } from '@/modules/bots/core/models/composer-draft.model';

export function draftPieces(root: Node): DraftPiece[] {
  return piecesOf(scan(root, false).chars);
}

function piecesOf(chars: readonly DraftChar[]): DraftPiece[] {
  const pieces: DraftPiece[] = [];
  let text = '';
  for (const item of chars) {
    if (item.kind === 'chip' && item.node instanceof HTMLElement) {
      if (text.length > 0) {
        pieces.push(text);
        text = '';
      }
      pieces.push({ id: chipBot(item.node), name: chipName(item.node) });
    } else {
      text += item.char;
    }
  }
  if (text.length > 0) {
    pieces.push(text);
  }
  return pieces;
}

const lineElements = [
  `br:not([${endAttribute}])`,
  ...[...blocks].map((name) => name.toLowerCase()),
].join(',');

export function flattenDraft(
  root: HTMLElement,
  botOf: (piece: { readonly id: string; readonly name: string }) => ChipBot,
): boolean {
  if (root.querySelector(lineElements) === null) {
    return false;
  }
  const caret = caretIndex(root);
  restoreDraft(root, piecesOf(clean(scan(root, false).chars)), botOf);
  if (caret !== null) {
    placeDraftCaret(root, caret);
  }
  return true;
}

export function restoreDraft(
  root: HTMLElement,
  pieces: readonly DraftPiece[],
  botOf: (piece: { readonly id: string; readonly name: string }) => ChipBot,
): void {
  const document = ownerOf(root);
  root.replaceChildren(
    ...pieces.map((piece) =>
      typeof piece === 'string'
        ? document.createTextNode(piece)
        : buildChip(document, botOf(piece)),
    ),
  );
}
