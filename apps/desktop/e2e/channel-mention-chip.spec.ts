import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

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
type ChannelRead = { id: string; running: boolean };

test("draws a golem's tag in a channel as the chat's chip and opens that golem", async ({
  page,
  request,
}, testInfo) => {
  const run = testInfo.repeatEachIndex * 10 + testInfo.retry;
  const tag = run === 0 ? '' : `${run}`;
  const orion = await send<Named>(request, '/v1/bots', { name: `Orion${tag}` });
  const vega = await send<Named>(request, '/v1/bots', { name: `Vega${tag}` });
  const created = await send<ChannelRead>(request, '/v1/channels', {
    title: `Launch plan${tag}`,
    bearerId: orion.id,
    participants: [vega.id],
    message: `@${vega.name}, which launch date works for you?`,
  });
  await expect
    .poll(async () => {
      const response = await request.get(`${gatewayUrl}/v1/channels/${created.id}`);
      return ((await response.json()) as ChannelRead).running;
    })
    .toBe(false);

  await page.setViewportSize({ width: 1280, height: 860 });
  await connect(page);
  await page.goto(`/channels/${created.id}`);

  const chip = page.locator('.transcript > li.user .rich .mention').first();
  await expect(chip).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('channel.png'), animations: 'disabled' });
  await expect(chip).toHaveClass(/golem-tag/);
  await expect(chip.locator('.golem-tag-name')).toHaveText(vega.name);
  const avatar = chip.locator('fauve-bot-avatar');
  await expect(avatar).toHaveAttribute('data-bot-id', vega.id);
  await expect(avatar.locator('svg')).toBeVisible();
  const look = await chip.evaluate((element) => {
    const styles = getComputedStyle(element);
    return { edge: element.style.getPropertyValue('--bot-edge'), radius: styles.borderRadius };
  });
  expect(look.edge).not.toBe('');
  expect(look.radius).not.toBe('0px');

  await chip.click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator('fauve-chat-page')).toBeVisible();
  await expect(
    page.getByRole('button', { name: `Agent: ${vega.name}. Open its tabs, browser, or settings` }),
  ).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('golem-chat.png'), animations: 'disabled' });
});
