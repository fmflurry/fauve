import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';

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

async function seed(request: APIRequestContext, tag: string): Promise<string[]> {
  const bearer = await post<{ id: string }>(request, '/v1/bots', { name: `List Vega${tag}` });
  const ids: string[] = [];
  for (let index = 1; index <= 8; index += 1) {
    const channel = await post<{ id: string }>(request, '/v1/channels', {
      title: `Phone list ${index}${tag}`,
      bearerId: bearer.id,
      participants: [],
    });
    ids.push(channel.id);
  }
  return ids;
}

async function nestedScrollers(page: Page): Promise<string[]> {
  return page.locator('fauve-channels-page .side').evaluate((side) =>
    [...side.querySelectorAll('*')]
      .filter((element) => {
        const overflow = getComputedStyle(element).overflowY;
        return (
          (overflow === 'auto' || overflow === 'scroll') &&
          element.scrollHeight > element.clientHeight + 1
        );
      })
      .map((element) => `${element.tagName.toLowerCase()}.${element.className}`),
  );
}

test.describe('the channel list on a touch phone held upright', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('fills the screen and shows at least six channels without an inner scroll', async ({
    page,
    request,
  }, testInfo) => {
    const tag = testInfo.retry === 0 ? '' : ` ${testInfo.retry}`;
    const [first] = await seed(request, tag);

    await connect(page);
    await page.goto('/channels');
    const side = page.locator('fauve-channels-page .side');
    await expect(side.locator('.entry').first()).toBeVisible();
    await page.evaluate(() => {
      document.documentElement.style.setProperty('--visual-top', '0px');
      document.documentElement.style.setProperty('--visual-height', '700px');
    });
    await page.screenshot({ path: testInfo.outputPath('channel-list-390.png') });

    const column = await side.boundingBox();
    expect(column).not.toBeNull();
    expect(Math.round(column!.y)).toBe(0);
    expect(column!.y + column!.height).toBeGreaterThanOrEqual(699);
    expect(column!.y + column!.height).toBeLessThanOrEqual(701);

    await expect(page.locator('fauve-channels-page .empty p')).toBeHidden();
    await expect(page.getByRole('heading', { name: 'Channels', level: 1 })).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'New channel' })).toHaveCount(1);

    const whole = await side.locator('.entry').evaluateAll(
      (entries) =>
        entries.filter((entry) => {
          const rect = entry.getBoundingClientRect();
          return rect.height > 0 && rect.top >= 0 && rect.bottom <= 700;
        }).length,
    );
    expect(whole).toBeGreaterThanOrEqual(6);
    expect(await nestedScrollers(page)).toEqual([]);

    await page.goto(`/channels/${first}`);
    await expect(page.locator('fauve-channels-page .thread-back')).toBeVisible();
    await expect(side).toBeHidden();
    await page.locator('fauve-channels-page .thread-back').click();
    await expect(side.locator('.entry').first()).toBeVisible();
  });
});

test.describe('the channel list on a computer', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('keeps the placeholder beside the list', async ({ page, request }, testInfo) => {
    const tag = testInfo.retry === 0 ? ' desk' : ` desk ${testInfo.retry}`;
    await seed(request, tag);
    await connect(page);
    await page.goto('/channels');
    await expect(page.locator('fauve-channels-page .empty p')).toBeVisible();
    await expect(page.getByRole('button', { name: 'New channel' })).toHaveCount(2);
    const column = await page.locator('fauve-channels-page .side').boundingBox();
    expect(column!.width).toBeLessThan(400);
  });
});

test.describe('the channel list on a touch tablet', () => {
  test.use({ viewport: { width: 820, height: 1180 }, hasTouch: true, isMobile: true });

  test('keeps the placeholder beside the list', async ({ page, request }, testInfo) => {
    const tag = testInfo.retry === 0 ? ' tab' : ` tab ${testInfo.retry}`;
    await seed(request, tag);
    await connect(page);
    await page.goto('/channels');
    await expect(page.locator('fauve-channels-page .empty p')).toBeVisible();
    await expect(page.getByRole('button', { name: 'New channel' })).toHaveCount(2);
  });
});
