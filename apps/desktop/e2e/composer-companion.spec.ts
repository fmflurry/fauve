import { expect, test, type Page } from '@playwright/test';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';

test.use({ storageState: { cookies: [], origins: [] }, reducedMotion: 'reduce' });

async function openChannel(page: Page) {
  const request = page.request;
  const bot = async (name: string): Promise<{ id: string }> => {
    const made = await request.post(`${gatewayUrl}/v1/bots`, { data: { name } });
    expect(made.ok()).toBe(true);
    return made.json();
  };
  const [jeff, lead] = await Promise.all([bot('Jeff'), bot('Studio PO')]);
  const title = 'Studio';
  const made = await request.post(`${gatewayUrl}/v1/channels`, {
    data: { title, bearerId: lead.id, participants: [jeff.id] },
  });
  expect(made.ok()).toBe(true);
  const channel = await made.json();
  // Keep the lists independent of the agents and channels left by earlier tests on this gateway.
  await page.route('**/v1/bots', (route) => route.fulfill({ json: { bots: [jeff, lead] } }));
  await page.route('**/v1/channels', (route) => route.fulfill({ json: { channels: [channel] } }));
  await page.route('**/v1/settings', async (route) => {
    const settings = await (await route.fetch()).json();
    await route.fulfill({ json: { ...settings, companionId: jeff.id } });
  });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const field = page.getByRole('textbox', { name: 'Message', exact: true });
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await button('Connect').click();
  await field.fill('Private draft');
  await button('Channels').click();
  await page.getByRole('link', { name: /Studio/ }).click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await expect(field).toHaveCount(1);
  await expect(field).toHaveAttribute('aria-placeholder', 'Write to Studio PO…');
  await field.fill('Channel draft');

  return { button, field, channel };
}

test('the foreground conversation owns the editor and keeps its draft', async ({ page }) => {
  const { button, field, channel } = await openChannel(page);
  await button('Message Jeff privately').click();
  await expect(field).toBeFocused();
  await expect(field).toHaveText('Private draft');
  await page.keyboard.insertText('!');
  await expect(field).toHaveText('Private draft!');
  await page.keyboard.press('Escape');
  await expect(button('Message Jeff privately')).toBeFocused();
  await expect(field).toHaveText('Channel draft');
  const posted = page.waitForRequest(`**/v1/channels/${channel.id}/messages`);
  await button('Send').click();
  expect((await posted).postDataJSON()).toMatchObject({ text: 'Channel draft' });
  await button('Message Jeff privately').click();
  await expect(field).toHaveText('Private draft!');
});

test('suggestions go to the private draft and settings preserve the channel draft', async ({
  page,
}) => {
  const { button, field } = await openChannel(page);
  await button('Behind the scenes').click();
  await button('Sum it up').click();
  await expect(field).toBeFocused();
  await expect(field).toHaveText(
    'Private draft\nSum up this channel: what is decided, what is open?',
  );
  await button('Back to Channels').click();
  await expect(field).toHaveText('Channel draft');

  await button('Behind the scenes').click();
  await page.getByRole('button', { name: /memory, routines and model/ }).click();
  await expect(page.getByRole('region', { name: 'Agent panel' })).toBeVisible();
  await expect(field).toHaveCount(1);
  await page.locator('fauve-chat-page .scrim').click();
  await expect(field).toHaveText('Channel draft');
});

test('a private reply cannot interrupt a thread with the same agent', async ({ page, request }) => {
  const created = await request.post(`${gatewayUrl}/v1/bots`, { data: { name: 'Jeff' } });
  expect(created.ok()).toBe(true);
  const { id }: { id: string } = await created.json();
  await page.route('**/v1/settings', async (route) => {
    const settings = await (await route.fetch()).json();
    await route.fulfill({ json: { ...settings, companionId: id } });
  });
  const chat = `${gatewayUrl}/v1/bots/${id}/messages`;
  const send = async (content: string) => {
    const response = await request.post(chat, { data: { content } });
    expect(response.ok()).toBe(true);
  };
  await send('How do I play Jax?');
  const { messages } = await (await request.get(chat)).json();
  const thread = await request.post(`${gatewayUrl}/v1/channels/transfer`, {
    data: {
      botId: id,
      source: { threadFrom: messages.at(-1).id },
      destination: { title: 'Gnar vs Jax', bearerId: id },
    },
  });
  expect(thread.ok()).toBe(true);
  const { id: threadId } = await thread.json();
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Connect').click();
  await button('Threads').click();
  await page.locator(`a[href="/threads/${threadId}"]`).click();
  const transcript = page.getByRole('list', { name: 'Thread' });
  await expect(transcript).toContainText('How do I play Jax?');
  const draft = page.getByRole('textbox', { name: 'Message', exact: true });
  await expect(draft).toHaveAttribute('aria-placeholder', 'Reply in this thread…');
  await draft.fill('I won the lane');
  // Wait for this client to receive the private reply before checking what it rendered.
  const updated = page.waitForResponse(
    async (response) =>
      response.url().startsWith(chat) &&
      response.request().method() === 'GET' &&
      (await response.text()).includes('Echo: Review the invoice'),
  );
  await send('Review the invoice');
  await updated;
  const home = page.locator('fauve-companion-home');
  const words = home.locator('.scene .updates > .words');
  await expect(words).toHaveCount(1);
  await expect(words).toBeHidden();
  await expect(home.locator('.room')).toBeHidden();
  await expect(home.locator('.dock .home fauve-companion-portrait')).toBeVisible();
  await expect(home.locator('.thread-view')).not.toContainText('invoice');
  const panel = await home.locator('.thread-view').boundingBox();
  expect(panel?.width).toBeGreaterThan((page.viewportSize()?.width ?? 0) * 0.9);
  await page.screenshot({ path: test.info().outputPath('thread-draft.png'), scale: 'css' });
  await expect(transcript).not.toContainText('invoice');
  await button('Message Jeff privately').click();
  await expect(page.locator('fauve-chat-page .transcript')).toContainText(
    'Echo: Review the invoice',
  );
  await button('Back to Threads').click();
  await expect(draft).toHaveText('I won the lane');
  await expect(words).toBeHidden();
  await expect(button('Message Jeff privately')).toBeFocused();
  await expect(home.locator('.thread-view')).not.toContainText('invoice');
});
