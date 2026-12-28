import { expect, test, type Page } from '@playwright/test';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';

async function connect(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.dot.live')).toHaveAttribute('aria-label', 'Connected');
  await page.locator('aside').getByRole('button', { name: 'Medic', exact: true }).click();
}

async function sendPhoto(page: Page, text: string): Promise<void> {
  await page.getByRole('textbox', { name: 'Message' }).evaluate(async (field) => {
    const canvas = document.createElement('canvas');
    canvas.width = 1200;
    canvas.height = 800;
    const context = canvas.getContext('2d');
    if (context === null) {
      throw new Error('no canvas');
    }
    const sky = context.createLinearGradient(0, 0, 0, 800);
    sky.addColorStop(0, '#1e3a8a');
    sky.addColorStop(1, '#f97316');
    context.fillStyle = sky;
    context.fillRect(0, 0, 1200, 800);
    context.fillStyle = '#fde68a';
    context.beginPath();
    context.arc(840, 300, 110, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = '#0f172a';
    context.beginPath();
    context.moveTo(0, 800);
    context.lineTo(320, 420);
    context.lineTo(560, 640);
    context.lineTo(820, 380);
    context.lineTo(1200, 800);
    context.fill();
    context.fillStyle = '#fff';
    context.font = 'bold 44px sans-serif';
    context.fillText('Coucher de soleil', 48, 90);
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'));
    if (blob === null) {
      throw new Error('no png');
    }
    const data = new DataTransfer();
    data.items.add(new File([blob], 'sunset.png', { type: 'image/png' }));
    field.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
    );
  });
  await page.getByRole('textbox', { name: 'Message' }).fill(text);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
}

async function level(page: Page): Promise<number> {
  return Number((await page.locator('.zoom-level').textContent())?.replace('%', ''));
}

test('a photo sent alone opens in the viewer, zooms, moves, and closes', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1100, height: 820 });
  await connect(page);
  await sendPhoto(page, 'Une photo de ce soir');
  const sent = page.locator('li.user').filter({ hasText: 'Une photo de ce soir' });
  const picture = sent.locator('fauve-chat-image');
  await expect(picture.locator('img')).toBeVisible();
  await expect(sent.locator('.attachment-card')).toHaveCount(0);

  await expect(picture.locator('.chat-image')).not.toHaveClass(/full/);
  await sent.hover();
  await page.screenshot({ path: testInfo.outputPath('chat-small.png') });
  await picture.getByRole('button', { name: 'Full size' }).click();
  await expect(picture.locator('.chat-image')).toHaveClass(/full/);
  await page.screenshot({ path: testInfo.outputPath('chat-full.png') });
  await picture.getByRole('button', { name: 'Hide Image from the owner' }).click();
  await expect(picture.locator('img')).toHaveCount(0);
  await expect(
    picture.getByRole('button', { name: 'Show image Image from the owner' }),
  ).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('chat-hidden.png') });
  await picture.getByRole('button', { name: 'Show image Image from the owner' }).click();
  await expect(picture.locator('img')).toBeVisible();
  await expect(picture.locator('.chat-image')).not.toHaveClass(/full/);

  await picture.getByRole('button', { name: 'Open Image from the owner', exact: true }).click();
  const viewer = page.locator('fauve-attachment-viewer');
  await expect(viewer.getByRole('dialog', { name: 'Image from the owner' })).toBeVisible();
  await expect(viewer.locator('fauve-zoomable-image img.ready')).toBeVisible();
  const fitted = await level(page);
  expect(fitted).toBeLessThan(100);
  await expect(viewer.getByRole('button', { name: 'Download Image from the owner' })).toBeVisible();
  await expect(
    viewer.getByRole('button', { name: 'Open Image from the owner in a new tab' }),
  ).toBeVisible();

  await viewer.getByRole('button', { name: 'Zoom in' }).click();
  await expect.poll(() => level(page)).toBeGreaterThan(fitted);
  await viewer.getByRole('button', { name: 'Zoom out' }).click();
  await expect.poll(() => level(page)).toBe(fitted);
  const stage = viewer.locator('fauve-zoomable-image .stage');
  const area = await stage.boundingBox();
  if (area === null) {
    throw new Error('no stage');
  }
  const middle = { x: area.x + area.width / 2, y: area.y + area.height / 2 };
  await page.mouse.move(middle.x, middle.y);
  await page.mouse.wheel(0, -400);
  await expect.poll(() => level(page)).toBeGreaterThan(fitted * 1.5);

  const image = viewer.locator('fauve-zoomable-image img');
  const before = await image.boundingBox();
  await page.mouse.move(middle.x, middle.y);
  await page.mouse.down();
  await page.mouse.move(middle.x + 120, middle.y + 60, { steps: 6 });
  await page.mouse.up();
  const after = await image.boundingBox();
  expect(Math.round((after?.x ?? 0) - (before?.x ?? 0))).toBe(120);
  await page.screenshot({ path: testInfo.outputPath('viewer-zoomed.png') });

  await page.mouse.dblclick(middle.x, middle.y);
  await expect.poll(() => level(page)).toBe(fitted);
  await viewer.getByRole('button', { name: 'Actual size' }).click();
  await expect.poll(() => level(page)).toBe(100);
  await viewer.getByRole('button', { name: 'Fit' }).click();
  await expect.poll(() => level(page)).toBe(fitted);

  await page.keyboard.press('Escape');
  await expect(viewer).toHaveCount(0);
  await picture.getByRole('button', { name: 'Open Image from the owner', exact: true }).click();
  await expect(viewer.locator('fauve-zoomable-image img.ready')).toBeVisible();
  await viewer.getByRole('button', { name: 'Zoom out' }).click();
  await viewer.getByRole('button', { name: 'Zoom out' }).click();
  const shown = await image.boundingBox();
  if (shown === null) {
    throw new Error('no image');
  }
  expect(shown.x).toBeGreaterThan(area.x + 40);
  await page.mouse.click(shown.x + shown.width / 2, shown.y + shown.height / 2);
  await expect(viewer).toHaveCount(1);
  await page.mouse.click(area.x + 16, shown.y + shown.height / 2);
  await expect(viewer).toHaveCount(0);
  await expect(picture.locator('.chat-image')).not.toHaveClass(/full/);
});

test.describe('on a touch phone', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 3,
  });

  test('a tap opens the photo full screen, a double tap zooms it, and Close shuts it', async ({
    page,
  }, testInfo) => {
    await connect(page);
    await sendPhoto(page, 'Photo depuis le téléphone');
    const sent = page.locator('li.user').filter({ hasText: 'Photo depuis le téléphone' });
    const frame = sent.locator('fauve-chat-image button.image-frame');
    await expect(frame.locator('img')).toBeVisible();
    await frame.scrollIntoViewIfNeeded();
    const tapped = await frame.boundingBox();
    if (tapped === null) {
      throw new Error('no picture');
    }
    await page.touchscreen.tap(tapped.x + tapped.width / 2, tapped.y + tapped.height / 2);
    const viewer = page.locator('fauve-attachment-viewer');
    await expect(viewer.locator('fauve-zoomable-image img.ready')).toBeVisible();
    const fitted = await level(page);

    const stage = await viewer.locator('fauve-zoomable-image .stage').boundingBox();
    if (stage === null) {
      throw new Error('no stage');
    }
    await page.evaluate(
      ([x, y]) => {
        const target = document.querySelector('fauve-zoomable-image .stage');
        let time = performance.now();
        for (const type of ['pointerdown', 'pointerup', 'pointerdown', 'pointerup']) {
          time += 60;
          const event = new PointerEvent(type, {
            bubbles: true,
            pointerId: 1,
            pointerType: 'touch',
            isPrimary: true,
            clientX: x,
            clientY: y,
          });
          Object.defineProperty(event, 'timeStamp', { value: time });
          target?.dispatchEvent(event);
        }
      },
      [stage.x + stage.width / 2, stage.y + stage.height / 2],
    );
    await expect.poll(() => level(page)).toBeGreaterThanOrEqual(fitted * 2 - 1);
    await page.screenshot({ path: testInfo.outputPath('phone-viewer-zoomed.png') });

    await viewer.getByRole('button', { name: 'Close' }).tap();
    await expect(viewer).toHaveCount(0);
  });
});
