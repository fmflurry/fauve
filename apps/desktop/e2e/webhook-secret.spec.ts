import { createHmac } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';

async function connect(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.dot.live')).toHaveAttribute('aria-label', 'Connected');
}

function sign(secret: string, timestamp: string, deliveryId: string, body: string): string {
  const digest = createHmac('sha256', secret)
    .update(`${timestamp}.${deliveryId}.${body}`)
    .digest('hex');
  return `sha256=${digest}`;
}

test('shows a new webhook secret once, signs with it, and renews it', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await connect(page);
  await page
    .getByRole('navigation', { name: 'Views' })
    .getByRole('link', { name: 'Agents' })
    .click();
  const name = `Hooks ${testInfo.retry}`;
  await page.getByRole('button', { name: 'Add agent' }).click();
  await page.getByLabel('Agent name').fill(name);
  await page.getByRole('button', { name: 'Create agent' }).click();
  await page.locator('aside').getByRole('button', { name, exact: true }).last().click();
  await page.getByRole('button', { name: 'Show agent panel' }).click();
  const panel = page.locator('fauve-bot-panel');
  await panel.getByRole('button', { name: /^Routines/ }).click();

  await panel.getByLabel('Routine name').fill('Teams watcher');
  await panel.getByLabel('Routine prompt').fill('Answer the Teams message in the event.');
  const created = page.waitForResponse(
    (response) => response.url().endsWith('/routines') && response.request().method() === 'POST',
  );
  await panel.getByRole('button', { name: 'Create webhook' }).click();
  const routine = (await (await created).json()) as {
    id: string;
    hookPath: string;
    secret: string;
  };

  const shown = panel.locator('[data-hook-secret]');
  await expect(shown.locator('code').first()).toHaveText(routine.secret);
  await expect(panel.locator('[data-signed="true"]')).toHaveText('Signed');
  await panel.locator('.routine', { hasText: 'Teams watcher' }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath('webhook-secret-shown-once.png') });

  const body = JSON.stringify({ text: 'hello from Teams' });
  const timestamp = String(Math.floor(Date.now() / 1000));
  const fired = await page.request.post(`${gatewayUrl}${routine.hookPath}`, {
    headers: {
      'content-type': 'application/json',
      'x-fauve-timestamp': timestamp,
      'x-fauve-delivery-id': 'e2e-1',
      'x-fauve-signature': sign(routine.secret, timestamp, 'e2e-1', body),
    },
    data: body,
  });
  expect(fired.status()).toBe(202);
  const unsigned = await page.request.post(`${gatewayUrl}${routine.hookPath}`, { data: body });
  expect(unsigned.status()).toBe(401);

  await shown.getByRole('button', { name: 'Done' }).click();
  await expect(panel.locator('[data-hook-secret]')).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText(routine.secret);

  await panel.getByRole('button', { name: 'Renew secret…' }).click();
  const renewed = page.waitForResponse((response) => response.url().endsWith('/secret'));
  await page.getByRole('button', { name: 'Renew secret', exact: true }).click();
  const { secret: fresh } = (await (await renewed).json()) as { secret: string };
  await expect(panel.locator('[data-hook-secret] code').first()).toHaveText(fresh);
  expect(fresh).not.toBe(routine.secret);
  const stale = await page.request.post(`${gatewayUrl}${routine.hookPath}`, {
    headers: {
      'content-type': 'application/json',
      'x-fauve-timestamp': timestamp,
      'x-fauve-delivery-id': 'e2e-2',
      'x-fauve-signature': sign(routine.secret, timestamp, 'e2e-2', body),
    },
    data: body,
  });
  expect(stale.status()).toBe(401);
  await page.screenshot({ path: testInfo.outputPath('webhook-secret-renewed.png') });

  const listed = await page.request.get(
    `${gatewayUrl}/v1/bots/${await botId(page, name)}/routines`,
  );
  expect(await listed.text()).not.toContain(fresh);
});

async function botId(page: Page, name: string): Promise<string> {
  const bots = (await (await page.request.get(`${gatewayUrl}/v1/bots`)).json()) as {
    bots: { id: string; name: string }[];
  };
  const bot = bots.bots.find((entry) => entry.name === name);
  if (bot === undefined) {
    throw new Error(`no agent named ${name}`);
  }
  return bot.id;
}
