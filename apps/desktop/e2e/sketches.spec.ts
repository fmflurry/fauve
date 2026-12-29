import { expect, test, type Locator, type Page } from '@playwright/test';
import { createNamedBot } from './create-named-bot';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';

async function connect(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.dot.live')).toHaveAttribute('aria-label', 'Connected');
}

type Spot = readonly [x: number, y: number];

async function drawLine(page: Page, pad: Locator, from: Spot, to: Spot): Promise<void> {
  const box = await pad.boundingBox();
  if (box === null) {
    throw new Error('the pad has no box');
  }
  await page.mouse.move(box.x + box.width * from[0], box.y + box.height * from[1]);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * to[0], box.y + box.height * to[1], { steps: 8 });
  await page.mouse.up();
}

function pngSize(base64: string): { width: number; height: number } {
  const bytes = Buffer.from(base64, 'base64');
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

type SavedInk = {
  strokes: { points: [number, number, number][] }[];
  shapes?: { kind: string; from: [number, number]; to?: [number, number] }[];
};

function sketchSaved(page: Page, method: 'POST' | 'PATCH'): Promise<unknown> {
  return page.waitForResponse(
    (response) => response.url().includes('/v1/sketches') && response.request().method() === method,
  );
}

test('keeps a sketch on its own, puts it on a card, tags it in a chat, and deletes it', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await connect(page);

  await page.goto('/boards');
  await page.getByLabel('New board name').fill('Storefront');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('button', { name: 'Create board', exact: true }).click();
  await page.getByRole('button', { name: 'Add a card', exact: true }).click();
  const newCard = page.getByRole('dialog', { name: 'New card' });
  await newCard.getByLabel('Title').fill('Basket page');
  await newCard.getByRole('button', { name: 'Add card', exact: true }).click();
  await expect(newCard).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Basket page/ })).toBeVisible();

  const listed = page.waitForResponse(
    (response) =>
      response.url().includes('/v1/sketches') &&
      response.request().method() === 'GET' &&
      response.ok(),
  );
  await page.getByRole('link', { name: 'Sketches' }).click();
  await listed;
  await expect(page).toHaveURL(/\/sketches$/);
  await expect(page.getByRole('button', { name: 'Open Checkout flow', exact: true })).toHaveCount(
    0,
  );

  await page.getByRole('button', { name: 'New sketch' }).click();
  const pad = page.getByRole('dialog');
  await expect(pad.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
  await pad.getByLabel('Title').fill('Checkout flow');
  await drawLine(page, pad.locator('canvas'), [0.2, 0.2], [0.6, 0.6]);
  await page.screenshot({ path: testInfo.outputPath('sketch-pad.png') });
  const created = sketchSaved(page, 'POST');
  await pad.getByRole('button', { name: 'Save', exact: true }).click();
  await created;
  await expect(pad).toHaveCount(0);
  const tile = page.locator('.tile').filter({ hasText: 'Checkout flow' });
  await expect(tile).toContainText('Not on a board');
  await expect(tile.locator('img')).toBeVisible();

  await tile.getByRole('button', { name: 'Edit' }).click();
  await expect(page).toHaveURL(/\/sketches\/.+/);
  await expect(pad.getByLabel('Title')).toHaveValue('Checkout flow');
  await expect(pad.getByRole('button', { name: 'Clear all' })).toBeEnabled();
  await expect(pad.getByRole('button', { name: 'Undo' })).toBeDisabled();
  await drawLine(page, pad.locator('canvas'), [0.7, 0.25], [0.3, 0.75]);
  await pad.getByLabel('Board').selectOption({ label: 'Storefront' });
  await pad.getByLabel('Card').selectOption({ label: 'Basket page' });
  const changed = sketchSaved(page, 'PATCH');
  await pad.getByRole('button', { name: 'Save', exact: true }).click();
  await changed;
  await expect(pad).toHaveCount(0);
  await expect(page).toHaveURL(/\/sketches$/);
  await expect(tile).toContainText('Storefront › Basket page');
  await page.screenshot({ path: testInfo.outputPath('sketches-view.png') });

  await page.getByRole('link', { name: 'Boards' }).click();
  await page.getByRole('link', { name: /Storefront/ }).click();
  const onBoard = page.getByRole('region', { name: 'Sketches on this board' });
  await expect(onBoard).toContainText('Checkout flow');
  await page.screenshot({ path: testInfo.outputPath('board-sketches.png') });
  await page
    .getByRole('button', { name: /Basket page/ })
    .first()
    .click();
  const card = page.getByRole('dialog', { name: 'Basket page' });
  await expect(card.getByRole('button', { name: 'Checkout flow' })).toBeVisible();
  await card.getByRole('button', { name: 'Checkout flow' }).click();
  await expect(page.getByRole('dialog').getByLabel('Title')).toHaveValue('Checkout flow');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(card).toBeVisible();
  await page.keyboard.press('Escape');

  await page.goto('/');
  const views = page.getByRole('navigation', { name: 'Views' });
  await expect(views.getByRole('link', { name: 'Boards' })).toHaveAttribute('aria-current', 'page');
  await views.getByRole('link', { name: 'Agents' }).click();
  await expect(page).toHaveURL(/\/$/);

  const name = 'Sketch Tester';
  await createNamedBot(page, name);
  await page
    .getByRole('textbox', { name: 'Message', exact: true })
    .pressSequentially('What is missing in @sketch/Checkout');
  await expect(page.getByRole('option', { name: 'Sketch: Checkout flow' })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toContainText(
    '@sketch/Checkout flow',
  );
  await page.getByRole('button', { name: 'Send' }).click();
  const chip = page.getByRole('main').locator('.sketch-tag').first();
  await expect(chip).toHaveText('@sketch/Checkout flow');
  await page.screenshot({ path: testInfo.outputPath('chat-tag.png') });
  await chip.click();
  await expect(page).toHaveURL(/\/sketches\/.+/);
  await expect(page.getByRole('dialog').getByLabel('Title')).toHaveValue('Checkout flow');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();

  await tile.getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByRole('button', { name: 'Open Checkout flow', exact: true })).toHaveCount(
    0,
  );
});

test('fills the window with an infinite board: pan, zoom, a shape, and a cropped picture', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await connect(page);
  const listed = page.waitForResponse(
    (response) =>
      response.url().includes('/v1/sketches') &&
      response.request().method() === 'GET' &&
      response.ok(),
  );
  await page.goto('/sketches');
  await listed;
  await page.getByRole('button', { name: 'New sketch' }).click();
  const pad = page.getByRole('dialog');
  await pad.getByLabel('Title').fill('Infinite board');

  await expect(pad).toHaveCSS('width', '1440px');
  await expect(pad).toHaveCSS('height', '900px');
  const canvas = pad.locator('canvas');
  const box = await canvas.boundingBox();
  if (box === null) {
    throw new Error('the board has no box');
  }
  expect(box.width).toBe(1440);
  const zoom = pad.getByRole('group', { name: 'Zoom' });
  await expect(zoom).toContainText('100%');

  await pad.getByRole('button', { name: 'Rectangle' }).click();
  await page.mouse.move(box.x + 200, box.y + 200);
  await page.mouse.down();
  await page.mouse.move(box.x + 400, box.y + 320, { steps: 6 });
  await page.mouse.up();

  await page.mouse.move(box.x + 700, box.y + 450);
  await page.mouse.wheel(600, 300);
  await pad.getByRole('button', { name: 'Arrow' }).click();
  await page.mouse.move(box.x + 200, box.y + 200);
  await page.mouse.down();
  await page.mouse.move(box.x + 400, box.y + 320, { steps: 6 });
  await page.mouse.up();

  await page.keyboard.down(' ');
  await page.mouse.move(box.x + 800, box.y + 500);
  await page.mouse.down();
  await page.mouse.move(box.x + 900, box.y + 520, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.up(' ');

  await page.keyboard.down('Control');
  await page.mouse.wheel(0, 200);
  await page.keyboard.up('Control');
  await expect(zoom).not.toContainText('100%');
  await pad.getByRole('button', { name: 'Zoom to 100%' }).click();
  await expect(zoom).toContainText('100%');
  await pad.getByRole('button', { name: 'Zoom in' }).click();
  await expect(zoom).toContainText('125%');
  await pad.getByRole('button', { name: 'Zoom out' }).click();
  await pad.getByRole('button', { name: 'Zoom out' }).click();
  await expect(zoom).toContainText('80%');
  await pad.getByRole('button', { name: 'Fit all' }).click();
  await expect(zoom).toContainText('100%');
  await page.screenshot({ path: testInfo.outputPath('board-fit-all.png') });
  for (let press = 0; press < 6; press += 1) {
    await pad.getByRole('button', { name: 'Zoom out' }).click();
  }
  await expect(zoom).toContainText('26%');
  await page.screenshot({ path: testInfo.outputPath('board-zoomed-out.png') });

  const request = page.waitForRequest(
    (sent) => sent.url().includes('/v1/sketches') && sent.method() === 'POST',
  );
  const created = sketchSaved(page, 'POST');
  await pad.getByRole('button', { name: 'Save', exact: true }).click();
  const body = (await request).postDataJSON() as { ink: SavedInk; imagePng: string };
  await created;
  const shapes = body.ink.shapes ?? [];
  expect(shapes.map((shape) => shape.kind)).toEqual(['rect', 'arrow']);
  expect(shapes[0]?.from).toEqual([200, 200]);
  expect(shapes[0]?.to).toEqual([400, 320]);
  expect(shapes[1]?.from).toEqual([800, 500]);
  expect(shapes[1]?.to).toEqual([1000, 620]);
  const size = pngSize(body.imagePng);
  expect(size.width).toBeGreaterThan(1600);
  expect(size.width).toBeLessThan(1800);
  expect(size.height).toBeGreaterThan(840);
  expect(size.height).toBeLessThan(1000);
  await expect(pad).toHaveCount(0);

  await page.setViewportSize({ width: 390, height: 844 });
  await page
    .locator('.tile')
    .filter({ hasText: 'Infinite board' })
    .getByRole('button', { name: 'Edit' })
    .click();
  await expect(pad.getByLabel('Title')).toHaveValue('Infinite board');
  await expect(pad).toHaveCSS('width', '390px');
  await expect(pad.getByRole('toolbar', { name: 'Sketch tools' })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('board-phone.png') });
  await pad.getByRole('button', { name: 'Cancel' }).click();
  await expect(pad).toHaveCount(0);
});

test.describe('on a high-density display', () => {
  test.use({ deviceScaleFactor: 2 });

  test('draws in the far corner after enlarging the window and zooming out', async ({ page }) => {
    await connect(page);
    await page.goto('/sketches');
    await page.getByRole('button', { name: 'New sketch' }).click();
    const pad = page.getByRole('dialog');
    const paper = pad.locator('.paper');
    const canvas = paper.locator('canvas');
    await expect(canvas).toBeVisible();
    await page.setViewportSize({ width: 2560, height: 1383 });
    for (let press = 0; press < 7; press += 1) {
      await pad.getByRole('button', { name: 'Zoom out' }).click();
    }
    await expect(pad.getByRole('group', { name: 'Zoom' })).toContainText('21%');
    expect(await canvas.boundingBox()).toEqual(await paper.boundingBox());

    // Aim relative to the paper so a canvas covering only its top left cannot pass.
    await drawLine(page, paper, [0.85, 0.8], [0.97, 0.9]);
    await expect(pad.getByRole('button', { name: 'Undo' })).toBeEnabled();
    // Wait for the next paint and check for ink darker than the grid at the line's midpoint.
    await expect
      .poll(() =>
        canvas.evaluate((element: HTMLCanvasElement) => {
          const x = element.width * 0.91;
          const y = element.height * 0.85;
          const pixels = element.getContext('2d')?.getImageData(x - 5, y - 5, 10, 10).data;
          return pixels?.some((value, index) => index % 4 === 0 && value < 180);
        }),
      )
      .toBe(true);
  });
});
