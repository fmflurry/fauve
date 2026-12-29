import { expect, test } from '@playwright/test';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';

test.use({ storageState: { cookies: [], origins: [] }, reducedMotion: 'reduce' });

test('the portraits of an earlier drawing leave the device', async ({ page, request }) => {
  const created = await request.post(gatewayUrl + '/v1/bots', { data: { name: 'Portrait' } });
  expect(created.ok()).toBe(true);
  const { id } = await created.json();
  await page.route('**/v1/settings', async (route) => {
    const settings = await (await route.fetch()).json();
    await route.fulfill({ json: { ...settings, companionId: id } });
  });

  // The store as the first version of the app left it.
  await page.route('**/before', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<title>Before</title>' }),
  );
  await page.goto('/before');
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const asked = indexedDB.open('fauve-portraits', 1);
        asked.onupgradeneeded = () => asked.result.createObjectStore('pictures');
        asked.onerror = () => reject(asked.error);
        asked.onsuccess = () => {
          const db = asked.result;
          const saved = db.transaction('pictures', 'readwrite');
          saved.objectStore('pictures').put('data:image/webp;base64,AAAA', 'old look');
          saved.oncomplete = () => {
            db.close();
            resolve();
          };
        };
      }),
  );
  const kept = () =>
    page.evaluate(
      () =>
        new Promise<string[]>((resolve, reject) => {
          const asked = indexedDB.open('fauve-portraits');
          asked.onerror = () => reject(asked.error);
          asked.onsuccess = () => {
            const db = asked.result;
            const keys = db.transaction('pictures').objectStore('pictures').getAllKeys();
            keys.onsuccess = () => {
              db.close();
              resolve(keys.result.map(String));
            };
          };
        }),
    );
  expect(await kept()).toEqual(['old look']);

  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('fauve-companion-home')).toBeVisible();
  await expect.poll(kept).not.toContain('old look');
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});
