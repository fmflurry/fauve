import { expect, test, type Locator, type Page } from '@playwright/test';
import { createNamedBot } from './create-named-bot';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';
const gatewayHost = new URL(gatewayUrl).host;

const webUrl =
  'https://mail.google.com/mail/u/0/#search/rfc822msgid%3ACAJ8x%2BYq%3Dfacture42%40mail.example.com';

const card = {
  ui: [
    {
      type: 'box',
      title: '1 email needs you',
      subtitle: 'Inbox Watch · 09:12',
      children: [
        {
          type: 'text',
          text: 'Invoice 42 is **overdue**: the supplier asks for payment by Friday.',
        },
        {
          type: 'mail',
          label: '📬 Open in my mail app',
          messageId: '<CAJ8x+Yq=facture42@mail.example.com>',
          webUrl,
          subject: 'Facture 42 — relance',
          from: 'Comptabilité Dupont <compta@dupont.example>',
        },
        { type: 'mail', label: 'Compose', messageId: 'a@b.example', webUrl: 'mailto:a@b.example' },
        { type: 'mail', label: 'Script', webUrl: 'javascript:alert(1)' },
      ],
    },
  ],
};

const message = `Inbox Watch flagged one email.
\`\`\`fauve-ui
${JSON.stringify(card)}
\`\`\``;

async function open(page: Page, golem: string): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.server-status')).toContainText(gatewayHost);
  await createNamedBot(page, golem);
  await page.getByLabel('Message', { exact: true }).fill(message);
  await page.getByRole('button', { name: 'Send' }).click();
}

const mailButtons = (page: Page): Locator => page.locator('fauve-gen-ui-mail button');

async function opensTheWebLink(page: Page): Promise<void> {
  const button = mailButtons(page).last();
  await expect(button).toHaveText('📬 Open in my mail app');
  await page
    .context()
    .route('https://mail.google.com/**', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<title>Mail stub</title>' }),
    );
  const popup = page.waitForEvent('popup');
  await button.click();
  expect((await popup).url()).toBe(webUrl);
  await expect(page.locator('fauve-gen-ui-mail [role="status"]').last()).toHaveText(
    'Opened its web link.',
  );
}

test('a mail button opens the flagged email’s web link, and a mailto: or javascript: one is dropped', async ({
  page,
}, testInfo) => {
  await open(page, `Inbox Watch ${testInfo.repeatEachIndex}`);
  await expect(page.locator('fauve-gen-ui-mail').last()).toContainText('Facture 42 — relance');
  await expect(mailButtons(page)).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Compose' })).toHaveCount(0);
  await opensTheWebLink(page);
  await mailButtons(page).last().scrollIntoViewIfNeeded();
  const shot = process.env['FAUVE_E2E_MAIL_SHOT'];
  await page.screenshot({ path: shot ?? testInfo.outputPath('mail-button.png') });
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('opens the web link from the host-served app', async ({ page }, testInfo) => {
    await open(page, `Inbox Watch phone ${testInfo.repeatEachIndex}`);
    await opensTheWebLink(page);
    await mailButtons(page).last().scrollIntoViewIfNeeded();
    const shot = process.env['FAUVE_E2E_MAIL_PHONE_SHOT'];
    await page.screenshot({ path: shot ?? testInfo.outputPath('mail-button-phone.png') });
  });
});
