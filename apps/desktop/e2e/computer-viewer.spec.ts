import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { ComputerActionInput, LiveInput } from '@fauve/shared';

async function openViewer(page: Page, liveDesktop = false) {
  const id = '11111111-1111-4111-8111-111111111111';
  const actions: ComputerActionInput[] = [];
  const screenshotPng = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 1280;
    canvas.height = 720;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#406384';
    context.fillRect(0, 0, 1280, 720);
    return canvas.toDataURL().split(',')[1];
  });
  await page.route('**/v1/computers', (route) =>
    route.fulfill({
      json: {
        computers: [
          {
            id,
            liveDesktop,
            name: 'Studio Mac mini (server)',
            platform: 'darwin',
            supported: true,
            enabled: true,
            online: true,
            permissions: { screenRecording: true, accessibility: true },
            screen: { width: 1280, height: 720 },
            lastSeenAt: new Date().toISOString(),
          },
        ],
      },
    }),
  );
  await page.route('**/v1/computers/*/actions', async (route) => {
    actions.push(route.request().postDataJSON().action);
    await route.fulfill({
      json: { ok: true, message: 'Took a screenshot.', screenshotPng, width: 1280, height: 720 },
    });
  });
  await page.addInitScript((url) => {
    const server = { id: crypto.randomUUID(), name: 'Studio', url };
    localStorage.setItem(
      'fauve.connections',
      JSON.stringify({ activeId: server.id, connections: [server] }),
    );
  }, process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937');
  await page.goto('/settings?section=computers');
  await page.getByRole('button', { name: 'Control Studio Mac mini (server)' }).click();
  return { viewer: page.getByRole('dialog'), actions };
}

test('control fits the remote display and routes only focused input to it', async ({ page }) => {
  const { viewer, actions } = await openViewer(page);
  const picture = viewer.getByRole('img');
  await expect(picture).toBeVisible();
  await viewer.getByRole('button', { name: 'Full screen' }).click();
  await expect(viewer.getByRole('button', { name: 'Exit full screen' })).toBeVisible();

  const area = await picture.boundingBox();
  expect(area!.width).toBeGreaterThan(1000);
  expect(area!.width / area!.height).toBeCloseTo(16 / 9, 2);
  await picture.dblclick();
  await expect.poll(() => actions.length).toBe(2);
  expect(actions[1]).toMatchObject({ kind: 'click', button: 'left', double: true });
  expect(Math.abs((actions[1] as { x: number }).x - 640)).toBeLessThan(3);
  expect(Math.abs((actions[1] as { y: number }).y - 360)).toBeLessThan(3);
  await page.keyboard.type('Hi');
  await page.keyboard.press('Enter');
  await expect.poll(() => actions.at(-1)).toEqual({ kind: 'key', key: 'Return', modifiers: [] });
  expect(
    actions
      .slice(2, -1)
      .map((a) => (a.kind === 'type' ? a.text : ''))
      .join(''),
  ).toBe('Hi');
  await picture.click();
  await expect
    .poll(() => actions.at(-1))
    .toMatchObject({ kind: 'click', button: 'left', double: false });
  await picture.click({ button: 'right' });
  await expect.poll(() => actions.at(-1)).toMatchObject({ kind: 'click', button: 'right' });
  const beforeControlClick = actions.length;
  await picture.click({ modifiers: ['Control'] });
  await page.keyboard.down('Control');
  await page.mouse.down();
  await page.keyboard.up('Control');
  await page.mouse.up();
  await viewer.getByLabel('Pointer action').selectOption('move');
  await picture.click();
  await expect.poll(() => actions.at(-1)).toMatchObject({ kind: 'move' });
  expect(actions.slice(beforeControlClick)).toMatchObject([
    { kind: 'click', button: 'right' },
    { kind: 'click', button: 'right' },
    { kind: 'move' },
  ]);
  await page.mouse.wheel(40, 80);
  await expect.poll(() => actions.at(-1)).toMatchObject({ kind: 'scroll', dx: 1, dy: 2 });
  await viewer.getByRole('button', { name: 'Keys', exact: true }).click();
  const field = viewer.getByRole('textbox');
  await field.fill('local');
  await field.press('End');
  expect(actions.at(-1)).toMatchObject({ kind: 'scroll' });
  await viewer.getByRole('button', { name: 'Exit full screen' }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(viewer.getByRole('button', { name: '⌘ Space' })).toBeInViewport({ ratio: 1 });
  expect(await viewer.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  await viewer.getByRole('button', { name: 'Auto-refresh' }).click();
  await expect.poll(() => actions.at(-1)).toEqual({ kind: 'screenshot' });
  await page.keyboard.press('Escape');
  await expect(viewer).toBeHidden();
});

test('live control receives frames and sends input without requesting a screenshot', async ({
  page,
}) => {
  const helper = resolve('../gateway/dist/live-desktop');
  const native = process.platform === 'darwin' && existsSync(helper);
  const input: LiveInput[] = [];
  if (!native)
    await page.addInitScript(() => {
      Reflect.deleteProperty(window, 'VideoDecoder');
    });
  const image = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 360;
    return canvas.toDataURL('image/jpeg').split(',')[1]!;
  });
  await page.route('**/v1/computers/*/live', (route) =>
    route.fulfill({ json: { ticket: 'single-use' } }),
  );
  await page.routeWebSocket('**/v1/computers/live', (ws) => {
    ws.onMessage((raw) => {
      const action = JSON.parse(raw.toString());
      if (!action.ticket) {
        input.push(action);
        return;
      }
      expect(action.ticket).toBe('single-use');
      if (native) {
        const video = execFileSync(helper, action.jpeg ? ['--test', '--jpeg'] : ['--test']);
        for (let i = 0; i < video.length;) {
          const end = i + 4 + video.readUInt32BE(i);
          ws.send(video.subarray(i + 4, end));
          i = end;
        }
      } else {
        expect(action.jpeg).toBe(true);
        ws.send(Buffer.concat([Buffer.from([3]), Buffer.from(image, 'base64')]));
      }
    });
  });
  const { viewer, actions } = await openViewer(page, true);
  const canvas = viewer.locator('canvas');
  await expect(canvas).toBeVisible();
  await expect(canvas).toHaveAttribute('width', '640');
  await viewer.getByRole('button', { name: 'Full screen' }).click();
  await canvas.dblclick();
  await page.keyboard.type('x');
  await expect.poll(() => input.at(-1)).toMatchObject({ kind: 'type', text: 'x' });
  expect(input.filter((a) => a.kind === 'pointer')).toMatchObject([
    { phase: 'down', clicks: 1 },
    { phase: 'up', clicks: 1 },
    { phase: 'down', clicks: 2 },
    { phase: 'up', clicks: 2 },
  ]);
  const area = (await canvas.boundingBox())!;
  const buttons = () => input.filter((a) => a.kind === 'pointer' || a.kind === 'click');
  const beforeClicks = buttons().length;
  await canvas.click({ button: 'right' });
  await canvas.click({ modifiers: ['Control'] });
  await canvas.click({ button: 'middle' });
  await canvas.click();
  await expect
    .poll(() => buttons().slice(beforeClicks))
    .toMatchObject([
      { kind: 'click', button: 'right' },
      { kind: 'click', button: 'right' },
      { phase: 'down', clicks: 1 },
      { phase: 'up', clicks: 1 },
    ]);
  const beforeDrag = buttons().length;
  await page.mouse.move(area.x + 10, area.y + 10);
  await page.mouse.down();
  // A context menu during a held primary press must not inject a second button.
  await canvas.evaluate((el) =>
    el.dispatchEvent(new MouseEvent('contextmenu', { button: 0, buttons: 1, bubbles: true })),
  );
  await page.mouse.move(area.x + 150, area.y + 150, { steps: 10 });
  await page.mouse.up();
  await page.mouse.wheel(4, 8);
  await expect.poll(() => input.at(-1)).toMatchObject({ kind: 'pixels', dx: 4, dy: 8 });
  const drag = buttons().slice(beforeDrag);
  expect(drag[0]).toMatchObject({ phase: 'down' });
  expect(drag.length).toBeGreaterThan(2);
  for (const step of drag.slice(1, -1)) expect(step).toMatchObject({ phase: 'drag' });
  expect(drag.at(-1)).toMatchObject({ phase: 'up' });
  expect(actions).toEqual([]);
  await viewer.getByRole('button', { name: 'Switch to screenshots' }).click();
  await expect(viewer.getByRole('img')).toBeVisible();
  expect(actions).toEqual([{ kind: 'screenshot' }]);
});

test('a failed live connection falls back to screenshots and offers a retry', async ({ page }) => {
  await page.route('**/v1/computers/*/live', (route) => route.fulfill({ status: 404, json: {} }));
  const { viewer, actions } = await openViewer(page, true);
  await expect(viewer.getByRole('img')).toBeVisible();
  await expect(viewer.getByText(/Using screenshot controls/)).toBeVisible();
  await expect(viewer.getByRole('button', { name: 'Go live' })).toBeEnabled();
  expect(actions).toEqual([{ kind: 'screenshot' }]);
});
