import { expect, type Page } from '@playwright/test';

export async function createNamedBot(page: Page, name: string, description = ''): Promise<void> {
  const french = (await page.locator('html').getAttribute('lang')) === 'fr';
  await page.getByRole('button', { name: french ? 'Ajouter un agent' : 'Add agent' }).click();
  await page.getByLabel(french ? 'Nom de l’agent' : 'Agent name', { exact: true }).fill(name);
  await page.getByLabel('Description', { exact: true }).fill(description);
  await page.getByRole('button', { name: french ? 'Créer un agent' : 'Create agent' }).click();
  await page.locator('aside').getByRole('button', { name, exact: true }).last().click();
  if ((page.viewportSize()?.width ?? Infinity) <= 700) {
    await expect(page.locator('aside')).toHaveCount(0);
  }
}
