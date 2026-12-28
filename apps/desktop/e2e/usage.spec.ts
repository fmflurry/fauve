import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';

type Named = { id: string; name: string };

async function create(request: APIRequestContext, name: string): Promise<Named> {
  const response = await request.post(`${gatewayUrl}/v1/bots`, { data: { name } });
  expect(response.ok(), `create ${response.status()}`).toBe(true);
  return (await response.json()) as Named;
}

async function connect(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.dot.live')).toHaveAttribute('aria-label', 'Connected');
}

test('Settings › Usage lists a finished turn as a compact row that opens its details, wide and on a phone', async ({
  page,
  request,
}, testInfo) => {
  const run = `${testInfo.retry}${testInfo.repeatEachIndex}${Date.now().toString(36)}`;
  const golem = await create(request, `Ledger ${run}`);
  const words = `Summarise the November invoices ${run}`;
  await connect(page);
  await page.locator('aside').getByRole('button', { name: golem.name, exact: true }).last().click();
  await page.getByRole('textbox', { name: /Message/ }).fill(words);
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByRole('main').getByText(`Echo: ${words}`)).toBeVisible();

  const answer = await request.get(`${gatewayUrl}/v1/usage?period=7d`);
  expect(answer.ok()).toBe(true);
  const report = (await answer.json()) as { sessions: { golemName: string; title: string }[] };
  expect(report.sessions).toContainEqual(
    expect.objectContaining({ golemName: golem.name, title: words }),
  );

  await page.goto('/settings?section=usage');
  const entry = page.locator('[data-usage-session]').filter({ hasText: words });
  const row = entry.locator('[data-session-toggle]');
  await expect(row).toContainText(golem.name);
  await expect(entry.locator('[data-session-tokens]')).toHaveText('unknown');
  await expect(row).toHaveAttribute('aria-expanded', 'false');
  await expect(entry.locator('[data-session-detail]')).toHaveCount(0);
  await expect(page.getByText(/came from a provider that reports no usage/)).toBeVisible();

  await row.click();
  await expect(row).toHaveAttribute('aria-expanded', 'true');
  const detail = entry.locator('[data-session-detail]');
  await expect(detail.locator('[data-fact="Provider"] dd')).toHaveText('echo');
  await expect(detail.locator('[data-fact="Input"] dd')).toHaveText('unknown');
  await expect(page.locator('[data-session-detail]')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(detail).toHaveCount(0);
  await expect(row).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(row).toHaveAttribute('aria-expanded', 'true');

  const pageRead = page.waitForResponse((response) =>
    response.url().includes('/v1/usage/sessions?period=30d'),
  );
  await page.getByRole('button', { name: 'Show all sessions' }).click();
  expect((await pageRead).ok()).toBe(true);
  const dialog = page.locator('[data-usage-dialog]');
  await expect(dialog.getByRole('heading', { name: /All sessions/ })).toBeVisible();
  await dialog.getByRole('searchbox', { name: 'Search sessions' }).fill(run);
  await expect(dialog.locator('[data-usage-all-count]')).toHaveText('1 session');
  await expect(dialog.locator('[data-usage-session]').filter({ hasText: words })).toBeVisible();
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toHaveCount(0);

  await page.getByRole('button', { name: 'All time' }).click();
  await expect(page.getByRole('button', { name: 'All time' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(row).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(entry.locator('[data-session-tokens]')).toBeVisible();
  await expect(detail.locator('[data-fact="Last turn"] dd')).toBeVisible();
  const box = await row.boundingBox();
  expect(box?.width ?? 0).toBeLessThanOrEqual(390);
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});
