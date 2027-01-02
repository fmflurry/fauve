import { expect, test } from '@playwright/test';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';

test.use({
  viewport: { width: 1440, height: 900 },
  storageState: { cookies: [], origins: [] },
  reducedMotion: 'reduce',
});

test.beforeEach(async ({ page, request }) => {
  const created = await request.post(gatewayUrl + '/v1/bots', {
    data: { name: `Writer ${test.info().project.name} ${test.info().testId.slice(-8)}` },
  });
  expect(created.ok()).toBe(true);
  const { id } = await created.json();
  await page.route('**/v1/settings', async (route) => {
    const settings = await (await route.fetch()).json();
    await route.fulfill({ json: { ...settings, companionId: id } });
  });
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await page.getByRole('button', { name: 'Open the conversation' }).first().click();
});

test('the field grows with typing and paste, leaving the conversation in view', async ({
  page,
}) => {
  const field = page.getByRole('textbox', { name: 'Message', exact: true });
  const height = () => field.evaluate((e) => e.clientHeight);
  const empty = await height();
  await field.pressSequentially('Introduction');
  for (let i = 0; i < 10; i++) await field.press('Shift+Enter');
  expect(await height()).toBeGreaterThan(220);
  expect(await field.evaluate((e) => e.scrollHeight)).toBe(await height());

  await field.evaluate((e) => {
    const data = new DataTransfer();
    data.setData('text/plain', 'A long paragraph that wraps across several lines. '.repeat(100));
    const paste = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(paste, 'clipboardData', { value: data });
    e.dispatchEvent(paste);
  });
  expect(await height()).toBeGreaterThan(400);
  expect(await field.evaluate((e) => e.scrollHeight)).toBeGreaterThan(await height());
  expect(await page.locator('.transcript').evaluate((e) => e.clientHeight)).toBeGreaterThan(350);

  await page.setViewportSize({ width: 1200, height: 560 });
  expect(await height()).toBeLessThan(300);
  await field.pressSequentially(' @');
  const choices = page.getByRole('listbox');
  await expect(choices).toBeInViewport({ ratio: 1 });
  await field.press('ArrowUp');
  await expect(choices.getByRole('option', { selected: true })).toBeInViewport({ ratio: 1 });
  await field.press('Escape');
  await page.getByRole('button', { name: 'Close the conversation' }).first().click();
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeInViewport({
    ratio: 1,
  });
  await field.fill('Short again');
  await expect.poll(height).toBe(empty);
});

test('dragging the top edge keeps focus and the chosen height until reset or send', async ({
  page,
}) => {
  const field = page.getByRole('textbox', { name: 'Message', exact: true });
  const grip = page.getByRole('button', { name: 'Resize message field' });
  const height = () => field.evaluate((e) => e.clientHeight);
  await field.fill('Draft');
  await grip.hover();
  await expect(field).toBeFocused();
  const initial = await height();
  const bounds = await grip.boundingBox();
  if (!bounds) throw new Error('The resize handle is missing');
  const { x, y, width, height: size } = bounds;
  await page.mouse.down();
  await page.mouse.move(x + width / 2, y + size / 2 - 500, { steps: 5 });
  await page.mouse.up();
  await expect(field).toBeFocused();
  await field.press('Shift+Enter');
  await expect.poll(height).toBeGreaterThan(initial + 490);
  const dragged = await height();
  await grip.press('ArrowDown');
  await expect.poll(height).toBeLessThan(dragged);
  await grip.press('ArrowUp');
  await expect.poll(height).toBe(dragged);
  await grip.press('Enter');
  await expect.poll(height).toBeLessThan(100);
  await expect(field).toContainText('Draft');
  const automatic = await height();
  await grip.press('ArrowUp');
  await grip.dblclick();
  await expect.poll(height).toBe(automatic);
  await grip.press('ArrowUp');
  await field.press('Enter');
  await expect(field).toBeEmpty();
  await expect.poll(height).toBe(initial);
});
