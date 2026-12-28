import { writeFile } from 'node:fs/promises';
import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';

async function connect(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.dot.live')).toHaveAttribute('aria-label', 'Connected');
  await page.evaluate(() => localStorage.removeItem('fauve.projectFocus'));
}

async function send<T>(request: APIRequestContext, path: string, data: unknown): Promise<T> {
  const response = await request.post(`${gatewayUrl}${path}`, { data });
  expect(response.ok(), `${path} ${response.status()}`).toBe(true);
  return (await response.json()) as T;
}

type Named = { id: string; name: string };
type Message = {
  id: string;
  authorKind: 'owner' | 'golem';
  role: string;
  text: string;
  replyToId?: string;
  reactions?: string[];
};
type ChannelRead = { id: string; running: boolean; messages: Message[] };

async function idle(request: APIRequestContext, id: string): Promise<ChannelRead> {
  let channel: ChannelRead | null = null;
  await expect
    .poll(async () => {
      const response = await request.get(`${gatewayUrl}/v1/channels/${id}`);
      channel = (await response.json()) as ChannelRead;
      return channel.running;
    })
    .toBe(false);
  if (channel === null) {
    throw new Error('the channel was never read');
  }
  return channel;
}

function row(page: Page, id: string): Locator {
  return page.locator(`.transcript > li[data-message-id="${id}"]`);
}

test('replies to a golem in a channel, quotes it, and reacts live on a second client', async ({
  page,
  browser,
  request,
}, testInfo) => {
  const tag = testInfo.retry === 0 ? '' : ` ${testInfo.retry}`;
  const orion = await send<Named>(request, '/v1/bots', { name: `Orion${tag}` });
  const vega = await send<Named>(request, '/v1/bots', { name: `Vega${tag}` });
  const created = await send<ChannelRead>(request, '/v1/channels', {
    title: `Launch plan${tag}`,
    bearerId: orion.id,
    participants: [vega.id],
    message: 'Give me two launch options.',
  });
  const first = await idle(request, created.id);
  const asked = first.messages[0];
  const answer = first.messages[1];
  if (asked === undefined || answer === undefined) {
    throw new Error('the first turn wrote no rows');
  }

  await page.setViewportSize({ width: 1280, height: 860 });
  await connect(page);
  await page.goto(`/channels/${created.id}`);
  await expect(row(page, answer.id)).toBeVisible();

  await row(page, answer.id).hover();
  await row(page, answer.id).getByRole('button', { name: 'Reply', exact: true }).click();
  await expect(page.locator('.reply-bar .reply-text')).toHaveText(/^Orion.*: /);
  const field = page.locator('fauve-chat-composer [role="textbox"]');
  await field.click();
  await field.pressSequentially('Take the second one.');
  await page.screenshot({ path: testInfo.outputPath('reply-bar.png') });
  await page.locator('fauve-chat-composer button.send').click();
  await expect(page.locator('.reply-bar')).toHaveCount(0);

  const replied = await idle(request, created.id);
  const reply = replied.messages.find((message) => message.text === 'Take the second one.');
  expect(reply?.replyToId).toBe(answer.id);
  const echoed = replied.messages.at(-1)?.text ?? '';
  expect(echoed).toContain(`The owner replies to this message of Orion${tag}`);
  await writeFile(testInfo.outputPath('bearer-prompt.txt'), echoed);
  const replyRow = row(page, reply?.id ?? '');
  await expect(replyRow.locator('.message-quote')).toContainText(`Orion${tag}:`);
  await expect(page.locator('.transcript fauve-working-row')).toHaveCount(0);
  await replyRow.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath('reply-quote.png') });

  const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
  await connect(phone);
  await phone.goto(`/channels/${created.id}`);
  await expect(row(phone, answer.id)).toHaveCount(1);

  await row(page, answer.id).scrollIntoViewIfNeeded();
  await row(page, answer.id).hover();
  await row(page, answer.id).getByRole('button', { name: 'React', exact: true }).click();
  const strip = row(page, answer.id).getByRole('group', { name: 'React' });
  await expect(strip.locator('fauve-reaction-choices').getByRole('button')).toHaveCount(7);
  await expect(strip.getByRole('button', { name: 'Cancel' })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('react-picker.png') });
  await strip.getByRole('button', { name: '👍' }).click();
  await row(page, asked.id).scrollIntoViewIfNeeded();
  await row(page, asked.id).hover();
  await row(page, asked.id).getByRole('button', { name: 'React', exact: true }).click();
  await row(page, asked.id)
    .getByRole('group', { name: 'React' })
    .getByRole('button', { name: '❤️' })
    .click();
  await expect(row(page, answer.id).locator('fauve-message-reactions')).toHaveText('👍');
  await expect(row(page, asked.id).locator('fauve-message-reactions')).toHaveText('❤️');
  await row(page, asked.id).scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath('reactions-desktop.png') });

  await expect(row(phone, answer.id).locator('fauve-message-reactions')).toHaveText('👍');
  await expect(row(phone, asked.id).locator('fauve-message-reactions')).toHaveText('❤️');
  await row(phone, asked.id).scrollIntoViewIfNeeded();
  await phone.screenshot({ path: testInfo.outputPath('reactions-phone.png') });

  const stored = await idle(request, created.id);
  expect(stored.messages.find((message) => message.id === answer.id)?.reactions).toEqual(['👍']);
  expect(stored.messages.find((message) => message.id === asked.id)?.reactions).toEqual(['❤️']);

  await row(page, asked.id).getByRole('button', { name: 'Remove reaction ❤️' }).click();
  await expect(row(phone, asked.id).locator('fauve-message-reactions')).toHaveCount(0);
  await phone.close();
});
