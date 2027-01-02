import { createHmac, randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { createNamedBot } from './create-named-bot';
import { labelContrast } from './label-contrast';

const gatewayDataDir = '/tmp/fauve-e2e';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';
const gatewayHost = new URL(gatewayUrl).host;

async function connectDefault(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.server-status')).toContainText(gatewayHost);
  await expect(page.locator('.dot.live')).toHaveAttribute('aria-label', 'Connected');
}

function layoutSaved(page: Page): Promise<unknown> {
  return page.waitForResponse(
    (response) => response.url().endsWith('/v1/layout') && response.request().method() === 'PUT',
  );
}

/** Tests in the other worker add golems to this gateway, which could move a row before its drag starts. */
async function holdGolemList(page: Page): Promise<() => void> {
  let release = (): void => undefined;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/v1/bots', async (route) => {
    await released;
    await route.continue();
  });
  return release;
}

async function attachWideImage(
  page: Page,
  name: string,
  press: 'click' | 'tap' = 'click',
): Promise<Locator> {
  return attachImage(page, name, { press, width: 1600, height: 900, label: 'Wide' });
}

async function attachImage(
  page: Page,
  name: string,
  picture: { press: 'click' | 'tap'; width: number; height: number; label: string },
): Promise<Locator> {
  const { press, width, height, label } = picture;
  await createNamedBot(page, name);
  const listed = (await (await page.request.get(`${gatewayUrl}/v1/bots`)).json()) as {
    bots: { id: string; name: string }[];
  };
  const bot = listed.bots.filter((entry) => entry.name === name).at(-1);
  if (bot === undefined) {
    throw new Error(`the gateway did not list ${name}`);
  }
  const png = await page.evaluate(
    ([w, h]) => {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const context = canvas.getContext('2d') as CanvasRenderingContext2D;
      context.fillStyle = '#3a6ea5';
      context.fillRect(0, 0, w, h);
      return canvas.toDataURL('image/png').split(',')[1] ?? '';
    },
    [width, height] as const,
  );
  const workspace = path.join(gatewayDataDir, 'workspace', bot.id);
  mkdirSync(workspace, { recursive: true });
  const file = `${label.toLowerCase()}.png`;
  writeFileSync(path.join(workspace, file), Buffer.from(png, 'base64'));
  await page
    .getByLabel('Message', { exact: true })
    .fill(`voici\nATTACH: {"path": "${file}", "name": "${label}"}`);
  await page.getByRole('button', { name: 'Send' })[press]();
  const image = page.getByRole('main').getByAltText(label);
  await imageDrawn(image);
  return image;
}

async function imageDrawn(image: Locator): Promise<void> {
  await expect(image).toBeVisible();
  await expect
    .poll(() => image.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0))
    .toBe(true);
}

function expectSmallWide(width: number | undefined): void {
  expect(width ?? 0).toBeGreaterThan(15 * 16 - 2);
  expect(width ?? 0).toBeLessThanOrEqual(15 * 16 + 1);
}

test('shows the built-in Medic and the connection status', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveTitle('Fauve');
  await expect(page.getByRole('button', { name: 'Connect', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Settings' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Create agent' })).toHaveCount(0);
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Settings' })).toBeVisible();
  await expect(page.locator('aside').getByText('Medic', { exact: true })).toBeVisible();
  await expect(page.getByText('No agents yet, create one')).toHaveCount(0);
  await expect(page.locator('.server-status')).toContainText(gatewayHost);
  await expect(page.locator('.dot.live')).toHaveAttribute('aria-label', 'Connected');
  await expect(
    page.locator('aside li', { hasText: 'Medic' }).getByText('Built-in', { exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel('Gateway URL')).toHaveCount(0);
});

test('resizes, hides, searches, pins, and marks a bot unread', async ({ page }) => {
  await connectDefault(page);
  const aside = page.locator('aside');
  const handle = page.getByRole('separator', { name: 'Resize side panel' });
  const box = await handle.boundingBox();
  if (box === null) {
    throw new Error('sidebar handle has no box');
  }
  await page.mouse.move(box.x + box.width / 2, box.y + 30);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 120, box.y + 30);
  await page.mouse.up();
  const widened = await aside.evaluate((element) => element.getBoundingClientRect().width);
  expect(widened).toBeGreaterThan(320);
  await page.reload();
  await expect(aside).toBeVisible();
  const kept = await aside.evaluate((element) => element.getBoundingClientRect().width);
  expect(kept).toBeGreaterThan(320);

  const listToggle = page.getByRole('button', { name: /^(Show|Hide) side panel$/ });
  await expect(page.locator('nav[aria-label="Navigation"]')).toHaveCount(0);
  await expect(listToggle).toHaveAttribute('aria-pressed', 'true');
  await listToggle.click();
  await expect(aside).toBeHidden();
  await expect(listToggle).toHaveAttribute('aria-pressed', 'false');
  await expect(listToggle).toHaveAccessibleName('Show side panel');
  await page.keyboard.press('Control+b');
  await expect(aside).toBeVisible();
  await expect(listToggle).toHaveAttribute('aria-expanded', 'true');
  await expect(aside.getByRole('link', { name: 'Settings' })).toBeVisible();
  await listToggle.click();
  await page.reload();
  await expect(aside).toBeHidden();
  await listToggle.click();

  const run = `${test.info().repeatEachIndex}.${test.info().retry}`;
  const maple = `Maple ${run}`;
  const cedar = `Cedar ${run}`;
  const group = `Tech ${run}`;
  await createNamedBot(page, maple);
  await createNamedBot(page, cedar, 'Tree facts');
  const cedarTag = page
    .locator('aside li')
    .filter({ has: page.getByRole('button', { name: cedar, exact: true }) })
    .locator('.tag');
  await expect(cedarTag).toHaveText('Tree facts');
  await page.getByLabel('Search agents').fill('ced');
  await expect(page.getByRole('button', { name: cedar, exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: maple, exact: true })).toBeHidden();
  await page.getByLabel('Search agents').fill('');

  const pinSaved = layoutSaved(page);
  await page.getByRole('button', { name: `Pin ${maple}`, exact: true }).click();
  const pinned = page.getByRole('region', { name: 'Pinned agents' });
  await expect(pinned.getByRole('button', { name: maple, exact: true })).toBeVisible();
  await pinSaved;
  await page.reload();
  await expect(pinned.getByRole('button', { name: maple, exact: true })).toBeVisible();
  await page.getByRole('button', { name: `Unpin ${maple}`, exact: true }).click();
  await expect(pinned.getByRole('button', { name: maple, exact: true })).toBeHidden();

  await page.getByRole('button', { name: 'New section', exact: true }).click();
  await page.getByLabel('Section name').fill(group);
  await page.getByRole('button', { name: 'Create section' }).click();
  await expect(page.getByRole('region', { name: group, exact: true })).toBeVisible();
  await page.getByRole('button', { name: cedar, exact: true }).click({ button: 'right' });
  await page
    .getByRole('menu')
    .getByRole('menuitem', { name: `Move to ${group}` })
    .click();
  await expect(
    page
      .getByRole('region', { name: group, exact: true })
      .getByRole('button', { name: cedar, exact: true }),
  ).toBeVisible();

  await page.getByRole('button', { name: `Set description for ${cedar}`, exact: true }).click();
  const descriptionField = page.getByLabel('Agent description', { exact: true });
  await expect(descriptionField).toHaveValue('Tree facts');
  await descriptionField.fill('Forest notes');
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === 'PATCH' &&
      response.request().postData()?.includes('Forest notes') === true,
  );
  await page.getByRole('button', { name: 'Save description' }).click();
  expect((await saved).ok()).toBe(true);
  await expect(cedarTag).toHaveText('Forest notes');

  const listed = await page.request.get(`${gatewayUrl}/v1/bots`);
  const body = (await listed.json()) as { bots: { id: string; name: string }[] };
  const cedarBot = body.bots.find((bot) => bot.name === cedar);
  if (cedarBot === undefined) {
    throw new Error('Cedar was not created');
  }
  const posted = await page.request.post(`${gatewayUrl}/v1/bots/${cedarBot.id}/messages`, {
    data: { content: `unread ping ${run}` },
  });
  expect(posted.ok()).toBe(true);
  await page.reload();
  await expect(page.getByText(`Echo: unread ping ${run}`, { exact: true })).toBeVisible();
  const cedarRow = page.getByRole('region', { name: group, exact: true });
  await expect(cedarRow.getByRole('status', { name: 'Unread' })).toBeVisible();
  await page.getByRole('button', { name: cedar, exact: true }).click();
  await expect(cedarRow.getByRole('status', { name: 'Unread' })).toBeHidden();

  const tab = page.locator('.tabbar button.tab fauve-bot-avatar');
  const resting = await tab.locator('.eyes').evaluate((eyes) => getComputedStyle(eyes).translate);
  await tab.hover({ position: { x: 2, y: 3 } });
  await expect(tab.locator('.eyes')).not.toHaveCSS('translate', resting);
  await page.getByLabel('Message', { exact: true }).hover();
  await expect(tab.locator('.eyes')).toHaveCSS('translate', resting);

  await page.getByLabel('Message', { exact: true }).fill('/do write_file notes/maple.txt hi');
  await page.getByRole('button', { name: 'Send' }).click();
  const awake = cedarRow.locator('fauve-bot-avatar[data-pose="attention"]');
  await expect(awake).toBeVisible();
  await expect(awake.locator('.moss')).toHaveCount(1);
  const glow = await awake.locator('.mark').getAttribute('fill');
  expect(glow).toMatch(/^#[0-9a-f]{6}$/);
  await expect(awake.locator('.eyes')).toHaveAttribute('stroke', glow ?? '');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const animation = await awake
    .locator('.arm-left')
    .evaluate((element) => getComputedStyle(element).animationName);
  expect(animation).toBe('none');
  const card = page.getByRole('region', { name: /^Approval: / });
  await expect(card.locator('[data-signal="approval"]')).toBeVisible();
  expect(
    await card
      .locator('fauve-work-actor')
      .evaluate((actor) => actor.getAnimations({ subtree: true }).length),
  ).toBe(0);
  await card.getByRole('button', { name: 'Deny' }).click();
  await expect(awake).toHaveCount(0);
});

test('creates a bot, sees the echo, and keeps it after reload', async ({ page }) => {
  await connectDefault(page);
  await expect(page.getByText('Gateway external', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Gateway unavailable', { exact: true })).toHaveCount(0);
  await createNamedBot(page, 'Nimbus');
  await page.getByLabel('Message', { exact: true }).fill('hello fauve');
  await page.getByRole('button', { name: 'Send' }).click();
  const transcript = page.getByRole('main');
  await expect(transcript.getByText('hello fauve', { exact: true })).toBeVisible();
  await expect(transcript.getByText('Echo: hello fauve', { exact: true })).toBeVisible();

  await page.reload();
  await page.getByRole('button', { name: 'Nimbus', exact: true }).click();
  await expect(transcript.getByText('Echo: hello fauve', { exact: true })).toBeVisible();
});

test('keeps the preview reply in chat and sends again past a broken history row', async ({
  page,
}) => {
  const name = `Resilient ${test.info().repeatEachIndex}.${test.info().retry}`;
  await connectDefault(page);
  await createNamedBot(page, name);
  const field = page.getByLabel('Message', { exact: true });
  const send = page.getByRole('button', { name: 'Send' });
  const chat = page.getByRole('main');
  await field.fill('first reply');
  await send.click();
  await expect(chat.getByText('Echo: first reply', { exact: true })).toBeVisible();

  await page.route('**/v1/bots/*/messages', async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    const { messages } = (await response.json()) as { messages: unknown[] };
    await route.fulfill({ response, json: { messages: [null, ...messages] } });
  });
  await page.reload();
  const entry = page.locator('aside').getByRole('button', { name, exact: true });
  await expect(entry).toContainText('Echo: first reply');
  await entry.click();
  await expect(chat.getByText('Echo: first reply', { exact: true })).toBeVisible();
  await field.fill('next reply');
  await send.click();
  await expect(chat.getByText('Echo: next reply', { exact: true })).toBeVisible();
  await expect(entry).toContainText('Echo: next reply');
  await expect(page.getByText('Message list is invalid')).toHaveCount(0);
  // The app may still be reading the list, and a read cut by the end of a test fails the next one.
  await page.unrouteAll({ behavior: 'wait' });
});

test('renders a Mermaid diagram in the browser', async ({ page }) => {
  await connectDefault(page);
  await createNamedBot(page, `Diagram ${test.info().repeatEachIndex}.${test.info().retry}`);
  await page
    .getByLabel('Message', { exact: true })
    .fill('Flow\n```mermaid\ngraph LR\n  Start --> Done\n```');
  await page.getByRole('button', { name: 'Send' }).click();
  const diagram = page.locator('fauve-mermaid svg').first();
  await expect(diagram).toBeVisible({ timeout: 15_000 });
  await expect(diagram).toContainText('Start');
  await expect(diagram).toContainText('Done');
});

test('keeps the first Mermaid diagram when a second one is drawn', async ({ page }) => {
  await connectDefault(page);
  await createNamedBot(page, `Two diagrams ${test.info().repeatEachIndex}.${test.info().retry}`);
  const diagrams = page.locator('fauve-mermaid svg');
  for (const [index, [from, to]] of [
    ['Alpha', 'Beta'],
    ['Gamma', 'Delta'],
  ].entries()) {
    await page
      .getByRole('textbox', { name: 'Message', exact: true })
      .fill(`Flow\n\`\`\`mermaid\ngraph LR\n  ${from} --> ${to}\n\`\`\``);
    await page.getByRole('button', { name: 'Send' }).click();
    await expect(page.locator('fauve-mermaid').nth(index)).toContainText(`${from}${to}`, {
      timeout: 15_000,
    });
  }
  await expect(diagrams).toHaveCount(2);
  await expect(diagrams.first()).toContainText('AlphaBeta');
  await expect(diagrams.last()).toContainText('GammaDelta');
});

test('opens an attached file in the viewer and downloads it', async ({ page }) => {
  await connectDefault(page);
  await createNamedBot(page, 'Quill');
  const listed = (await (await page.request.get(`${gatewayUrl}/v1/bots`)).json()) as {
    bots: { id: string; name: string }[];
  };
  const quill = listed.bots.filter((bot) => bot.name === 'Quill').at(-1);
  if (quill === undefined) {
    throw new Error('the gateway did not list Quill');
  }
  const written = await page.request.put(
    `${gatewayUrl}/v1/bots/${quill.id}/workspace/file?path=handoff.md`,
    { data: { text: '# Prochaines fonctionnalités\n\n- aperçu intégré\n' } },
  );
  expect(written.ok()).toBe(true);

  await page
    .getByLabel('Message', { exact: true })
    .fill('voici\nATTACH: {"path": "handoff.md", "name": "Handoff — à lire"}');
  await page.getByRole('button', { name: 'Send' }).click();
  const card = page.locator('.attachment-card', { hasText: 'Handoff — à lire' });
  await expect(card).toBeVisible();

  const pages = page.context().pages().length;
  await card.getByRole('button', { name: 'Open Handoff — à lire', exact: true }).click();
  const viewer = page.getByRole('dialog', { name: 'Handoff — à lire' });
  await expect(viewer.getByRole('heading', { name: 'Prochaines fonctionnalités' })).toBeVisible();
  await expect(viewer.getByRole('listitem')).toHaveText('aperçu intégré');
  await expect(viewer.getByRole('button', { name: 'Close' })).toBeFocused();
  expect(page.context().pages().length).toBe(pages);

  const fromViewer = page.waitForEvent('download');
  await viewer.getByRole('button', { name: 'Download Handoff — à lire' }).click();
  expect((await fromViewer).suggestedFilename()).toBe('Handoff — à lire');

  await page.keyboard.press('Escape');
  await expect(viewer).toHaveCount(0);
  await expect(
    card.getByRole('button', { name: 'Open Handoff — à lire', exact: true }),
  ).toBeFocused();

  const fromCard = page.waitForEvent('download');
  await card.getByRole('button', { name: 'Download Handoff — à lire' }).click();
  expect((await fromCard).suggestedFilename()).toBe('Handoff — à lire');
});

test('copies an attached image and an attached file to the clipboard', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await connectDefault(page);
  const name = `Scribe ${test.info().repeatEachIndex}.${test.info().retry}`;
  const image = await attachWideImage(page, name);

  await image.hover();
  await page.getByRole('button', { name: 'Copy Wide', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Copied Wide', exact: true })).toBeVisible();
  const copied = await page.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    if (item === undefined) {
      throw new Error('the clipboard is empty');
    }
    const bitmap = await createImageBitmap(await item.getType('image/png'));
    return { types: item.types, width: bitmap.width, height: bitmap.height };
  });
  expect(copied).toEqual({ types: ['image/png'], width: 1600, height: 900 });

  const listed = (await (await page.request.get(`${gatewayUrl}/v1/bots`)).json()) as {
    bots: { id: string; name: string }[];
  };
  const scribe = listed.bots.filter((bot) => bot.name === name).at(-1);
  if (scribe === undefined) {
    throw new Error(`the gateway did not list ${name}`);
  }
  const text = '# Prochaines fonctionnalités\n\n- copie dans le presse-papiers\n';
  const written = await page.request.put(
    `${gatewayUrl}/v1/bots/${scribe.id}/workspace/file?path=handoff.md`,
    { data: { text } },
  );
  expect(written.ok()).toBe(true);
  await page
    .getByLabel('Message', { exact: true })
    .fill('voici\nATTACH: {"path": "handoff.md", "name": "Handoff"}');
  await page.getByRole('button', { name: 'Send' }).click();
  const card = page.locator('.attachment-card', { hasText: 'Handoff' });
  await card.getByRole('button', { name: 'Copy Handoff', exact: true }).click();
  await expect(card.getByRole('button', { name: 'Copied Handoff', exact: true })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(text);

  await expect(card.getByRole('button', { name: 'Copy Handoff', exact: true })).toBeVisible();
  await card.getByRole('button', { name: 'Open Handoff', exact: true }).click();
  const viewer = page.getByRole('dialog', { name: 'Handoff' });
  await page.evaluate(() => navigator.clipboard.writeText(''));
  await viewer.getByRole('button', { name: 'Copy Handoff', exact: true }).click();
  await expect(viewer.getByRole('button', { name: 'Copied Handoff', exact: true })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(text);
});

test('keeps the latest message above a growing composer, and scrolls a page preview into view', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await connectDefault(page);
  await createNamedBot(page, 'Folio');
  const listed = (await (await page.request.get(`${gatewayUrl}/v1/bots`)).json()) as {
    bots: { id: string; name: string }[];
  };
  const folio = listed.bots.filter((bot) => bot.name === 'Folio').at(-1);
  if (folio === undefined) {
    throw new Error('the gateway did not list Folio');
  }
  const written = await page.request.put(
    `${gatewayUrl}/v1/bots/${folio.id}/workspace/file?path=sessions.html`,
    {
      data: { text: `<h1>Plusieurs sessions</h1>${'<p>Une session par message.</p>'.repeat(80)}` },
    },
  );
  expect(written.ok()).toBe(true);
  const field = page.getByRole('textbox', { name: 'Message' });
  for (let turn = 0; turn < 6; turn += 1) {
    await field.fill(`tour ${turn}\n${'ligne\n'.repeat(5)}`);
    await page.getByRole('button', { name: 'Send' }).click();
    await expect(page.getByRole('main').getByText(`Echo: tour ${turn}`)).toBeVisible();
  }
  await field.fill('voici\nATTACH: {"path": "sessions.html", "name": "Plusieurs sessions.html"}');
  await page.getByRole('button', { name: 'Send' }).click();
  const card = page.locator('.attachment-card', { hasText: 'Plusieurs sessions.html' });
  await expect(card).toBeVisible();

  const bottomOf = async (locator: Locator): Promise<number> => {
    const box = await locator.boundingBox();
    return box === null ? Number.NaN : box.y + box.height;
  };
  const topOf = async (locator: Locator): Promise<number> =>
    (await locator.boundingBox())?.y ?? Number.NaN;
  const composer = page.locator('fauve-chat-composer');

  await field.fill('Golem peut gérer plusieurs messages en même temps. '.repeat(14));
  await expect
    .poll(async () => (await topOf(composer)) - (await bottomOf(card)))
    .toBeGreaterThanOrEqual(0);

  await field.fill('');
  await card.getByRole('button', { name: 'Preview Plusieurs sessions.html' }).click();
  const preview = page.locator('iframe.attachment-preview');
  const transcript = page.locator('.transcript');
  await expect
    .poll(async () => (await bottomOf(transcript)) - (await bottomOf(preview)))
    .toBeGreaterThanOrEqual(-1);

  await card.getByRole('button', { name: 'Hide Plusieurs sessions.html' }).click();
  await page.setViewportSize({ width: 800, height: 420 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await card.getByRole('button', { name: 'Preview Plusieurs sessions.html' }).click();
  await expect
    .poll(async () => Math.abs((await topOf(preview)) - (await topOf(transcript))))
    .toBeLessThanOrEqual(1);
  expect(await page.evaluate(() => [window.scrollY, document.documentElement.scrollTop])).toEqual([
    0, 0,
  ]);
});

test('opens an attached image over the window, zooms it with the wheel, and drags it', async ({
  page,
}) => {
  await connectDefault(page);
  await createNamedBot(page, `Lens ${test.info().retry}`);
  const listed = (await (await page.request.get(`${gatewayUrl}/v1/bots`)).json()) as {
    bots: { id: string; name: string }[];
  };
  const lens = listed.bots.filter((bot) => bot.name === `Lens ${test.info().retry}`).at(-1);
  if (lens === undefined) {
    throw new Error('the gateway did not list Lens');
  }
  const sheet = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 1000;
    canvas.height = 3000;
    const context = canvas.getContext('2d') as CanvasRenderingContext2D;
    context.fillStyle = '#f5f1e8';
    context.fillRect(0, 0, 1000, 3000);
    return canvas.toDataURL('image/png').split(',')[1] ?? '';
  });
  const workspace = path.join(gatewayDataDir, 'workspace', lens.id);
  mkdirSync(workspace, { recursive: true });
  writeFileSync(path.join(workspace, 'sheet.png'), Buffer.from(sheet, 'base64'));

  await page
    .getByLabel('Message', { exact: true })
    .fill('voici\nATTACH: {"path": "sheet.png", "name": "Sheet"}');
  await page.getByRole('button', { name: 'Send' }).click();
  await page.getByRole('button', { name: 'Open Sheet', exact: true }).click();
  const viewer = page.getByRole('dialog', { name: 'Sheet' });
  await expect(viewer.getByRole('group', { name: 'Zoom' })).toBeVisible();

  const viewport = page.viewportSize() ?? { width: 0, height: 0 };
  const frame = await viewer.boundingBox();
  expect(frame?.width).toBeCloseTo(viewport.width - 32, 0);
  expect(frame?.height).toBeCloseTo(viewport.height - 32, 0);

  const stage = viewer.locator('.stage');
  const image = stage.locator('img');
  await expect(image).toBeVisible();
  const level = viewer.locator('.zoom-level');
  const fitted = await level.textContent();
  const stageBox = await stage.boundingBox();
  const fittedBox = await image.boundingBox();
  if (stageBox === null || fittedBox === null) {
    throw new Error('the stage or its image has no box');
  }
  expect(fittedBox.height).toBeCloseTo(stageBox.height, 0);

  await page.mouse.move(stageBox.x + stageBox.width / 2, stageBox.y + stageBox.height / 2);
  await page.mouse.wheel(0, -600);
  await expect(level).not.toHaveText(fitted ?? '');
  const zoomedBox = await image.boundingBox();
  expect(zoomedBox?.height ?? 0).toBeGreaterThan(fittedBox.height * 2);

  await page.mouse.down();
  await page.mouse.move(stageBox.x + stageBox.width / 2, stageBox.y + stageBox.height / 2 - 150, {
    steps: 5,
  });
  await page.mouse.up();
  const draggedBox = await image.boundingBox();
  expect(draggedBox?.y ?? 0).toBeCloseTo((zoomedBox?.y ?? 0) - 150, 0);

  await viewer.getByRole('button', { name: 'Fit' }).click();
  await expect(level).toHaveText(fitted ?? '');
  await page.keyboard.press('Escape');
  await expect(viewer).toHaveCount(0);
});

test('shows an attached image small, expands it to full size, and folds it into one line', async ({
  page,
}) => {
  await connectDefault(page);
  const image = await attachWideImage(page, `Frame ${test.info().retry}`);
  const small = await image.boundingBox();
  expectSmallWide(small?.width);
  const smallFrame = await page
    .getByRole('button', { name: 'Open Wide', exact: true })
    .boundingBox();
  expect(smallFrame?.width ?? 0).toBeLessThanOrEqual((small?.width ?? 0) + 2);

  await image.hover();
  await page.getByRole('button', { name: 'Full size' }).click();
  await expect(page.getByRole('button', { name: 'Small size' })).toBeVisible();
  const full = await image.boundingBox();
  expect(full?.width ?? 0).toBeGreaterThan((small?.width ?? 0) * 2);

  await page.getByRole('button', { name: 'Hide Wide' }).click();
  await expect(image).toHaveCount(0);
  const line = page.getByRole('button', { name: 'Show image Wide' });
  await expect(line).toBeVisible();
  const lineBox = await line.boundingBox();
  expect(lineBox?.height ?? 100).toBeLessThan(40);

  await line.click();
  await imageDrawn(image);
  expect((await image.boundingBox())?.width).toBeCloseTo(small?.width ?? 0, 0);

  await expect(page.getByRole('button', { name: 'Hide Wide' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(line).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Hide Wide' })).toBeFocused();
});

test('replaces the browser menu with a menu for what was right-clicked', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await connectDefault(page);
  await createNamedBot(page, 'Willow');
  const menu = page.getByRole('menu');

  await page.getByRole('main').click({ button: 'right', position: { x: 5, y: 5 } });
  await expect(menu).toHaveCount(0);

  await page.getByRole('button', { name: 'Willow', exact: true }).click({ button: 'right' });
  await expect(menu.getByRole('menuitem').first()).toHaveText('Open');
  await expect(menu.getByRole('menuitem', { name: 'Pin', exact: true })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Move up' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Set description' })).toBeVisible();
  await expect(menu.getByRole('menuitem').last()).toHaveText('Delete agent…');
  await menu.getByRole('menuitem', { name: 'Pin', exact: true }).click();
  await expect(menu).toHaveCount(0);
  const pinned = page.getByRole('region', { name: 'Pinned agents' });
  await expect(pinned.getByRole('heading', { name: 'Pinned' })).toBeVisible();
  await expect(pinned.getByRole('button', { name: 'Willow', exact: true })).toBeVisible();
  await pinned.getByRole('button', { name: 'Willow', exact: true }).click({ button: 'right' });
  await expect(menu.getByRole('menuitem', { name: 'Unpin' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: /^Move to / })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);

  await page.getByLabel('Message', { exact: true }).fill('copy me');
  await page.getByRole('button', { name: 'Send' }).click();
  await page
    .getByRole('main')
    .getByText('Echo: copy me', { exact: true })
    .dispatchEvent('contextmenu', { button: 2 });
  await menu.getByRole('menuitem', { name: 'Copy message' }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('Echo: copy me');

  const field = page.getByLabel('Message', { exact: true });
  await field.click({ button: 'right' });
  await expect(menu.getByRole('menuitem')).toHaveText(['Paste']);
  await menu.getByRole('menuitem', { name: 'Paste' }).click();
  await expect(field).toHaveText('Echo: copy me');
});

test('tags another golem into the same card the chat shows, and takes it whole', async ({
  page,
}) => {
  await connectDefault(page);
  await createNamedBot(page, 'Tansy');
  await createNamedBot(page, 'Bramble');
  const field = page.getByLabel('Message', { exact: true });
  await field.click();
  await page.keyboard.type('ask @Tan');
  const choices = page.getByRole('listbox');
  await expect(choices.getByRole('option', { name: 'Tansy', exact: true })).toBeVisible();
  await page.keyboard.type('sy');
  await expect(choices).toHaveCount(0);
  const chip = field.locator('.golem-tag');
  await expect(chip).toHaveCount(1);
  await expect(chip.locator('.golem-tag-name')).toHaveText('Tansy');
  await expect(chip).toHaveAttribute('contenteditable', 'false');
  const look = await chip.evaluate((element) => {
    const styles = getComputedStyle(element);
    return { radius: styles.borderRadius, glow: styles.getPropertyValue('--bot-edge').trim() };
  });
  expect(look.radius).toBe('999px');
  expect(look.glow).not.toBe('');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  await expect(field.locator('.golem-tag')).toHaveCount(0);
  await expect(field).toHaveText('ask');
});

test('golem tags far up a long chat never make the window scroll', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await connectDefault(page);
  await createNamedBot(page, 'Sorrel');
  await createNamedBot(page, 'Yarrow');
  const field = page.getByRole('textbox', { name: 'Message' });
  // Delegation reports can quote the tag again after the direct reply.
  const turns = page.locator('.transcript p').filter({ hasText: /^(?:Echo: )?tour \d+\b/ });
  for (let turn = 0; turn < 5; turn += 1) {
    await field.fill(`tour ${turn} @Sorrel\n${'ligne\n'.repeat(8)}`);
    await page.getByRole('button', { name: 'Send' }).click();
    await expect(turns.locator('.golem-tag')).toHaveCount(2 * (turn + 1));
  }
  const windowScroll = (): Promise<number[]> =>
    page.evaluate(() => [
      document.documentElement.scrollHeight,
      window.innerHeight,
      window.scrollY,
    ]);
  expect(await windowScroll()).toEqual([720, 720, 0]);
  const transcript = page.locator('.transcript');
  const distanceToEnd = (): Promise<number> =>
    transcript.evaluate((list) => list.scrollHeight - list.clientHeight - list.scrollTop);
  await expect.poll(distanceToEnd).toBe(0);
  await transcript.hover();
  await page.mouse.wheel(0, -600);
  await expect.poll(distanceToEnd).toBeGreaterThan(0);
  await page.mouse.wheel(0, 4000);
  await expect.poll(distanceToEnd).toBe(0);
  expect((await windowScroll())[2]).toBe(0);

  await field.fill(`${'ligne\n'.repeat(30)}fin @Sorrel`);
  await expect(field.locator('.golem-tag')).toHaveCount(1);
  await field.evaluate((editor) => {
    editor.scrollTop = 0;
  });
  expect(await windowScroll()).toEqual([720, 720, 0]);
});

test('vim keys draw a block cursor in normal mode and select in visual mode', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('fauve.vimKeys', 'true'));
  await connectDefault(page);
  await createNamedBot(page, 'Tansy');
  const field = page.getByLabel('Message', { exact: true });
  await field.click();
  await page.keyboard.type('hello world');
  const caretColor = () => field.evaluate((element) => getComputedStyle(element).caretColor);
  const block = () =>
    page.evaluate(() =>
      [...(CSS.highlights.get('vim-cursor') ?? [])].map((range) => range.toString()),
    );
  await expect(page.getByRole('button', { name: 'Vim insert mode, switch to normal' })).toHaveText(
    'INSERT',
  );
  expect(await caretColor()).not.toBe('rgba(0, 0, 0, 0)');
  expect(await block()).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(field).toHaveAttribute('data-vim-block', '');
  expect(await block()).toEqual(['d']);
  expect(await caretColor()).toBe('rgba(0, 0, 0, 0)');
  await page.keyboard.type('0');
  expect(await block()).toEqual(['h']);
  await page.keyboard.type('vll');
  await expect(field).toHaveAttribute('data-vim', 'visual');
  expect(await page.evaluate(() => getSelection()?.toString())).toBe('hel');
  expect(await block()).toEqual([]);
  await page.keyboard.type('d');
  await expect(field).toHaveText('lo world');
  await expect(field).toHaveAttribute('data-vim', 'normal');
  expect(await block()).toEqual(['l']);
  await page.keyboard.type('wviw');
  expect(await page.evaluate(() => getSelection()?.toString())).toBe('world');
  await page.keyboard.type('c');
  await page.keyboard.type('there');
  await page.keyboard.press('Escape');
  await expect(field).toHaveText('lo there');
  await page.keyboard.type('0cte');
  await page.keyboard.type('X');
  await page.keyboard.press('Escape');
  await expect(field).toHaveText('Xere');
  await page.keyboard.type('gUiw');
  await expect(field).toHaveText('XERE');
  await page.keyboard.type('0x.');
  await expect(field).toHaveText('RE');
});

test('keeps the caret beside a golem card through Backspace and the arrow keys', async ({
  page,
}) => {
  await connectDefault(page);
  await createNamedBot(page, 'Tansy');
  await createNamedBot(page, 'Bramble');
  const field = page.getByLabel('Message', { exact: true });
  await field.click();
  await page.keyboard.type('tell @Tansy');
  const chip = field.locator('.golem-tag');
  await expect(chip).toHaveCount(1);
  const caretLeft = (): Promise<number> =>
    page.evaluate(() => {
      const range = document.getSelection()?.getRangeAt(0);
      const box = range?.getClientRects()[0];
      return box === undefined ? -1 : box.left;
    });
  const edges = async (): Promise<{ left: number; right: number }> => {
    const box = await chip.boundingBox();
    if (box === null) {
      throw new Error('the card has no box');
    }
    return { left: box.x, right: box.x + box.width };
  };
  await page.keyboard.press('Backspace');
  await expect(chip).toHaveCount(1);
  const card = await edges();
  const afterCard = await caretLeft();
  expect(afterCard).toBeGreaterThanOrEqual(card.right - 1);
  expect(afterCard).toBeLessThan(card.right + 8);
  await page.keyboard.press('ArrowLeft');
  const beforeCard = await caretLeft();
  expect(beforeCard).toBeGreaterThan(0);
  expect(beforeCard).toBeLessThanOrEqual(card.left + 1);
  await page.keyboard.press('ArrowLeft');
  const inWord = await caretLeft();
  expect(inWord).toBeGreaterThan(0);
  expect(inWord).toBeLessThan(beforeCard);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  expect(await caretLeft()).toBe(afterCard);
  await page.keyboard.press('ArrowRight');
  expect(await caretLeft()).toBe(afterCard);
  await page.keyboard.type('!');
  expect(await field.evaluate((element) => element.textContent)).toBe('tell @Tansy!');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  await expect(chip).toHaveCount(0);
  await expect(field).toHaveText('tell');
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.press('Backspace');
  await page.keyboard.type('@Tansy');
  await expect(chip).toHaveCount(1);
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  const start = await edges();
  const atStart = await caretLeft();
  expect(atStart).toBeGreaterThan(0);
  expect(atStart).toBeLessThanOrEqual(start.left + 1);
  await page.keyboard.type('hi ');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.type('there');
  expect(await field.evaluate((element) => element.textContent)).toBe('hi @Tansy there');
});

test('reacts to, replies to, and deletes a message', async ({ page }) => {
  await connectDefault(page);
  await createNamedBot(page, 'Rowan');
  const menu = page.getByRole('menu');
  const main = page.getByRole('main');
  const editor = page.getByRole('textbox', { name: 'Message', exact: true });
  await editor.fill('react to me');
  await page.getByRole('button', { name: 'Send' }).click();
  const replyText = page.locator('.rich > p').filter({ hasText: /^Echo: react to me$/ });
  const reply = main.locator('.rich > p').filter({ hasText: /^Echo: react to me$/ });
  await expect(reply).toBeVisible();
  const idle = main.locator('fauve-working-row');
  await expect(idle).toHaveCount(0);

  const row = main.locator('li', { has: replyText });
  const actions = row.locator('.message-actions');
  await expect(actions).toHaveCSS('opacity', '0');
  await row.hover();
  await expect(actions).toHaveCSS('opacity', '1');
  await row.getByRole('button', { name: 'React', exact: true }).click();
  await main.getByRole('group', { name: 'React' }).getByRole('button', { name: '❤️' }).click();
  await expect(main.getByRole('button', { name: 'Remove reaction ❤️' })).toBeVisible();

  await row.hover();
  await row.getByRole('button', { name: 'Reply', exact: true }).click();
  await expect(page.locator('.reply-bar')).toContainText('Echo: react to me');
  await editor.fill('and this');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.locator('.reply-bar')).toHaveCount(0);
  await expect(main.locator('.message-quote')).toHaveText('Echo: react to me');
  await expect(idle).toHaveCount(0);

  await row.hover();
  await row.getByRole('button', { name: 'More actions' }).click();
  await menu.getByRole('menuitem', { name: 'Delete message' }).click();
  await expect(reply).toHaveCount(0);
  await expect(main.locator('.message-quote')).toHaveText('Deleted message');
});

test('shows and hides the time of every message from the message menu', async ({ page }) => {
  await connectDefault(page);
  await createNamedBot(page, 'Wren');
  const menu = page.getByRole('menu');
  const main = page.getByRole('main');
  await page.getByLabel('Message', { exact: true }).fill('what time is it');
  await page.getByRole('button', { name: 'Send' }).click();
  const replyText = page.locator('.rich > p').filter({ hasText: /^Echo: what time is it$/ });
  await expect(
    main.locator('.rich > p').filter({ hasText: /^Echo: what time is it$/ }),
  ).toBeVisible();
  await expect(main.locator('fauve-working-row')).toHaveCount(0);
  const times = main.locator('time.message-time');
  await expect(times).toHaveCount(0);

  const row = main.locator('li', { has: replyText });
  await row.hover();
  await row.getByRole('button', { name: 'More actions' }).click();
  await menu.getByRole('menuitem', { name: 'Show times' }).click();
  await expect(times).toHaveCount(2);
  await expect(times.first()).toHaveText(/\d{1,2}:\d{2}/);
  await expect(times.first()).toHaveAttribute('datetime', /^\d{4}-\d{2}-\d{2}T/);

  await page.reload();
  await page.getByRole('button', { name: 'Wren', exact: true }).click();
  await expect(times).toHaveCount(2);
  await row.hover();
  await row.getByRole('button', { name: 'More actions' }).click();
  await menu.getByRole('menuitem', { name: 'Hide times' }).click();
  await expect(times).toHaveCount(0);
});

test('shows the whole react strip and the new reaction row under the last message', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1100, height: 520 });
  await connectDefault(page);
  await createNamedBot(page, 'Tamsin');
  const main = page.getByRole('main');
  for (const text of ['one', 'two', 'three', 'four', 'last one']) {
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill(text);
    await page.getByRole('button', { name: 'Send' }).click();
    await expect(main.locator('.rich > p').filter({ hasText: `Echo: ${text}` })).toBeVisible();
  }
  await expect(main.locator('fauve-working-row')).toHaveCount(0);
  const row = main.locator('li', {
    has: page.locator('.rich > p').filter({ hasText: /^Echo: last one$/ }),
  });
  await row.hover();
  await row.getByRole('button', { name: 'React', exact: true }).click();
  const strip = main.getByRole('group', { name: 'React' });
  await expect(strip).toBeInViewport({ ratio: 1 });
  await strip.getByRole('button', { name: '👍' }).click();
  await expect(row.locator('.message-reactions')).toBeInViewport({ ratio: 1 });
});

test('Medic asks once per board and applies only the approved change', async ({ page }) => {
  await connectDefault(page);
  await page.locator('aside').getByRole('button', { name: 'Medic', exact: true }).click();
  const names = ['Approved', 'Denied'].map((name) => name + ' ' + randomUUID());
  const actions = names.map(
    (name) => 'ADMIN: ' + JSON.stringify({ action: 'board.create', data: { name } }),
  );
  await page
    .getByRole('textbox', { name: 'Message', exact: true })
    .fill(['Create boards', ...actions].join('\n'));
  await page.getByRole('button', { name: 'Send' }).click();
  // All tests share the one Medic, so its chat can also hold the cards of another test.
  for (const [index, name] of names.entries()) {
    const card = page.getByRole('region', { name: new RegExp('^Approval: .*' + name) });
    await expect(card).toHaveCount(1);
    await expect(card.getByRole('button', { name: /Always allow/ })).toHaveCount(0);
    await card.getByRole('button', { name: index === 0 ? /Approve once/ : /Deny/ }).click();
    await expect(card).toHaveCount(0);
  }
  await expect(page.getByRole('main')).toContainText(
    new RegExp('Created board ' + names[0] + '\\.\\s*Administration denied\\.'),
  );
  const result = await page.request.get(gatewayUrl + '/v1/boards');
  const { boards } = (await result.json()) as { boards: { id: string; name: string }[] };
  const created = boards.filter((board) => names.includes(board.name));
  expect(created.map((board) => board.name)).toEqual([names[0]]);
  for (const board of created) await page.request.delete(gatewayUrl + '/v1/boards/' + board.id);
});

test('asks before a sandbox write and records the decision', async ({ page }) => {
  await connectDefault(page);
  await expect(page.locator('header')).toHaveCount(0);
  await expect(page.locator('.dot.live')).toBeVisible();
  await createNamedBot(page, 'Scribe');
  await page
    .getByLabel('Message', { exact: true })
    .fill('/do write_file notes/hello.txt hello from fauve');
  await page.getByRole('button', { name: 'Send' }).click();

  const card = page.getByRole('region', { name: /^Approval: / });
  await expect(card.getByText('write_file notes/hello.txt (16 bytes)')).toBeVisible();
  await card.getByRole('button', { name: 'Approve once' }).click();
  await expect(
    page.getByRole('main').getByText('Wrote notes/hello.txt in the sandbox.', { exact: true }),
  ).toBeVisible();
  await expect(card).toBeHidden();
});

test('denies a sandbox write from the approval card', async ({ page }) => {
  await connectDefault(page);
  await createNamedBot(page, 'Quill');
  await page.getByLabel('Message', { exact: true }).fill('/do write_file notes/nope.txt secret');
  await page.getByRole('button', { name: 'Send' }).click();
  const card = page.getByRole('region', { name: /^Approval: / });
  await expect(card).toBeVisible();
  await page.getByRole('button', { name: 'Show agent panel' }).click();
  await expect(
    page.getByRole('region', { name: 'Agent panel' }).getByRole('button', { name: /^Approvals/ }),
  ).toHaveCount(0);
  await card.getByRole('button', { name: 'Deny' }).click();
  await expect(
    page.getByRole('main').getByText('Denied write_file.', { exact: true }),
  ).toBeVisible();
});

test('checks provider accounts only while browsing that provider in the model menu', async ({
  page,
}) => {
  const checks: string[] = [];
  await page.route('**/v1/agents', (route) =>
    route.fulfill({
      json: {
        agents: [
          { id: 'claude', label: 'Claude Code', installed: true, installHint: null },
          { id: 'opencode', label: 'OpenCode', installed: true, installHint: null },
        ],
      },
    }),
  );
  const models = (provider: string, id: string, label: string) => ({
    provider,
    models: [{ id, label }],
    defaultId: id,
    efforts: [],
    defaultEffort: null,
  });
  await page.route('**/v1/bots/*/models', (route) =>
    route.fulfill({ json: models('claude', 'opus', 'Opus') }),
  );
  await page.route('**/v1/models?agent=*', (route) =>
    route.fulfill({ json: models('opencode', 'kimi', 'Kimi') }),
  );
  await page.route('**/v1/agents/*/sign-ins', (route) => {
    const agent = new URL(route.request().url()).pathname.split('/')[3] ?? '';
    checks.push(agent);
    const go = {
      id: 'opencode-go',
      label: 'OpenCode Go',
      signedIn: false,
      keyUrl: 'https://opencode.ai/go',
    };
    return route.fulfill({ json: { signIns: agent === 'opencode' ? [go] : [] } });
  });
  await connectDefault(page);
  await createNamedBot(page, 'Account check');
  const chip = page.getByRole('button', { name: /^Model: .*Opus/ });
  await expect(chip).toBeVisible();
  expect(checks).toEqual([]);
  await chip.click();
  await expect.poll(() => checks).toEqual(['claude']);
  const menu = page.locator('#fauve-model-menu');
  await menu.getByRole('button', { name: 'OpenCode' }).click();
  await expect(menu.getByText(/Sign in to OpenCode Go/)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  expect(checks).toEqual(['claude', 'opencode']);
});

test('shows a fact saved for every golem where its Memory saved row leads', async ({ page }) => {
  await connectDefault(page);
  await createNamedBot(page, 'Cousins');
  const main = page.getByRole('main');
  const fact = `The owner has a cousin named Leo ${randomUUID().slice(0, 8)}.`;
  await page
    .getByRole('textbox', { name: 'Message' })
    .fill(`mon cousin s'appelle Leo\nREMEMBER SHARED: ${fact}`);
  await page.getByRole('button', { name: 'Send' }).click();
  const card = page.getByRole('region', { name: /^Approval: / });
  await card.getByRole('button', { name: 'Approve once' }).click();
  await main.getByRole('button', { name: 'Memory saved. Open memory' }).click();
  const panel = page.getByRole('region', { name: 'Agent panel' });
  const shared = panel.getByRole('list', { name: 'Shared by every agent' });
  await expect(shared.getByText(fact, { exact: true })).toBeVisible();

  await panel.getByRole('button', { name: 'Agent settings', exact: true }).click();
  const row = panel.locator('.bot-settings').getByRole('button', { name: /^Memory/ });
  await expect(row).toContainText(/\d+ shared/);
  await row.click();
  const saved = shared.getByRole('listitem').filter({ hasText: fact });
  await saved.getByRole('button', { name: 'Remove' }).click();
  await expect(shared.getByText(fact, { exact: true })).toHaveCount(0);
});

test('saves memory and takes over the browser after approval', async ({ page }) => {
  await connectDefault(page);
  await createNamedBot(page, 'Atlas');
  await page.getByRole('button', { name: 'Show agent panel' }).click();
  const panel = page.getByRole('region', { name: 'Agent panel' });
  await panel.getByRole('button', { name: /^Model/ }).click();
  await expect(page.locator('#fauve-model-menu')).toBeVisible();
  await page.keyboard.press('Escape');
  const notifications = panel.getByRole('button', { name: /^Notifications/ });
  await expect(notifications).toContainText('Full');
  await notifications.click();
  const levels = page.locator('#fauve-notify-menu');
  await expect(levels).toBeVisible();
  await levels.getByText('Sparse', { exact: true }).click();
  await expect(levels).toBeHidden();
  await expect(notifications).toContainText('Sparse');
  await panel.getByRole('button', { name: /^Memory/ }).click();
  await expect(panel.getByRole('list', { name: 'Only this agent' })).toContainText(
    'Nothing here yet',
  );

  await page.getByRole('textbox', { name: 'Message' }).fill('/do memory_write the port is 4937');
  await page.getByRole('button', { name: 'Send' }).click();
  const memoryCard = page.getByRole('region', { name: /^Approval: / });
  await memoryCard.getByRole('button', { name: 'Approve once' }).click();
  await expect(
    page.getByRole('main').getByRole('button', { name: 'Memory saved. Open memory' }),
  ).toBeVisible();
  await expect(page.getByRole('main').getByText('Saved memory.', { exact: true })).toHaveCount(0);
  await expect(panel.getByText('the port is 4937', { exact: true })).toBeVisible();
  await panel.getByRole('button', { name: 'Add memory' }).click();
  await panel.getByLabel('New memory').fill('The gateway runs on the Mac mini');
  await panel.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(panel.getByText('The gateway runs on the Mac mini', { exact: true })).toBeVisible();
  await panel.getByRole('button', { name: 'Remove' }).first().click();
  await expect(panel.getByText('the port is 4937', { exact: true })).toHaveCount(0);

  await page
    .getByLabel('Message', { exact: true })
    .fill('/do browser_navigate https://example.com/docs');
  await page.getByRole('button', { name: 'Send' }).click();
  const browserCard = page.getByRole('region', { name: /^Approval: / });
  await browserCard.getByRole('button', { name: 'Approve once' }).click();
  await expect(
    page.getByRole('main').getByText('Opened https://example.com/docs.', { exact: true }),
  ).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Memory', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await panel.getByRole('button', { name: 'Agent settings', exact: true }).click();
  await panel.getByRole('button', { name: /^Browser/ }).click();
  await expect(panel).toContainText('running');
  const live = panel.locator('fauve-browser-live');
  await expect(live.getByRole('status')).toContainText('Live view unavailable');
  await expect(live.getByRole('status')).toContainText('FAUVE_BROWSER_DRIVER=fake');
  await expect(live.getByRole('status')).toContainText('restart the gateway');
  await expect(live.locator('.skeleton')).toHaveCount(0);
  await panel.getByRole('button', { name: 'Take over' }).click();
  const window = page.getByRole('dialog', { name: 'Agent browser' });
  await expect(window).toBeVisible();
  for (const label of ['Back', 'Forward', 'Reload', 'Address', 'Exit full screen']) {
    await expect(window.getByLabel(label, { exact: true })).toBeVisible();
  }
  await expect(
    window.getByRole('status').filter({ hasText: 'Live view unavailable' }),
  ).toBeVisible();
  await expect(panel).toContainText('taken_over');
  await window.getByRole('button', { name: 'Exit full screen' }).click();
  await expect(window).toHaveCount(0);
  await panel.getByRole('button', { name: 'Full screen' }).click();
  await expect(page.getByRole('dialog', { name: 'Agent browser' })).toBeVisible();
  await page
    .getByRole('dialog', { name: 'Agent browser' })
    .getByRole('button', { name: 'Release' })
    .click();
  await expect(page.getByRole('dialog', { name: 'Agent browser' })).toHaveCount(0);
  await expect(panel).toContainText('running');
});

test('deletes the files ticked in a golem’s Files tab, a picture among them', async ({ page }) => {
  await connectDefault(page);
  await createNamedBot(page, 'Tidy');
  const listed = (await (await page.request.get(`${gatewayUrl}/v1/bots`)).json()) as {
    bots: { id: string; name: string }[];
  };
  const tidy = listed.bots.filter((entry) => entry.name === 'Tidy').at(-1);
  if (tidy === undefined) {
    throw new Error('the gateway did not list Tidy');
  }
  const workspace = path.join(gatewayDataDir, 'workspace', tidy.id);
  mkdirSync(workspace, { recursive: true });
  writeFileSync(path.join(workspace, 'emu-screen.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  writeFileSync(path.join(workspace, 'notes.md'), '# keep me');
  writeFileSync(path.join(workspace, 'report.bin'), Buffer.from([0, 1, 2, 3]));

  await page.getByRole('button', { name: 'Show agent panel' }).click();
  const panel = page.getByRole('region', { name: 'Agent panel' });
  await panel.getByRole('button', { name: /^Files/ }).click();
  await panel.getByLabel('Select emu-screen.png').check();
  await panel.getByLabel('Select report.bin').check();
  await expect(panel).toContainText('2 selected');
  await panel.getByRole('button', { name: 'Delete 2 files…' }).click();
  const question = page.getByRole('alertdialog', { name: 'Delete 2 files?' });
  await question.getByRole('button', { name: 'Delete files' }).click();

  await expect(panel.locator('.file-row')).toHaveText([/^notes\.md/]);
  await expect(panel.getByLabel('Select all', { exact: true })).toBeFocused();
  const left = (await (
    await page.request.get(`${gatewayUrl}/v1/bots/${tidy.id}/workspace`)
  ).json()) as { files: { path: string }[] };
  expect(left.files.map((file) => file.path)).toEqual(['notes.md']);
});

test('creates a routine and sends a message after approval', async ({ page }) => {
  await connectDefault(page);
  await createNamedBot(page, 'Relay');
  await page.getByRole('button', { name: 'Show agent panel' }).click();
  await page.getByRole('button', { name: /^Routines/ }).click();
  const routines = page.getByRole('region', { name: 'Routines' });
  await expect(routines).toContainText('No routines');
  await page.getByLabel('Routine name').fill('Hourly');
  await page.getByLabel('Schedule').fill('0 * * * *');
  await page.getByLabel('Routine prompt').fill('check the port');
  await page.getByRole('button', { name: 'Create routine' }).click();
  await expect(routines).toContainText('Hourly');

  await page.getByLabel('Message', { exact: true }).fill('/do send_message ping');
  await page.getByRole('button', { name: 'Send' }).click();
  const card = page.getByRole('region', { name: /^Approval: / });
  await card.getByRole('button', { name: 'Approve once' }).click();
  await expect(page.getByRole('main').getByText('Sent: ping', { exact: true })).toBeVisible();
});

test('shows a device screenshot after the host approves it', async ({ page }) => {
  await connectDefault(page);
  await createNamedBot(page, 'Lens');
  const sent = page.waitForRequest(
    (req) => req.method() === 'POST' && req.url().endsWith('/messages'),
  );
  await page.getByLabel('Message', { exact: true }).fill('/do screenshot');
  await page.getByRole('button', { name: 'Send' }).click();
  const card = page.getByRole('region', { name: /^Approval: / });
  await expect(card.getByText('screenshot', { exact: true })).toBeVisible();
  await card.getByRole('button', { name: 'Approve once' }).click();
  const headers = (await sent).headers();
  const deviceId = headers['x-fauve-device-id'];
  const deviceName = headers['x-fauve-device-name'];
  expect(deviceId).toBe(await page.evaluate(() => localStorage.getItem('fauve.deviceId')));
  expect(deviceName).toBeTruthy();
  await expect(
    page.getByRole('main').getByText(`Queued on ${deviceName}.`, { exact: true }),
  ).toBeVisible();

  const listed = await page.request.get(`${gatewayUrl}/v1/devices/${deviceId}/commands`);
  expect(listed.status(), await listed.text()).toBe(200);
  const body = (await listed.json()) as { commands: { id: string }[] };
  const commandId = body.commands[0]?.id;
  expect(commandId).toBeTruthy();
  const png =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const completed = await page.request.post(
    `${gatewayUrl}/v1/devices/${deviceId}/commands/${commandId}`,
    { data: { result: 'Screenshot captured.', screenshotPng: png } },
  );
  expect(completed.ok()).toBe(true);

  await page.reload();
  await page.getByRole('button', { name: 'Lens', exact: true }).click();
  await expect(
    page.getByRole('main').getByText(`Ran on ${deviceName}: Screenshot captured.`, { exact: true }),
  ).toBeVisible();
  await expect(page.getByAltText('Screenshot from this device')).toBeVisible();
});

test('names a tailscale server and marks it unavailable', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill('https://mini.tailnet.ts.net');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.server-status')).toContainText('mini.tailnet.ts.net');
  await expect(page.locator('.dot')).toHaveAttribute('aria-label', 'Unavailable');
});

test('shows the full gateway address and port on desktop and phone', async ({ page }) => {
  await page.goto('/settings?section=servers');
  const url = page.getByLabel('Gateway URL');
  const address = 'https://studio-workstation.local:4938';
  await url.fill(address);
  for (const width of [1160, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(url).toHaveValue(address);
    await expect
      .poll(() => url.evaluate((input) => input.scrollWidth <= input.clientWidth))
      .toBe(true);
    await expect(page.getByRole('button', { name: 'Add server' })).toBeInViewport();
  }
});

test('saves, switches, and removes gateway servers', async ({ page }) => {
  await connectDefault(page);
  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
  await page.getByRole('button', { name: 'Servers', exact: true }).click();
  await page.getByLabel('Server name').fill('Cabin');
  await page.getByLabel('Gateway URL').fill('https://cabin.example:4937');
  await page.getByLabel('Gateway token').fill('cabin-secret');
  const add = page.getByRole('button', { name: 'Add server' });
  expect(await labelContrast(add)).toBeGreaterThan(4.5);
  await add.click();
  await expect(page.getByText('Cabin', { exact: true })).toBeVisible();
  await expect(page.getByText('Token saved')).toBeVisible();
  const leaked = await page.evaluate(() =>
    `${JSON.stringify(localStorage)}${JSON.stringify(sessionStorage)}`.includes('cabin-secret'),
  );
  expect(leaked).toBe(false);
  expect(await page.evaluate(() => localStorage.getItem('fauve.gatewayToken'))).toBeNull();

  await page.getByRole('button', { name: 'Use Cabin' }).click();
  await expect(page.locator('.row.active')).toContainText('Cabin');

  await page.getByRole('button', { name: 'Edit Cabin' }).click();
  await expect(page.getByLabel('Server name')).toHaveValue('Cabin');
  await page.getByLabel('Server name').fill('Den');
  await page.getByRole('button', { name: 'Save server' }).click();
  await expect(page.getByText('Den', { exact: true })).toBeVisible();
  await expect(page.getByText('Token saved')).toBeVisible();
  await expect(page.getByText('cabin-secret')).toHaveCount(0);

  await page.getByRole('button', { name: 'Remove Den' }).click();
  await expect(page.getByText('Den', { exact: true })).toHaveCount(0);
  await expect(page.locator('.row.active')).toContainText(gatewayHost);
});

test('keeps a message sent while the server is offline and sends it when it is back', async ({
  page,
}) => {
  await connectDefault(page);
  await createNamedBot(page, 'Ferry');
  let offline = true;
  await page.route(`${gatewayUrl}/**`, (route) =>
    offline ? route.abort('connectionrefused') : route.continue(),
  );
  await page.getByLabel('Message', { exact: true }).fill('hello later');
  await page.getByRole('button', { name: 'Send' }).click();
  const main = page.getByRole('main');
  await expect(main.getByText('Not sent yet: waiting for the server')).toBeVisible();
  await expect(page.getByText("is offline. Agents on this server can't reply")).toBeVisible();

  offline = false;
  await expect(main.getByText('Echo: hello later', { exact: true })).toBeVisible({
    timeout: 15_000,
  });
  await expect(main.getByText('Not sent yet: waiting for the server')).toHaveCount(0);
  await expect(main.getByRole('paragraph').filter({ hasText: /^hello later$/ })).toHaveCount(1);
});

test('edits the server settings, which hold what every bot shares', async ({ page }) => {
  await connectDefault(page);
  await createNamedBot(page, 'Quill');
  await page.getByRole('button', { name: 'Show agent panel' }).click();
  const panel = page.getByRole('region', { name: 'Agent panel' });
  await expect(panel.getByRole('button', { name: /^Memory/ })).toBeVisible();
  await expect(panel.getByRole('button', { name: /^Shared memory/ })).toHaveCount(0);

  await page.getByRole('link', { name: 'Settings' }).click();
  await page.getByRole('heading', { name: 'Keyboard', exact: true }).scrollIntoViewIfNeeded();
  await page.getByRole('button', { name: 'This server', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'This server', exact: true })).toBeInViewport();
  const identity = page.getByRole('button', { name: 'Identity', exact: true });
  await expect(identity).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByLabel('Display name')).toBeHidden();
  await identity.press('Enter');
  const name = page.getByLabel('Display name');
  const saveName = async (value: string): Promise<void> => {
    const saved = page.waitForResponse(
      (response) =>
        response.url() === `${gatewayUrl}/v1/settings` && response.request().method() === 'PATCH',
    );
    await name.fill(value);
    await name.press('Enter');
    await name.blur();
    const response = await saved;
    expect(response.ok()).toBe(true);
    expect(await response.json()).toMatchObject({ name: value || null });
    await expect(page.locator('.save-status')).toHaveText('Saved');
    await expect(page.locator('.save-status')).toBeVisible();
  };
  // The other worker shares this server, and looks for its address where the name now stands.
  const macMini = `Mac mini ${gatewayHost}`;
  await saveName(macMini);
  await page.reload();
  await page.getByRole('button', { name: 'This server', exact: true }).click();
  await identity.click();
  await expect(page.getByLabel('Display name')).toHaveValue(macMini);
  await page.getByRole('button', { name: 'Shared by every agent', exact: true }).click();

  const shared = page.getByRole('button', { name: /^Shared memory/ });
  await shared.click();
  await expect(page.getByRole('heading', { name: 'Shared memory' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Back to server settings' })).toBeFocused();
  await page.getByRole('button', { name: 'Back to server settings' }).click();
  await expect(page.getByRole('button', { name: /^Shared memory/ })).toBeFocused();

  await saveName('');
  await expect
    .poll(async () => {
      const response = await page.request.get(`${gatewayUrl}/v1/settings`);
      return ((await response.json()) as { name: string | null }).name;
    })
    .toBeNull();
});

/**
 * Drags a bot the way a hand does: it aims at where the section is now, and waits at the edge of
 * the sidebar while the section is out of view. The other worker shares this server, so the lists
 * can have moved since the last step.
 */
async function dragIntoSection(page: Page, bot: string, section: Locator): Promise<void> {
  const row = page.locator('aside li', {
    has: page.getByRole('button', { name: bot, exact: true }),
  });
  await row.hover({ position: { x: 30, y: 12 } });
  await page.mouse.down();
  await expect(async () => {
    const panel = await page.locator('#fauve-side-panel').boundingBox();
    const foot = await page.locator('#fauve-side-panel .sidebar-foot').boundingBox();
    const list = await section.locator('ul').boundingBox();
    if (panel === null || foot === null || list === null) {
      throw new Error('the sidebar and the section should be on the page');
    }
    const middle = list.y + list.height / 2;
    const y =
      middle < panel.y ? panel.y + 10 : middle > foot.y ? panel.y + panel.height - 10 : middle;
    await page.mouse.move(list.x + 30, y, { steps: 10 });
    await expect(section.locator('.cdk-drag-placeholder')).toBeVisible({ timeout: 250 });
  }).toPass({ intervals: [50], timeout: 15_000 });
  const dropSaved = layoutSaved(page);
  await page.mouse.up();
  await dropSaved;
}

test('drags a bot into a section, and it stays there after a reload', async ({ page }) => {
  await connectDefault(page);
  const run = `${test.info().repeatEachIndex}.${test.info().retry}`;
  const bot = `Drifter ${run}`;
  const section = `Harbor ${run}`;
  await createNamedBot(page, bot);
  await page.getByRole('button', { name: 'New section', exact: true }).click();
  await page.getByLabel('Section name').fill(section);
  await page.getByRole('button', { name: 'Create section' }).click();
  const target = page.getByRole('region', { name: section, exact: true });
  await expect(target.getByText('Drop an agent here')).toBeVisible();

  await dragIntoSection(page, bot, target);
  await expect(target.getByRole('button', { name: bot, exact: true })).toBeVisible();
  await expect(
    page.getByRole('status').filter({ hasText: `Moved ${bot} to ${section}` }),
  ).toBeAttached();

  await page.reload();
  await expect(
    page
      .getByRole('region', { name: section, exact: true })
      .getByRole('button', { name: bot, exact: true }),
  ).toBeVisible();
});

test('scrolls the sidebar to a section out of view while a bot is dragged', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 440 });
  await connectDefault(page);
  const run = `${test.info().repeatEachIndex}.${test.info().retry}`;
  const bot = `Rover ${run}`;
  const section = `Quay ${run}`;
  await createNamedBot(page, bot);
  await page.getByRole('button', { name: 'New section', exact: true }).click();
  await page.getByLabel('Section name').fill(section);
  await page.getByRole('button', { name: 'Create section' }).click();
  const target = page.getByRole('region', { name: section, exact: true });
  await expect(target.getByText('Drop an agent here')).toBeVisible();

  const foot = page.locator('#fauve-side-panel .sidebar-foot');
  const footHeight = (await foot.boundingBox())?.height ?? 0;
  await page.getByRole('button', { name: bot, exact: true }).evaluate((element, covered) => {
    element.scrollIntoView({ block: 'end' });
    element.closest('aside')?.scrollBy(0, covered);
  }, footHeight);
  await expect
    .poll(async () => (await target.locator('ul').boundingBox())?.y ?? 0)
    .toBeGreaterThan((await foot.boundingBox())?.y ?? Infinity);

  await dragIntoSection(page, bot, target);
  await expect(target.getByRole('button', { name: bot, exact: true })).toBeVisible();
  await expect(
    page.getByRole('status').filter({ hasText: `Moved ${bot} to ${section}` }),
  ).toBeAttached();
});

test('keeps the sidebar live after a section is folded while its bot is dragged', async ({
  page,
}) => {
  await connectDefault(page);
  const run = `${test.info().repeatEachIndex}.${test.info().retry}`;
  const bot = `Rambler ${run}`;
  const section = `Cove ${run}`;
  await createNamedBot(page, bot);
  await page.getByRole('button', { name: 'New section', exact: true }).click();
  await page.getByLabel('Section name').fill(section);
  await page.getByRole('button', { name: 'Create section' }).click();
  const target = page.getByRole('region', { name: section, exact: true });
  await expect(target.getByText('Drop an agent here')).toBeVisible();
  await dragIntoSection(page, bot, target);
  const row = target.getByRole('button', { name: bot, exact: true });
  await expect(row).toBeVisible();

  await row.hover({ position: { x: 30, y: 12 } });
  await page.mouse.down();
  await expect(async () => {
    const box = await target.locator('ul').boundingBox();
    if (box === null) {
      throw new Error('the section should be on the page');
    }
    await page.mouse.move(box.x + 60, box.y + box.height / 2, { steps: 10 });
    await expect(target.locator('.cdk-drag-placeholder')).toBeVisible({ timeout: 250 });
  }).toPass({ intervals: [50], timeout: 15_000 });
  const fold = target.getByRole('button', { name: section, exact: true });
  await fold.press('Enter');
  await page.mouse.up();
  await expect(fold).toHaveAttribute('aria-expanded', 'false');
  await expect(row).toHaveCount(0);

  await createNamedBot(page, `Newcomer ${run}`);
  await expect(page.getByRole('button', { name: `Newcomer ${run}`, exact: true })).toBeVisible();
});

test('deletes a bot after asking, and keeps Medic', async ({ page }) => {
  await connectDefault(page);
  const run = `${test.info().repeatEachIndex}.${test.info().retry}`;
  const bot = `Ephemera ${run}`;
  await createNamedBot(page, bot);
  const menu = page.getByRole('menu');
  await page.getByRole('button', { name: bot, exact: true }).click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'Delete agent…' }).click();
  const dialog = page.getByRole('alertdialog', { name: `Delete ${bot}?` });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: bot, exact: true })).toBeVisible();

  await page.getByRole('button', { name: bot, exact: true }).click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'Delete agent…' }).click();
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByRole('button', { name: bot, exact: true })).toHaveCount(0);
  await page.reload();
  await expect(page.locator('aside').getByText(bot, { exact: true })).toHaveCount(0);

  await page.getByRole('button', { name: 'Medic', exact: true }).click({ button: 'right' });
  await expect(menu.getByRole('menuitem', { name: 'Delete agent…' })).toHaveCount(0);
  await page.keyboard.press('Escape');
});

test('drags a bot into an empty Pinned list', async ({ page }) => {
  await connectDefault(page);
  const run = `${test.info().repeatEachIndex}.${test.info().retry}`;
  const bot = `Lodestar ${run}`;
  await createNamedBot(page, bot);
  const pinned = page.getByRole('region', { name: 'Pinned agents' });
  const names = await pinned
    .locator('li .row')
    .evaluateAll((rows) => rows.map((row) => row.getAttribute('aria-label') ?? ''));
  for (const name of names) {
    const unpinSaved = layoutSaved(page);
    await page.getByRole('button', { name: `Unpin ${name}`, exact: true }).click();
    await expect(pinned.getByRole('button', { name, exact: true })).toHaveCount(0);
    await unpinSaved;
  }
  await expect(pinned.locator('li.cdk-drag')).toHaveCount(0);
  await page.reload();
  await expect(page.locator('.dot.live')).toHaveAttribute('aria-label', 'Connected');
  await expect(page.getByRole('button', { name: bot, exact: true })).toBeVisible();
  await expect(pinned.locator('li.cdk-drag')).toHaveCount(0);

  const sidebarHeight = await page.locator('aside').evaluate((sidebar) => sidebar.scrollHeight);
  await page.setViewportSize({ width: 1200, height: sidebarHeight + 200 });
  await expect(pinned).toBeInViewport();
  const row = page.locator('aside li', {
    has: page.getByRole('button', { name: bot, exact: true }),
  });
  await expect(row).toBeInViewport();
  const releaseList = await holdGolemList(page);
  const from = await row.boundingBox();
  if (from === null) {
    throw new Error('the row should be on screen');
  }
  await page.mouse.move(from.x + 30, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 30, from.y + from.height / 2 + 10, { steps: 5 });
  await expect(pinned.getByText('Drop an agent here to pin it')).toBeVisible();
  const to = await pinned.locator('ul').boundingBox();
  if (to === null) {
    throw new Error('the Pinned list should show during the drag');
  }
  await page.mouse.move(to.x + 30, to.y + to.height / 2, { steps: 20 });
  const dropSaved = layoutSaved(page);
  await page.mouse.up();
  releaseList();
  await dropSaved;
  await expect(pinned.getByRole('button', { name: bot, exact: true })).toBeVisible();
  await page.reload();
  await expect(
    page
      .getByRole('region', { name: 'Pinned agents' })
      .getByRole('button', { name: bot, exact: true }),
  ).toBeVisible();
});

test('a long skill list scrolls in the panel, not the whole window', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const skills = Array.from(
    { length: 30 },
    (_, index) => `${gatewayUrl}/v1/skills/tall_list_${index}`,
  );
  const saved = await Promise.all(
    skills.map((url, index) => page.request.put(url, { data: { body: `Skill ${index}` } })),
  );
  try {
    expect(saved.every((response) => response.ok())).toBe(true);
    await connectDefault(page);
    await createNamedBot(page, `Tall ${test.info().retry}`);
    await page.getByRole('button', { name: 'Show agent panel' }).click();
    const panel = page.locator('fauve-bot-panel');
    await panel.getByRole('button', { name: /^Skills/ }).click();
    await panel.getByText(/^Other skills in the library/).click();
    await expect(panel.getByText('Tall list 29', { exact: true })).toBeAttached();
    const sizes = await page.evaluate(() => ({
      scrollHeight: document.scrollingElement?.scrollHeight,
      innerHeight,
    }));
    expect(sizes.scrollHeight).toBe(sizes.innerHeight);
  } finally {
    await Promise.all(skills.map((url) => page.request.delete(url)));
  }
});

test('resizes the golem panel from its left edge across tabs and reloads', async ({ page }) => {
  await connectDefault(page);
  await createNamedBot(page, `Divider ${test.info().retry}`);
  await page.getByRole('button', { name: /^Agent: Divider/ }).click();
  await page.locator('.golem-menu button').filter({ hasText: 'Browser control' }).click();
  const panel = page.locator('fauve-bot-panel');
  const handle = page.getByRole('separator', { name: 'Resize agent panel' });
  await expect(panel).toHaveCSS('width', '320px');
  await expect(handle).toBeVisible();
  const box = await panel.boundingBox();
  if (!box) {
    throw new Error('Missing agent panel');
  }
  const x = box.x + 2;
  const y = box.y + box.height - 30;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 180, y);
  await page.mouse.up();
  await expect(panel).toHaveCSS('width', '500px');
  await panel.getByRole('button', { name: 'Agent settings', exact: true }).click();
  await expect(handle).toHaveAttribute('aria-valuenow', '500');
  await page.reload();
  await expect(panel).toHaveCSS('width', '500px');
  await expect(page.locator('aside')).toHaveCSS('width', '272px');

  await page.setViewportSize({ width: 960, height: 760 });
  await expect(page.locator('main')).toHaveCSS('width', '320px');
  await page.getByRole('separator', { name: 'Resize side panel' }).press('End');
  await page.setViewportSize({ width: 740, height: 720 });
  await expect(page.locator('main')).toHaveCSS('width', '240px');
  await expect(panel).toHaveCSS('width', '280px');
  await page.getByRole('button', { name: 'Hide agent panel' }).click();
  await expect(handle).toHaveCount(0);
  await page.getByRole('button', { name: 'Show agent panel' }).click();
  await page.getByRole('separator', { name: 'Resize side panel' }).press('Enter');
  await page.setViewportSize({ width: 1280, height: 760 });
  await expect(panel).toHaveCSS('width', '500px');
  await handle.press('ArrowRight');
  await expect(panel).toHaveCSS('width', '484px');
  await handle.dblclick();
  await expect(panel).toHaveCSS('width', '320px');
});

test('on a phone, the golem panel scrolls and closes', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 664 });
  await connectDefault(page);
  const name = `Pocket ${test.info().retry}`;
  await createNamedBot(page, name);
  const listed = (await (await page.request.get(`${gatewayUrl}/v1/bots`)).json()) as {
    bots: { id: string; name: string }[];
  };
  const botId = listed.bots.find((bot) => bot.name === name)?.id;
  const memory = (await (
    await page.request.get(`${gatewayUrl}/v1/bots/${botId}/memory`)
  ).json()) as { updatedAt: string | null };
  const notes = Array.from({ length: 30 }, (_, index) => `Note ${index}`).join('\n');
  const saved = await page.request.put(`${gatewayUrl}/v1/bots/${botId}/memory`, {
    data: { text: notes, updatedAt: memory.updatedAt },
  });
  expect(saved.ok()).toBe(true);

  const golemTab = page.getByRole('button', { name: new RegExp(`^Agent: ${name}`) });
  const panel = page.locator('fauve-bot-panel');
  await golemTab.click();
  await page.locator('.golem-menu button').filter({ hasText: 'Settings' }).click();
  await panel.getByRole('button', { name: /^Memory/ }).click();
  await expect(panel).toBeVisible();
  await expect(page.getByRole('separator', { name: 'Resize agent panel' })).toHaveCount(0);
  await expect(panel.getByText('Note 0', { exact: true })).toBeVisible();
  const scrolled = await panel.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
    return el.scrollTop > 0;
  });
  expect(scrolled).toBe(true);
  await panel.evaluate((el) => (el.scrollTop = 0));
  await page.getByRole('button', { name: 'Close agent panel' }).click();
  await expect(panel).toHaveCount(0);
  await golemTab.click();
  await page.locator('.golem-menu button').filter({ hasText: 'Memory' }).click();
  await expect
    .poll(async () => {
      const sheet = await panel.boundingBox();
      return sheet === null ? null : [sheet.y > 40, Math.round(sheet.y + sheet.height)];
    })
    .toEqual([true, 664]);
  const memoryHeight = Math.round((await panel.boundingBox())?.height ?? 0);
  expect(memoryHeight).toBe(Math.round(664 * 0.85));
  await panel.locator('.tabs [data-tab="golem"]').click();
  expect(Math.round((await panel.boundingBox())?.height ?? 0)).toBe(memoryHeight);
  await page.mouse.click(195, 20);
  await expect(panel).toHaveCount(0);
});

test('on a phone, the golem list is home and a golem opens its chat over it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 664 });
  await connectDefault(page);
  const home = page.locator('aside');
  const title = page.getByRole('heading', { name: 'Agents', level: 1 });
  await expect(title).toHaveClass(/\bsr-only\b/);
  await expect(home.getByRole('link', { name: 'Agents', exact: true })).toBeVisible();
  await expect(page.locator('nav.rail[aria-label="Navigation"]')).toHaveCount(0);
  await expect(home.getByRole('button', { name: 'Providers' })).toBeVisible();
  await expect(home.getByRole('link', { name: 'Settings' })).toBeVisible();
  const name = `Homebound ${test.info().retry}`;
  await createNamedBot(page, name);
  await expect(home).toHaveCount(0);
  await expect(page.getByRole('button', { name: new RegExp(`^Agent: ${name}`) })).toBeVisible();
  await page.getByRole('button', { name: 'Back to agents' }).click();
  await expect(title).toBeFocused();
  await home.getByRole('button', { name, exact: true }).last().click();
  await page.reload();
  await expect(home.getByRole('link', { name: 'Agents', exact: true })).toBeVisible();
  await expect(title).toBeAttached();
});

test.describe('on a touch phone', () => {
  test.use({ viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true });

  test('a field keeps 16px, so iOS does not zoom the page in', async ({ page }) => {
    await page.goto('/');
    expect(await page.evaluate(() => matchMedia('(any-pointer: coarse)').matches)).toBe(true);
    await expect(page.getByLabel('Gateway URL')).toHaveCSS('font-size', '16px');
  });

  test('a tap shows nothing on hover, so one tap opens a golem', async ({ page }) => {
    await connectDefault(page);
    expect(await page.evaluate(() => matchMedia('(hover: none)').matches)).toBe(true);
    const home = page.locator('aside');
    const row = home.locator('li', { hasText: 'Medic' });
    const rowActions = row.locator('.row-actions');
    await row.getByRole('button', { name: 'Medic', exact: true }).hover();
    await expect(rowActions).toHaveCSS('opacity', '0');
    await expect(rowActions).toHaveCSS('pointer-events', 'none');
    const actions = await rowActions.boundingBox();
    expect(actions).not.toBeNull();
    await page.touchscreen.tap(
      (actions?.x ?? 0) + (actions?.width ?? 0) / 2,
      (actions?.y ?? 0) + (actions?.height ?? 0) / 2,
    );
    await expect(home).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Agent: Medic/ })).toBeVisible();
    await page.getByRole('button', { name: 'Back to agents' }).click();
    await expect(home.locator('li.selected .row-actions')).toHaveCSS('opacity', '1');
    await expect(home.locator('li.selected .row-actions')).toHaveCSS('pointer-events', 'auto');
  });

  test('message actions show without a hover', async ({ page }) => {
    await connectDefault(page);
    await createNamedBot(page, `Tapper ${test.info().retry}`);
    await page.getByLabel('Message', { exact: true }).fill('one tap');
    await page.getByRole('button', { name: 'Send' }).click();
    const message = page.locator('.transcript > li', { hasText: 'one tap' }).first();
    await expect(message.locator('> .message-actions')).toHaveCSS('opacity', '1');
  });

  test('a chat image shows small, and one tap each makes it full size, hides it, or shows it', async ({
    page,
  }) => {
    await connectDefault(page);
    const image = await attachWideImage(page, `Thumb ${test.info().retry}`, 'tap');
    const small = await image.boundingBox();
    expectSmallWide(small?.width);

    const tools = page.locator('fauve-chat-image .image-tools');
    await expect(tools).toHaveCSS('opacity', '1');
    const fullSize = page.getByRole('button', { name: 'Full size' });
    expect((await fullSize.boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(2.2 * 16 - 1);

    await fullSize.tap();
    await expect(page.getByRole('button', { name: 'Small size' })).toBeVisible();
    const transcript = await page.locator('.transcript').boundingBox();
    const full = await image.boundingBox();
    expect(full?.width ?? 0).toBeGreaterThan((transcript?.width ?? 0) * 0.75);

    await page.getByRole('button', { name: 'Hide Wide' }).tap();
    await expect(image).toHaveCount(0);
    const line = page.getByRole('button', { name: 'Show image Wide' });
    await line.tap();
    await imageDrawn(image);
    expect((await image.boundingBox())?.width).toBeCloseTo(small?.width ?? 0, 0);

    await image.tap();
    await expect(page.getByRole('dialog', { name: 'Wide' })).toBeVisible();
  });

  test('a tall narrow image keeps its buttons inside its frame', async ({ page }) => {
    await connectDefault(page);
    const image = await attachImage(page, `Strip ${test.info().retry}`, {
      press: 'tap',
      width: 60,
      height: 1600,
      label: 'Tall',
    });
    const frame = await page.getByRole('button', { name: 'Open Tall', exact: true }).boundingBox();
    const picture = await image.boundingBox();
    expect(picture?.width ?? 0).toBeLessThan(10);
    const buttons = page.locator('fauve-chat-image .image-tools button');
    await expect(buttons).toHaveCount(4);
    for (const button of await buttons.all()) {
      const box = await button.boundingBox();
      expect(box?.x ?? 0).toBeGreaterThanOrEqual((frame?.x ?? 0) - 0.5);
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(
        (frame?.x ?? 0) + (frame?.width ?? 0) + 0.5,
      );
    }
  });

  test('a file card keeps every button on the screen', async ({ page }) => {
    await connectDefault(page);
    const name = `Pager ${test.info().retry}`;
    await createNamedBot(page, name);
    const listed = (await (await page.request.get(`${gatewayUrl}/v1/bots`)).json()) as {
      bots: { id: string; name: string }[];
    };
    const bot = listed.bots.filter((entry) => entry.name === name).at(-1);
    if (bot === undefined) {
      throw new Error(`the gateway did not list ${name}`);
    }
    const written = await page.request.put(
      `${gatewayUrl}/v1/bots/${bot.id}/workspace/file?path=page.html`,
      { data: { text: '<!doctype html><title>Page</title><p>Bonjour</p>' } },
    );
    expect(written.ok()).toBe(true);
    await page
      .getByLabel('Message', { exact: true })
      .fill('voici\nATTACH: {"path": "page.html", "name": "Page de synthèse.html"}');
    await page.getByRole('button', { name: 'Send' }).tap();
    const card = page.locator('.attachment-card', { hasText: 'Page de synthèse.html' });
    await expect(card.getByRole('button', { name: /^Download / })).toBeVisible();
    const screen = page.viewportSize()?.width ?? 0;
    const cardBox = await card.boundingBox();
    expect((cardBox?.x ?? 0) + (cardBox?.width ?? 0)).toBeLessThanOrEqual(screen);
    for (const button of await card.getByRole('button').all()) {
      const box = await button.boundingBox();
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(
        (cardBox?.x ?? 0) + (cardBox?.width ?? 0),
      );
    }
    await expect(card.locator('.attachment-size')).toHaveCSS('white-space', 'nowrap');
  });

  async function swipe(on: ReturnType<Page['locator']>, fromX: number, toX: number): Promise<void> {
    const box = await on.boundingBox();
    if (box === null) {
      throw new Error('nothing to swipe on');
    }
    const y = box.y + Math.min(box.height / 2, 20);
    const at = (x: number) => ({
      pointerType: 'touch',
      pointerId: 3,
      isPrimary: true,
      clientX: x,
      clientY: y,
    });
    await on.dispatchEvent('pointerdown', at(fromX));
    for (const step of [0.25, 0.5, 0.75, 1]) {
      await on.dispatchEvent('pointermove', at(fromX + (toX - fromX) * step));
    }
    await on.dispatchEvent('pointerup', at(toX));
  }

  test('a swipe across a message replies, and a swipe from the left edge goes back', async ({
    page,
  }) => {
    await connectDefault(page);
    await createNamedBot(page, `Swiper ${test.info().retry}`);
    await page.getByLabel('Message', { exact: true }).fill('swipe me');
    await page.getByRole('button', { name: 'Send' }).click();
    const message = page.locator('.transcript > li.user', { hasText: 'swipe me' }).first();
    await expect(message).toHaveAttribute('data-swipe-reply', '');
    const box = await message.boundingBox();
    const start = (box?.x ?? 0) + 12;
    await swipe(message, start, start + 120);
    await expect(page.locator('.reply-bar')).toContainText('swipe me');
    await expect(message).not.toHaveClass(/swiping/);
    const transcript = page.locator('.transcript');
    await swipe(transcript, 120, 360);
    await expect(page.getByRole('button', { name: 'Back to agents' })).toBeVisible();
    await swipe(transcript, 4, 300);
    await expect(page.getByRole('heading', { name: 'Agents', level: 1 })).toBeVisible();
  });

  test('the photo button offers the camera and the library, and a large photo still goes', async ({
    page,
  }) => {
    await connectDefault(page);
    await createNamedBot(page, `Snapper ${test.info().retry}`);
    await page.getByRole('button', { name: 'Attach a photo or a file' }).click();
    const menu = page.locator('#photo-choices');
    await expect(page.getByRole('button', { name: 'Attach a photo or a file' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    await expect(menu.getByRole('button')).toHaveText([
      'Take a photo',
      'Choose a photo',
      'Choose a file',
    ]);
    const camera = page.waitForEvent('filechooser');
    await menu.getByRole('button', { name: 'Take a photo' }).click();
    const chooser = await camera;
    expect(await chooser.element().getAttribute('capture')).toBe('environment');
    const photo = await page.evaluate(async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 2000;
      canvas.height = 1500;
      const context = canvas.getContext('2d') as CanvasRenderingContext2D;
      const pixels = context.createImageData(2000, 1500);
      for (let index = 0; index < pixels.data.length; index += 1) {
        pixels.data[index] = index % 4 === 3 ? 255 : Math.floor(Math.random() * 256);
      }
      context.putImageData(pixels, 0, 0);
      return canvas.toDataURL('image/png').split(',')[1] ?? '';
    });
    await chooser.setFiles({
      name: 'IMG_0001.png',
      mimeType: 'image/png',
      buffer: Buffer.from(photo, 'base64'),
    });
    await expect(page.getByAltText('Image to send')).toBeVisible();
    await expect(page.locator('.image-error')).toHaveCount(0);
    await page.getByRole('button', { name: 'Send' }).click();
    await expect(page.getByAltText('Image from the owner')).toBeVisible();
  });

  test('any file chosen from the files goes with the message as a card (ADR 0163)', async ({
    page,
  }) => {
    await connectDefault(page);
    await createNamedBot(page, `Filer ${test.info().retry}`);
    await page.getByRole('button', { name: 'Attach a photo or a file' }).click();
    const picker = page.waitForEvent('filechooser');
    await page.locator('#photo-choices').getByRole('button', { name: 'Choose a file' }).click();
    const chooser = await picker;
    await chooser.setFiles({
      name: 'Q3 notes.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n'),
    });
    const chip = page.getByRole('listitem', { name: 'File to send: Q3 notes.pdf' });
    await expect(chip).toContainText('Q3 notes.pdf');
    await expect(chip).toContainText('29 B');
    await page.getByRole('button', { name: 'Send' }).click();
    await expect(chip).toHaveCount(0);
    const card = page.locator('.transcript > li.user .attachment-card').last();
    await expect(card.locator('.attachment-name')).toHaveText('Q3 notes.pdf');
    await expect(card.getByRole('button', { name: 'Download Q3 notes.pdf' })).toBeVisible();
  });

  test('a real finger swipe on the transcript replies and goes back', async ({ page }) => {
    await connectDefault(page);
    await createNamedBot(page, `Finger ${test.info().retry}`);
    await page.getByLabel('Message', { exact: true }).fill('touch me');
    await page.getByRole('button', { name: 'Send' }).click();
    const message = page.locator('.transcript > li.user', { hasText: 'touch me' }).first();
    await expect(message).toHaveAttribute('data-swipe-reply', '');
    await expect(page.locator('.transcript')).toHaveCSS('overflow-x', 'hidden');
    const cdp = await page.context().newCDPSession(page);
    const finger = async (from: { x: number; y: number }, toX: number): Promise<void> => {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] });
      for (let step = 1; step <= 8; step += 1) {
        const x = from.x + ((toX - from.x) * step) / 8;
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [{ x, y: from.y }],
        });
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };
    const box = await message.boundingBox();
    const y = (box?.y ?? 0) + Math.min((box?.height ?? 0) / 2, 18);
    await finger({ x: (box?.x ?? 0) + 12, y }, (box?.x ?? 0) + 140);
    await expect(page.locator('.reply-bar')).toContainText('touch me');
    await finger({ x: 6, y: y + 60 }, 320);
    await expect(page.getByRole('heading', { name: 'Agents', level: 1 })).toBeVisible();
  });
});

test('on a phone, a markdown table keeps its words whole and scrolls sideways', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 664 });
  await connectDefault(page);
  await createNamedBot(page, `Tabular ${test.info().repeatEachIndex}.${test.info().retry}`);
  const table = [
    '| Enseigne | Ce qu’il y a | Prix | Retrait |',
    '| --- | --- | ---: | --- |',
    '| Conforama | Le même canapé de sol, vendeur Calmhaus | 205,75 € | Non, livraison seulement |',
    '| La Foir’Fouille | Canapé Téo 2 places | 219,99 € | Réservation gratuite, 240 magasins |',
  ].join('\n');
  await page.getByLabel('Message', { exact: true }).fill(table);
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.locator('ol.transcript > li.assistant').last()).toContainText('Conforama');
  const rendered = page.locator('li.user > .rich table');
  await expect(rendered.getByRole('cell', { name: 'Conforama' })).toBeVisible();

  const split = await rendered.evaluate((element) => {
    const broken: string[] = [];
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const text = node.textContent ?? '';
      for (const match of text.matchAll(/\S+/g)) {
        const range = document.createRange();
        range.setStart(node, match.index);
        range.setEnd(node, match.index + match[0].length);
        if (range.getClientRects().length > 1) {
          broken.push(match[0]);
        }
      }
    }
    return broken;
  });
  expect(split).toEqual([]);
  const overflow = await page.locator('li.user > .rich .table-scroll').evaluate((element) => ({
    scrolls: getComputedStyle(element).overflowX,
    fits: element.getBoundingClientRect().right <= window.innerWidth,
    table: getComputedStyle(element.querySelector('table') as Element).display,
  }));
  expect(overflow).toEqual({ scrolls: 'auto', fits: true, table: 'table' });
});

test('the golem tab offers open tabs, the browser and the settings, and a routine shows when it ran and what it did', async ({
  page,
}) => {
  await connectDefault(page);
  const name = `Runner ${test.info().repeatEachIndex}.${test.info().retry}`;
  await createNamedBot(page, name);
  const golemTab = page.getByRole('button', { name: /^Agent: Runner/ });
  await golemTab.click();
  const menu = page.locator('.golem-menu button');
  await expect(menu).toHaveText([/Browser control/, /Settings/]);
  await menu.filter({ hasText: 'Settings' }).click();

  const panel = page.locator('fauve-bot-panel');
  await panel.getByRole('button', { name: /^Routines/ }).click();
  await expect(panel.getByRole('button', { name: 'Routines', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await golemTab.click();
  await expect(menu).toHaveText([/Routines/, /Browser control/, /Settings/]);
  await page.keyboard.press('Escape');
  await expect(panel.getByText('No routines yet.')).toBeVisible();
  await panel.getByLabel('Routine name').fill('Check the mail');
  await panel.getByLabel('Routine prompt').fill('check the mail');
  await panel.getByRole('button', { name: 'Create webhook' }).click();
  await expect(panel.locator('.routine-head h3')).toHaveText('Check the mail');
  await expect(panel.getByText('Not run yet')).toBeVisible();

  const bots = (await (await page.request.get(`${gatewayUrl}/v1/bots`)).json()) as {
    bots: { id: string; name: string }[];
  };
  const botId = bots.bots.find((bot) => bot.name === name)?.id;
  const listed = (await (
    await page.request.get(`${gatewayUrl}/v1/bots/${botId}/routines`)
  ).json()) as { routines: { hookPath: string }[] };
  const hookPath = listed.routines[0]?.hookPath;
  const secret = await panel.locator('.hook-secret-value').innerText();
  const data = JSON.stringify({ text: 'one new message' });
  const timestamp = String(Math.floor(Date.now() / 1000));
  const deliveryId = randomUUID();
  const signature = createHmac('sha256', secret)
    .update(`${timestamp}.${deliveryId}.${data}`)
    .digest('hex');
  const fired = await page.request.post(`${gatewayUrl}${hookPath}`, {
    data,
    headers: {
      'content-type': 'application/json',
      'x-fauve-timestamp': timestamp,
      'x-fauve-delivery-id': deliveryId,
      'x-fauve-signature': `sha256=${signature}`,
    },
  });
  expect(fired.ok()).toBe(true);
  await expect
    .poll(async () => {
      const read = (await (
        await page.request.get(`${gatewayUrl}/v1/bots/${botId}/routines`)
      ).json()) as { routines: { runs?: unknown[] }[] };
      return read.routines[0]?.runs?.length ?? 0;
    })
    .toBeGreaterThan(0);

  await page.getByRole('button', { name, exact: true }).click();
  await panel.getByText(/^Last runs \(\d+\)$/).click();
  const run = panel.locator('.runs-log .run').first();
  await expect(run.locator('.tag')).toHaveText('Spoke up');
  await expect(run.locator('.run-output')).toContainText('one new message');
});

test('opens provider usage from the left panel footer, above the button, and closes on Escape', async ({
  page,
}, testInfo) => {
  const reads: string[] = [];
  await page.route('**/v1/providers/usage*', (route) => {
    reads.push(new URL(route.request().url()).search);
    return route.fulfill({
      json: {
        providers: [
          {
            id: 'claude',
            label: 'Claude Code',
            state: 'ok',
            windows: [
              {
                id: '5h',
                usedPercent: 34,
                resetsAt: new Date(Date.now() + 7_200_000).toISOString(),
              },
              { id: 'week', usedPercent: 92, resetsAt: null },
            ],
            message: null,
          },
          {
            id: 'codex',
            label: 'Codex',
            state: 'signed-out',
            windows: [],
            message: 'Not signed in on the host',
          },
        ],
      },
    });
  });
  await connectDefault(page);
  const button = page.locator('aside .foot-actions').getByRole('button', { name: 'Providers' });
  const popover = page.getByRole('region', { name: 'Providers' });
  await expect(popover).toBeHidden();
  await expect.poll(() => reads.length).toBeGreaterThan(0);
  const before = reads.length;

  await button.click();
  await expect(popover).toBeVisible();
  await expect.poll(() => reads.length).toBeGreaterThan(before);
  expect(reads.every((search) => search === '')).toBe(true);
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  await expect(popover.getByRole('meter', { name: 'Claude Code 5h' })).toBeVisible();
  await expect(popover.getByText('Not signed in on the host')).toBeVisible();
  const [trigger, panel, gear] = await Promise.all([
    button.boundingBox(),
    popover.boundingBox(),
    page.getByRole('link', { name: 'Settings' }).boundingBox(),
  ]);
  if (trigger === null || panel === null || gear === null) {
    throw new Error('the providers button, its popover, or the gear has no box');
  }
  expect(trigger.x + trigger.width).toBeLessThanOrEqual(gear.x);
  expect(Math.abs(trigger.y - gear.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(panel.x - 8)).toBeLessThanOrEqual(1);
  expect(panel.y).toBeGreaterThanOrEqual(0);
  expect(Math.abs(panel.y + panel.height - (trigger.y - 8))).toBeLessThanOrEqual(1);
  await page.screenshot({ path: testInfo.outputPath('providers-popover.png') });

  await page.keyboard.press('Escape');
  await expect(popover).toBeHidden();
  await expect(button).toHaveAttribute('aria-expanded', 'false');

  await page.setViewportSize({ width: 900, height: 180 });
  await button.click();
  await expect(popover).toBeVisible();
  const short = await popover.boundingBox();
  expect(short?.y).toBeGreaterThanOrEqual(0);
});

test('picks each fallback agent, model, and effort in the server settings', async ({
  page,
}, testInfo) => {
  const settingsUrl = `${gatewayUrl}/v1/settings`;
  await page.request.patch(settingsUrl, {
    data: { providerFallbacks: [{ agent: 'opencode', model: null, effort: null }] },
  });
  await page.route('**/v1/agents', (route) =>
    route.fulfill({
      json: {
        agents: [
          { id: 'claude', label: 'Claude Code', installed: true, installHint: null },
          { id: 'opencode', label: 'OpenCode', installed: true, installHint: null },
          { id: 'codex', label: 'Codex', installed: true, installHint: null },
        ],
      },
    }),
  );
  await page.route('**/v1/models?agent=*', (route) => {
    const query = new URL(route.request().url()).searchParams;
    const agent = query.get('agent') ?? '';
    const model = query.get('model');
    const models =
      agent === 'opencode'
        ? [
            { id: 'opencode-go/kimi', label: 'Kimi K2' },
            { id: 'opencode-go/glm', label: 'GLM 5' },
          ]
        : [{ id: 'gpt-5.5', label: 'GPT-5.5' }];
    return route.fulfill({
      json: {
        provider: agent,
        models,
        defaultId: models[0]?.id ?? null,
        efforts:
          model === 'opencode-go/kimi'
            ? [
                { id: 'low', label: 'Low' },
                { id: 'max', label: 'Max' },
              ]
            : [],
        defaultEffort: null,
      },
    });
  });
  try {
    await connectDefault(page);
    await page.getByRole('link', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'This server', exact: true }).click();
    await page.getByRole('button', { name: 'Models & defaults' }).click();
    const fallbacks = page.getByRole('group', { name: 'Provider fallback' });
    await expect(fallbacks.getByLabel('Fallback provider 1')).toHaveValue('opencode');
    await fallbacks.getByLabel('Model of fallback 1').selectOption('opencode-go/kimi');
    await expect(fallbacks.getByLabel('Model of fallback 1')).toHaveValue('opencode-go/kimi');
    await fallbacks.getByLabel('Reasoning effort of fallback 1').selectOption('max');
    await fallbacks.getByRole('button', { name: 'Add a fallback' }).click();
    await expect(fallbacks.getByLabel('Fallback provider 2')).toHaveValue('claude');
    await fallbacks.getByLabel('Fallback provider 2').selectOption('codex');
    await expect(fallbacks.getByLabel('Fallback provider 2')).toHaveValue('codex');
    await page.screenshot({ path: testInfo.outputPath('fallback-list.png') });
    await expect
      .poll(
        async () =>
          (
            (await (await page.request.get(settingsUrl)).json()) as {
              providerFallbacks: unknown;
            }
          ).providerFallbacks,
      )
      .toEqual([
        { agent: 'opencode', model: 'opencode-go/kimi', effort: 'max' },
        { agent: 'codex', model: null, effort: null },
      ]);

    await fallbacks.getByRole('button', { name: 'Remove fallback 2' }).click();
    await fallbacks.getByRole('button', { name: 'Remove fallback 1' }).click();
    await expect(
      fallbacks.getByText('Off: a failed provider ends the message with its error.'),
    ).toBeVisible();
  } finally {
    await page.request.patch(settingsUrl, { data: { providerFallbacks: null } });
  }
});

test('signs Claude Code in on the host from the Providers popover', async ({ page }, testInfo) => {
  let signedIn = false;
  const codes: unknown[] = [];
  await page.route('**/v1/providers/usage*', (route) =>
    route.fulfill({
      json: {
        providers: [
          signedIn
            ? {
                id: 'claude',
                label: 'Claude Code',
                state: 'ok',
                windows: [{ id: '5h', usedPercent: 3, resetsAt: null }],
                message: null,
                canSignIn: false,
              }
            : {
                id: 'claude',
                label: 'Claude Code',
                state: 'signed-out',
                windows: [],
                message: 'Not signed in on the host',
                canSignIn: true,
              },
        ],
      },
    }),
  );
  await page.route('**/v1/agents/claude/login', (route) =>
    route.fulfill({ json: { url: 'https://claude.com/cai/oauth/authorize?code=true' } }),
  );
  await page.route('**/v1/agents/claude/login/code', (route) => {
    const body = route.request().postDataJSON() as { code: string };
    codes.push(body);
    if (body.code !== 'good-code#state') {
      return route.fulfill({
        status: 502,
        json: {
          error: {
            code: 'agent_sign_in_failed',
            message: "Login failed: That code wasn't accepted.",
          },
        },
      });
    }
    signedIn = true;
    return route.fulfill({ json: { signedIn: true } });
  });
  await connectDefault(page);
  await page.locator('aside .foot-actions').getByRole('button', { name: 'Providers' }).click();
  const popover = page.getByRole('region', { name: 'Providers' });
  await popover.getByRole('button', { name: 'Sign in to Claude Code' }).click();
  await expect(popover.getByRole('link', { name: 'Open the sign-in page' })).toHaveAttribute(
    'href',
    'https://claude.com/cai/oauth/authorize?code=true',
  );
  const code = popover.getByLabel('2. Paste the code the page shows.');
  await code.fill('wrong-code#state');
  await popover.getByRole('button', { name: 'Finish' }).click();
  await expect(popover.getByRole('alert')).toHaveText("Login failed: That code wasn't accepted.");
  await page.screenshot({ path: testInfo.outputPath('providers-sign-in.png') });
  await code.fill('good-code#state');
  await popover.getByRole('button', { name: 'Finish' }).click();
  await expect(popover.getByRole('meter', { name: 'Claude Code 5h' })).toBeVisible();
  await expect(popover.getByText('Not signed in on the host')).toBeHidden();
  expect(codes).toEqual([{ code: 'wrong-code#state' }, { code: 'good-code#state' }]);
});

test('a photo chosen from the computer goes with the message', async ({ page }) => {
  await connectDefault(page);
  await createNamedBot(page, `Album ${test.info().retry}`);
  await page.getByRole('button', { name: 'Attach a photo or a file' }).click();
  const menu = page.locator('#photo-choices');
  await expect(menu.getByRole('button')).toHaveText(['Choose a photo', 'Choose a file']);
  const picker = page.waitForEvent('filechooser');
  await menu.getByRole('button', { name: 'Choose a photo' }).click();
  const chooser = await picker;
  await chooser.setFiles({
    name: 'cat.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    ),
  });
  await expect(page.getByAltText('Image to send')).toBeVisible();
  await page.getByLabel('Message', { exact: true }).fill('look at my cat');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByAltText('Image from the owner')).toBeVisible();
  await expect(page.getByAltText('Image to send')).toHaveCount(0);
});

test('persists golem budgets and a routine goal across panel openings', async ({ page }) => {
  await connectDefault(page);
  await createNamedBot(page, 'Steward');
  await page.getByRole('button', { name: 'Show agent panel' }).click();
  await page.getByRole('button', { name: /^Routines/ }).click();
  await page.getByLabel('Routine name').fill('Review queue');
  await page.getByLabel('Schedule').fill('0 * * * *');
  await page.getByLabel('Routine prompt').fill('Check open PRs');
  await page.getByRole('button', { name: 'Create routine' }).click();
  await expect(page.getByRole('heading', { name: 'Review queue' })).toBeVisible();
  const toggle = page.getByRole('button', { name: 'Goals & budgets' });
  await toggle.click();
  const panel = page.getByRole('region', { name: 'Goals and budgets' });
  await panel.getByLabel('Daily tokens across all turns').fill('50000');
  await panel.getByLabel('Nightly review').check();
  await panel.getByRole('button', { name: 'Save agent settings' }).click();
  await expect(panel.getByRole('status')).toHaveText('Saved.');
  await panel.locator('summary').filter({ hasText: 'Review queue' }).click();
  await panel.getByLabel('Daily tokens for this routine').fill('4000');
  await panel.getByLabel('Ongoing objective').fill('Avoid stale PRs');
  await panel.getByLabel('Metric', { exact: true }).fill('Blocked PRs');
  await panel.getByRole('button', { name: 'Save routine settings' }).click();
  await expect(panel.locator('summary')).toContainText('Avoid stale PRs');
  await toggle.click();
  const reread = page.waitForResponse(
    (response) => response.request().method() === 'GET' && response.url().endsWith('/autonomy'),
  );
  await toggle.click();
  const loaded = await reread;
  expect(loaded.ok()).toBe(true);
  expect(await loaded.json()).toMatchObject({
    policy: { dailyTokens: 50000, nightlyReview: true },
    routines: [{ policy: { dailyTokens: 4000, goal: { objective: 'Avoid stale PRs' } } }],
  });
  await expect(panel.getByLabel('Nightly review')).toBeChecked();
  await expect(panel.getByLabel('Daily tokens across all turns')).toHaveValue('50000');
  await panel.locator('summary').filter({ hasText: 'Review queue' }).click();
  await expect(panel.getByLabel('Daily tokens for this routine')).toHaveValue('4000');
  await expect(panel.getByLabel('Ongoing objective')).toHaveValue('Avoid stale PRs');
});
