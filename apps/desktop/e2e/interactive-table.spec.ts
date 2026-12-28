import { expect, test } from '@playwright/test';
import { createNamedBot } from './create-named-bot';

test('a comparison stays readable with a missing fence or a truncated last row', async ({
  page,
}, testInfo) => {
  const gateway = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gateway);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.server-status')).toContainText(new URL(gateway).host);
  await createNamedBot(page, `Comparatif ${testInfo.repeatEachIndex}.${testInfo.retry}`);
  const start =
    'Les offres\n```fauve-ui\n{"ui":[{"type":"table","columns":[{"label":"Critère","value":"item.critere"},{"label":"Offre A","value":"item.a"},{"label":"Offre B","value":"item.b"}],"rows":[{"critere":"Prix","a":"103 €/mois","b":"99,99 €/mois"}';
  for (const [index, ending] of [']}]}', ',{"critere":"Usage'].entries()) {
    await page.getByLabel('Message', { exact: true }).fill(start + ending);
    await page.getByRole('button', { name: 'Send' }).click();
    const answers = page.locator('fauve-message-interface');
    await expect(answers).toHaveCount(index + 1);
    const answer = answers.last();
    await expect(answer.locator('td')).toHaveText(['Prix', '103 €/mois', '99,99 €/mois']);
    await expect(answer.locator('pre')).toHaveCount(0);
    if (index === 1) {
      await expect(answer).toContainText('incomplete');
    }
    await answer.screenshot({ path: testInfo.outputPath('comparison-' + index + '.png') });
  }
});
