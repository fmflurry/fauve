import { expect, test } from '@playwright/test';
import type { Channel } from '@fauve/shared';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';

test('signs Claude Code back in from a failed channel reply without resending the request', async ({
  page,
  request,
}, info) => {
  const bot = await (
    await request.post(gatewayUrl + '/v1/bots', { data: { name: 'Pilot' } })
  ).json();
  const channel = (await (
    await request.post(gatewayUrl + '/v1/channels', {
      data: { title: 'Planning', bearerId: bot.id, message: 'Check the release plan.' },
    })
  ).json()) as Channel;
  const url = gatewayUrl + '/v1/channels/' + channel.id;
  await expect.poll(async () => (await (await request.get(url)).json()).running).toBe(false);
  const saved = (await (await request.get(url)).json()) as Channel;
  const codes: unknown[] = [];
  let signedIn = false;
  let posts = 0;
  await page.route('**/v1/providers/usage*', (route) =>
    route.fulfill({
      json: {
        providers: [
          {
            id: 'claude',
            label: 'Claude Code',
            state: signedIn ? 'ok' : 'signed-out',
            windows: [],
            canSignIn: true,
          },
        ],
      },
    }),
  );
  await page.route(url, (route) =>
    route.fulfill({
      json: {
        ...saved,
        messages: saved.messages.map((row) =>
          row.role === 'bearer'
            ? {
                ...row,
                status: 'failed',
                signedOutAgent: 'claude',
                text: 'Claude Code is not signed in on the host. Sign it in from Providers.',
              }
            : row,
        ),
      },
    }),
  );
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url() === url + '/messages') posts++;
  });
  await page.route('**/v1/agents/claude/login', (route) =>
    route.fulfill({ json: { url: 'https://example.org/sign-in' } }),
  );
  await page.route('**/v1/agents/claude/login/code', (route) => {
    codes.push(route.request().postDataJSON());
    if (codes.length === 1)
      return route.fulfill({
        status: 502,
        json: { error: { code: 'agent_sign_in_failed', message: 'Code expired.' } },
      });
    signedIn = true;
    return route.fulfill({ json: { signedIn: true } });
  });
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.dot.live')).toHaveAttribute('aria-label', 'Connected');
  await page.goto('/channels/' + channel.id);
  const row = page.locator('li[data-role=bearer]');
  const card = row.getByRole('group', { name: 'Sign in to Claude Code' });
  await expect(card).toBeVisible();
  await expect(row).not.toContainText('from Providers');
  await row.screenshot({ path: info.outputPath('sign-in.png') });
  await card.getByRole('button', { name: 'Sign in' }).click();
  await expect(card.getByRole('link')).toHaveAttribute('href', 'https://example.org/sign-in');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(card).toBeInViewport({ ratio: 1 });
  await card.screenshot({ path: info.outputPath('code.png') });
  const code = card.getByLabel('2. Paste the code the page shows.');
  expect(await code.evaluate((input) => input.clientHeight < input.clientWidth / 2)).toBe(true);
  await code.fill('expired');
  await card.getByRole('button', { name: 'Finish' }).click();
  await expect(card.getByRole('alert')).toHaveText('Code expired.');
  await expect(code).toHaveValue('');
  await code.fill('replacement');
  await code.press('Enter');
  await expect(card.getByRole('status')).toContainText('Signed in to Claude Code');
  expect(codes).toEqual([{ code: 'expired' }, { code: 'replacement' }]);
  expect(posts).toBe(0);
});
