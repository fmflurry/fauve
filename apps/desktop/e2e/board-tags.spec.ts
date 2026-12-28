import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';

async function post<T>(request: APIRequestContext, path: string, data: unknown): Promise<T> {
  const response = await request.post(`${gatewayUrl}${path}`, { data });
  expect(response.ok(), `${path} ${response.status()}`).toBe(true);
  return (await response.json()) as T;
}

async function openBoard(
  page: Page,
  request: APIRequestContext,
  name: string,
  cards: readonly { readonly title: string; readonly tags?: readonly string[] }[],
): Promise<void> {
  const board = await post<{ id: string }>(request, '/v1/boards', { name });
  for (const card of cards) {
    await post(request, `/v1/boards/${board.id}/cards`, card);
  }
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.dot.live')).toHaveAttribute('aria-label', 'Connected');
  await page.goto(`/boards/${board.id}`);
}

test('tags a card on the board, filters by a tag, and sends the ready cards to To do', async ({
  page,
  request,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openBoard(page, request, `Garden shed ${testInfo.retry}`, [
    { title: 'Ship the menu' },
    { title: 'Keep on ice', tags: ['ready', 'frozen'] },
    { title: 'Plain card' },
  ]);
  const lane = (name: string) => page.getByRole('region', { name, exact: true });
  const card = page.getByRole('button', { name: /Ship the menu/ });
  const menu = page.getByRole('menu', { name: 'Context menu' });
  await expect(card).toBeVisible();
  await expect(page.getByRole('button', { name: /ready for To do/ })).toHaveCount(0);

  await card.focus();
  await card.click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'Tags…' }).click();
  const picker = page.getByRole('dialog', { name: 'Tags of Ship the menu' });
  const field = picker.getByRole('combobox', { name: 'Find or add a tag' });
  await expect(field).toBeFocused();
  await picker.getByRole('option', { name: /ready/ }).click();
  await expect(picker.getByRole('option', { name: /ready/ })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await field.fill('chez Léo');
  await field.press('Enter');
  await expect(picker.getByRole('option', { name: 'chez Léo' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await page.screenshot({ path: testInfo.outputPath('tag-picker.png') });
  await page.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);
  await expect(card).toBeFocused();

  await page.reload();
  await expect(card).toContainText('ready');
  await expect(card).toContainText('chez Léo');

  const filter = page.getByRole('group', { name: 'Filter by tag' });
  await filter.getByRole('button', { name: 'chez Léo, 1 card' }).click();
  const plain = page.getByRole('button', { name: /Plain card/ });
  const opacity = (stone: Element) => Number(getComputedStyle(stone).opacity);
  await expect.poll(() => plain.evaluate(opacity)).toBeLessThan(0.6);
  expect(await card.evaluate(opacity)).toBe(1);
  await filter.getByRole('button', { name: 'chez Léo, 1 card' }).click();
  await expect.poll(() => plain.evaluate(opacity)).toBe(1);

  await page.getByRole('button', { name: '1 ready for To do' }).click();
  await expect(lane('To do').getByRole('button', { name: /Ship the menu/ })).toBeVisible();
  await expect(lane('Backlog').getByRole('button', { name: /Keep on ice/ })).toBeVisible();
});

test('moves a card to Blocked and keeps it there across a reload', async ({
  page,
  request,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openBoard(page, request, `Blocked board ${testInfo.retry}`, [
    { title: 'Wait for the quote' },
  ]);
  const card = page.getByRole('button', { name: /Wait for the quote/ });
  const blocked = page.getByRole('region', { name: 'Blocked', exact: true });
  await card.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Move to Blocked' }).click();
  await expect(blocked.getByRole('button', { name: /Wait for the quote/ })).toBeVisible();
  await page.reload();
  await expect(blocked.getByRole('button', { name: /Wait for the quote/ })).toBeVisible();
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('tags a card from the sheet, with the card in sight and nothing off screen', async ({
    page,
    request,
  }, testInfo) => {
    await openBoard(page, request, `Garden path ${testInfo.retry}`, [
      { title: 'Call the plumber' },
    ]);
    const tags = page.getByRole('button', { name: 'Tags of Call the plumber' });
    await tags.tap();
    const picker = page.getByRole('dialog', { name: 'Tags of Call the plumber' });
    await picker.getByRole('option', { name: /waiting/ }).tap();
    const card = page.locator('.phone-card .card').filter({ hasText: 'Call the plumber' });
    await expect(card).toContainText('waiting');
    await page.screenshot({ path: testInfo.outputPath('tag-sheet.png') });

    const sheet = await picker.boundingBox();
    const stone = await card.boundingBox();
    expect(sheet!.x).toBeGreaterThanOrEqual(0);
    expect(sheet!.x + sheet!.width).toBeLessThanOrEqual(390);
    expect(sheet!.y + sheet!.height).toBeLessThanOrEqual(845);
    expect(stone!.y).toBeGreaterThanOrEqual(0);
    expect(stone!.y + stone!.height).toBeLessThanOrEqual(sheet!.y);

    await picker.getByRole('button', { name: 'Done' }).tap();
    await expect(picker).toHaveCount(0);
    await tags.tap();
    await expect(picker).toBeVisible();
    await page.goBack();
    await expect(picker).toHaveCount(0);
    await expect(card).toBeVisible();
  });
});
