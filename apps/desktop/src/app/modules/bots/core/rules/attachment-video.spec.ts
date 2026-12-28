import { describe, expect, it } from 'vitest';
import { attachmentVideoType, shownAttachmentBlob } from './attachment-video';

describe('attachment video (ADR 0224)', () => {
  it('plays an mp4, webm, or mov file, never an image or a page', () => {
    expect(attachmentVideoType({ kind: 'file', name: 'demo.mp4' })).toBe('video/mp4');
    expect(attachmentVideoType({ kind: 'file', name: 'talk.WEBM' })).toBe('video/webm');
    expect(attachmentVideoType({ kind: 'file', name: 'slides.mov' })).toBe('video/quicktime');
    expect(attachmentVideoType({ kind: 'file', name: 'notes.pdf' })).toBeNull();
    expect(attachmentVideoType({ kind: 'html', name: 'page.mp4' })).toBeNull();
    expect(attachmentVideoType({ kind: 'image', name: 'x.mp4' })).toBeNull();
  });

  it('types a video copy for the player and leaves other bytes as they came', async () => {
    const bytes = new Blob([new Uint8Array([1, 2, 3])], { type: 'application/octet-stream' });
    const video = shownAttachmentBlob({ kind: 'file', name: 'demo.mp4' }, bytes);
    expect(video.type).toBe('video/mp4');
    expect(new Uint8Array(await video.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
    expect(shownAttachmentBlob({ kind: 'file', name: 'a.zip' }, bytes)).toBe(bytes);
  });
});
