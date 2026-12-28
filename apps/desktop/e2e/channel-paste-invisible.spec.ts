import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';

const pasted =
  'Read Domain-\u00ad\u200bDriven\uFEFF Design before the call \u{1f469}\u200d\u{1f4bb} \u2764\ufe0f \u202eok';
const cleaned =
  'Read Domain-Driven Design before the call \u{1f469}\u200d\u{1f4bb} \u2764\ufe0f ok';

type Named = { id: string; name: string };
type Message = { id: string; role: string; text: string };
type ChannelRead = { id: string; running: boolean; messages: Message[] };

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

async function idle(request: APIRequestContext, id: string): Promise<ChannelRead> {
  let channel: ChannelRead | null = null;
  await expect
    .poll(async () => {
      const response = await request.get(`${gatewayUrl}/v1/channels/${id}`);
      channel = (await response.json()) as ChannelRead;
      return channel.running || channel.messages.length < 2;
    })
    .toBe(false);
  if (channel === null) {
    throw new Error('the channel was never read');
  }
  return channel;
}

test('sends a pasted message with invisible characters, cleaned, from the channel composer', async ({
  page,
  context,
  request,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium', 'the real clipboard is Chromium only');
  const tag = testInfo.retry === 0 ? '' : ` ${testInfo.retry}`;
  const orion = await send<Named>(request, '/v1/bots', { name: `Orion paste${tag}` });
  const created = await send<ChannelRead>(request, '/v1/channels', {
    title: `Domain-\u00adDriven reading${tag}`,
    bearerId: orion.id,
  });

  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.setViewportSize({ width: 1100, height: 760 });
  await connect(page);
  await page.goto(`/channels/${created.id}`);
  const field = page.locator('fauve-chat-composer [role="textbox"]');
  await field.click();
  await page.evaluate((text) => navigator.clipboard.writeText(text), pasted);
  await page.keyboard.press('ControlOrMeta+V');
  await page.locator('fauve-chat-composer button.send').click();

  const done = await idle(request, created.id);
  const owner = done.messages.find((message) => message.role === 'owner');
  expect(owner?.text).toBe(cleaned);
  const thread = page.locator('.transcript');
  await expect(thread.getByText(cleaned, { exact: true })).toBeVisible();
  await expect(page.getByText('The channel request is invalid')).toHaveCount(0);
  await expect(page.getByText('Not sent', { exact: true })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('channel-pasted-desktop.png') });

  const raw = await request.post(`${gatewayUrl}/v1/channels/${created.id}/messages`, {
    data: { text: pasted },
  });
  expect(raw.status()).toBe(202);
  const empty = await request.post(`${gatewayUrl}/v1/channels/${created.id}/messages`, {
    data: { text: '\u200b\uFEFF' },
  });
  expect(empty.status()).toBe(400);
  expect(await empty.json()).toEqual({
    error: { code: 'invalid_channel', message: 'The message is empty' },
  });
  const again = await idle(request, created.id);
  expect(again.messages.filter((message) => message.role === 'owner').map((m) => m.text)).toEqual([
    cleaned,
    cleaned,
  ]);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expect(thread.getByText('Read Domain-Driven Design before the call').first()).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('channel-pasted-phone.png') });
});
