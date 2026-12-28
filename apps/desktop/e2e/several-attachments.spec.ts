import { expect, test, type Page } from '@playwright/test';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';

async function pasteScreenshot(page: Page, colour: string): Promise<void> {
  await page.getByRole('textbox', { name: 'Message' }).evaluate(async (field, fill) => {
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 180;
    const context = canvas.getContext('2d');
    if (context === null) {
      throw new Error('no canvas');
    }
    context.fillStyle = fill;
    context.fillRect(0, 0, 320, 180);
    context.fillStyle = '#fff';
    context.font = 'bold 28px sans-serif';
    context.fillText(fill, 24, 100);
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'));
    if (blob === null) {
      throw new Error('no png');
    }
    const data = new DataTransfer();
    data.items.add(new File([blob], 'image.png', { type: 'image/png' }));
    field.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
    );
  }, colour);
}

test('two pasted screenshots and a file each wait with a preview and all go in one message', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1100, height: 760 });
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.dot.live')).toHaveAttribute('aria-label', 'Connected');
  await page.locator('aside').getByRole('button', { name: 'Medic', exact: true }).click();

  await pasteScreenshot(page, '#ea580c');
  await expect(page.locator('fauve-chat-composer .attachments .image-preview')).toHaveCount(1);
  await pasteScreenshot(page, '#2563eb');
  await expect(page.locator('fauve-chat-composer .attachments .image-preview')).toHaveCount(2);
  const sources = await page
    .locator('.attachments .image-preview img')
    .evaluateAll((images) => images.map((image) => (image as HTMLImageElement).src));
  expect(new Set(sources).size).toBe(2);

  await page.locator('input[type="file"]:not([accept])').setInputFiles([
    {
      name: 'login-trace.log',
      mimeType: 'text/plain',
      buffer: Buffer.from('POST /login 500\nTypeError: session is undefined\n'),
    },
    {
      name: 'notes.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n'),
    },
  ]);
  await expect(page.locator('fauve-chat-composer .attachments .file-chip')).toHaveCount(2);
  await page.getByRole('textbox', { name: 'Message' }).fill('Before and after, with the trace');
  await expect(page.locator('fauve-chat-composer .attachments > li')).toHaveCount(4);
  await page.locator('fauve-chat-composer').screenshot({
    path: testInfo.outputPath('composer-four-waiting.png'),
  });

  await page.getByRole('button', { name: 'Remove notes.pdf' }).click();
  await expect(page.locator('fauve-chat-composer .attachments > li')).toHaveCount(3);
  await expect(page.locator('fauve-chat-composer .attachments .image-preview')).toHaveCount(2);
  await page.screenshot({ path: testInfo.outputPath('composer-three-waiting.png') });

  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.locator('fauve-chat-composer .attachments')).toHaveCount(0);
  const sent = page.locator('ol.transcript > li.user', {
    hasText: 'Before and after, with the trace',
  });
  await expect(sent.locator('fauve-message-attachments img')).toHaveCount(2);
  await expect(sent).toContainText('login-trace.log');
  const messageId = await sent.getAttribute('data-message-id');
  const bots = (await (await page.request.get(`${gatewayUrl}/v1/bots`)).json()) as {
    bots: { id: string; name: string }[];
  };
  const botId = bots.bots.find((bot) => bot.name === 'Medic')?.id ?? '';
  const listed = await page.request.get(`${gatewayUrl}/v1/bots/${botId}/messages`);
  const { messages } = (await listed.json()) as {
    messages: { id: string; attachments?: { name: string; kind: string }[] }[];
  };
  expect(messages.find((message) => message.id === messageId)?.attachments).toEqual([
    expect.objectContaining({ name: 'image.png', kind: 'image' }),
    expect.objectContaining({ name: 'image (2).png', kind: 'image' }),
    expect.objectContaining({ name: 'login-trace.log', kind: 'file' }),
  ]);
  await expect(page.locator('ol.transcript > li.assistant').last()).toContainText(
    'Before and after, with the trace',
  );
  await sent.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath('chat-three-sent.png') });
});
