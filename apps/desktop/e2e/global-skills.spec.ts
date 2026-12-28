import { expect, test, type Page } from '@playwright/test';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';

async function connect(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.dot.live')).toHaveAttribute('aria-label', 'Connected');
}

async function createGolem(page: Page, name: string): Promise<void> {
  await page.getByRole('button', { name: 'Add golem' }).click();
  await page.getByLabel('Golem name').fill(name);
  await page.getByRole('button', { name: 'Create golem' }).click();
  await page.locator('aside').getByRole('button', { name, exact: true }).last().click();
}

test('turns a skill on for all golems, and a golem created later has it', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const skill = `${gatewayUrl}/v1/skills/house_style`;
  expect((await page.request.put(skill, { data: { body: 'Answer in plain words.' } })).ok()).toBe(
    true,
  );
  try {
    await connect(page);
    await page
      .getByRole('navigation', { name: 'Views' })
      .getByRole('link', { name: 'Golems' })
      .click();
    await createGolem(page, `Before ${testInfo.retry}`);
    await page.getByRole('button', { name: 'Show golem panel' }).click();
    const panel = page.locator('fauve-bot-panel');
    await panel.getByRole('button', { name: /^Skills/ }).click();
    await panel.getByText(/^Other skills in the library/).click();
    await panel.getByRole('button', { name: /^House style/ }).click();
    const dialog = panel.getByRole('dialog', { name: 'House style' });
    const switched = page.waitForResponse(
      (response) =>
        response.url().endsWith('/v1/skills/house_style') &&
        response.request().method() === 'PATCH',
    );
    await dialog.getByLabel('All golems').check();
    await switched;
    await expect(dialog).toContainText('On for every golem, including golems created later.');
    await expect(dialog.getByLabel('On for this golem')).toBeChecked();
    await expect(dialog.getByLabel('On for this golem')).toBeDisabled();
    await page.screenshot({ path: testInfo.outputPath('global-skill-dialog.png') });
    await dialog.getByRole('button', { name: 'Close' }).click();

    await createGolem(page, `After ${testInfo.retry}`);
    await panel.getByRole('button', { name: 'Skills', exact: true }).click();
    const row = panel.locator('li.skill-row', { hasText: 'House style' });
    await expect(row.locator('.global-tag')).toHaveText('All golems');
    await expect(row.getByRole('checkbox')).toBeChecked();
    await expect(row.getByRole('checkbox')).toBeDisabled();
    await expect(row.locator('xpath=ancestor::details')).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('global-skill-later-golem.png') });
  } finally {
    await page.request.delete(skill);
  }
});
