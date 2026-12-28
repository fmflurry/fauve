import { expect, test, type Locator, type Page } from '@playwright/test';
import { createNamedBot } from './create-named-bot';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';
const gatewayHost = new URL(gatewayUrl).host;

const card = {
  ui: [
    {
      type: 'box',
      title: 'Cabinet Martin',
      subtitle: 'Plombier · 12 rue des Lilas',
      children: [
        { type: 'text', text: 'Ouvert du lundi au vendredi, 8 h – 18 h.' },
        {
          type: 'row',
          children: [
            { type: 'link', label: '📞 Appeler', url: 'tel:+33639981234' },
            { type: 'link', label: 'Bad', url: 'javascript:alert(1)' },
            { type: 'link', label: 'Data', url: 'data:text/html,x' },
          ],
        },
      ],
    },
  ],
};

const message = `Le secrétariat : [06 39 98 56 78](tel:+33%206%2039%2098%2056%2078).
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

async function dials(page: Page, link: Locator, number: string): Promise<void> {
  const dialed: string[] = [];
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Page.enable');
  cdp.on('Page.frameRequestedNavigation', (event) => dialed.push(event.url));
  await page.evaluate(() => Object.assign(window, { stayed: true }));
  const before = page.url();
  await link.click();
  await expect.poll(() => dialed).toEqual([number]);
  expect(page.url()).toBe(before);
  expect(await page.evaluate(() => (window as unknown as { stayed?: boolean }).stayed)).toBe(true);
}

const callButton = (page: Page): Locator =>
  page.locator('fauve-gen-ui a.ui-link', { hasText: '📞 Appeler' }).last();

test('a fauve-ui link to tel: dials, and javascript: or data: draw nothing', async ({
  page,
}, testInfo) => {
  await open(page, 'Annuaire');
  const call = callButton(page);
  await expect(call).toHaveAttribute('href', 'tel:+33639981234');
  await expect(page.locator('fauve-gen-ui a.ui-link', { hasText: 'Bad' })).toHaveCount(0);
  await expect(page.locator('fauve-gen-ui a.ui-link', { hasText: 'Data' })).toHaveCount(0);
  await dials(page, call, 'tel:+33639981234');

  await call.scrollIntoViewIfNeeded();
  const shot = process.env['FAUVE_E2E_TEL_SHOT'];
  await page.screenshot({ path: shot ?? testInfo.outputPath('tel-link.png') });
});

test('a markdown tel: link in the chat dials the number without its spaces', async ({ page }) => {
  await open(page, 'Annuaire inline');
  const inline = page.locator('.rich a[href^="tel:"]', { hasText: '06 39 98 56 78' }).last();
  await expect(inline).toBeVisible();
  await dials(page, inline, 'tel:+33639985678');
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('shows the call button in the host-served app', async ({ page }, testInfo) => {
    await open(page, 'Annuaire phone');
    const call = callButton(page);
    await expect(call).toHaveAttribute('href', 'tel:+33639981234');
    await call.scrollIntoViewIfNeeded();
    const shot = process.env['FAUVE_E2E_TEL_PHONE_SHOT'];
    await page.screenshot({ path: shot ?? testInfo.outputPath('tel-link-phone.png') });
  });
});
