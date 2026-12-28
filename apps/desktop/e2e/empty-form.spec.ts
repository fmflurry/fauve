import { expect, test } from '@playwright/test';
import { createNamedBot } from './create-named-bot';

const form = {
  title: 'Sign-up',
  ui: [
    { type: 'input', bind: 'name', label: 'Name' },
    { type: 'select', bind: 'plan', label: 'Plan', options: ['Basic', 'Pro'] },
    { type: 'number', bind: 'age', label: 'Age', min: 18 },
    { type: 'slider', bind: 'guests', label: 'Guests', min: 2, max: 9 },
    { type: 'toggle', bind: 'agreed', label: 'I agree' },
    {
      type: 'button',
      label: 'Sign up',
      tone: 'primary',
      disabled: "{name == '' || plan == '' || age == '' || guests == '' || agreed == false}",
      action: { send: 'Sign-up of {name}, {age}, on {plan} with {guests} guests' },
    },
  ],
};

test("a golem's form is never sent empty (ADR 0354)", async ({ page }, testInfo) => {
  const gateway = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gateway);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.server-status')).toContainText(new URL(gateway).host);
  await createNamedBot(page, `Form ${testInfo.repeatEachIndex}.${testInfo.retry}`);
  await page
    .getByLabel('Message', { exact: true })
    .fill('Sign up here.\n```fauve-ui\n' + JSON.stringify(form) + '\n```');
  await page.getByRole('button', { name: 'Send' }).click();

  const card = page.locator('fauve-message-interface').last();
  const submit = card.getByRole('button', { name: 'Sign up' });
  const plan = card.locator('select');
  await expect(submit).toBeVisible();
  await card.screenshot({ path: testInfo.outputPath('untouched.png') });
  await expect(submit).toBeDisabled();
  await expect(plan.locator('option:checked')).toHaveText('Choose…');
  await expect(card.getByLabel('Age')).toHaveValue('');
  await expect(card.locator('output')).toHaveText('2');

  await card.getByLabel('Name').fill('Ada');
  await expect(submit).toBeDisabled();
  await plan.selectOption({ label: 'Basic' });
  await expect(plan.locator('option')).toHaveText(['Basic', 'Pro']);
  await expect(plan.locator('option:checked')).toHaveText('Basic');
  await expect(submit).toBeDisabled();
  await card.getByRole('switch').check();
  await expect(submit).toBeDisabled();
  await card.getByLabel('Age').pressSequentially('36');
  await expect(submit).toBeEnabled();
  await card.getByLabel('Age').press('Backspace');
  await card.getByLabel('Age').press('Backspace');
  await expect(submit).toBeDisabled();
  await card.getByLabel('Age').pressSequentially('-');
  await expect(submit).toBeDisabled();
  await card.getByLabel('Age').fill('36');
  await expect(submit).toBeEnabled();

  await card.getByLabel('Name').fill('');
  await expect(submit).toBeDisabled();
  await card.getByLabel('Name').fill('Ada');
  await card.screenshot({ path: testInfo.outputPath('filled.png') });
  await submit.click();
  await expect(
    page.locator('.rich', { hasText: 'Sign-up of Ada, 36, on Basic with 2 guests' }).first(),
  ).toBeVisible();
});
