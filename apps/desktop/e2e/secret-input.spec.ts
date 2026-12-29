import { expect, test, type Page } from '@playwright/test';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';
const gatewayHost = new URL(gatewayUrl).host;
const email = 'camille@example.com';
const password = 'Hunter2-taskboard!';

const card = {
  title: 'TaskBoard sign-in',
  ui: [
    {
      type: 'box',
      title: 'TaskBoard',
      subtitle: 'I need your login to read the team calendar.',
      children: [
        {
          type: 'input',
          bind: 'email',
          label: 'Email',
          placeholder: 'you@example.com',
          secret: 'TASKBOARD_EMAIL',
          kind: 'email',
          host: 'app.taskboard.example',
        },
        {
          type: 'input',
          bind: 'password',
          label: 'Password',
          placeholder: 'Password',
          secret: 'TASKBOARD_PASSWORD',
          host: 'app.taskboard.example',
        },
        {
          type: 'button',
          label: 'Save to vault',
          tone: 'primary',
          disabled: "{email == '' || password == ''}",
          action: { send: 'Saved {email} and {password}' },
        },
      ],
    },
  ],
};

const message = `To sign in to TaskBoard I need your login.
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

test('a secret input stores to the vault, and the chat gets only the reference', async ({
  page,
  request,
}, testInfo) => {
  await page.setViewportSize({ width: 1100, height: 760 });
  await open(page, 'Coach');
  const ui = page.locator('fauve-gen-ui').last();
  const emailField = ui.getByLabel('Email');
  const passwordField = ui.getByLabel('Password');
  await expect(passwordField).toHaveAttribute('type', 'password');
  await expect(emailField).toHaveAttribute('type', 'email');
  await expect(emailField).toHaveAttribute('inputmode', 'email');
  await expect(passwordField).toHaveAttribute('autocomplete', 'off');
  const save = ui.getByRole('button', { name: 'Save to vault' });
  const fill = () => save.evaluate((button) => getComputedStyle(button).backgroundImage);
  await passwordField.fill(password);
  await expect(save).toBeDisabled();
  await emailField.fill('camille.example.com');
  await expect(save).toBeEnabled();
  const lit = await fill();
  await passwordField.clear();
  await expect(save).toBeDisabled();
  expect(await fill()).not.toBe(lit);
  await passwordField.fill(password);

  await save.click();
  await expect(ui.getByRole('alert')).toContainText('does not look like an email address');
  await expect(emailField).toHaveAttribute('aria-invalid', 'true');
  const none = (await (await request.get(`${gatewayUrl}/v1/secrets`)).json()) as {
    secrets: { name: string }[];
  };
  expect(none.secrets.filter(({ name }) => name.startsWith('TASKBOARD_'))).toEqual([]);

  await emailField.fill(email);
  await expect(ui.getByRole('alert')).toHaveCount(0);
  await ui.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: process.env['FAUVE_E2E_SECRET_SHOT'] ?? testInfo.outputPath('secret-input-filled.png'),
  });

  await ui.getByRole('button', { name: 'Save to vault' }).click();
  const sent = 'Saved {{secrets.TASKBOARD_EMAIL}} and {{secrets.TASKBOARD_PASSWORD}}';
  await expect(page.locator('.rich', { hasText: sent }).first()).toBeVisible();
  await expect(ui.getByText("Stored in this agent's vault as TASKBOARD_PASSWORD")).toBeVisible();
  await expect(passwordField).toHaveValue('');
  await expect(emailField).toHaveValue('');
  expect(await page.content()).not.toContain(password);

  const bots = (await (await request.get(`${gatewayUrl}/v1/bots`)).json()) as {
    bots: { id: string; name: string }[];
  };
  const coach = bots.bots.find((bot) => bot.name === 'Coach');
  expect(coach).toBeDefined();
  const secrets = (await (await request.get(`${gatewayUrl}/v1/secrets`)).json()) as {
    secrets: {
      name: string;
      botIds: string[];
      allGolems: boolean;
      origin?: string;
      hosts?: string[];
    }[];
  };
  expect(
    secrets.secrets
      .filter(({ name }) => name.startsWith('TASKBOARD_'))
      .map(({ name, botIds, allGolems, origin, hosts }) => ({
        name,
        botIds,
        allGolems,
        origin,
        hosts,
      })),
  ).toEqual([
    {
      name: 'TASKBOARD_EMAIL',
      botIds: [coach?.id],
      allGolems: false,
      origin: 'form',
      hosts: ['app.taskboard.example'],
    },
    {
      name: 'TASKBOARD_PASSWORD',
      botIds: [coach?.id],
      allGolems: false,
      origin: 'form',
      hosts: ['app.taskboard.example'],
    },
  ]);
  const messages = await (await request.get(`${gatewayUrl}/v1/bots/${coach?.id}/messages`)).text();
  expect(messages).toContain('{{secrets.TASKBOARD_PASSWORD}}');
  expect(messages).not.toContain(password);
  expect(messages).not.toContain(email);

  await page.locator('.rich', { hasText: sent }).last().scrollIntoViewIfNeeded();
  await page.screenshot({
    path: process.env['FAUVE_E2E_SECRET_SENT_SHOT'] ?? testInfo.outputPath('secret-input-sent.png'),
  });
});
