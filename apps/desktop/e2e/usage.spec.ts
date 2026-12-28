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

test('shows provider quotas in French and refreshes them on a phone', async ({
  page,
}, testInfo) => {
  await connect(page);
  await page.evaluate(() => localStorage.setItem('fauve.language', 'fr'));
  const limit = (id: string, usedPercent: number, hours: number) => ({
    id,
    usedPercent,
    resetsAt: new Date(Date.now() + hours * 3_600_000).toISOString(),
  });
  await page.route('**/v1/providers/usage*', (route) => {
    const fresh = new URL(route.request().url()).searchParams.get('refresh') === '1';
    return route.fulfill({
      json: {
        providers: [
          {
            id: 'claude',
            label: 'Claude Code',
            state: 'ok',
            canSignIn: true,
            windows: [limit('5h', fresh ? 42 : 34, 2), limit('week', 82, 88)],
          },
          {
            id: 'opencode',
            label: 'OpenCode',
            state: 'ok',
            windows: [limit('5h', 16, 3), limit('week', 40, 125), limit('month', 21, 262)],
          },
          {
            id: 'codex',
            label: 'Codex',
            state: 'ok',
            windows: [limit('5h', 97.4, 1), limit('week', 54, 72)],
          },
          {
            id: 'antigravity',
            label: 'Antigravity',
            state: 'ok',
            canSignIn: true,
            windows: [],
            groups: [
              { label: 'Gemini Models', windows: [limit('5h', 10, 4), limit('week', 61, 93)] },
              {
                label: 'Claude and GPT models',
                windows: [limit('5h', 0, 4), limit('week', 100, 93)],
              },
            ],
          },
          {
            id: 'vibe',
            label: 'Mistral Vibe',
            state: 'unavailable',
            signedIn: true,
            canSignIn: true,
            windows: [],
            message: 'No limit reported',
          },
        ],
      },
    });
  });
  await page.goto('/settings?section=usage');
  const quotas = page.getByRole('region', { name: 'Quotas des fournisseurs' });
  const claude = quotas.getByRole('meter', { name: 'Claude Code 5 h' });
  await expect(claude).toContainText('34 % consommés');
  await expect(claude).toContainText('66 % restants');
  await expect(quotas.getByRole('meter', { name: 'Codex 5 h' })).toContainText('2,6 % restants');
  await expect(
    quotas.getByRole('meter', { name: 'Antigravity Gemini Models Semaine' }),
  ).toBeVisible();
  await expect(quotas.getByText('Connecté. Aucun quota communiqué.')).toBeVisible();
  await expect(page.getByRole('button', { name: '7 jours', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '30 jours', exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('quotas.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await quotas.getByRole('button', { name: /Actualiser/ }).click();
  await expect(claude).toContainText('58 % restants');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: testInfo.outputPath('quotas-phone.png') });
});
