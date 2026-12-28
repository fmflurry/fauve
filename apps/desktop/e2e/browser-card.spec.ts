import { expect, test, type Page } from '@playwright/test';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';
const gatewayHost = new URL(gatewayUrl).host;
const password = 'Hunter2-taskboard!';

const block = (spec: unknown) => `Here is my browser.
\`\`\`fauve-ui
${JSON.stringify(spec)}
\`\`\``;

async function open(page: Page, golem: string, spec: unknown): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.server-status')).toContainText(gatewayHost);
  await page.getByRole('button', { name: 'Add agent' }).click();
  await page.getByLabel('Agent name').fill(golem);
  await page.getByRole('button', { name: 'Create agent' }).click();
  await page.locator('aside').getByRole('button', { name: golem, exact: true }).last().click();
  await page.getByLabel('Message', { exact: true }).fill(block(spec));
  await page.getByRole('button', { name: 'Send' }).click();
}

test('one line draws the card, which reads the browser and sends one message per button', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1100, height: 800 });
  await open(page, 'Scout', { type: 'browser', url: 'https://example.com/' });
  const card = page.locator('fauve-gen-ui-browser').last();
  await expect(card.locator('.title')).toHaveText('No page open');
  await expect(card.locator('.none')).toHaveText('No page open yet');
  await expect(card.getByLabel('Address')).toHaveValue('https://example.com/');

  await card.getByRole('button', { name: 'Open' }).click();
  await expect(
    page
      .locator('.rich', {
        hasText: 'Open "https://example.com/" in your browser with browser_open',
      })
      .first(),
  ).toBeVisible();
  await card.getByLabel('Element to click').fill('More information');
  await card.getByRole('button', { name: 'Click' }).click();
  await expect(
    page
      .locator('.rich', {
        hasText: 'In your browser, click "More information" with browser_click.',
      })
      .first(),
  ).toBeVisible();
});

test('fill from the vault stores a new value first, and the chat gets only the reference', async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 1100, height: 800 });
  await open(page, 'Navigator', {
    type: 'browser',
    url: 'https://club.example.org/login',
    host: 'club.example.org',
    secrets: [
      { name: 'CLUB_EMAIL', kind: 'email', label: 'Email' },
      { name: 'CLUB_PASSWORD', label: 'Password' },
    ],
  });
  const card = page.locator('fauve-gen-ui-browser').last();
  await expect(card.getByText('Fill from the vault')).toBeVisible();
  await card.getByLabel('Secret').selectOption('CLUB_PASSWORD');
  await card.getByLabel('Field to fill').fill('#password');
  const value = card.getByLabel('New value for Password (optional)');
  await expect(value).toHaveAttribute('type', 'password');
  await expect(value).toHaveAttribute('autocomplete', 'off');
  await value.fill(password);
  await card.getByRole('button', { name: 'Fill' }).click();
  await expect(card.getByText("Stored in this agent's vault as CLUB_PASSWORD")).toBeVisible();
  await expect(value).toHaveValue('');
  await expect(
    page
      .locator('.rich', { hasText: 'fill the field "#password" with {{secrets.CLUB_PASSWORD}}' })
      .first(),
  ).toBeVisible();

  const bots = (await (await request.get(`${gatewayUrl}/v1/bots`)).json()) as {
    bots: { id: string; name: string }[];
  };
  const golem = bots.bots.find((bot) => bot.name === 'Navigator');
  const secrets = await (await request.get(`${gatewayUrl}/v1/secrets`)).text();
  expect(secrets).not.toContain(password);
  const stored = (
    JSON.parse(secrets) as {
      secrets: { name: string; botIds: string[]; origin?: string; hosts?: string[] }[];
    }
  ).secrets.find((secret) => secret.name === 'CLUB_PASSWORD');
  expect(stored).toMatchObject({
    botIds: [golem?.id],
    origin: 'form',
    hosts: ['club.example.org'],
  });
  expect(await page.content()).not.toContain(password);
});
