import { expect, test, type APIRequestContext } from '@playwright/test';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';

const task = [
  'Move the checkout to the new payment page and keep the old one behind a flag.',
  `See https://example.com/${'a-very-long-path-'.repeat(8)}end for the notes.`,
  ...Array.from({ length: 24 }, (_, line) => `Step ${line + 1}: check one more screen.`),
  'Last line of the task.',
].join('\n');

async function archiveCard(request: APIRequestContext, name: string): Promise<string> {
  const post = async (path: string, data: unknown) => {
    const response = await request.post(`${gatewayUrl}${path}`, { data });
    expect(response.ok(), `${path} ${response.status()}`).toBe(true);
    return (await response.json()) as { id: string };
  };
  const board = await post('/v1/boards', { name });
  const card = await post(`/v1/boards/${board.id}/cards`, {
    title: 'Move the checkout to the new payment page',
    description: task,
    tags: ['waiting', 'chez Léo'],
  });
  await post(`/v1/boards/${board.id}/cards/${card.id}/archive`, {});
  return board.id;
}

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test('an archived card shows its whole task in one column on a phone', async ({
  page,
  request,
}, testInfo) => {
  const board = await archiveCard(request, `Phone archive ${testInfo.retry}`);
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.dot.live')).toHaveAttribute('aria-label', 'Connected');
  await page.goto(`/boards/${board}`);
  await page.getByRole('button', { name: 'Archive', exact: true }).tap();
  await page.getByRole('button', { name: /^Open Move the checkout/ }).tap();

  const dialog = page.getByRole('dialog', { name: /Move the checkout/ });
  const text = dialog.locator('.task');
  const details = dialog.getByRole('complementary', { name: 'Card details' });
  await expect(text).toBeVisible();
  await dialog.evaluate((sheet) =>
    Promise.all(sheet.getAnimations().map((animation) => animation.finished)),
  );
  await page.screenshot({ path: testInfo.outputPath('archived-card.png') });

  const column = (await text.boundingBox())!;
  expect(column.width).toBeGreaterThan(340);
  expect((await details.boundingBox())!.y).toBeGreaterThanOrEqual(column.y + column.height);

  // Each line of the task can be read: nothing is drawn over it once it is scrolled into view.
  const covered = await text.evaluate((shown) => {
    const box = shown.getBoundingClientRect();
    const scroller = shown.closest('.body')!;
    const hidden: number[] = [];
    for (let down = 10; down < box.height; down += 40) {
      scroller.scrollTop = 0;
      const view = scroller.getBoundingClientRect();
      scroller.scrollTop = shown.getBoundingClientRect().top + down - (view.top + view.height / 2);
      const y = shown.getBoundingClientRect().top + down;
      for (const x of [box.left + 12, box.left + box.width / 2, box.right - 12]) {
        if (document.elementFromPoint(x, y) !== shown) {
          hidden.push(down);
        }
      }
    }
    return hidden;
  });
  expect(covered).toEqual([]);

  const sideways = await dialog.evaluate((sheet) =>
    [document.scrollingElement!, sheet, ...sheet.querySelectorAll('*')]
      .filter((box) => box.scrollWidth > box.clientWidth + 1 && box.clientWidth > 0)
      .filter((box) => getComputedStyle(box).overflowX !== 'visible')
      .map((box) => box.className),
  );
  expect(sideways).toEqual([]);

  expect(await dialog.boundingBox()).toEqual({ x: 0, y: 0, width: 390, height: 844 });
  const close = dialog.getByRole('button', { name: 'Close', exact: true });
  const button = (await close.boundingBox())!;
  expect(button.height).toBeGreaterThanOrEqual(44);
  expect(button.y + button.height).toBeLessThanOrEqual(844);
  await close.tap();
  await expect(dialog).toHaveCount(0);
});
