import { test, expect } from '@playwright/test';
const gateway = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';

test('changes a client shortcut, persists it across reloads and restores the default', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'chromium', 'Desktop keyboard');
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gateway);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.dot.live')).toHaveAttribute('aria-label', 'Connected');
  await page.keyboard.press('Control+Comma');
  await expect(page).toHaveURL(/settings/);
  const edit = page.getByRole('button', { name: 'Change Open Settings' });
  await edit.click();
  const apple = await page.evaluate(() => /Mac|iPhone|iPad/.test(navigator.userAgent));
  await page.keyboard.press(apple ? 'Meta+k' : 'Control+k');
  await expect(page.getByText(/already used by Search everything/)).toBeVisible();
  await edit.click();
  await page.keyboard.press('Control+Shift+j');
  await expect(page.getByRole('button', { name: 'Reset Open Settings' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('keyboard.png') });
  await page.goto('/');
  await expect(page.locator('.dot.live')).toHaveAttribute('aria-label', 'Connected');
  await page.keyboard.press('Control+Comma');
  await expect(page).not.toHaveURL(/settings/);
  await page.keyboard.press('Control+Shift+j');
  await expect(page).toHaveURL(/settings/);
  await page.getByRole('button', { name: 'Reset Open Settings' }).click();
  await expect(page.getByRole('button', { name: 'Reset Open Settings' })).not.toBeVisible();
});

test('Windows client can override a busy selection shortcut and reset it without a server change', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'chromium', 'Windows shell fixture');
  await page.addInitScript((url) => {
    Object.defineProperty(navigator, 'userAgent', {
      value: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
    });
    const id = crypto.randomUUID();
    localStorage.setItem(
      'fauve.connections',
      JSON.stringify({ activeId: id, connections: [{ id, name: 'Home', url }] }),
    );
    const answers: Record<string, unknown> = {
      desktop_update_settings: true,
      connection_defaults: { mode: 'client', gatewayUrl: url },
      host_setup_state: { kind: 'client', wizard: false, needsDataDir: false },
      gateway_supervisor_status: { phase: 'external' },
      keychain_get: '',
    };
    let conflict = true;
    Object.assign(window, {
      __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => undefined },
      __TAURI_INTERNALS__: {
        metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
        transformCallback: () => 1,
        invoke: async (command: string, args: { accelerator?: string; probe?: boolean }) => {
          if (command === 'region_shortcut' && args.probe && conflict) {
            conflict = false;
            throw new Error('in use');
          }
          return answers[command] ?? null;
        },
      },
    });
  }, gateway);
  await page.setViewportSize({ width: 1150, height: 840 });
  await page.goto('/settings');
  const toggle = page.getByRole('switch', { name: 'Enable selection shortcut' });
  const edit = page.getByRole('button', { name: 'Change Ask about a selection' });
  await expect(page.getByText('Ctrl + Shift + Space', { exact: true })).toBeVisible();
  await toggle.click();
  await expect(page.getByText(/Shortcut unavailable/)).toBeVisible();
  await expect(toggle).not.toBeChecked();
  await edit.click();
  await page.keyboard.press('Control+Shift+g');
  await toggle.click();
  await expect(toggle).toBeChecked();
  await expect(page.getByText('Ctrl + Shift + G', { exact: true })).toBeVisible();
  await page.reload();
  await expect(toggle).toBeChecked();
  await expect(page.getByText('Ctrl + Shift + G', { exact: true })).toBeVisible();
  await page.getByRole('heading', { name: 'Keyboard' }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('windows.png') });
  const reset = page.getByRole('button', { name: 'Reset Ask about a selection' });
  await reset.click();
  await expect(page.getByText(/Shortcut unavailable/)).toBeVisible();
  await expect(page.getByText('Ctrl + Shift + G', { exact: true })).toBeVisible();
  await reset.click();
  await expect(page.getByText('Ctrl + Shift + Space', { exact: true })).toBeVisible();
});
