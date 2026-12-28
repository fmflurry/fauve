import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { createNamedBot } from './create-named-bot';
import { labelContrast } from './label-contrast';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';
const gatewayHost = new URL(gatewayUrl).host;

async function open(page: Page, golem: string): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.server-status')).toContainText(gatewayHost);
  await createNamedBot(page, golem);
  await page
    .getByLabel('Message', { exact: true })
    .fill('Here is my browser.\n```fauve-ui\n{"type": "browser"}\n```');
  await page.getByRole('button', { name: 'Send' }).click();
}

async function phase(request: APIRequestContext, golem: string): Promise<string> {
  const bots = (await (await request.get(`${gatewayUrl}/v1/bots`)).json()) as {
    bots: { id: string; name: string }[];
  };
  const id = bots.bots.find((bot) => bot.name === golem)?.id ?? '';
  const status = (await (await request.get(`${gatewayUrl}/v1/bots/${id}/browser`)).json()) as {
    phase: string;
  };
  return status.phase;
}

test('Take control drives the browser full screen, and leaving or Release comes back to the chat', async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 1100, height: 800 });
  await open(page, 'Pilot');
  const card = page.locator('fauve-gen-ui-browser').last();
  await expect(card.locator('.title')).toHaveText('No page open');
  for (const name of ['Take control', 'Open']) {
    const label = card.getByRole('button', { name, exact: true });
    expect(await labelContrast(label)).toBeGreaterThan(4.5);
  }

  await card.getByRole('button', { name: 'Take control' }).click();
  const window = page.getByRole('dialog', { name: 'Golem browser' });
  await expect(window).toBeVisible();
  await expect(window.getByLabel('Address')).toBeEnabled();
  await expect(window.getByRole('button', { name: 'Release' })).toBeEnabled();
  expect(await phase(request, 'Pilot')).toBe('taken_over');
  await expect(page.locator('.rich', { hasText: 'browser_open' })).toHaveCount(0);

  await window.getByRole('button', { name: 'Exit full screen' }).click();
  await expect(window).toHaveCount(0);
  await expect(card.getByText('the golem cannot drive it until you release it')).toBeVisible();
  expect(await phase(request, 'Pilot')).toBe('taken_over');

  await card.getByRole('button', { name: 'Full screen' }).click();
  await expect(window).toBeVisible();
  await window.getByRole('button', { name: 'Release' }).click();
  await expect(window).toHaveCount(0);
  await expect(card.getByRole('button', { name: 'Take control' })).toBeVisible();
  await expect.poll(() => phase(request, 'Pilot')).toBe('running');
});

test('on a phone, the card takes control and the window fills the screen', async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, 'Pocket');
  const card = page.locator('fauve-gen-ui-browser').last();
  await card.getByRole('button', { name: 'Take control' }).click();
  const window = page.getByRole('dialog', { name: 'Golem browser' });
  await expect(window).toBeVisible();
  const box = await window.boundingBox();
  expect(box?.width).toBe(390);
  expect(box?.height).toBe(844);
  await expect(window.getByLabel('Address')).toBeEnabled();
  await window.getByRole('button', { name: 'Release' }).click();
  await expect(window).toHaveCount(0);
  await expect.poll(() => phase(request, 'Pocket')).toBe('running');
});
