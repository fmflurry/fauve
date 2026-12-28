import { deflateSync } from 'node:zlib';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';

type Box = { x: number; y: number; width: number; height: number };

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
  const rows = Array.from({ length: height }, (_, y) => {
    const row = Buffer.alloc(1 + width * 3);
    const band = Math.floor(y / 200) % 2 === 0;
    for (let x = 0; x < width; x++) {
      row.set(band ? [234, 88, 12] : [40, 90, 200], 1 + x * 3);
    }
    return row;
  });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

async function post<T>(request: APIRequestContext, path: string, data: unknown): Promise<T> {
  const response = await request.post(`${gatewayUrl}${path}`, { data });
  expect(response.ok(), `${path} ${response.status()}`).toBe(true);
  return (await response.json()) as T;
}

async function connect(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.dot.live')).toHaveAttribute('aria-label', 'Connected');
  await page.evaluate(() => localStorage.removeItem('fauve.projectFocus'));
}

async function box(page: Page, selector: string): Promise<Box> {
  const found = await page.locator(selector).first().boundingBox();
  if (found === null) {
    throw new Error(`nothing shows ${selector}`);
  }
  return found;
}

async function fingers(
  page: Page,
  steps: readonly (readonly [type: string, id: number, x: number, y: number])[],
): Promise<void> {
  await page.evaluate((all) => {
    const stage = document.querySelector('fauve-zoomable-image .stage');
    let time = performance.now();
    for (const [type, pointerId, clientX, clientY] of all) {
      time += 16;
      const event = new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        pointerId,
        pointerType: 'touch',
        isPrimary: pointerId === 1,
        clientX,
        clientY,
      });
      Object.defineProperty(event, 'timeStamp', { value: time });
      stage?.dispatchEvent(event);
    }
  }, steps);
}

function drag(from: readonly [number, number], to: readonly [number, number]) {
  const steps = Array.from({ length: 10 }, (_, index) => {
    const part = (index + 1) / 10;
    return [
      'pointermove',
      1,
      from[0] + (to[0] - from[0]) * part,
      from[1] + (to[1] - from[1]) * part,
    ] as const;
  });
  return [['pointerdown', 1, ...from] as const, ...steps];
}

async function level(page: Page): Promise<number> {
  return Number((await page.locator('.zoom-level').textContent())?.replace('%', ''));
}

async function tapImage(page: Page, selector: string): Promise<void> {
  const target = page.locator(selector).first();
  await target.locator('img').evaluate((image: HTMLImageElement) => image.decode());
  await target.tap();
}

async function expectFullScreen(page: Page): Promise<void> {
  await expect(page.locator('fauve-attachment-viewer .viewer')).toBeVisible();
  await expect(page.locator('fauve-zoomable-image img.ready')).toBeVisible();
  expect(await box(page, 'fauve-attachment-viewer .viewer')).toEqual({
    x: 0,
    y: 0,
    width: 390,
    height: 844,
  });
  expect(
    await page.evaluate(() => document.elementFromPoint(195, 422)?.closest('.stage') !== null),
  ).toBe(true);
  for (const name of ['Zoom out', 'Zoom in', 'Close']) {
    const control = await page.getByRole('button', { name, exact: true }).boundingBox();
    expect(control?.width, name).toBeGreaterThanOrEqual(44);
    expect(control?.height, name).toBeGreaterThanOrEqual(44);
  }
  const fit = await page.getByRole('button', { name: 'Fit', exact: true }).boundingBox();
  expect(fit?.height).toBeGreaterThanOrEqual(44);
}

async function pageScale(page: Page): Promise<number> {
  return page.evaluate(() => window.visualViewport?.scale ?? 1);
}

test('a long sheet in a channel opens as wide as the phone, scrolls, zooms, and closes', async ({
  page,
  request,
}, testInfo) => {
  const tag = ` ${testInfo.repeatEachIndex}.${testInfo.retry}`;
  const iris = await post<{ id: string }>(request, '/v1/bots', { name: `Sheet Iris${tag}` });
  const channel = await post<{ id: string }>(request, '/v1/channels', {
    title: `Sheets${tag}`,
    bearerId: iris.id,
    participants: [],
  });
  await post(request, `/v1/channels/${channel.id}/messages`, {
    text: 'The rendered sheet',
    attachment: {
      name: 'show-me.png',
      mimeType: 'image/png',
      dataBase64: png(390, 4998).toString('base64'),
    },
  });
  await connect(page);
  await page.goto(`/channels/${channel.id}`);
  await expect(page.locator('fauve-channels-page .image-frame')).toBeVisible();
  await page.locator('fauve-channels-page .image-frame').scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath('channel-thread.png') });

  await tapImage(page, 'fauve-channels-page .image-frame');
  await expectFullScreen(page);
  await expect(page.locator('.zoom-level')).toHaveText('100%');
  const stage = await box(page, 'fauve-zoomable-image .stage');
  const top = await box(page, 'fauve-zoomable-image img');
  expect(Math.round(top.width)).toBe(390);
  expect(Math.round(top.y)).toBe(Math.round(stage.y));
  await page.screenshot({ path: testInfo.outputPath('channel-sheet-open.png') });

  await fingers(page, [...drag([195, 700], [195, 200]), ['pointerup', 1, 195, 200]]);
  await expect
    .poll(async () => (await box(page, 'fauve-zoomable-image img')).y)
    .toBeLessThan(top.y - 400);
  await page.screenshot({ path: testInfo.outputPath('channel-sheet-scrolled.png') });

  await page.touchscreen.tap(195, 420);
  await page.touchscreen.tap(195, 420);
  await expect(page.locator('.zoom-level')).toHaveText('200%');
  await page.screenshot({ path: testInfo.outputPath('channel-sheet-double-tap.png') });
  await page.touchscreen.tap(195, 420);
  await page.touchscreen.tap(195, 420);
  await expect(page.locator('.zoom-level')).toHaveText('100%');

  await page.getByRole('button', { name: 'Close', exact: true }).tap();
  await expect(page.locator('fauve-attachment-viewer')).toHaveCount(0);
  expect(await pageScale(page)).toBe(1);

  await tapImage(page, 'fauve-channels-page .image-frame');
  await expect(page.locator('fauve-zoomable-image img.ready')).toBeVisible();
  await fingers(page, [...drag([195, 200], [195, 420]), ['pointerup', 1, 195, 420]]);
  await expect(page.locator('fauve-attachment-viewer')).toHaveCount(0);
});

test('a photo in a golem chat opens on a tap, pinches, drags, and closes', async ({
  page,
  request,
}, testInfo) => {
  const tag = ` ${testInfo.repeatEachIndex}.${testInfo.retry}`;
  const name = `Photo Nova${tag}`;
  const bot = await post<{ id: string }>(request, '/v1/bots', { name });
  const sent = await request.post(`${gatewayUrl}/v1/bots/${bot.id}/messages`, {
    data: {
      content: 'The photo',
      attachment: {
        name: 'photo.png',
        mimeType: 'image/png',
        dataBase64: png(1200, 900).toString('base64'),
      },
    },
  });
  expect(sent.ok()).toBe(true);
  await connect(page);
  await page.locator('aside').getByRole('button', { name, exact: true }).click();
  await expect(page.locator('aside')).toHaveCount(0);

  await tapImage(page, 'fauve-chat-page .image-frame');
  await expectFullScreen(page);
  const fitted = await level(page);
  expect(fitted).toBeLessThan(40);
  await page.screenshot({ path: testInfo.outputPath('chat-photo-open.png') });

  await fingers(page, [
    ['pointerdown', 1, 160, 420],
    ['pointerdown', 2, 230, 420],
    ...Array.from({ length: 10 }, (_, index) => [
      ['pointermove', 1, 160 - (index + 1) * 10, 420] as const,
      ['pointermove', 2, 230 + (index + 1) * 10, 420] as const,
    ]).flat(),
    ['pointerup', 2, 330, 420],
    ['pointerup', 1, 60, 420],
  ]);
  const pinched = await level(page);
  expect(pinched).toBeGreaterThan(fitted * 2);
  expect(await pageScale(page)).toBe(1);

  const before = await box(page, 'fauve-zoomable-image img');
  await fingers(page, [...drag([300, 420], [100, 420]), ['pointerup', 1, 100, 420]]);
  await expect
    .poll(async () => (await box(page, 'fauve-zoomable-image img')).x)
    .toBeLessThan(before.x - 100);
  await page.screenshot({ path: testInfo.outputPath('chat-photo-zoomed.png') });

  await page.getByRole('button', { name: 'Fit', exact: true }).tap();
  await expect(page.locator('.zoom-level')).toHaveText(`${fitted}%`);
  await page.getByRole('button', { name: 'Zoom in', exact: true }).tap();
  await expect.poll(() => level(page)).toBeGreaterThan(fitted);
  await page.getByRole('button', { name: 'Zoom out', exact: true }).tap();
  await expect(page.locator('.zoom-level')).toHaveText(`${fitted}%`);

  await page.getByRole('button', { name: 'Close', exact: true }).tap();
  await expect(page.locator('fauve-attachment-viewer')).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible();
});
