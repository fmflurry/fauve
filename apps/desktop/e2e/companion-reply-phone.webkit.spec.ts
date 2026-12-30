import { expect, test } from '@playwright/test';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';

test.use({ storageState: { cookies: [], origins: [] }, reducedMotion: 'reduce' });

test('private replies stay out of an open channel and wait in the conversation', async ({
  page,
  request,
}, testInfo) => {
  const created = await request.post(`${gatewayUrl}/v1/bots`, {
    data: { name: `Reef ${testInfo.retry}` },
  });
  expect(created.ok()).toBe(true);
  const companion: { id: string } = await created.json();
  await page.route('**/v1/settings', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ json: { ...(await response.json()), companionId: companion.id } });
  });
  const title = `Voyage ${testInfo.retry}`;
  const channel = await request.post(`${gatewayUrl}/v1/channels`, {
    data: { title, bearerId: companion.id },
  });
  expect(channel.ok()).toBe(true);

  const { id }: { id: string } = await channel.json();
  const posted = await request.post(`${gatewayUrl}/v1/channels/${id}/messages`, {
    data: { text: 'The ferry leaves the harbour at noon. '.repeat(24) },
  });
  expect(posted.ok()).toBe(true);
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).tap();
  await page.getByRole('button', { name: 'Channels' }).tap();
  await page.getByRole('link', { name: title }).tap();
  const thread = page.getByRole('list', { name: 'Thread' });
  await expect(thread).toContainText('The ferry leaves');
  const height = () => thread.evaluate((list) => list.clientHeight);
  const initial = await height();
  const updated = page.waitForResponse(
    async (response) =>
      response.url().includes(`/bots/${companion.id}/messages`) &&
      response.request().method() === 'GET' &&
      (await response.text()).includes('Echo: Please review'),
  );
  const reply = await request.post(`${gatewayUrl}/v1/bots/${companion.id}/messages`, {
    data: {
      content:
        'Please review the new itinerary for the voyage and confirm the arrival time. '.repeat(5),
    },
  });
  expect(reply.ok()).toBe(true);
  const view = page.locator('.thread-view');
  await updated;
  await expect(view).not.toContainText('Please review');
  const words = page.locator('.scene .updates > .words');
  await expect(words).toHaveCount(1);
  await expect(words).toBeHidden();
  expect(await height()).toBe(initial);
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeInViewport();
  const chat = page.getByRole('button', { name: /Message Reef .* privately/ });
  await expect(chat).toBeInViewport();
  expect((await chat.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  await thread.evaluate((list) => (list.scrollTop = 0));
  await expect.poll(() => thread.evaluate((list) => list.scrollTop)).toBe(0);
  await chat.tap();
  await expect(page.locator('fauve-chat-page .transcript')).toContainText('Echo: Please review');
  await page.getByRole('button', { name: 'Back to Channels' }).tap();
  await expect(thread).toContainText('The ferry leaves');
  await expect.poll(() => thread.evaluate((list) => list.scrollTop)).toBe(0);
  await expect(view).not.toContainText('Please review');
});
