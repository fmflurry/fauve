import { expect, test } from '@playwright/test';
import { createNamedBot } from './create-named-bot';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';

test('finds an old message from another golem and opens the chat on it', async ({ page }) => {
  const word = `carreleur${Date.now()}`;
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await createNamedBot(page, `Finder ${Date.now()}`);
  const composer = page.getByRole('textbox', { name: 'Message', exact: false }).last();
  await composer.fill(`Le devis du ${word} est prêt`);
  await composer.press('Enter');
  const sent = page.locator('[data-message-id]').filter({ hasText: word }).first();
  await expect(sent).toBeVisible();
  await createNamedBot(page, `Other ${Date.now()}`);
  await expect(sent).toBeHidden();

  const apple = await page.evaluate(() => /Mac|iPhone|iPad/.test(navigator.userAgent));
  await page.keyboard.press(apple ? 'Meta+k' : 'Control+k');
  const field = page.getByLabel('Search every conversation and card');
  await expect(field).toBeFocused();
  await field.fill('nothing matches this');
  await expect(page.getByText('Nothing found.')).toBeVisible();
  await field.fill(word.toUpperCase());
  const hit = page.getByRole('list', { name: 'Chats' }).getByRole('button').first();
  await expect(hit).toContainText(word);
  await hit.click();
  await expect(field).toBeHidden();
  await expect(sent).toBeInViewport();
});
