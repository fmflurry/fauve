import { expect, test, type Page } from '@playwright/test';
import { createNamedBot } from './create-named-bot';

test.use({ locale: 'fr-FR' });

async function connect(page: Page) {
  await page.goto('/');
  await page
    .getByLabel('Gateway URL')
    .fill(process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937');
  await page.getByRole('button', { name: 'Se connecter', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Plugins', exact: true })).toBeVisible();
}

test('Shopping List stays in sync from chat to a phone and delegates the remaining products', async ({
  page,
  browser,
}, testInfo) => {
  await connect(page);
  const name = 'Moka' + Date.now();
  await createNamedBot(page, name);
  await page
    .getByLabel('Message', { exact: true })
    .fill(
      'Courses : 500 g de tomates, 6 bananes, 2 L de lait, 6 œufs, beurre doux et une baguette',
    );
  await page.getByRole('button', { name: 'Envoyer', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Accède à ta liste' })).toBeVisible();
  const card = page.locator('fauve-shopping-list');
  await expect(card).toContainText('0 sur 6');
  await card.getByRole('checkbox', { name: '6 bananes' }).check();
  await expect(card).toContainText('1 sur 6');
  const phone = await browser.newPage({
    locale: 'fr-FR',
    viewport: { width: 375, height: 812 },
    isMobile: true,
    hasTouch: true,
  });
  try {
    await connect(phone);
    await phone.getByRole('link', { name: 'Plugins', exact: true }).click();
    const modal = phone.getByRole('dialog', { name: 'Plugins' });
    await phone.getByRole('button', { name: 'En magasin' }).click();
    await expect(modal).toContainText('5 éléments restants');
    await modal.getByRole('checkbox', { name: 'beurre doux' }).check();
    await expect(card).toContainText('2 sur 6');
    await expect(modal.getByText('4 éléments restants')).toBeVisible();
    expect(await modal.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await phone.screenshot({ path: testInfo.outputPath('shopping-phone.png') });
    await page.screenshot({ path: testInfo.outputPath('shopping-chat.png') });
    await card.getByRole('button', { name: 'Confier à l’agent' }).click();
    const review = page.getByRole('dialog', { name: 'Plugins' });
    await expect(review.getByRole('combobox').locator('option:checked')).toHaveText(name);
    await expect(review).not.toContainText('bananes');
    await expect(review).not.toContainText('beurre');
    await expect(review).toContainText('6 œufs');
    await review.getByRole('button', { name: 'Préparer le panier (4)' }).click();
    await expect(page.locator('.transcript')).toContainText('Prépare mon panier de courses');
    await modal.getByRole('button', { name: 'Terminer' }).click();
    await expect(card).toContainText('0 sur 4');
    await modal.getByRole('button', { name: 'Annuler' }).click();
    await expect(card).toContainText('2 sur 6');
    await modal.getByRole('button', { name: 'Fermer' }).click();
    await page.getByRole('link', { name: 'Plugins', exact: true }).click();
    await page.getByLabel('Ajouter un article').fill('Café');
    await page.getByLabel('Ajouter un article').press('Enter');
    await expect(page.locator('main')).toContainText('Café');
    await page.screenshot({ path: testInfo.outputPath('shopping-plugins.png') });
    await page.getByRole('button', { name: 'Modifier Café' }).click();
    await page.getByLabel('Modifier l’article').fill('Café moulu');
    const appearance = page.getByRole('button', { name: 'Personnaliser l’affichage' });
    await expect(appearance).toBeDisabled();
    await page.getByRole('button', { name: 'OK' }).click();
    await expect(appearance).toBeEnabled();
    await expect(page.locator('main')).toContainText('Café moulu');

    await page.getByRole('button', { name: '+ Nouvelle liste' }).click();
    await page.getByLabel('Nom de la liste').fill('Marché');
    await page.getByRole('button', { name: 'Créer', exact: true }).click();
    const active = page.getByLabel('Liste active');
    await expect(active.locator('option:checked')).toHaveText('Marché');
    await expect(page.locator('main')).not.toContainText('Café moulu');
    await page.getByRole('button', { name: 'Renommer la liste' }).click();
    await page.getByLabel('Nom de la liste').fill('Samedi');
    await page.getByRole('button', { name: 'Enregistrer', exact: true }).click();
    await expect(active.locator('option:checked')).toHaveText('Samedi');
    await active.selectOption({ label: 'Mes courses' });
    await expect(page.locator('main')).toContainText('Café moulu');
    await active.selectOption({ label: 'Samedi' });
    await expect(page.locator('main')).not.toContainText('Café moulu');
    await page.getByRole('button', { name: 'Supprimer la liste' }).click();
    await page.getByRole('button', { name: 'Supprimer', exact: true }).click();
    await expect(active.locator('option:checked')).toHaveText('Mes courses');
    await page.getByRole('link', { name: 'Gérer les plugins' }).click();
    await expect(page.getByRole('button', { name: 'Shopping List', exact: true })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('shopping-catalog.png') });
    await page.getByRole('button', { name: 'Shopping List', exact: true }).click();
    const agents = page.getByRole('switch', { name: 'Accès des agents' });
    await agents.click();
    await expect(agents).not.toBeChecked();
    await expect(phone.getByRole('button', { name: 'Confier à l’agent' })).toHaveCount(0);
    await agents.click();
    await expect(agents).toBeChecked();
    await expect(agents).toBeEnabled();
    await page.screenshot({ path: testInfo.outputPath('shopping-settings.png') });
    const toggle = page.getByRole('switch', { name: 'Activer Shopping List' });
    await toggle.click();
    await expect(phone.getByRole('link', { name: 'Shopping List', exact: true })).toHaveCount(0);
    await expect(
      phone
        .getByText('Aucun plugin actif')
        .or(phone.locator('fauve-plugin-panel, #shopping > fauve-plugin-calendar')),
    ).toBeVisible();
    await toggle.click();
    await expect(phone.locator('main')).toContainText('Café moulu');
    await page.getByRole('link', { name: 'Ouvrir Shopping List' }).click();
    await expect(page.locator('main')).toContainText('Café moulu');
  } finally {
    await phone.close();
  }
});

async function openPlugins(page: Page) {
  await connect(page);
  await page.getByRole('link', { name: 'Plugins', exact: true }).click();
}

test('previews Shopping List changes privately and syncs only on save', async ({
  page,
  browser,
}, info) => {
  await openPlugins(page);
  const phone = await browser.newPage({
    locale: 'fr-FR',
    viewport: { width: 375, height: 812 },
    isMobile: true,
    hasTouch: true,
  });
  try {
    await openPlugins(phone);
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const customize = 'Personnaliser l’affichage';
    const save = button('Enregistrer l’affichage');
    const template = page.getByLabel('Modèle d’affichage');
    await button(customize).click();
    const prompt = page.getByLabel('Que veux-tu changer');
    await prompt.fill('Une grille bleue avec des grandes cases et des icônes, par état');
    await button('Créer un aperçu').click();
    await expect(page.getByText(/Aucun modèle disponible/)).toBeVisible();
    await page.route('**/v1/plugins/draft', async (route) => {
      const body = route.request().postDataJSON();
      expect(body.pluginId).toBe('shopping');
      expect(body.template.layout).toBe('list');
      expect(body.idea).toContain('grille');
      await route.fulfill({
        json: {
          ...body.template,
          layout: 'grid',
          groupBy: 'status',
          icons: 'always',
          largeCheckboxes: true,
          accent: 'blue',
        },
      });
    });
    await button('Créer un aperçu').click();
    const grid = 'fauve-shopping-list [data-layout="grid"]';
    await expect(page.locator(grid).first()).toBeVisible();
    await expect(page.locator('fauve-shopping-list')).toHaveAttribute('inert', '');
    await expect(phone.locator(grid)).toHaveCount(0);
    await page.screenshot({ path: info.outputPath('shopping-preview.png') });
    await page.route('**/v1/plugins/draft', async (route) => {
      const body = route.request().postDataJSON();
      expect(body.template.layout).toBe('grid');
      await route.fulfill({ json: { ...body.template, accent: 'green' } });
    });
    await prompt.fill('Mets plutôt du vert.');
    await button('Créer un aperçu').click();
    await button('Modèle JSON').click();
    await expect(template).toHaveValue(/"green"/);
    const proposed = await template.inputValue();
    await template.fill('{"html":"<script>"}');
    await expect(save).toBeDisabled();
    await expect(page.getByText(/Modèle invalide/)).toBeVisible();
    await template.fill(proposed.replace('"after"', '"before"'));
    await save.click();
    await expect(button(customize)).toBeVisible();
    await expect(page.locator('fauve-shopping-list')).not.toHaveAttribute('inert', '');
    await expect(phone.locator('fauve-shopping-list section')).toHaveClass(/big-check/);
    await phone.getByRole('button', { name: customize }).click();
    await phone.getByRole('button', { name: 'Modèle JSON' }).click();
    await expect(phone.getByLabel('Modèle d’affichage')).toHaveValue(/"before"/);
    await phone.screenshot({ path: info.outputPath('shopping-phone.png') });
    expect(await phone.locator('main').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
      true,
    );
    await button(customize).click();
    await button('Rétablir l’original').click();
    await button('Annuler').click();
    await expect(page.locator('fauve-shopping-list section')).toHaveClass(/big-check/);
    await button(customize).click();
    await button('Rétablir l’original').click();
    await save.click();
    await expect(phone.getByText(/L’affichage a changé/)).toBeVisible();
    await expect(page.locator('fauve-shopping-list section')).not.toHaveClass(/big-check/);
  } finally {
    await phone.close();
  }
});

test('the phone confirmation opens the original list after a reload and an active list change', async ({
  page,
  request,
}, info) => {
  const gateway = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';
  const endpoint = gateway + '/v1/plugins/shopping';
  const change = async (data: object) => {
    const { revision } = await (await request.get(endpoint)).json();
    const response = await request.post(endpoint, { data: { ...data, revision } });
    expect(response.ok()).toBe(true);
    return response.json();
  };
  const old = await (await request.get(endpoint)).json();
  const target = await change({ type: 'create', name: 'Épicerie' });
  await page.setViewportSize({ width: 390, height: 844 });
  await connect(page);
  const name = 'Golem des courses';
  await createNamedBot(page, name);
  await page
    .getByLabel('Message', { exact: true })
    .fill('Je rajoute sirop d’érable et beurre de cacahuète dans ma liste de courses.');
  await page.getByRole('button', { name: 'Envoyer', exact: true }).click();
  const open = page.getByRole('button', { name: 'Accède à ta liste' });
  await expect(open).toBeVisible();
  await expect(page.locator('fauve-shopping-list')).toHaveCount(0);
  await expect(page.locator('.transcript')).toContainText(
    'C’est fait, j’ai ajouté 2 articles à ta liste.',
  );
  await page.screenshot({ path: info.outputPath('shopping-confirmation.png') });
  await open.click();
  const modal = page.getByRole('dialog', { name: 'Plugins' });
  await expect(modal.getByRole('checkbox', { name: 'sirop d’érable' })).toBeVisible();
  await expect(modal.getByRole('checkbox', { name: 'beurre de cacahuète' })).toBeVisible();
  await expect(modal.getByRole('checkbox')).toHaveCount(2);
  await page.screenshot({ path: info.outputPath('shopping-destination.png') });
  await expect(modal.getByRole('heading', { name: 'À classer' })).toBeVisible();
  const pick = modal.getByLabel('Quel rayon pour sirop d’érable ?');
  await pick.selectOption({ label: 'Boissons' });
  await expect(pick).toHaveCount(0);
  await modal.getByRole('button', { name: 'Modifier beurre de cacahuète' }).click();
  await modal.getByLabel('Rayon de l’article').selectOption({ label: 'Autres articles' });
  await modal.getByRole('button', { name: 'OK', exact: true }).click();
  await expect(modal.getByRole('heading', { name: 'Autres articles' })).toBeVisible();
  await expect(modal.getByRole('heading', { name: 'À classer' })).toHaveCount(0);
  await expect(modal.getByRole('heading', { name: 'Boissons' })).toBeVisible();
  await modal.getByRole('button', { name: 'Fermer' }).click();
  await change({ type: 'select', listId: old.listId });
  await page.reload();
  const bot = page.locator('aside').getByRole('button', { name, exact: true });
  await expect(bot.or(open)).toBeVisible();
  if (await bot.isVisible()) await bot.click();
  await open.click();
  await expect(modal.getByLabel('Liste active').locator('option:checked')).toHaveText('Épicerie');
  await expect(modal.getByRole('heading', { name: 'Boissons' })).toBeVisible();
  await expect(modal.getByRole('checkbox')).toHaveCount(2);
  await modal.getByRole('button', { name: 'Fermer' }).click();
  await change({ type: 'delete', listId: target.listId });
  await expect(open).toHaveCount(0);
  await expect(page.getByText('Cette liste n’est plus disponible.')).toBeVisible();
});

test('all workspace tabs keep the same default and resized sidebar width', async ({ page }) => {
  await connect(page);
  const views = page.getByRole('navigation', { name: 'Vues' });
  const panel = page.locator('#fauve-side-panel');
  await expect(panel).toHaveCSS('width', '272px');
  for (const name of ['Boards', 'Croquis', 'Canaux', 'Plugins']) {
    await views.getByRole('link', { name }).click();
    await expect(panel).toHaveAttribute('aria-label', name);
    await expect(panel).toHaveCSS('width', '272px');
  }

  await page.getByRole('separator', { name: 'Redimensionner le panneau latéral' }).press('End');
  await expect(panel).toHaveCSS('width', '480px');
  await views.getByRole('link', { name: 'Agents' }).click();
  await expect(panel).toHaveAttribute('aria-label', 'Agents');
  await expect(panel).toHaveCSS('width', '480px');
  await views.getByRole('link', { name: 'Plugins' }).click();
  await expect(panel).toHaveAttribute('aria-label', 'Plugins');
  await expect(panel).toHaveCSS('width', '480px');
});
