import { expect, test } from '@playwright/test';

const gateway = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';

test.use({ locale: 'fr-CA' });

test('switches languages on this device without a reload and keeps the choice', async ({
  page,
}, testInfo) => {
  await page.goto('/settings');
  const root = page.locator('html');
  const picker = page.locator('fauve-language-picker');
  await expect(root).toHaveAttribute('lang', 'fr');
  await expect(page.getByRole('heading', { name: 'Général', exact: true })).toBeVisible();
  const search = page.getByRole('searchbox');
  await search.fill('langue');
  await expect(page.locator('nav button')).toHaveCount(1);
  await search.fill('');
  for (const [label, code, heading] of [
    ['Deutsch', 'de', 'Allgemein'],
    ['Español', 'es', 'General'],
    ['Italiano', 'it', 'Generale'],
    ['Nederlands', 'nl', 'Algemeen'],
    ['Português', 'pt', 'Geral'],
    ['English', 'en', 'General'],
  ]) {
    await picker.getByRole('combobox').click();
    if (code === 'de') {
      await page.screenshot({ path: testInfo.outputPath('language-menu.png'), scale: 'css' });
    }
    await picker.getByRole('option', { name: label, exact: true }).click();
    await expect(root).toHaveAttribute('lang', code);
    await expect(page.locator('main h1')).toHaveText(heading);
  }
  await page.reload();
  await expect(picker.getByRole('combobox', { name: 'Language' })).toHaveText('English');
  await picker.getByRole('combobox').click();
  await picker.getByRole('option', { name: 'Device language' }).click();
  await expect(root).toHaveAttribute('lang', 'fr');
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/settings?section=general');
  await expect(picker.getByRole('combobox', { name: 'Langue' })).toHaveText('Langue de l’appareil');
  await page.screenshot({ path: testInfo.outputPath('language-phone.png'), scale: 'css' });
  expect(await page.locator('body').evaluate((body) => body.scrollWidth <= innerWidth)).toBe(true);
});

test('localizes board controls without translating columns, titles or user content', async ({
  page,
  request,
}) => {
  const name = 'Settings';
  const response = await request.post(gateway + '/v1/boards', { data: { name } });
  expect(response.ok()).toBe(true);
  const { id } = await response.json();
  await request.post(gateway + '/v1/boards/' + id + '/cards', { data: { title: 'Send' } });
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gateway);
  await page.getByRole('button', { name: 'Se connecter', exact: true }).click();
  await expect(page.locator('.dot.live')).toHaveAttribute('aria-label', 'Connecté');
  await page.goto('/boards/' + id);
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
  await expect(page.getByPlaceholder('Nouveau board')).toBeVisible();
  for (const column of ['Backlog', 'Blocked', 'To do', 'Running', 'Review', 'Done', 'Failed']) {
    await expect(page.getByRole('region', { name: column, exact: true })).toBeVisible();
  }
  await expect(page.getByText('Send', { exact: true })).toBeVisible();
});
