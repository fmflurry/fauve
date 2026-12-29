import { expect, test } from '@playwright/test';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';

test('pick the new provider’s effort before the current turn finishes', async ({
  page,
  request,
}) => {
  const created = await request.post(gatewayUrl + '/v1/bots', { data: { name: 'Effort test' } });
  const bot = (await created.json()) as { id: string };
  const agents = [
    { id: 'claude', label: 'Claude Code', installed: true, installHint: null },
    { id: 'vibe', label: 'Mistral Vibe', installed: true, installHint: null },
  ];
  const claude = {
    provider: 'claude',
    models: [
      { id: 'opus', label: 'Opus 5.5' },
      { id: 'sonnet', label: 'Sonnet' },
    ],
    defaultId: 'sonnet',
    efforts: [{ id: 'high', label: 'High' }],
    defaultEffort: null,
  };
  const vibe = {
    provider: 'vibe',
    models: [{ id: 'mistral', label: 'Mistral' }],
    defaultId: 'mistral',
    efforts: [],
    defaultEffort: null,
  };
  const changes: unknown[] = [];
  let switched = false;
  const turn = Promise.withResolvers<void>();
  let current = { ...bot, agent: 'vibe', model: 'mistral', effort: null };
  await page.route('**/v1/bots', (route) => route.fulfill({ json: { bots: [current] } }));
  await page.route('**/v1/agents', (route) => route.fulfill({ json: { agents } }));
  await page.route('**/v1/bots/*/models', (route) =>
    route.fulfill({ json: switched ? claude : vibe }),
  );
  await page.route('**/v1/models?agent=claude*', (route) => {
    const model = new URL(route.request().url()).searchParams.get('model');
    return route.fulfill({ json: model === 'opus' ? claude : { ...claude, efforts: [] } });
  });
  await page.route('**/v1/bots/' + bot.id, async (route) => {
    const req = route.request();
    if (req.method() !== 'PATCH' || req.postDataJSON().read !== undefined) return route.continue();
    changes.push(req.postDataJSON());
    await turn.promise;
    switched = true;
    current = { ...bot, ...req.postDataJSON() };
    return route.fulfill({ json: current });
  });
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).tap();
  await expect(page.locator('.dot.live')).toHaveAttribute('aria-label', 'Connected');
  await page.goto('/?bot=' + bot.id);
  await page.getByRole('button', { name: /Agent: Effort test/ }).tap();
  await page.locator('.golem-menu button').filter({ hasText: 'Settings' }).tap();
  await page
    .locator('fauve-bot-panel')
    .getByRole('button', { name: /^Model/ })
    .tap();
  const menu = page.locator('#fauve-model-menu');
  await menu.getByRole('button', { name: 'Claude Code' }).tap();
  await menu.getByRole('combobox', { name: 'Model' }).tap();
  await menu.getByRole('option', { name: 'Opus 5.5' }).tap();
  const effort = menu.getByRole('combobox', { name: 'Effort' });
  await effort.tap();
  await menu.getByRole('option', { name: 'High' }).tap();
  await expect(effort).toHaveText('High');
  expect(changes).toEqual([]);
  await menu.getByRole('button', { name: 'Use Claude Code' }).tap();
  await expect.poll(() => changes).toEqual([{ agent: 'claude', model: 'opus', effort: 'high' }]);
  await expect(effort).toHaveText('High');
  await expect(menu.locator('[aria-busy=true]')).toHaveCount(0);
  turn.resolve();
  await expect(menu.locator('.saving')).toBeEmpty();
  await expect(effort).toBeEnabled();
  await expect(effort).toHaveText('High');
});
