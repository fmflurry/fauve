import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { labelContrast } from './label-contrast';
import { holdChatStream } from './hold-chat-stream';
import { mockAudio } from './mock-audio';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';

test('a hands-free call plays only its own reply, interrupts, mutes and discards late speech', async ({
  page,
  request,
}) => {
  const name = 'Appel ' + Date.now();
  await request.post(gatewayUrl + '/v1/bots', { data: { name } });
  await mockAudio(page);
  let count = 0;
  let release = () => {};
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/v1/voice/warm', (r) =>
    r.fulfill({ json: { state: 'ready', progress: null, message: null } }),
  );
  await page.route('**/v1/voice/transcribe', async (r) => {
    count++;
    expect(r.request().postDataBuffer()!.length).toBeGreaterThan(6400);
    if (count === 2) await waiting;
    await r.fulfill({ json: { text: count === 1 ? 'Bonjour.' : 'Trop tard.' } });
  });
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await page.locator('aside').getByRole('button', { name, exact: true }).click();
  await page.getByRole('button', { name: 'Start voice call' }).click();
  const call = page.locator('fauve-voice-call');
  await expect(call).toContainText('Listening');
  await call.getByRole('button', { name: 'Mute microphone', exact: true }).click();
  await expect(call).toContainText('Microphone off');
  await call.getByRole('button', { name: 'Unmute microphone' }).click();
  const phrase = () => page.evaluate(() => window.dispatchEvent(new Event('phrase')));
  await phrase();
  await expect(call).toContainText('Speaking');
  await expect(page.locator('body')).toHaveAttribute('data-spoken', 'Echo: Bonjour.');
  await expect(page.locator('body')).toHaveAttribute('data-voice', 'Thomas');
  await expect(call.getByRole('log')).toContainText('Bonjour.');
  await expect(page.locator('ol.transcript li.user')).toHaveCount(0);
  await call.getByRole('button', { name: 'Minimize call' }).click();
  await expect(call.getByRole('log')).toHaveCount(0);
  await call.getByRole('button', { name: 'Expand call' }).click();
  await expect(call.getByRole('log')).toContainText('Echo: Bonjour.');
  await phrase();
  await expect(page.locator('body')).toHaveAttribute('data-cut', 'yes');
  await expect.poll(() => count).toBe(2);
  await call.getByRole('button', { name: 'End call' }).click();
  await page.evaluate(() => window.dispatchEvent(new Event('probe')));
  await expect(page.locator('body')).toHaveAttribute('data-track', 'ended');
  const sent = page.waitForResponse('**/v1/voice/transcribe');
  release();
  await sent;
  await expect(page.getByRole('button', { name: 'Start voice call' })).toBeVisible();
  await expect(page.locator('ol.transcript')).not.toContainText('Trop tard');
  await expect(call.getByRole('log')).toHaveCount(0);
  await expect(page.locator('ol.transcript li.user')).toHaveCount(0);
  await page.reload();
  await page.locator('aside').getByRole('button', { name, exact: true }).click();
  await expect(page.locator('ol.transcript')).toContainText('Echo: Bonjour.');
  await expect(page.locator('ol.transcript li.user')).toHaveCount(0);
});

test('a pause in a call keeps both results in the same session after reload', async ({
  page,
  request,
}) => {
  const name = 'Atelier ' + Date.now();
  const bots = gatewayUrl + '/v1/bots';
  const { id } = await (await request.post(bots, { data: { name } })).json();
  expect((await request.patch(bots + '/' + id, { data: { orchestration: true } })).ok()).toBe(true);
  await mockAudio(page);
  const words = [
    'Dans Gmail, je reçois beaucoup de notifications GitHub liées à la CI.',
    'Donc, si tu peux les trier, ce serait cool.',
  ];
  let count = 0;
  await page.route('**/v1/voice/warm', (r) =>
    r.fulfill({ json: { state: 'ready', progress: null, message: null } }),
  );
  await page.route('**/v1/voice/transcribe', (r) => r.fulfill({ json: { text: words[count++] } }));
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  const bot = page.locator('aside').getByRole('button', { name, exact: true });
  await bot.click();
  await page.getByRole('button', { name: 'Start voice call' }).click();
  const call = page.locator('fauve-voice-call');
  await expect(call).toContainText('Listening');
  const keys: string[] = [];
  let spoken = '';
  for (const text of words) {
    const sent = page.waitForRequest(
      (r) => r.method() === 'POST' && r.url() === bots + '/' + id + '/messages',
    );
    await page.evaluate(() => window.dispatchEvent(new Event('phrase')));
    keys.push((await sent).postDataJSON().voiceCallId);
    spoken += 'Echo: ' + text;
    await expect(page.locator('body')).toHaveAttribute('data-spoken', spoken);
  }
  expect(keys[0]).toBeTruthy();
  expect(keys[0]).toBe(keys[1]);
  await call.getByRole('button', { name: 'End call' }).click();
  await page.reload();
  await bot.click();
  const transcript = page.locator('ol.transcript');
  await expect(transcript).toContainText('Echo: ' + words[1]);
  await expect(transcript.locator('li.user')).toHaveCount(0);
  await expect(transcript).not.toContainText('Which session');
  const { sessions, choices } = await (await request.get(bots + '/' + id + '/sessions')).json();
  expect(choices).toHaveLength(0);
  expect(sessions).toHaveLength(1);
  await transcript.screenshot({ path: test.info().outputPath('voice-session.png') });
});

test('speaks one task-specific update and the answer without narrating the handoff', async ({
  page,
  request,
}) => {
  const name = 'Sorties ' + Date.now();
  const { id } = await (await request.post(gatewayUrl + '/v1/bots', { data: { name } })).json();
  await mockAudio(page);
  const text = 'Quel marché de Noël est proche de chez moi ?';
  const update = 'Je cherche les marchés de Noël près de chez toi.';
  const result = 'Je n’ai pas pu vérifier le trajet.';
  await page.route('**/v1/voice/warm', (r) =>
    r.fulfill({ json: { state: 'ready', progress: null, message: null } }),
  );
  await page.route('**/v1/voice/transcribe', (r) => r.fulfill({ json: { text } }));
  await page.route('**/v1/bots/' + id + '/companion', (r) =>
    r.request().postDataJSON().content
      ? r.fulfill({ status: 204 })
      : r.fulfill({ json: { active: true } }),
  );
  await page.route('**/v1/bots/' + id + '/messages', async (r) => {
    if (r.request().method() !== 'POST') return r.continue();
    const { requestId, content } = r.request().postDataJSON();
    expect(content).toBe(text);
    const row = (content: string, role = 'assistant') => ({
      id: crypto.randomUUID(),
      botId: id,
      role,
      content,
      createdAt: new Date().toISOString(),
      sourceDeviceId: null,
      screenshotId: null,
    });
    const events = [
      { type: 'chat.ack', userMessage: row(text, 'user') },
      { type: 'chat.status', kind: 'tool', status: 'websearch' },
      { type: 'chat.delta', delta: update },
      { type: 'chat.message', message: row(update) },
      { type: 'chat.message', message: row('Je regarde les horaires.') },
      { type: 'chat.done', assistantMessage: row(result) },
    ];
    await r.fulfill({
      contentType: 'text/event-stream',
      body: events.map((e) => 'data: ' + JSON.stringify({ requestId, ...e }) + '\n\n').join(''),
    });
  });
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await page.locator('aside').getByRole('button', { name, exact: true }).click();
  await page.getByRole('button', { name: 'Start voice call' }).click();
  await expect(page.getByLabel('Work golem')).toHaveValue(id);
  await expect(page.locator('fauve-voice-call')).toContainText('Listening');
  await page.evaluate(() => window.dispatchEvent(new Event('phrase')));
  await expect(page.locator('body')).toHaveAttribute('data-spoken', update);
  await page.evaluate(() => window.dispatchEvent(new Event('finish-speaking')));
  await expect(page.locator('body')).toHaveAttribute('data-spoken', update + result);
  await page.getByRole('button', { name: 'End call' }).click();
});

test('continues a call with the selected work golem still busy, then reads its answer', async ({
  page,
  request,
}) => {
  await concurrentCall(page, request, false);
});

test('muting mid-phrase releases a deferred worker result exactly once', async ({
  page,
  request,
}) => {
  await concurrentCall(page, request, true);
});

async function concurrentCall(page: Page, request: APIRequestContext, muteMidPhrase: boolean) {
  const create = async (name: string) =>
    (await (await request.post(gatewayUrl + '/v1/bots', { data: { name } })).json()) as {
      name: string;
      id: string;
    };
  const companion = await create('Conversation ' + Date.now());
  const worker = await create('Travail ' + Date.now());
  await mockAudio(page);
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  let posts = 0;
  let count = 0;
  const task = 'Analyse les journaux.';
  const question = 'Et la capitale italienne ?';
  const event = (body: object) => 'data: ' + JSON.stringify(body) + '\n\n';
  const row = (botId: string, role: string, content: string) => ({
    id: crypto.randomUUID(),
    botId,
    role,
    content,
    sourceDeviceId: null,
    screenshotId: null,
    createdAt: new Date().toISOString(),
  });
  const reply = (botId: string, requestId: string, text: string, answer: string) => ({
    contentType: 'text/event-stream',
    body:
      event({ type: 'chat.ack', requestId, userMessage: row(botId, 'user', text) }) +
      event({ type: 'chat.delta', requestId, delta: answer }) +
      event({ type: 'chat.done', requestId, assistantMessage: row(botId, 'assistant', answer) }),
  });
  await page.route('**/v1/voice/warm', (r) =>
    r.fulfill({ json: { state: 'ready', progress: null, message: null } }),
  );
  await page.route('**/v1/voice/transcribe', (r) =>
    r.fulfill({ json: { text: ++count === 1 ? task : question } }),
  );
  await page.route('**/v1/bots/' + companion.id + '/companion', async (r) => {
    const body = r.request().postDataJSON();
    if (body.prepare || body.end) return r.fulfill({ json: { active: !!body.prepare } });
    if (body.content === task) return r.fulfill({ status: 204 });
    expect(body.content).toBe(question);
    expect(body.working).toBe(true);
    await r.fulfill(reply(companion.id, 'voice', question, 'Rome.'));
  });
  await page.route('**/v1/bots/' + worker.id + '/messages', async (r) => {
    if (r.request().method() !== 'POST') return r.continue();
    posts++;
    const body = r.request().postDataJSON();
    expect(body).toMatchObject({ content: task, voiceCall: true, voiceWorker: true });
    await waiting;
    await r.fulfill(reply(worker.id, body.requestId, task, 'Analyse terminée.'));
  });
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await page.locator('aside').getByRole('button', { name: companion.name, exact: true }).click();
  await page.getByRole('button', { name: 'Start voice call' }).click();
  const select = page.getByLabel('Work golem');
  await expect(select).toHaveValue(companion.id);
  await select.selectOption(worker.id);
  await expect(page.locator('fauve-voice-call')).toContainText('Listening');
  const phrase = () => page.evaluate(() => window.dispatchEvent(new Event('phrase')));
  await phrase();
  try {
    await expect.poll(() => posts).toBe(1);
    await expect(page.locator('body')).not.toHaveAttribute('data-spoken');
    await expect(select).toBeDisabled();
    if (!muteMidPhrase) {
      await page
        .locator('aside')
        .getByRole('button', { name: worker.name + ', working', exact: true })
        .click();
      await expect(select).toHaveValue(worker.id);
      await expect(page.locator('fauve-voice-call .name')).toHaveText(companion.name);
    }
    await page
      .locator('fauve-voice-call .window')
      .screenshot({ path: test.info().outputPath('worker.png') });
    await phrase();
    await expect(page.locator('body')).toHaveAttribute('data-spoken', /Rome/);
    await expect(page.getByRole('log', { name: 'Live transcript' })).toContainText('Rome.');
    await expect(page.locator('ol.transcript')).not.toContainText('Rome.');
    await expect(page.locator('ol.transcript')).not.toContainText(task);
    await expect(page.locator('body')).not.toHaveAttribute('data-spoken', /terminée/);
    if (muteMidPhrase) {
      await page.evaluate(() => {
        window.dispatchEvent(new Event('finish-speaking'));
        window.dispatchEvent(new CustomEvent('phrase', { detail: 10 }));
      });
      await expect(page.locator('fauve-voice-call')).toContainText('Hearing you');
    }
  } finally {
    release();
  }
  if (muteMidPhrase) {
    await expect(page.locator('fauve-voice-call .worker span')).toHaveText('Worker');
    await expect(page.locator('body')).not.toHaveAttribute('data-spoken', /terminée/);
    await page.getByRole('button', { name: 'Mute microphone', exact: true }).click();
    await expect(page.locator('body')).toHaveAttribute('data-spoken', /Rome\.Analyse terminée\.$/);
    await page.evaluate(() => window.dispatchEvent(new Event('finish-speaking')));
    await page.getByRole('button', { name: 'End call' }).click();
    expect(count).toBe(2);
    return;
  }
  await page.evaluate(() => window.dispatchEvent(new Event('finish-speaking')));
  await expect(page.locator('body')).toHaveAttribute('data-spoken', /Rome.*Analyse terminée/);
  await page.evaluate(() => window.dispatchEvent(new Event('finish-speaking')));
  await expect(page.locator('fauve-voice-call')).toContainText('Listening');
  expect(posts).toBe(1);
  await page.getByRole('button', { name: 'End call' }).click();
}

test('voice options follow the engine, preview the draft and save the speed on the server', async ({
  page,
  request,
}) => {
  const settings = gatewayUrl + '/v1/settings';
  const original = (await (await request.get(settings)).json()).speech;
  const speech = { engine: 'kokoro', voice: 'ff_siwis', rate: 1 };
  const ready = { state: 'ready', progress: null, message: null };
  await mockAudio(page);
  await page.route('**/v1/voice/kokoro', (r) => r.fulfill({ json: ready }));
  await page.route('**/v1/voice/synthesize', (r) =>
    r.fulfill({ contentType: 'application/octet-stream', body: Buffer.alloc(48000) }),
  );
  try {
    await request.patch(settings, { data: { speech } });
    await page.goto('/');
    await page.getByLabel('Gateway URL').fill(gatewayUrl);
    await page.getByRole('button', { name: 'Connect', exact: true }).click();
    await expect(page.locator('.dot.live')).toHaveAttribute('aria-label', 'Connected');
    await page.goto('/settings?section=server#voice');
    const conversation = page.getByText('Conversation', { exact: true });
    await conversation.click();
    const card = page.locator('fauve-speech-settings');
    const engine = card.getByRole('combobox', { name: 'Speech engine' });
    const voice = card.getByRole('combobox', { name: 'Voice' });
    await expect(voice).toHaveValue('ff_siwis');
    await engine.selectOption('system');
    await expect(voice.locator('option')).toHaveText(['Automatic · French', 'Thomas']);
    await voice.selectOption('Thomas');
    await engine.selectOption('kokoro');
    await expect(voice).toHaveValue('ff_siwis');
    await expect(voice.locator('option')).toHaveCount(3);
    await voice.selectOption('bm_george');
    await card.getByRole('slider').press('ArrowRight');
    const changed = { ...speech, voice: 'bm_george', rate: 1.05 };
    const preview = page.waitForRequest('**/v1/voice/synthesize');
    await card.getByText('Preview voice').click();
    expect((await preview).postDataJSON()).toMatchObject(changed);
    expect((await (await request.get(settings)).json()).speech).toEqual(speech);
    await card.getByText('Save voice').click();
    await expect(card).toContainText('Saved for the next call');
    expect((await (await request.get(settings)).json()).speech).toEqual(changed);
    await page.reload();
    await conversation.click();
    await expect(voice).toHaveValue('bm_george');
    await expect(card.getByRole('slider')).toHaveValue('1.05');
    await page.route('**/v1/voice/synthesize', (r) => r.fulfill({ status: 500 }));
    await card.getByText('Preview voice').click();
    await expect(card.getByRole('alert')).toContainText('Could not play');
    await expect(card.getByText('Preview voice')).toBeEnabled();
  } finally {
    await request.patch(settings, { data: { speech: original } });
  }
});

test('a call plays server PCM with the selected Kokoro voice and stops on interruption', async ({
  page,
  request,
}) => {
  const name = 'Synthèse ' + Date.now();
  await request.post(gatewayUrl + '/v1/bots', { data: { name } });
  await mockAudio(page);
  const ready = { state: 'ready', progress: null, message: null };
  const speech = { engine: 'kokoro', voice: 'bf_emma', rate: 1.2 };
  await page.route('**/v1/voice/warm', (r) =>
    r.fulfill({ json: { ...ready, synthesis: ready, speech } }),
  );
  await page.route('**/v1/voice/transcribe', (r) => r.fulfill({ json: { text: 'Bonjour.' } }));
  await page.route('**/v1/voice/synthesize', (r) =>
    r.fulfill({ contentType: 'application/octet-stream', body: Buffer.alloc(48000 * 6) }),
  );
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await page.locator('aside').getByRole('button', { name, exact: true }).click();
  await page.getByRole('button', { name: 'Start voice call' }).click();
  const call = page.locator('fauve-voice-call');
  await expect(call).toContainText('Listening');
  const audio = page.waitForRequest('**/v1/voice/synthesize');
  await page.evaluate(() => window.dispatchEvent(new Event('phrase')));
  expect((await audio).postDataJSON()).toEqual({ ...speech, text: 'Echo: Bonjour.' });
  await expect(call).toContainText('Speaking');
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('phrase', { detail: 1 })));
  await expect(call).toContainText('Hearing you');
  await call.getByRole('button', { name: 'End call' }).click();
  await expect(page.locator('body')).not.toHaveAttribute('data-spoken', /.+/);
});

test('keeps the original call and microphone across golems, boards, settings and visibility changes', async ({
  page,
  request,
}) => {
  const name = 'Appel mobile ' + Date.now();
  const other = 'Autre ' + Date.now();
  const called = await (await request.post(gatewayUrl + '/v1/bots', { data: { name } })).json();
  await request.post(gatewayUrl + '/v1/bots', { data: { name: other } });
  await mockAudio(page);
  await page.route('**/v1/voice/warm', (r) =>
    r.fulfill({ json: { state: 'ready', progress: null, message: null } }),
  );
  await page.route('**/v1/voice/transcribe', (r) => r.fulfill({ json: { text: 'Toujours là ?' } }));
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  const open = (name: string) =>
    page.locator('aside').getByRole('button', { name, exact: true }).click();
  await open(name);
  const composer = page.locator('fauve-chat-composer');
  const field = composer.getByRole('textbox');
  await page.screenshot({ path: test.info().outputPath('composer.png') });
  await field.fill('Brouillon');
  await composer.getByRole('button', { name: 'Start voice call' }).click();
  const call = page.locator('fauve-voice-call');
  await expect(call).toContainText('Listening');
  await open(other);
  await expect(call).toContainText(name);
  await expect(composer.locator('.call')).toHaveCount(0);
  await composer.locator('.photo-button').click();
  await expect(composer.getByText('Dictate')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await field.fill('Autre brouillon');
  await expect(composer.getByRole('button', { name: 'Add to call' })).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('call.png') });
  const switchView = (name: string) =>
    page.getByRole('navigation', { name: 'Views' }).getByRole('link', { name }).click();
  await switchView('Boards');
  await expect(page.locator('fauve-boards-page')).toBeVisible();
  await expect(call).toContainText(name);
  const sent = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/messages'));
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('phrase'));
  });
  expect((await sent).url()).toBe(gatewayUrl + '/v1/bots/' + called.id + '/messages');
  await expect(page.locator('body')).toHaveAttribute('data-spoken', 'Echo: Toujours là ?');
  await page.evaluate(() => {
    Reflect.deleteProperty(document, 'hidden');
    Reflect.deleteProperty(document, 'visibilityState');
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('finish-speaking'));
  });
  await switchView('Golems');
  await open(other);
  await expect(field).toHaveText('Autre brouillon');
  await expect(page.locator('ol.transcript')).not.toContainText('Toujours là');
  await open(name);
  await expect(field).toHaveText('Brouillon');
  await expect(composer.getByRole('button', { name: 'Add to call' })).toBeVisible();
  await expect(page.locator('ol.transcript')).toContainText('Toujours là');
  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  await expect(page.locator('fauve-settings-page')).toBeVisible();
  await call.getByRole('button', { name: 'Mute microphone', exact: true }).click();
  await expect(call).toContainText('Microphone off');
  await call.getByRole('button', { name: 'End call' }).click();
  await page.evaluate(() => window.dispatchEvent(new Event('probe')));
  await expect(page.locator('body')).toHaveAttribute('data-track', 'ended');
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test('the phone golem list keeps call controls reachable', async ({ page, request }) => {
    const name = 'Téléphone ' + Date.now();
    await request.post(gatewayUrl + '/v1/bots', { data: { name } });
    await mockAudio(page);
    await page.route('**/v1/voice/warm', (r) =>
      r.fulfill({ json: { state: 'ready', progress: null, message: null } }),
    );
    await page.goto('/');
    await page.getByLabel('Gateway URL').fill(gatewayUrl);
    await page.getByRole('button', { name: 'Connect', exact: true }).click();
    await page.locator('aside').getByRole('button', { name, exact: true }).click();
    await page.screenshot({ path: test.info().outputPath('composer.png') });
    await page.getByRole('button', { name: 'Start voice call' }).click();
    await expect(page.locator('fauve-voice-call')).toContainText('Listening');
    await expect(page.locator('.send')).toBeInViewport({ ratio: 1 });
    await page.getByRole('button', { name: 'Back to golems' }).click();
    await expect(page.getByRole('heading', { name: 'Golems', level: 1 })).toBeVisible();
    const panel = page.locator('fauve-voice-call .window');
    const grip = (await panel.getByRole('button', { name: 'Resize call window' }).boundingBox())!;
    const original = (await panel.boundingBox())!;
    const session = await page.context().newCDPSession(page);
    const point = { x: grip.x + 16, y: grip.y + 16 };
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: point.x + 100, y: point.y + 145 }],
    });
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await session.detach();
    await expect
      .poll(async () => (await panel.boundingBox())!.height)
      .toBeGreaterThan(original.height + 100);
    await expect(panel).toHaveCSS('width', '320px');
    await expect(panel).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: test.info().outputPath('call.png'), animations: 'disabled' });
    await page.getByRole('button', { name: 'End call' }).click();
    await expect(page.locator('fauve-voice-call')).toBeEmpty();
  });
});

test('a channel call keeps captions separate and work in its original thread across navigation', async ({
  page,
  request,
}) => {
  const bearer = await (
    await request.post(gatewayUrl + '/v1/bots', { data: { name: 'Atlas ' + Date.now() } })
  ).json();
  const channel = await (
    await request.post(gatewayUrl + '/v1/channels', {
      data: { title: 'Préparation du lancement', bearerId: bearer.id },
    })
  ).json();
  const url = gatewayUrl + '/v1/channels/' + channel.id;
  await mockAudio(page);
  await page.route('**/v1/voice/warm', (r) =>
    r.fulfill({ json: { state: 'ready', progress: null, message: null } }),
  );
  await page.route('**/v1/voice/transcribe', (r) =>
    r.fulfill({ json: { text: 'Où en sommes-nous ?' } }),
  );
  const posts: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && /\/(companion|messages)$/.test(r.url())) posts.push(r.url());
  });
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.dot.live')).toHaveAttribute('aria-label', 'Connected');
  await page.goto('/channels/' + channel.id);
  const composer = page.locator('fauve-chat-composer');
  const field = composer.getByRole('textbox');
  await field.fill('Brouillon');
  const start = composer.getByRole('button', { name: 'Start voice call' });
  await expect(start).toBeVisible();
  await start.click();
  const call = page.locator('fauve-voice-call');
  await expect(call).toContainText('Listening');
  await expect(call).toContainText(channel.title);
  await expect(call.getByLabel('Work golem')).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event('phrase')));
  await expect(call).toContainText('Speaking');
  await expect(field).toHaveText('Brouillon');
  await expect(call.getByRole('log')).toContainText('Où en sommes-nous ?');
  await expect(page.locator('ol.transcript li.user')).toHaveCount(0);
  await expect(page.locator('ol.transcript')).not.toBeEmpty();
  await page.screenshot({ path: test.info().outputPath('channel-call.png') });
  await page
    .getByRole('navigation', { name: 'Views' })
    .getByRole('link', { name: 'Boards' })
    .click();
  await expect(page.locator('fauve-boards-page')).toBeVisible();
  await page.evaluate(() => {
    document.body.dataset['spoken'] = '';
    window.dispatchEvent(new Event('phrase'));
  });
  await expect(page.locator('body')).toHaveAttribute('data-spoken', /\S/);
  expect((await request.post(url + '/archive', { data: {} })).ok()).toBe(true);
  await expect(call.getByRole('button', { name: 'End call' })).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event('probe')));
  await expect(page.locator('body')).toHaveAttribute('data-track', 'ended');
  expect(posts).toEqual([url + '/messages', url + '/messages']);
});

test('Voxtral sends one confirmed recording and surfaces a budget rejection without retry', async ({
  page,
  request,
}) => {
  const name = 'Budget ' + Date.now();
  await request.post(gatewayUrl + '/v1/bots', { data: { name } });
  await mockAudio(page);
  let count = 0;
  await page.route('**/v1/voice/warm', (r) =>
    r.fulfill({ json: { state: 'ready', progress: null, message: null, provider: 'voxtral' } }),
  );
  await page.route('**/v1/voice/transcribe*', (r) => {
    count++;
    expect(new URL(r.request().url()).searchParams.get('provider')).toBe('voxtral');
    return r.fulfill({
      status: 429,
      json: { error: { code: 'voice_limit', message: 'Voxtral monthly limit reached.' } },
    });
  });
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await page.locator('aside').getByRole('button', { name, exact: true }).click();
  await page.getByRole('button', { name: 'Start voice call' }).click();
  const call = page.locator('fauve-voice-call');
  await expect(call).toContainText('Listening');
  await expect(call).toContainText('Audio sent to Mistral');
  await page.evaluate(() => window.dispatchEvent(new Event('phrase')));
  await expect(call).toContainText('Voxtral monthly limit reached.');
  await call.getByRole('button', { name: 'End call' }).click();
  expect(count).toBe(1);
});

for (const inChannel of [false, true])
  test(`Mistral Live rejects an exhausted budget before opening the microphone in a ${inChannel ? 'channel' : 'direct call'} without falling back`, async ({
    page,
    request,
  }) => {
    const name = 'Live ' + Date.now();
    const bot = await (await request.post(gatewayUrl + '/v1/bots', { data: { name } })).json();
    const channel = inChannel
      ? await (
          await request.post(gatewayUrl + '/v1/channels', {
            data: { title: name, bearerId: bot.id },
          })
        ).json()
      : undefined;
    const requests: string[] = [];
    await page.route('**/v1/voice/warm', (r) =>
      r.fulfill({
        json: {
          state: 'ready',
          progress: null,
          message: null,
          provider: 'voxtral',
          live: true,
          liveChannels: true,
        },
      }),
    );
    await page.route('**/live-voice', async (route) => {
      const payload = route.request().postDataJSON();
      expect(payload.channel?.id).toBe(channel?.id);
      if (channel) expect(payload.channel.shareContext).toBe(true);
      expect(route.request().url()).toContain('/bots/' + bot.id + '/live-voice');
      requests.push(payload.command.action);
      await route.fulfill({
        status: 429,
        json: { error: { code: 'live_voice', message: 'Real-time call budget reached.' } },
      });
    });
    page.on('request', (req) => {
      if (/\/(companion|transcribe|synthesize)(\?|$)/.test(req.url())) requests.push(req.url());
    });
    await page.goto('/');
    await page.getByLabel('Gateway URL').fill(gatewayUrl);
    await page.getByRole('button', { name: 'Connect', exact: true }).click();
    if (channel) {
      await expect(page.locator('.dot.live')).toHaveAttribute('aria-label', 'Connected');
      await page.goto('/channels/' + channel.id);
    } else await page.locator('aside').getByRole('button', { name, exact: true }).click();
    await page.getByRole('button', { name: 'Start voice call' }).click();
    if (channel) {
      const dialog = page.getByRole('alertdialog');
      await expect(dialog).toContainText('Mistral');
      await dialog.getByRole('button', { name: 'Cancel' }).click();
      expect(requests).toEqual([]);
      await page.getByRole('button', { name: 'Start voice call' }).click();
      await dialog.getByRole('button', { name: 'Allow and call' }).click();
    }
    await expect(page.locator('fauve-voice-call')).toContainText('Real-time call budget reached.', {
      timeout: 15000,
    });
    if (channel) {
      await page.reload();
      await page.getByRole('button', { name: 'Start voice call' }).click();
      await expect.poll(() => requests.length).toBe(2);
      await expect(page.getByRole('alertdialog')).toHaveCount(0);
      expect(requests).toEqual(['open', 'open']);
      return;
    }
    expect(requests).toEqual(['open']);
  });

test('the call log links a missed tool and a follow-up after work_status to one session', async ({
  page,
  request,
}) => {
  const createWorker = async (name: string) =>
    (await (await request.post(gatewayUrl + '/v1/bots', { data: { name } })).json()).id;
  const editor = await createWorker('Rédaction');
  const scout = await createWorker('Recherche');
  const requestIds: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/messages'))
      requestIds.push(request.postDataJSON().requestId);
  });
  const name = 'Relecture ' + Date.now();
  const bots = gatewayUrl + '/v1/bots';
  const { id } = await (await request.post(bots, { data: { name } })).json();
  const bot = bots + '/' + id;
  // The next request comes about 6 s later, just when the gateway closes an idle connection.
  const headers = { connection: 'close' };
  expect((await request.patch(bot, { headers, data: { orchestration: true } })).ok()).toBe(true);
  const live = await mockLive(page);
  const first = {
    id: 'first',
    text: 'Ajoute une deuxième fiche au rapport.',
    reply: 'Les deux figureront dans le rapport.',
    checkedStatus: false,
  };
  const next = {
    id: 'next',
    text: 'Et quel est leur prix ?',
    reply: 'Je vérifie.',
    checkedStatus: true,
  };
  const search = {
    id: 'search',
    text: 'Fais une recherche sur les trains pour Lyon.',
    reply: 'D’accord, je lance une recherche sur les trains pour Lyon.',
    checkedStatus: false,
  };
  const commands: string[] = [];
  await page.route('**/live-voice', async (route) => {
    const { command } = route.request().postDataJSON();
    commands.push(command.action);
    const { text, reply, checkedStatus } =
      command.segmentId === search.id
        ? search
        : command.segmentId?.startsWith('next')
          ? next
          : first;
    const now = new Date().toISOString();
    if (command.action === 'pulse' && requestIds.length >= 2)
      return route.fulfill({
        json: {
          reserved: 5,
          assignments: [
            {
              id: 'writing',
              requestId: requestIds[0],
              workerId: editor,
              label: 'Ajouter une fiche au rapport',
              state: 'running',
            },
            {
              id: 'pricing',
              requestId: requestIds[1],
              workerId: scout,
              label: 'Vérifier les prix',
              state: 'running',
            },
          ],
        },
      });
    if (command.action === 'review') {
      expect(command).toMatchObject({ text, reply, checkedStatus });
      return route.fulfill({
        json: { decision: command.segmentId === search.id ? 'clarify' : 'work' },
      });
    }
    if (command.action === 'work') {
      expect(command).toMatchObject({ text, workerId: id });
      return route.fulfill({ json: { accepted: true } });
    }
    if (command.action === 'open')
      return route.fulfill({
        json: {
          id: 'test',
          participant_token: 'test',
          server_url: 'wss://rtc.example',
          created_at: now,
          expires_at: now,
        },
      });
    if (command.action === 'brief')
      return route.fulfill({
        json: {
          text: 'Le rapport est prêt.',
          audio:
            'UklGRkQAAABXQVZFZm10IBAAAAABAAEAgD4AAAB9AAACABAAZGF0YSAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==',
        },
      });
    if (command.action === 'record') return route.fulfill({ json: { recorded: true } });
    return route.fulfill({ json: { reserved: 5 } });
  });
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await page.locator('aside').getByRole('button', { name, exact: true }).click();
  await page.getByRole('button', { name: 'Start voice call' }).click();
  const call = page.locator('fauve-voice-call');
  await live.joined();
  await expect(call).toContainText('Listening');
  const exchange = (turn: typeof first) =>
    page.evaluate((detail) => window.dispatchEvent(new CustomEvent('exchange', { detail })), turn);
  const handle = call.locator('.handle');
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + 12, box.y + 12);
  await page.mouse.down();
  await page.mouse.move(box.x - 180, box.y + 90, { steps: 12 });
  await page.mouse.up();
  expect((await handle.boundingBox())!.x).toBeLessThan(box.x - 100);
  await exchange(first);
  await expect(call.getByRole('log')).toContainText(first.text);
  await expect(call.getByRole('log')).toContainText(first.reply);
  await expect(page.locator('ol.transcript li.user')).toHaveCount(0);
  await expect(page.locator('ol.transcript')).not.toContainText(first.reply);
  const panel = call.locator('.window');
  const resize = call.getByRole('button', { name: 'Resize call window' });
  const original = (await panel.boundingBox())!;
  await resize.press('ArrowLeft');
  await expect.poll(async () => (await panel.boundingBox())!.width).toBeGreaterThan(original.width);
  await resize.press('ArrowRight');
  await expect.poll(async () => (await panel.boundingBox())!.width).toBeCloseTo(original.width, 0);
  await resize.press('ArrowLeft');
  await call.locator('.window').screenshot({ path: test.info().outputPath('live-window.png') });
  await call.locator('summary').click();
  const log = call.locator('ol');
  await expect(log).toContainText('No tool called');
  await expect(log).toContainText('Missed request');
  await expect(log).toContainText('Session started');
  await expect(log).toContainText('Reply received in chat');
  await expect(log).toContainText('Spoken summary played');
  const { sessions } = await (await request.get(bot + '/sessions')).json();
  expect(sessions).toHaveLength(1);
  await expect(log).toContainText(sessions[0].id.slice(0, 8));
  await expect(log).not.toContainText('rapport');
  expect(commands.filter((action) => action === 'work')).toHaveLength(1);
  const tasks = call.getByRole('region', { name: 'Call tasks' });
  await expect(tasks).toContainText('Done');
  await exchange(next);
  await expect(log).toContainText('Received work_status');
  await expect(log).toContainText('Session resumed · ' + sessions[0].id.slice(0, 8));
  await expect(log.getByText('Spoken summary played')).toHaveCount(2);
  expect(commands.filter((action) => action === 'work')).toHaveLength(2);
  await expect(log).not.toContainText('prix');

  await expect(tasks).toContainText('2 active', { timeout: 12000 });
  await expect(tasks).toContainText('Rédaction');
  await expect(tasks).toContainText('Vérifier les prix');
  await expect(tasks.locator('[data-state=running]')).toHaveCount(2);
  await call.locator('summary').click();
  await call.locator('.window > .body').evaluate((body) => {
    body.scrollTop = 0;
  });
  await call.locator('.window').screenshot({ path: test.info().outputPath('team.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(panel).toBeInViewport({ ratio: 1 });
  await expect(resize).toBeInViewport({ ratio: 1 });
  await expect(call.getByRole('button', { name: 'End call' })).toBeInViewport({ ratio: 1 });
  await call.locator('.window').screenshot({ path: test.info().outputPath('call-log.png') });
  await exchange(search);
  await call.locator('summary').click();
  await expect(log.getByText('Spoken summary played')).toHaveCount(3);
  await expect(log).not.toContainText('Needs clarification');
  await expect(log).not.toContainText('Lyon');
  expect(commands.filter((action) => action === 'work')).toHaveLength(3);
  expect(new Set(requestIds).size).toBe(3);
  await call.locator('summary').click();
  await call.getByRole('button', { name: 'End call' }).click();
  await expect(call).toContainText('Last call log');
  await expect(tasks).toHaveCount(0);
  await expect(call).not.toContainText(first.reply);
  await call.locator('summary').click();
  await expect(call.getByRole('log')).toHaveCount(0);
  await expect(page.locator('ol.transcript')).not.toContainText(first.reply);
  await call.getByRole('button', { name: 'Clear call log' }).click();
  await expect(log).toHaveCount(0);
});

/**
 * Answers the voice SDK as its LiveKit server would, on the socket and the peer connection that
 * it opens itself. `exchange` and `lose-voice` on the window drive the agent in that room.
 */
async function mockLive(page: Page): Promise<{ joined(): Promise<void> }> {
  await mockAudio(page);
  await page.route('**/v1/voice/warm', (r) =>
    r.fulfill({
      json: {
        state: 'ready',
        progress: null,
        message: null,
        live: true,
        liveChannels: true,
        provider: 'voxtral',
      },
    }),
  );
  await page.addInitScript(() => {
    // Protobuf fields of livekit_rtc.proto and livekit_models.proto, by number.
    type Fields = [field: number, value: number | string | Uint8Array | Fields][];
    const varint = (value: number): number[] =>
      value < 128 ? [value] : [(value % 128) + 128, ...varint(Math.floor(value / 128))];
    const encode = (fields: Fields): Uint8Array<ArrayBuffer> =>
      new Uint8Array(
        fields.flatMap(([field, value]) => {
          if (typeof value === 'number') return [...varint(field * 8), ...varint(value)];
          const bytes =
            typeof value === 'string'
              ? new TextEncoder().encode(value)
              : value instanceof Uint8Array
                ? value
                : encode(value);
          return [...varint(field * 8 + 2), ...varint(bytes.length), ...bytes];
        }),
      );
    const decode = (message: ArrayBuffer | Uint8Array): Map<number, number | Uint8Array> => {
      const bytes = new Uint8Array(message);
      const fields = new Map<number, number | Uint8Array>();
      let at = 0;
      const next = (): number => {
        let value = 0;
        for (let scale = 1; ; scale *= 128) {
          const byte = bytes[at++] ?? 0;
          value += (byte % 128) * scale;
          if (byte < 128) return value;
        }
      };
      while (at < bytes.length) {
        const tag = next();
        const value = next();
        const nested = tag % 8 === 2;
        fields.set(Math.floor(tag / 8), nested ? bytes.slice(at, at + value) : value);
        if (nested) at += value;
      }
      return fields;
    };
    const sdp = 'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n';
    const channels = new Map<string, Wire>();
    let answered = (): void => undefined;

    class Wire extends EventTarget {
      [handler: `on${string}`]: ((event: Event) => void) | null;
      readyState: number | string = 0;
      bufferedAmount = 0;
      binaryType = 'arraybuffer';

      fire(event: Event): void {
        this[`on${event.type}`]?.(event);
        this.dispatchEvent(event);
      }

      receive(fields: Fields): void {
        this.fire(new MessageEvent('message', { data: encode(fields).buffer }));
      }

      send(packet: ArrayBuffer | Uint8Array): void {
        const rpcResponse = 12;
        if (decode(packet).has(rpcResponse)) answered();
      }

      close(): void {
        this.readyState = 'closed';
      }
    }

    class Peer extends Wire {
      private state = 'new';
      signalingState = 'stable';
      localDescription: RTCSessionDescriptionInit | null = null;
      remoteDescription: RTCSessionDescriptionInit | null = null;
      private readonly transceivers: object[] = [];

      get connectionState(): string {
        return this.state;
      }

      get iceConnectionState(): string {
        return this.state;
      }

      createOffer = async () => ({ type: 'offer', sdp });
      getStats = async () => new Map();
      getTransceivers = () => this.transceivers;
      getSenders = () => [];
      addIceCandidate = async () => undefined;
      setConfiguration = () => undefined;
      removeTrack = () => undefined;

      addTrack(): void {
        throw new Error('The voice SDK is expected to add a transceiver');
      }

      addTransceiver(track: MediaStreamTrack): object {
        const sender = {
          track,
          getParameters: () => ({ encodings: [{}] }),
          setParameters: async () => undefined,
          replaceTrack: async () => undefined,
        };
        const transceiver = { mid: '0', sender, receiver: {}, stop: () => undefined };
        this.transceivers.push(transceiver);
        return transceiver;
      }

      createDataChannel(label: string): Wire {
        const channel = Object.assign(new Wire(), { label, readyState: 'connecting' });
        channels.set(label, channel);
        return channel;
      }

      async setLocalDescription(description: RTCSessionDescriptionInit): Promise<void> {
        this.localDescription = description;
        this.signalingState = 'have-local-offer';
      }

      async setRemoteDescription(description: RTCSessionDescriptionInit): Promise<void> {
        this.remoteDescription = description;
        this.signalingState = 'stable';
        this.state = 'connected';
        this.fire(new Event('signalingstatechange'));
        this.fire(new Event('iceconnectionstatechange'));
        this.fire(new Event('connectionstatechange'));
        for (const channel of channels.values()) {
          if (channel.readyState !== 'connecting') continue;
          channel.readyState = 'open';
          channel.fire(new Event('open'));
        }
      }

      override close(): void {
        this.state = this.signalingState = 'closed';
      }
    }

    class Signal extends Wire {
      private readonly left = new AbortController();

      constructor(readonly url: string) {
        super();
        setTimeout(() => {
          this.readyState = WebSocket.OPEN;
          this.fire(new Event('open'));
          const active = 2;
          const agent = 4;
          const may: Fields = [1, 2, 3].map((permission) => [permission, 1]);
          const join: Fields = [
            [
              1,
              [
                [1, 'RM_call'],
                [2, 'call'],
              ],
            ],
            [
              2,
              [
                [1, 'PA_caller'],
                [2, 'caller'],
                [3, active],
                [11, may],
              ],
            ],
            [
              3,
              [
                [1, 'PA_agent'],
                [2, 'agent'],
                [3, active],
                [11, [[11, 1]]],
                [14, agent],
              ],
            ],
            [
              12,
              [
                [2, '1.9.0'],
                [3, 15],
              ],
            ],
          ];
          this.receive([[1, join]]);
          if (new URL(url).searchParams.has('join_request')) this.answer(0);
        });
      }

      private answer(offerId: number): void {
        this.receive([
          [
            2,
            [
              [1, 'answer'],
              [2, sdp],
              [3, offerId],
            ],
          ],
        ]);
      }

      override send(request: ArrayBuffer | Uint8Array): void {
        const fields = decode(request);
        const [offer, addTrack] = [fields.get(1), fields.get(4)];
        if (offer instanceof Uint8Array) this.answer(Number(decode(offer).get(3) ?? 0));
        if (addTrack instanceof Uint8Array) {
          const microphone = 2;
          const cid = decode(addTrack).get(1) as Uint8Array;
          this.receive([
            [
              6,
              [
                [1, cid],
                [
                  2,
                  [
                    [1, 'TR_voice'],
                    [9, microphone],
                  ],
                ],
              ],
            ],
          ]);
          this.join();
        }
      }

      private join(): void {
        document.body.dataset['liveRoom'] = 'joined';
        const { signal } = this.left;
        window.addEventListener(
          'prepare-reply',
          () =>
            this.say({
              type: 'agent.state.changed',
              old_state: 'listening',
              state: 'thinking',
            }),
          { signal },
        );
        window.addEventListener('lose-voice', () => this.receive([[8, []]]), { signal });
        window.addEventListener(
          'exchange',
          (event) => void this.exchange((event as CustomEvent).detail),
          { signal },
        );
      }

      private fromAgent(packet: Fields): void {
        channels.get('_reliable')?.receive([...packet, [4, 'agent'], [17, 'PA_agent']]);
      }

      private say(event: object): void {
        const payload = JSON.stringify({ ts: Date.now(), ...event });
        this.fromAgent([
          [
            2,
            [
              [2, payload],
              [4, 'voice_agent.events'],
            ],
          ],
        ]);
      }

      private async exchange(turn: {
        id: string;
        text: string;
        reply: string;
        checkedStatus?: boolean;
      }): Promise<void> {
        const segment = { type: 'transcription.segment', final: true };
        this.say({ ...segment, role: 'user', id: turn.id, content: turn.text });
        if (turn.checkedStatus) {
          const response = new Promise<void>((resolve) => (answered = resolve));
          const call = JSON.stringify({ name: 'work_status', arguments: {} });
          this.fromAgent([
            [
              10,
              [
                [1, turn.id],
                [2, 'mistral.function_tool'],
                [3, call],
                [4, 10000],
                [5, 1],
              ],
            ],
          ]);
          await response;
        }
        this.say({ ...segment, role: 'assistant', id: turn.id + '-reply', content: turn.reply });
        this.say({ type: 'agent.state.changed', old_state: 'speaking', state: 'listening' });
      }

      override close(): void {
        if (this.readyState === WebSocket.CLOSED) return;
        this.readyState = WebSocket.CLOSED;
        this.left.abort();
        delete document.body.dataset['liveRoom'];
        this.fire(new CloseEvent('close', { code: 1000, wasClean: true }));
      }
    }

    window.WebSocket = new Proxy(window.WebSocket, {
      construct: (target, [url, protocols]) =>
        new URL(url).hostname === 'rtc.example' ? new Signal(url) : new target(url, protocols),
    });
    Object.defineProperty(window, 'RTCPeerConnection', { value: Peer });
  });
  return {
    joined: () =>
      expect(
        page.locator('body'),
        'the voice SDK never published a microphone in the mocked LiveKit room',
      ).toHaveAttribute('data-live-room', 'joined'),
  };
}

test.describe('companion voice progress', () => {
  test.use({
    storageState: { cookies: [], origins: [] },
    reducedMotion: 'no-preference',
    locale: 'fr-FR',
  });
  test('shows a live call preparing a reply, then the actual work and the handset again', async ({
    page,
    request,
  }, testInfo) => {
    const { id } = await (
      await request.post(gatewayUrl + '/v1/bots', { data: { name: 'Jeff Voice' } })
    ).json();
    await page.route('**/v1/settings', async (route) => {
      const current = await (await route.fetch()).json();
      await route.fulfill({ json: { ...current, companionId: id } });
    });
    const live = await mockLive(page);
    await holdChatStream(page);
    await page.route('**/live-voice', async (route) => {
      const { command } = route.request().postDataJSON();
      const now = new Date().toISOString();
      const json =
        command.action === 'open'
          ? {
              id: 'test',
              participant_token: 'test',
              server_url: 'wss://rtc.example',
              created_at: now,
              expires_at: now,
            }
          : command.action === 'review'
            ? { decision: 'work' }
            : command.action === 'work'
              ? { accepted: true }
              : command.action === 'record'
                ? { recorded: true }
                : { reserved: 5 };
      await route.fulfill({ json });
    });
    await page.goto('/');
    await page.getByLabel('Gateway URL').fill(gatewayUrl);
    await page.getByRole('button', { name: 'Connect', exact: true }).click();
    await page.getByRole('button', { name: 'Start voice call' }).click({ timeout: 15000 });
    await live.joined();
    const status = page.locator('fauve-companion-activity');
    const call = page.getByRole('region', { name: 'Voice call' });
    await expect(call).toContainText('Listening');
    await page.evaluate(() => window.dispatchEvent(new Event('prepare-reply')));
    await expect(status.getByRole('status')).toHaveText(/Preparing my reply|Je prépare ma réponse/);
    await expect(call).not.toContainText('Thinking');
    await expect(status.locator('.seconds')).toHaveText(/\d+ s/);
    await page.screenshot({ path: testInfo.outputPath('preparing.png'), scale: 'css' });
    const detail = {
      id: 'spoken',
      text: 'Fais une recherche sur les trains pour Lyon.',
      reply: 'Je cherche les trains directs.',
    };
    await page.evaluate(
      (detail) => window.dispatchEvent(new CustomEvent('exchange', { detail })),
      detail,
    );
    await expect
      .poll(() => page.evaluate(() => window.fauveStream?.request?.botId), { timeout: 10000 })
      .toBe(id);
    await page.evaluate(
      ({ id, detail }) =>
        window.fauveStream?.push({
          type: 'chat.ack',
          requestId: 'spoken',
          userMessage: {
            id: crypto.randomUUID(),
            role: 'user',
            botId: id,
            content: detail.text,
            createdAt: new Date().toISOString(),
            sourceDeviceId: null,
            screenshotId: null,
          },
        }),
      { id, detail },
    );
    await page.evaluate(() =>
      window.fauveStream?.push({
        type: 'chat.status',
        requestId: 'spoken',
        status: 'Recherche sur le web',
        kind: 'tool',
      }),
    );
    await expect(status.getByRole('status')).toHaveText('Recherche sur le web');
    await expect(call).toContainText('Recherche');
    await expect(status.locator('.seconds')).toHaveText(/\d+ s/);
    await page.screenshot({ path: testInfo.outputPath('voice-search.png'), scale: 'css' });
    await page.evaluate(() => window.fauveStream?.close());
    await expect(status).toHaveCount(0);
    await expect(call).toContainText('Listening');
    await call.getByRole('button', { name: 'End call' }).click();
    await expect(call).toBeHidden();
  });
});

test('live channel conversation stays in the floating window and clears before the next call', async ({
  page,
  request,
}) => {
  const { id: bearerId } = await (
    await request.post(gatewayUrl + '/v1/bots', { data: { name: 'Chef des Golems' } })
  ).json();
  const channel = await (
    await request.post(gatewayUrl + '/v1/channels', { data: { title: 'Mon carnet', bearerId } })
  ).json();
  const live = await mockLive(page);
  await page.route('**/live-voice', async (route) => {
    const { command } = route.request().postDataJSON();
    const now = new Date().toISOString();
    if (command.action === 'open')
      return route.fulfill({
        json: {
          id: 'test',
          participant_token: 'test',
          server_url: 'wss://rtc.example',
          created_at: now,
          expires_at: now,
        },
      });
    if (command.action === 'review') return route.fulfill({ json: { decision: 'conversation' } });
    return route.fulfill({ json: { recorded: true } });
  });
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.dot.live')).toHaveAttribute('aria-label', 'Connected');
  await page.goto('/channels/' + channel.id);
  const start = page.getByRole('button', { name: 'Start voice call' });
  await start.click();
  await page.getByRole('button', { name: 'Allow and call' }).click();
  const call = page.locator('fauve-voice-call');
  await live.joined();
  await expect(call).toContainText('Listening');
  const exchange = {
    id: 'recipe',
    text: 'On parlait de quelle recette déjà ?',
    reply: 'Des frites au four, avec du romarin.',
  };
  await page.evaluate(
    (detail) => window.dispatchEvent(new CustomEvent('exchange', { detail })),
    exchange,
  );
  const captions = call.getByRole('log');
  await expect(captions).toContainText(exchange.text);
  await expect(captions).toContainText(exchange.reply);
  const thread = page.locator('ol.transcript');
  await expect(thread).not.toContainText(exchange.text);
  await expect(thread).not.toContainText(exchange.reply);
  await expect(call).toContainText('Conversation · no work needed');
  const followUp = {
    id: 'oven',
    text: 'Et pour que les frites restent bien croustillantes ?',
    reply:
      'Sèche-les bien et répartis-les en une seule couche, sans les serrer. Retourne-les à mi-cuisson.',
  };
  await page.evaluate(
    (detail) => window.dispatchEvent(new CustomEvent('exchange', { detail })),
    followUp,
  );
  await expect(captions).toContainText(followUp.reply);
  await expect.poll(() => captions.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  await call.locator('.window').screenshot({ path: test.info().outputPath('recipe-call.png') });
  const panel = call.locator('.window');
  const resize = call.getByRole('button', { name: 'Resize call window' });
  const before = (await panel.boundingBox())!;
  const visible = (await captions.boundingBox())!.height;
  const grip = (await resize.boundingBox())!;
  await page.mouse.move(grip.x + 14, grip.y + 14);
  await page.mouse.down();
  await page.mouse.move(grip.x - 146, grip.y + 134, { steps: 10 });
  await page.mouse.up();
  await expect
    .poll(async () => (await panel.boundingBox())!.width)
    .toBeCloseTo(before.width + 160, 0);
  const larger = (await panel.boundingBox())!;
  expect(larger.height).toBeCloseTo(before.height + 120, 0);
  expect(larger.x + larger.width).toBeCloseTo(before.x + before.width, 0);
  expect(larger.y).toBeCloseTo(before.y, 0);
  expect((await captions.boundingBox())!.height).toBeGreaterThan(visible + 90);
  await expect.poll(() => captions.evaluate((el) => el.scrollHeight <= el.clientHeight)).toBe(true);
  await call.getByRole('button', { name: 'Minimize call' }).click();
  await expect(resize).toHaveCount(0);
  expect((await panel.boundingBox())!.height).toBeLessThan(before.height);
  await call.getByRole('button', { name: 'Expand call' }).click();
  await expect(panel).toHaveCSS('width', larger.width + 'px');
  expect((await panel.boundingBox())!.height).toBeCloseTo(larger.height, 0);
  await expect(captions).toContainText(exchange.reply);
  await panel.screenshot({ path: test.info().outputPath('resized-call.png') });
  await resize.dblclick();
  await expect(panel).toHaveCSS('width', before.width + 'px');
  await expect
    .poll(() => captions.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight))
    .toBeLessThan(2);
  await resize.press('ArrowDown');
  await expect.poll(async () => (await panel.boundingBox())!.height).toBeGreaterThan(before.height);
  await resize.press('Enter');
  await expect.poll(async () => (await panel.boundingBox())!.height).toBeCloseTo(before.height, 0);
  await resize.press('ArrowLeft');
  await call.getByRole('button', { name: 'Minimize call' }).click();
  await call.getByRole('button', { name: 'End call' }).click();
  await expect(call).not.toContainText(exchange.reply);
  await start.click();
  await live.joined();
  await expect(call).toContainText('Listening');
  await expect(panel).toHaveCSS('width', before.width + 'px');
  await expect(captions).toHaveCount(0);
  const uploads: unknown[] = [];
  await page.route('**/live-voice?files=1', (route) => {
    uploads.push(route.request().postDataJSON());
    return route.fulfill({ json: { accepted: true } });
  });
  await page.locator('fauve-chat-composer input[type=file]:not([accept])').setInputFiles({
    name: 'recipe.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('abc'),
  });
  await page.getByRole('button', { name: 'Add to call' }).click();
  await expect(call).toContainText('recipe.txt');
  await page.evaluate((detail) => window.dispatchEvent(new CustomEvent('exchange', { detail })), {
    id: 'recipe-file',
    text: 'Adapte cette recette.',
    reply: 'Je regarde.',
  });
  await expect
    .poll(() => uploads)
    .toEqual([
      expect.objectContaining({
        channel: expect.objectContaining({ id: channel.id }),
        command: expect.objectContaining({ action: 'work', text: 'Adapte cette recette.' }),
        attachments: [expect.objectContaining({ name: 'recipe.txt', dataBase64: 'YWJj' })],
      }),
    ]);
  await page.evaluate(() => window.dispatchEvent(new Event('lose-voice')));
  const recovery = page.getByRole('region', { name: 'Interrupted call' });
  await recovery.getByRole('button', { name: 'Message' }).click();
  await recovery.getByRole('textbox').fill('Ajoute cette recette.');
  await recovery.getByRole('button', { name: 'Send' }).click();
  await expect(recovery).toHaveCount(0);
  await expect(thread).toContainText('Ajoute cette recette.');
});

test('a lost call keeps its work across a failed callback and a written follow-up', async ({
  page,
  request,
}) => {
  const name = 'Report ' + Date.now();
  const { id } = await (await request.post(gatewayUrl + '/v1/bots', { data: { name } })).json();
  const bot = gatewayUrl + '/v1/bots/' + id;
  // The next request comes about 6 s later, just when the gateway closes an idle connection.
  const headers = { connection: 'close' };
  await request.patch(bot, { headers, data: { orchestration: true } });
  const live = await mockLive(page);
  const opens: { callId: string; attempt?: string; command: { interrupted?: unknown } }[] = [];
  await page.route('**/live-voice', async (route) => {
    const body = route.request().postDataJSON();
    const now = new Date().toISOString();
    if (body.command.action === 'open') {
      opens.push(body);
      if (opens.length === 2)
        return route.fulfill({
          status: 503,
          json: { error: { code: 'live_voice', message: 'Try again.' } },
        });
      return route.fulfill({
        json: {
          id: 'test',
          participant_token: 'test',
          server_url: 'wss://rtc.example',
          created_at: now,
          expires_at: now,
          trackReplies: true,
        },
      });
    }
    if (body.command.action === 'review') return route.fulfill({ json: { decision: 'work' } });
    if (body.command.action === 'work') return route.fulfill({ json: { accepted: true } });
    if (body.command.action === 'brief') return route.fulfill({ status: 503, json: {} });
    return route.fulfill({ json: { reserved: 4 } });
  });
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await page.locator('aside').getByRole('button', { name, exact: true }).click();
  const start = page.getByRole('button', { name: 'Start voice call' });
  await start.click();
  const call = page.locator('fauve-voice-call');
  await live.joined();
  await expect(call).toContainText('Listening');
  const sent = page.waitForRequest(
    (req) => req.url() === bot + '/messages' && req.method() === 'POST',
  );
  const exchange = {
    id: 'go',
    text: 'Prépare le rapport de Lyon.',
    reply: 'Je regarde le dossier.',
  };
  await page.evaluate(
    (detail) => window.dispatchEvent(new CustomEvent('exchange', { detail })),
    exchange,
  );
  const first = (await sent).postDataJSON();
  await expect(call).toContainText('Spoken summary unavailable');
  const lost = () => page.evaluate(() => window.dispatchEvent(new Event('lose-voice')));
  await lost();
  const recovery = page.getByRole('region', { name: 'Interrupted call' });
  await expect(recovery).toContainText('Voice connection lost');
  await expect(recovery).not.toContainText(exchange.reply);
  await page.setViewportSize({ width: 375, height: 720 });
  const retry = recovery.getByRole('button', { name: 'Call back' });
  expect(await labelContrast(retry)).toBeGreaterThan(4.5);
  await retry.click();
  await expect(recovery).toContainText('Try again.');
  await retry.click();
  await live.joined();
  await expect(call).toContainText('Listening');
  expect(opens[2].attempt).toBeTruthy();
  expect(opens[2].attempt).not.toBe(opens[1].attempt);
  expect(opens[2].callId).toBe(first.voiceCallId);
  expect(opens[2].command.interrupted).toEqual([
    { role: 'user', text: exchange.text },
    { role: 'assistant', text: exchange.reply },
  ]);
  await lost();
  await recovery.screenshot({ path: test.info().outputPath('interrupted.png') });
  await recovery.getByRole('button', { name: 'Message' }).click();
  const box = recovery.getByRole('textbox');
  await box.fill('   ');
  await expect(recovery.getByRole('button', { name: 'Send' })).toBeDisabled();
  expect(await labelContrast(recovery.getByRole('button', { name: 'Send' }))).toBeGreaterThan(3);
  await box.fill('Ajoute les prix.');
  await recovery.screenshot({ path: test.info().outputPath('follow-up.png') });
  const follow = page.waitForRequest(
    (req) => req.url() === bot + '/messages' && req.method() === 'POST',
  );
  await recovery.getByRole('button', { name: 'Send' }).click();
  const final = (await follow).postDataJSON();
  expect(final.followUpCallId).toBe(first.voiceCallId);
  expect(final.voiceCall).toBeUndefined();
  await expect(recovery).toHaveCount(0);
  await expect(page.locator('ol.transcript li.user')).toContainText('Ajoute les prix.');
  expect((await (await request.get(bot + '/sessions')).json()).sessions).toHaveLength(1);
  await page.setViewportSize({ width: 1280, height: 800 });
  await start.click();
  await live.joined();
  await expect(call).toContainText('Listening');
  expect(opens[3].command.interrupted).toBeUndefined();
  expect(opens[3].callId).not.toBe(first.voiceCallId);
  await page.evaluate(() =>
    window.dispatchEvent(
      new CustomEvent('exchange', {
        detail: {
          id: 'later',
          text: 'Tu en es où ?',
          reply: 'Je vérifie.',
        },
      }),
    ),
  );
  await expect(call.getByRole('log')).toContainText('Tu en es où');
  await lost();
  await page.clock.setFixedTime(new Date(Date.now() + 11 * 60_000));
  await retry.click();
  await live.joined();
  await expect(call).toContainText('Listening');
  expect(opens[4].command.interrupted).toEqual([]);
  await lost();
  await recovery.getByRole('button', { name: 'Close' }).click();
  await expect(recovery).toHaveCount(0);
});

test('the next spoken instruction carries the link, screenshot and document together', async ({
  page,
  request,
}) => {
  const name = 'Share ' + Date.now();
  const { id } = await (await request.post(gatewayUrl + '/v1/bots', { data: { name } })).json();
  await mockAudio(page);
  await page.route('**/v1/voice/warm', (r) =>
    r.fulfill({ json: { state: 'ready', progress: null, message: null } }),
  );
  await page.route('**/v1/voice/transcribe', (r) =>
    r.fulfill({ json: { text: 'Compare les trois.' } }),
  );
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await page.locator('aside').getByRole('button', { name, exact: true }).click();
  const link = 'https://example.test/plan?part=1';
  const field = page.getByRole('textbox', { name: 'Message', exact: true });
  await field.fill(link);
  const add = page.getByRole('button', { name: 'Add to call' });
  await expect(add).toHaveCount(0);
  await page.getByRole('button', { name: 'Start voice call' }).click();
  const call = page.locator('fauve-voice-call');
  await expect(call).toContainText('Listening');
  const sent: { content: string; voiceCallId: string; attachments: { mimeType: string }[] }[] = [];
  page.on('request', (req) => {
    if (req.url() === gatewayUrl + '/v1/bots/' + id + '/messages' && req.method() === 'POST')
      sent.push(req.postDataJSON());
  });
  const composer = page.locator('fauve-chat-composer');
  await composer
    .locator('input[type=file]:not([accept])')
    .setInputFiles({ name: 'plan.txt', mimeType: 'text/plain', buffer: Buffer.from('abc') });
  await expect(composer.locator('.attachments > li')).toHaveCount(1);
  await composer
    .locator('input[type=file][accept]:not([capture])')
    .setInputFiles({ name: 'shot.png', mimeType: 'image/png', buffer: await page.screenshot() });
  await expect(composer.locator('.attachments > li')).toHaveCount(2);
  await page.screenshot({ path: test.info().outputPath('add-to-call.png') });
  await add.click();
  await expect(call).toContainText(link);
  await expect(call).toContainText('plan.txt');
  await expect(field).toBeEmpty();
  expect(sent).toHaveLength(0);
  await page.evaluate(() => window.dispatchEvent(new Event('phrase')));
  await expect(call).toContainText('Speaking');
  expect(sent).toHaveLength(1);
  expect(sent[0].content).toContain(link);
  expect(sent[0].content).toContain('Compare les trois.');
  expect(sent[0].voiceCallId).toBeTruthy();
  await expect(call.getByRole('log')).toContainText('Shared · ' + link);
  expect(sent[0].attachments.map((file) => file.mimeType)).toEqual([
    'text/plain',
    expect.stringMatching(/^image\//),
  ]);
  await expect(call.getByRole('button', { name: 'Remove from call' })).toHaveCount(0);
  await call.getByRole('button', { name: 'End call' }).click();
});
