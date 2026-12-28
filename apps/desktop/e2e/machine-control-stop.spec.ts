import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';
const shots = process.env['REPORT_SHOTS'];

type Named = { id: string; name: string };
type Control = {
  computer: { id: string; name: string } | null;
  active: boolean;
  stopped: boolean;
};

async function create<T>(request: APIRequestContext, path: string, data: unknown): Promise<T> {
  const response = await request.post(`${gatewayUrl}${path}`, { data });
  expect(response.ok(), `${path} ${response.status()}`).toBe(true);
  return (await response.json()) as T;
}

async function control(request: APIRequestContext, botId: string): Promise<Control> {
  const response = await request.get(`${gatewayUrl}/v1/bots/${botId}/computer-control`);
  return ((await response.json()) as { control: Control }).control;
}

async function takesTheMac(page: Page, botId: string): Promise<() => void> {
  let injecting = true;
  await page.route(/\/v1\/events(\?|$)/, async (route) => {
    if (!injecting || route.request().method() !== 'GET') {
      await route.fallback();
      return;
    }
    const control: Control = {
      computer: { id: '11111111-1111-4111-8111-111111111111', name: 'Mac mini' },
      active: true,
      stopped: false,
    };
    await route.fulfill({
      status: 200,
      headers: {
        'content-type': 'text/event-stream; charset=utf-8',
        'access-control-allow-origin': '*',
        'access-control-allow-headers': '*',
      },
      body: `: open\n\ndata: ${JSON.stringify({ type: 'bot.computer', botId, control })}\n\n`,
    });
  });
  return () => {
    injecting = false;
  };
}

async function connect(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.dot.live')).toHaveAttribute('aria-label', 'Connected');
}

test('stops machine control with one click, no dialog, until the next message (ADR 0255)', async ({
  page,
  request,
}, testInfo) => {
  const tag = testInfo.retry === 0 ? '' : ` ${testInfo.retry}`;
  const pilot = await create<Named>(request, '/v1/bots', { name: `Pilot${tag}` });
  const real = await takesTheMac(page, pilot.id);
  await connect(page);
  await page.locator('aside').getByRole('button', { name: pilot.name, exact: true }).last().click();

  const stop = page.getByRole('button', { name: /Stop machine control/ });
  await expect(stop).toBeVisible();
  await expect(stop).toContainText(`${pilot.name} controls Mac mini`);
  if (shots !== undefined) {
    await page.screenshot({ path: `${shots}/active.png` });
  }

  let dialogs = 0;
  page.on('dialog', (dialog) => {
    dialogs += 1;
    void dialog.dismiss();
  });
  real();
  await stop.click();
  await expect(stop).toBeHidden();
  const stopped = page.getByRole('status').filter({ hasText: 'Machine control stopped' });
  await expect(stopped).toContainText(`${pilot.name} can't use it until your next message.`);
  expect(dialogs).toBe(0);
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  expect(await control(request, pilot.id)).toMatchObject({ stopped: true, active: false });
  if (shots !== undefined) {
    await page.screenshot({ path: `${shots}/stopped.png` });
  }

  await page.getByRole('textbox', { name: /Message/ }).fill('Carry on, but leave my Mac alone');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect.poll(async () => (await control(request, pilot.id)).stopped).toBe(false);
  await expect(stopped).toBeHidden();
});

test('a channel shows the same stop for its golem in control (ADR 0255)', async ({
  page,
  request,
}, testInfo) => {
  const tag = testInfo.retry === 0 ? '' : ` ${testInfo.retry}`;
  const atlas = await create<Named>(request, '/v1/bots', { name: `Atlas${tag}` });
  const nova = await create<Named>(request, '/v1/bots', { name: `Nova${tag}` });
  const channel = await create<{ id: string }>(request, '/v1/channels', {
    title: `Release${tag}`,
    bearerId: atlas.id,
    participants: [nova.id],
  });
  const real = await takesTheMac(page, nova.id);
  await connect(page);
  await page.goto(`/channels/${channel.id}`);
  const stop = page.getByRole('button', { name: /Stop machine control/ });
  await expect(stop).toContainText(`${nova.name} controls Mac mini`);
  if (shots !== undefined) {
    await page.screenshot({ path: `${shots}/channel.png` });
  }
  real();
  await stop.click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Machine control stopped' }),
  ).toBeVisible();
  expect(await control(request, nova.id)).toMatchObject({ stopped: true });
  expect(await control(request, atlas.id)).toMatchObject({ stopped: false });
});

test('on a phone, the stop spans the chat above the messages (ADR 0255)', async ({
  page,
  request,
}, testInfo) => {
  const tag = testInfo.retry === 0 ? '' : ` ${testInfo.retry}`;
  const pilot = await create<Named>(request, '/v1/bots', { name: `Courier${tag}` });
  await page.setViewportSize({ width: 390, height: 844 });
  await takesTheMac(page, pilot.id);
  await connect(page);
  await page.getByRole('button', { name: pilot.name, exact: true }).last().click();
  const stop = page.getByRole('button', { name: /Stop machine control/ });
  await expect(stop).toContainText(`${pilot.name} controls Mac mini`);
  const box = await stop.boundingBox();
  expect(box?.width ?? 0).toBeGreaterThan(330);
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  const transcript = await page.locator('ol.transcript').boundingBox();
  expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual((transcript?.y ?? 0) + 1);
  if (shots !== undefined) {
    await page.screenshot({ path: `${shots}/phone.png` });
  }
});
