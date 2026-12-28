import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';

async function connect(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.dot.live')).toHaveAttribute('aria-label', 'Connected');
  await page.evaluate(() => localStorage.removeItem('fauve.projectFocus'));
}

async function send<T>(request: APIRequestContext, path: string, data: unknown): Promise<T> {
  const response = await request.post(`${gatewayUrl}${path}`, { data });
  expect(response.ok(), `${path} ${response.status()}`).toBe(true);
  return (await response.json()) as T;
}

type Named = { id: string; name: string };
type Message = { id: string; text: string; reactions?: string[]; replyToId?: string };
type ChannelRead = { id: string; running: boolean; messages: Message[] };

async function idle(request: APIRequestContext, id: string): Promise<ChannelRead> {
  let channel: ChannelRead | null = null;
  await expect
    .poll(async () => {
      const response = await request.get(`${gatewayUrl}/v1/channels/${id}`);
      channel = (await response.json()) as ChannelRead;
      return channel.running;
    })
    .toBe(false);
  if (channel === null) {
    throw new Error('the channel was never read');
  }
  return channel;
}

function row(page: Page, id: string): Locator {
  return page.locator(`.transcript > li[data-message-id="${id}"]`);
}

function menu(page: Page): Locator {
  return page.getByRole('menu', { name: 'Context menu' });
}

test('a right-click on a channel message offers React, Reply, Forward and Copy', async ({
  page,
  context,
  request,
}, testInfo) => {
  const tag = testInfo.retry === 0 ? '' : ` ${testInfo.retry}`;
  const orion = await send<Named>(request, '/v1/bots', { name: `Orion${tag}` });
  const vega = await send<Named>(request, '/v1/bots', { name: `Vega Menu${tag}` });
  const created = await send<ChannelRead>(request, '/v1/channels', {
    title: `Launch plan${tag}`,
    bearerId: orion.id,
    participants: [vega.id],
    message: 'Give me two launch options.',
  });
  const first = await idle(request, created.id);
  const answer = first.messages[1];
  if (answer === undefined) {
    throw new Error('the first turn wrote no answer');
  }

  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.setViewportSize({ width: 1280, height: 860 });
  await connect(page);
  await page.goto(`/channels/${created.id}`);
  await expect(row(page, answer.id)).toBeVisible();

  await row(page, answer.id).click({ button: 'right', position: { x: 120, y: 30 } });
  await expect(menu(page).getByRole('menuitem')).toHaveText([
    'React…',
    'Reply',
    'Forward…',
    'Copy message',
  ]);
  await page.screenshot({ path: testInfo.outputPath('menu-right-click.png') });

  await menu(page).getByRole('menuitem', { name: 'React…' }).click();
  const strip = row(page, answer.id).getByRole('group', { name: 'React' });
  await expect(strip.getByRole('button')).toHaveCount(8);
  await strip.getByRole('button', { name: '🙏' }).click();
  await expect(row(page, answer.id).locator('fauve-message-reactions')).toHaveText('🙏');
  await expect
    .poll(async () => {
      const read = await idle(request, created.id);
      return read.messages.find((message) => message.id === answer.id)?.reactions;
    })
    .toEqual(['🙏']);

  await row(page, answer.id).hover();
  await row(page, answer.id).getByRole('button', { name: 'More actions' }).click();
  await expect(menu(page).getByRole('menuitem')).toHaveCount(4);
  await page.screenshot({ path: testInfo.outputPath('menu-more-button.png') });

  await menu(page).getByRole('menuitem', { name: 'Copy message' }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(answer.text);

  await row(page, answer.id).click({ button: 'right', position: { x: 120, y: 30 } });
  await menu(page).getByRole('menuitem', { name: 'Reply' }).click();
  await expect(page.locator('.reply-bar .reply-text')).toHaveText(/^Orion.*: /);
  const field = page.locator('fauve-chat-composer [role="textbox"]');
  await field.click();
  await field.pressSequentially('The first one.');
  await page.screenshot({ path: testInfo.outputPath('menu-reply-bar.png') });
  await page.locator('fauve-chat-composer button.send').click();
  await expect(page.locator('.reply-bar')).toHaveCount(0);
  const replied = await idle(request, created.id);
  expect(replied.messages.find((message) => message.text === 'The first one.')?.replyToId).toBe(
    answer.id,
  );

  await row(page, answer.id).scrollIntoViewIfNeeded();
  await row(page, answer.id).click({ button: 'right', position: { x: 120, y: 30 } });
  await menu(page).getByRole('menuitem', { name: 'Forward…' }).click();
  const targets = row(page, answer.id).getByRole('group', { name: 'Forward to' });
  await expect(targets.getByRole('button', { name: `Vega Menu${tag}`, exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('menu-forward-strip.png') });
  await targets.getByRole('button', { name: `Vega Menu${tag}`, exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator('.transcript li.user').last()).toContainText(
    `Forwarded from Orion${tag} in the channel Launch plan${tag}:`,
  );
  await page.screenshot({ path: testInfo.outputPath('menu-forwarded.png') });
});
