import { describe, expect, it } from 'vitest';
import { loadScreenshot, loadScreenshotBlob } from './screenshot';

describe('loadScreenshot', () => {
  it('turns a png response into an object url', async () => {
    const original = URL.createObjectURL;
    URL.createObjectURL = () => 'blob:shot';
    const fetchImpl = (async () =>
      new Response(new Uint8Array([137, 80, 78, 71]), { status: 200 })) as typeof fetch;
    await expect(
      loadScreenshot(
        'http://127.0.0.1:4937/',
        'secret',
        '11111111-2222-4333-8444-555555555555',
        fetchImpl,
      ),
    ).resolves.toBe('blob:shot');
    URL.createObjectURL = original;
  });

  it('keeps the bytes for the viewer, with the bearer the gateway asks for', async () => {
    const asked: Headers[] = [];
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      asked.push(new Headers(init?.headers));
      return new Response(new Uint8Array([137, 80, 78, 71]), {
        status: 200,
        headers: { 'content-type': 'image/png' },
      });
    }) as typeof fetch;
    const blob = await loadScreenshotBlob(
      'http://127.0.0.1:4937',
      ' secret ',
      '11111111-2222-4333-8444-555555555555',
      fetchImpl,
    );
    expect(blob?.size).toBe(4);
    expect(blob?.type).toBe('image/png');
    expect(asked[0]?.get('authorization')).toBe('Bearer secret');
  });

  it('returns null when the screenshot is missing', async () => {
    const fetchImpl = (async () => new Response(null, { status: 404 })) as typeof fetch;
    await expect(
      loadScreenshot(
        'http://127.0.0.1:4937',
        '',
        '11111111-2222-4333-8444-555555555555',
        fetchImpl,
      ),
    ).resolves.toBeNull();
  });
});
