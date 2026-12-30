import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { mockAudio } from './mock-audio';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';

async function openComposer(page: Page, request: APIRequestContext) {
  const name = 'Dictée ' + Date.now();
  const other = 'Voisin ' + Date.now();
  for (const bot of [name, other])
    await request.post(gatewayUrl + '/v1/bots', { data: { name: bot } });
  await mockAudio(page);
  await page.route('**/v1/voice', (r) =>
    r.fulfill({ json: { state: 'ready', progress: null, message: null } }),
  );
  const words = ['milk.', 'And bread.', 'And butter.', 'And eggs.'];
  const sizes: number[] = [];
  await page.route('**/v1/voice/transcribe', (r) => {
    sizes.push(r.request().postDataBuffer()!.length);
    return r.fulfill({ json: { text: words[sizes.length - 1] ?? '' } });
  });
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  const open = (bot: string) =>
    page.locator('aside').getByRole('button', { name: bot, exact: true }).click();
  await open(name);
  const composer = page.locator('fauve-chat-composer');
  const field = composer.getByRole('textbox');
  const send = composer.getByRole('button', { name: 'Send', exact: true });
  const call = composer.getByRole('button', { name: 'Start voice call' });
  const phrase = (seconds = 1) =>
    page.evaluate((detail) => window.dispatchEvent(new CustomEvent('phrase', { detail })), seconds);
  const mic = composer.getByRole('button', { name: 'Dictate' });
  const stop = composer.getByRole('button', { name: 'Stop dictating' });
  return { name, other, sizes, open, field, send, call, phrase, mic, stop };
}

test('dictation writes while the owner speaks, and its last words stay with the golem', async ({
  page,
  request,
}) => {
  const { name, other, sizes, open, field, send, call, phrase, mic, stop } = await openComposer(
    page,
    request,
  );
  await expect(call).toBeVisible();
  await expect(send).toHaveCount(0);
  await field.pressSequentially('Buy');
  await expect(send).toBeVisible();
  await expect(call).toHaveCount(0);

  await mic.click();
  await expect(stop).toBeVisible();
  await expect(field).toBeFocused();
  await phrase();
  await expect(field).toHaveText('Buy milk.');
  await expect(stop).toBeVisible();
  // A second of sound is 32,000 bytes: the whole phrase went, with its pause.
  expect(sizes[0]).toBeGreaterThan(32_000);

  await page.keyboard.type(' Thanks');
  await phrase();
  await expect(field).toHaveText('Buy milk. And bread. Thanks');
  await page.keyboard.type('!');
  await expect(field).toHaveText('Buy milk. And bread. Thanks!');
  await stop.focus();
  await phrase();
  await expect(field).toHaveText('Buy milk. And bread. And butter. Thanks!');
  await expect(stop).toBeFocused();

  const clock = async () =>
    Number((await page.locator('fauve-voice-dictation .time').textContent())?.split(':')[1]);
  const start = await clock();
  await phrase(6);
  await expect.poll(clock).toBeGreaterThan(start + 1);
  expect(sizes).toHaveLength(3);
  await open(other);
  await expect.poll(() => sizes.length).toBe(4);
  await expect(mic).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('probe')));
  await expect(page.locator('body')).toHaveAttribute('data-track', 'ended');
  await expect(field).toHaveText('');
  await open(name);
  await expect(field).toHaveText('Buy milk. And bread. And butter. Thanks! And eggs.');
});

test('dictated words leave the focus alone in a draft that tags a golem', async ({
  page,
  request,
}) => {
  const { other, field, phrase, mic, stop } = await openComposer(page, request);
  await field.pressSequentially('@' + other);
  await expect(field.locator('.golem-tag')).toHaveCount(1);
  await mic.click();
  await stop.focus();
  await phrase();
  await expect(field).toContainText('milk.');
  await expect(stop).toBeFocused();
  await expect(field.locator('.golem-tag')).toHaveCount(1);
});
