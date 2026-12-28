import { afterEach, describe, expect, it, vi } from 'vitest';
import { attachmentDownloadUrl, attachmentUrl, loadAttachment, saveBlob } from './attachment';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('attachment', () => {
  it('builds the tokenized address without a second slash', () => {
    expect(
      attachmentUrl('http://127.0.0.1:4937/', {
        id: 'cccccccc-dddd-4eee-8fff-000000000000',
        token: '00000000000000000000000000000001',
      }),
    ).toBe(
      'http://127.0.0.1:4937/v1/attachments/cccccccc-dddd-4eee-8fff-000000000000?token=00000000000000000000000000000001',
    );
  });

  it('asks for the same file as a download', () => {
    expect(
      attachmentDownloadUrl('http://127.0.0.1:4937', {
        id: 'cccccccc-dddd-4eee-8fff-000000000000',
        token: '00000000000000000000000000000001',
      }),
    ).toBe(
      'http://127.0.0.1:4937/v1/attachments/cccccccc-dddd-4eee-8fff-000000000000?token=00000000000000000000000000000001&download=1',
    );
  });

  it('gives the file bytes, and gives up on a missing one', async () => {
    const found = (async () =>
      new Response(new Uint8Array([137, 80, 78, 71]), { status: 200 })) as typeof fetch;
    const blob = await loadAttachment('http://gateway/attachment', found);
    expect(blob?.size).toBe(4);
    const missing = (async () => new Response(null, { status: 404 })) as typeof fetch;
    await expect(loadAttachment('http://gateway/attachment', missing)).resolves.toBeNull();
  });

  it('saves held bytes through a download link named after the file', () => {
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    const made: Blob[] = [];
    URL.createObjectURL = (blob: Blob | MediaSource) => {
      made.push(blob as Blob);
      return 'blob:copy';
    };
    saveBlob(new Blob(['<h1>page</h1>'], { type: 'text/html' }), 'handoff.md');
    const link = click.mock.contexts[0] as HTMLAnchorElement | undefined;
    expect(link?.getAttribute('href')).toBe('blob:copy');
    expect(link?.download).toBe('handoff.md');
    expect(made[0]?.type).toBe('application/octet-stream');
    expect(made[0]?.size).toBe(13);
    expect(link?.isConnected).toBe(false);
    click.mockRestore();
  });
});
