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
  await button('Message Jeff').click();
  await expect(field).toBeFocused();
  await expect(field).toHaveText('Private draft');
  await page.keyboard.insertText('!');
  await expect(field).toHaveText('Private draft!');
  await button('Back to Channels').click();
  await expect(field).toHaveText('Channel draft');
  const posted = page.waitForRequest(`**/v1/channels/${channel.id}/messages`);
  await button('Send').click();
  expect((await posted).postDataJSON()).toMatchObject({ text: 'Channel draft' });
  await button('Message Jeff').click();
  await expect(field).toHaveText('Private draft!');
});

test('suggestions go to the private draft and settings preserve the channel draft', async ({
  page,
}) => {
  const { button, field } = await openChannel(page);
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
