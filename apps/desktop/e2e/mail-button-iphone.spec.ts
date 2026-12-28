import { expect, test, type CDPSession, type Locator, type Page } from '@playwright/test';
import { createNamedBot } from './create-named-bot';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';
const gatewayHost = new URL(gatewayUrl).host;

const iPhone =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const iPadDesktop =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';

const webUrl =
  'https://mail.google.com/mail/u/0/#search/rfc822msgid%3ACAJ8x%2BYq%3Dfacture42%40mail.example.com';
const appleMail = 'message://%3CCAJ8x%2BYq%3Dfacture42@mail.example.com%3E';

const card = {
  ui: [
    {
      type: 'box',
      title: '2 emails need you',
      subtitle: 'Inbox Watch · 09:12',
      children: [
        {
          type: 'mail',
          label: '📬 Open in my mail app',
          messageId: '<CAJ8x+Yq=facture42@mail.example.com>',
          webUrl,
          subject: 'Facture 42 — relance',
          from: 'Comptabilité Dupont <compta@dupont.example>',
        },
        {
          type: 'mail',
          label: '📬 Open in my mail app',
          messageId: '<rh-2026-1208@mail.example.com>',
          subject: 'Entretien annuel : choisis un créneau',
          from: 'Service RH <rh@example.com>',
        },
      ],
    },
  ],
};

const message = `Inbox Watch flagged two emails.
\`\`\`fauve-ui
${JSON.stringify(card)}
\`\`\``;

async function open(page: Page, golem: string): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.server-status')).toContainText(gatewayHost);
  const newGolem = page.getByRole('button', { name: 'Add agent' });
  if (!(await newGolem.isVisible())) {
    await page
      .getByRole('button', { name: /agent list/i })
      .first()
      .click();
  }
  await createNamedBot(page, golem);
  await page.getByLabel('Message', { exact: true }).fill(message);
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(mailCards(page)).toHaveCount(2);
}

const mailCards = (page: Page): Locator => page.locator('fauve-gen-ui-mail');
const statusOf = (card: Locator): Locator => card.locator('[role="status"]');

async function watchNavigations(page: Page): Promise<string[]> {
  const asked: string[] = [];
  const cdp: CDPSession = await page.context().newCDPSession(page);
  await cdp.send('Page.enable');
  cdp.on('Page.frameRequestedNavigation', (event: { url: string }) => asked.push(event.url));
  return asked;
}

async function stubWebLink(page: Page): Promise<void> {
  await page
    .context()
    .route('https://mail.google.com/**', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<title>Mail stub</title>' }),
    );
}

async function pickAppleMail(page: Page): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('fauve.mailApp', 'apple-mail'));
}

async function shoot(page: Page, card: Locator, name: string, env: string): Promise<void> {
  await card.scrollIntoViewIfNeeded();
  await page.screenshot({ path: process.env[env] ?? test.info().outputPath(name) });
}

test.describe('on an iPhone', () => {
  test.use({
    userAgent: iPhone,
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 2,
  });

  test('a Message-ID alone is enough, and the tap goes to Apple Mail', async ({
    page,
  }, testInfo) => {
    await pickAppleMail(page);
    await open(page, `Inbox Watch iPhone ${testInfo.repeatEachIndex}`);
    const [first, second] = [mailCards(page).first(), mailCards(page).last()];
    await expect(second.locator('button')).toBeEnabled();
    await expect(second.locator('button')).toHaveAttribute('title', 'Open this email in Mail');
    await shoot(page, second, 'mail-iphone-before.png', 'FAUVE_E2E_MAIL_IPHONE_BEFORE');

    const asked = await watchNavigations(page);
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => 'hidden',
      });
    });
    await first.locator('button').click();
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(statusOf(first)).toHaveText('Opened in Mail.');
    expect(asked).toContain(appleMail);
    expect(asked.join(' ')).not.toContain('mailto:');
    await page.evaluate(() => {
      Reflect.deleteProperty(document, 'visibilityState');
    });
    await shoot(page, first, 'mail-iphone-mail.png', 'FAUVE_E2E_MAIL_IPHONE_MAIL');
  });

  test('the page still in view after 1.5 s opens the web link', async ({ page }, testInfo) => {
    await pickAppleMail(page);
    await open(page, `Inbox Watch iPhone web ${testInfo.repeatEachIndex}`);
    await stubWebLink(page);
    const asked = await watchNavigations(page);
    const first = mailCards(page).first();
    const popup = page.waitForEvent('popup');
    const tapped = Date.now();
    await first.locator('button').click();
    await expect(first.locator('button')).toHaveText('Opening…');
    expect((await popup).url()).toBe(webUrl);
    expect(Date.now() - tapped).toBeGreaterThanOrEqual(1400);
    expect(asked).toContain(appleMail);
    await expect(statusOf(first)).toHaveText('Not found in your mail app: opened its web link.');
    await page.bringToFront();
    await shoot(page, first, 'mail-iphone-fallback.png', 'FAUVE_E2E_MAIL_IPHONE_FALLBACK');
  });

  test('a blocked late tab asks for a second tap, which opens the web link', async ({
    page,
  }, testInfo) => {
    await pickAppleMail(page);
    await open(page, `Inbox Watch iPhone blocked ${testInfo.repeatEachIndex}`);
    await stubWebLink(page);
    await page.evaluate(() => {
      const real = window.open.bind(window);
      window.open = (url?: string | URL, target?: string, features?: string) =>
        features === undefined ? null : real(url, target, features);
    });
    const first = mailCards(page).first();
    await first.locator('button').click();
    await expect(statusOf(first)).toHaveText(
      'Your mail app did not open: tap again to open its web link.',
    );
    await shoot(page, first, 'mail-iphone-blocked.png', 'FAUVE_E2E_MAIL_IPHONE_BLOCKED');
    const popup = page.waitForEvent('popup');
    await first.locator('button').dispatchEvent('click');
    expect((await popup).url()).toBe(webUrl);
    await expect(statusOf(first)).toHaveText('Opened its web link.');
  });
});

test.describe('on an iPhone with Outlook, the default (ADR 0264)', () => {
  test.use({
    userAgent: iPhone,
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 2,
  });

  test('Settings offers the mail app of this device, Outlook first', async ({ page }) => {
    await page.goto('/settings');
    await page
      .getByRole('navigation', { name: 'Settings sections' })
      .getByRole('button', { name: 'General' })
      .click();
    const choice = page.getByRole('combobox', { name: 'Mail app on this device' });
    await choice.scrollIntoViewIfNeeded();
    await expect(choice).toContainText('Outlook');
    await choice.click();
    await expect(page.getByRole('option', { name: 'Apple Mail' })).toBeVisible();
    await expect(page.getByRole('option', { name: 'Web link' })).toBeVisible();
    await page.screenshot({
      path:
        process.env['FAUVE_E2E_MAIL_APP_SETTING'] ?? test.info().outputPath('mail-app-setting.png'),
    });
    await page.getByRole('option', { name: 'Apple Mail' }).click();
    await expect(choice).toContainText('Apple Mail');
    expect(await page.evaluate(() => localStorage.getItem('fauve.mailApp'))).toBe('apple-mail');
  });

  test('the tap opens the Outlook app, and says to look for the subject', async ({
    page,
  }, testInfo) => {
    await open(page, `Inbox Watch Outlook ${testInfo.repeatEachIndex}`);
    const [first, second] = [mailCards(page).first(), mailCards(page).last()];
    await expect(second.locator('button')).toBeEnabled();
    await expect(second.locator('button')).toHaveAttribute(
      'title',
      'Open Outlook, then find this email by its subject',
    );
    const asked = await watchNavigations(page);
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => 'hidden',
      });
    });
    await first.locator('button').click();
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(statusOf(first)).toHaveText(
      'Opened Outlook: find this email there by its subject.',
    );
    expect(asked).toContain('ms-outlook://');
    expect(asked.join(' ')).not.toContain('message:');
    expect(asked.join(' ')).not.toContain('mailto:');
    await page.evaluate(() => {
      Reflect.deleteProperty(document, 'visibilityState');
    });
    await shoot(page, first, 'mail-outlook.png', 'FAUVE_E2E_MAIL_OUTLOOK');
  });

  test('Outlook not opening falls back to the web link', async ({ page }, testInfo) => {
    await open(page, `Inbox Watch Outlook web ${testInfo.repeatEachIndex}`);
    await stubWebLink(page);
    const asked = await watchNavigations(page);
    const first = mailCards(page).first();
    const popup = page.waitForEvent('popup');
    await first.locator('button').click();
    expect((await popup).url()).toBe(webUrl);
    expect(asked).toContain('ms-outlook://');
    await expect(statusOf(first)).toHaveText('Not found in your mail app: opened its web link.');
  });
});

test.describe('on an iPad asking for the desktop site', () => {
  test.use({
    userAgent: iPadDesktop,
    viewport: { width: 1180, height: 820 },
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 2,
  });

  test('the Mac user agent with touch is read as iPadOS', async ({ page }, testInfo) => {
    await page.addInitScript(() => {
      Object.defineProperty(Navigator.prototype, 'maxTouchPoints', { get: () => 5 });
    });
    await pickAppleMail(page);
    await open(page, `Inbox Watch iPad ${testInfo.repeatEachIndex}`);
    const second = mailCards(page).last();
    await expect(second.locator('button')).toBeEnabled();
    await expect(second.locator('button')).toHaveAttribute('title', 'Open this email in Mail');
    await shoot(page, second, 'mail-ipad.png', 'FAUVE_E2E_MAIL_IPAD');
  });
});
