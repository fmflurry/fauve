import { expect, test } from '@playwright/test';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';

test.use({ storageState: { cookies: [], origins: [] }, reducedMotion: 'reduce' });

test('hiding the companion reply gives the space back to the channel thread', async ({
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
  const reply = await request.post(`${gatewayUrl}/v1/bots/${companion.id}/messages`, {
    data: {
      content:
        'Please review the new itinerary for the voyage and confirm the arrival time. '.repeat(5),
    },
  });
  expect(reply.ok()).toBe(true);
  const words = page.getByRole('region', { name: 'What your agent says' });
  await expect(words).toContainText('Echo: Please review');
  const height = () => thread.evaluate((list) => list.clientHeight);
  const expanded = await height();
  const hide = words.getByRole('button', { name: 'Hide' });
  await hide.tap();
  const show = words.getByRole('button', { name: /Show again/ });
  await expect(show).toBeVisible();
  const top = () =>
    page.locator('.thread-head').evaluate((head) => head.getBoundingClientRect().top);
  await page.screenshot({ path: testInfo.outputPath('hidden.png'), scale: 'css' });
  expect(await top()).toBeLessThan(80);
  expect(await height()).toBeGreaterThan(expanded + 150);
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeInViewport();
  await show.tap();
  await expect(hide).toBeVisible();
  expect(await height()).toBe(expanded);
});
