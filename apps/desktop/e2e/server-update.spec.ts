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
    const sidebar = page.getByRole('complementary', { name: 'Golems' });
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
