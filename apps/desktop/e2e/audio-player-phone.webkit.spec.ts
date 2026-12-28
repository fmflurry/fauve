import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Locator } from '@playwright/test';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';
const gatewayDataDir = '/tmp/fauve-e2e';

const sound = readFileSync(path.join(__dirname, 'fixtures', 'briefing.mp3'));
const briefing = 'briefing-2026-12-09.mp3';

async function playedSeconds(found: Locator): Promise<number> {
  return found.locator('audio').evaluate((audio) => (audio as HTMLAudioElement).currentTime);
}

test('a golem’s brief plays with a tap on the phone', async ({ page, request }, testInfo) => {
  const folder = path.join(gatewayDataDir, 'shared', 'briefing-audio');
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, briefing), sound);
  const name = `Phone brief ${testInfo.retry}`;
  const created = await request.post(`${gatewayUrl}/v1/bots`, { data: { name } });
  const golem = (await created.json()) as { id: string };
  await request.post(`${gatewayUrl}/v1/bots/${golem.id}/messages`, {
    data: {
      content: `Brief:\nATTACH: {"path": "briefing-audio/${briefing}", "shared": true}`,
    },
  });

  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.dot.live')).toHaveAttribute('aria-label', 'Connected');
  await page.evaluate(() => localStorage.removeItem('fauve.projectFocus'));
  await page.locator('aside').getByRole('button', { name, exact: true }).click();

  const brief = page.locator('fauve-audio-player').filter({ hasText: briefing });
  await expect(brief.locator('.time')).toHaveText('0:00 / 1:18');
  const box = await brief.boundingBox();
  expect(box).not.toBeNull();
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(390);
  const play = brief.getByRole('button', { name: `Play ${briefing}` });
  expect((await play.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await brief.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath('phone-chat.png') });

  await play.tap();
  await expect(brief.getByRole('button', { name: `Pause ${briefing}` })).toBeVisible();
  await expect.poll(() => playedSeconds(brief)).toBeGreaterThan(0.2);

  const bar = await brief.getByRole('slider').boundingBox();
  if (bar === null) {
    throw new Error('no bar');
  }
  await page.touchscreen.tap(bar.x + bar.width * 0.75, bar.y + bar.height / 2);
  await expect.poll(() => playedSeconds(brief)).toBeGreaterThan(55);
  await brief.getByRole('button', { name: 'Speed 1×, change' }).tap();
  await page.screenshot({ path: testInfo.outputPath('phone-playing.png') });
  await brief.getByRole('button', { name: `Pause ${briefing}` }).tap();
  await expect(brief.getByRole('button', { name: `Play ${briefing}` })).toBeVisible();
});
