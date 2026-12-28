import { expect, test, type Page } from '@playwright/test';

test.use({ locale: 'fr-FR' });

const gateway = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';

test.afterEach(async ({ request }) => {
  const url = gateway + '/v1/plugins/agenda';
  const state = await (await request.get(url)).json();
  if (state.enabled)
    await request.post(url, { data: { type: 'enable', enabled: false, revision: state.revision } });
});

test('enables Agenda separately, creates a local event and a reminder, edits and removes it', async ({
  page,
}, info) => {
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gateway);
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click();
  await click('Se connecter');
  await expect(page.getByRole('img', { name: 'Connecté', exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Plugins', exact: true }).click();
  await page.getByRole('link', { name: 'Gérer les plugins' }).click();
  await expect(page.getByRole('button', { name: 'Agenda Fauve' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('plugins.png') });
  await click('Agenda Fauve');
  const enable = page.getByRole('switch', { name: 'Activer Agenda' });
  await expect(enable).not.toBeChecked();
  await enable.click();
  await expect(enable).toBeChecked();
  await expect(page.getByRole('switch', { name: 'Accès des golems' })).not.toBeChecked();
  await page.route('**/v1/plugins/agenda', async (route) => {
    if (route.request().method() === 'POST')
      await route.fulfill({ status: 409, json: { error: 'changed' } });
    else await route.continue();
  });
  const access = page.getByRole('switch', { name: 'Accès des golems' });
  await access.click();
  await expect(page.getByText(/Impossible d’enregistrer les modifications/)).toBeVisible();
  await expect(access).not.toBeChecked();
  await page.unroute('**/v1/plugins/agenda');
  await page.getByRole('link', { name: /Ouvrir Agenda Fauve/ }).click();
  await page.setViewportSize({ width: 2240, height: 1100 });
  const workspace = await page.locator('fauve-plugins-page main').evaluate((el) => el.clientWidth);
  const calendar = await page.locator('fauve-plugin-calendar').evaluate((el) => el.clientWidth);
  expect(workspace - calendar).toBeLessThanOrEqual(40);
  await click('Mois suivant');
  await click('+ Événement');
  await page.getByLabel('Titre de l’événement').fill('Visite de l’atelier');
  await page.getByLabel('Lieu', { exact: true }).fill('Bruxelles');
  await click('Enregistrer');
  const event = page.locator('fauve-plugin-calendar .event');
  await expect(event).toContainText('Visite de l’atelier');
  await expect(event.locator('fauve-meeting-details')).toHaveCount(0);
  await event.locator('summary').click();
  await page.getByLabel('Déclencheur').selectOption('15');
  await page.getByLabel('M’envoyer une notification').check();
  await click('Enregistrer le déclencheur');
  await expect(event.locator('summary')).toContainText('15 min avant');
  await page.locator('fauve-plugins-page main').evaluate((el) => (el.scrollTop = 0));
  await page.screenshot({ path: info.outputPath('agenda.png') });
  await click('Modifier');
  await page.getByLabel('Titre de l’événement').fill('Visite du musée');
  await click('Enregistrer');
  await expect(event).toContainText('Visite du musée');
  await expect(event.locator('summary')).toContainText('15 min avant');
  await page.setViewportSize({ width: 375, height: 812 });
  const panel = page.locator('fauve-plugin-calendar');
  await page.locator('fauve-plugins-page main').evaluate((el) => (el.scrollTop = 0));
  await page.screenshot({ path: info.outputPath('phone.png') });
  expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await click('Modifier');
  await click('Supprimer');
  await click('Confirmer la suppression');
  await expect(event).toHaveCount(0);
  await click('Catégories');
  await expect(page.getByLabel('Catégorie à configurer')).toHaveValue('birthday');
  await page.getByLabel('La veille', { exact: true }).check();
  await page.getByLabel('Heure la veille').fill('18:30');
  await page.getByLabel('Le jour même', { exact: true }).check();
  await expect(page.getByLabel('Heure le jour même')).toHaveValue('09:00');
  await page.screenshot({ path: info.outputPath('categories.png') });
  expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await click('Enregistrer la catégorie');
  await expect(panel.getByRole('status')).toContainText('Catégorie enregistrée');
  await click('+ Événement');
  await page.getByLabel('Titre de l’événement').fill('Anniversaire de Lou');
  await page.getByLabel('Toute la journée').check();
  await click('Enregistrer');
  await expect(event).toContainText('La veille à 18:30 · Le jour même à 09:00');
  const category = event.getByLabel('Catégorie');
  await expect(category.locator('option:checked')).toHaveText('Auto · Anniversaires');
  await category.selectOption('none');
  await expect(category).toHaveValue('none');
  await expect(event).not.toContainText('09:00');
  await category.selectOption('birthday');
  await expect(category).toHaveValue('birthday');
  await expect(event).toContainText('Le jour même à 09:00');
  await click('Modifier');
  await click('Supprimer');
  await click('Confirmer la suppression');
  await expect(event).toHaveCount(0);
  await click('Catégories');
  await click('+ Catégorie');
  await page.getByLabel('Nom de la catégorie', { exact: true }).fill('Sport');
  await page.getByLabel('Mots-clés séparés par des virgules').fill('vélo, natation');
  await click('Enregistrer la catégorie');
  await expect(panel.getByRole('status')).toContainText('Catégorie enregistrée');
  await click('Catégories');
  await page.getByLabel('Catégorie à configurer').selectOption({ label: 'Sport' });
  await click('Supprimer');
  await click('Confirmer la suppression');
  await expect(panel.getByRole('status')).toContainText('Catégorie supprimée');
  // Only discovery is stubbed. Saving the selection and reloading the month use the gateway.
  await page.route('**/v1/plugins/agenda', async (route) => {
    const req = route.request();
    if (req.method() === 'POST' && req.postDataJSON()?.operation?.type === 'list') {
      await route.fulfill({
        json: [
          { id: 'work', name: 'Travail', source: 'Exchange', writable: true },
          { id: 'holidays', name: 'Congés', source: 'iCal', writable: false },
        ],
      });
      return;
    }
    await route.continue();
  });
  await click('Sources');
  const endpoint = gateway + '/v1/plugins/agenda';
  const state = await (await page.request.get(endpoint)).json();
  const refresh = page.waitForResponse(
    (res) =>
      res.url() === endpoint &&
      res.request().method() === 'POST' &&
      res.request().postDataJSON().operation?.type === 'month',
  );
  expect(
    (
      await page.request.post(endpoint, {
        data: { type: 'agents', revision: state.revision, agents: true },
      })
    ).ok(),
  ).toBe(true);
  await refresh;
  await click('Enregistrer la sélection');
  await expect(panel).toContainText('L’agenda a changé');
  await click('Annuler');
  await click('Sources');
  await expect(panel).toContainText('Outlook');
  await click('Choisir les calendriers du Mac');
  await expect(page.getByRole('checkbox', { name: /Congés.*Lecture seule/ })).toBeVisible();
  await page.getByRole('checkbox', { name: /Travail/ }).check();
  await click('Enregistrer la sélection');
  await expect(panel.getByRole('status')).toContainText('Sources enregistrées');
  await expect(panel.getByRole('alert')).toBeVisible();
  await expect(page.getByRole('button', { name: '+ Événement', exact: true })).toBeEnabled();
  await click('Sources');
  await click('Tout déconnecter');
  await click('Enregistrer la sélection');
  await expect(panel.getByRole('alert')).toHaveCount(0);
  await page.getByRole('link', { name: 'Gérer les plugins' }).click();
  await click('Agenda Fauve');
  await enable.click();
  await expect(enable).not.toBeChecked();
  await expect(page.getByRole('link', { name: /Ouvrir Agenda Fauve/ })).toHaveCount(0);
});

const invitation = {
  notes: 'Choisir la date de lancement.\nRelire le document <projet>.',
  organizer: { name: 'Camille Martin', email: 'camille@example.org' },
  attendees: [
    { name: 'Lou Bernard', email: 'lou@example.org', status: 'accepted' },
    { name: 'Sam Morel', status: 'tentative' },
    { name: '', email: 'equipe.produit.international@example.org', status: 'pending' },
    { name: 'Léa Simon', status: 'declined' },
  ],
};

async function mockMeeting(page: Page, monthReady?: Promise<void>) {
  const state = await (await page.request.get(gateway + '/v1/plugins/agenda')).json();
  const day = state.today;
  const occurrence = { id: 'series', startMs: Date.parse(day + 'T16:00'), modified: 42 };
  const event = {
    ...occurrence,
    calendarId: 'work',
    title: 'Revue du projet',
    start: day + 'T16:00',
    end: day + 'T17:00',
    location: 'Réunion Microsoft Teams',
    recurring: true,
    allDay: false,
  };
  let reads = 0;
  let calendarName = 'Travail';
  await page.route('**/v1/plugins/agenda', async (route) => {
    const req = route.request();
    if (req.method() === 'GET')
      return route.fulfill({ json: { ...state, enabled: true, ids: ['work'] } });
    const { operation } = req.postDataJSON();
    if (operation.type === 'month') {
      await monthReady;
      return route.fulfill({
        json: {
          zone: 'Europe/Paris',
          calendars: [{ id: 'work', source: 'Exchange', name: calendarName, writable: false }],
          events: [event],
          rules: [],
          routines: [],
        },
      });
    }
    expect(operation).toEqual({ type: 'details', calendarId: 'work', occurrence });
    reads++;
    if (reads === 2)
      return route.fulfill({
        status: 409,
        json: { error: { code: 'plugin_error', message: 'Actualise le calendrier.' } },
      });
    if (reads > 2) return route.fulfill({ json: { notes: '', attendees: [] } });
    return route.fulfill({ json: invitation });
  });
  return {
    reads: () => reads,
    renameCalendar: (name: string) => (calendarName = name),
  };
}

test('opens the selected meeting on demand, even on a read-only calendar', async ({
  page,
}, info) => {
  let release!: () => void;
  const meeting = await mockMeeting(page, new Promise<void>((ready) => (release = ready)));
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gateway);
  await page.getByRole('button', { name: 'Se connecter', exact: true }).click();
  await expect(page.getByRole('img', { name: 'Connecté', exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Plugins', exact: true }).click();
  await page.getByRole('link', { name: 'Agenda Fauve', exact: true }).click();
  const skeleton = page.locator('fauve-plugin-calendar fauve-plugin-skeleton[data-shape=calendar]');
  try {
    await expect(skeleton).toBeVisible();
    await expect(page.locator('fauve-plugin-calendar').getByRole('status')).toHaveCount(1);
    await expect(page.locator('fauve-plugin-calendar .grid')).toHaveCount(0);
    await page.screenshot({ path: info.outputPath('calendar-loading.png') });
    await page.setViewportSize({ width: 375, height: 812 });
    expect(await skeleton.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath('phone-loading.png') });
    await page.setViewportSize({ width: 1280, height: 720 });
  } finally {
    release();
  }
  await expect(skeleton).toHaveCount(0);
  const card = page.locator('fauve-plugin-calendar .event');
  await expect(card).toContainText('Revue du projet');
  await expect(card.getByRole('button', { name: 'Modifier' })).toHaveCount(0);
  expect(meeting.reads()).toBe(0);
  const toggle = card.getByText('Détails de la réunion');
  await toggle.click();
  await expect(card).toContainText('Relire le document <projet>.');
  await expect(card).toContainText('Camille Martin');
  expect(meeting.reads()).toBe(1);
  await expect(card.getByRole('listitem')).toHaveText([
    /Lou Bernard.*lou@example.org.*Accepté/,
    /Sam Morel.*Provisoire/,
    /equipe.produit.international@example.org.*En attente/,
    /Léa Simon.*Refusé/,
  ]);
  meeting.renameCalendar('Bureau');
  await page
    .locator('fauve-plugin-calendar')
    .getByRole('button', { name: 'Actualiser', exact: true })
    .click();
  await expect(card).toContainText('Bureau');
  await expect(card).toContainText('Camille Martin');
  expect(meeting.reads()).toBe(1);
  await card.screenshot({ path: info.outputPath('meeting.png') });
  await page.setViewportSize({ width: 375, height: 812 });
  await card.screenshot({ path: info.outputPath('meeting-phone.png') });
  expect(await card.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await toggle.click();
  await expect(card).not.toContainText('Camille Martin');
  await toggle.click();
  await expect(card.getByRole('alert')).toHaveText('Actualise le calendrier.');
  await card.getByRole('button', { name: 'Réessayer' }).click();
  await expect(card).toContainText(
    'Ce calendrier ne fournit ni description ni liste de participants.',
  );
  await expect(card).not.toContainText('Camille Martin');
});
