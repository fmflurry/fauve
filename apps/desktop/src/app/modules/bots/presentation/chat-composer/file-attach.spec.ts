import {
  fileSize,
  ownerFileMime,
  ownerFileName,
  readOwnerFile,
  toBase64,
} from '@/modules/bots/presentation/chat-composer/file-attach';

describe('file-attach (ADR 0163)', () => {
  it('makes a name the gateway takes, keeping the owner spelling', () => {
    expect(ownerFileName('Rapport été.pdf')).toBe('Rapport été.pdf');
    expect(ownerFileName('  a/b\\c\n.txt ')).toBe('a_b_c .txt');
    expect(ownerFileName('x'.repeat(100))).toHaveLength(80);
    expect(ownerFileName('🙂'.repeat(50)).length).toBeLessThanOrEqual(80);
    expect(ownerFileName('🙂'.repeat(50))).not.toMatch(/[\uD800-\uDBFF]$/u);
    expect(ownerFileName('')).toBe('file');
    expect(ownerFileName('..')).toBe('file');
  });

  it('keeps a plain MIME type and replaces anything else', () => {
    expect(ownerFileMime('application/pdf')).toBe('application/pdf');
    expect(ownerFileMime('')).toBe('application/octet-stream');
    expect(ownerFileMime('text/html; charset=utf-8')).toBe('application/octet-stream');
  });

  it('reads a file as base64 and refuses an empty or too large one', async () => {
    const read = await readOwnerFile(new File(['hello'], 'a.txt', { type: 'text/plain' }));
    expect(read).toEqual({
      ok: true,
      file: { name: 'a.txt', mimeType: 'text/plain', dataBase64: btoa('hello'), size: 5 },
    });
    expect(await readOwnerFile(new File([], 'e.txt'))).toEqual({ ok: false, reason: 'empty' });
    const huge = new File(['x'], 'h.bin');
    Object.defineProperty(huge, 'size', { value: 51 * 1024 * 1024 });
    expect(await readOwnerFile(huge)).toEqual({ ok: false, reason: 'too_large' });
    const video = new File(['x'], 'demo.mp4', { type: 'video/mp4' });
    Object.defineProperty(video, 'size', { value: 49 * 1024 * 1024 });
    const fits = await readOwnerFile(video);
    expect(fits.ok && fits.file.mimeType).toBe('video/mp4');
  });

  it('encodes large byte runs in slices', () => {
    const bytes = new Uint8Array(100_000).map((_, index) => index % 256);
    expect(atob(toBase64(bytes)).length).toBe(100_000);
  });

  it('says a size in B, KB, or MB', () => {
    expect(fileSize(8)).toBe('8 B');
    expect(fileSize(12_400)).toBe('12 KB');
    expect(fileSize(8_000_000)).toBe('8.0 MB');
  });
});
