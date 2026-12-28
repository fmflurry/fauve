import { expect, test, type Page } from '@playwright/test';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';

async function openChat(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.dot.live')).toHaveAttribute('aria-label', 'Connected');
  const width = page.viewportSize()?.width ?? Infinity;
  if (width <= 700) {
    await page.locator('aside').getByRole('button', { name: 'Medic', exact: true }).click();
    await expect(page.locator('aside')).toHaveCount(0);
  }
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible();
}

async function showFrame(page: Page, top: number, height: number): Promise<void> {
  await page.evaluate(
    ([frameTop, frameHeight]) => {
      const root = document.documentElement.style;
      root.setProperty('--visual-top', `${frameTop}px`);
      root.setProperty('--visual-height', `${frameHeight}px`);
    },
    [top, height] as const,
  );
}

async function edges(page: Page): Promise<{ top: number; bottom: number }> {
  const bar = await page.locator('fauve-chat-page .tabbar').boundingBox();
  const composer = await page.locator('fauve-chat-composer .composer').boundingBox();
  if (bar === null || composer === null) {
    throw new Error('the chat has no top bar or composer');
  }
  return { top: Math.round(bar.y), bottom: Math.round(composer.y + composer.height) };
}

async function pageScrolls(page: Page): Promise<number> {
  return page.evaluate(async () => {
    const below = document.createElement('div');
    below.style.height = '2000px';
    document.body.append(below);
    window.scrollTo(0, 600);
    await new Promise((resolve) => requestAnimationFrame(resolve));
    const scrolled = window.scrollY;
    below.remove();
    window.scrollTo(0, 0);
    return scrolled;
  });
}

test.describe('a touch phone held upright', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('the chat fits the visible frame and the page does not scroll', async ({ page }) => {
    await openChat(page);
    await showFrame(page, 0, 700);
    const shown = await edges(page);
    expect(shown.top).toBe(0);
    expect(shown.bottom).toBeLessThanOrEqual(700);
    expect(shown.bottom).toBeGreaterThan(600);
    expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(
      844,
    );
    expect(await pageScrolls(page)).toBe(0);
  });

  test('the chat follows the keyboard pan and keeps its top bar', async ({ page }) => {
    await openChat(page);
    await showFrame(page, 100, 400);
    const shown = await edges(page);
    expect(shown.top).toBe(100);
    expect(shown.bottom).toBeLessThanOrEqual(500);
  });
});

test.describe('a touch phone held sideways', () => {
  test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });

  test('the chat fits the visible frame and the page does not scroll', async ({ page }) => {
    await openChat(page);
    await showFrame(page, 0, 330);
    const shown = await edges(page);
    expect(shown.top).toBe(0);
    expect(shown.bottom).toBeLessThanOrEqual(330);
    expect(await pageScrolls(page)).toBe(0);
  });
});

test('a computer window keeps the chat in the page flow', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openChat(page);
  const shell = page.locator('fauve-chat-page .shell');
  await expect(shell).toHaveCSS('position', 'relative');
  await expect(shell).toHaveCSS('height', '800px');
});
