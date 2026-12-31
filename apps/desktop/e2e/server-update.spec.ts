import { expect, test } from '@playwright/test';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';

for (const phone of [false, true]) {
  test(`server updates stay in view and target the selected gateway on ${phone ? 'phone' : 'desktop'}`, async ({
    page,
  }) => {
    await page.setViewportSize(phone ? { width: 375, height: 667 } : { width: 1080, height: 650 });
    await page.addInitScript((url) => {
      const first = { id: crypto.randomUUID(), name: 'Studio', url };
      const second = { id: crypto.randomUUID(), name: 'Cabin', url: 'https://cabin.example' };
      localStorage.setItem(
        'fauve.connections',
        JSON.stringify({
          activeId: first.id,
          connections: [first, second],
        }),
      );
    }, gatewayUrl);
    const starts: string[] = [];
    await page.route('https://cabin.example/**', (route) => route.fulfill({ status: 404 }));
    await page.route('**/health', (route) =>
      route.fulfill({
        json: {
          ok: true,
          version: route.request().url().startsWith(gatewayUrl) ? '0.158.0' : '0.157.0',
        },
      }),
    );
    await page.route('**/v1/host/update', (route) => {
      const start = route.request().method() === 'POST';
      if (start) starts.push(route.request().url());
      return route.fulfill({ json: { supported: true, state: start ? 'building' : 'idle' } });
    });

    await page.route(gatewayUrl + '/v1/bots', async (route) => {
      const response = await route.fetch();
      const { bots } = await response.json();
      await route.fulfill({
        json: {
          bots: Array.from({ length: 20 }, (_, i) => ({
            ...bots[0],
            id: crypto.randomUUID(),
            name: 'Golem ' + i,
          })),
        },
      });
    });
    await page.goto('/');
    const banner = page.getByRole('link', { name: /Server update/ });
    await expect(banner).toBeInViewport({ ratio: 1 });
    const sidebar = page.getByRole('complementary', { name: 'Agents' });
    await expect(sidebar.getByText('Golem 19', { exact: true })).toBeAttached();
    await sidebar.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await expect(banner).toBeInViewport({ ratio: 1 });
    await banner.click();
    await expect(page).toHaveURL(/section=server#gateway-update$/);
    const update = page.getByRole('region', { name: 'Server update' });
    const restart = update.getByRole('button', { name: 'Update & restart' });
    await expect(update).toContainText('Studio · Fauve 0.158.0');
    await expect(restart).toBeInViewport({ ratio: 1 });

    await page.getByRole('combobox', { name: 'Active server' }).click();
    await page.getByRole('option', { name: /Cabin/ }).click();
    await expect(update).toContainText('Cabin · Fauve 0.157.0');
    expect(starts).toEqual([]);
    await restart.click();
    await expect(update.getByRole('button', { name: 'Updating…' })).toBeDisabled();
    expect(starts).toEqual(['https://cabin.example/v1/host/update']);
    // A list still on its way when the test ends would fail the next one.
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  });
}

test.describe('companion home', () => {
  test.use({ storageState: { cookies: [], origins: [] }, reducedMotion: 'reduce' });

  test('offers the server update at home, defers it per version and starts it in one click', async ({
    page,
    request,
  }, testInfo) => {
    const { bots } = await (await request.get(gatewayUrl + '/v1/bots')).json();
    const settings = await (await request.get(gatewayUrl + '/v1/settings')).json();
    await page.route('**/v1/settings', (route) =>
      route.fulfill({ json: { ...settings, companionId: bots[0].id } }),
    );
    await page.addInitScript((url) => {
      const id = 'a82ffa94-63da-4231-99ef-a2dbd75fb432';
      localStorage.setItem(
        'fauve.connections',
        JSON.stringify({ activeId: id, connections: [{ id, name: 'Studio', url }] }),
      );
    }, gatewayUrl);
    let version = '0.158.0';
    await page.route('**/health', (route) =>
      route.fulfill({ json: { ok: true, version, masterVersion: '9.9.9' } }),
    );
    const starts: string[] = [];
    await page.route('**/v1/host/update', (route) => {
      if (route.request().method() === 'POST') starts.push(route.request().url());
      return route.fulfill({
        json: { supported: true, state: starts.length ? 'building' : 'idle' },
      });
    });

    await page.goto('/');
    const home = page.locator('fauve-companion-home');
    const prompt = home.getByRole('complementary', { name: 'Server update' });
    const update = prompt.getByRole('button', { name: 'Update now' });
    const later = prompt.getByRole('button', { name: 'Later' });
    await expect(home.getByRole('textbox', { name: 'Message' })).toBeVisible();
    await expect(prompt).toContainText('Server update available');
    await expect(prompt).toContainText('0.158.0 → 9.9.9');
    await expect(prompt).toContainText('Restarting Studio briefly disconnects everyone.');
    await expect(update).toBeInViewport({ ratio: 1 });
    await expect(home.locator('fauve-golem-stage :is(.lit, .flat)')).toBeVisible({
      timeout: 15_000,
    });
    await page.screenshot({ path: testInfo.outputPath('home.png') });
    await page.setViewportSize({ width: 375, height: 667 });
    await expect(later).toBeInViewport({ ratio: 1 });
    await expect(update).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: testInfo.outputPath('phone.png') });
    await later.click();
    await expect(prompt).toBeHidden();
    await page.reload();
    await expect(home.getByRole('textbox', { name: 'Message' })).toBeVisible();
    await expect(prompt).toBeHidden();
    expect(starts).toEqual([]);

    version = '0.158.1';
    await page.reload();
    await update.click();
    await expect(prompt.getByRole('button', { name: 'Updating…' })).toBeDisabled();
    expect(starts).toEqual([gatewayUrl + '/v1/host/update']);
    await expect(page).not.toHaveURL(/settings/);
  });
});
