import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { mockAudio } from './mock-audio';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';

// Every other test opens on the golem list. These ones come in by the front door.
// Reduced motion keeps the stage still: without a graphics card, every frame is slow.
test.use({
  storageState: { cookies: [], origins: [] },
  contextOptions: { reducedMotion: 'reduce' },
});
test.describe.configure({ mode: 'serial', timeout: 60_000 });

async function connect(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
}

async function makeBoard(request: APIRequestContext, name: string): Promise<string> {
  const made = await request.post(`${gatewayUrl}/v1/boards`, {
    data: { name, description: '', scope: 'work', color: '#ff9a3c', golemIds: [] },
  });
  expect(made.ok()).toBe(true);
  return ((await made.json()) as { id: string }).id;
}

test.afterAll(async ({ request }) => {
  // The other tests expect a server where every golem writes for itself.
  await request.patch(`${gatewayUrl}/v1/settings`, { data: { companionId: null } });
});

test('offers more agents with a signed-in CLI and opens the same controls later in Settings', async ({
  page,
}) => {
  const agents = [
    { id: 'codex', label: 'Codex', installed: true, installHint: 'npm install codex' },
    { id: 'claude', label: 'Claude Code', installed: true, installHint: 'npm install claude' },
  ];
  let signedIn = false;
  await page.route('**/v1/agents', (route) => route.fulfill({ json: { agents } }));
  await page.route('**/v1/providers/usage*', (route) =>
    route.fulfill({
      json: {
        providers: [
          { id: 'codex', label: 'Codex', state: 'ok', windows: [], canSignIn: false },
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
  await page.route('**/v1/agents/claude/login', (route) =>
    route.fulfill({ json: { url: 'https://example.org/sign-in' } }),
  );
  await page.route('**/v1/agents/claude/login/code', (route) => {
    signedIn = true;
    return route.fulfill({ json: { signedIn: true } });
  });
  const settings = await (await page.request.get(gatewayUrl + '/v1/settings')).json();
  const updates: unknown[] = [];
  await page.route('**/v1/settings', (route) => {
    if (route.request().method() === 'PATCH') updates.push(route.request().postDataJSON());
    return route.fulfill({ json: { ...settings, defaultAgent: 'codex' } });
  });

  await connect(page);
  await page.getByRole('button', { name: 'Keep the agent list' }).click();
  const panel = page.locator('fauve-agent-setup');
  await expect(panel).toContainText('Settings › This server › Agents');
  await expect(panel.locator('.chosen')).toContainText('Codex');
  await panel.getByRole('button', { name: 'Sign in to Claude Code' }).click();
  await panel.getByLabel('2. Paste the code the page shows.').fill('sample');
  await panel.getByRole('button', { name: 'Finish' }).click();
  await expect(panel.getByRole('button', { name: 'Make Claude Code the default' })).toBeVisible();
  await panel.getByRole('button', { name: 'Continue' }).click();
  expect(updates).toEqual([]);

  await page.getByRole('link', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'This server', exact: true }).click();
  await page.getByRole('button', { name: 'Agents', exact: true }).click();
  await page.getByRole('button', { name: 'Connect your agents' }).click();
  await expect(panel.locator('.chosen')).toContainText('Codex');
  await panel.getByRole('button', { name: 'Make Claude Code the default' }).click();
  await panel.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(panel).toBeHidden();
  expect(updates).toEqual([{ defaultAgent: 'claude' }]);
});

test('the forge fits the built-in selectors between the tabs and actions', async ({ page }) => {
  await connect(page);
  await page.route('**/v1/providers/usage*', (route) => route.fulfill({ json: { providers: [] } }));
  await page.getByRole('button', { name: 'Create my agent' }).click();
  await page.getByRole('button', { name: 'Later', exact: true }).click();
  const forge = page.locator('fauve-companion-forge');
  const choices = forge.locator('.choices');
  const button = (name: string) => forge.getByRole('button', { name, exact: true });
  await expect(button('Lynx')).toHaveAttribute('aria-pressed', 'true');
  await page.evaluate(() => document.fonts.ready);

  for (const [width, height] of [
    [2560, 1385],
    [960, 720],
    [800, 600],
    [701, 720],
    [390, 844],
    [375, 667],
  ] as const) {
    await page.setViewportSize({ width, height });
    for (const name of ['Body', 'Classic mascot', 'Lynx', 'Stone', 'Light', 'Soul', 'Presets']) {
      await button(name).click();
      await expect(forge.locator('header')).toBeInViewport({ ratio: 1 });
      await expect(forge.locator('footer')).toBeInViewport({ ratio: 1 });
      const overflow = await choices.evaluate((el) => ({
        horizontal: el.scrollWidth - el.clientWidth,
        vertical: el.scrollHeight - el.clientHeight,
      }));
      expect(overflow, `${name} at ${width}×${height}`).toEqual({ horizontal: 0, vertical: 0 });
    }
  }

  await button('Body').click();
  const coat = forge.getByRole('combobox', { name: 'Coat pattern' });
  await coat.click();
  await expect(forge.getByRole('listbox')).toBeInViewport({ ratio: 1 });
  await coat.press('ArrowDown');
  await coat.press('Escape');
  await expect(coat).toHaveAttribute('aria-expanded', 'false');
  expect(await choices.evaluate((el) => el.scrollTop)).toBe(0);
});

test('the preset placeholders fit the forge while the presets load', async ({ page }) => {
  await connect(page);
  await page.route('**/v1/companion/presets', () => undefined);
  await page.getByRole('button', { name: 'Create my agent' }).click();
  await page.getByRole('button', { name: 'Later', exact: true }).click();
  const forge = page.locator('fauve-companion-forge');
  await forge.getByRole('button', { name: 'Presets', exact: true }).click();
  await expect(forge.locator('.placeholder')).toHaveCount(2);
  for (const [width, height] of [
    [960, 720],
    [800, 600],
    [375, 667],
  ] as const) {
    await page.setViewportSize({ width, height });
    const hidden = await forge
      .locator('.choices')
      .evaluate((el) => el.scrollHeight - el.clientHeight);
    expect(hidden, `${width}×${height}`).toBe(0);
  }
});

test('the owner shapes a golem, wakes it and hands it a first task', async ({ page }) => {
  await connect(page);
  await expect(page.getByRole('heading', { name: 'It starts with a few stones.' })).toBeVisible();
  await page.route('**/v1/providers/usage*', (route) => route.fulfill({ json: { providers: [] } }));
  await page.getByRole('button', { name: 'Create my agent' }).click();
  await expect(page.getByRole('heading', { name: 'Connect your agents' })).toBeVisible();
  await page.getByRole('button', { name: 'Later', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Lynx', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.locator('.cats img')).toHaveCount(9);
  await expect
    .poll(() =>
      page
        .locator('.cats img')
        .evaluateAll((elements) =>
          elements.every((item) => (item as HTMLImageElement).naturalWidth > 0),
        ),
    )
    .toBe(true);
  await page.getByRole('button', { name: 'Le Fat Chaton' }).click();
  await expect(page.getByRole('button', { name: 'Chunky' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.getByRole('button', { name: 'Peak' }).click();
  await expect(page.getByRole('button', { name: 'Peak' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Black panther', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Black panther', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.getByRole('button', { name: 'Chunky' }).click();
  await page.getByRole('combobox', { name: 'Ears' }).click();
  await page.getByRole('option', { name: 'Lynx tufts' }).click();
  await page.getByRole('combobox', { name: 'Tail' }).click();
  await page.getByRole('option', { name: 'Bushy' }).click();
  const coat = page.getByRole('combobox', { name: 'Coat pattern' });
  await coat.click();
  await expect(page.getByRole('option')).toHaveCount(9);
  await page.getByRole('option', { name: 'Mask', exact: true }).click();
  await expect(coat).toHaveText('Mask');
  await coat.press('ArrowDown');
  await coat.press('Escape');
  await expect(coat).toHaveAttribute('aria-expanded', 'false');
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('button', { name: 'Basalt' }).click();
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('button', { name: 'Bolt' }).click();
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Onyx');
  await page.getByRole('button', { name: 'Playful' }).click();
  // The navigation and work scenarios below use Bug hunter. Crew creation is opt-in.
  await page.getByText('Advanced · add a visible crew').click();
  await page.getByRole('switch', { name: /Give it a crew/ }).check();
  await page.getByRole('button', { name: 'Wake Onyx' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'I am Onyx.' })).toBeVisible();

  const field = page.getByRole('textbox', { name: 'Message' });
  await expect(field).toBeVisible({ timeout: 45_000 });
  const response = await page.request.get(gatewayUrl + '/v1/bots');
  const list = (await response.json()) as {
    bots: { name: string; appearance?: { species?: string } }[];
  };
  expect(list.bots.find((item) => item.name === 'Onyx')?.appearance).toMatchObject({
    species: 'panthere',
    shape: 'chunky',
    traits: { ears: 'tufted', tail: 'bushy', coat: 'mask' },
  });
  await field.fill('Which boat should I rent?');
  await field.press('Enter');
  const words = page.getByRole('region', { name: 'What your agent says' });
  await expect(words).toContainText('Echo: Which boat should I rent?');

  await words.getByRole('button', { name: 'Open the conversation' }).click();
  await expect(page.locator('[data-message-id]').first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-message-id]').first()).toBeHidden();
});

test('the conversation is still open after a look around, and has its way back home', async ({
  page,
}) => {
  await connect(page);
  const places = page.getByRole('navigation', { name: 'Places' });
  await expect(places).toBeVisible({ timeout: 45_000 });
  const message = page.locator('[data-message-id]').first();
  await page.getByRole('button', { name: 'Open the conversation' }).first().click();
  await expect(message).toBeVisible();

  await places.getByRole('button', { name: 'Boards' }).click();
  await expect(page).toHaveURL(/\/boards$/);
  await expect(message).toBeHidden();
  await places.getByRole('button', { name: 'Onyx' }).click();
  await expect(message).toBeVisible();

  await page.getByRole('button', { name: 'Behind the scenes' }).click();
  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(page).toHaveURL(/\/settings/);
  await page.goBack();
  await expect(message).toBeVisible();

  await page.getByRole('button', { name: 'Back to Home' }).click();
  await expect(message).toBeHidden();
  await expect(
    page.getByRole('button', { name: 'Open the conversation' }).and(page.locator('.icon')),
  ).toBeFocused();
  await places.getByRole('button', { name: 'Boards' }).click();
  await expect(page).toHaveURL(/\/boards$/);
  await places.getByRole('button', { name: 'Onyx' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(message).toBeHidden();
});

test('the golem list stays one step behind, with a door back', async ({ page }) => {
  await connect(page);
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible({ timeout: 45_000 });
  await page.getByRole('button', { name: 'Behind the scenes' }).click();
  await page.getByRole('button', { name: 'All agents' }).click();
  const list = page.getByRole('complementary', { name: 'Agents' });
  const back = list.getByRole('link', { name: 'Talk to Onyx' });
  await expect(back).toBeVisible();
  await expect(list.getByRole('navigation', { name: 'Views' })).toHaveCount(0);
  await expect(list.getByRole('button', { name: 'Search everything' })).toHaveCount(0);
  await expect(list.locator('fauve-project-focus')).toHaveCount(0);
  const hunter = list.getByRole('button', { name: 'Bug hunter', exact: true });
  await expect(hunter).toBeVisible();
  await list.getByRole('textbox', { name: 'Search agents' }).fill('hunter');
  await expect(list.getByRole('button', { name: 'Onyx', exact: true })).toBeHidden();
  await hunter.click();
  await expect(page.getByRole('button', { name: /^Agent: Bug hunter/ })).toBeVisible();
  await back.click();
  await expect(page.getByRole('region', { name: 'What your agent says' })).toBeVisible();
});

test('home and settings share one brain picker', async ({ page, request }) => {
  const agent = (id: string, label: string) => ({ id, label, installed: true, installHint: null });
  const models = (provider: string, id: string, label: string) => ({
    provider,
    models: [{ id, label }],
    defaultId: provider === 'claude' ? id : null,
    efforts: [
      { id: 'high', label: 'High' },
      { id: 'low', label: 'Low' },
    ],
    defaultEffort: 'high',
  });
  const { bots } = (await (await request.get(`${gatewayUrl}/v1/bots`)).json()) as {
    bots: { id: string; name: string }[];
  };
  const golem = bots.find((bot) => bot.name === 'Onyx');
  if (!golem) throw new Error('Missing companion Onyx');
  const changes: unknown[] = [];
  // List refreshes and reloads must see the same saved choices as the PATCH response.
  await page.route('**/v1/bots', (route) => route.fulfill({ json: { bots } }));
  await page.route('**/v1/agents', (route) =>
    route.fulfill({ json: { agents: [agent('claude', 'Claude Code'), agent('codex', 'Codex')] } }),
  );
  await page.route('**/v1/agents/*/sign-ins', (route) => route.fulfill({ json: { signIns: [] } }));
  await page.route('**/v1/bots/*/models', (route) =>
    route.fulfill({ json: models('claude', 'opus', 'Opus') }),
  );
  await page.route('**/v1/models?agent=codex*', (route) =>
    route.fulfill({ json: models('codex', 'gpt', 'GPT') }),
  );
  await page.route(`**/v1/bots/${golem.id}`, (route) => {
    const change = route.request().method() === 'PATCH' ? route.request().postDataJSON() : null;
    if (change === null || change.read !== undefined) return route.continue();
    changes.push(change);
    Object.assign(golem, change);
    return route.fulfill({ json: golem });
  });

  await connect(page);
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible({ timeout: 45_000 });
  const chip = page.locator('fauve-model-picker button.chip');
  const menu = page.locator('#fauve-model-menu');
  await expect(chip).toBeVisible();
  await expect(chip).toHaveAttribute('title', 'Claude Code · Opus · High');
  await chip.click();
  await expect(menu).toBeInViewport({ ratio: 1 });
  await menu.getByRole('combobox', { name: 'Effort' }).click();
  await menu.getByRole('option', { name: 'Low' }).click();
  await expect(chip).toHaveAttribute('title', 'Claude Code · Opus · Low');
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await page.reload();
  await expect(chip).toHaveAttribute('title', 'Claude Code · Opus · Low');
  await expect(menu).toHaveCount(1);
  await expect(page.locator('fauve-chat-page .tabbar .tab')).toBeHidden();
  await page.getByRole('button', { name: 'Behind the scenes' }).click();
  await page.getByRole('button', { name: /memory, routines and model/ }).click();
  const panel = page.getByRole('region', { name: 'Agent panel' });
  await panel.getByRole('button', { name: /^Model/ }).click();
  await expect(menu.getByRole('combobox', { name: 'Effort' })).toHaveText('Low');
  await menu.getByRole('button', { name: 'Codex' }).click();
  await menu.getByRole('combobox', { name: 'Model' }).click();
  await menu.getByRole('option', { name: 'GPT' }).click();
  await menu.getByRole('button', { name: 'Use Codex' }).click();
  await expect.poll(() => changes).toEqual([{ effort: 'low' }, { agent: 'codex', model: 'gpt' }]);
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(panel).toBeVisible();
});

test('companion usage opens quotas and links to token history on a narrow screen', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.route('**/v1/providers/usage*', (route) =>
    route.fulfill({
      json: {
        providers: [
          {
            id: 'codex',
            label: 'Codex',
            state: 'ok',
            windows: [{ id: '5h', usedPercent: 34, resetsAt: null }],
          },
        ],
      },
    }),
  );
  await connect(page);
  await page.getByRole('button', { name: 'Usage', exact: true }).click();
  await expect(page.getByRole('meter')).toHaveAttribute('aria-valuenow', '34');
  await page.getByRole('link', { name: 'Token usage' }).click();
  await expect(page.getByRole('heading', { name: 'Token usage' })).toBeVisible();
});

test('a board opens beside the golem, which knows what is on screen', async ({ page, request }) => {
  const id = await makeBoard(request, 'Regatta');
  await connect(page);
  const places = page.getByRole('navigation', { name: 'Places' });
  await expect(places).toBeVisible({ timeout: 45_000 });
  await places.getByRole('button', { name: 'Boards' }).click();
  await expect(page).toHaveURL(/\/boards$/);
  await page.getByRole('link', { name: /Regatta/ }).click();
  await expect(page.getByRole('heading', { name: 'Regatta' })).toBeVisible();
  await expect(page.locator('fauve-golem-stage')).toBeVisible();

  const divider = page.getByRole('separator', { name: 'Resize agent panel' });
  const chat = page.locator('.scene > .talk');
  const width = () => chat.evaluate((element) => element.clientWidth);
  const initial = await width();
  await divider.dragTo(divider, { targetPosition: { x: 120, y: 30 }, force: true });
  await expect.poll(width).toBeGreaterThan(initial + 80);
  const wider = await width();
  await divider.press('ArrowRight');
  await expect.poll(width).toBe(wider + 16);
  await divider.dblclick();
  await expect.poll(width).toBe(initial);

  const sent = page.waitForRequest(
    (call) => call.method() === 'POST' && /\/v1\/bots\/[^/]+\/messages$/.test(call.url()),
  );
  const field = page.locator('.talk').getByRole('textbox', { name: 'Message' });
  await field.fill('What is left to do here?');
  await field.press('Enter');
  expect((await sent).postDataJSON()).toMatchObject({ viewing: { kind: 'boards', id } });
  const words = page.getByRole('region', { name: 'What your agent says' });
  await expect(words).toContainText('Echo: What is left to do here?');

  await words.getByRole('button', { name: 'Open the conversation' }).click();
  const transcript = page.locator('fauve-chat-page .transcript');
  await expect(transcript).toContainText('Echo: What is left to do here?');
  await expect(transcript).not.toContainText('Which boat should I rent?');
  await page.getByRole('button', { name: 'Back to Boards' }).click();

  await places.getByRole('button', { name: 'Onyx' }).click();
  await expect(page.getByRole('heading', { name: 'Regatta' })).toBeHidden();
  await expect(page).toHaveURL(/\/$/);
});

test('plugins fill the same space as boards and the shopping list takes focus', async ({
  page,
  request,
}) => {
  const enabled = await request.post(`${gatewayUrl}/v1/plugins/shopping`, {
    data: { type: 'enable', enabled: true },
  });
  expect(enabled.ok()).toBe(true);
  await page.setViewportSize({ width: 2240, height: 1100 });
  const agenda = await (await request.get(`${gatewayUrl}/v1/plugins/agenda`)).json();
  const month = { zone: 'UTC', calendars: [], events: [], rules: [], routines: [] };
  await page.route('**/v1/plugins/agenda', (route) =>
    route.fulfill({
      json: route.request().method() === 'GET' ? { ...agenda, enabled: true } : month,
    }),
  );
  await connect(page);
  const places = page.getByRole('navigation', { name: 'Places' });
  await expect(places).toBeVisible({ timeout: 45_000 });
  await places.getByRole('button', { name: 'Boards' }).click();
  const width = (selector: string) =>
    page.locator(selector).evaluate((el) => el.getBoundingClientRect().width);
  const boards = await width('fauve-board-shelf');
  expect(boards).toBeGreaterThan((await width('.pane.place')) - 32);
  await places.getByRole('button', { name: 'Plugins' }).click();
  await page.getByRole('link', { name: /Shopping List/ }).click();
  await expect(page.locator('.pane h2:focus')).toHaveText('Shopping List');
  expect.soft(await width('fauve-plugin-appearance')).toBe(boards);
  await page.getByRole('link', { name: 'All plugins' }).click();
  await page.getByRole('link', { name: /Fauve Calendar/ }).click();
  expect(await width('fauve-plugin-calendar')).toBe(boards);
});

test('a phone leaves several shopping rows clear of the plugin controls', async ({ browser }) => {
  const page = await browser.newPage({
    viewport: { width: 375, height: 740 },
    hasTouch: true,
    isMobile: true,
    reducedMotion: 'reduce',
    storageState: { cookies: [], origins: [] },
  });
  try {
    const items = ['Savon', 'Riz', 'Café', 'Huile', 'Lait', 'Œufs', 'Beurre', 'Yaourt'].map(
      (label, i) => ({
        id: String(i),
        label,
        checked: false,
        aisle: i === 0 ? 'Maison et hygiène' : i < 4 ? 'Épicerie' : 'Produits frais',
      }),
    );
    await page.route('**/v1/plugins/shopping', (route) =>
      route.fulfill({ json: { revision: 1, enabled: true, pinned: true, canUndo: false, items } }),
    );
    await connect(page);
    await page.getByRole('button', { name: 'Plugins', exact: true }).tap();
    await page.getByRole('link', { name: /Shopping List/ }).tap();
    const list = page.getByRole('region', { name: 'Shopping List' });
    const rows = list.locator('.item');
    await expect(rows).toHaveCount(items.length);
    // Intersection with the scroller alone misses a sticky footer covering the row.
    const aboveActions = async (index: number) => {
      await expect(rows.nth(index)).toBeInViewport({ ratio: 1 });
      const row = (await rows.nth(index).boundingBox())!;
      const actions = (await list.locator('.actions').boundingBox())!;
      expect(row.y + row.height).toBeLessThanOrEqual(actions.y);
    };
    await aboveActions(4);
    await expect(page.locator('.talk')).toBeHidden();
    await page.screenshot({ path: test.info().outputPath('plugins-phone.png') });
    const manage = list.getByRole('button', { name: 'Manage lists' });
    await manage.tap();
    await expect(list.getByRole('button', { name: 'Rename list' })).toBeVisible();
    const main = page.locator('fauve-plugins-page main');
    expect(await main.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await manage.tap();
    await main.evaluate((el) => (el.scrollTop = el.scrollHeight));
    await aboveActions(-1);
    await page.getByRole('button', { name: 'Behind the scenes' }).tap();
    await page.getByRole('button', { name: 'Ask about it' }).tap();
    const message = page.getByRole('textbox', { name: 'Message' });
    await expect(message).toBeFocused();
    await expect(message).toContainText('In the shopping list,');
    await page.getByRole('button', { name: 'Close the conversation' }).tap();
    await expect(list).toBeVisible();
  } finally {
    await page.close();
  }
});

test('on a phone, the panel of the golem opens in place over a plugin', async ({ browser }) => {
  const page = await browser.newPage({
    viewport: { width: 375, height: 740 },
    hasTouch: true,
    isMobile: true,
    reducedMotion: 'no-preference',
    storageState: { cookies: [], origins: [] },
  });
  try {
    await connect(page);
    await page.getByRole('button', { name: 'Plugins', exact: true }).tap();
    await expect(page.locator('.talk')).toBeHidden();
    await page.evaluate(() => {
      const boxes = new Set<string>();
      const look = () => {
        const scrim = document.querySelector('.talk .scrim')?.getBoundingClientRect();
        if (scrim) boxes.add(`${scrim.top} ${scrim.height}`);
        document.body.dataset['scrimBoxes'] = [...boxes].join();
        requestAnimationFrame(look);
      };
      look();
    });
    await page.getByRole('button', { name: 'Behind the scenes' }).tap();
    await page.getByRole('button', { name: /memory, routines and model/ }).tap();
    await expect(page.locator('fauve-bot-panel')).toBeVisible();
    // Every box since the first frame. The panel slides in by itself, and its scrim never moves.
    await expect(page.locator('body')).toHaveAttribute('data-scrim-boxes', '0 740');
    // A sheet that rises from the bottom edge, since its grabber is pulled down to close it.
    await expect
      .poll(() => page.locator('fauve-bot-panel').boundingBox())
      .toEqual({ x: 0, y: 111, width: 375, height: 629 });
  } finally {
    await page.close();
  }
});

test('the golem opens a board on the screen of its owner', async ({ page, request }) => {
  const id = await makeBoard(request, 'Harbour');
  const settings = await request.get(`${gatewayUrl}/v1/settings`);
  const { companionId } = (await settings.json()) as { companionId: string };
  await connect(page);
  await expect(page.getByRole('navigation', { name: 'Places' })).toBeVisible({ timeout: 45_000 });

  // The echo provider calls no tool, so the event the tool would send is played here.
  const show = { type: 'bot.show', botId: companionId, place: { kind: 'boards', id } };
  await page.route(
    '**/v1/events?*',
    (route) =>
      route.fulfill({
        contentType: 'text/event-stream',
        body: `data: ${JSON.stringify(show)}\n\n`,
      }),
    { times: 1 },
  );
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(page.getByRole('heading', { name: 'Harbour' })).toBeVisible({ timeout: 20_000 });
  await expect(page).toHaveURL(new RegExp(`/boards/${id}$`));
});

test('the dock leaves every button of the bar in reach on a tablet', async ({ page, request }) => {
  await page.setViewportSize({ width: 744, height: 1024 });
  await connect(page);
  const places = page.getByRole('navigation', { name: 'Places' });
  await expect(places).toBeVisible({ timeout: 45_000 });
  await makeBoard(request, 'Slipway');
  await places.getByRole('button', { name: 'Boards' }).click();
  const tile = page.getByRole('link', { name: /Slipway/ });
  await tile.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Slipway' })).toBeVisible();
  // The link that was followed is gone: the keyboard goes on from the page it opened.
  await expect(page.locator('.pane :is(h1, h2):focus')).toBeVisible();
  const covered = (): Promise<(string | null)[]> =>
    page.locator('header.bar button:visible').evaluateAll((buttons) =>
      buttons
        .filter((button) => {
          const { x, y, width, height } = button.getBoundingClientRect();
          return !button.contains(document.elementFromPoint(x + width / 2, y + height / 2));
        })
        .map((button) => button.getAttribute('aria-label') ?? button.textContent),
    );
  expect(await covered()).toEqual([]);
  // Beside a place, the golem is a way home and nothing else: no hand, no light to open.
  const held = await page.locator('fauve-golem-stage').evaluate((stage) => {
    const { left, top, width, height } = stage.getBoundingClientRect();
    const steps = Array.from({ length: 19 }, (_, step) => (step + 1) / 20);
    return steps.flatMap((x) =>
      steps.filter((y) =>
        stage.contains(document.elementFromPoint(left + x * width, top + y * height)),
      ),
    ).length;
  });
  expect(held).toBe(0);
  await page.getByRole('button', { name: 'Open the conversation' }).first().click();
  await expect(page.getByRole('button', { name: 'Back to Boards' })).toBeVisible();
  expect(await covered()).toEqual([]);
  await page.getByRole('button', { name: 'Back to Boards' }).click();
  await page.getByRole('button', { name: 'Back to Onyx' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(places.getByRole('button', { name: 'Onyx' })).toHaveAttribute(
    'aria-current',
    'page',
  );
});

test('a phone shows the golem above, then the conversation under it', async ({
  browser,
  request,
}) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    reducedMotion: 'reduce',
    storageState: { cookies: [], origins: [] },
  });
  const page = await context.newPage();
  await connect(page);
  const field = page.getByRole('textbox', { name: 'Message' });
  await expect(field).toBeVisible({ timeout: 45_000 });
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
  // WebKit can pan again after resizing the visible area for the keyboard.
  const frame = (height: number, top: number, event: string) =>
    page.evaluate(
      ({ height, top, event }) => {
        const viewport = window.visualViewport!;
        Object.defineProperties(viewport, {
          height: { configurable: true, value: height },
          offsetTop: { configurable: true, value: top },
        });
        viewport.dispatchEvent(new Event(event));
      },
      { height, top, event },
    );
  const home = page.locator('fauve-companion-home');
  await field.tap();
  await frame(430, 50, 'resize');
  await expect(home).toHaveCSS('height', '430px');
  await frame(430, 320, 'scroll');
  await page.keyboard.insertText('First draft');
  await expect(field).toBeFocused();
  await expect(field).toHaveText('First draft');
  await expect.poll(async () => (await home.boundingBox())?.y).toBe(320);
  const editor = (await field.boundingBox())!;
  expect(editor.y + editor.height).toBeLessThanOrEqual(750);
  const room = (await home.locator('.room').boundingBox())!;
  expect(room.y).toBeGreaterThanOrEqual(320);
  expect(room.height).toBeGreaterThan(100);
  expect(room.y + room.height).toBeLessThan(editor.y);
  await field.blur();
  await frame(844, 0, 'resize');
  await expect(home).toHaveCSS('height', '844px');
  expect((await home.boundingBox())?.y).toBe(0);
  await expect(field).toHaveText('First draft');

  await page.getByRole('button', { name: 'Open the conversation' }).first().click();
  await expect(page.locator('[data-message-id]').first()).toBeVisible();
  await page.goBack();
  await expect(page.locator('[data-message-id]').first()).toBeHidden();

  // An open channel has its own composer. The conversation still opens over it.
  const [golem] = (await (await request.get(`${gatewayUrl}/v1/bots`)).json()).bots as {
    id: string;
  }[];
  const made = await request.post(`${gatewayUrl}/v1/channels`, {
    data: { title: 'Mooring', bearerId: golem?.id, participants: [] },
  });
  expect(made.ok()).toBe(true);
  await page.getByRole('button', { name: 'Channels' }).click();
  await page.getByRole('link', { name: /Mooring/ }).click();
  await expect(page.getByRole('heading', { name: 'Mooring' })).toBeVisible();
  await expect(page.locator('.talk')).toBeHidden();
  const privateChat = page.getByRole('button', { name: 'Message Onyx privately' });
  await privateChat.tap();
  await expect(page.locator('.talk').getByRole('textbox', { name: 'Message' })).toBeVisible();

  // The work covers the conversation, and the back gesture leads back to it over the channel.
  const talk = page.locator('fauve-companion-home.talking');
  await page.getByRole('button', { name: 'Behind the scenes' }).click();
  await page.getByRole('button', { name: 'What is in hand' }).click();
  await expect(page.getByRole('heading', { name: 'In hand' })).toBeVisible();
  await page.goBack();
  await expect(talk).toBeVisible();
  await expect(page).toHaveURL(/\/channels\/.+/);

  // Closed, it shows the channel under it. The golem leads home from both.
  await page.getByRole('button', { name: 'Close the conversation' }).tap();
  await expect(talk).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Mooring' })).toBeVisible();
  await privateChat.tap();
  await expect(talk).toBeVisible();
  await expect(field).toBeFocused();
  await field.blur(); // Dismiss the phone keyboard to reach the navigation.

  // The channel does not come by on the way home.
  await home.evaluate((element) => {
    new MutationObserver(() => {
      if (element.classList.contains('placed')) element.setAttribute('data-came-by', '');
    }).observe(element, { attributeFilter: ['class'] });
  });
  const portrait = page
    .getByRole('navigation', { name: 'Places' })
    .getByRole('button', { name: 'Onyx' });
  await portrait.tap();
  await expect(page).toHaveURL(/\/$/);
  await expect(talk).toHaveCount(0);
  await expect(home).not.toHaveAttribute('data-came-by');

  await page.getByRole('button', { name: 'Channels' }).tap();
  await page.getByRole('link', { name: /Mooring/ }).tap();
  await expect(privateChat).toBeVisible();
  await portrait.tap();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('heading', { name: 'Mooring' })).toBeHidden();
  await expect(field).toHaveText('First draft');

  await page.getByRole('button', { name: 'Behind the scenes' }).tap();
  await page.getByRole('button', { name: 'All agents' }).tap();
  const back = page.getByRole('link', { name: 'Talk to Onyx' });
  await expect(back).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Views' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Bug hunter', exact: true }).tap();
  await page.getByRole('button', { name: 'Back to agents' }).tap();
  await back.tap();
  await expect(home).toBeVisible();
  await context.close();
});

test('a phone leaves most of its height to the words of the conversation', async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 402, height: 819 },
    hasTouch: true,
    isMobile: true,
    reducedMotion: 'reduce',
    storageState: { cookies: [], origins: [] },
  });
  const page = await context.newPage();
  // The bar at the bottom of an iPhone without a home button.
  const session = await context.newCDPSession(page);
  await session.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 0, bottom: 34 } });
  await connect(page);
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible({ timeout: 45_000 });
  await page.getByRole('button', { name: 'Open the conversation' }).first().tap();
  const transcript = page.locator('.talk .transcript');
  await expect(transcript.locator('[data-message-id]').first()).toBeVisible();

  // An approval another test waits for takes its own room until it is settled.
  await expect
    .poll(async () => (await transcript.boundingBox())?.height)
    .toBeGreaterThan(819 * 0.6);
  const boxOf = async (part: Locator) => (await part.boundingBox())!;
  const composer = await boxOf(page.locator('.talk .composer'));
  const dock = await boxOf(page.getByRole('navigation', { name: 'Places' }));
  const gap = dock.y - (composer.y + composer.height);
  expect(gap).toBeGreaterThan(0);
  expect(gap).toBeLessThan(20);

  // The first message is not under the shade that softens the edge.
  const { shade, space } = await transcript.evaluate((element) => {
    const { maskImage, paddingTop } = getComputedStyle(element);
    const stops = maskImage.match(/[\d.]+(?=px)/g) ?? [];
    return { shade: Number(stops.at(-1)), space: parseFloat(paddingTop) };
  });
  expect(shade).toBeGreaterThan(0);
  expect(shade).toBeLessThanOrEqual(space);
  expect(space).toBeLessThan(32);

  // With a graphics card the golem is drawn on the canvas, which has no box to measure.
  const flat = page.locator('fauve-golem-stage .flat');
  await page.locator('fauve-golem-stage canvas.lit, fauve-golem-stage .flat').first().waitFor();
  if (await flat.count()) {
    const golem = await boxOf(flat);
    const words = await boxOf(transcript);
    expect(golem.y + golem.height).toBeLessThanOrEqual(words.y);
  } else {
    test.info().annotations.push({ type: 'not measured', description: 'golem on the canvas' });
  }
  await context.close();
});

test('over the keyboard of a phone, what the golem does stays under the bar', async ({
  browser,
}) => {
  const context = await browser.newContext({
    viewport: { width: 402, height: 819 },
    hasTouch: true,
    isMobile: true,
    reducedMotion: 'reduce',
    storageState: { cookies: [], origins: [] },
  });
  const page = await context.newPage();
  const session = await context.newCDPSession(page);
  await session.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 20, bottom: 34 } });
  const doing = 'Searching the web for boats to rent in the old harbour';
  // The answer never ends, so what the golem does stays on the page.
  await page.addInitScript((status) => {
    const realFetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      const botId = /\/v1\/bots\/([^/]+)\/messages$/.exec(url)?.[1];
      if (init?.method !== 'POST' || botId === undefined) {
        return realFetch(input, init);
      }
      const requestId = 'e2e-status';
      const userMessage = {
        id: crypto.randomUUID(),
        botId: decodeURIComponent(botId),
        role: 'user',
        content: 'Find me a boat',
        createdAt: new Date().toISOString(),
        sourceDeviceId: null,
        screenshotId: null,
      };
      const events = [
        { type: 'chat.ack', requestId, userMessage },
        { type: 'chat.status', requestId, status, kind: 'intent' },
      ];
      const lines = events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('');
      const stream = new ReadableStream<Uint8Array>({
        start: (opened) => opened.enqueue(new TextEncoder().encode(lines)),
      });
      return Promise.resolve(
        new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } }),
      );
    };
  }, doing);
  await connect(page);
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible({ timeout: 45_000 });
  await page.getByRole('button', { name: 'Open the conversation' }).first().tap();
  const field = page.locator('.talk').getByRole('textbox', { name: 'Message' });
  await field.tap();
  await page.evaluate(() => {
    const viewport = window.visualViewport!;
    Object.defineProperty(viewport, 'height', { configurable: true, value: 430 });
    viewport.dispatchEvent(new Event('resize'));
  });
  await expect(page.locator('fauve-companion-home')).toHaveCSS('height', '430px');
  await field.fill('Find me a boat');
  await page.locator('.talk').getByRole('button', { name: 'Send' }).tap();

  const status = page
    .getByRole('region', { name: 'What your agent says' })
    .getByRole('status')
    .filter({ hasText: doing });
  await expect(status).toBeVisible();
  const line = (await status.boundingBox())!;
  const bar = (await page.getByRole('button', { name: 'Close the conversation' }).boundingBox())!;
  const words = (await page.locator('.talk .transcript').boundingBox())!;
  expect(line.y).toBeGreaterThanOrEqual(bar.y + bar.height);
  expect(line.y + line.height).toBeLessThanOrEqual(words.y);
  expect(line.x).toBeGreaterThanOrEqual(0);
  expect(line.x + line.width).toBeLessThanOrEqual(402);
  await context.close();
});

test('what is in hand opens beside the golem, down to what one of them did', async ({
  page,
  request,
}) => {
  const { bots } = (await (await request.get(`${gatewayUrl}/v1/bots`)).json()) as {
    bots: { id: string; name: string }[];
  };
  const hunter = bots.find((bot) => bot.name === 'Bug hunter');
  // The answer streams until the work is over, so only its start is awaited.
  const sent = await fetch(`${gatewayUrl}/v1/bots/${hunter?.id}/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ content: '/do write_file notes/mast.txt taller' }),
  });
  expect(sent.ok).toBe(true);
  await connect(page);
  await page.getByRole('button', { name: /1 in hand/ }).click({ timeout: 45_000 });
  await expect(page.getByRole('heading', { name: 'In hand' })).toBeFocused();
  await expect(page.locator('fauve-golem-stage')).toBeVisible();

  const job = page.getByRole('list', { name: 'In hand' }).getByRole('listitem').first();
  await job.getByRole('button', { expanded: false }).click();
  await expect(job).toContainText('/do write_file notes/mast.txt taller');
  await job.getByRole('button', { name: 'Deny' }).click();
  // The work is over, and its card goes on below with what came out of it.
  const lately = page.getByRole('list', { name: 'Lately' });
  await expect(lately.getByRole('button', { expanded: true })).toContainText('Bug hunter');
  await expect(lately).toContainText('Answered');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('heading', { name: 'In hand' })).toBeHidden();
  await expect(page.getByRole('region', { name: 'What your agent says' })).toBeVisible();
});

test('a call stands under the golem, and follows the owner in a window elsewhere', async ({
  page,
}) => {
  await mockAudio(page);
  await page.route('**/v1/voice/warm', (route) =>
    route.fulfill({ json: { state: 'ready', progress: null, message: null } }),
  );
  await page.route('**/v1/voice/transcribe', (route) =>
    route.fulfill({ json: { text: 'Is the mast ready?' } }),
  );
  await connect(page);
  await page.getByRole('button', { name: 'Start voice call' }).click({ timeout: 45_000 });
  const words = page.getByRole('region', { name: 'What your agent says' });
  await expect(words).toContainText('Go ahead, I am listening.');
  const docked = page.locator('fauve-companion-home').getByRole('region', { name: 'Voice call' });
  await expect(docked).toContainText('Listening');
  await page
    .locator('.talk')
    .getByRole('textbox', { name: 'Message' })
    .fill('https://example.test/mast');
  await page.getByRole('button', { name: 'Add to call' }).click();
  await expect(docked).toContainText('example.test/mast');
  await page.screenshot({ path: test.info().outputPath('companion-share.png') });
  await docked.getByRole('button', { name: 'Remove from call' }).click();
  await expect(docked).not.toContainText('example.test/mast');
  await page.evaluate(() => window.dispatchEvent(new Event('phrase')));
  await expect(page.locator('body')).toHaveAttribute('data-spoken', /Is the mast ready/);
  await expect(words).toContainText('Is the mast ready?');

  await docked.getByRole('button', { name: 'Expand call' }).click();
  await expect(docked.getByRole('log')).toContainText('Is the mast ready?');
  await docked.getByRole('button', { name: 'Minimize call' }).click();
  await page
    .getByRole('navigation', { name: 'Places' })
    .getByRole('button', { name: 'Boards' })
    .click();
  await expect(docked.getByRole('button', { name: 'End call' })).toBeInViewport({ ratio: 1 });

  // The panel of the golem covers the page: the controls come above it, with the microphone.
  const floating = page.locator('fauve-voice-call').getByRole('region', { name: 'Voice call' });
  await page.getByRole('button', { name: 'Behind the scenes' }).click();
  await page.getByRole('button', { name: /memory, routines and model/ }).click();
  await floating.getByRole('button', { name: 'Mute microphone' }).click();
  await expect(floating).toContainText('Microphone off');
  await page.locator('.scrim').click({ position: { x: 20, y: 400 } });
  await expect(docked).toContainText('Microphone off');

  await page.getByRole('button', { name: 'Behind the scenes' }).click();
  await page.getByRole('button', { name: 'All agents' }).click();
  await expect(floating).toBeVisible();
  await page.getByRole('link', { name: 'Talk to Onyx' }).click();
  await expect(floating).toBeHidden();
  await page.evaluate(() => window.dispatchEvent(new Event('lose-microphone')));
  const recovery = page
    .locator('fauve-companion-home')
    .getByRole('region', { name: 'Interrupted call' });
  await expect(recovery).toContainText('Microphone disconnected');
  await expect(recovery.getByRole('button', { name: 'Call back' })).toBeInViewport({ ratio: 1 });
  await recovery.screenshot({ path: test.info().outputPath('docked-recovery.png') });
  await recovery.getByRole('button', { name: 'Call back' }).click();
  await expect(docked).toContainText('Listening');
  await docked.getByRole('button', { name: 'End call' }).click();
  await expect(recovery).toHaveCount(0);
  await expect(docked).toBeHidden();
});

test('presets keep two looks and personalities for the same companion', async ({
  page,
  request,
}) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const settings = async () =>
    (await (await request.get(gatewayUrl + '/v1/settings')).json()) as {
      companionId: string;
      companionManner: string | null;
    };
  await connect(page);
  await button('Change Onyx').click();
  const original = await settings();
  await button('Presets').click();
  const label = page.getByLabel('Preset name');
  await label.fill('Morning');
  await label.press('Enter');
  await expect(page.getByText('Saved “Morning”.')).toBeVisible();
  await button('Body').click();
  await button('Chunky').click();
  await button('Flower').click();
  await button('Light').click();
  await button('Light: Lagoon').click();
  await button('Soul').click();
  await page.getByLabel('Name', { exact: true }).fill('Jeff');
  await page.getByLabel('Manner, in your own words').fill('Speak softly.');
  await button('Presets').click();
  await label.fill('Evening');
  await button('Save preset').click();
  await expect(page.getByText('Saved “Evening”.')).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('presets.png') });
  await button('Cancel').click();
  await expect(button('Change Onyx')).toBeVisible();
  expect(await settings()).toMatchObject({
    companionId: original.companionId,
    companionManner: original.companionManner,
  });

  await page.reload();
  await page.setViewportSize({ width: 390, height: 844 });
  await button('Change Onyx').click();
  await button('Presets').click();
  await expect(page.getByRole('button', { name: /^Morning/ })).toBeVisible();
  await page.setViewportSize({ width: 375, height: 667 });
  const choices = page.locator('fauve-companion-forge .choices');
  expect(await choices.evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: /^Evening/ }).click();
  await expect(page.getByRole('heading', { name: 'Your presets' })).toBeVisible();
  await expect(button('Apply')).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: test.info().outputPath('presets-phone.png') });
  await button('Apply').click();
  await expect(button('Change Jeff')).toBeVisible();
  expect(await settings()).toMatchObject({
    companionId: original.companionId,
    companionManner: 'Speak softly.',
  });
  await button('Change Jeff').click();
  await expect(button('Flower')).toHaveAttribute('aria-pressed', 'true');
  await expect(button('Chunky')).toHaveAttribute('aria-pressed', 'true');
  await button('Presets').click();
  await page.getByRole('button', { name: /^Morning/ }).click();
  await button('Apply').click();
  await expect(button('Change Onyx')).toBeVisible();
  expect(await settings()).toMatchObject({
    companionId: original.companionId,
    companionManner: original.companionManner,
  });
});
