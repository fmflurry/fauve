import { expect, test } from '@playwright/test';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';

test.use({ storageState: { cookies: [], origins: [] } });

test('the phone dock leaves room for board sheets and returns after dismissal', async ({
  page,
  request,
}, testInfo) => {
  const bot = await request.post(`${gatewayUrl}/v1/bots`, {
    data: { name: `Slate ${testInfo.retry}` },
  });
  expect(bot.ok()).toBe(true);
  const companion: { id: string } = await bot.json();
  await page.route('**/v1/settings', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ json: { ...(await response.json()), companionId: companion.id } });
  });
  const board = await request.post(`${gatewayUrl}/v1/boards`, {
    data: { name: `Repairs ${testInfo.retry}` },
  });
  expect(board.ok()).toBe(true);
  const { id }: { id: string } = await board.json();
  const added = await request.post(`${gatewayUrl}/v1/boards/${id}/cards`, {
    data: { title: 'Paint the door' },
  });
  expect(added.ok()).toBe(true);
  const { id: cardId }: { id: string } = await added.json();

  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).tap();
  const dock = page.getByRole('navigation', { name: 'Places' });
  await expect(dock).toBeVisible();
  await page.goto(`/boards/${id}`);
  const tags = page.getByRole('button', { name: 'Tags of Paint the door' });
  await expect(tags).toBeVisible();
  await expect(dock).toBeVisible();
  await tags.tap();
  const picker = page.getByRole('dialog', { name: 'Tags of Paint the door' });
  await expect(picker).toBeVisible();
  await expect(dock).toBeHidden();
  await expect(picker).toBeInViewport({ ratio: 0.99 });
  const saved = () =>
    page.waitForResponse(
      (response) =>
        response.request().method() === 'PATCH' &&
        response.url() === `${gatewayUrl}/v1/boards/${id}/cards/${cardId}`,
    );
  const firstSave = saved();
  await picker.getByRole('option', { name: /waiting/ }).tap();
  await expect(dock).toBeHidden();
  expect((await firstSave).ok()).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('phone-tags.png'), scale: 'css' });
  await picker.getByRole('button', { name: 'Done' }).tap();
  await expect(dock).toBeVisible();

  const card = page.locator('.phone-card .card').filter({ hasText: 'Paint the door' });
  await expect(card).toContainText('waiting');
  await card.tap();
  const editor = page.getByRole('dialog');
  await expect(editor).toBeVisible();
  await expect(editor).toBeInViewport({ ratio: 0.99 });
  await expect(dock).toBeHidden();
  await editor.getByRole('option', { name: /ready/ }).tap();
  await expect(editor.getByText('Tags save on close')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('phone-card.png'), scale: 'css' });
  const secondSave = saved();
  await editor.getByRole('button', { name: 'Close card' }).tap();
  await expect(dock).toBeVisible();
  await expect(card).toContainText('ready');
  expect((await secondSave).ok()).toBe(true);
  await page.reload();
  await expect(card).toContainText('ready');
  await expect(card).toContainText('waiting');

  await page.getByRole('button', { name: 'Behind the scenes' }).tap();
  await expect(dock).toBeHidden();
  await page.getByRole('button', { name: /memory, routines and model/ }).tap();
  await expect(page.locator('fauve-bot-panel')).toBeVisible();
  await expect(dock).toBeHidden();
  await page.getByRole('button', { name: 'Close agent panel' }).tap();
  await expect(dock).toBeVisible();
});
