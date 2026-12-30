import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';

const url = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';
test.use({ storageState: { cookies: [], origins: [] }, reducedMotion: 'reduce' });

test('save either side of the chat, jump back after reload and revisit one linked thread', async ({
  page,
  request,
}, info) => {
  if (process.env['CI'] && info.project.name === 'webkit-phone') info.setTimeout(120_000);
  const name = 'Moss ' + randomUUID().slice(0, 5);
  const made = await request.post(url + '/v1/bots', { data: { name } });
  const bot = (await made.json()) as { id: string };
  await page.route('**/v1/settings', async (route) => {
    const settings = await (await route.fetch()).json();
    await route.fulfill({ json: { ...settings, companionId: bot.id } });
  });
  const send = async (content: string) => {
    const response = await request.post(url + '/v1/bots/' + bot.id + '/messages', {
      data: { content, requestId: randomUUID() },
    });
    expect(response.ok()).toBeTruthy();
  };
  const question = 'Préparer le voyage à vélo ' + name;
  await send(question);
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(url);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Open the conversation').first().click();
  const rows = page.locator('fauve-chat-page [data-message-id]');
  const owner = rows.filter({ hasText: question }).first();
  const answer = rows.filter({ hasText: 'Echo: ' + question });
  for (const row of [owner, answer]) {
    await row.getByRole('button', { name: 'Save for later' }).click();
    await expect(row.getByRole('button', { name: 'Remove bookmark' })).toBeVisible();
  }
  await button('Saved messages').click();
  const sheet = page.getByRole('dialog');
  const list = sheet.getByRole('article');
  await expect(list).toHaveCount(2);
  await page.screenshot({ path: info.outputPath('bookmarks.png') });
  await list.first().getByRole('button', { name: 'Remove bookmark' }).click();
  await expect(list).toHaveCount(1);
  await sheet.getByRole('button', { name: 'Undo' }).click();
  await expect(list).toHaveCount(2);
  await sheet.getByRole('button', { name: 'Close' }).click();
  for (let i = 0; i < 17; i++) await send('Something else ' + i);
  await page.reload();
  await button('Saved messages').click();
  await expect(list).toHaveCount(2);
  const search = sheet.getByRole('searchbox');
  await search.fill('echo: preparer');
  await expect(list).toHaveCount(1);
  await list.getByTitle('Go to message').click();
  await expect(answer).toBeFocused();
  await expect(answer).toBeInViewport();
  await page.screenshot({ path: info.outputPath('jump.png'), scale: 'css' });
  await button('Saved messages').click();
  await list.filter({ hasText: 'Echo:' }).getByRole('button', { name: 'Create a thread' }).click();
  await sheet.getByLabel('Thread name').fill('Voyage à vélo');
  await sheet.getByRole('button', { name: 'Create a thread' }).click();
  await expect(page).toHaveURL(/\/threads\/[^/]+$/);
  const channelUrl = page.url();
  const channel = page.getByRole('region', { name: 'Voyage à vélo' });
  await expect(channel).toContainText('Echo: ' + question);
  await expect(page.getByRole('textbox', { name: 'Message' })).toHaveCount(1);
  const draft = channel.getByRole('textbox');
  await draft.fill('Choose a route');
  await draft.blur();
  await button('Saved messages').click();
  await sheet.getByRole('button', { name: 'Open thread · Voyage à vélo' }).click();
  await expect(sheet).not.toBeVisible();
  await expect(page).toHaveURL(channelUrl);
  await expect(channel).toBeVisible();
  await expect(draft).toContainText('Choose a route');
  await page.getByRole('link', { name: 'Back to threads' }).click();
  await expect(page).toHaveURL(/\/threads$/);
  await expect(
    page.locator('fauve-chat-page').getByRole('textbox', { name: 'Message' }),
  ).toBeVisible();
  const threadLink = page.getByRole('link', { name: /Voyage à vélo/ }).filter({ hasText: name });
  await expect(threadLink).toBeVisible();
  await button('Channels').click();
  await expect(button('New channel')).toBeVisible();
  await expect(page.getByRole('link', { name: /Voyage à vélo/ })).toHaveCount(0);
  await button('Threads').click();
  await threadLink.click();
  await expect(page).toHaveURL(channelUrl);
  await expect(answer).toHaveCount(0);
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(answer).toBeVisible();
  await answer.getByRole('button', { name: 'Open thread · Voyage à vélo' }).click();
  await expect(page).toHaveURL(channelUrl);
  await expect(channel).toBeVisible();
  await button('Threads').click();
  await expect(page).toHaveURL(/\/threads$/);
  await button('Saved messages').click();
  await search.fill('Something else 14');
  await button('Search everything').click();
  await expect(sheet.getByRole('searchbox')).toHaveValue('Something else 14');
  await expect(sheet.getByRole('button').filter({ hasText: name }).first()).toBeVisible();
  await search.fill(question);
  await sheet.locator('button strong').filter({ hasText: 'Voyage à vélo' }).first().click();
  await expect(page).toHaveURL(channelUrl);
  const target = channel
    .locator('.transcript [data-message-id]')
    .filter({ hasText: question })
    .first();
  await expect(target).toBeFocused();
  await page.goto(channelUrl.replace('/threads/', '/channels/'));
  await expect(page).toHaveURL(channelUrl);
  await expect(channel).toBeVisible();
});

test('create a thread directly from a message and remove only its bookmark in French', async ({
  page,
  request,
}, info) => {
  const name = 'Ambre ' + randomUUID().slice(0, 4);
  const bot = await (await request.post(url + '/v1/bots', { data: { name } })).json();
  await page.route('**/v1/settings', async (route) => {
    const settings = await (await route.fetch()).json();
    await route.fulfill({ json: { ...settings, companionId: bot.id } });
  });
  const first = 'Comparer les itinéraires à vélo entre Nantes et Tours pour le mois de mai.';
  const second = 'Garder la recette du gâteau au citron pour le week-end.';
  for (const content of [first, second]) {
    const response = await request.post(url + '/v1/bots/' + bot.id + '/messages', {
      data: { content, requestId: randomUUID() },
    });
    expect(response.ok()).toBeTruthy();
  }
  await page.addInitScript(() => localStorage.setItem('fauve.language', 'fr'));
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(url);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Se connecter').click();
  await button('Ouvrir la conversation').first().click();
  const rows = page.locator('fauve-chat-page .user[data-message-id]');
  await rows.filter({ hasText: second }).getByRole('button', { name: 'Mettre de côté' }).click();
  await expect(
    rows.filter({ hasText: second }).getByRole('button', { name: 'Retirer le marque-page' }),
  ).toBeVisible();
  await rows.filter({ hasText: first }).getByRole('button', { name: 'Autres actions' }).click();
  await page.getByRole('menuitem', { name: 'Créer un fil' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Nom du fil').fill('La Loire à vélo');
  await dialog.getByRole('button', { name: 'Créer un fil' }).click();
  const channel = page.getByRole('region', { name: 'La Loire à vélo' });
  await expect(channel).toContainText(first);
  await expect(channel).not.toContainText(second);
  await button('Messages mis de côté').click();
  const item = dialog.getByRole('article').filter({ hasText: first });
  await expect(item.getByRole('button', { name: 'Ouvrir le fil · La Loire à vélo' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('messages-fr.png'), scale: 'css' });
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  const followUp = 'Quel trajet pour quatre jours ?';
  await channel.getByRole('textbox').fill(followUp);
  await channel.getByRole('button', { name: 'Envoyer', exact: true }).click();
  await expect(channel).toContainText('Echo:');
  await expect(channel).not.toContainText(second);
  await button('Messages mis de côté').click();
  await item.getByRole('button', { name: 'Retirer le marque-page' }).click();
  await expect(dialog.getByRole('article')).toHaveCount(1);
  await dialog.getByTitle('Voir dans la conversation').click();
  await expect(rows.filter({ hasText: second })).toBeFocused();
  await expect(page.locator('fauve-chat-page')).not.toContainText(followUp);
  await expect(
    rows.filter({ hasText: first }).getByText('Ouvrir le fil · La Loire à vélo'),
  ).toBeVisible();
  await page.screenshot({ path: info.outputPath('conversation-fr.png'), scale: 'css' });
  await button('Fils').click();
  await expect(page).toHaveURL(/\/threads$/);
  const link = page.getByRole('link', { name: /La Loire à vélo/ }).filter({ hasText: name });
  await expect(link).toBeVisible();
  const filter = page.getByRole('searchbox', { name: 'Rechercher un fil' });
  await filter.fill('introuvable');
  await expect(link).toHaveCount(0);
  await filter.fill('itineraires');
  await expect(link).toBeVisible();
  await page.reload();
  await expect(link).toContainText(first);
  await page.screenshot({ path: info.outputPath('threads-fr.png'), scale: 'css' });
  await link.click();
  await expect(channel).toContainText(followUp);
  await expect(page).toHaveURL(/\/threads\/[^/]+$/);
  await page.screenshot({ path: info.outputPath('thread-fr.png'), scale: 'css' });
  await button('Actions du fil').click();
  await button('Voir dans la conversation').click();
  await expect(rows.filter({ hasText: first })).toBeFocused();
  await button('Fils').click();
  await expect(link).toBeVisible();
  await page
    .getByRole('listitem')
    .filter({ has: link })
    .getByRole('button', { name: 'Supprimer le fil La Loire à vélo' })
    .click();
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Supprimer', exact: true })
    .click();
  await expect(link).toHaveCount(0);
});
