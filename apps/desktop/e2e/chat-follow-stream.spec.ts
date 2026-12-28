import { expect, test, type Locator, type Page } from '@playwright/test';
import { holdChatStream } from './hold-chat-stream';
import { createNamedBot } from './create-named-bot';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';

async function connect(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.dot.live')).toHaveAttribute('aria-label', 'Connected');
}

type Place = { top: number; distance: number };

function place(list: Locator): Promise<Place> {
  return list.evaluate((element) => ({
    top: element.scrollTop,
    distance: element.scrollHeight - element.scrollTop - element.clientHeight,
  }));
}

async function settled(list: Locator): Promise<Place> {
  let last = await place(list);
  for (;;) {
    await list.page().waitForTimeout(150);
    const now = await place(list);
    if (now.top === last.top) {
      return now;
    }
    last = now;
  }
}

const requestId = 'e2e-follow-stream';
const words = (from: number, count: number): string[] =>
  Array.from({ length: count }, (_, index) => `Line ${from + index} of a long reply.\n\n`);

async function stream(page: Page, tokens: readonly string[]): Promise<void> {
  for (const delta of tokens) {
    await page.evaluate(
      ([id, text]) => window.fauveStream?.push({ type: 'chat.delta', requestId: id, delta: text }),
      [requestId, delta] as const,
    );
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
  }
}

async function startReply(page: Page): Promise<Locator> {
  await holdChatStream(page);
  await page.setViewportSize({ width: 1100, height: 700 });
  await connect(page);
  const name = `Stream ${test.info().testId.slice(-8)}`;
  await createNamedBot(page, name);
  await page.getByRole('textbox', { name: 'Message' }).fill('Tell me a long story');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect.poll(() => page.evaluate(() => window.fauveStream?.request ?? null)).not.toBeNull();
  await page.evaluate((id) => {
    const asked = window.fauveStream?.request;
    window.fauveStream?.push({
      type: 'chat.ack',
      requestId: id,
      userMessage: {
        id: crypto.randomUUID(),
        botId: asked?.botId,
        role: 'user',
        content: asked?.content,
        createdAt: new Date().toISOString(),
        sourceDeviceId: null,
        screenshotId: null,
      },
    });
  }, requestId);
  const list = page.locator('ol.transcript');
  await stream(page, words(1, 40));
  const start = await place(list);
  expect(start.top).toBeGreaterThan(600);
  expect(start.distance).toBeLessThan(48);
  return list;
}

test('a streaming reply leaves an owner who scrolled up where they read, and follows again at its end', async ({
  page,
}) => {
  const list = await startReply(page);

  await list.hover();
  for (let step = 0; step < 15; step++) {
    await page.mouse.wheel(0, -40);
    await page.evaluate(
      (id) => window.fauveStream?.push({ type: 'chat.delta', requestId: id, delta: 'more ' }),
      requestId,
    );
  }
  await expect.poll(async () => (await place(list)).distance).toBeGreaterThan(300);
  const reading = await settled(list);

  await stream(page, words(41, 25));
  const after = await place(list);
  expect(Math.abs(after.top - reading.top)).toBeLessThanOrEqual(1);
  expect(after.distance).toBeGreaterThan(reading.distance);
  await expect(page.getByRole('button', { name: 'Jump to the latest message' })).toBeVisible();

  await page.mouse.wheel(0, 100_000);
  await expect.poll(async () => (await place(list)).distance).toBeLessThan(48);
  await stream(page, words(66, 15));
  expect((await place(list)).distance).toBeLessThan(48);
  await expect(page.getByRole('button', { name: 'Jump to the latest message' })).toHaveCount(0);
});

test('a small scroll up with the keyboard is enough to stop the follow', async ({ page }) => {
  const list = await startReply(page);

  await list.focus();
  await page.keyboard.press('ArrowUp');
  await expect.poll(async () => (await place(list)).distance).toBeGreaterThan(0);
  const reading = await settled(list);
  expect(reading.distance).toBeLessThan(48);

  await stream(page, words(41, 15));
  expect(Math.abs((await place(list)).top - reading.top)).toBeLessThanOrEqual(1);

  await page.getByRole('button', { name: 'Jump to the latest message' }).click();
  await stream(page, words(56, 10));
  expect((await place(list)).distance).toBeLessThan(48);
});
