import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';

const url = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';
test.use({ storageState: { cookies: [], origins: [] }, reducedMotion: 'reduce' });
test('personal follow-ups track the private chat, snooze, undo and clear', async ({
  page,
  request,
}, info) => {
  const name = 'Follow ' + randomUUID().slice(0, 6);
  const made = await request.post(url + '/v1/bots', { data: { name } });
  const bot = (await made.json()) as { id: string };
  await page.route('**/v1/settings', async (route) => {
    const settings = await (await route.fetch()).json();
    await route.fulfill({ json: { ...settings, companionId: bot.id } });
  });
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(url);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  const open = async () => {
    await page.getByRole('button', { name: 'Behind the scenes', exact: true }).click();
    await page.getByRole('button', { name: 'Personal follow-ups', exact: true }).click();
  };
  await open();
  const sheet = page.getByRole('dialog', { name: 'Personal follow-ups' });
  const click = (label: string) => sheet.getByRole('button', { name: label, exact: true }).click();
  await click('Chats');
  const chat = sheet.locator('.head').filter({ hasText: name });
  await chat.getByText('Turn on').click();
  await expect(chat.getByText('Turn off')).toBeVisible();
  await click('Close');
  const title = "I'll check the flight " + name + ' tomorrow.';
  const reply = await request.post(url + '/v1/bots/' + bot.id + '/messages', {
    data: { content: title, requestId: randomUUID() },
  });
  expect(reply.ok()).toBeTruthy();
  await open();
  await click('Open');
  const row = sheet.getByRole('article').filter({ hasText: title });
  await expect(row).toBeVisible();
  await row.getByText('Why?').click();
  await expect(row.locator('blockquote')).toHaveText(title);
  await row.getByText('Snooze until tomorrow').click();
  await expect(row).toContainText('Snoozed until');
  await row.getByText('Undo change').click();
  await expect(row).not.toContainText('Snoozed until');
  await page.screenshot({ path: info.outputPath('follow-ups.png') });
  await row.getByText('Done', { exact: true }).click();
  await expect(row).toHaveCount(0);
  await click('History');
  await expect(row).toBeVisible();
  await click('Chats');
  await chat.getByText('Turn off').click();
  await chat.getByText('Clear and turn off').click();
  await expect(chat.getByText('Turn on')).toBeVisible();
  await click('History');
  await expect(row).toHaveCount(0);
});

test('reviewing a repeated request waits for approval and submits the edited schedule', async ({
  page,
  request,
}) => {
  const name = 'Daily ' + randomUUID().slice(0, 6);
  const made = await request.post(url + '/v1/bots', { data: { name } });
  const bot = (await made.json()) as { id: string };
  await page.route('**/v1/settings', async (route) => {
    const settings = await (await route.fetch()).json();
    await route.fulfill({ json: { ...settings, companionId: bot.id } });
  });
  const title = 'Check my pull requests';
  const id = randomUUID();
  const submitted: unknown[] = [];
  await page.route('**/v1/follow-ups', async (route) => {
    if (route.request().method() === 'POST') submitted.push(route.request().postDataJSON());
    await route.fulfill({
      json: {
        today: '2026-12-26',
        chats: [{ id: bot.id, name, enabled: true }],
        items: [
          {
            id,
            botId: bot.id,
            title,
            original: title,
            source: randomUUID(),
            evidence: title,
            previous: null,
            revision: 7,
            days: 3,
            due: null,
            snoozedUntil: null,
            status: submitted.length ? 'automated' : 'suggested',
          },
        ],
      },
    });
  });
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(url);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await page.getByRole('button', { name: /Follow-ups.*Automate/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Personal follow-ups' });
  await expect(sheet).toContainText('You asked this on 3 different days.');
  await sheet.getByText('Review routine').click();
  await sheet.getByLabel('Instructions for').fill('Review new pull requests');
  await sheet.getByLabel('Schedule in UTC').fill('30 7 * * 1-5');
  expect(submitted).toEqual([]);
  await sheet.getByText('Create scheduled routine').click();
  await expect(sheet).toContainText('Nothing pending.');
  expect(submitted).toEqual([
    {
      kind: 'automate',
      id,
      revision: 7,
      name: title,
      prompt: 'Review new pull requests',
      schedule: '30 7 * * 1-5',
      quiet: true,
    },
  ]);
  await sheet.getByText('History', { exact: true }).click();
  await expect(sheet.getByRole('article')).toContainText('automated');
});

test('the mascot presents the result, opens the graph on request and asks before approval', async ({
  page,
  request,
}, info) => {
  const made = await request.post(url + '/v1/bots', {
    data: { name: 'Jeff ' + randomUUID().slice(0, 5) },
  });
  const owner = (await made.json()).id;
  await page.route('**/v1/settings', async (route) => {
    const settings = await (await route.fetch()).json();
    await route.fulfill({ json: { ...settings, companionId: owner } });
  });
  const id = randomUUID();
  const submitted: unknown[] = [];
  await page.route('**/v1/companion/automations', async (route) => {
    if (route.request().method() === 'POST') submitted.push(route.request().postDataJSON());
    await route.fulfill({
      json: {
        owner,
        anticipate: false,
        savings: [],
        suggestions: [],
        plans: [
          {
            id,
            status: submitted.length ? 'active' : 'pending',
            stage: 0,
            last: null,
            draft: {
              kind: 'workflow',
              name: 'Morning brief',
              prompt: 'One short summary',
              schedule: '0 8 * * 1-5',
              steps: [
                { role: 'researcher', task: 'Find releases' },
                { role: 'analyst', task: 'Only useful changes', filter: true },
              ],
            },
          },
        ],
      },
    });
  });
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(url);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await page.getByRole('button', { name: /Review.*Morning brief/ }).click();
  const panel = page.getByRole('dialog', { name: 'Automations' });
  await expect(panel.getByText('Find releases')).not.toBeVisible();
  await expect(panel.getByText('Weekdays at 08:00 UTC')).toBeVisible();
  await expect(panel.getByLabel('Schedule in UTC')).not.toBeVisible();
  await panel.getByText('View workflow').click();
  await expect(panel.getByText('Find releases')).toBeVisible();
  expect(submitted).toHaveLength(0);
  await page.screenshot({ path: info.outputPath('workflow.png') });
  await panel.getByRole('button', { name: 'Approve schedule' }).click();
  await expect(panel.getByText('Active', { exact: true })).toBeVisible();
  expect(submitted).toEqual([
    {
      owner,
      change: { kind: 'approve', id, prompt: 'One short summary', schedule: '0 8 * * 1-5' },
    },
  ]);
});
