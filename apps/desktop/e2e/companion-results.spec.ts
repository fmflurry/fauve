import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';

test.use({ storageState: { cookies: [], origins: [] }, reducedMotion: 'reduce' });

async function createBot(request: APIRequestContext, name: string): Promise<string> {
  const response = await request.post(`${gatewayUrl}/v1/bots`, { data: { name } });
  await expect(response).toBeOK();
  const id: unknown = (await response.json()).id;
  if (typeof id !== 'string' || !id) throw new Error('Missing agent ID');
  return id;
}

async function openBrief(page: Page, request: APIRequestContext) {
  const companionId = await createBot(request, `Jeff ${randomUUID().slice(0, 8)}`);
  await page.route('**/v1/settings', async (route) => {
    const response = await route.fetch();
    const settings = await response.json();
    await route.fulfill({
      json: { ...settings, companionId, preferredName: 'Alexandria Cameron' },
    });
  });
  const sound = {
    id: randomUUID(),
    token: 'b'.repeat(32),
    name: 'briefing.mp3',
    kind: 'file',
    size: 156000,
  };
  const morning = {
    id: randomUUID(),
    routineId: randomUUID(),
    botId: randomUUID(),
    name: 'Morning brief',
    golem: 'Chef des Golems',
    finishedAt: new Date().toISOString(),
    output:
      'Your first meeting is at **10 am**. The design review moved to Friday.\n\n## Today\n\n' +
      '- 10 am · Weekly planning\n- 2 pm · Product demo\n\n' +
      'Your next agenda item.\n\n'.repeat(15) +
      'End of brief.',
    attachments: [sound],
  };
  const other = {
    ...morning,
    id: randomUUID(),
    routineId: randomUUID(),
    name: 'Inbox watch',
    golem: 'Postman',
    finishedAt: new Date().toISOString(),
    output: 'You have three new messages.',
    attachments: [],
  };
  let results = [other, morning];
  const read: typeof results = [];
  await page.route('**/v1/companion/results', (route) =>
    route.fulfill({ json: { results, read } }),
  );
  await page.route('**/v1/companion/results/*/read', (route) => {
    const request = route.request();
    expect(request.method()).toBe('PUT');
    const found = results.find((result) => request.url().endsWith('/' + result.id + '/read'));
    if (!found) return route.fulfill({ status: 404 });
    read.unshift(found);
    results = results.filter((item) => item !== found);
    return route.fulfill({ json: { results, read } });
  });
  await page.route(`**/v1/attachments/${sound.id}?*`, (route) =>
    route.fulfill({
      path: path.join(__dirname, 'fixtures', 'briefing.mp3'),
      contentType: 'audio/mpeg',
    }),
  );
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();

  const card = page.getByRole('article', { name: 'Routine result' });
  await expect(card).toContainText('Chef des Golems');
  await expect(card.locator('.time')).toHaveText('0:00 / 1:18');
  const play = card.getByRole('button', { name: 'Play briefing.mp3' });
  await expect(play).toBeInViewport({ ratio: 1 });
  const full = card.getByRole('button', { name: 'Read full screen' });
  const reader = page.getByRole('dialog', { name: morning.name });
  const report = card.getByRole('region', { name: 'Morning brief' });
  const hide = card.getByRole('button', { name: 'Hide routine updates' });
  const show = page.getByRole('button', { name: 'Show 2 routine updates' });
  const updateResults = async (next: typeof results) => {
    results = next;
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  };
  return { card, play, full, reader, report, hide, show, morning, other, read, updateResults };
}

test.describe('phone home', () => {
  test.use({ viewport: { width: 430, height: 932 }, hasTouch: true, isMobile: true });

  test('a long reply and the brief share the space above the editor', async ({ page, request }) => {
    const { card } = await openBrief(page, request);
    const editor = page.getByRole('textbox', { name: 'Message', exact: true });
    const composer = page.locator('.talk .composer');
    const dock = page.getByRole('navigation', { name: 'Places' });
    await expect(page.getByRole('group', { name: 'Ideas to start from' })).toHaveCount(0);

    const question = 'Please review the changes before the next meeting. '.repeat(6).trim();
    await editor.fill(question);
    await page.getByRole('button', { name: 'Send', exact: true }).tap();
    await editor.blur();
    const reply = page.locator('.words .reply');
    await expect(reply).toContainText(question);
    await expect(reply).toBeInViewport({ ratio: 1 });
    await expect(card).toBeInViewport({ ratio: 0.99 });

    await page.setViewportSize({ width: 320, height: 568 });
    await expect(card).not.toBeInViewport({ ratio: 0.99 });
    await expect(composer).toBeInViewport({ ratio: 1 });
    const box = (await composer.boundingBox())!;
    const gap = (await dock.boundingBox())!.y - (box.y + box.height);
    expect(gap).toBeGreaterThan(0);
    expect(gap).toBeLessThan(20);

    const updates = page.locator('.updates');
    await expect(updates).toHaveCSS('overflow-y', 'auto');
    await card.scrollIntoViewIfNeeded();
    await expect(card).toBeInViewport({ ratio: 0.99 });
    expect(await updates.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    expect(await composer.boundingBox()).toEqual(box);
    await updates.evaluate((element) => element.scrollTo(0, 0));
    await expect(reply).toBeInViewport();
    expect(await composer.boundingBox()).toEqual(box);

    // Keep enough room for the agent while the keyboard shares the screen with a long reply.
    await page.setViewportSize({ width: 390, height: 844 });
    await editor.tap();
    await page.evaluate(() => {
      const viewport = window.visualViewport!;
      Object.defineProperty(viewport, 'height', { configurable: true, value: 430 });
      viewport.dispatchEvent(new Event('resize'));
    });
    await expect(page.locator('fauve-companion-home')).toHaveCSS('height', '430px');
    expect((await page.locator('.room').boundingBox())!.height).toBeGreaterThan(100);
    await expect(updates).toBeVisible();
    const typing = (await composer.boundingBox())!;
    expect(typing.y + typing.height).toBeLessThanOrEqual(430);
  });

  test('an update prompt leaves the agent clear of the brief', async ({ page, request }) => {
    await openBrief(page, request);
    await page.route('**/health', (route) =>
      route.fulfill({ json: { ok: true, version: '0.158.0' } }),
    );
    const height = 568;
    await page.setViewportSize({ width: 320, height });
    await page.reload();
    await expect(page.getByRole('button', { name: 'Later' })).toBeInViewport();
    await expect(page.getByRole('article', { name: 'Routine result' })).toBeVisible();
    // standIn draws the agent at a minimum of 18% of the viewport height.
    await expect
      .poll(() => page.locator('.room').evaluate((element) => element.clientHeight))
      .toBeGreaterThanOrEqual(Math.floor(height * 0.18));
    await expect(page.getByRole('textbox', { name: 'Message' })).toBeInViewport({ ratio: 1 });
  });
});

test('the morning brief keeps its playback and scroll position across readers', async ({
  page,
  request,
  isMobile,
}, testInfo) => {
  const { card, play, full, reader, report, hide, show } = await openBrief(page, request);
  const flat = page.locator('fauve-golem-stage .flat');
  if (await flat.count()) {
    await expect
      .poll(async () => {
        const golem = await flat.boundingBox();
        const words = await page
          .getByRole('region', { name: 'What your agent says' })
          .boundingBox();
        return golem && words && golem.y + golem.height <= words.y;
      })
      .toBe(true);
  }
  await page.locator('fauve-golem-stage canvas.lit, fauve-golem-stage .flat').first().waitFor();
  await page.screenshot({ path: testInfo.outputPath('home.png'), scale: 'css' });
  if (isMobile) await play.tap();
  else await play.click();
  const elapsed = () =>
    card.locator('audio').evaluate((audio) => (audio as HTMLAudioElement).currentTime);
  await expect.poll(elapsed).toBeGreaterThan(0.2);
  if (isMobile) await full.tap();
  else await full.click();
  await expect(reader).toBeVisible();
  await expect(reader.locator('strong')).toHaveText('10 am');
  await expect(reader.locator('audio')).toHaveCount(0);
  expect(await reader.boundingBox()).toMatchObject({ x: 0, y: 0, ...page.viewportSize() });
  await page.screenshot({ path: testInfo.outputPath('full-screen.png'), scale: 'css' });
  await reader.getByText('End of brief.').scrollIntoViewIfNeeded();
  await expect(reader.getByText('End of brief.')).toBeInViewport();
  const exit = reader.getByRole('button', { name: 'Exit full screen' });
  await expect(exit).toBeInViewport({ ratio: 1 });
  await exit.click();
  await expect(reader).toBeHidden();
  await expect(card.getByRole('button', { name: 'Pause briefing.mp3' })).toBeVisible();
  await card.getByRole('button', { name: /Morning brief.*Read/ }).click();
  await expect(report.locator('strong')).toHaveText('10 am');
  await expect(report).toContainText('End of brief.');
  await expect(card.getByRole('button', { name: 'Pause briefing.mp3' })).toBeVisible();
  expect(await elapsed()).toBeGreaterThan(0.2);
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeInViewport();
  expect(await card.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  await expect(page.getByRole('region', { name: 'What your agent says' })).toBeHidden();
  await expect(card.getByRole('button', { name: /Morning brief.*Less/ })).toBeInViewport({
    ratio: 1,
  });
  await expect(report).toBeInViewport({ ratio: 0.99 });
  await expect(card.getByRole('button', { name: /^Reply to Jeff/ })).toBeInViewport({ ratio: 1 });
  await expect
    .poll(() => page.locator('.recap').evaluate((el) => el.scrollHeight - el.clientHeight))
    .toBeLessThanOrEqual(1);
  await page.screenshot({ path: testInfo.outputPath('reading.png'), scale: 'css' });
  await report.evaluate((element) => element.scrollTo(0, 100));
  await expect.poll(() => report.evaluate((element) => element.scrollTop)).toBe(100);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await full.click();
  await expect(reader).toBeVisible();
  await expect.poll(() => reader.evaluate((node) => node.getAnimations().length)).toBe(0);
  if (isMobile) await page.goBack();
  else await page.keyboard.press('Escape');
  await expect(reader).toBeHidden();
  await expect.poll(() => report.evaluate((element) => element.scrollTop)).toBe(100);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  if (isMobile) await hide.tap();
  else await hide.click();
  await expect(card).toBeHidden();
  await expect(show).toBeFocused();
  await expect(page.getByRole('region', { name: 'What your agent says' })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('folded.png'), scale: 'css' });
  await show.click();
  await expect(report).toBeVisible();
  await expect(play).toBeVisible();
  expect(await elapsed()).toBeGreaterThan(0.2);
});

test('the companion remembers folded updates after reload and fits a short phone', async ({
  page,
  request,
  isMobile,
}, testInfo) => {
  const { card, play, report, hide, show, morning, other, updateResults } = await openBrief(
    page,
    request,
  );
  await card.getByRole('button', { name: /Morning brief.*Read/ }).click();
  await expect(report).toBeVisible();
  await card.getByRole('button', { name: 'All 2 routine results' }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /Inbox watch/ })
    .waitFor();
  await page.screenshot({ path: testInfo.outputPath('other-results.png'), scale: 'css' });
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /Inbox watch/ })
    .click();
  await expect(card).toContainText(other.output);
  await expect(card.getByRole('region', { name: other.name })).toBeVisible();
  await expect(card.locator('audio')).toHaveCount(0);
  await hide.click();
  await show.click();
  await expect(card.getByRole('region', { name: other.name })).toBeVisible();
  await hide.click();
  await expect(show).toBeVisible();
  await page.reload();
  await expect(show).toBeVisible();
  await expect(card).toBeHidden();
  await show.click();
  await expect(play).toBeVisible();
  if (isMobile) {
    await page.setViewportSize({ width: 320, height: 568 });
    await updateResults([morning]);
    await expect(play).toBeInViewport({ ratio: 1 });
    await expect(card.locator('.all')).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('small.png'), scale: 'css' });
    await expect
      .poll(() => page.locator('.recap').evaluate((el) => el.scrollHeight - el.clientHeight))
      .toBeLessThanOrEqual(1);
    await hide.tap();
    await page.getByRole('button', { name: 'Show 1 routine update', exact: true }).tap();
    await expect(play).toBeInViewport({ ratio: 1 });
    await expect(card.getByRole('button', { name: 'Mark as read' })).toBeInViewport({ ratio: 1 });
    await page.setViewportSize({ width: 390, height: 844 });
  }
  await updateResults([other, morning]);
  await expect(card.getByRole('button', { name: 'All 2 routine results' })).toBeVisible();
});

test('read reports reopen from history after reload', async ({ page, request }, testInfo) => {
  const { card, play, full, reader, report, hide, other, read } = await openBrief(page, request);
  await full.click();
  await reader.getByRole('button', { name: 'Mark as read' }).click();
  await expect(reader).toBeHidden();
  await expect(card).toContainText(other.output);
  await card.getByRole('button', { name: '1 new routine result and read updates' }).click();
  const list = page.getByRole('dialog', { name: 'Routine results' });
  await expect(list.getByRole('button', { name: /Morning brief/ })).toHaveCount(0);
  await list.getByRole('button', { name: 'Read 1' }).click();
  await expect(list.getByRole('button', { name: /Morning brief/ })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('read.png'), scale: 'css' });
  await list.getByRole('button', { name: 'Close' }).click();
  await card.getByRole('button', { name: 'Mark as read' }).click();
  const menu = page.getByRole('button', { name: 'Behind the scenes' });
  const history = page.getByRole('button', { name: 'View read updates' });
  await expect(card).toHaveCount(0);
  await expect(history).toBeHidden();
  await menu.click();
  await expect(history).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('caught-up.png'), scale: 'css' });
  await page.reload();
  await expect(card).toBeHidden();
  await menu.click();
  await history.click();
  await list.getByRole('button', { name: /Morning brief/ }).click();
  await expect(play).toBeVisible();
  await expect(report).toBeVisible();
  await expect(card.getByRole('button', { name: 'Mark as read' })).toHaveCount(0);
  await hide.click();
  await menu.click();
  await expect(history).toBeVisible();
  read.length = 0;
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(history).toHaveCount(0);
  await expect(card).toHaveCount(0);
});

async function openReports(page: Page, request: APIRequestContext) {
  const companionId = await createBot(request, `Updates ${randomUUID().slice(0, 8)}`);
  await page.route('**/v1/settings', async (route) => {
    const settings = await (await route.fetch()).json();
    await route.fulfill({
      json: { ...settings, companionId, preferredName: 'Camille' },
    });
  });
  const reports = ['Mail', 'Weather', 'Markets'].map((name) => ({
    name,
    id: randomUUID(),
    routineId: randomUUID(),
    botId: companionId,
    golem: 'Jeff',
    finishedAt: new Date().toISOString(),
    output: name + ' summary',
    attachments: [],
  }));
  const read = new Set<string>();
  const inbox = () => ({
    results: reports.filter((item) => !read.has(item.id)),
    read: reports.filter((item) => read.has(item.id)),
  });
  await page.route('**/v1/companion/results', (route) => route.fulfill({ json: inbox() }));
  const network = { offline: false };
  await page.route('**/v1/companion/results/read', (route) => {
    expect(route.request().method()).toBe('PUT');
    if (network.offline) return route.fulfill({ status: 503 });
    const body = route.request().postDataJSON() as { ids: string[]; read: boolean };
    for (const id of body.ids) {
      if (body.read) read.add(id);
      else read.delete(id);
    }
    return route.fulfill({ json: inbox() });
  });
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await page.getByRole('button', { name: 'All 3 routine results' }).click();
  const list = page.getByRole('dialog', { name: 'Routine results' });
  const button = (name: string) => list.getByRole('button', { name, exact: true });
  const mail = list.getByRole('button', { name: /Mail/ });
  return { list, button, mail, reports, network };
}

test('moves one report in both directions with gestures and context clicks', async ({
  page,
  request,
  isMobile,
}) => {
  const { button, mail } = await openReports(page, request);
  const touch = async (type: string, x: number, y = 50) =>
    mail.dispatchEvent(type, {
      pointerType: 'touch',
      isPrimary: true,
      pointerId: 7,
      clientX: x,
      clientY: y,
    });
  const swipe = async (dx: number, dy = 0) => {
    await touch('pointerdown', 150);
    await touch('pointermove', 150 + dx, 50 + dy);
    await touch('pointerup', 150 + dx, 50 + dy);
  };
  await swipe(-100);
  await swipe(20, 90);
  await swipe(22);
  await touch('pointerdown', 150);
  await touch('pointercancel', 150);
  await expect(button('New 3')).toBeVisible();
  await swipe(100);
  await button('Read 1').click();
  await swipe(-100);
  await button('New 3').click();
  if (isMobile) {
    await touch('pointerdown', 150);
    await expect(mail).toHaveCount(0);
  } else {
    await mail.click({ button: 'right' });
  }
  await button('Read 1').click();
  await mail.click({ button: 'right' });
  await button('New 3').click();
  await expect(button('New 3')).toBeVisible();
  await expect(button('Read 0')).toBeVisible();
});

test('retries selected reports and updates all reports in a scrolling list', async ({
  page,
  request,
}, testInfo) => {
  const { list, button, mail, reports, network } = await openReports(page, request);
  await button('Select').click();
  await mail.click();
  await list.getByRole('button', { name: /Weather/ }).click();
  await page.screenshot({ path: testInfo.outputPath('selection.png'), scale: 'css' });
  network.offline = true;
  await button('Mark 2 as read').click();
  await expect(list.getByRole('alert')).toBeVisible();
  network.offline = false;
  await button('Mark 2 as read').click();
  await expect(button('New 1')).toBeVisible();
  await expect(list.getByText('Markets', { exact: true })).toBeVisible();
  await button('Mark all as read').click();
  await expect(button('Mark all as read')).toBeDisabled();
  await button('Read 3').click();
  await button('Mark all as unread').click();
  await expect(button('New 3')).toBeVisible();
  await expect(button('Read 0')).toBeVisible();

  await button('New 3').click();
  for (let i = 4; i <= 24; i++) {
    reports.push({
      ...reports[0]!,
      id: randomUUID(),
      routineId: randomUUID(),
      name: 'Report ' + i,
    });
  }
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  const last = list.getByRole('button', { name: /Report 24/ });
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport({ ratio: 0.99 });
  await expect(last.locator('small')).toBeInViewport();
  await expect(button('Mark all as read')).toBeInViewport();
  await button('Mark all as read').click();
  await expect(button('Read 24')).toBeVisible();
});

test('Inbox Watch keeps interactive answers in both readers and sends to the reporting golem', async ({
  page,
  request,
}, testInfo) => {
  const suffix = `${testInfo.project.name} ${testInfo.retry}`;
  const companionId = await createBot(request, `Companion ${suffix}`);
  const botId = await createBot(request, `Postman ${suffix}`);
  await page.route('**/v1/settings', async (route) => {
    const settings = await (await route.fetch()).json();
    await route.fulfill({ json: { ...settings, companionId, preferredName: 'Camille' } });
  });
  const spec = {
    state: { note: '' },
    ui: [
      {
        type: 'mail',
        subject: 'Your order is ready',
        from: 'Corner shop',
        webUrl: 'https://mail.example.com/order',
        messageId: '<order@example.com>',
        label: 'Open email',
      },
      { type: 'input', label: 'Note', bind: 'note' },
      { type: 'button', label: 'Reply to Postman', action: { send: 'Order update: {note}' } },
    ],
  };
  const item = {
    id: randomUUID(),
    routineId: randomUUID(),
    botId,
    name: 'Inbox Watch',
    golem: 'Postman',
    finishedAt: new Date().toISOString(),
    output: [
      '**One** new message.',
      '```fauve-ui',
      JSON.stringify(spec),
      '```',
      'End of report.',
    ].join('\n'),
    attachments: [],
  };
  const image = {
    id: randomUUID(),
    kind: 'image',
    name: 'receipt.png',
    size: 1024,
    token: 'a'.repeat(32),
  };
  const receipt = {
    ...item,
    id: randomUUID(),
    name: 'Receipt',
    output: [
      'Here is your receipt.',
      '```fauve-ui',
      JSON.stringify({
        ui: [
          { type: 'image', attachment: 'files/receipt.png', alt: 'Order receipt' },
          { type: 'input', label: 'Note', bind: 'note' },
        ],
      }),
      '```',
    ].join('\n'),
    attachments: [image],
  };
  await page.route(`**/v1/attachments/${image.id}?*`, (route) =>
    route.fulfill({
      path: path.join(__dirname, '../public/icon-192.png'),
      contentType: 'image/png',
    }),
  );
  await page.route('**/v1/companion/results', (route) =>
    route.fulfill({ json: { results: [item], read: [receipt] } }),
  );
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();

  const card = page.getByRole('article', { name: 'Routine result' });
  const full = card.getByRole('button', { name: 'Read full screen' });
  await full.click();
  const reader = page.getByRole('dialog', { name: item.name });
  await expect(reader.locator('strong')).toHaveText('One');
  await page.screenshot({ path: testInfo.outputPath('inbox.png'), scale: 'css' });
  await expect(reader.getByText('Open email')).toBeEnabled();
  await expect(reader).toContainText('End of report.');
  await expect(reader).not.toContainText('[Interactive:');
  await expect(reader).not.toContainText('fauve-ui');
  await reader.getByRole('textbox', { name: 'Note' }).fill('Collected');
  await reader.getByRole('button', { name: 'Exit full screen' }).click();
  await expect(card).not.toContainText('[Interactive:');
  await card.getByRole('button', { name: /Inbox Watch.*Read/ }).click();
  const report = card.getByRole('region', { name: item.name });
  await expect(report.getByText('Open email')).toBeEnabled();
  await expect(report.getByRole('textbox', { name: 'Note' })).toHaveValue('Collected');
  await full.click();
  await reader.getByRole('textbox', { name: 'Note' }).fill('Delivered');
  const sent = page.waitForRequest(
    (call) => call.method() === 'POST' && /\/v1\/bots\/[^/]+\/messages$/.test(call.url()),
  );
  await reader.getByRole('button', { name: 'Reply to Postman' }).click();
  const reply = await sent;
  expect(reply.url()).toBe(`${gatewayUrl}/v1/bots/${botId}/messages`);
  expect(reply.postDataJSON()).toMatchObject({ content: 'Order update: Delivered' });
  await reader.getByRole('button', { name: 'Exit full screen' }).click();
  await expect(report.getByRole('textbox', { name: 'Note' })).toHaveValue('Delivered');

  await card.getByRole('button', { name: '1 new routine result and read updates' }).click();
  const list = page.getByRole('dialog', { name: 'Routine results' });
  await list.getByRole('button', { name: 'Read 1' }).click();
  await expect(list).not.toContainText('[Interactive:');
  await list.getByRole('button', { name: /Receipt/ }).click();
  const archived = card.getByRole('region', { name: receipt.name });
  await expect(archived.getByRole('textbox', { name: 'Note' })).toHaveValue('');
  await expect(archived.getByRole('button', { name: 'Open Order receipt' })).toBeVisible();
  await expect(archived.locator('fauve-message-attachments')).toHaveCount(0);
  await full.click();
  const previous = page.getByRole('dialog', { name: receipt.name });
  await expect(previous.getByAltText('Order receipt')).toHaveAttribute('src', /^blob:/);
  await expect(previous.getByRole('button', { name: 'Mark as read' })).toHaveCount(0);
});

test('replies to a routine in the main mascot conversation and restores its draft', async ({
  page,
  request,
  isMobile,
}, testInfo) => {
  const companionId = await createBot(request, 'Jeff');
  const botId = await createBot(request, 'Reviewer');
  const report = {
    id: randomUUID(),
    routineId: randomUUID(),
    botId,
    name: 'Daily QA',
    golem: 'Reviewer',
    finishedAt: new Date().toISOString(),
    output: 'The **build** is ready for QA.',
    attachments: [],
  };
  const previous = { ...report, id: randomUUID(), output: 'The old report.' };
  await page.route('**/v1/settings', async (route) => {
    const settings = await (await route.fetch()).json();
    await route.fulfill({ json: { ...settings, companionId, preferredName: 'Camille' } });
  });
  await page.route('**/v1/companion/results', (route) =>
    route.fulfill({ json: { results: [report], read: [previous] } }),
  );
  const posts: string[] = [];
  page.on('request', (call) => {
    if (call.method() === 'POST' && /\/v1\/bots\/[^/]+\/messages$/.test(call.url()))
      posts.push(call.url());
  });
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();

  const card = page.getByRole('article', { name: 'Routine result' });
  const editor = page.getByRole('textbox', { name: 'Message', exact: true });
  const send = page.getByRole('button', { name: 'Send', exact: true });
  const reply = card.getByRole('button', { name: 'Reply to Jeff', exact: true });
  const cancel = page.getByRole('button', { name: 'Cancel reply' });
  const back = page.getByRole('button', { name: 'Back to Home' });
  await editor.fill('For my companion');
  await editor.blur();
  await expect(reply).toBeInViewport({ ratio: 1 });
  await reply.click();
  await expect(back).toBeVisible();
  await expect(editor).toBeFocused();
  await expect(editor).toBeEmpty();
  await expect(editor).toHaveAttribute('aria-placeholder', /^Reply to Jeff/);
  await expect(page.locator('.reply-bar')).toContainText('Reviewer');
  await editor.fill('Discard this');
  if (isMobile) await cancel.tap();
  else await cancel.click();
  await expect(editor).toHaveText('For my companion');
  await editor.blur();
  await back.click();

  if (!isMobile) {
    await reply.click();
    await expect(cancel).toBeVisible();
    await expect(editor).toBeFocused();
    await editor.press('Escape');
    await expect(cancel).toHaveCount(0);
    await expect(back).toBeVisible();
    await back.click();
  }

  await card.getByRole('button', { name: /Daily QA.*Read/ }).click();
  await expect(reply).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: testInfo.outputPath('reply-card.png'), scale: 'css' });
  if (isMobile) await reply.tap();
  else await reply.click();
  await expect(editor).toBeFocused();
  await expect(page.locator('.reply-bar')).toContainText('The build is ready');
  await editor.fill('Please check it.');
  await page.screenshot({ path: testInfo.outputPath('reply-draft.png'), scale: 'css' });
  const url = `${gatewayUrl}/v1/bots/${companionId}/messages`;
  const posted = page.waitForRequest((call) => call.method() === 'POST' && call.url() === url);
  if (isMobile) await send.tap();
  else await send.click();
  expect((await posted).postDataJSON()).not.toHaveProperty('replyToId');
  await expect(cancel).toHaveCount(0);
  await expect(editor).toHaveText('For my companion');
  const owner = page.locator('li.user[data-message-id]');
  await expect(owner.locator('blockquote')).toContainText(
    'Daily QA · Reviewer · The build is ready for QA.',
  );
  await expect(owner).toContainText('Please check it.');
  await expect(page.locator('li.assistant[data-message-id]').last()).toContainText(
    'Please check it.',
  );
  await editor.blur();
  await page.screenshot({ path: testInfo.outputPath('reply-sent.png'), scale: 'css' });
  const first = owner.first();
  const chatReply = first.getByRole('button', { name: 'Reply', exact: true });
  if (!isMobile) await first.hover();
  await chatReply.click();
  await expect(page.locator('.reply-bar')).toContainText('Please check it.');
  await editor.blur();
  await back.click();
  await card.getByRole('button', { name: '1 new routine result and read updates' }).click();
  const list = page.getByRole('dialog', { name: 'Routine results' });
  await list.getByRole('button', { name: 'Read 1' }).click();
  await list.getByRole('button', { name: /Daily QA/ }).click();
  await card.getByRole('button', { name: 'Read full screen' }).click();
  const reader = page.getByRole('dialog', { name: report.name });
  await reader.getByRole('button', { name: 'Reply to Jeff', exact: true }).click();
  await expect(reader).toBeHidden();
  await expect(editor).toBeFocused();
  await expect(page.locator('.reply-bar')).toContainText('The old report.');
  await expect(chatReply).toHaveCount(0);
  await expect(first).not.toHaveAttribute('data-swipe-reply');
  if (!isMobile) {
    await first.hover();
    await first.getByRole('button', { name: 'More actions' }).click();
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: 'Reply', exact: true })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
  }
  await editor.fill('Recheck');
  if (isMobile) await send.tap();
  else await send.click();
  await expect(owner.last()).toContainText('Recheck');
  await expect(owner.last().locator('blockquote')).toContainText('The old report.');
  await expect(chatReply).toHaveCount(1);
  await expect(page.locator('.reply-bar')).toContainText('Please check it.');
  await expect(editor).toHaveText('For my companion');
  expect(posts).toEqual([url, url]);
  const history = await (await request.get(url, { maxRetries: 1 })).json();
  expect(history.messages).toContainEqual(
    expect.objectContaining({
      role: 'user',
      content: '> Daily QA · Reviewer · The build is ready for QA.\n\nPlease check it.',
    }),
  );
  const reviewerUrl = `${gatewayUrl}/v1/bots/${botId}/messages`;
  const reviewerHistory = await (await request.get(reviewerUrl, { maxRetries: 1 })).json();
  expect(reviewerHistory.messages).toEqual([]);
});
