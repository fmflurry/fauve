import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';
const gatewayDataDir = '/tmp/fauve-e2e';

const sound = readFileSync(path.join(__dirname, 'fixtures', 'briefing.mp3'));
const briefing = 'briefing-2026-12-09.mp3';

async function post<T>(request: APIRequestContext, at: string, data: unknown): Promise<T> {
  const response = await request.post(`${gatewayUrl}${at}`, { data });
  expect(response.ok(), `${at} ${response.status()}`).toBe(true);
  return (await response.json().catch(() => ({}))) as T;
}

async function briefChat(request: APIRequestContext, name: string): Promise<void> {
  const folder = path.join(gatewayDataDir, 'shared', 'briefing-audio');
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, briefing), sound);
  const golem = await post<{ id: string }>(request, '/v1/bots', { name });
  await request.post(`${gatewayUrl}/v1/bots/${golem.id}/messages`, {
    data: {
      content: `Good morning. Your brief:\nATTACH: {"path": "briefing-audio/${briefing}", "shared": true}`,
    },
  });
  await request.post(`${gatewayUrl}/v1/bots/${golem.id}/messages`, {
    data: {
      content: 'A note for tomorrow',
      attachment: {
        name: 'voice-note.mp3',
        mimeType: 'audio/mpeg',
        dataBase64: sound.toString('base64'),
      },
    },
  });
}

async function connect(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.dot.live')).toHaveAttribute('aria-label', 'Connected');
  await page.evaluate(() => localStorage.removeItem('fauve.projectFocus'));
}

function player(page: Page, name: string): Locator {
  return page.locator('fauve-audio-player').filter({ hasText: name });
}

async function playedSeconds(found: Locator): Promise<number> {
  return found.locator('audio').evaluate((audio) => (audio as HTMLAudioElement).currentTime);
}

test('a golem’s brief and the owner’s note play in the chat, one at a time', async ({
  page,
  request,
}, testInfo) => {
  const name = `Chef des Golems ${testInfo.project.name} ${testInfo.retry}`;
  await briefChat(request, name);
  await page.setViewportSize({ width: 1100, height: 760 });
  await connect(page);
  await page.locator('aside').getByRole('button', { name, exact: true }).click();

  const brief = player(page, briefing);
  const note = player(page, 'voice-note.mp3');
  await expect(page.locator('.assistant fauve-audio-player')).toHaveCount(1);
  await expect(page.locator('.user fauve-audio-player')).toHaveCount(1);
  await expect(page.locator('.attachment-card').filter({ hasText: briefing })).toHaveCount(0);
  await expect(brief.locator('.time')).toHaveText('0:00 / 1:18');
  await brief.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath('desktop-chat.png') });

  await brief.getByRole('button', { name: `Play ${briefing}` }).click();
  await expect(brief.getByRole('button', { name: `Pause ${briefing}` })).toBeVisible();
  await expect.poll(() => playedSeconds(brief)).toBeGreaterThan(0.2);

  await brief.getByRole('button', { name: 'Speed 1×, change' }).click();
  await brief.getByRole('button', { name: 'Speed 1.25×, change' }).click();
  await expect(brief.getByRole('button', { name: 'Speed 1.5×, change' })).toHaveText('1.5×');
  expect(
    await brief.locator('audio').evaluate((audio) => (audio as HTMLAudioElement).playbackRate),
  ).toBe(1.5);

  const bar = brief.getByRole('slider', { name: `Position in ${briefing}` });
  const box = await bar.boundingBox();
  if (box === null) {
    throw new Error('no bar');
  }
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect.poll(() => playedSeconds(brief)).toBeGreaterThan(38);
  await page.screenshot({ path: testInfo.outputPath('desktop-playing.png') });

  await bar.focus();
  await page.keyboard.press('Space');
  await expect(brief.getByRole('button', { name: `Play ${briefing}` })).toBeVisible();
  const before = await playedSeconds(brief);
  await page.keyboard.press('ArrowRight');
  expect(await playedSeconds(brief)).toBeCloseTo(before + 5, 0);
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  expect(await playedSeconds(brief)).toBeCloseTo(before - 5, 0);
  await expect(bar).toHaveAttribute('aria-valuetext', /^0:\d\d of 1:18$/);

  await page.keyboard.press('Space');
  await expect(brief.getByRole('button', { name: `Pause ${briefing}` })).toBeVisible();
  await note.getByRole('button', { name: 'Play voice-note.mp3' }).click();
  await expect(note.getByRole('button', { name: 'Pause voice-note.mp3' })).toBeVisible();
  await expect(brief.getByRole('button', { name: `Play ${briefing}` })).toBeVisible();
  await note.getByRole('button', { name: 'Pause voice-note.mp3' }).click();

  const saved = page.waitForEvent('download');
  await brief.getByRole('button', { name: `Download ${briefing}` }).click();
  const download = await saved;
  expect(download.suggestedFilename()).toBe(briefing);
  expect(readFileSync(await download.path())).toEqual(sound);
});

test('a sound in a channel plays as in a golem’s chat', async ({ page, request }, testInfo) => {
  const tag = `${testInfo.project.name} ${testInfo.retry}`;
  const bearer = await post<{ id: string }>(request, '/v1/bots', { name: `Brief bearer ${tag}` });
  const channel = await post<{ id: string }>(request, '/v1/channels', {
    title: `Morning ${tag}`,
    bearerId: bearer.id,
    participants: [],
  });
  await post(request, `/v1/channels/${channel.id}/messages`, {
    text: 'Today’s brief',
    attachment: { name: briefing, mimeType: 'audio/mpeg', dataBase64: sound.toString('base64') },
  });
  await page.setViewportSize({ width: 1100, height: 760 });
  await connect(page);
  await page.goto(`/channels/${channel.id}`);
  const brief = page.locator('fauve-channels-page fauve-audio-player').first();
  await expect(brief.locator('.time')).toHaveText('0:00 / 1:18');
  await brief.getByRole('button', { name: `Play ${briefing}` }).click();
  await expect.poll(() => playedSeconds(brief)).toBeGreaterThan(0.2);
  await brief.getByRole('button', { name: `Pause ${briefing}` }).click();
  await page.screenshot({ path: testInfo.outputPath('desktop-channel.png') });
});
