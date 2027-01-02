import { expect, test } from '@playwright/test';
import { holdChatStream } from './hold-chat-stream';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';

test.use({ storageState: { cookies: [], origins: [] }, reducedMotion: 'reduce' });

for (const pending of [false, true]) {
  test(`a handoff shows the recipient in the companion chat and opens on demand (pending ${pending})`, async ({
    page,
    request,
    isMobile,
  }, testInfo) => {
    const created = await request.post(gatewayUrl + '/v1/bots', { data: { name: 'Jeff' } });
    expect(created.ok()).toBe(true);
    const jeff = await created.json();
    const botId = jeff.id;
    const eyes = '#b6a0ff';
    const appearance = {
      shape: 'round',
      color: '#9c8f86',
      moss: '#658267',
      sprout: 'crystal',
      eyes: '#5ee0c8',
    };
    const inbox = {
      ...jeff,
      id: crypto.randomUUID(),
      name: 'Inbox Watch',
      appearance: { ...appearance, color: '#7266ae', eyes },
    };
    const createdAt = new Date().toISOString();
    const bots = [{ ...jeff, appearance, unread: true, lastMessageAt: createdAt }, inbox];
    await page.route('**/v1/bots', (route) => route.fulfill({ json: { bots } }));
    await page.addInitScript(() => localStorage.setItem('fauve.theme', 'catppuccin-macchiato'));
    await page.route('**/v1/settings', async (route) => {
      const settings = await (await route.fetch()).json();
      await route.fulfill({ json: { ...settings, companionId: botId } });
    });
    const row = { botId, sourceDeviceId: null, screenshotId: null, createdAt };
    const messages = [
      {
        ...row,
        role: 'user',
        id: crypto.randomUUID(),
        content: 'Fais le tri dans les notifications GitHub.',
      },
      {
        ...row,
        role: 'assistant',
        id: crypto.randomUUID(),
        content: 'To Inbox Watch: **New task**\n\n' + 'Check the notifications. '.repeat(60),
      },
    ];
    if (pending) {
      for (const content of [
        'To Inbox Watch: Check the release notes.',
        'Inbox Watch is still working on it; its report will land in this chat.',
        'Inbox Watch is still working on it; its report will land in this chat.',
      ])
        messages.push({ ...row, role: 'assistant', id: crypto.randomUUID(), content });
    }
    await page.route('**/v1/bots/' + botId + '/messages', (route) =>
      route.fulfill({ json: { messages } }),
    );
    await page.goto('/');
    await page.getByLabel('Gateway URL').fill(gatewayUrl);
    await page.getByRole('button', { name: 'Connect', exact: true }).click();
    const name = pending ? /Inbox Watch.*Working/ : 'Forwarded to Inbox Watch';
    const home = page.getByRole('region', { name: 'What your agent says' });
    await home.getByRole('button', { name }).click();
    const chat = page.locator('fauve-chat-page .transcript');
    const button = chat.getByRole('button', { name });
    await expect(button).toBeInViewport({ ratio: 1 });
    if (pending) {
      await expect(chat.locator('fauve-handoff-button')).toHaveCount(1);
      await expect(chat).not.toContainText('still working on it');
      await expect(chat.getByRole('status').filter({ hasText: 'Inbox Watch' })).toContainText(
        'The report will appear here.',
      );
    }
    await expect(button).toHaveAttribute('aria-expanded', 'false');
    await expect(chat).not.toContainText('New task');
    await expect(button).toHaveCSS('--light', eyes);
    await expect(button.locator('fauve-golem-portrait :is(img, fauve-bot-avatar)')).toBeVisible({
      timeout: 15_000,
    });
    await page.screenshot({ path: testInfo.outputPath('handoff.png'), scale: 'css' });
    if (pending) await button.screenshot({ path: testInfo.outputPath('progress.png') });
    if (isMobile) await button.tap();
    else await button.press('Enter');
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    await expect(chat.locator('.rich strong')).toHaveText('New task');
    if (pending) await expect(chat).toContainText('Check the release notes.');
    await expect(button).toBeInViewport();
    if (isMobile) await button.tap();
    else await button.press('Space');
    await expect(chat).not.toContainText('New task');
  });
}

test('the companion follows the real steps of a held chat stream', async ({
  page,
  request,
  isMobile,
}, testInfo) => {
  const created = await request.post(gatewayUrl + '/v1/bots', { data: { name: 'Jeff' } });
  expect(created.ok()).toBe(true);
  const { id } = await created.json();
  const appearance = await request.patch(gatewayUrl + '/v1/bots/' + id, {
    data: {
      appearance: {
        shape: 'round',
        color: '#9c8f86',
        moss: '#6f9e3a',
        eyes: '#5ee0c8',
        sprout: 'leaf',
      },
    },
  });
  expect(appearance.ok()).toBe(true);
  await page.route('**/v1/settings', async (route) => {
    const settings = await (await route.fetch()).json();
    await route.fulfill({ json: { ...settings, companionId: id } });
  });
  await holdChatStream(page);
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  const field = page.getByRole('textbox', { name: 'Message' });
  await expect(field).toBeVisible({ timeout: 15000 });
  const question = 'Un Paris–Lyon direct demain après 18 h ?';
  await field.fill(question);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.fauveStream?.request?.content)).toBe(question);
  const message = {
    botId: id,
    createdAt: new Date().toISOString(),
    sourceDeviceId: null,
    screenshotId: null,
  };
  const push = (event: object) =>
    page.evaluate((data) => window.fauveStream?.push(data), {
      requestId: 'companion-test',
      ...event,
    });
  await push({
    type: 'chat.ack',
    userMessage: { ...message, role: 'user', id: crypto.randomUUID(), content: question },
  });
  const activity = page.locator('fauve-companion-activity');
  const receipt = page.locator('.companion-receipt:visible');
  await expect(receipt).toContainText('I’ll get back to you here.');
  const trail = activity.getByRole('button', { name: /Show activity steps/ });
  const search = 'Je cherche un train direct et je te redis ça ici.';
  await push({ type: 'chat.status', status: search, kind: 'intent' });
  await expect(receipt).toContainText(search);
  await expect(page.getByText(search, { exact: true }).filter({ visible: true })).toHaveCount(1);
  await expect(activity.getByRole('status')).toHaveText(search);
  await expect(trail).toContainText(/\d+ s/);
  await expect(trail).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: testInfo.outputPath('search.png'), scale: 'css' });
  const read = 'Je vérifie les horaires';
  await push({ type: 'chat.status', status: read, kind: 'intent' });
  await expect(receipt).toContainText(search);
  await expect(trail).toHaveAccessibleName('Reading · Show activity steps');
  await expect(trail).toContainText('Reading');
  await expect(trail).toContainText('Search');
  await expect(trail).toContainText(/(?:[4-9]|\d{2}) s/);
  await page.screenshot({ path: testInfo.outputPath('read.png'), scale: 'css' });
  if (isMobile) await trail.tap();
  else await trail.click();
  const details = page.getByRole('dialog', { name: 'Activity steps' });
  await expect(details).toContainText(search);
  await expect(details).not.toContainText(read);
  await expect(details).not.toContainText(/\d+ s/);
  await page.screenshot({ path: testInfo.outputPath('history.png'), scale: 'css' });
  await page.keyboard.press('Escape');
  await expect(details).toBeHidden();
  await expect(trail).toBeFocused();
  if (!isMobile) {
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.getByRole('button', { name: 'Open the conversation', exact: true }).first().click();
    await expect(page.locator('fauve-companion-home.talking')).toBeVisible();
    await expect(page.locator('.transcript .companion-receipt')).toContainText(search);
    await trail.click();
    await expect(details).toBeVisible();
    const historyBox = await details.boundingBox();
    const words = await activity.boundingBox();
    const conversation = page.locator('fauve-companion-home .scene > .talk');
    const chat = await conversation.boundingBox();
    if (!historyBox || !chat || !words) throw new Error('Missing activity or chat');
    await page.screenshot({ path: testInfo.outputPath('beside-chat.png'), scale: 'css' });
    expect(historyBox.x + historyBox.width).toBeLessThanOrEqual(chat.x);
    expect(historyBox.y + historyBox.height).toBeLessThanOrEqual(words.y);
    await expect(page.locator('dialog:modal')).toHaveCount(0);
    await conversation.getByRole('textbox', { name: 'Message' }).click();
    await expect(details).toBeHidden();
    await page.getByRole('button', { name: 'Close the conversation', exact: true }).click();
  }
  await push({ type: 'chat.status', status: 'Je rédige ma réponse', kind: 'intent' });
  await expect(trail).toContainText('Writing');
  await expect(trail).toContainText(/(?:[5-9]|\d{2}) s/);
  await page.screenshot({ path: testInfo.outputPath('write.png'), scale: 'css' });
  await push({
    type: 'chat.done',
    assistantMessage: {
      ...message,
      id: crypto.randomUUID(),
      role: 'assistant',
      content: 'Voici les horaires.',
    },
  });
  await page.evaluate(() => window.fauveStream?.close());
  await expect(activity).toHaveCount(0);
  await expect(receipt).toHaveCount(0);
  await expect(field).toBeInViewport({ ratio: 1 });
});

test('the open channel shows its activity beside the participants until the reply arrives', async ({
  page,
  request,
  isMobile,
}, testInfo) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  if (!isMobile) await page.setViewportSize({ width: 1440, height: 900 });
  const create = async (name: string) => {
    const response = await request.post(gatewayUrl + '/v1/bots', { data: { name } });
    expect(response.ok()).toBe(true);
    return (await response.json()).id as string;
  };
  const id = await create('Jeff');
  const lead = await create('Studio PO');
  const helper = await create('Studio QA');
  const created = await request.post(gatewayUrl + '/v1/channels', {
    data: { title: 'Studio', bearerId: lead, participants: [helper, id] },
  });
  expect(created.ok()).toBe(true);
  const channel = await created.json();
  const url = gatewayUrl + '/v1/channels/' + channel.id;
  const at = new Date(Date.now() - 15000).toISOString();
  let phase = 'Recherche sur le web';
  await page.route('**/v1/settings', async (route) => {
    const settings = await (await route.fetch()).json();
    await route.fulfill({ json: { ...settings, companionId: id } });
  });
  await page.route(url, (route) => {
    const running = Boolean(phase);
    const common = { channelId: channel.id, createdAt: at, updatedAt: at };
    return route.fulfill({
      json: {
        ...channel,
        running,
        working: running ? [{ botId: lead, role: 'bearer' }] : [],
        messages: [
          {
            ...common,
            id: 'question',
            seq: 1,
            authorKind: 'owner',
            botId: null,
            authorName: 'Owner',
            role: 'owner',
            text: 'Peux-tu vérifier les prochains départs pour Lyon ?',
            status: 'done',
          },
          {
            ...common,
            id: 'response',
            seq: 2,
            authorKind: 'golem',
            botId: lead,
            authorName: 'Studio PO',
            role: 'bearer',
            text: running ? '' : 'Voici les départs.',
            status: running ? 'running' : 'done',
            progress: running ? { turnId: 'response', startedAt: at, text: phase } : undefined,
          },
        ],
      },
    });
  });
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('fauve-companion-home .scene')).toBeVisible();
  await page.goto('/channels/' + channel.id);
  const transcript = page.locator('fauve-channels-page .transcript');
  await expect(transcript).toContainText('départs pour Lyon');
  await expect(
    transcript.locator('fauve-working-row, fauve-work-actor, fauve-companion-activity'),
  ).toHaveCount(0);
  const activity = page.locator('fauve-channels-page .people fauve-companion-activity');
  await expect(activity.getByRole('status')).toHaveText('Studio PO · Recherche sur le web');
  await expect(activity.locator('.seconds')).toHaveCount(0);
  const pane = await transcript.boundingBox();
  const status = await activity.boundingBox();
  if (!pane || !status) throw new Error('Missing channel or status');
  expect(status.y + status.height).toBeLessThanOrEqual(pane.y);
  await expect(page.locator('fauve-golem-stage')).toBeHidden();
  await expect(page.locator('.dock .home fauve-companion-portrait')).toBeVisible();
  await activity.getByRole('button').click();
  const history = activity.getByRole('dialog');
  await expect(history).toContainText('Recherche sur le web');
  await page.keyboard.press('Escape');
  await expect(history).toBeHidden();
  await page.screenshot({ path: testInfo.outputPath('channel-search.png'), scale: 'css' });
  const advance = async (value: string) => {
    phase = value;
    const updated = await request.patch(url, {
      data: { title: 'Studio ' + (value ? 'QA' : 'OK') },
    });
    expect(updated.ok()).toBe(true);
  };
  await advance('Lecture des résultats');
  await expect(activity.getByRole('status')).toHaveText('Studio PO · Lecture des résultats');
  await page.screenshot({ path: testInfo.outputPath('channel-read.png'), scale: 'css' });
  await activity.getByRole('button').click();
  await expect(history).toContainText('Recherche sur le web');
  await expect(history).toContainText('Lecture des résultats');
  await history.getByRole('button').click();
  await advance('');
  await expect(transcript).toContainText('Voici les départs.');
  await expect(activity).toHaveCount(0);
});
