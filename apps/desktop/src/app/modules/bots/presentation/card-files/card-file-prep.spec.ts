import { describe, expect, it } from 'vitest';
import {
  clipboardCardFiles,
  pastedFileName,
  takePastedFiles,
} from '@/modules/bots/presentation/card-files/card-file-prep';

const now = new Date('2026-11-28T09:05:07.123Z');

type Clip = {
  readonly items?: { kind: string; type: string; getAsFile: () => File | null }[];
  readonly files?: File[];
  readonly text?: string;
};

function paste({ items = [], files = [], text = '' }: Clip): ClipboardEvent {
  const event = new Event('paste', { cancelable: true }) as ClipboardEvent;
  Object.defineProperty(event, 'clipboardData', {
    value: { items, files, getData: (kind: string) => (kind === 'text/plain' ? text : '') },
  });
  return event;
}

function item(file: File) {
  return { kind: 'file', type: file.type, getAsFile: () => file };
}

describe('pastedFileName', () => {
  it('names a screenshot with no name for when it was pasted', () => {
    expect(pastedFileName(new File(['x'], '', { type: 'image/png' }), now)).toBe(
      'pasted-image-20261128-090507.png',
    );
  });

  it('renames the "image.png" a browser makes up for a screenshot', () => {
    expect(pastedFileName(new File(['x'], 'image.png', { type: 'image/png' }), now)).toBe(
      'pasted-image-20261128-090507.png',
    );
    expect(pastedFileName(new File(['x'], 'image.jpeg', { type: 'image/jpeg' }), now)).toBe(
      'pasted-image-20261128-090507.jpg',
    );
  });

  it('keeps a real name, and names a nameless file of another kind', () => {
    expect(pastedFileName(new File(['x'], 'wall.png', { type: 'image/png' }), now)).toBe(
      'wall.png',
    );
    expect(pastedFileName(new File(['x'], 'quote.pdf', { type: 'application/pdf' }), now)).toBe(
      'quote.pdf',
    );
    expect(pastedFileName(new File(['x'], '', { type: 'application/pdf' }), now)).toBe(
      'pasted-file-20261128-090507.pdf',
    );
    expect(pastedFileName(new File(['x'], '', { type: '' }), now)).toBe(
      'pasted-file-20261128-090507.bin',
    );
  });
});

describe('clipboardCardFiles', () => {
  it('takes every file a paste carries, named, and keeps their bytes and type', async () => {
    const shot = new File(['png'], '', { type: 'image/png' });
    const pdf = new File(['%PDF'], 'quote.pdf', { type: 'application/pdf' });
    const files = clipboardCardFiles(paste({ items: [item(shot), item(pdf)] }), now);
    expect(files.map((file) => [file.name, file.type])).toEqual([
      ['pasted-image-20261128-090507.png', 'image/png'],
      ['quote.pdf', 'application/pdf'],
    ]);
    expect(await files[0]?.text()).toBe('png');
    expect(files[1]).toBe(pdf);
  });

  it('reads clipboardData.files when items carries no file, and never both', () => {
    const pdf = new File(['%PDF'], 'quote.pdf', { type: 'application/pdf' });
    expect(clipboardCardFiles(paste({ files: [pdf] }), now)).toEqual([pdf]);
    expect(clipboardCardFiles(paste({ items: [item(pdf)], files: [pdf] }), now)).toEqual([pdf]);
  });

  it('takes nothing from a paste of words', () => {
    const words = { kind: 'string', type: 'text/plain', getAsFile: () => null };
    expect(clipboardCardFiles(paste({ items: [words], text: 'hello' }), now)).toEqual([]);
  });
});

describe('takePastedFiles', () => {
  it('leaves a paste of words to the field', () => {
    const event = paste({ text: 'hello' });
    expect(takePastedFiles(event)).toBeNull();
    expect(event.defaultPrevented).toBe(false);
  });

  it('stops the browser paste of a file and hands back the prepared files', async () => {
    const pdf = new File(['%PDF'], 'quote.pdf', { type: 'application/pdf' });
    const event = paste({ items: [item(pdf)], text: 'quote.pdf' });
    const taken = takePastedFiles(event);
    expect(event.defaultPrevented).toBe(true);
    expect((await taken)?.map((file) => file.name)).toEqual(['quote.pdf']);
  });
});
