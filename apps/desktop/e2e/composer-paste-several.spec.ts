import { expect, test, type Page } from '@playwright/test';
import { createNamedBot } from './create-named-bot';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';

async function screenshotBlob(page: Page, colour: string): Promise<void> {
  await page.evaluate(async (fill) => {
    const canvas = document.createElement('canvas');
    canvas.width = 480;
    canvas.height = 270;
    const context = canvas.getContext('2d');
    if (context === null) {
      throw new Error('no canvas');
    }
    context.fillStyle = fill;
    context.fillRect(0, 0, 480, 270);
    context.fillStyle = 'rgba(255,255,255,0.85)';
    context.fillRect(40, 60, 400, 24);
    context.fillRect(40, 110, 260, 24);
    context.fillRect(40, 160, 330, 24);
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'));
    if (blob === null) {
      throw new Error('no png');
    }
    (window as unknown as { pending: Blob }).pending = blob;
  }, colour);
}

async function pasteScreenshot(page: Page, colour: string, real: boolean): Promise<void> {
  await screenshotBlob(page, colour);
  const field = page.getByRole('textbox', { name: /^Message/ });
  if (real) {
    await page.evaluate(async () => {
      const blob = (window as unknown as { pending: Blob }).pending;
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    });
    await field.click();
    await page.keyboard.press('ControlOrMeta+V');
    return;
  }
  await field.evaluate((element) => {
    const blob = (window as unknown as { pending: Blob }).pending;
    const data = new DataTransfer();
    data.items.add(new File([blob], 'image.png', { type: 'image/png' }));
    element.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
    );
  });
}

test('successive pastes of image.png add up, show compact previews, and all are sent', async ({
  page,
  context,
}, testInfo) => {
  const real = testInfo.project.name === 'chromium';
  if (real) {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  }
  await page.setViewportSize({ width: 1100, height: 760 });
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.dot.live')).toHaveAttribute('aria-label', 'Connected');
  const name = `Paste ${testInfo.project.name}`;
  await createNamedBot(page, name);

  const items = page.locator('fauve-chat-composer .attachments > li');
  await pasteScreenshot(page, '#ea580c', real);
  await expect(items).toHaveCount(1);
  await expect(page.locator('fauve-chat-composer .attachments')).not.toHaveClass(/compact/);

  await pasteScreenshot(page, '#2563eb', real);
  await expect(items).toHaveCount(2);
  await pasteScreenshot(page, '#16a34a', real);
  await expect(items).toHaveCount(3);
  const sources = await page
    .locator('.attachments .image-preview img')
    .evaluateAll((images) => images.map((image) => (image as HTMLImageElement).src));
  expect(new Set(sources).size).toBe(3);

  await page.locator('input[type="file"]:not([accept])').setInputFiles({
    name: 'crash-report-2026-12-05-fauve-desktop.log',
    mimeType: 'text/plain',
    buffer: Buffer.from('panic at composer.rs:42\n'),
  });
  await expect(items).toHaveCount(4);

  await expect(page.locator('fauve-chat-composer .attachments')).toHaveClass(/compact/);
  const thumbnail = await page
    .locator('fauve-chat-composer .attachments .image-preview img')
    .first()
    .boundingBox();
  expect(thumbnail?.width).toBeGreaterThanOrEqual(46);
  expect(thumbnail?.width).toBeLessThanOrEqual(58);
  expect(thumbnail?.height).toBeCloseTo(thumbnail?.width ?? 0, 0);
  await expect(page.getByRole('button', { name: /^Remove / })).toHaveCount(4);

  await page.getByRole('textbox', { name: /^Message/ }).fill('Three screens and the log');
  await page.locator('fauve-chat-composer').screenshot({
    path: testInfo.outputPath('composer-compact.png'),
  });

  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.locator('fauve-chat-composer .attachments')).toHaveCount(0);
  const sent = page.locator('ol.transcript > li.user', { hasText: 'Three screens and the log' });
  await expect(sent.locator('fauve-message-attachments img')).toHaveCount(3);
  await expect(sent).toContainText('crash-report-2026-12-05-fauve-desktop.log');

  const messageId = await sent.getAttribute('data-message-id');
  const bots = (await (await page.request.get(`${gatewayUrl}/v1/bots`)).json()) as {
    bots: { id: string; name: string }[];
  };
  const botId = bots.bots.find((bot) => bot.name === name)?.id ?? '';
  const listed = await page.request.get(`${gatewayUrl}/v1/bots/${botId}/messages`);
  const { messages } = (await listed.json()) as {
    messages: { id: string; attachments?: { name: string; kind: string }[] }[];
  };
  expect(messages.find((message) => message.id === messageId)?.attachments).toEqual([
    expect.objectContaining({ name: 'image.png', kind: 'image' }),
    expect.objectContaining({ name: 'image (2).png', kind: 'image' }),
    expect.objectContaining({ name: 'image (3).png', kind: 'image' }),
    expect.objectContaining({ name: 'crash-report-2026-12-05-fauve-desktop.log', kind: 'file' }),
  ]);
  await expect(page.locator('ol.transcript > li.assistant').last()).toContainText(
    'Three screens and the log',
  );
  await sent.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath('chat-sent.png') });
});
