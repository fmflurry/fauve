import { expect, test, type APIRequestContext, type Page, type Route } from '@playwright/test';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';

async function connect(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.dot.live')).toHaveAttribute('aria-label', 'Connected');
  await page.evaluate(() => localStorage.removeItem('fauve.projectFocus'));
}

async function create<T>(request: APIRequestContext, path: string, data: unknown): Promise<T> {
  const response = await request.post(`${gatewayUrl}${path}`, { data });
  expect(response.ok(), `${path} ${response.status()}`).toBe(true);
  return (await response.json()) as T;
}

type Named = { id: string; name: string };
type Worker = { botId: string; role: 'bearer' | 'delegate' };
type ChannelRead = Record<string, unknown> & {
  id: string;
  bearerId: string;
  messages: Record<string, unknown>[];
};

test('keeps routing in channel settings and stops one golem or all with confirmation', async ({
  page,
  request,
}, testInfo) => {
  const tag = testInfo.retry === 0 ? '' : ` ${testInfo.retry}`;
  const atlas = await create<Named>(request, '/v1/bots', { name: `Atlas${tag}` });
  const nova = await create<Named>(request, '/v1/bots', { name: `Nova${tag}` });
  const real = await create<ChannelRead>(request, '/v1/channels', {
    title: `Launch${tag}`,
    bearerId: atlas.id,
    participants: [nova.id],
  });
  const at = new Date().toISOString();
  let working: Worker[] = [
    { botId: atlas.id, role: 'bearer' },
    { botId: nova.id, role: 'delegate' },
  ];
  const row = (seq: number, patch: Record<string, unknown>) => ({
    id: `row-${seq}`,
    channelId: real.id,
    seq,
    authorKind: 'golem',
    botId: atlas.id,
    authorName: `Atlas${tag}`,
    role: 'bearer',
    text: '',
    status: 'done',
    createdAt: at,
    updatedAt: at,
    ...patch,
  });
  const served = (): ChannelRead => {
    const running = working.length > 0;
    const novaWorks = working.some((worker) => worker.botId === nova.id);
    return {
      ...real,
      state: running ? 'active' : 'stopped',
      running,
      working,
      messageCount: 4,
      messages: [
        row(1, {
          authorKind: 'owner',
          botId: null,
          authorName: 'Owner',
          role: 'owner',
          text: 'Ship the landing page today.',
        }),
        row(2, { role: 'delegation', text: `To Nova${tag}: write the hero copy` }),
        row(3, {
          botId: nova.id,
          authorName: `Nova${tag}`,
          role: 'delegate',
          text: 'Drafting three headlines…',
          status: novaWorks ? 'running' : 'stopped',
        }),
        row(4, {
          text: 'I am wiring the page while Nova writes.',
          status: running ? 'running' : 'stopped',
        }),
      ],
    };
  };
  const stops: unknown[] = [];
  await page.route(`${gatewayUrl}/v1/channels/${real.id}`, (route: Route) =>
    route.request().method() === 'GET' ? route.fulfill({ json: served() }) : route.continue(),
  );
  await page.route(`${gatewayUrl}/v1/channels/${real.id}/stop`, (route: Route) => {
    const body = route.request().postDataJSON() as { golemId?: string };
    stops.push(body);
    working =
      body.golemId === undefined || body.golemId === atlas.id
        ? []
        : working.filter((worker) => worker.botId !== body.golemId);
    return route.fulfill({ json: served() });
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await connect(page);
  await page.goto(`/channels/${real.id}`);
  const stop = page.locator('.actions').getByRole('button', { name: 'Stop', exact: true });
  await expect(stop).toBeEnabled();
  const activity = page.locator('.transcript fauve-companion-activity');
  await expect(activity).toHaveCount(2);
  await expect(
    page.locator('.transcript fauve-work-actor, .transcript fauve-working-row'),
  ).toHaveCount(0);
  await expect(page.locator('.transcript .assistant .rich')).toHaveText([
    `To Nova${tag}: write the hero copy`,
    'Drafting three headlines…',
    'I am wiring the page while Nova writes.',
  ]);

  await expect(page.getByRole('group', { name: 'Next message' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Channel settings' }).click();
  const settings = page.getByRole('dialog', { name: 'Channel settings' });
  await settings.getByLabel('Steering mode').selectOption('golem:' + nova.id);
  await settings.getByRole('button', { name: 'Cancel' }).click();
  await expect(settings).toBeHidden();
  await stop.click();
  const list = page.getByRole('group', { name: 'Stop which agent' });
  await expect(list.getByRole('button')).toHaveText([
    `Atlas${tag} Bearer`,
    `Nova${tag} Delegate`,
    'Stop all',
    'Cancel',
  ]);
  await page.screenshot({ path: testInfo.outputPath('desktop-stop-list.png') });
  await list.getByRole('button', { name: `Nova${tag} Delegate` }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText(`Stop Nova${tag}?`);
  await expect(dialog).toContainText(`Atlas${tag} is told you stopped it and goes on without it.`);
  await page.screenshot({ path: testInfo.outputPath('desktop-stop-confirm-delegate.png') });
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  expect(stops).toEqual([]);

  await stop.click();
  await list.getByRole('button', { name: `Nova${tag} Delegate` }).click();
  await dialog.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(dialog).toBeHidden();
  expect(stops).toEqual([{ golemId: nova.id }]);
  await expect(page.locator('.chip.state')).toHaveText('Running');
  await expect(activity).toHaveCount(1);
  await expect(activity.getByRole('status')).toHaveText(`Atlas${tag} · Working on it`);
  await expect(activity.getByRole('button')).toHaveCount(0);
  await expect(activity.locator('.pulse')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('desktop-working.png') });

  await stop.click();
  await expect(list).toBeHidden();
  await expect(dialog).toContainText(`Stop Atlas${tag}?`);
  await page.screenshot({ path: testInfo.outputPath('desktop-stop-confirm-bearer.png') });
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  expect(stops).toHaveLength(1);

  working = [
    { botId: atlas.id, role: 'bearer' },
    { botId: nova.id, role: 'delegate' },
  ];
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(async () => {
    await page.goto(`/channels/${real.id}`);
  }).toPass();
  await expect(page.getByLabel('Steering mode')).toHaveCount(0);
  await expect(
    page.locator('.transcript > li').last().locator('fauve-companion-activity'),
  ).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath('phone-steer.png') });
  await stop.click();
  await expect(list).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('phone-stop-list.png') });
  await list.getByRole('button', { name: 'Stop all' }).click();
  await expect(dialog).toContainText('Stop every agent?');
  await page.screenshot({ path: testInfo.outputPath('phone-stop-confirm-all.png') });
  await dialog.getByRole('button', { name: 'Stop all' }).click();
  await expect(dialog).toBeHidden();
  expect(stops).toEqual([{ golemId: nova.id }, {}]);
  await expect(page.locator('.chip.state')).toHaveText('Stopped');
  await expect(activity).toHaveCount(0);
  await expect(stop).toBeHidden();
  await expect(page.getByRole('button', { name: 'Resume', exact: true })).toBeEnabled();
});
