import { expect, test } from '@playwright/test';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';

test('phone notification taps open the chat, channel and card that sent them', async ({
  page,
  request,
}) => {
  const create = async (path: string, data: object): Promise<string> => {
    const response = await request.post(gatewayUrl + path, { data });
    expect(response.ok()).toBe(true);
    return ((await response.json()) as { id: string }).id;
  };
  const botId = await create('/v1/bots', { name: 'Tap delivery' });
  const channelId = await create('/v1/channels', {
    title: 'Delivery thread',
    bearerId: botId,
    participants: [],
  });
  const boardId = await create('/v1/boards', { name: 'Notification board' });
  const cardId = await create('/v1/boards/' + boardId + '/cards', { title: 'Phone task' });

  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.dot.live')).toHaveAttribute('aria-label', 'Connected');
  await page.evaluate(() => localStorage.setItem('fauve.homeView', 'boards'));
  await page.goto('/?bot=' + botId);
  const chat = page.getByRole('button', { name: /Golem: Tap delivery/ });
  await expect(chat).toBeVisible();
  await expect(page).toHaveURL('/');
  const tap = async (target?: object) => {
    const receipt = await page.evaluate(
      ({ botId, target }) =>
        new Promise((resolve) => {
          const { port1, port2 } = new MessageChannel();
          port1.onmessage = (event) => {
            port1.close();
            resolve(event.data);
          };
          navigator.serviceWorker.dispatchEvent(
            new MessageEvent('message', {
              data: { type: 'fauve.open-bot', botId, target },
              ports: [port2],
            }),
          );
        }),
      { botId, target },
    );
    expect(receipt).toBe('received');
  };
  await tap({ kind: 'channel', channelId });
  await expect(page.getByRole('heading', { name: 'Delivery thread' })).toBeVisible();
  const dialog = page.getByRole('dialog', { name: 'Phone task' });
  await tap({ kind: 'card', boardId, cardId });
  await expect(dialog).toBeVisible();
  await tap();
  await expect(chat).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await page.goto('/boards/' + boardId + '?cardId=' + cardId);
  await expect(dialog).toBeVisible();
});
