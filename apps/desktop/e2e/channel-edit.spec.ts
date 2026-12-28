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
type ChannelRead = { id: string; title: string; participants: string[]; bearerId: string };

test('edits a channel and a project channel, and keeps a removed project golem out', async ({
  page,
  request,
}, testInfo) => {
  const tag = testInfo.retry === 0 ? '' : ` ${testInfo.retry}`;
  const golems: Record<string, Named> = {};
  for (const name of ['Atlas', 'Brume', 'Cobalt', 'Delta']) {
    golems[name] = await send<Named>(request, 'post', '/v1/bots', { name: `${name}${tag}` });
  }
  const id = (name: string) => golems[name]?.id ?? '';
  const channel = await send<ChannelRead>(request, 'post', '/v1/channels', {
    title: `Launch${tag}`,
    bearerId: id('Atlas'),
    participants: [id('Brume')],
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await connect(page);
  await page.goto(`/threads/${channel.id}`);
  await expect(page).toHaveURL(`/channels/${channel.id}`);
  await page.getByRole('button', { name: 'Channel settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Channel settings' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('checkbox', { name: `Atlas${tag} Bearer` })).toBeDisabled();
  await expect(dialog.locator('.count')).toHaveText('2 / 8');
  const mode = dialog.getByLabel('Steering mode');
  await expect(mode).toHaveValue('auto');
  await mode.selectOption('queue');
  await dialog.getByLabel('Name').fill(`Launch v2${tag}`);
  await dialog.getByRole('checkbox', { name: `Brume${tag}` }).uncheck();
  await dialog.getByRole('checkbox', { name: `Cobalt${tag}` }).check();
  await dialog.getByRole('checkbox', { name: `Delta${tag}` }).check();
  await expect(dialog.locator('.count')).toHaveText('3 / 8');
  await page.screenshot({ path: testInfo.outputPath('edit-dialog.png') });
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('.participants li')).toHaveText([
    `Atlas${tag}`,
    `Cobalt${tag}`,
    `Delta${tag}`,
  ]);
  await expect(page.locator('.transcript .notice')).toContainText(
    `The owner added Cobalt${tag} and Delta${tag} to the channel`,
  );
  await page.screenshot({ path: testInfo.outputPath('edited-channel.png') });

  const board = await send<Named>(request, 'post', '/v1/boards', { name: `Maison${tag}` });
  for (const [title, golem] of [
    ['Plan the kitchen', 'Atlas'],
    ['Compare quotes', 'Brume'],
  ] as const) {
    await send(request, 'post', `/v1/boards/${board.id}/cards`, {
      title,
      column: 'todo',
      golemId: id(golem),
    });
  }
  const project = await send<ChannelRead>(request, 'post', `/v1/boards/${board.id}/channel`, {});
  expect(project.participants).toEqual([id('Atlas'), id('Brume')]);
  await page.goto(`/channels/${project.id}`);
  await page.getByRole('button', { name: 'Channel settings', exact: true }).click();
  await expect(mode).toHaveValue('auto');
  await mode.selectOption('golem:' + id('Atlas'));
  await dialog.getByRole('checkbox', { name: `Brume${tag}` }).uncheck();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await send(request, 'post', `/v1/boards/${board.id}/cards`, {
    title: 'Book the plumber',
    column: 'todo',
    golemId: id('Brume'),
  });
  const after = (await (
    await request.get(`${gatewayUrl}/v1/channels/${project.id}`)
  ).json()) as ChannelRead;
  expect(after.participants).toEqual([id('Atlas')]);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/channels/${channel.id}`);
  await page.getByRole('button', { name: 'Channel settings', exact: true }).click();
  await expect(dialog).toBeVisible();
  await expect(mode).toHaveValue('queue');
  await page.screenshot({ path: testInfo.outputPath('phone-edit-dialog.png') });
  await mode.selectOption('auto');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Channel settings' }).click();
  await expect(mode).toHaveValue('queue');
  await page.goto(`/channels/${project.id}`);
  await page.getByRole('button', { name: 'Channel settings' }).click();
  await expect(mode).toHaveValue('golem:' + id('Atlas'));
});

for (const width of [390, 1366]) {
  test(
    'restores the last channel and each unsent draft at width ' + width,
    async ({ page, request }) => {
      const { id: bearerId } = await send<Named>(request, 'post', '/v1/bots', {
        name: 'Drafts ' + width,
      });
      const make = (title: string) =>
        send<ChannelRead>(request, 'post', '/v1/channels', { title, bearerId });
      const a = await make('Notes ' + width);
      const b = await make('Reviews ' + width);
      await connect(page);
      await page.setViewportSize({ width, height: 844 });
      const editor = page.locator('fauve-chat-composer .editor');
      await page.goto('/channels/' + a.id);
      await editor.fill('First unsent draft');
      await page.goto('/channels/' + b.id);
      await expect(editor).toHaveText('');
      await editor.fill('Second unsent draft');
      await page.goto('/settings');
      await expect(page.getByLabel('Search settings')).toBeVisible();
      await page.goto('/channels');
      await expect(page).toHaveURL(new RegExp(b.id + '$'));
      await expect(editor).toHaveText('Second unsent draft');
      await page.goto('/channels/' + a.id);
      await expect(editor).toHaveText('First unsent draft');
    },
  );
}

test('deletes from the phone list without opening the channel', async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const bearer = await send<Named>(request, 'post', '/v1/bots', { name: 'List keeper' });
  const channel = await send<ChannelRead>(request, 'post', '/v1/channels', {
    title: 'Temporary topic',
    bearerId: bearer.id,
  });
  await connect(page);
  await page.goto('/channels');
  const remove = page.getByRole('button', { name: 'Delete channel ' + channel.title });
  const dialog = page.getByRole('alertdialog');
  await remove.click();
  await expect(dialog).toContainText('Delete Temporary topic?');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(page).toHaveURL(/\/channels$/);
  expect((await request.get(gatewayUrl + '/v1/channels/' + channel.id)).status()).toBe(200);
  await remove.click();
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(remove).toHaveCount(0);
  await expect(page).toHaveURL(/\/channels$/);
  expect((await request.get(gatewayUrl + '/v1/channels/' + channel.id)).status()).toBe(404);
});

test('deletes an archived thread and leaves a second open client on the list', async ({
  page,
  request,
  context,
}) => {
  const bearer = await send<Named>(request, 'post', '/v1/bots', { name: 'Archive keeper' });
  const channel = await send<ChannelRead>(request, 'post', '/v1/channels', {
    title: 'Retired thread',
    bearerId: bearer.id,
  });
  const path = '/channels/' + channel.id;
  await send(request, 'post', '/v1' + path + '/archive', {});
  await connect(page);
  await page.goto(path);
  const second = await context.newPage();
  await second.goto(path);
  await expect(second.getByRole('button', { name: 'Channel actions' })).toBeVisible();
  const menu = page.getByRole('button', { name: 'Channel actions' });
  await menu.click();
  await expect(page.locator('.tools button:visible')).toHaveText(['Delete']);
  const colorOf = (label: string) =>
    page
      .locator('.tools button', { hasText: label })
      .evaluate((entry) => getComputedStyle(entry).color);
  expect(await colorOf('Delete')).not.toBe(await colorOf('Archive'));
  await page.keyboard.press('Escape');
  await expect(page.locator('.tools')).toBeHidden();
  await menu.click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('Delete Retired thread?');
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  for (const client of [page, second]) {
    await expect(client).toHaveURL(/\/channels$/);
    await expect(client.getByText(channel.title, { exact: true })).toHaveCount(0);
  }
  expect((await request.get(gatewayUrl + '/v1' + path)).status()).toBe(404);
});
