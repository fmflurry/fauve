import { browserPasteMaxLength } from '@fauve/shared';
import {
  browserPasteTotalMax,
  clipboardShortcut,
  copiedNotice,
  firstStringItem,
  pasteEventText,
  pasteParts,
} from '@/modules/bots/core/rules/browser-clipboard';

const keys = { ctrlKey: false, metaKey: false, altKey: false };

describe('clipboardShortcut', () => {
  it('names copy, cut, and paste with Ctrl or Cmd, Shift allowed', () => {
    expect(clipboardShortcut({ ...keys, key: 'c', ctrlKey: true })).toBe('copy');
    expect(clipboardShortcut({ ...keys, key: 'x', metaKey: true })).toBe('cut');
    expect(clipboardShortcut({ ...keys, key: 'V', ctrlKey: true })).toBe('paste');
  });

  it('leaves plain letters, Alt, and other shortcuts to typing', () => {
    expect(clipboardShortcut({ ...keys, key: 'c' })).toBeNull();
    expect(clipboardShortcut({ ...keys, key: 'c', ctrlKey: true, altKey: true })).toBeNull();
    expect(clipboardShortcut({ ...keys, key: 'a', ctrlKey: true })).toBeNull();
    expect(clipboardShortcut({ ...keys, key: 'r', metaKey: true })).toBeNull();
  });
});

describe('pasteParts', () => {
  it('turns Windows and old Mac line ends into line feeds and drops other control characters', () => {
    expect(pasteParts('one\r\ntwo\rthree\n\tfour\u0007\u001b[0m')).toEqual([
      'one\ntwo\nthree\n\tfour[0m',
    ]);
  });

  it('gives nothing to paste for an empty or control-only clipboard', () => {
    expect(pasteParts('')).toEqual([]);
    expect(pasteParts('\u0000\u0007')).toEqual([]);
  });

  it('splits a long paste into parts the gateway takes, never inside a character', () => {
    const text = 'a'.repeat(browserPasteMaxLength - 1) + '🙂' + 'b'.repeat(10);
    const parts = pasteParts(text);
    expect(parts).not.toBeNull();
    expect(parts?.join('')).toBe(text);
    expect(parts?.every((part) => part.length <= browserPasteMaxLength)).toBe(true);
    expect(parts?.[0]?.length).toBe(browserPasteMaxLength - 1);
    expect(parts?.[1]?.startsWith('🙂')).toBe(true);
  });

  it('refuses a paste longer than the whole limit', () => {
    expect(pasteParts('x'.repeat(browserPasteTotalMax))?.length).toBeGreaterThan(1);
    expect(pasteParts('x'.repeat(browserPasteTotalMax + 1))).toBeNull();
  });
});

describe('copiedNotice', () => {
  it('counts characters, never shows the text, and says when it was cut short', () => {
    expect(copiedNotice('copy', { text: 'secret 🙂', truncated: false })).toBe(
      'Copied 8 characters',
    );
    expect(copiedNotice('cut', { text: 'a', truncated: false })).toBe('Cut 1 character');
    expect(copiedNotice('copy', { text: 'abc', truncated: true })).toBe(
      'Copied the first 3 characters',
    );
    expect(copiedNotice('copy', { text: '', truncated: false })).toBe(
      'Nothing is selected in the page',
    );
  });
});

describe('pasteEventText (ADR 0238)', () => {
  const data = (formats: Record<string, string>, items: { kind: string; type: string }[] = []) => ({
    getData: (format: string) => formats[format] ?? '',
    items,
  });

  it('reads text/plain first', () => {
    expect(pasteEventText(data({ 'text/plain': 'plain', text: 'other' }))).toBe('plain');
  });

  it('falls back to text when iOS leaves text/plain empty', () => {
    expect(pasteEventText(data({ 'text/plain': '', text: 'from a pinch' }))).toBe('from a pinch');
  });

  it('falls back to a uri list without its comment lines', () => {
    expect(
      pasteEventText(
        data({ 'text/uri-list': '# a comment\r\nhttps://a.example/\nhttps://b.example/' }),
      ),
    ).toBe('https://a.example/\nhttps://b.example/');
  });

  it('is empty when no format answers, or when there is no data', () => {
    expect(pasteEventText(data({}))).toBe('');
    expect(pasteEventText(null)).toBe('');
    expect(
      pasteEventText({
        getData: () => {
          throw new Error('unknown format');
        },
      }),
    ).toBe('');
  });

  it('finds the first string item, never a file', () => {
    expect(
      firstStringItem(
        data({}, [
          { kind: 'file', type: 'image/png' },
          { kind: 'string', type: 'text/html' },
        ]),
      ),
    ).toBe(1);
    expect(firstStringItem(data({}, [{ kind: 'file', type: 'image/png' }]))).toBe(-1);
    expect(firstStringItem(undefined)).toBe(-1);
  });
});
