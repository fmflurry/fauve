import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';

async function connect(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.dot.live')).toHaveAttribute('aria-label', 'Connected');
  await page.evaluate(() => localStorage.removeItem('fauve.projectFocus'));
}

async function post<T>(request: APIRequestContext, path: string, data: unknown): Promise<T> {
  const response = await request.post(`${gatewayUrl}${path}`, { data });
  expect(response.ok(), `${path} ${response.status()}`).toBe(true);
  return (await response.json()) as T;
}

type Named = { id: string; name: string };

async function seed(request: APIRequestContext, tag: string): Promise<Record<string, Named>> {
  const golems: Record<string, Named> = {};
  for (const name of ['Atlas', 'Brume', 'Cobalt', 'Delta', 'Echo']) {
    golems[name] = await post<Named>(request, '/v1/bots', { name: `${name}${tag}` });
  }
  const id = (name: string) => golems[name]?.id ?? '';
  const projects: [string, 'personal' | 'work', string, [string, string][]][] = [
    [
      'Maison',
      'personal',
      '#d97757',
      [
        ['Plan the kitchen', 'Atlas'],
        ['Compare quotes', 'Brume'],
        ['Book the plumber', 'Atlas'],
      ],
    ],
    [
      'Client Nova',
      'work',
      '#4f8fd6',
      [
        ['Payment API', 'Cobalt'],
        ['Invoice export', 'Delta'],
        ['Release notes', 'Brume'],
        ['Load test', 'Cobalt'],
        ['Security review', 'Delta'],
      ],
    ],
    [
      'Blog',
      'personal',
      '#3fa37a',
      [
        ['Draft the trip post', 'Echo'],
        ['Pick the photos', 'Atlas'],
      ],
    ],
  ];
  const boards: Record<string, Named> = {};
  for (const [name, scope, color, cards] of projects) {
    const board = await post<Named>(request, '/v1/boards', { name: `${name}${tag}`, scope, color });
    boards[name] = board;
    for (const [title, golem] of cards) {
      await post(request, `/v1/boards/${board.id}/cards`, {
        title,
        column: 'todo',
        golemId: id(golem),
      });
    }
  }
  return { ...golems, ...boards };
}

test('draws the constellation, opens a project channel once, and follows the focus', async ({
  page,
  request,
}, testInfo) => {
  const tag = ` Sky${testInfo.retry}`;
  const seeded = await seed(request, tag);
  const maison = seeded['Maison']?.id ?? '';

  await page.setViewportSize({ width: 1440, height: 900 });
  await connect(page);
  await page.goto('/boards');
  const sky = page.locator('fauve-constellation');
  const projects = sky.locator('g.node.project').filter({ hasText: tag });
  await expect(projects).toHaveCount(3);
  await expect(sky.locator('g.node.golem').filter({ hasText: tag })).toHaveCount(5);
  await expect(sky.locator('g.node.golem.bridge').filter({ hasText: tag })).toHaveCount(2);
  await page.screenshot({ path: testInfo.outputPath('constellation.png') });
  await page.evaluate(() => {
    const light: Record<string, string> = {
      '--bg': '#f7f4ee',
      '--bg-raised': '#ffffff',
      '--bg-sidebar': '#efebe3',
      '--bg-hover': '#e6e1d7',
      '--bg-input': '#ffffff',
      '--line': 'rgba(0, 0, 0, 0.12)',
      '--text': '#1f1d1a',
      '--muted': '#6b665d',
    };
    for (const [name, value] of Object.entries(light)) {
      document.documentElement.style.setProperty(name, value);
    }
  });
  await page.screenshot({ path: testInfo.outputPath('constellation-light.png') });
  await page.reload();
  await expect(projects).toHaveCount(3);

  await sky.getByRole('button', { name: new RegExp(`^Project Maison${tag}:`) }).click();
  const panel = page.locator('aside.peek');
  await expect(panel).toContainText('Plan the kitchen');
  await expect(panel).toContainText('Compare quotes');
  await page.screenshot({ path: testInfo.outputPath('constellation-panel.png') });

  const first = await post<{ id: string; participants: string[] }>(
    request,
    `/v1/boards/${maison}/channel`,
    {},
  );
  const again = await post<{ id: string }>(request, `/v1/boards/${maison}/channel`, {});
  expect(again.id).toBe(first.id);
  expect(first.participants).toHaveLength(2);
  const listed = (await (
    await request.get(`${gatewayUrl}/v1/channels?boardId=${maison}`)
  ).json()) as { channels: { project: boolean; state: string }[] };
  expect(
    listed.channels.filter((entry) => entry.project && entry.state !== 'archived'),
  ).toHaveLength(1);

  await post(request, `/v1/boards/${seeded['Client Nova']?.id}/channel`, {});
  await panel.getByRole('button', { name: 'Open channel' }).click();
  await expect(page).toHaveURL(new RegExp(`/channels/${first.id}$`));
  await expect(page.locator('.list .entry[aria-current="page"]')).toContainText(`Maison${tag}`);
  await page.screenshot({ path: testInfo.outputPath('project-channel.png') });

  await page
    .getByRole('group', { name: 'Quick filter' })
    .getByRole('button', { name: 'Work' })
    .click();
  const channels = page.locator('.list .entry').filter({ hasText: tag });
  await expect(channels).toHaveCount(1);
  await expect(channels).toContainText(`Client Nova${tag}`);
  await page.goto('/boards');
  await expect(projects).toHaveCount(1);
  await expect(projects).toContainText(`Client Nova${tag}`);
  await expect(page.locator('nav.boards ul a').filter({ hasText: tag })).toHaveCount(1);
  await page.screenshot({ path: testInfo.outputPath('focus-work.png') });

  await page.reload();
  await expect(page.getByRole('button', { name: /^Focus: Work/ })).toBeVisible();
  await page
    .getByRole('group', { name: 'Quick filter' })
    .getByRole('button', { name: 'All' })
    .click();
  await expect(projects).toHaveCount(3);
});

test('gives the phone the focus and the project channel', async ({ page, request }, testInfo) => {
  const tag = ` phone${testInfo.retry === 0 ? '' : ` ${testInfo.retry}`}`;
  const seeded = await seed(request, tag);
  await page.setViewportSize({ width: 390, height: 844 });
  await connect(page);
  await page.goto('/boards');
  await page.getByRole('button', { name: /^Focus:/ }).click();
  await page.getByRole('checkbox', { name: new RegExp(`Client Nova${tag}`) }).check();
  await expect(page.locator('nav.boards ul a')).toHaveCount(1);
  await page.screenshot({ path: testInfo.outputPath('phone-focus.png') });

  await page.goto(`/boards/${seeded['Client Nova']?.id ?? ''}`);
  const channel = page.getByRole('button', { name: 'Channel', exact: true });
  await expect(channel).toBeEnabled();
  await page.screenshot({ path: testInfo.outputPath('phone-board.png') });
  await channel.click();
  await expect(page).toHaveURL(/\/channels\/[^/]+$/);
  await page.screenshot({ path: testInfo.outputPath('phone-channel.png') });
});
