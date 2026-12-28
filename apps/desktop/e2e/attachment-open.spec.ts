import { expect, test, type Page } from '@playwright/test';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';

const reportHtml = `<!doctype html><html><head><title>Quarterly report</title>
<style>body{font:16px system-ui;margin:2rem;background:#f8fafc;color:#0f172a}h1{color:#4f46e5}</style>
</head><body><h1>Quarterly report</h1><p id="state">Static page, as the golem wrote it.</p>
<script>document.getElementById('state').textContent = 'A script ran';</script></body></html>`;

async function pasteImage(chat: Page): Promise<void> {
  await chat.getByRole('textbox', { name: 'Message' }).evaluate(async (field) => {
    const canvas = document.createElement('canvas');
    canvas.width = 360;
    canvas.height = 200;
    const context = canvas.getContext('2d');
    if (context === null) {
      throw new Error('no canvas');
    }
    context.fillStyle = '#4f46e5';
    context.fillRect(0, 0, 360, 200);
    context.fillStyle = '#fff';
    context.font = 'bold 30px sans-serif';
    context.fillText('chart.png', 24, 110);
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'));
    if (blob === null) {
      throw new Error('no png');
    }
    const data = new DataTransfer();
    data.items.add(new File([blob], 'chart.png', { type: 'image/png' }));
    field.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
    );
  });
}

test('New tab opens a page scriptless, text and a picture natively, and a PDF typed', async ({
  page: chat,
  context,
}, testInfo) => {
  await chat.setViewportSize({ width: 1100, height: 820 });
  await chat.goto('/');
  await chat.getByLabel('Gateway URL').fill(gatewayUrl);
  await chat.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(chat.locator('.dot.live')).toHaveAttribute('aria-label', 'Connected');
  await chat.locator('aside').getByRole('button', { name: 'Medic', exact: true }).click();

  await pasteImage(chat);
  await chat.locator('input[type="file"]:not([accept])').setInputFiles([
    { name: 'report.html', mimeType: 'text/html', buffer: Buffer.from(reportHtml) },
    {
      name: 'notes.md',
      mimeType: 'text/markdown',
      buffer: Buffer.from('# Notes\n\nOpened in a tab, as text.\n'),
    },
    {
      name: 'q3.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n'),
    },
  ]);
  await chat.getByRole('textbox', { name: 'Message' }).fill('The files for the review');
  await chat.getByRole('button', { name: 'Send', exact: true }).click();
  const sent = chat.locator('li.user').filter({ hasText: 'The files for the review' });
  await expect(sent.locator('.attachment-card')).toHaveCount(3);
  await expect(sent.locator('fauve-chat-image img')).toBeVisible();

  for (const name of ['report.html', 'notes.md', 'q3.pdf']) {
    await expect(sent.getByRole('button', { name: `Open ${name} in a new tab` })).toHaveText(
      'New tab',
    );
  }
  await sent.locator('.attachment-card').first().hover();
  await sent.screenshot({ path: testInfo.outputPath('chat-cards.png') });

  const [pageTab] = await Promise.all([
    context.waitForEvent('page'),
    sent.getByRole('button', { name: 'Open report.html in a new tab' }).click(),
  ]);
  await pageTab.waitForLoadState();
  expect(pageTab.url()).toContain('/v1/attachments/');
  await expect(pageTab.locator('h1')).toHaveText('Quarterly report');
  await expect(pageTab.locator('#state')).toHaveText('Static page, as the golem wrote it.');
  expect(await pageTab.evaluate(() => window.opener)).toBeNull();
  await pageTab.setViewportSize({ width: 900, height: 360 });
  await pageTab.screenshot({ path: testInfo.outputPath('tab-html.png') });
  await pageTab.close();

  const [textTab] = await Promise.all([
    context.waitForEvent('page'),
    sent.getByRole('button', { name: 'Open notes.md in a new tab' }).click(),
  ]);
  await textTab.waitForLoadState();
  expect(await textTab.evaluate(() => document.contentType)).toBe('text/markdown');
  await expect(textTab.locator('body')).toContainText('Opened in a tab, as text.');
  await textTab.close();

  await sent.locator('fauve-chat-image').hover();
  const [imageTab] = await Promise.all([
    context.waitForEvent('page'),
    sent.getByRole('button', { name: 'Open chart.png in a new tab' }).click(),
  ]);
  await imageTab.waitForLoadState();
  expect(await imageTab.evaluate(() => document.contentType)).toBe('image/png');
  expect(
    await imageTab.locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth),
  ).toBe(360);
  await imageTab.setViewportSize({ width: 900, height: 360 });
  await imageTab.screenshot({ path: testInfo.outputPath('tab-png.png') });
  await imageTab.close();

  const pdfHref = await chat.evaluate(async () => {
    const open = window.open;
    let opened = '';
    window.open = (url?: string | URL) => {
      opened = String(url);
      return null;
    };
    document
      .querySelector<HTMLButtonElement>('button[aria-label="Open q3.pdf in a new tab"]')
      ?.click();
    window.open = open;
    return opened;
  });
  const pdf = await chat.request.get(pdfHref);
  expect(pdf.headers()['content-type']).toBe('application/pdf');
  expect(pdf.headers()['content-disposition']).toMatch(/^inline; filename="q3.pdf"/);
  expect(pdf.headers()['content-security-policy']).toBe("frame-ancestors 'none'");
  const saved = await chat.request.get(`${pdfHref}&download=1`);
  expect(saved.headers()['content-disposition']).toMatch(/^attachment; filename="q3.pdf"/);

  const clip = await chat.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 160;
    canvas.height = 90;
    const context = canvas.getContext('2d');
    if (context === null) {
      throw new Error('no canvas');
    }
    const recorder = new MediaRecorder(canvas.captureStream(10), { mimeType: 'video/webm' });
    const parts: Blob[] = [];
    recorder.ondataavailable = (event) => parts.push(event.data);
    recorder.start();
    for (let frame = 0; frame < 6; frame++) {
      context.fillStyle = `hsl(${frame * 50} 80% 50%)`;
      context.fillRect(0, 0, 160, 90);
      await new Promise((done) => setTimeout(done, 100));
    }
    await new Promise((done) => {
      recorder.onstop = done;
      recorder.stop();
    });
    const bytes = new Uint8Array(await new Blob(parts).arrayBuffer());
    return Array.from(bytes);
  });
  await chat
    .locator('input[type="file"]:not([accept])')
    .setInputFiles([{ name: 'clip.webm', mimeType: 'video/webm', buffer: Buffer.from(clip) }]);
  await chat.getByRole('textbox', { name: 'Message' }).fill('The recording');
  await chat.getByRole('button', { name: 'Send', exact: true }).click();
  const [videoTab] = await Promise.all([
    context.waitForEvent('page'),
    chat.getByRole('button', { name: 'Open clip.webm in a new tab' }).click(),
  ]);
  await videoTab.waitForLoadState();
  await expect
    .poll(() => videoTab.locator('video').evaluate((video: HTMLVideoElement) => video.videoWidth))
    .toBe(160);
  await videoTab.close();

  await sent.getByRole('button', { name: 'Open q3.pdf', exact: true }).click();
  const viewer = chat.locator('fauve-attachment-viewer');
  await expect(viewer.getByRole('button', { name: 'Open q3.pdf in a new tab' })).toBeVisible();
  await viewer
    .locator('[role="dialog"]')
    .screenshot({ path: testInfo.outputPath('viewer-head.png') });
});
