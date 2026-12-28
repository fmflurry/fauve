import { devices, expect, test, type Locator, type Page } from '@playwright/test';
import { createNamedBot } from './create-named-bot';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';
const gatewayHost = new URL(gatewayUrl).host;

const webLink =
  'https://outlook.office365.com/owa/?ItemID=AAMkAGI2TG93AAA%3D&exvsurl=1&viewmodel=ReadMessageItem';
const messageId = '<AM0PR02MB5555FICTIF@AM0PR02MB5555.eurprd02.prod.outlook.com>';
const appleMail = 'message:%3CAM0PR02MB5555FICTIF@AM0PR02MB5555.eurprd02.prod.outlook.com%3E';

const card = {
  title: 'Inbox Watch',
  state: {
    flagged: [
      {
        from: 'Claire Dubois (Direction)',
        subject: 'Budget 2027 : validation avant vendredi',
        why: 'Elle attend ta réponse avant vendredi midi.',
        mail: { messageId, webLink },
      },
      {
        from: 'Service RH',
        subject: 'Entretien annuel : choisis un créneau',
        why: 'Trois créneaux proposés, le premier est demain.',
        mail: { messageId: '<rh-2026-1208@mail.example.com>' },
      },
    ],
  },
  ui: [
    {
      type: 'box',
      title: '📬 2 mails demandent ton attention',
      subtitle: 'Boîte de réception, ce matin',
      children: [
        {
          type: 'each',
          items: '{flagged}',
          children: [
            {
              type: 'column',
              gap: 'sm',
              children: [
                { type: 'text', text: '**{item.from}**: {item.subject}' },
                { type: 'text', text: '{item.why}', tone: 'muted' },
                { type: 'link', label: '✉️ Ouvrir le mail', mail: '{item.mail}' },
              ],
            },
          ],
        },
        { type: 'link', label: 'Bad', mail: { webLink: 'javascript:alert(1)' } },
        { type: 'link', label: 'Data', url: 'data:text/html,x' },
      ],
    },
  ],
};

const message = `Deux mails à traiter.
\`\`\`fauve-ui
${JSON.stringify(card)}
\`\`\``;

async function open(page: Page, golem: string): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.server-status')).toContainText(gatewayHost);
  await createNamedBot(page, `${golem} ${test.info().project.name}`);
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill(message);
  await page.getByRole('button', { name: 'Send' }).click();
}

const openButtons = (page: Page): Locator => page.locator('fauve-gen-ui a.ui-mail-open');

test('a flagged email opens its web link, with Apple Mail beside it on a Mac', async ({
  page,
}, testInfo) => {
  await page
    .context()
    .route('https://outlook.office365.com/**', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<title>Outlook</title>' }),
    );
  await open(page, 'Inbox Watch');
  const buttons = openButtons(page);
  const apple = await page.evaluate(() => /Macintosh|iPhone|iPad/.test(navigator.userAgent));
  await expect(buttons).toHaveCount(apple ? 2 : 1);
  await expect(buttons.first()).toHaveAttribute('href', webLink);
  await expect(buttons.first()).toHaveText('✉️ Ouvrir le mail');
  const appleLinks = page.locator('fauve-gen-ui a.ui-mail-apple');
  if (apple) {
    await expect(appleLinks).toHaveCount(1);
    await expect(appleLinks.first()).toHaveAttribute('href', appleMail);
    await expect(buttons.nth(1)).toHaveAttribute(
      'href',
      'message:%3Crh-2026-1208@mail.example.com%3E',
    );
  } else {
    await expect(appleLinks).toHaveCount(0);
  }
  await expect(page.locator('fauve-gen-ui a', { hasText: 'Bad' })).toHaveCount(0);
  await expect(page.locator('fauve-gen-ui a', { hasText: 'Data' })).toHaveCount(0);

  const before = page.url();
  const [tab] = await Promise.all([page.context().waitForEvent('page'), buttons.first().click()]);
  await expect.poll(() => tab.url()).toBe(webLink);
  await tab.close();
  expect(page.url()).toBe(before);

  await page.locator('fauve-gen-ui').last().scrollIntoViewIfNeeded();
  const shot = process.env['FAUVE_E2E_MAIL_SHOT'];
  await page
    .locator('fauve-gen-ui')
    .last()
    .screenshot({ path: shot ?? testInfo.outputPath('mail-link.png') });
  const chat = process.env['FAUVE_E2E_MAIL_CHAT_SHOT'];
  await page.screenshot({ path: chat ?? testInfo.outputPath('mail-link-chat.png') });
});

test.describe('on an iPhone', () => {
  const phone = devices['iPhone 13'];
  test.use({
    userAgent: phone.userAgent,
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: phone.deviceScaleFactor,
    hasTouch: true,
    isMobile: true,
  });

  test('shows the button and the Apple Mail link in the host-served app', async ({
    page,
  }, testInfo) => {
    await open(page, 'Inbox Watch phone');
    const buttons = openButtons(page);
    await expect(buttons).toHaveCount(2);
    await expect(buttons.first()).toHaveAttribute('href', webLink);
    await expect(page.locator('fauve-gen-ui a.ui-mail-apple')).toHaveAttribute('href', appleMail);
    await page.locator('fauve-gen-ui').last().scrollIntoViewIfNeeded();
    const shot = process.env['FAUVE_E2E_MAIL_PHONE_SHOT'];
    await page.screenshot({ path: shot ?? testInfo.outputPath('mail-link-phone.png') });
  });
});
