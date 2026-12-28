import { liveCalls } from './live-voice.js';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { openBotStore } from './store.js';
import { defaultVoxtralModels } from '@fauve/shared';
import { listVoxtralModels, transcribeRemote } from './stt.js';

const temp: string[] = [];
afterEach(() => {
  for (const d of temp.splice(0)) rmSync(d, { recursive: true, force: true });
});
function database() {
  const d = mkdtempSync(path.join(tmpdir(), 'stt-'));
  temp.push(d);
  return path.join(d, 'voice.sqlite');
}
const month = '2026-12';
const secret = 'private-studio-key';
const settings = {
  provider: 'voxtral',
  limitCents: 1,
  vocabulary: ['Fauve', 'pull request'],
  apiKey: secret,
} as const;
const pcm = Buffer.alloc(75 * 32000);
it('discovers compatible versioned IDs and aliases without exposing credentials or spending audio budget', async () => {
  const store = openBotStore(database());
  store.stt.save({ ...settings, vocabulary: [] }, month);
  const send = vi.fn(async (_url: string, _init: RequestInit) =>
    Response.json({
      data: [
        { id: 'mistral-small-latest' },
        null,
        { id: 42, aliases: { id: 'invalid' } },
        { id: 'voxtral-mini-tts-2603' },
        {
          id: 'voxtral-mini-transcribe-realtime-3-2',
          aliases: ['voxtral-mini-transcribe-realtime-3-2'],
        },
        { id: 'voxtral-mini-tts-3-1', aliases: ['voxtral-mini-tts-latest'] },
        { id: 'other', aliases: ['voxtral-mini-transcribe-3-1', 'voxtral-small-transcribe-3-0'] },
      ],
    }),
  );
  expect(await listVoxtralModels(store.stt, send)).toEqual({
    dictation: ['voxtral-mini-transcribe-3-1', 'voxtral-small-transcribe-3-0'],
    realtime: ['voxtral-mini-transcribe-realtime-3-2'],
    speech: ['voxtral-mini-tts-3-1'],
  });
  expect(send).toHaveBeenCalledWith(
    'https://api.mistral.ai/v1/models',
    expect.objectContaining({
      headers: { Authorization: 'Bearer ' + secret },
      redirect: 'error',
    }),
  );
  expect(
    await listVoxtralModels(store.stt, async () => new Response(null, { status: 403 })),
  ).toBeNull();
  expect(store.stt.view(month).usedSeconds).toBe(0);
  store.close();
});

it('retains the chosen models through restart and older settings updates and uses the dictation model', async () => {
  const file = database();
  const models = { ...defaultVoxtralModels, dictation: 'voxtral-mini-transcribe-3-1' };
  const store = openBotStore(file);
  store.stt.save({ ...settings, vocabulary: [], models }, month);
  store.close();
  const reopened = openBotStore(file);
  expect(
    reopened.stt.save({ provider: 'voxtral', limitCents: 2, vocabulary: [] }, month)?.models,
  ).toEqual(models);
  const send = vi.fn(async (_url: string, _init: RequestInit) =>
    Response.json({ text: 'Bonjour' }),
  );
  expect(await transcribeRemote(reopened.stt, 'voxtral', pcm, month, send)).toMatchObject({
    kind: 'ok',
  });
  expect((send.mock.calls[0]![1].body as FormData).get('model')).toBe(models.dictation);
  reopened.close();
});

it('reserves the final seconds before sending, persists through key changes and restarts, resets in UTC', async () => {
  const file = database();
  let store = openBotStore(file);
  const result = store.stt.save({ ...settings, vocabulary: [...settings.vocabulary] }, month);
  expect(JSON.stringify(result)).not.toContain(secret);
  const send = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ text: 'Fauve' }));
  const first = transcribeRemote(store.stt, 'voxtral', pcm, month, send);
  const other = transcribeRemote(store.stt, 'voxtral', Buffer.alloc(pcm.length + 2), month, send);
  expect(await other).toEqual({ kind: 'limit' });
  expect(await first).toEqual({ kind: 'ok', text: 'Fauve' });
  const [url, init] = send.mock.calls[0]!;
  expect(url).toBe('https://api.mistral.ai/v1/audio/transcriptions');
  expect(new Headers(init.headers).get('authorization')).toBe('Bearer ' + secret);
  expect(init.redirect).toBe('error');
  const form = init.body as FormData;
  expect(form.getAll('context_bias')).toEqual(settings.vocabulary);
  expect(form.get('model')).toBe('voxtral-small-transcribe-3-0');
  const audio = Buffer.from(await (form.get('file') as Blob).arrayBuffer());
  expect(audio.toString('ascii', 0, 4)).toBe('RIFF');
  expect(audio.readUInt32LE(24)).toBe(16000);
  expect(audio.subarray(44).equals(pcm)).toBe(true);
  store.close();
  expect(readFileSync(file).includes(secret)).toBe(false);
  store = openBotStore(file);
  expect(store.stt.view(month)).toMatchObject({ keySet: true, usedSeconds: 75 });
  expect(await transcribeRemote(store.stt, 'voxtral', pcm, month, send)).toMatchObject({
    kind: 'ok',
  });
  store.stt.save({ ...settings, vocabulary: [], apiKey: 'changed' }, month);
  expect(await transcribeRemote(store.stt, 'voxtral', Buffer.alloc(2), month, send)).toEqual({
    kind: 'limit',
  });
  expect(send).toHaveBeenCalledTimes(2);
  expect(store.stt.view('2027-01').usedSeconds).toBe(0);
  store.close();
});
it('keeps failed reservations, rejects invalid PCM, and never forwards a Studio key to Qwen', async () => {
  const store = openBotStore(database());
  store.stt.save({ ...settings, vocabulary: [] }, month);
  const send = vi.fn(
    async (_url: string, _init: RequestInit) => new Response(secret, { status: 401 }),
  );
  expect(await transcribeRemote(store.stt, 'voxtral', Buffer.alloc(1), month, send)).toEqual({
    kind: 'invalid',
  });
  expect(await transcribeRemote(store.stt, 'voxtral', Buffer.alloc(2), month, send)).toEqual({
    kind: 'credentials',
  });
  expect(store.stt.view(month).usedSeconds).toBe(1);
  store.stt.save({ provider: 'qwen', limitCents: 0, vocabulary: ['DPS'] }, month);
  await transcribeRemote(store.stt, 'qwen', Buffer.alloc(2), month, send);
  const [url, init] = send.mock.calls[1]!;
  expect(url).toBe('http://127.0.0.1:8765/v1/audio/transcriptions');
  expect(new Headers(init.headers).get('authorization') ?? '').not.toContain(secret);
  expect((init.body as FormData).get('prompt')).toBe('DPS');
  expect(store.stt.view(month).usedSeconds).toBe(1);
  expect(
    store.stt.save({ provider: 'parakeet', limitCents: 0, vocabulary: [], apiKey: null }, month)
      ?.keySet,
  ).toBe(false);
  store.close();
});

it('uses fresh, redacted chat memories only for opted-in live calls and respects sealed golems', async () => {
  const store = openBotStore(database());
  const now = '2026-12-10T18:00:00Z';
  const bot = store.createBot({ id: crypto.randomUUID(), name: 'Office', createdAt: now });
  const other = store.createBot({ id: crypto.randomUUID(), name: 'Other', createdAt: now });
  const profiles: string[] = [];
  const calls = liveCalls(
    store,
    () => new Date(now),
    () => crypto.randomUUID(),
    async (url, init) => {
      if (String(url).endsWith('/close')) return new Response(null, { status: 204 });
      const config = JSON.parse(String(init?.body));
      profiles.push(config.instructions);
      return Response.json({
        id: 'remote',
        participant_token: 'temporary',
        server_url: 'wss://rtc.example',
        created_at: now,
        expires_at: '2026-12-10T20:00:00Z',
      });
    },
  );
  const open = async (memory?: boolean) => {
    store.stt.save(
      {
        ...settings,
        vocabulary: [],
        live: {
          limitCents: 50,
          voice: 'fr_marie_neutral',
          concise: true,
          idleSeconds: 120,
          interruptions: true,
          memory,
        },
      },
      month,
    );
    const callId = crypto.randomUUID();
    const result = await calls.handle(bot, 'device', callId, { action: 'open' });
    expect(result.status).toBe(200);
    expect(JSON.stringify(result.body)).not.toMatch(/Nantes|Rennes|tram|vault-value/);
    await calls.handle(bot, 'device', callId, { action: 'end' });
    return profiles.at(-1)!;
  };
  try {
    store.saveGolemSecret(bot.id, 'TOKEN', 'vault-value', { hosts: [], computers: [] }, now);
    store.writeSharedMemory(
      'Le propriétaire habite à Nantes.\nCode vault-value\n' + 'x'.repeat(1200),
      now,
    );
    store.writeMemory(bot.id, 'Préfère le tram. Code vault-value', now);
    store.writeMemory(other.id, 'other-bot-only', now);
    expect(await open()).not.toMatch(/Nantes|tram|vault-value/);
    const first = await open(true);
    expect(first).toContain('Nantes');
    expect(first).toContain('Préfère le tram');
    expect(first).not.toMatch(/vault-value|other-bot-only/);
    store.writeSharedMemory('Le propriétaire habite à Rennes.', now);
    const next = await open(true);
    expect(next).toContain('Rennes');
    expect(next).not.toContain('Nantes');
    const ongoing = crypto.randomUUID();
    expect((await calls.handle(bot, 'device', ongoing, { action: 'open' })).status).toBe(200);
    const member = store.createMember({ id: crypto.randomUUID(), name: 'Guest', createdAt: now });
    store.updateMember(member.id, { golemIds: [bot.id] });
    expect(store.golemShared(bot.id)).toBe(true);
    expect(
      (
        await calls.handle(bot, 'device', ongoing, {
          action: 'record',
          role: 'assistant',
          text: 'Rennes',
          segmentId: 'late',
        })
      ).status,
    ).toBe(410);
    expect(store.listMessages(bot.id)).toEqual([]);
    const sealed = await open(true);
    expect(sealed).toContain('Préfère le tram');
    expect(sealed).not.toMatch(/Rennes|vault-value|other-bot-only/);
    expect(await open(false)).not.toContain('Préfère le tram');
  } finally {
    calls.close();
    store.close();
  }
});

it('scopes earlier voice remarks to the same call, golem and device before the current message', () => {
  const store = openBotStore(database());
  const createdAt = '2026-12-10T18:00:00Z';
  const { id: botId } = store.createBot({ id: crypto.randomUUID(), name: 'Office', createdAt });
  const other = store.createBot({ id: crypto.randomUUID(), name: 'Other', createdAt });
  const call = crypto.randomUUID();
  const phone = crypto.randomUUID();
  const say = (content: string, sourceDeviceId = phone, callId = call, id = botId) =>
    store.appendMessage(
      {
        id: crypto.randomUUID(),
        botId: id,
        role: 'user',
        spoken: true,
        sourceDeviceId,
        createdAt,
        screenshotId: null,
        content,
      },
      callId,
    );
  try {
    say('Hello');
    say('Weather tomorrow?');
    say('Another device', crypto.randomUUID());
    say('Another call', phone, crypto.randomUUID());
    say('Another golem', phone, call, other.id);
    const request = say('In my city.');
    say('Later');
    expect(store.priorVoiceQuestions(request.id)).toEqual(['Hello', 'Weather tomorrow?']);
  } finally {
    store.close();
  }
});

it('reveals completion only to the same device, worker and call, including failure without a reply', () => {
  const store = openBotStore(database());
  const createdAt = '2026-12-10T18:00:00Z';
  const { id } = store.createBot({ id: crypto.randomUUID(), name: 'Office', createdAt });
  const device = crypto.randomUUID();
  const call = crypto.randomUUID();
  try {
    for (const reply of [null, crypto.randomUUID()]) {
      const request = crypto.randomUUID();
      store.appendRequestMessage(
        {
          id: crypto.randomUUID(),
          botId: id,
          role: 'user',
          spoken: true,
          sourceDeviceId: device,
          createdAt,
          screenshotId: null,
          content: 'Classe les articles.',
        },
        request,
        call,
      );
      expect(store.voiceCompletion(id, device, call, request)).toBeUndefined();
      store.finishChatRequest(id, request, reply);
      expect(store.voiceCompletion(id, device, call, request)).toBe(reply);
      expect(store.voiceCompletion(id, 'other', call, request)).toBeUndefined();
      expect(store.voiceCompletion(id, device, 'other', request)).toBeUndefined();
      expect(store.voiceCompletion('other', device, call, request)).toBeUndefined();
    }
  } finally {
    store.close();
  }
});

it('renews only within the call budget and closes abandoned sessions without a client request', async () => {
  const file = database();
  const store = openBotStore(file);
  const clock = () => new Date();
  const now = '2026-12-10T18:00:00Z';
  const bot = store.createBot({ id: crypto.randomUUID(), name: 'Office', createdAt: now });
  const send = vi.fn(async (url: string) =>
    url.endsWith('close')
      ? new Response(null, { status: 204 })
      : Response.json({
          id: 'remote',
          participant_token: 'temporary',
          server_url: 'wss://rtc.example',
          created_at: now,
          expires_at: '2026-12-10T20:00:00Z',
        }),
  );
  const calls = liveCalls(store, clock, () => crypto.randomUUID(), send);
  const callId = crypto.randomUUID();
  const request = (action: 'open' | 'pulse') => calls.handle(bot, 'device', callId, { action });
  const save = (limitCents: number, idleSeconds = 120) =>
    store.stt.save(
      {
        ...settings,
        vocabulary: [],
        live: {
          limitCents,
          voice: 'fr_marie_neutral',
          concise: true,
          idleSeconds,
          interruptions: true,
        },
      },
      month,
    );
  vi.useFakeTimers();
  vi.setSystemTime(new Date(now));
  try {
    save(0);
    expect((await request('open')).status).toBe(429);
    expect(send).not.toHaveBeenCalled();
    save(8);
    expect((await request('open')).status).toBe(200);
    for (let i = 0; i < 5; i++) {
      await vi.advanceTimersByTimeAsync(20000);
      expect((await request('pulse')).status).toBe(200);
    }
    expect(store.stt.view(month).liveUsedCents).toBe(8);
    await calls.handle(bot, 'device', callId, {
      action: 'record',
      role: 'user',
      text: 'Hi',
      segmentId: 'one',
    });
    await vi.advanceTimersByTimeAsync(20000);
    expect((await request('pulse')).status).toBe(410);
    expect(send).toHaveBeenCalledTimes(2);
    save(16);
    await request('open');
    await vi.advanceTimersByTimeAsync(35000);
    expect((await request('pulse')).status).toBe(410);
    save(16, 30);
    await request('open');
    await vi.advanceTimersByTimeAsync(30000);
    expect((await request('pulse')).status).toBe(410);
    expect(send.mock.calls.filter(([url]) => url.endsWith('/close'))).toHaveLength(3);
  } finally {
    calls.close();
    vi.useRealTimers();
    store.close();
  }
  const reopened = openBotStore(file);
  expect(reopened.stt.view(month)).toMatchObject({ liveUsedCents: 16, usedSeconds: 0 });
  expect(reopened.stt.view('2027-01').liveUsedCents).toBe(0);
  reopened.close();
});
