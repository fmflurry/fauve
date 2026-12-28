import { expect, test, type Page } from '@playwright/test';
import { createNamedBot } from './create-named-bot';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';

async function connect(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.dot.live')).toHaveAttribute('aria-label', 'Connected');
}

async function drawLine(page: Page): Promise<void> {
  const pad = page.getByRole('dialog').locator('canvas');
  const box = await pad.boundingBox();
  if (box === null) {
    throw new Error('the pad has no box');
  }
  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.6, { steps: 6 });
  await page.mouse.up();
}

test('offers the boards and sketches after @, and a board tag opens its board', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await connect(page);

  await page.goto('/boards');
  await page.getByLabel('New board name').fill('Tag board');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('button', { name: 'Create board', exact: true }).click();
  await page.getByRole('link', { name: 'Sketches' }).click();
  await page.getByRole('button', { name: 'New sketch' }).click();
  const pad = page.getByRole('dialog');
  await pad.getByLabel('Title').fill('Tag page');
  await drawLine(page);
  const saved = page.waitForResponse(
    (response) => response.url().includes('/v1/sketches') && response.request().method() === 'POST',
  );
  await pad.getByRole('button', { name: 'Save', exact: true }).click();
  await saved;
  await expect(pad).toHaveCount(0);

  await page.goto('/');
  await page
    .getByRole('navigation', { name: 'Views' })
    .getByRole('link', { name: 'Golems' })
    .click();
  const name = 'Tag Tester';
  await createNamedBot(page, name);
  const composer = page.getByRole('textbox', { name: 'Message', exact: true });
  await composer.pressSequentially('what is left on @');
  const choices = page.getByRole('listbox');
  await expect(choices.getByRole('option', { name: /^Board: / }).first()).toBeVisible();
  await expect(choices.getByRole('option', { name: 'Sketch: Tag page' })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('tag-list.png') });
  await composer.pressSequentially('board/Tag');
  await choices.getByRole('option', { name: 'Board: Tag board' }).click();
  await page.getByRole('button', { name: 'Send' }).click();
  const chip = page.getByRole('main').locator('.board-tag').first();
  await expect(chip).toHaveText('@board/Tag board');
  await page.screenshot({ path: testInfo.outputPath('board-chip.png') });

  await chip.click();
  await expect(page).toHaveURL(/\/boards\/.+/);
  await expect(page.getByRole('heading', { name: 'Tag board' })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('board-opened.png') });
});
