import { expect, test, type Page } from '@playwright/test';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';

type Call = { readonly command: string; readonly at: number };

/** Default to the full desktop shell with a staged update. */
async function openShell(
  page: Page,
  refusals: Record<string, string> = {},
  shell: 'desktop' | 'source' | 'client' = 'desktop',
): Promise<void> {
  await page.setViewportSize({ width: 960, height: 720 });
  await page.addInitScript(
    ({ url, refusals, shell }) => {
      const id = crypto.randomUUID();
      localStorage.setItem(
        'fauve.connections',
        JSON.stringify({ activeId: id, connections: [{ id, name: 'Studio', url }] }),
      );
      const calls: Call[] = [];
      let checks = 0;
      const answers: Record<string, unknown> = {
        desktop_update_settings: shell === 'source' ? null : true,
        desktop_update_check: shell === 'source' ? null : '9.9.9',
        'plugin:app|identifier': shell !== 'desktop' ? 'app.fauve.client' : 'app.fauve.desktop',
        connection_defaults: { mode: 'client', gatewayUrl: url },
        host_setup_state: { kind: 'client', wizard: false, needsDataDir: false },
        gateway_supervisor_status: { phase: 'external' },
        keychain_get: '',
      };
      Object.assign(window, {
        shellCalls: calls,
        __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => undefined },
        __TAURI_INTERNALS__: {
          metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
          transformCallback: () => 1,
          invoke: async (command: string) => {
            if (command === 'desktop_update_check' && shell === 'client') {
              if (++checks === 1) throw 'Network unavailable';
              return '2.3.4';
            }
            if (command.startsWith('desktop_update_restart')) {
              calls.push({ command, at: performance.now() });
            }
            if (refusals[command]) throw refusals[command];
            return answers[command] ?? null;
          },
        },
      });
    },
    { url: gatewayUrl, refusals, shell },
  );
  await page.goto('/');
}

const calls = (page: Page): Promise<Call[]> =>
  page.evaluate(() => (window as unknown as { shellCalls: Call[] }).shellCalls);

test('a newer gateway lets the standalone client check its own releases without reloading', async ({
  page,
  request,
}) => {
  const { bots } = await (await request.get(gatewayUrl + '/v1/bots')).json();
  const settings = await (await request.get(gatewayUrl + '/v1/settings')).json();
  await page.route('**/v1/settings', (route) =>
    route.fulfill({ json: { ...settings, companionId: bots[0].id } }),
  );
  await page.addInitScript(() => localStorage.removeItem('fauve.entry'));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  let version = '0.235.0';
  let checks = 0;
  let documents = 0;
  page.on('request', (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) documents++;
  });
  await page.route('**/health', (route) => route.fulfill({ json: { ok: true, version: '9.9.9' } }));
  await page.route('https://api.github.com/repos/fmflurry/fauve/releases?*', (route) => {
    checks++;
    return route.fulfill({
      json: [
        {
          tag_name: 'client-v' + version,
          draft: false,
          prerelease: false,
          assets: [
            'Fauve-Client-macos-universal.zip',
            'Fauve-Client-linux-x64.AppImage',
            'Fauve-Client-windows-x64.exe',
            'SHA256SUMS',
          ].map((name) => ({ name })),
        },
      ],
    });
  });
  await openShell(page, {}, 'source');
  const badge = page.locator('fauve-companion-home header.bar fauve-update-badge');
  await badge.getByRole('button', { name: 'Check for updates' }).click();
  await expect(page).toHaveURL(/settings\?section=general#app-version$/);
  const about = page.locator('#app-version');
  await expect(about).toBeInViewport();
  await expect(about).toContainText('Server: Fauve 9.9.9');
  await expect(about).toContainText('Up to date');
  await about.screenshot({ path: test.info().outputPath('up-to-date.png') });
  expect(checks).toBe(1);
  await page.getByRole('link', { name: 'Back', exact: true }).click();
  await expect(badge).toBeAttached();
  await expect(badge.getByRole('button')).toHaveCount(0);
  await page.goBack();
  version = '2.3.4';
  await about.getByRole('button', { name: 'Check for updates' }).click();
  await expect(about).toContainText('Fauve 2.3.4 is available');
  await expect(about.getByRole('button', { name: /Open GitHub/ })).toBeVisible();
  await about.screenshot({ path: test.info().outputPath('client-release.png') });
  expect(documents).toBe(1);
  expect(await calls(page)).toEqual([]);
});

test('a signed client retries at home, stages its own version and requests a native restart', async ({
  page,
  request,
}) => {
  const { bots } = await (await request.get(gatewayUrl + '/v1/bots')).json();
  const settings = await (await request.get(gatewayUrl + '/v1/settings')).json();
  await page.route('**/v1/settings', (route) =>
    route.fulfill({ json: { ...settings, companionId: bots[0].id } }),
  );
  await page.addInitScript(() => localStorage.removeItem('fauve.entry'));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  let documents = 0;
  page.on('request', (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) documents++;
  });
  await page.route('**/health', (route) => route.fulfill({ json: { ok: true, version: '9.9.9' } }));
  await openShell(page, {}, 'client');
  const badge = page.locator('fauve-companion-home header.bar fauve-update-badge');
  await badge.getByRole('button', { name: 'Check for updates' }).click();
  const about = page.locator('#app-version');
  await expect(about).toContainText('Server: Fauve 9.9.9');
  await expect(about).toContainText('Fauve 2.3.4 will install when you quit.');
  await expect(about.getByRole('button', { name: /Open GitHub/ })).toHaveCount(0);
  await about.screenshot({ path: test.info().outputPath('signed-client.png') });
  const notice = page.getByRole('complementary', { name: 'Desktop update' });
  await notice.getByRole('button', { name: 'Update now' }).click();
  await expect
    .poll(async () => (await calls(page)).map((c) => c.command))
    .toEqual(['desktop_update_restart_check', 'desktop_update_restart']);
  expect(documents).toBe(1);
});

type Light = {
  readonly corner: readonly number[];
  readonly seen: boolean;
  readonly pointer: string;
  readonly radii: readonly number[];
};

/** Reads the light on every frame, in the page: it is brief, and a busy test may ask too late. */
const recordLight = (page: Page): Promise<void> =>
  page.addInitScript(() => {
    const light = { corner: [] as number[], seen: false, pointer: '', radii: [] as number[] };
    Object.assign(window, { light });
    const read = (): void => {
      requestAnimationFrame(read);
      const canvas = document.querySelector<HTMLCanvasElement>('canvas.restart-aura');
      const gl = canvas?.getContext('webgl');
      const program = gl?.getParameter(gl.CURRENT_PROGRAM) as WebGLProgram | null;
      if (!canvas || !gl || !program) return;
      const uniform = (name: string) =>
        gl.getUniform(program, gl.getUniformLocation(program, name)!);
      light.corner = Array.from(uniform('uFrom') as Float32Array);
      light.seen ||= canvas.checkVisibility();
      light.pointer = getComputedStyle(canvas).pointerEvents;
      light.radii.push(uniform('uRadius') as number);
    };
    requestAnimationFrame(read);
  });

const recordedLight = (page: Page): Promise<Light> =>
  page.evaluate(() => (window as unknown as { light: Light }).light);

test('a light crosses the app from the button, then the app restarts', async ({ page }) => {
  await openShell(page);
  const notice = page.getByRole('complementary', { name: 'Desktop update' });
  await notice.getByRole('button', { name: 'Update now' }).click();
  await expect(page.locator('canvas.restart-aura')).toBeVisible();
  await expect(notice.getByRole('button', { name: 'Restarting…' })).toBeDisabled();
  await expect.poll(async () => (await calls(page)).length).toBe(2);
  const [check, restart] = await calls(page);
  expect(check!.command).toBe('desktop_update_restart_check');
  expect(restart!.command).toBe('desktop_update_restart');
  expect(restart!.at - check!.at).toBeGreaterThan(1500);
  // The app stays covered until the shell takes its window away.
  await expect(page.locator('canvas.restart-aura')).toBeVisible();
});

test('a golem that starts to work under the light keeps the app open', async ({ page }) => {
  await openShell(page, { desktop_update_restart: 'Rocky is working. Try restarting later.' });
  const notice = page.getByRole('complementary', { name: 'Desktop update' });
  await notice.getByRole('button', { name: 'Update now' }).click();
  await expect(notice).toContainText('Rocky is working');
  await expect(page.locator('canvas.restart-aura')).toHaveCount(0);
  await expect(notice.getByRole('button', { name: 'Update now' })).toBeEnabled();
});

test('the first launch of a newer build reveals it once and briefly confirms the update', async ({
  page,
}) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem('fauve.lastAppVersion')) {
      localStorage.setItem('fauve.lastAppVersion', '0.1.0');
    }
  });
  await recordLight(page);
  await openShell(page);
  const message = page.getByRole('status').filter({ hasText: 'Fauve updated' });
  await expect(message).toBeVisible();
  const light = await recordedLight(page);
  expect(light.seen).toBe(true);
  expect(light.pointer).toBe('none');
  // The arc shrinks toward the bottom right on every frame, exposing the top left first.
  expect(light.corner).toEqual([960, 720]);
  expect(light.radii.at(-1)).toBeLessThan(light.radii[0]!);
  expect(light.radii).toEqual([...light.radii].sort((a, b) => b - a));
  await expect(page.locator('canvas.restart-aura')).toHaveCount(0);
  await expect(message.locator('button')).toHaveCount(0);
  await expect(message.locator('svg')).toBeVisible();
  await expect(message).toBeHidden({ timeout: 3500 });
  await page.reload();
  await expect(page.getByRole('button', { name: 'Update now' })).toBeVisible();
  expect((await recordedLight(page)).radii).toEqual([]);
  await expect(message).toHaveCount(0);
  expect(await calls(page)).toEqual([]);
});
