import { translate } from '@/core/i18n';
import { browserPasteMaxLength } from '@fauve/shared';

export type ClipboardShortcut = 'copy' | 'cut' | 'paste';

export const browserPasteTotalMax = 100_000;

export function clipboardShortcut(event: {
  readonly key: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
}): ClipboardShortcut | null {
  if (event.altKey || (!event.ctrlKey && !event.metaKey)) {
    return null;
  }
  switch (event.key.toLowerCase()) {
    case 'c':
      return 'copy';
    case 'x':
      return 'cut';
    case 'v':
      return 'paste';
    default:
      return null;
  }
}

export interface PasteData {
  getData(format: string): string;
  readonly items?: ArrayLike<{ readonly kind: string; readonly type: string }>;
}

export function pasteEventText(data: PasteData | null | undefined): string {
  if (!data) {
    return '';
  }
  for (const format of ['text/plain', 'text']) {
    const text = readFormat(data, format);
    if (text.length > 0) {
      return text;
    }
  }
  return readFormat(data, 'text/uri-list')
    .split(/\r?\n/)
    .filter((line) => line.length > 0 && !line.startsWith('#'))
    .join('\n');
}

export function firstStringItem(data: PasteData | null | undefined): number {
  const items = data?.items;
  if (!items) {
    return -1;
  }
  for (let index = 0; index < items.length; index += 1) {
    if (items[index]?.kind === 'string') {
      return index;
    }
  }
  return -1;
}

function readFormat(data: PasteData, format: string): string {
  try {
    return data.getData(format) ?? '';
  } catch {
    return '';
  }
}

export function pasteParts(text: string): readonly string[] | null {
  const clean = text.replace(/\r\n?/g, '\n').replace(/[^\P{Cc}\t\n]/gu, '');
  if (clean.length > browserPasteTotalMax) {
    return null;
  }
  const parts: string[] = [];
  let at = 0;
  while (at < clean.length) {
    let end = Math.min(at + browserPasteMaxLength, clean.length);
    if (end < clean.length && isHighSurrogate(clean.charCodeAt(end - 1))) {
      end -= 1;
    }
    parts.push(clean.slice(at, end));
    at = end;
  }
  return parts;
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

export function copiedNotice(
  action: 'copy' | 'cut',
  copied: { readonly text: string; readonly truncated: boolean },
): string {
  if (copied.text.length === 0) {
    return translate('Nothing is selected in the page');
  }
  const count = [...copied.text].length;
  const what = `${count} character${count === 1 ? '' : 's'}`;
  const verb = action === 'cut' ? translate('Cut') : translate('Copied');
  return copied.truncated ? translate('{0} the first {1}', verb, what) : `${verb} ${what}`;
}
