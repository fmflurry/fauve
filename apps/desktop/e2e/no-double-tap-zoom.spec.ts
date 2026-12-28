import { expect, test, type Locator, type Page } from '@playwright/test';
import { createNamedBot } from './create-named-bot';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';

async function connect(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.dot.live')).toHaveAttribute('aria-label', 'Connected');
}

async function openChat(page: Page): Promise<Locator> {
  await page.locator('aside').getByRole('button', { name: 'Medic', exact: true }).click();
  const composer = page.getByRole('textbox', { name: 'Message' });
  await expect(composer).toBeVisible();
  return composer;
}

async function scale(page: Page): Promise<number> {
  return page.evaluate(() => window.visualViewport?.scale ?? 1);
}

async function centre(target: Locator): Promise<{ x: number; y: number }> {
  const box = await target.boundingBox();
  if (box === null) {
    throw new Error('nothing to tap');
  }
  return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
}

async function doubleTap(page: Page, target: Locator): Promise<void> {
  await target.scrollIntoViewIfNeeded();
  const { x, y } = await centre(target);
  const session = await page.context().newCDPSession(page);
  await session.send('Input.synthesizeTapGesture', {
    x,
    y,
    tapCount: 2,
    gestureSourceType: 'touch',
  });
  await session.detach();
  await target.dblclick({ force: true });
  await page.waitForTimeout(400);
}

async function zoomableOnDoubleTap(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    [document.documentElement, ...document.querySelectorAll('*')]
      .filter((node) => getComputedStyle(node).touchAction === 'auto')
      .map((node) => {
        const classes = [...node.classList].map((name) => `.${name}`).join('');
        return `${node.tagName.toLowerCase()}${classes}`;
      }),
  );
}

test.describe('a touch phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('no element of the golem list or the chat lets a double tap zoom', async ({ page }) => {
    await connect(page);
    await expect(page.locator('aside')).toBeVisible();
    expect(await zoomableOnDoubleTap(page)).toEqual([]);
    await openChat(page);
    await page.getByRole('textbox', { name: 'Message' }).fill('hello');
    await page.getByRole('textbox', { name: 'Message' }).press('Enter');
    await expect(page.locator('fauve-chat-page .transcript > li').first()).toBeVisible();
    expect(await zoomableOnDoubleTap(page)).toEqual([]);
  });

  test('a double tap leaves the page at its own scale', async ({ page }) => {
    await connect(page);
    await createNamedBot(page, 'Zoom Tester');
    await doubleTap(page, page.locator('fauve-chat-page .transcript'));
    expect(await scale(page)).toBe(1);
    await page.getByRole('button', { name: 'Back to golems' }).click();
    await doubleTap(
      page,
      page.locator('aside').getByRole('heading', { name: 'Golems', level: 2, exact: true }),
    );
    expect(await scale(page)).toBe(1);
  });

  test('a field taking the focus does not zoom the page', async ({ page }) => {
    const viewport = await page.request.get('/').then((response) => response.text());
    expect(viewport).toMatch(/<meta\s+name="viewport"\s+content="[^"]*maximum-scale=1[,"]/);
    expect(viewport).not.toContain('user-scalable=no');

    await connect(page);
    const composer = await openChat(page);
    const { x, y } = await centre(composer);
    await page.touchscreen.tap(x, y);
    await expect(composer).toBeFocused();
    const size = await composer.evaluate((field) => parseFloat(getComputedStyle(field).fontSize));
    expect(size).toBeGreaterThanOrEqual(16);
    expect(await scale(page)).toBe(1);
  });

  test('the chat keeps its swipes and the sketch board its pinch', async ({ page }) => {
    await connect(page);
    await openChat(page);
    await expect(page.locator('fauve-chat-page .transcript')).toHaveCSS(
      'touch-action',
      'pan-y pinch-zoom',
    );

    await page.goto('/sketches');
    await page.getByRole('button', { name: 'New sketch' }).click();
    const pad = page.getByRole('dialog');
    const canvas = pad.locator('canvas');
    await expect(canvas).toHaveCSS('touch-action', 'none');
    const zoom = pad.getByRole('group', { name: 'Zoom' });
    await expect(zoom).toContainText('100%');

    const { x, y } = await centre(canvas);
    const session = await page.context().newCDPSession(page);
    const fingers = (gap: number) => [
      { x: x - gap, y, id: 1 },
      { x: x + gap, y, id: 2 },
    ];
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: fingers(40),
    });
    for (let gap = 50; gap <= 120; gap += 10) {
      await session.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: fingers(gap),
      });
    }
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await session.detach();
    await expect(zoom).not.toContainText('100%');
    expect(await scale(page)).toBe(1);
  });
});

test('a computer window has no touch rule that changes what a mouse does', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await connect(page);
  await createNamedBot(page, `Mouse ${Date.now()}`);
  expect(await scale(page)).toBe(1);
  const word = `doubleclick${Date.now()}`;
  await page.getByRole('textbox', { name: 'Message' }).fill(word);
  await page.getByRole('textbox', { name: 'Message' }).press('Enter');
  // The stored message replaces the "Sending…" row, and a selection goes with the old row.
  const sent = page
    .locator('fauve-chat-page .transcript li.user:not(.outbox-entry) p')
    .getByText(word, { exact: true });
  await expect(sent).toBeVisible();
  await sent.dblclick();
  expect(await page.evaluate(() => window.getSelection()?.toString().trim())).toBe(word);
  expect(await scale(page)).toBe(1);
});
