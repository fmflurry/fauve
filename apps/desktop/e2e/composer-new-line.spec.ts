import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  expect,
  test,
  type APIRequestContext,
  type Locator,
  type Page,
  type Request,
} from '@playwright/test';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';
const reportDir = process.env['FAUVE_E2E_REPORT_DIR'];

async function connect(page: Page, preferences: Record<string, string> = {}): Promise<void> {
  await page.addInitScript((entries) => {
    for (const [key, value] of Object.entries(entries)) {
      localStorage.setItem(key, value);
    }
  }, preferences);
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.dot.live')).toHaveAttribute('aria-label', 'Connected');
}

async function post<T>(request: APIRequestContext, route: string, data: unknown): Promise<T> {
  const response = await request.post(`${gatewayUrl}${route}`, { data });
  expect(response.ok(), `${route} ${response.status()}`).toBe(true);
  return (await response.json()) as T;
}

function nameTag(): string {
  return `${test.info().project.name} ${test.info().retry}`;
}

async function openGolem(page: Page, preferences: Record<string, string> = {}): Promise<Locator> {
  const name = `Nova ${nameTag()} ${test.info().testId.slice(-8)}`;
  await post(page.request, '/v1/bots', { name });
  await connect(page, preferences);
  await page.locator('aside').getByRole('button', { name, exact: true }).click();
  await expect(
    page.getByText('Start a conversation with ' + name + '.', { exact: true }),
  ).toBeVisible();
  return composerField(page);
}

function composerField(page: Page): Locator {
  return page.locator('fauve-chat-composer [role="textbox"]');
}

type Lines = { readonly caretLine: number | null; readonly drawnLines: number };

async function drawnCaretLine(page: Page, field: Locator): Promise<number | null> {
  await field.evaluate((editor) => {
    (editor as HTMLElement).style.caretColor = 'rgb(255, 0, 0)';
  });
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const png = (await field.screenshot({ caret: 'initial' })).toString('base64');
    const line = await field.evaluate(async (editor, data) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext('2d');
      if (context === null) {
        return null;
      }
      context.drawImage(image, 0, 0);
      const pixels = context.getImageData(0, 0, image.width, image.height).data;
      let top = Infinity;
      let bottom = -Infinity;
      for (let y = 0; y < image.height; y += 1) {
        for (let x = 0; x < image.width; x += 1) {
          const at = (y * image.width + x) * 4;
          const [red, green, blue] = [pixels[at] ?? 0, pixels[at + 1] ?? 0, pixels[at + 2] ?? 0];
          if (red > 180 && green < 80 && blue < 80) {
            top = Math.min(top, y);
            bottom = Math.max(bottom, y);
          }
        }
      }
      if (top === Infinity) {
        return null;
      }
      const scale = image.width / editor.getBoundingClientRect().width;
      const style = getComputedStyle(editor);
      const middle = (top + bottom) / 2 / scale - parseFloat(style.paddingTop);
      return Math.floor(middle / parseFloat(style.lineHeight)) + 1;
    }, png);
    if (line !== null) {
      return line;
    }
    await page.waitForTimeout(100);
  }
  return null;
}

async function drawnLines(field: Locator): Promise<number> {
  return field.evaluate((editor) => {
    const style = getComputedStyle(editor);
    const lineHeight = parseFloat(style.lineHeight);
    const top = editor.getBoundingClientRect().top + parseFloat(style.paddingTop);
    const all = document.createRange();
    all.selectNodeContents(editor);
    const rects = [...all.getClientRects()].filter((rect) => rect.height > 0);
    const bottom = Math.max(top, ...rects.map((rect) => rect.bottom));
    return Math.max(1, Math.round((bottom - top) / lineHeight));
  });
}

const twoLines: Lines = { caretLine: 2, drawnLines: 2 };

async function measure(page: Page, field: Locator, name: string): Promise<Lines> {
  const lines: Lines = {
    caretLine: await drawnCaretLine(page, field),
    drawnLines: await drawnLines(field),
  };
  if (reportDir !== undefined) {
    const browser = test.info().project.name;
    mkdirSync(reportDir, { recursive: true });
    writeFileSync(path.join(reportDir, `${browser}-${name}.json`), JSON.stringify(lines));
    const composer = field.locator('xpath=ancestor::form[1]');
    const target = (await composer.count()) > 0 ? composer : field;
    await target.screenshot({
      path: path.join(reportDir, `${browser}-${name}.png`),
      caret: 'initial',
    });
  }
  return lines;
}

async function sentText(page: Page, send: () => Promise<void>): Promise<string> {
  const request: Promise<Request> = page.waitForRequest(
    (candidate) =>
      candidate.method() === 'POST' &&
      /\/v1\/(bots|channels)\/[^/]+\/messages$/.test(new URL(candidate.url()).pathname),
  );
  await send();
  const body = (await request).postDataJSON() as { content?: string; text?: string };
  return body.content ?? body.text ?? '';
}

test.use({ deviceScaleFactor: 2 });

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
});

test('one Shift+Enter at the end of the draft shows the new line, with the caret on it', async ({
  page,
}) => {
  const field = await openGolem(page);
  await field.pressSequentially('hello');
  await field.press('Shift+Enter');
  expect(await measure(page, field, 'shift-enter')).toEqual(twoLines);

  await field.pressSequentially('world');
  expect(await measure(page, field, 'shift-enter-typed')).toEqual(twoLines);
  await expect(field.locator('br[data-draft-end]')).toHaveCount(0);
  expect(await sentText(page, () => field.press('Enter'))).toBe('hello\nworld');
});

test('a break that ends the draft is not sent', async ({ page }) => {
  const field = await openGolem(page);
  await field.pressSequentially('hello');
  await field.press('Shift+Enter');
  await expect(field.locator('br[data-draft-end]')).toHaveCount(1);
  expect(await sentText(page, () => field.press('Enter'))).toBe('hello');
});

test('a break in the middle of the draft is unchanged', async ({ page }) => {
  const field = await openGolem(page);
  await field.pressSequentially('hello');
  await field.press('ArrowLeft');
  await field.press('ArrowLeft');
  await field.press('Shift+Enter');
  await expect(field).toHaveText('hel\nlo');
  await expect(field.locator('br[data-draft-end]')).toHaveCount(0);
  expect(await measure(page, field, 'middle')).toEqual(twoLines);
});

test('Enter shows the new line at once where the device sends with ⌘ Enter', async ({ page }) => {
  const field = await openGolem(page, { 'fauve.sendShortcut': 'mod-enter' });
  await field.pressSequentially('hello');
  await field.press('Enter');
  expect(await measure(page, field, 'enter-mod-enter')).toEqual(twoLines);
});

test('Vim o on the last line shows the line it opens at once, and O opens one above', async ({
  page,
}) => {
  const field = await openGolem(page, { 'fauve.vimKeys': 'true' });
  await field.pressSequentially('hello');
  await field.press('Escape');
  await expect(field).toHaveAttribute('data-vim', 'normal');
  await field.press('o');
  expect(await measure(page, field, 'vim-o')).toEqual(twoLines);

  await field.press('Escape');
  await expect(field).toHaveAttribute('data-vim', 'normal');
  await field.press('u');
  await expect(field.locator('br[data-draft-end]')).toHaveCount(0);
  await expect.poll(() => drawnLines(field)).toBe(1);
  await field.press('Control+r');
  await expect(field.locator('br[data-draft-end]')).toHaveCount(1);
  expect(await measure(page, field, 'vim-redo')).toEqual(twoLines);

  await field.press('u');
  await field.press('O');
  await field.pressSequentially('top');
  await expect(field.locator('br[data-draft-end]')).toHaveCount(0);
  expect(await measure(page, field, 'vim-capital-o')).toEqual({ caretLine: 1, drawnLines: 2 });
});

test('a pasted text that ends with a break shows the line it ends with', async ({ page }) => {
  const field = await openGolem(page);
  await field.pressSequentially('one ');
  await field.evaluate((editor) => {
    const data = new DataTransfer();
    data.setData('text/plain', 'two\n');
    const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', { value: data });
    editor.dispatchEvent(event);
  });
  expect(await measure(page, field, 'paste')).toEqual(twoLines);
  expect(await sentText(page, () => field.press('Enter'))).toBe('one two');
});

test('a break after a golem card shows the new line, and the card is sent as its @name', async ({
  page,
  request,
}) => {
  const name = `Vega ${nameTag()}`;
  await post(request, '/v1/bots', { name });
  const field = await openGolem(page);
  await field.pressSequentially(`ask @${name.slice(0, -1)}`);
  await expect(page.getByRole('listbox').getByRole('option').first()).toBeVisible();
  await field.press('Tab');
  await expect(field.locator('.golem-tag')).toHaveCount(1);
  await field.press('Shift+Enter');
  expect(await measure(page, field, 'mention')).toEqual(twoLines);
  await field.pressSequentially('now');
  expect(await sentText(page, () => field.press('Enter'))).toBe(`ask @${name} \nnow`);
});

test('one Shift+Enter in a channel shows the new line at once', async ({ page, request }) => {
  const tag = nameTag();
  const bearer = await post<{ id: string }>(request, '/v1/bots', { name: `Lyra ${tag}` });
  const channel = await post<{ id: string }>(request, '/v1/channels', {
    title: `New line ${tag}`,
    bearerId: bearer.id,
    participants: [],
  });
  await connect(page);
  await page.goto(`/channels/${channel.id}`);
  const field = composerField(page);
  await field.click();
  await field.pressSequentially('first');
  await field.press('Shift+Enter');
  expect(await measure(page, field, 'channel')).toEqual(twoLines);
  await field.pressSequentially('second');
  expect(await sentText(page, () => field.press('Enter'))).toBe('first\nsecond');
});

test('Vim stays below the writing area and actions stay centered as the draft grows', async ({
  page,
}) => {
  const field = await openGolem(page, { 'fauve.vimKeys': 'true' });
  const composer = page.locator('fauve-chat-composer form');
  const mode = composer.getByRole('button', { name: /Vim .* mode/ });
  await expect(mode).toHaveText('INSERT');
  const checkLayout = async () => {
    // Read one frame, including while the conversation is sliding into place.
    const bounds = await field.evaluate((editor) => {
      const form = editor.closest('form')!;
      const { top, bottom, height, width } = editor.getBoundingClientRect();
      const badgeTop = form.querySelector('.vim-mode')!.getBoundingClientRect().top;
      const actions = form.querySelectorAll('.photo-button, .mic, .call, .send, .stop');
      const offsets = Array.from(actions, (action) => {
        const rect = action.getBoundingClientRect();
        return Math.abs(rect.top + rect.height / 2 - (top + height / 2));
      });
      return { bottom, height, width, badgeTop, offsets };
    });
    expect(bounds.badgeTop).toBeGreaterThanOrEqual(bounds.bottom - 1);
    expect(bounds.offsets.length).toBeGreaterThanOrEqual(2);
    for (const offset of bounds.offsets) expect(offset).toBeLessThan(1);
    return bounds;
  };
  const blank = await checkLayout();
  await field.pressSequentially('A draft');
  expect((await checkLayout()).height).toBe(blank.height);
  for (let i = 0; i < 6; i++) await field.press('Shift+Enter');
  const expanded = await checkLayout();
  expect(expanded.height).toBeGreaterThan(blank.height + 100);
  await mode.click();
  await expect(mode).toHaveText('NORMAL');
  await expect(field).toBeFocused();
  expect((await checkLayout()).width).toBe(blank.width);
  await composer.getByRole('button', { name: 'Resize message field' }).press('ArrowUp');
  await expect.poll(async () => (await checkLayout()).height).toBeGreaterThan(expanded.height);
});
