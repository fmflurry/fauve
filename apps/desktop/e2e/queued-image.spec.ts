import { deflateSync } from 'node:zlib';
import { expect, test, type Page } from '@playwright/test';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';

declare global {
  interface Window {
    fauveHeld?: {
      push(event: object): void;
      close(): void;
      readonly request: { readonly botId: string; readonly content: string } | null;
      readonly posts: number;
    };
  }
}

async function holdFirstTurn(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const realFetch = window.fetch.bind(window);
    let controller: ReadableStreamDefaultController<Uint8Array> | null = null;
    let request: { botId: string; content: string } | null = null;
    let posts = 0;
    const encoder = new TextEncoder();
    window.fauveHeld = {
      push: (event) => controller?.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`)),
      close: () => controller?.close(),
      get request() {
        return request;
      },
      get posts() {
        return posts;
      },
    };
    window.fetch = (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const match = /\/v1\/bots\/([^/]+)\/messages$/.exec(new URL(url).pathname);
      if (match?.[1] === undefined || (init?.method ?? 'GET') !== 'POST') {
        return realFetch(input, init);
      }
      posts += 1;
      if (posts > 1) {
        return realFetch(input, init);
      }
      const body = JSON.parse(String(init?.body ?? '{}')) as { content?: string };
      request = { botId: decodeURIComponent(match[1]), content: body.content ?? '' };
      const stream = new ReadableStream<Uint8Array>({
        start: (opened) => {
          controller = opened;
        },
      });
      return Promise.resolve(
        new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } }),
      );
    };
  });
}

function png(width: number, height: number): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    return c >>> 0;
  });
  const crc = (bytes: Buffer): number => {
    let c = 0xffffffff;
    for (const byte of bytes) {
      c = (crcTable[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer): Buffer => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([length, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.alloc(1 + width * 3);
  for (let x = 0; x < width; x++) {
    row.set([234, 88, 12], 1 + x * 3);
  }
  const pixels = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const requestId = 'e2e-queued-image';

test('a photo sent while the golem answers waits, then goes out with its picture', async ({
  page,
}, testInfo) => {
  await holdFirstTurn(page);
  await page.setViewportSize({ width: 1100, height: 760 });
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.dot.live')).toHaveAttribute('aria-label', 'Connected');
  await page.locator('aside').getByRole('button', { name: 'Medic', exact: true }).click();

  await page.getByRole('textbox', { name: 'Message' }).fill('The login page looks broken');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect.poll(() => page.evaluate(() => window.fauveHeld?.request ?? null)).not.toBeNull();
  await page.evaluate((id) => {
    const asked = window.fauveHeld?.request;
    window.fauveHeld?.push({
      type: 'chat.ack',
      requestId: id,
      userMessage: {
        id: crypto.randomUUID(),
        botId: asked?.botId,
        role: 'user',
        content: asked?.content,
        createdAt: new Date().toISOString(),
        sourceDeviceId: null,
        screenshotId: null,
      },
    });
    window.fauveHeld?.push({
      type: 'chat.delta',
      requestId: id,
      delta: 'Looking at the login page now. ',
    });
  }, requestId);
  await expect(page.locator('ol.transcript')).toContainText('Looking at the login page now.');

  await page.locator('input[type="file"][accept="image/*"]:not([capture])').setInputFiles({
    name: 'bug.png',
    mimeType: 'image/png',
    buffer: png(320, 180),
  });
  await page.getByRole('textbox', { name: 'Message' }).fill('Here is the screenshot');
  await page.getByRole('button', { name: 'Send' }).click();
  const waiting = page.locator('li.outbox-entry', { hasText: 'Here is the screenshot' });
  await expect(waiting).toContainText('Not sent yet: waiting for the current reply to finish');
  await expect(waiting.locator('.outbox-file')).toHaveAttribute('aria-label', 'Attached: Image');
  await expect(page.getByText('Wait for the current reply')).toHaveCount(0);
  const stored = await page.evaluate(() =>
    Object.keys(localStorage)
      .filter((key) => key.startsWith('fauve.outbox.'))
      .map((key) => localStorage.getItem(key) ?? '')
      .join(''),
  );
  expect(stored).toContain('"image":true');
  expect(stored.length).toBeLessThan(1000);
  expect(await page.evaluate(() => window.fauveHeld?.posts)).toBe(1);
  await page.screenshot({ path: testInfo.outputPath('queued-image-waiting.png') });

  await page.evaluate((id) => {
    window.fauveHeld?.push({
      type: 'chat.done',
      requestId: id,
      assistantMessage: {
        id: crypto.randomUUID(),
        botId: window.fauveHeld?.request?.botId,
        role: 'assistant',
        content: 'Looking at the login page now. Send me a screenshot if you have one.',
        createdAt: new Date().toISOString(),
        sourceDeviceId: null,
        screenshotId: null,
      },
    });
    window.fauveHeld?.close();
  }, requestId);
  await expect.poll(() => page.evaluate(() => window.fauveHeld?.posts)).toBe(2);
  await expect(page.locator('li.outbox-entry')).toHaveCount(0);
  const sent = page.locator('ol.transcript > li.user', { hasText: 'Here is the screenshot' });
  await expect(sent.locator('img').first()).toBeVisible();
  await expect(page.locator('ol.transcript > li.assistant').last()).toContainText(
    'Here is the screenshot',
  );
  await page.screenshot({ path: testInfo.outputPath('queued-image-sent.png') });
});
