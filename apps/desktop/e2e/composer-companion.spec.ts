import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';

test.use({ storageState: { cookies: [], origins: [] }, reducedMotion: 'reduce' });

test('only the foreground conversation takes input and each keeps its draft', async ({
  page,
  request,
}) => {
  const bot = async (name: string) => {
    const made = await request.post(`${gatewayUrl}/v1/bots`, { data: { name } });
    expect(made.ok()).toBe(true);
    return (await made.json()).id as string;
  };
  const jeff = await bot('Jeff');
  const title = 'Studio ' + randomUUID().slice(0, 6);
  const made = await request.post(`${gatewayUrl}/v1/channels`, {
    data: { title, bearerId: await bot('Studio PO'), participants: [jeff] },
  });
  expect(made.ok()).toBe(true);
  const channel = await made.json();
  await page.route('**/v1/settings', async (route) => {
    const settings = await (await route.fetch()).json();
    await route.fulfill({ json: { ...settings, companionId: jeff } });
  });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const field = page.getByRole('textbox', { name: 'Message', exact: true });
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await button('Connect').click();
  await field.fill('Private draft');
  await button('Channels').click();
  await page.getByRole('link', { name: new RegExp(title) }).click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await expect(field).toHaveCount(1);
  await expect(field).toHaveAttribute('aria-placeholder', 'Write to Studio PO…');
  await field.fill('Channel draft');

  await button('Message Jeff').click();
  await expect(field).toBeFocused();
  await expect(field).toHaveText('Private draft');
  await page.keyboard.insertText('!');
  await expect(field).toHaveText('Private draft!');
  await button('Back to Channels').click();
  await expect(field).toHaveText('Channel draft');
  await button('Sum it up').click();
  await expect(field).toBeFocused();
  await expect(field).toHaveText(
    'Private draft!\nSum up this channel: what is decided, what is open?',
  );
  await button('Back to Channels').click();

  await button('Behind the scenes').click();
  await page.getByRole('button', { name: /memory, routines and model/ }).click();
  await expect(page.getByRole('region', { name: 'Agent panel' })).toBeVisible();
  await expect(field).toHaveCount(1);
  await page.locator('fauve-chat-page .scrim').click();
  await expect(field).toHaveText('Channel draft');
  const posted = page.waitForRequest(`**/v1/channels/${channel.id}/messages`);
  await button('Send').click();
  expect((await posted).postDataJSON()).toMatchObject({ text: 'Channel draft' });
});
