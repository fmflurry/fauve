import { expect, test, type Page } from '@playwright/test';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';
const gatewayHost = new URL(gatewayUrl).host;
const email = 'owner@example.fr';
const firstPassword = 'Amaz0n-first!0902';
const secondPassword = 'Amaz0n-second!1530';
const refs = 'Saved {{secrets.AMAZON_EMAIL}} and {{secrets.AMAZON_PASSWORD}}';

const card = {
  title: 'Amazon sign-in',
  ui: [
    {
      type: 'box',
      title: 'Amazon',
      subtitle: 'I need your Amazon login to follow the order.',
      children: [
        {
          type: 'input',
          bind: 'email',
          label: 'Email',
          placeholder: 'you@example.com',
          secret: 'AMAZON_EMAIL',
          kind: 'email',
          host: 'www.amazon.fr',
        },
        {
          type: 'input',
          bind: 'password',
          label: 'Password',
          placeholder: 'Password',
          secret: 'AMAZON_PASSWORD',
          host: 'www.amazon.fr',
        },
        {
          type: 'button',
          label: 'Save to vault',
          tone: 'primary',
          action: { send: 'Saved {email} and {password}' },
        },
      ],
    },
  ],
};

const message = `I need your Amazon login.
\`\`\`fauve-ui
${JSON.stringify(card)}
\`\`\``;

async function open(page: Page, golem: string): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.server-status')).toContainText(gatewayHost);
  await page.getByRole('button', { name: 'Add agent' }).click();
  await page.getByLabel('Agent name').fill(golem);
  await page.getByRole('button', { name: 'Create agent' }).click();
  await page.locator('aside').getByRole('button', { name: golem, exact: true }).last().click();
  await page.getByLabel('Message', { exact: true }).fill(message);
  await page.getByRole('button', { name: 'Send' }).click();
}

type SecretRow = { name: string; updatedAt?: string };
type MessageRow = { role: string; content: string };

test('a secret form submitted twice never puts a value in the chat', async ({
  page,
  request,
}, testInfo) => {
  await page.setViewportSize({ width: 1100, height: 760 });
  await open(page, 'Vault Tester');
  const ui = page.locator('fauve-gen-ui').last();
  const emailField = ui.getByLabel('Email');
  const passwordField = ui.getByLabel('Password');

  await emailField.fill(email);
  await passwordField.fill(firstPassword);
  await ui.getByRole('button', { name: 'Save to vault' }).click();
  await expect(page.locator('.rich', { hasText: refs })).not.toHaveCount(0);
  await expect(ui.getByText("Stored in this agent's vault as AMAZON_PASSWORD")).toBeVisible();

  await emailField.fill(email);
  await passwordField.fill(secondPassword);
  await ui.getByRole('button', { name: 'Save to vault' }).click();
  await expect(ui.getByText("Stored in this agent's vault as AMAZON_PASSWORD")).toBeVisible();

  const bots = (await (await request.get(`${gatewayUrl}/v1/bots`)).json()) as {
    bots: { id: string; name: string }[];
  };
  const vaultBot = bots.bots.find((bot) => bot.name === 'Vault Tester');
  expect(vaultBot).toBeDefined();
  const owner = async (): Promise<string[]> => {
    const body = (await (
      await request.get(`${gatewayUrl}/v1/bots/${vaultBot?.id}/messages`)
    ).json()) as { messages: MessageRow[] };
    return body.messages.filter((row) => row.role === 'user').map((row) => row.content);
  };
  await expect.poll(async () => (await owner()).filter((text) => text === refs).length).toBe(2);
  const secrets = (await (await request.get(`${gatewayUrl}/v1/secrets`)).json()) as {
    secrets: SecretRow[];
  };
  expect(
    secrets.secrets.filter(({ name }) => name.startsWith('AMAZON_')).map(({ name }) => name),
  ).toEqual(['AMAZON_EMAIL', 'AMAZON_PASSWORD']);
  expect(await page.content()).not.toContain(secondPassword);
  await page.locator('.rich', { hasText: refs }).last().scrollIntoViewIfNeeded();
  await page.screenshot({
    path: process.env['FAUVE_E2E_TWICE_SHOT'] ?? testInfo.outputPath('secret-twice.png'),
  });

  const leaked = await request.post(`${gatewayUrl}/v1/bots/${vaultBot?.id}/messages`, {
    data: { content: `Saved ${email} and ${secondPassword}`, requestId: 'old-client-1530' },
  });
  expect(leaked.status()).toBe(200);
  const stream = await leaked.text();
  expect(stream).not.toContain(secondPassword);
  expect(stream).not.toContain(email);
  await expect.poll(async () => (await owner()).filter((text) => text === refs).length).toBe(3);
  const all = (await owner()).join('\n');
  expect(all).not.toContain(secondPassword);
  expect(all).not.toContain(firstPassword);
  expect(all).not.toContain(email);

  await page.reload();
  await page
    .locator('aside')
    .getByRole('button', { name: 'Vault Tester', exact: true })
    .last()
    .click();
  await expect(page.locator('.rich', { hasText: refs })).not.toHaveCount(0);
  await page.locator('.rich', { hasText: refs }).last().scrollIntoViewIfNeeded();
  expect(await page.content()).not.toContain(secondPassword);
  await page.screenshot({
    path: process.env['FAUVE_E2E_OLD_CLIENT_SHOT'] ?? testInfo.outputPath('secret-old-client.png'),
  });
});
