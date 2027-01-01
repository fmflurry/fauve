import { expect, test } from '@playwright/test';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';

test('repairs missing PR links on a phone without forcing Done', async ({
  page,
  request,
}, info) => {
  const board = await request.post(`${gatewayUrl}/v1/boards`, { data: { name: 'CI checks' } });
  expect(board.ok()).toBe(true);
  const { id } = await board.json();
  const cards = `${gatewayUrl}/v1/boards/${id}/cards`;
  const workItemUrl = 'https://dev.azure.com/org/project/_workitems/edit/88';
  const added = await request.post(cards, {
    data: {
      title: 'Split CI jobs',
      description: 'PRs #117, #400',
      workItemUrl,
      addPullRequests: ['team/api#676', 'team/api#654'],
    },
  });
  expect(added.ok()).toBe(true);
  const route = cards + '/' + (await added.json()).id;
  expect(
    (await request.post(route + '/move', { data: { column: 'review', position: 0 } })).ok(),
  ).toBe(true);

  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).tap();
  await expect(page.locator('.dot.live')).toHaveAttribute('aria-label', 'Connected');
  await page.goto('/boards/' + id);
  const dialog = page.getByRole('dialog', { name: 'Split CI jobs' });
  const open = async () => {
    await page.getByRole('tab', { name: /Review/ }).tap();
    await page.locator('.phone-card .card').filter({ hasText: 'Split CI jobs' }).tap();
    await expect(dialog).toBeInViewport({ ratio: 0.99 });
    await dialog.evaluate((sheet) => Promise.all(sheet.getAnimations().map((a) => a.finished)));
  };
  await open();
  const save = dialog.getByRole('button', { name: 'Save', exact: true });
  const first = dialog.getByLabel('GitHub link for PR #117');
  await expect(first).toBeVisible();
  await page.screenshot({ path: info.outputPath('repair.png'), scale: 'css' });
  await first.fill('team/web#400');
  await expect(save).toBeDisabled();
  await first.fill('https://github.com/team/web/pull/117');
  await dialog.getByLabel('GitHub link for PR #400').fill('team/api#400');
  const saved = page.waitForResponse(
    (response) => response.request().method() === 'PATCH' && response.url() === route,
  );
  await save.tap();
  expect(await (await saved).json()).toMatchObject({ column: 'review', workItemUrl });
  await page.reload();
  await open();
  await expect(first).toHaveCount(0);
  const links = dialog.getByRole('list', { name: 'Pull requests' }).getByRole('link');
  await expect(links).toHaveCount(4);
  await expect(links.filter({ hasText: 'team/web#117' })).toHaveAttribute(
    'href',
    'https://github.com/team/web/pull/117',
  );
  await expect(links.filter({ hasText: 'team/api#400' })).toHaveAttribute(
    'href',
    'https://github.com/team/api/pull/400',
  );
  await page.screenshot({ path: info.outputPath('linked.png'), scale: 'css' });
});
