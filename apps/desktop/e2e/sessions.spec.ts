import { expect, test, type Page } from '@playwright/test';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';
const gatewayHost = new URL(gatewayUrl).host;

type Row = { id: string; role: string; content: string; sessionId?: string };

async function connect(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.server-status')).toContainText(gatewayHost);
}

async function rows(page: Page, botId: string): Promise<Row[]> {
  const answer = await page.request.get(`${gatewayUrl}/v1/bots/${botId}/messages`);
  return ((await answer.json()) as { messages: Row[] }).messages;
}

async function say(page: Page, text: string): Promise<void> {
  await page.getByRole('textbox', { name: 'Message' }).fill(text);
  await page.getByRole('button', { name: 'Send' }).click();
}

test('routes messages to sessions, shows them in the chat, and asks when it cannot tell', async ({
  page,
}) => {
  await connect(page);
  const name = `Forge ${Date.now()}`;
  await page.getByRole('button', { name: 'Add golem' }).click();
  await page.getByLabel('Golem name').fill(name);
  await page.getByRole('button', { name: 'Create golem' }).click();
  await page.locator('aside').getByRole('button', { name, exact: true }).click();
  const listed = (await (await page.request.get(`${gatewayUrl}/v1/bots`)).json()) as {
    bots: { id: string; name: string }[];
  };
  const botId = listed.bots.find((bot) => bot.name === name)?.id ?? '';
  expect(botId).not.toBe('');
  const patched = await page.request.patch(`${gatewayUrl}/v1/bots/${botId}`, {
    data: { orchestration: true },
  });
  expect(patched.ok()).toBe(true);

  const main = page.getByRole('main');
  const strip = page.getByRole('group', { name: 'Sessions of this golem' });
  await expect(strip).toHaveCount(0);

  await say(page, 'fix CI on #229');
  await expect(main.getByText('Echo: fix CI on #229', { exact: true })).toBeVisible();
  const line = page.getByRole('button', { name: 'Next message to: Auto · 1 session' });
  await expect(line).toHaveAttribute('aria-expanded', 'false');
  await expect(strip).toHaveCount(0);
  await line.focus();
  await page.keyboard.press('Enter');
  await expect(line).toHaveAttribute('aria-expanded', 'true');
  await expect(strip.getByRole('button', { name: /^fix CI on #229, / })).toBeVisible();
  await expect(
    main.getByRole('button', { name: /^Session fix CI on #229, .*Show only this session$/ }),
  ).toBeVisible();

  await strip.getByRole('button', { name: '+ New' }).click();
  await expect(strip.getByRole('button', { name: '+ New' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await say(page, 'write the weekly report on #229');
  await expect(
    main.getByText('Echo: write the weekly report on #229', { exact: true }),
  ).toBeVisible();
  await expect(
    strip.getByRole('button', { name: /^write the weekly report on #229, / }),
  ).toBeVisible();
  await expect(strip.getByRole('button', { name: 'Auto' })).toHaveAttribute('aria-pressed', 'true');

  const first = main.locator('li').filter({ hasText: 'Echo: fix CI on #229' });
  await first.hover();
  await first.getByRole('button', { name: 'Reply', exact: true }).click();
  await say(page, 'and the nightly job');
  await expect(main.getByText(/^Echo: Replying to your message:/)).toBeVisible();
  const stored = await rows(page, botId);
  const ci = stored.find((row) => row.content === 'fix CI on #229')?.sessionId;
  const report = stored.find((row) => row.content === 'write the weekly report on #229')?.sessionId;
  expect(ci).toBeDefined();
  expect(report).toBeDefined();
  expect(report).not.toBe(ci);
  expect(stored.find((row) => row.content === 'and the nightly job')?.sessionId).toBe(ci);
  expect(stored.find((row) => row.content.startsWith('Echo: Replying'))?.sessionId).toBe(ci);

  await main
    .getByRole('button', {
      name: /^Session write the weekly report on #229, .*Show only this session$/,
    })
    .click();
  await expect(
    main.getByText('Echo: write the weekly report on #229', { exact: true }),
  ).toBeVisible();
  await expect(main.getByText('Echo: fix CI on #229', { exact: true })).toHaveCount(0);
  await page
    .locator('fauve-session-strip')
    .getByRole('button', { name: 'Show the whole chat' })
    .click();
  await expect(main.getByText('Echo: fix CI on #229', { exact: true }).first()).toBeVisible();

  await say(page, 'Check #229 again');
  const choice = main.getByRole('group', { name: /Which task do you mean/ });
  await expect(choice).toContainText('Check #229 again');
  await expect(choice.locator('.task strong')).toHaveText([
    'fix CI on #229',
    'write the weekly report on #229',
  ]);
  await expect(choice.getByRole('button', { name: 'New session' })).toBeVisible();
  await expect(choice.getByRole('button', { name: 'Cancel' })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('aside').getByRole('button', { name, exact: true }).click();
  await expect(page.locator('aside')).toHaveCount(0);
  await expect(choice.locator('.task')).toHaveCount(2);
  expect(await choice.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await choice.getByRole('button', { name: 'fix CI on #229' }).click();
  await expect(choice).toHaveCount(0);
  await expect(main.getByText('Echo: Check #229 again', { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 720 });
  const after = await rows(page, botId);
  expect(after.find((row) => row.content === 'Check #229 again')?.sessionId).toBe(ci);

  await strip.getByRole('button', { name: 'Details of write the weekly report on #229' }).click();
  await page
    .getByRole('region', { name: 'Session write the weekly report on #229' })
    .getByRole('button', { name: 'Close' })
    .click();
  await expect(
    strip.getByRole('button', { name: /^write the weekly report on #229, / }),
  ).toHaveCount(0);
  await strip.getByRole('button', { name: 'History' }).click();
  const history = page.getByRole('region', { name: 'Closed sessions' });
  await expect(history).toContainText('write the weekly report on #229');
  await history.getByRole('button', { name: 'Reopen' }).click();
  await expect(
    strip.getByRole('button', { name: /^write the weekly report on #229, / }),
  ).toBeVisible();

  // Echo has no semantic router. The owner can still pick an archive from the chat.
  for (const id of [ci, report]) {
    const closed = await page.request.patch(`${gatewayUrl}/v1/bots/${botId}/sessions/${id}`, {
      data: { state: 'closed' },
    });
    expect(closed.ok()).toBe(true);
  }
  await say(page, 'Which changes for #229?');
  await expect(choice).toContainText('Which changes for #229?');
  await expect(choice.getByRole('button', { name: 'fix CI on #229' })).toBeVisible();
  await expect(choice.locator('.state')).toHaveText(['closed', 'closed']);
  await choice.getByRole('button', { name: 'write the weekly report on #229' }).click();
  await expect(choice).toHaveCount(0);
  await expect(main.getByText('Echo: Which changes for #229?', { exact: true })).toBeVisible();
  const resumed = await rows(page, botId);
  expect(resumed.find((row) => row.content === 'Which changes for #229?')?.sessionId).toBe(report);
});
