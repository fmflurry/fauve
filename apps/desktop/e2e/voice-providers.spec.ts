import { expect, test } from '@playwright/test';

const gatewayUrl = process.env['FAUVE_E2E_GATEWAY_URL'] ?? 'http://127.0.0.1:4937';

test('the gateway keeps a masked Studio key and a zero spending cap across providers', async ({
  page,
}) => {
  let config = {
    provider: 'parakeet',
    vocabulary: [],
    limitCents: 500,
    keySet: false,
    usedSeconds: 0,
    month: '2026-12',
  };
  await page.route('**/v1/voice/settings', async (route) => {
    if (route.request().method() === 'PUT') {
      const { apiKey, ...update } = route.request().postDataJSON();
      config = {
        ...config,
        ...update,
        keySet: apiKey === undefined ? config.keySet : Boolean(apiKey),
      };
    }
    await route.fulfill({ json: config });
  });
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.dot.live')).toHaveAttribute('aria-label', 'Connected');
  await page.goto('/settings?section=server#voice');
  const settings = page.locator('fauve-voice-settings');
  const provider = settings.getByLabel('Speech recognition');
  const save = settings.getByRole('button', { name: 'Save recognition' });
  const key = settings.getByLabel('Mistral Studio API key');
  await provider.selectOption('voxtral');
  await expect(save).toBeDisabled();
  await expect(settings.getByLabel('Dictation model')).toHaveValue('voxtral-small-transcribe-3-1');
  await settings.getByLabel('Dictation model').selectOption('voxtral-mini-transcribe-3-1');
  await key.fill('test-fixture');
  await settings.getByLabel('Monthly limit').fill('0');
  await settings.getByLabel('Vocabulary hints').fill('Fauve, DPS');
  await save.click();
  await expect(settings).toContainText('Saved for this gateway.');
  await expect(key).toHaveValue('');
  await page.reload();
  await expect(provider).toHaveValue('voxtral');
  await expect(settings.getByLabel('Dictation model')).toHaveValue('voxtral-mini-transcribe-3-1');
  await expect(key).toHaveValue('');
  await expect(settings).toContainText('of $0.00 reserved');
  await page.route('**/v1/voice/models', (route) => route.fulfill({ status: 503 }));
  await settings.getByRole('button', { name: 'Refresh models' }).click();
  await expect(settings).toContainText('Could not check Studio');
  await expect(settings.getByLabel('Dictation model')).toHaveValue('voxtral-mini-transcribe-3-1');
  await expect(save).toBeDisabled();
  await settings.getByLabel('Dictation model').selectOption('voxtral-small-transcribe-3-0');
  await expect(save).toBeEnabled();
  await save.click();
  await expect(settings).toContainText('Saved for this gateway.');
  await provider.selectOption('qwen');
  await expect(settings).toContainText('127.0.0.1:8765');
  await expect(settings.getByLabel('Vocabulary hints')).toHaveValue('Fauve, DPS');
  await provider.selectOption('parakeet');
  await settings.getByLabel('Remove saved Mistral key').check();
  await save.click();
  await expect(settings).toContainText('Saved for this gateway.');
  await expect(settings.getByLabel('Remove saved Mistral key')).toHaveCount(0);
});

test('live calls require explicit opt-in and keep their own budget, voice and timeout', async ({
  page,
}) => {
  let config = {
    provider: 'voxtral',
    keySet: true,
    limitCents: 500,
    month: '2026-12',
    usedSeconds: 75,
    vocabulary: [],
    liveUsedCents: 8,
  };
  await page.route('**/v1/voice/settings', async (route) => {
    if (route.request().method() === 'PUT') {
      const input = route.request().postDataJSON();
      expect(input).not.toHaveProperty('apiKey');
      config = { ...config, ...input };
    }
    await route.fulfill({ json: config });
  });
  await page.goto('/');
  await page.getByLabel('Gateway URL').fill(gatewayUrl);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.dot.live')).toHaveAttribute('aria-label', 'Connected');
  await page.goto('/settings?section=server#voice');
  const settings = page.locator('fauve-voice-settings');
  const conversation = settings.getByText('Conversation', { exact: true });
  await conversation.click();
  const live = settings.getByLabel(/Real-time agent calls/);
  await expect(live).not.toBeChecked();
  await live.check();
  const dictation = settings.getByLabel('Dictation model');
  const realtime = settings.getByLabel('Live transcription model');
  const speech = settings.getByLabel('Speech synthesis model');
  await expect(dictation).toHaveValue('voxtral-small-transcribe-3-0');
  await expect(realtime).toHaveValue('voxtral-mini-transcribe-realtime-3-0');
  await expect(speech).toHaveValue('voxtral-mini-tts-3-0');
  await realtime.selectOption('voxtral-mini-transcribe-realtime-3-1');
  await speech.selectOption('voxtral-mini-tts-3-1');
  await page.route('**/v1/voice/models', (route) =>
    route.fulfill({
      json: {
        dictation: ['voxtral-mini-transcribe-3-2'],
        realtime: ['voxtral-mini-transcribe-realtime-3-1'],
        speech: ['voxtral-mini-tts-3-1'],
      },
    }),
  );
  await settings.getByRole('button', { name: 'Refresh models' }).click();
  await expect(settings).toContainText('Models checked');
  await expect(dictation).toHaveValue('voxtral-small-transcribe-3-0');
  await dictation.selectOption('voxtral-mini-transcribe-3-2');
  const memory = settings.getByLabel('Use saved memories in calls');
  await expect(memory).not.toBeChecked();
  await memory.check();
  await settings.getByLabel('Separate call budget').fill('0.00');
  await settings.getByLabel('Conversation voice').selectOption('fr_marie_happy');
  await settings.getByLabel('End after silence').fill('15');
  const save = settings.getByRole('button', { name: 'Save call settings' });
  await expect(save).toBeDisabled();
  const recognition = settings.getByRole('button', { name: 'Save recognition' });
  await recognition.click();
  await expect(settings.locator('.provider')).toContainText('Saved for this gateway.');
  expect(config).not.toHaveProperty('live');
  await expect(memory).toBeChecked();
  await settings.getByLabel('End after silence').fill('90');
  await settings.getByLabel('Monthly limit').fill('7');
  await settings.getByText('Voice recognition', { exact: true }).click();
  await expect(dictation).toBeHidden();
  await save.click();
  await expect(settings.locator('.live')).toContainText('Saved for this gateway.');
  await settings.getByText('Voice recognition', { exact: true }).click();
  await expect(settings.getByLabel('Monthly limit')).toHaveValue('7');
  await expect(recognition).toBeEnabled();
  expect(config).toMatchObject({
    models: {
      dictation: 'voxtral-mini-transcribe-3-2',
      realtime: 'voxtral-mini-transcribe-realtime-3-1',
      speech: 'voxtral-mini-tts-3-1',
    },
    limitCents: 500,
    live: { limitCents: 0, voice: 'fr_marie_happy', idleSeconds: 90, memory: true },
  });
  await page.reload();
  await conversation.click();
  await expect(live).toBeChecked();
  await expect(memory).toBeChecked();
  await expect(dictation).toHaveValue('voxtral-mini-transcribe-3-2');
  await expect(realtime).toHaveValue('voxtral-mini-transcribe-realtime-3-1');
  await expect(speech).toHaveValue('voxtral-mini-tts-3-1');
  await expect(save).toBeDisabled();
  await expect(settings.getByLabel('Conversation voice')).toHaveValue('fr_marie_happy');
  await expect(settings).toContainText('$0.08 reserved');
  await page.setViewportSize({ width: 390, height: 844 });
  await settings.locator('.live').scrollIntoViewIfNeeded();
  expect(
    await settings.evaluate((element) => element.scrollWidth - element.clientWidth),
  ).toBeLessThan(3);
  await settings.locator('.live').screenshot({ path: test.info().outputPath('live-mobile.png') });
});
