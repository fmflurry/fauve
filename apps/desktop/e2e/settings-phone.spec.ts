import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

test('phone settings keep the search on return and open direct links without a swipe', async ({
  page,
}) => {
  await page.goto('/settings');
  const list = page.getByRole('navigation', { name: 'Settings sections' });
  const rows = list.getByRole('button');
  const sections = [
    'General',
    'Your golem',
    'Servers',
    'This server',
    'Marketplace',
    'Plugins',
    'Usage',
    'Projects and machines',
    'Computers',
    'Members',
    'Secrets',
    'Backups',
  ];
  const search = page.getByRole('searchbox', { name: 'Search settings' });
  const back = page.getByRole('button', { name: 'Settings', exact: true });
  await expect(rows).toHaveText(sections);
  await expect(rows.last()).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('heading', { name: 'Appearance' })).toBeHidden();

  await search.fill('theme');
  await expect(rows).toHaveText(['General']);
  await rows.first().click();
  await expect(page).toHaveURL(/\/settings\?section=general$/);
  await expect(list).toBeHidden();
  await page.getByRole('heading', { name: 'Keyboard' }).scrollIntoViewIfNeeded();
  await expect(back).toBeInViewport();
  await back.click();
  await expect(search).toHaveValue('theme');
  await expect(rows).toHaveText(['General']);

  await search.clear();
  await expect(rows).toHaveText(sections);
  await list.getByRole('button', { name: 'Secrets', exact: true }).click();
  await expect(page).toHaveURL(/\/settings\?section=secrets$/);
  await page.goBack();
  await expect(rows).toHaveText(sections);

  await page.goto('/settings?section=coder');
  await expect(page.getByRole('heading', { name: 'Projects and machines' })).toBeInViewport();
  await back.click();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(list).toBeVisible();
});

test('server groups fit the phone and search opens the matching settings', async ({ page }) => {
  const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';
  await page.addInitScript((url) => {
    const server = { id: crypto.randomUUID(), name: 'Studio', url };
    localStorage.setItem(
      'fauve.connections',
      JSON.stringify({ activeId: server.id, connections: [server] }),
    );
  }, gatewayUrl);
  await page.goto('/settings?section=server');
  const groups = page.locator('fauve-server-settings .disclosure');
  await expect(groups.first()).toContainText('Identity');
  await expect(groups).toHaveCount(8);
  await expect(groups.last()).toBeInViewport({ ratio: 1 });
  for (const group of await groups.all()) {
    await group.click();
    await expect(group).toHaveAttribute('aria-expanded', 'true');
    if ((await group.getAttribute('aria-controls')) === 'server-group-voice') {
      const recognition = page.getByText('Voice recognition', { exact: true });
      const conversation = page.getByText('Conversation', { exact: true });
      const provider = page.getByLabel('Speech recognition');
      const engine = page.getByLabel('Speech engine');
      await expect(recognition).toBeInViewport();
      await expect(conversation).toBeInViewport();
      await expect(provider).toBeHidden();
      await expect(engine).toBeHidden();
      await conversation.click();
      await expect(engine).toBeVisible();
      await expect(provider).toBeHidden();
      await recognition.click();
      await expect(provider).toBeVisible();
      await expect(engine).toBeVisible();
      await conversation.click();
      await expect(engine).toBeHidden();
      await expect(provider).toBeVisible();
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    await group.click();
    await expect(group).toHaveAttribute('aria-expanded', 'false');
  }
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('searchbox').fill('approval timeout');
  await page.getByRole('button', { name: 'This server' }).click();
  await expect(groups.first()).toContainText('Behaviour & approvals');
  await expect(page.getByLabel('Approval timeout')).toBeVisible();

  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('searchbox').fill('conversation');
  await page.getByRole('button', { name: 'This server' }).click();
  await expect(page.getByLabel('Speech engine')).toBeVisible();
  await expect(page.getByLabel('Speech recognition')).toBeHidden();
});
