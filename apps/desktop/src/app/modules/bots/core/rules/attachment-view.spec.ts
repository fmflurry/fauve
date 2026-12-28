import { describe, expect, it } from 'vitest';
import { decodeText, textFormat, textView } from './attachment-view';

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

describe('attachment view', () => {
  it('reads UTF-8 text and refuses binary bytes', () => {
    expect(decodeText(bytes('Fonctionnalités à venir'))).toBe('Fonctionnalités à venir');
    expect(decodeText(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x00, 0x01]))).toBeNull();
    expect(decodeText(new Uint8Array([0xff, 0xfe, 0x41]))).toBeNull();
  });

  it('reads a markdown file and a bare label as markdown, any other name as plain text', () => {
    expect(textFormat('handoff.md')).toBe('markdown');
    expect(textFormat('NOTES.MARKDOWN')).toBe('markdown');
    expect(textFormat('Handoff — prochaines fonctionnalités Fauve')).toBe('markdown');
    expect(textFormat('data.json')).toBe('text');
    expect(textFormat('export.csv')).toBe('text');
  });

  it('gives the text with its format, or nothing for a binary file', () => {
    expect(textView('plan.md', bytes('# Plan'))).toEqual({ format: 'markdown', text: '# Plan' });
    expect(textView('long.md', bytes('a'.repeat(200_001)))?.format).toBe('text');
    expect(textView('archive.zip', new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00]))).toBeNull();
  });
});
