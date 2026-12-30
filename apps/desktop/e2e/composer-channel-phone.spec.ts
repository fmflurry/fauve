import { expect, test, type Page } from '@playwright/test';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';

test.use({
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  isMobile: true,
  contextOptions: { reducedMotion: 'reduce' },
  storageState: { cookies: [], origins: [] },
});

async function frame(page: Page, top: number, height: number) {
  await page.evaluate(
    ({ top, height }) => {
      const viewport = window.visualViewport;
      if (!viewport) throw new Error('The phone needs a visual viewport');
      Object.defineProperties(viewport, {
        offsetTop: { configurable: true, value: top },
        height: { configurable: true, value: height },
      });
      viewport.dispatchEvent(new Event('resize'));
    },
    { top, height },
  );
  await expect(page.locator('fauve-companion-home')).toHaveCSS('height', `${height}px`);
}

test('a phone keeps the speakers and latest replies in sight while writing in a channel', async ({
  page,
  request,
}) => {
  const bot = async (name: string): Promise<{ id: string; name: string }> => {
    const response = await request.post(`${gatewayUrl}/v1/bots`, { data: { name } });
    expect(response.ok()).toBe(true);
    return response.json();
  };
  const [lead, reviewer, tester, manager, companion] = await Promise.all([
    bot('Launch lead'),
    bot('Reviewer'),
    bot('Tester'),
    bot('Release manager'),
    bot('Companion'),
  ]);
  const created = await request.post(`${gatewayUrl}/v1/channels`, {
    data: {
      title: 'Release preparations',
      bearerId: lead.id,
      participants: [reviewer.id, tester.id, manager.id],
    },
  });
  expect(created.ok()).toBe(true);
  const channel = await created.json();
  // Show the companion on this phone only, without changing the other tests' gateway.
  await page.route('**/v1/settings', async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      json: { ...(await response.json()), companionId: companion.id },
    });
  });
  const at = new Date().toISOString();
  const replies = ['Earlier work. '.repeat(60), 'Review complete.', 'Tests passed.'];
  const messages = [lead, reviewer, tester].map((author, i) => ({
    botId: author.id,
    role: i === 0 ? 'bearer' : 'delegate',

    id: `row-${i}`,
    channelId: channel.id,
    seq: i + 1,
    authorKind: 'golem',
    authorName: author.name,
    text: replies[i],
    status: 'running',
    createdAt: at,
    updatedAt: at,
  }));
  await page.route(`**/v1/channels/${channel.id}`, (route) =>
    route.fulfill({
      json: {
        ...channel,
        running: true,
        working: messages.map(({ botId, role }) => ({ botId, role })),
        messages,
        messageCount: messages.length,
        boardId: 'launch',
        cardId: 'release',
        cardTitle: 'Ship the release',
      },
    }),
  );
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Places' })).toBeVisible();
  await page.goto(`/channels/${channel.id}`);

  const view = page.locator('fauve-channels-page');
  const field = view.getByRole('textbox', { name: 'Message' });
  const thread = view.locator('.transcript');
  // Direct navigation restarts the app. Check the toolbar once the channel has loaded.
  await thread.getByText('Tests passed.', { exact: true }).waitFor();
  const remaining = () => thread.evaluate((e) => e.scrollHeight - e.scrollTop - e.clientHeight);
  const bar = page.locator('fauve-companion-home .bar');
  await expect(bar).toBeVisible();
  await expect(
    thread.locator('fauve-working-row, fauve-work-actor, fauve-companion-activity'),
  ).toHaveCount(0);
  const progress = view.locator('.people fauve-companion-activity');
  await expect(progress.getByRole('status')).toHaveText('Tester · Working on it');
  await field.tap();
  await frame(page, 100, 400);
  await page.keyboard.insertText('What is next?');
  await expect(field).toBeFocused();
  await expect(bar).toBeHidden();
  await expect(view.locator('.participants .working')).toHaveCount(3);
  await expect(view.locator('.participants .bearer')).toHaveAccessibleName(
    'Launch lead, bearer, working',
  );
  const participants = view.locator('.participants');
  expect(await participants.evaluate((e) => e.scrollWidth > e.clientWidth)).toBe(true);
  expect(await participants.evaluate((e) => e.clientHeight)).toBeLessThan(44);
  await expect(progress).toBeHidden();
  await expect.poll(remaining).toBeLessThanOrEqual(1);
  expect(await thread.evaluate((e) => e.clientHeight)).toBeGreaterThan(210);
  await expect(thread.getByText('Reviewer', { exact: true })).toBeInViewport({ ratio: 1 });
  await expect(thread.getByText('Tests passed.')).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: test.info().outputPath('channel-typing.png') });

  await page.keyboard.insertText(' More context.'.repeat(24));
  await expect.poll(remaining).toBeLessThanOrEqual(1);
  expect(await thread.evaluate((e) => e.clientHeight)).toBeGreaterThan(170);
  const bottom = await view.locator('.composer').evaluate((e) => e.getBoundingClientRect().bottom);
  expect(bottom).toBeLessThanOrEqual(500);
  expect(await field.evaluate((e) => e.scrollHeight > e.clientHeight)).toBe(true);

  await thread.evaluate((e) => e.scrollTo(0, 0));
  await expect.poll(remaining).toBeGreaterThan(100);
  await frame(page, 120, 350);
  await expect(thread.locator('.author').first()).toBeInViewport();
  // The keyboard takes a moment to close. The menu must open on the first tap.
  await view.getByRole('button', { name: 'Channel actions' }).tap();
  await expect(view.getByRole('button', { name: /Open card.*Ship the release/ })).toBeVisible();
  await expect(bar).toBeHidden();
  await frame(page, 0, 844);
  await expect(bar).toBeVisible();
  await expect(progress).toBeVisible();
  await expect(field).toContainText('What is next?');
  await expect.poll(() => field.evaluate((e) => e.clientHeight)).toBeGreaterThan(160);

  // A private reply should never displace the active channel or its draft.
  await page.keyboard.press('Escape');
  const reply = await request.post(`${gatewayUrl}/v1/bots/${companion.id}/messages`, {
    data: { content: 'Check the release notes.' },
  });
  expect(reply.ok()).toBe(true);
  const words = page.locator('.scene .updates > .words');
  await expect(words).toHaveCount(1);
  await expect(words).toBeHidden();
  await expect(view).not.toContainText('Check the release notes.');
  await expect(progress).toBeVisible();
  await field.tap();
  await frame(page, 100, 400);
  await expect(bar).toBeHidden();
  await expect(progress).toBeHidden();
  expect(await thread.evaluate((e) => e.clientHeight)).toBeGreaterThan(170);
  await frame(page, 0, 844);
  await expect(view).not.toContainText('Check the release notes.');
  await expect(field).toContainText('What is next?');
  await expect(progress).toBeVisible();
});
