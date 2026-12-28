import { describe, expect, it } from 'vitest';
import {
  attachmentRefusal,
  ownerFilesOf,
  photoName,
  transferFiles,
  uniqueNames,
  type ComposerAttachment,
} from '@/modules/bots/presentation/chat-composer/composer-attachments';

const item = (id: number, name: string, size = 3): ComposerAttachment => ({
  id,
  kind: 'file',
  name,
  mimeType: 'text/plain',
  dataBase64: 'AAAA',
  size,
  preview: null,
});

describe('composer attachments (ADR 0225)', () => {
  it('names two of the same name apart, before the extension, whatever the case', () => {
    expect(uniqueNames(['image.png', 'image.png', 'IMAGE.png', 'notes', 'notes'])).toEqual([
      'image.png',
      'image (2).png',
      'IMAGE (3).png',
      'notes',
      'notes (2)',
    ]);
    const long = `${'x'.repeat(76)}.png`;
    const [, second] = uniqueNames([long, long]);
    expect(second?.length).toBeLessThanOrEqual(80);
    expect(second?.endsWith(' (2).png')).toBe(true);
  });

  it('names a photo as the PNG it was drawn into', () => {
    expect(photoName('IMG_0001.HEIC')).toBe('IMG_0001.png');
    expect(photoName('image.png')).toBe('image.png');
    expect(photoName('')).toBe('image.png');
  });

  it('refuses an eleventh one, or one past 50 MB in all', () => {
    const ten = Array.from({ length: 10 }, (_, n) => item(n, `f${n}.txt`));
    expect(attachmentRefusal(ten.slice(0, 9), 3)).toBeNull();
    expect(attachmentRefusal(ten, 3)).toBe('A message carries at most 10 photos or files.');
    const mb = 1024 * 1024;
    expect(attachmentRefusal([item(1, 'a', 30 * mb)], 20 * mb)).toBeNull();
    expect(attachmentRefusal([item(1, 'a', 30 * mb)], 21 * mb)).toBe(
      'The photos and files of one message go up to 50 MB in all.',
    );
  });

  it('gives the gateway each file in order under a unique name', () => {
    expect(ownerFilesOf([item(1, 'image.png'), item(2, 'image.png')])).toEqual([
      { name: 'image.png', mimeType: 'text/plain', dataBase64: 'AAAA' },
      { name: 'image (2).png', mimeType: 'text/plain', dataBase64: 'AAAA' },
    ]);
  });

  it('reads every file of a paste or a drop, from its items or else its files', () => {
    const a = new File(['a'], 'a.png', { type: 'image/png' });
    const b = new File(['b'], 'b.pdf', { type: 'application/pdf' });
    const fromItems = {
      items: [
        { kind: 'string', getAsFile: () => null },
        { kind: 'file', getAsFile: () => a },
        { kind: 'file', getAsFile: () => b },
      ],
      files: [a, b],
    } as unknown as DataTransfer;
    expect(transferFiles(fromItems)).toEqual([a, b]);
    expect(transferFiles({ items: [], files: [b] } as unknown as DataTransfer)).toEqual([b]);
    expect(transferFiles(null)).toEqual([]);
  });
});
