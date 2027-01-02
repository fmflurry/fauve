import { expect, test } from '@playwright/test';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';

test('archives a card, restores it, and shows the day in the journal', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.dot.live')).toHaveAttribute('aria-label', 'Connected');

  await page.goto('/boards');
  await page.getByLabel('New board name').fill('Archive Shop');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('button', { name: 'Create board', exact: true }).click();
  await page.getByRole('button', { name: 'Add a card', exact: true }).click();
  const newCard = page.getByRole('dialog', { name: 'New card' });
  await newCard.getByLabel('Title').fill('Old task');
  await newCard.getByLabel('Reason', { exact: true }).fill('Waiting on **design**');
  await newCard.getByRole('button', { name: 'Add card', exact: true }).click();
  await expect(newCard).toHaveCount(0);
  const card = page.getByRole('button', { name: /Old task/ });
  await card.click();

  const dialog = page.getByRole('dialog', { name: 'Old task' });
  await expect(dialog.locator('.reason strong')).toHaveText('design');
  await dialog.getByRole('combobox', { name: 'Column' }).click();
  await dialog.getByRole('option', { name: 'Blocked' }).click();
  await dialog.getByRole('textbox', { name: 'Reason', exact: true }).fill('Needs **approval**');
  await dialog.getByRole('button', { name: 'Move', exact: true }).click();
  await expect(dialog.locator('.reason strong')).toHaveText('approval');
  await dialog.getByText('History', { exact: true }).click();
  const history = dialog.getByRole('list', { name: 'History' });
  await expect(history.locator('strong')).toHaveText(['approval', 'design']);
  await expect(history.getByText('backlog → blocked')).toBeVisible();
  await dialog.locator('.reason').getByRole('button', { name: 'Edit' }).click();
  await dialog
    .getByRole('textbox', { name: 'Reason', exact: true })
    .fill('Ask **Sam**\n\n- Review');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(history.locator('strong')).toHaveText(['Sam', 'approval', 'design']);
  await expect(history.getByRole('listitem').first()).toContainText('Review');
  await dialog.getByRole('button', { name: 'Archive', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(card).toHaveCount(0);

  await page.getByRole('button', { name: 'Archive', exact: true }).click();
  await expect(page.getByText('Old task', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Open Old task, read only' }).click();
  await dialog.getByText('History', { exact: true }).click();
  await expect(history.getByText('Archived', { exact: true })).toBeVisible();
  await expect(history.locator('strong')).toHaveText(['Sam', 'approval', 'design']);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await page.getByRole('button', { name: 'Restore', exact: true }).click();

  await page.getByRole('button', { name: 'Board', exact: true }).click();
  await expect(card).toBeVisible();

  await page.getByRole('button', { name: 'Journal', exact: true }).click();
  const journal = page.getByRole('region', { name: 'Board journal' });
  const task = journal.getByRole('listitem').filter({ hasText: 'Old task' });
  await expect(task.getByText('Created', { exact: true })).toBeVisible();
});

test('searches the archive and opens an archived card read only', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.dot.live')).toHaveAttribute('aria-label', 'Connected');

  await page.goto('/boards');
  await page.getByLabel('New board name').fill('Archive Search');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('button', { name: 'Create board', exact: true }).click();
  for (const title of ['Stripe checkout', 'Café menu']) {
    await page.getByRole('button', { name: 'Add a card', exact: true }).click();
    const newCard = page.getByRole('dialog', { name: 'New card' });
    await newCard.getByLabel('Title').fill(title);
    await newCard.getByRole('button', { name: 'Add card', exact: true }).click();
    await expect(newCard).toHaveCount(0);
    await page.getByRole('button', { name: new RegExp(title) }).click();
    const dialog = page.getByRole('dialog', { name: title });
    await dialog.getByLabel('Task').fill(`The task of ${title}`);
    const saved = page.waitForResponse((response) => response.request().method() === 'PATCH');
    await dialog.getByRole('button', { name: 'Save' }).click();
    // An archived card is read only, so the task has to be saved first.
    await saved;
    await dialog.getByRole('button', { name: 'Archive', exact: true }).click();
    await expect(dialog).toHaveCount(0);
  }

  await page.getByRole('button', { name: 'Archive', exact: true }).click();
  const search = page.getByLabel('Search archived cards');
  await search.fill('cafe');
  await expect(page.getByText('1 of 2 archived cards')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open Stripe checkout, read only' })).toHaveCount(
    0,
  );
  await search.press('Escape');
  await expect(page.getByText('2 archived cards', { exact: true })).toBeVisible();

  const row = page.getByRole('button', { name: 'Open Stripe checkout, read only' });
  await row.click();
  const dialog = page.getByRole('dialog', { name: 'Stripe checkout' });
  await expect(dialog.getByText('The task of Stripe checkout')).toBeVisible();
  await expect(dialog.locator('input, textarea, [role="combobox"]')).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Restore' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(row).toBeFocused();
});

test('opens a board card in a centered dialog that keeps unsaved changes', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.dot.live')).toHaveAttribute('aria-label', 'Connected');

  await page.goto('/boards');
  await page.getByLabel('New board name').fill('Shop');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('button', { name: 'Create board', exact: true }).click();
  await page.getByRole('button', { name: 'Add a card', exact: true }).click();
  const newCard = page.getByRole('dialog', { name: 'New card' });
  await newCard.getByLabel('Title').fill('Checkout page');
  await newCard.getByRole('button', { name: 'Add card', exact: true }).click();
  await expect(newCard).toHaveCount(0);
  const card = page.getByRole('button', { name: /Checkout page/ });
  await card.click();

  const dialog = page.getByRole('dialog', { name: 'Checkout page' });
  await expect(dialog).toBeVisible();
  const box = await dialog.boundingBox();
  if (box === null) {
    throw new Error('the dialog has no box');
  }
  expect(box.width).toBeGreaterThan(1350);
  expect(Math.abs(box.x + box.width / 2 - 720)).toBeLessThan(2);

  await dialog.getByLabel('Task').fill('Build the checkout page, with a test that pays.');
  await expect(dialog.getByText('Unsaved changes')).toBeVisible();
  await page.mouse.click(20, 20);
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Shift+Tab');
  expect(await dialog.evaluate((element) => element.contains(document.activeElement))).toBe(true);

  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.getByText('Unsaved changes')).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('card-dialog.png') });

  await dialog.locator('.meta').click();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(card).toBeFocused();

  await card.click();
  const before = await dialog.boundingBox();
  await dialog.getByRole('button', { name: 'Delete…' }).click();
  await expect(page.getByRole('alertdialog')).toBeVisible();
  expect(await dialog.boundingBox()).toEqual(before);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await expect(dialog).toBeVisible();

  await page.mouse.click(20, 20);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('closes a card with one back after a reload that found one open', async ({
  page,
  request,
}) => {
  const post = async (path: string, data: unknown) => {
    const response = await request.post(`${gatewayUrl}${path}`, { data });
    expect(response.ok(), `${path} ${response.status()}`).toBe(true);
    return (await response.json()) as { id: string };
  };
  const board = await post('/v1/boards', { name: 'Back after a reload' });
  await post(`/v1/boards/${board.id}/cards`, { title: 'Read me twice' });
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.dot.live')).toHaveAttribute('aria-label', 'Connected');

  await page.goto(`/boards/${board.id}`);
  const card = page.getByRole('button', { name: /Read me twice/ });
  const dialog = page.getByRole('dialog', { name: 'Read me twice' });
  await card.click();
  await expect(dialog).toBeVisible();
  await page.reload();
  await card.click();
  await expect(dialog).toBeVisible();

  await page.goBack();
  await expect(dialog).toHaveCount(0);
  await expect(card).toBeVisible();
});

test('offers a card and a board their quick actions on a right click', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.dot.live')).toHaveAttribute('aria-label', 'Connected');

  await page.goto('/boards');
  await page.getByLabel('New board name').fill('Menu board');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('button', { name: 'Create board', exact: true }).click();
  await page.getByRole('button', { name: 'Add a card', exact: true }).click();
  const newCard = page.getByRole('dialog', { name: 'New card' });
  await newCard.getByLabel('Title').fill('Receipt email');
  await newCard.getByRole('button', { name: 'Add card', exact: true }).click();
  await expect(newCard).toHaveCount(0);
  const card = page.getByRole('button', { name: /Receipt email/ });
  const menu = page.getByRole('menu', { name: 'Context menu' });

  await card.click({ button: 'right' });
  await expect(menu.getByRole('menuitem')).toHaveText([
    'Open',
    'Tags…',
    'Move to Blocked',
    'Move to To do',
    'Move to Review',
    'Move to Done',
    'Move to Failed',
    'Delete…',
  ]);
  await page.screenshot({ path: testInfo.outputPath('card-menu.png') });
  await menu.getByRole('menuitem', { name: 'Move to To do' }).click();
  await expect(
    page.getByRole('region', { name: 'To do' }).getByRole('button', { name: /Receipt email/ }),
  ).toBeVisible();

  await card.focus();
  await card.click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'Delete…' }).click();
  const confirm = page.getByRole('alertdialog');
  await expect(confirm).toContainText('Delete Receipt email?');
  await page.keyboard.press('Escape');
  await expect(confirm).toHaveCount(0);
  await expect(card).toBeFocused();

  await card.click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'Delete…' }).click();
  await confirm.getByRole('button', { name: 'Delete card' }).click();
  await expect(card).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Add a card', exact: true })).toBeFocused();

  const entry = page.getByRole('link', { name: /Menu board/ });
  await entry.click({ button: 'right' });
  await expect(menu.getByRole('menuitem')).toHaveText(['Edit board', 'Delete board…']);
  await page.screenshot({ path: testInfo.outputPath('board-menu.png') });
  await menu.getByRole('menuitem', { name: 'Delete board…' }).click();
  await confirm.getByRole('button', { name: 'Delete board' }).click();
  await expect(entry).toHaveCount(0);
  await expect(page).toHaveURL(/\/boards$/);
});

test('archives a done card from its menu, and every done card from the Done heading', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.dot.live')).toHaveAttribute('aria-label', 'Connected');

  await page.goto('/boards');
  await page.getByLabel('New board name').fill('Quick archive');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('button', { name: 'Create board', exact: true }).click();
  const menu = page.getByRole('menu', { name: 'Context menu' });
  const done = page.getByRole('region', { name: 'Done' });
  for (const title of ['Invoice', 'Receipt', 'Refund']) {
    await page.getByRole('button', { name: 'Add a card', exact: true }).click();
    const newCard = page.getByRole('dialog', { name: 'New card' });
    await newCard.getByLabel('Title').fill(title);
    await newCard.getByRole('button', { name: 'Add card', exact: true }).click();
    await expect(newCard).toHaveCount(0);
    const card = page.getByRole('button', { name: new RegExp(title) });
    await card.click({ button: 'right' });
    await menu.getByRole('menuitem', { name: 'Move to Done' }).click();
    await expect(done.getByRole('button', { name: new RegExp(title) })).toBeVisible();
  }

  const invoice = done.getByRole('button', { name: /Invoice/ });
  await invoice.focus();
  await invoice.click({ button: 'right' });
  await expect(menu.getByRole('menuitem', { name: 'Archive', exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('card-archive-menu.png') });
  await menu.getByRole('menuitem', { name: 'Archive', exact: true }).click();
  await expect(invoice).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Add a card', exact: true })).toBeFocused();

  const heading = done.locator('h3');
  await heading.focus();
  // Chromium on macOS only emits contextmenu for the dedicated menu key.
  await page.keyboard.press(process.platform === 'darwin' ? 'ContextMenu' : 'Shift+F10');
  await expect(menu.getByRole('menuitem')).toHaveText(['Archive all']);
  await expect(menu.getByRole('menuitem', { name: 'Archive all' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(heading).toBeFocused();

  await heading.click({ button: 'right' });
  await expect(menu).toBeVisible();
  await page.mouse.click(5, 880);
  await expect(menu).toHaveCount(0);

  await heading.click({ button: 'right' });
  await page.screenshot({ path: testInfo.outputPath('column-archive-menu.png') });
  await menu.getByRole('menuitem', { name: 'Archive all' }).click();
  await expect(done.getByRole('button')).toHaveCount(0);

  await page.getByRole('button', { name: 'Archive', exact: true }).click();
  const archive = page.getByRole('region', { name: 'Archived cards' });
  for (const title of ['Invoice', 'Receipt', 'Refund']) {
    await expect(archive.getByText(title, { exact: true })).toBeVisible();
  }
});

test("gives a new card the board's default golem, picked in Edit board", async ({
  page,
  request,
}) => {
  const golem = `Default ${Date.now().toString(36)}`;
  const created = await request.post(`${gatewayUrl}/v1/bots`, { data: { name: golem } });
  expect(created.status()).toBe(201);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.dot.live')).toHaveAttribute('aria-label', 'Connected');

  await page.goto('/boards');
  await page.getByLabel('New board name').fill('Defaults');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('button', { name: 'Create board', exact: true }).click();
  await page.getByRole('button', { name: 'Edit board', exact: true }).click();
  const field = page.getByRole('combobox', { name: 'Default agent' });
  await field.click();
  await field.fill(golem);
  await page.getByRole('option', { name: golem }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  // The form closes once the board is saved, and a card opened before that has the old default.
  await expect(field).toHaveCount(0);

  await page.getByRole('button', { name: 'Add a card', exact: true }).click();
  const newCard = page.getByRole('dialog', { name: 'New card' });
  await newCard.getByLabel('Title').fill('Write the release notes');
  await newCard.getByRole('button', { name: 'Add card', exact: true }).click();
  await page.getByRole('button', { name: /Write the release notes/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Write the release notes' });
  await expect(dialog.getByRole('combobox', { name: 'Agent' })).toHaveValue(golem);
});

test('links a work item, edits the URL and clears it across reloads', async ({
  page,
}, testInfo) => {
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.dot.live')).toHaveAttribute('aria-label', 'Connected');
  await page.goto('/boards');
  await page.getByLabel('New board name').fill('Work items');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('button', { name: 'Create board', exact: true }).click();
  await page.getByRole('button', { name: 'Edit board', exact: true }).click();
  const project = page.getByLabel('Azure DevOps project URL');
  await project.fill('https://dev.azure.com/org/project/_workitems/edit/77');
  await expect(project).toHaveValue('https://dev.azure.com/org/project');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  // The form closes once the board is saved. A reload before that drops the request.
  await expect(project).toHaveCount(0);
  await page.reload();
  await page.getByRole('button', { name: 'Edit board', exact: true }).click();
  await expect(project).toHaveValue('https://dev.azure.com/org/project');
  await page.getByRole('button', { name: 'Edit board', exact: true }).click();
  await page.getByRole('button', { name: 'Add a card', exact: true }).click();
  const dialog = page.getByRole('dialog');
  const url = 'https://dev.azure.com/org/project/_workitems/edit/142';
  await dialog.getByLabel('Title').fill('Payment flow');
  await dialog.getByLabel('Task').fill('See ' + url);
  const field = dialog.getByLabel('Work item URL');
  await expect(field).toHaveValue(url);
  await dialog.getByRole('button', { name: 'Add card', exact: true }).click();
  const tile = page.getByRole('button', { name: /Payment flow/ });
  await expect(tile).toContainText('Work item #142');
  await tile.click();
  await dialog.screenshot({ path: testInfo.outputPath('work-item.png') });
  const save = dialog.getByRole('button', { name: 'Save', exact: true });
  await field.fill(url + '3');
  await save.click();
  await expect(tile).toContainText('Work item #1423');
  await page.reload();
  await tile.click();
  await expect(dialog.getByRole('link', { name: /Open work item/i })).toHaveAttribute(
    'href',
    url + '3',
  );
  await field.clear();
  await save.click();
  await expect(tile).not.toContainText('Work item');
  await page.reload();
  await tile.click();
  await expect(field).toHaveValue('');
});

test('asks for attention on a board without a project and accepts an owner decision', async ({
  page,
}, testInfo) => {
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.dot.live')).toHaveAttribute('aria-label', 'Connected');
  await page.goto('/boards');
  await page.getByLabel('New board name').fill('Retail');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('button', { name: 'Create board', exact: true }).click();
  await page.getByRole('button', { name: 'Add a card', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Title').fill('Checkout');
  await dialog.getByRole('button', { name: 'Add card', exact: true }).click();
  const tile = page.getByRole('button', { name: /Checkout/ });
  await expect(tile).toContainText('Decision needed');
  await tile.click();
  await expect(dialog.getByRole('alert')).toContainText('Which Azure DevOps project');
  await dialog.screenshot({ path: testInfo.outputPath('decision.png') });
  await dialog
    .getByLabel('Work item URL')
    .fill('https://dev.azure.com/org/proj/_workitems/edit/12');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(tile).toContainText('Work item #12');
  await expect(tile).not.toContainText('Decision needed');
});

test('previews an online desktop and rejects an offline shortcut in the board wizard', async ({
  page,
}, testInfo) => {
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.dot.live')).toHaveAttribute('aria-label', 'Connected');
  await page.route('**/v1/coder', (route) =>
    route.fulfill({
      json: {
        revision: '1',
        self: 'gateway',
        harness: true,
        useHarness: false,
        machines: [
          {
            id: 'paired',
            name: 'MacBook',
            location: 'client',
            online: true,
            boardReady: true,
            agents: [
              {
                id: 'claude',
                label: 'Claude Code',
                state: 'ready',
                models: [{ id: 'opus', label: 'Opus' }],
              },
            ],
          },
        ],
        targets: ['paired', 'offline'].map((machineId, i) => ({
          machineId,
          id: machineId,
          directory: '/projects/shop',
          project: 'Shop',
          binding: String(i).repeat(64),
          agent: 'claude',
          available: !i,
          busy: false,
          managed: false,
        })),
      },
    }),
  );
  await page.goto('/boards');
  await page.getByLabel('New board name').fill('Shop wizard');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.route('**/v1/coder/efforts?*', (route) => route.fulfill({ json: ['low', 'high'] }));
  const dialog = page.getByRole('dialog', { name: 'Coder sessions' });
  await dialog.getByLabel('Use a default coding destination').check();
  const create = dialog.getByRole('button', { name: 'Create board' });
  await expect(create).toBeDisabled();
  await expect(dialog.locator('option[value="offline"]')).toHaveJSProperty('disabled', true);
  await dialog.getByLabel('Project destination').selectOption('paired');
  await dialog.getByLabel('Worker model').selectOption('opus');
  await dialog.getByRole('combobox', { name: 'Reasoning effort' }).selectOption('high');
  await dialog.getByLabel('Ship every card').check();
  await expect(dialog.getByLabel('Instructions').locator('option:checked')).toHaveText(
    'Harness Manifesto',
  );
  await dialog.getByLabel('Auto-run waves').check();
  await expect(dialog).toContainText('/code [paired] --model opus --effort high --harness');
  await expect(create).toBeEnabled();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(dialog.getByText('MacBook · client · Claude Code')).toBeVisible();
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await dialog.screenshot({ path: testInfo.outputPath('coder-mobile.png') });
  await create.click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
});
