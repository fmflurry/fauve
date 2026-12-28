import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';

async function connect(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.dot.live')).toHaveAttribute('aria-label', 'Connected');
  await page.evaluate(() => localStorage.removeItem('fauve.projectFocus'));
}

async function send<T>(
  request: APIRequestContext,
  method: 'post' | 'patch',
  path: string,
  data: unknown,
): Promise<T> {
  const response = await request[method](`${gatewayUrl}${path}`, { data });
  expect(response.ok(), `${path} ${response.status()}`).toBe(true);
  return (await response.json()) as T;
}

type Named = { id: string; name: string };

async function seed(request: APIRequestContext, tag: string): Promise<Record<string, Named>> {
  const golems: Record<string, Named> = {};
  for (const name of ['Kestrel', 'Plover', 'Osprey', 'Heron', 'Wren']) {
    golems[name] = await send<Named>(request, 'post', '/v1/bots', { name: `${name}${tag}` });
  }
  const atelier = await send<Named>(request, 'post', '/v1/boards', {
    name: `Atelier${tag}`,
    scope: 'personal',
    color: '#d97757',
  });
  await send(request, 'post', `/v1/boards/${atelier.id}/cards`, {
    title: 'Plan the kitchen',
    column: 'todo',
    golemId: golems['Kestrel']?.id,
  });
  await send(request, 'post', `/v1/boards/${atelier.id}/cards`, {
    title: 'Paint the door',
    column: 'todo',
    golemId: golems['Plover']?.id,
  });
  const harbor = await send<Named>(request, 'post', '/v1/boards', {
    name: `Harbor${tag}`,
    scope: 'work',
    color: '#4f8fd6',
  });
  await send(request, 'post', `/v1/boards/${harbor.id}/cards`, {
    title: 'Payment API',
    column: 'todo',
    golemId: golems['Osprey']?.id,
  });
  await send(request, 'patch', `/v1/boards/${harbor.id}`, { golemIds: [golems['Heron']?.id] });
  return golems;
}

function list(page: Page, label: string) {
  return page.locator(`fauve-bot-list section.group[aria-label="${label}"]`);
}

function rows(page: Page, label: string) {
  return list(page, label).locator('.row .name');
}

test('narrows the golem sidebar to the focus and keeps the generalists', async ({
  page,
  request,
}, testInfo) => {
  const tag = testInfo.retry === 0 ? '' : ` ${testInfo.retry}`;
  await seed(request, tag);
  await page.setViewportSize({ width: 1440, height: 900 });
  await connect(page);
  await page.goto('/');
  await page
    .getByRole('navigation', { name: 'Views' })
    .getByRole('link', { name: 'Agents' })
    .click();

  await expect(rows(page, 'Agents')).toContainText([`Kestrel${tag}`, `Osprey${tag}`]);
  await expect(list(page, 'Generalist agents')).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('sidebar-all.png') });

  const sidebar = page.locator('aside').first();
  await sidebar
    .getByRole('group', { name: 'Quick filter' })
    .getByRole('button', { name: 'Work' })
    .click();
  await expect(rows(page, 'Agents')).toContainText([`Osprey${tag}`, `Heron${tag}`]);
  await expect(rows(page, 'Agents')).not.toContainText([`Kestrel${tag}`]);
  await expect(rows(page, 'Generalist agents')).toContainText([`Wren${tag}`]);
  await expect(rows(page, 'Generalist agents')).not.toContainText([`Kestrel${tag}`]);
  await page.screenshot({ path: testInfo.outputPath('sidebar-work.png') });

  await page.goto('/boards');
  await expect(page.getByRole('button', { name: /^Focus: Work/ })).toBeVisible();
  await expect(page.locator('nav.boards ul a', { hasText: `Harbor${tag}` })).toHaveCount(1);
  await expect(page.locator('nav.boards ul a', { hasText: `Atelier${tag}` })).toHaveCount(0);
  await page.goto('/');
  await page
    .getByRole('navigation', { name: 'Views' })
    .getByRole('link', { name: 'Agents' })
    .click();

  await sidebar
    .getByRole('group', { name: 'Quick filter' })
    .getByRole('button', { name: 'All' })
    .click();
  await sidebar.getByRole('button', { name: `Kestrel${tag}`, exact: true }).click();
  await sidebar
    .getByRole('group', { name: 'Quick filter' })
    .getByRole('button', { name: 'Work' })
    .click();
  await expect(rows(page, 'Agents')).toContainText([
    `Kestrel${tag}`,
    `Osprey${tag}`,
    `Heron${tag}`,
  ]);
  await expect(page.locator('fauve-bot-list')).not.toContainText(`Plover${tag}`);
  await page.getByLabel('Message', { exact: true }).pressSequentially('ask @Plov');
  const choices = page.getByRole('listbox');
  await expect(choices.getByRole('option', { name: `Plover${tag}` })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('sidebar-open-golem-tags.png') });
  await page.keyboard.press('Escape');
});

test('gives the phone the same sidebar focus', async ({ page, request }, testInfo) => {
  const tag = ` phone${testInfo.retry === 0 ? '' : ` ${testInfo.retry}`}`;
  await seed(request, tag);
  await page.setViewportSize({ width: 390, height: 844 });
  await connect(page);
  await page.goto('/');
  await page.getByRole('button', { name: /^Focus:/ }).click();
  await page.getByRole('checkbox', { name: new RegExp(`Atelier${tag}`) }).check();
  await expect(rows(page, 'Agents')).toContainText([`Kestrel${tag}`]);
  await expect(rows(page, 'Agents')).not.toContainText([`Osprey${tag}`]);
  await expect(rows(page, 'Generalist agents')).toContainText([`Wren${tag}`]);
  await page.getByRole('button', { name: /^Focus:/ }).click();
  await page.screenshot({ path: testInfo.outputPath('phone-sidebar-focus.png') });
});
