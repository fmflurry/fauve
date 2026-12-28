import { expect, test } from '@playwright/test';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';

type Secret = { name: string; allGolems: boolean; origin?: string; hosts?: string[] };

test('a shared secret takes a golem input in place, and keeps its sites when replaced', async ({
  page,
  request,
}, testInfo) => {
  await page.setViewportSize({ width: 1100, height: 900 });
  const created = await request.post(`${gatewayUrl}/v1/bots`, { data: { name: 'Chef' } });
  const chef = (await created.json()) as { id: string };
  await request.put(`${gatewayUrl}/v1/secrets/TEAM_SITE_PASSWORD`, {
    data: { value: 'old-pass', allGolems: true },
  });
  const input = await request.put(`${gatewayUrl}/v1/bots/${chef.id}/secrets/TEAM_SITE_PASSWORD`, {
    data: { value: 'Hunter2-taskboard!', hosts: ['app.taskboard.example'] },
  });
  expect(input.status()).toBe(200);
  expect(await input.json()).toMatchObject({
    allGolems: true,
    origin: 'form',
    hosts: ['app.taskboard.example'],
  });

  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.dot.live')).toHaveAttribute('aria-label', 'Connected');
  await page.getByRole('link', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Secrets', exact: true }).click();
  const card = page.locator('[data-secret="TEAM_SITE_PASSWORD"]');
  const row = card.locator('[data-secret-toggle]');
  await expect(card.locator('[data-secret-summary]')).toHaveText(
    'All agents · app.taskboard.example',
  );
  await expect(row).toHaveAttribute('aria-expanded', 'false');
  await row.click();
  await expect(row).toHaveAttribute('aria-expanded', 'true');
  const sites = card.locator('[data-secret-hosts] input');
  await expect(sites).toHaveValue('app.taskboard.example');
  await expect(card.locator('[data-secret-hosts-note]')).toContainText(
    'Typed only on app.taskboard.example',
  );

  await card.getByPlaceholder('New value').fill('new-pass-2026');
  await card.getByRole('button', { name: 'Replace value' }).click();
  await expect(card.getByPlaceholder('New value')).toHaveValue('');
  await expect(sites).toHaveValue('app.taskboard.example');

  await sites.fill('app.taskboard.example, www.taskboard.example');
  await card.getByRole('button', { name: 'Save sites' }).click();
  await expect(card.locator('[data-secret-hosts-note]')).toContainText(
    'Typed only on app.taskboard.example, www.taskboard.example',
  );
  const listed = (await (await request.get(`${gatewayUrl}/v1/secrets`)).json()) as {
    secrets: Secret[];
  };
  expect(listed.secrets.find((secret) => secret.name === 'TEAM_SITE_PASSWORD')).toMatchObject({
    allGolems: true,
    origin: 'form',
    hosts: ['app.taskboard.example', 'www.taskboard.example'],
  });
  expect(await page.content()).not.toContain('new-pass-2026');
  await card.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: process.env['FAUVE_E2E_SITES_SHOT'] ?? testInfo.outputPath('secret-sites.png'),
  });

  await sites.press('Escape');
  await expect(row).toHaveAttribute('aria-expanded', 'false');
  await expect(sites).toHaveCount(0);
  await expect(row).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(row).toHaveAttribute('aria-expanded', 'true');

  await sites.fill('https://app.taskboard.example/login');
  await card.getByRole('button', { name: 'Save sites' }).click();
  await expect(sites).toHaveAttribute('aria-invalid', 'true');
  await expect(card.locator('[data-secret-hosts-note]')).toContainText('Up to 4 host names');
  await page.screenshot({
    path: process.env['FAUVE_E2E_SITES_BAD_SHOT'] ?? testInfo.outputPath('secret-sites-bad.png'),
  });
});
