import { attachmentMaxBytes } from '@fauve/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { emptyTranscript } from './chat-turn';
import { TranscriptView } from '../sidepanel/Transcript';
import {
  base64Size,
  bytesToBase64,
  captureFile,
  fileSize,
  ownerFile,
  ownerFileName,
  readPickedFile,
  screenshotName,
} from './owner-file';
import { readCaptureAnswer } from './tab-messages';

describe('owner files', () => {
  it('names a file the way the gateway takes it', () => {
    expect(ownerFileName('report.pdf')).toBe('report.pdf');
    expect(ownerFileName('../../etc/passwd')).toBe('.._.._etc_passwd');
    expect(ownerFileName('a\nb\u0000c')).toBe('a_b_c');
    expect(ownerFileName('   ')).toBe('file');
    expect(ownerFileName('..')).toBe('file');
    expect(ownerFileName(`${'x'.repeat(100)}.png`)).toHaveLength(80);
    expect(ownerFileName(`${'x'.repeat(100)}.png`).endsWith('.png')).toBe(true);
  });

  it('encodes bytes as padded base64, also past one chunk', () => {
    expect(bytesToBase64(new TextEncoder().encode('hello'))).toBe('aGVsbG8=');
    const big = new Uint8Array(70_000).fill(65);
    expect(atob(bytesToBase64(big))).toBe('A'.repeat(70_000));
    expect(base64Size('aGVsbG8=')).toBe(5);
  });

  it('refuses an empty file or one over 50 MB, and a strange type becomes octet-stream', async () => {
    expect(ownerFile('a.txt', 'text/plain', new Uint8Array())).toBe('The file is empty.');
    expect(ownerFile('a.bin', 'x', new Uint8Array(attachmentMaxBytes + 1))).toBe(
      'The file is over 50 MB.',
    );
    const fits = new File(['x'], 'demo.mp4', { type: 'video/mp4' });
    Object.defineProperty(fits, 'size', { value: 49 * 1024 * 1024 });
    expect(await readPickedFile(fits)).toMatchObject({ name: 'demo.mp4', mimeType: 'video/mp4' });
    const long = new File(['x'], 'long.mp4', { type: 'video/mp4' });
    Object.defineProperty(long, 'size', { value: 51 * 1024 * 1024 });
    expect(await readPickedFile(long)).toBe('The file is over 50 MB.');
    expect(ownerFile('a.bin', 'not a type', new Uint8Array([1]))).toMatchObject({
      mimeType: 'application/octet-stream',
    });
    const picked = await readPickedFile(new File(['hi'], 'notes.txt', { type: 'text/plain' }));
    expect(picked).toEqual({ name: 'notes.txt', mimeType: 'text/plain', dataBase64: 'aGk=' });
  });

  it('turns a tab capture into a dated screenshot file', () => {
    const date = new Date(2026, 10, 29, 9, 5, 7);
    expect(screenshotName(date, 'png')).toBe('screenshot-20261129-090507.png');
    expect(captureFile('data:image/png;base64,aGk=', date)).toEqual({
      name: 'screenshot-20261129-090507.png',
      mimeType: 'image/png',
      dataBase64: 'aGk=',
    });
    expect(captureFile('data:image/jpeg;base64,aGk=', date)).toMatchObject({
      name: 'screenshot-20261129-090507.jpg',
      mimeType: 'image/jpeg',
    });
    expect(captureFile('data:text/html;base64,aGk=', date)).toBe(
      'Chrome gave no picture of the tab.',
    );
  });

  it('reads the service worker answer to a capture', () => {
    expect(readCaptureAnswer({ ok: true, dataUrl: 'data:image/png;base64,aGk=' })).toEqual({
      ok: true,
      dataUrl: 'data:image/png;base64,aGk=',
    });
    expect(readCaptureAnswer({ ok: false, error: 'No tab is active.' })).toEqual({
      ok: false,
      error: 'No tab is active.',
    });
    expect(readCaptureAnswer(undefined)).toMatchObject({ ok: false });
  });

  it('shows sizes', () => {
    expect([12, 4_500, 2_400_000].map(fileSize)).toEqual(['12 B', '5 kB', '2.4 MB']);
  });
});

describe('files in the transcript', () => {
  it('draws an image small and any other file as a card, both by their token address', () => {
    const transcript = {
      ...emptyTranscript,
      messages: [
        {
          id: 'm1',
          botId: 'b1',
          role: 'user' as const,
          content: 'Image',
          createdAt: '2026-11-29T10:00:00.000Z',
          attachments: [
            { id: 'a1', token: 't1', name: 'screenshot.png', kind: 'image' as const, size: 2_000 },
            { id: 'a2', token: 't2', name: 'notes.pdf', kind: 'file' as const, size: 40_000 },
          ],
        },
      ],
    };
    const html = renderToStaticMarkup(
      createElement(TranscriptView, {
        transcript: transcript as never,
        onDecide: () => undefined,
        baseUrl: 'http://gw.test',
      }),
    );
    expect(html).toContain(
      '<img class="attachment-image" src="http://gw.test/v1/attachments/a1?token=t1"',
    );
    expect(html).toContain('href="http://gw.test/v1/attachments/a2?token=t2"');
    expect(html).toContain('notes.pdf');
    expect(html).toContain('40 kB');
    expect(html).toContain('rel="noopener noreferrer"');
  });
});
