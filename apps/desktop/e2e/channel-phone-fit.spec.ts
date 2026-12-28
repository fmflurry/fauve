import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';

type Box = { x: number; y: number; width: number; height: number };

async function post<T>(request: APIRequestContext, path: string, data: unknown): Promise<T> {
  const response = await request.post(`${gatewayUrl}${path}`, { data });
  expect(response.ok(), `${path} ${response.status()}`).toBe(true);
  return (await response.json()) as T;
}

async function connect(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.dot.live')).toHaveAttribute('aria-label', 'Connected');
  await page.evaluate(() => localStorage.removeItem('fauve.projectFocus'));
}

async function showFrame(page: Page, top: number, height: number): Promise<void> {
  await page.evaluate(
    ([frameTop, frameHeight]) => {
      const root = document.documentElement.style;
      root.setProperty('--visual-top', `${frameTop}px`);
      root.setProperty('--visual-height', `${frameHeight}px`);
    },
    [top, height] as const,
  );
}

async function box(page: Page, selector: string): Promise<Box> {
  const found = await page.locator(selector).boundingBox();
  if (found === null) {
    throw new Error(`nothing shows ${selector}`);
  }
  return found;
}

async function composerLook(page: Page, host: string): Promise<Record<string, string>> {
  return page.locator(`${host} fauve-chat-composer .composer`).evaluate((composer) => {
    const style = getComputedStyle(composer);
    const width = composer.getBoundingClientRect().width;
    return {
      width: `${Math.round(width)}`,
      border: style.border,
      radius: style.borderRadius,
      background: style.backgroundColor,
      padding: style.padding,
      marginBottom: style.marginBottom,
      boxSizing: style.boxSizing,
    };
  });
}

test.describe('a channel on a touch phone held upright', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('reassigns a channel after its only golem was deleted', async ({
    page,
    request,
  }, testInfo) => {
    const old = await post<{ id: string }>(request, '/v1/bots', { name: 'Former bearer' });
    const name = `New bearer ${testInfo.project.name} ${testInfo.retry}`;
    const next = await post<{ id: string }>(request, '/v1/bots', { name });
    const channel = await post<{ id: string }>(request, '/v1/channels', {
      title: 'Staff',
      bearerId: old.id,
    });
    expect((await request.delete(`${gatewayUrl}/v1/bots/${old.id}`)).ok()).toBe(true);

    await connect(page);
    await page.goto(`/channels/${channel.id}`);
    const send = page.locator('fauve-chat-composer button.send');
    await expect(send).toBeDisabled();
    await page.getByRole('button', { name: 'Channel actions' }).tap();
    const reassign = page.getByRole('button', { name: 'Reassign' });
    await expect(reassign).toBeEnabled();
    await reassign.tap();
    const picker = page.getByRole('group', { name: 'Hand the channel to' });
    await picker.getByRole('button', { name, exact: true }).tap();
    await expect(page.locator('.participants .bearer')).toHaveText(name);
    await page.locator('fauve-chat-composer .editor').fill('Continue here');
    const posted = page.waitForResponse(`**/v1/channels/${channel.id}/messages`);
    await send.tap();
    const response = await posted;
    expect(response.status()).toBe(202);
    expect(await response.json()).toMatchObject({ bearerId: next.id, participants: [next.id] });
  });

  test('the composer stays above the keyboard and inside the screen', async ({
    page,
    request,
  }, testInfo) => {
    const tag = testInfo.retry === 0 ? '' : ` ${testInfo.retry}`;
    const iris = await post<{ id: string }>(request, '/v1/bots', { name: `Phone Iris${tag}` });
    const juno = await post<{ id: string }>(request, '/v1/bots', { name: `Phone Juno${tag}` });
    const channel = await post<{ id: string }>(request, '/v1/channels', {
      title: `Spring catalogue launch${tag}`,
      bearerId: iris.id,
      participants: [juno.id],
    });

    await connect(page);
    await page.goto(`/channels/${channel.id}`);
    const field = page.locator('fauve-channels-page fauve-chat-composer .editor');
    await expect(field).toBeVisible();
    await field.click();
    await field.pressSequentially('Draft the press note for Thursday');

    await showFrame(page, 100, 400);
    await page.screenshot({ path: testInfo.outputPath('channel-keyboard.png') });
    const head = await box(page, 'fauve-channels-page .thread-head');
    const composer = await box(page, 'fauve-channels-page .composer');
    expect(Math.round(head.y)).toBe(100);
    expect(composer.y + composer.height).toBeLessThanOrEqual(500);
    expect(composer.y + composer.height).toBeGreaterThan(400);
    expect(composer.x).toBeGreaterThanOrEqual(0);
    expect(composer.x + composer.width).toBeLessThanOrEqual(390);
    await expect(field).toBeInViewport();

    await showFrame(page, 0, 700);
    const shown = await box(page, 'fauve-channels-page .composer');
    expect(shown.y + shown.height).toBeLessThanOrEqual(700);
    expect(shown.y + shown.height).toBeGreaterThan(600);

    for (const width of [390, 375, 320]) {
      await page.setViewportSize({ width, height: 700 });
      const wider = await page.evaluate(() =>
        [...document.querySelectorAll('fauve-channels-page *')]
          .filter((element) => element.getBoundingClientRect().right > window.innerWidth + 0.5)
          .map((element) => `${element.tagName.toLowerCase()}.${element.className}`),
      );
      expect(wider, `at ${width} px`).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    }
  });

  test('the channel writes with the chat composer, drawn the same', async ({
    page,
    request,
  }, testInfo) => {
    const tag = testInfo.retry === 0 ? '' : ` ${testInfo.retry}`;
    const bearer = await post<{ id: string }>(request, '/v1/bots', { name: `Phone Nimbus${tag}` });
    const channel = await post<{ id: string }>(request, '/v1/channels', {
      title: `Look${tag}`,
      bearerId: bearer.id,
      participants: [],
    });

    await connect(page);
    await page.locator('aside').getByRole('button', { name: 'Medic', exact: true }).click();
    await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible();
    await showFrame(page, 0, 700);
    const chat = await composerLook(page, 'fauve-chat-page');
    await page.screenshot({ path: testInfo.outputPath('chat.png') });

    await page.goto(`/channels/${channel.id}`);
    await expect(page.locator('fauve-channels-page fauve-chat-composer .editor')).toBeVisible();
    await showFrame(page, 0, 700);
    expect(await composerLook(page, 'fauve-channels-page')).toEqual(chat);
    await page.screenshot({ path: testInfo.outputPath('channel.png') });
  });
});
