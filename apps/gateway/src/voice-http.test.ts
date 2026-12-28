import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultVoxtralModels, voiceMaxBytes, type VoiceStatus } from '@fauve/shared';
import { EchoModelProvider, type ModelTurn, type ModelProvider } from './echo-provider.js';
import { createGatewayServer } from './server.js';
import { openBotStore } from './store.js';
import type { Kokoro } from './kokoro.js';
import type { Voice, VoiceOutcome } from './voice.js';

const offLoopback = { 'x-forwarded-for': '100.64.0.8' };
const ready: VoiceStatus = { state: 'ready', progress: null, message: null };

let cleanup: (() => Promise<void>) | undefined;
afterEach(async () => {
  await cleanup?.();
  cleanup = undefined;
});

function fakeVoice(outcome: VoiceOutcome = { kind: 'ok', text: 'Hello there.' }): Voice {
  return {
    status: () => ready,
    warm: vi.fn(),
    install: vi.fn((): VoiceStatus => ({ state: 'installing', progress: 0, message: null })),
    transcribe: vi.fn(async () => outcome),
  };
}

async function start(
  voice?: Voice,
  provider: ModelProvider = new EchoModelProvider(),
  kokoro?: Kokoro,
): Promise<{ baseUrl: string; logs: string[]; store: ReturnType<typeof openBotStore> }> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-voice-http-'));
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  const logs: string[] = [];
  const server: Server = createGatewayServer({
    store,
    attachmentsRoot: path.join(dir, 'attachments'),
    provider,
    log: (line) => logs.push(line),
    corsOrigin: '*',
    ids: () => crypto.randomUUID(),
    clock: () => new Date(),
    rateLimitMax: 100,
    rateLimitWindowMs: 10_000,
    bodyLimitBytes: 64 * 1024,
    ...(kokoro ? { kokoro } : {}),
    ...(voice === undefined ? {} : { voice }),
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('no port');
  }
  cleanup = async () => {
    await new Promise((resolve) => server.close(resolve));
    store.close();
    await rm(dir, { recursive: true, force: true });
  };
  return { baseUrl: `http://127.0.0.1:${address.port}`, logs, store };
}

function send(baseUrl: string, body: Uint8Array): Promise<Response> {
  return fetch(`${baseUrl}/v1/voice/transcribe`, {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream' },
    body,
  });
}

describe('voice dictation over HTTP', () => {
  it('only lets the owner configure speech and never sends unmarked or over-budget audio', async () => {
    const voice = fakeVoice();
    const { baseUrl, logs } = await start(voice);
    const url = baseUrl + '/v1/voice/settings';
    const draft = { provider: 'voxtral', limitCents: 0, vocabulary: ['Fauve'] };
    const save = (data: unknown) => fetch(url, { method: 'PUT', body: JSON.stringify(data) });
    expect((await fetch(url, { headers: offLoopback })).status).toBe(401);
    expect(
      (await fetch(url, { method: 'PUT', headers: { origin: 'https://example.org' }, body: '{}' }))
        .status,
    ).toBe(403);
    const catalogUrl = baseUrl + '/v1/voice/models';
    expect((await fetch(catalogUrl, { headers: { origin: 'https://other.example' } })).status).toBe(
      403,
    );
    expect((await fetch(catalogUrl)).status).toBe(503);
    expect((await save(draft)).status).toBe(400);
    expect(
      (
        await save({
          ...draft,
          apiKey: 'example',
          models: { ...defaultVoxtralModels, speech: defaultVoxtralModels.realtime },
        })
      ).status,
    ).toBe(400);
    expect((await save({ ...draft, limitCents: -1 })).status).toBe(400);
    const key = 'server-only-example';
    const result = await save({ ...draft, apiKey: key });
    expect(await result.json()).toMatchObject({ ...draft, keySet: true });
    expect(await (await fetch(url)).text()).not.toContain(key);
    expect(
      await (await fetch(baseUrl + '/v1/voice/warm', { method: 'POST' })).json(),
    ).toMatchObject({ provider: 'voxtral' });
    expect(voice.warm).not.toHaveBeenCalled();
    expect((await send(baseUrl, new Uint8Array(2))).status).toBe(409);
    for (const origin of ['https://outside.example', 'chrome-extension://' + 'a'.repeat(32)]) {
      const denied = await fetch(baseUrl + '/v1/voice/transcribe?provider=voxtral', {
        method: 'POST',
        headers: { origin },
        body: 'hi',
      });
      expect(denied.status).toBe(403);
    }
    const blocked = await fetch(baseUrl + '/v1/voice/transcribe?provider=voxtral', {
      method: 'POST',
      body: new Uint8Array(2),
    });
    expect(blocked.status).toBe(429);
    expect(await blocked.json()).toMatchObject({ error: { code: 'voice_limit' } });
    expect(logs.join('')).not.toContain(key);
    expect(voice.transcribe).not.toHaveBeenCalled();
    expect(await (await save({ ...draft, provider: 'qwen', apiKey: null })).json()).toMatchObject({
      keySet: false,
    });
    expect(await (await fetch(baseUrl + '/v1/voice')).json()).toMatchObject({ provider: 'qwen' });
  });

  it('warms a model only for a connected caller', async () => {
    const voice = fakeVoice();
    const { baseUrl } = await start(voice);
    const url = baseUrl + '/v1/voice/warm';
    expect((await fetch(url, { method: 'POST', headers: offLoopback })).status).toBe(401);
    expect(voice.warm).not.toHaveBeenCalled();
    expect(await (await fetch(url, { method: 'POST' })).json()).toEqual(ready);
    expect(voice.warm).toHaveBeenCalledTimes(1);
    expect(voice.install).not.toHaveBeenCalled();
  });

  it('says how the speech model stands', async () => {
    const { baseUrl } = await start(fakeVoice());
    const response = await fetch(`${baseUrl}/v1/voice`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(ready);
  });

  it('is unsupported on a gateway started without the speech model', async () => {
    const { baseUrl } = await start();
    const unsupported = { state: 'unsupported', progress: null, message: null };
    expect(await (await fetch(`${baseUrl}/v1/voice`)).json()).toEqual(unsupported);
    const install = await fetch(`${baseUrl}/v1/voice/install`, { method: 'POST' });
    expect(await install.json()).toEqual(unsupported);
    expect((await send(baseUrl, new Uint8Array(4))).status).toBe(409);
  });

  it('starts the install without waiting for it, and logs who asked', async () => {
    const voice = fakeVoice();
    const { baseUrl, logs } = await start(voice);
    const response = await fetch(`${baseUrl}/v1/voice/install`, { method: 'POST' });
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ state: 'installing', progress: 0, message: null });
    expect(voice.install).toHaveBeenCalledTimes(1);
    expect(logs.some((line) => line.startsWith('voice: model install asked by device '))).toBe(
      true,
    );
  });

  it('writes the words of a recording', async () => {
    const voice = fakeVoice();
    const { baseUrl } = await start(voice);
    const response = await send(baseUrl, new Uint8Array([1, 0, 2, 0]));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ text: 'Hello there.' });
    expect(voice.transcribe).toHaveBeenCalledWith(Buffer.from([1, 0, 2, 0]));
  });

  it('takes a full two minutes, well past the limit of a JSON body', async () => {
    const voice = fakeVoice();
    const { baseUrl } = await start(voice);
    const response = await send(baseUrl, new Uint8Array(voiceMaxBytes));
    expect(response.status).toBe(200);
    expect(vi.mocked(voice.transcribe).mock.calls[0]?.[0].length).toBe(voiceMaxBytes);
  });

  it('refuses a longer recording before the model hears it', async () => {
    const voice = fakeVoice();
    const { baseUrl } = await start(voice);
    const response = await send(baseUrl, new Uint8Array(voiceMaxBytes + 2));
    expect(response.status).toBe(413);
    expect(voice.transcribe).not.toHaveBeenCalled();
  });

  it.each([
    ['not_ready', 409, 'voice_not_ready'],
    ['invalid', 400, 'invalid_audio'],
    ['busy', 429, 'voice_busy'],
    ['failed', 500, 'voice_failed'],
  ] as const)('answers a %s recording with %i', async (kind, status, code) => {
    const { baseUrl } = await start(fakeVoice({ kind }));
    const response = await send(baseUrl, new Uint8Array(4));
    expect(response.status).toBe(status);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe(code);
  });

  it('needs a token off the host itself', async () => {
    const voice = fakeVoice();
    const { baseUrl } = await start(voice);
    const status = await fetch(`${baseUrl}/v1/voice`, { headers: offLoopback });
    const install = await fetch(`${baseUrl}/v1/voice/install`, {
      method: 'POST',
      headers: offLoopback,
    });
    const transcribe = await fetch(`${baseUrl}/v1/voice/transcribe`, {
      method: 'POST',
      headers: offLoopback,
      body: new Uint8Array(4),
    });
    expect([status.status, install.status, transcribe.status]).toEqual([401, 401, 401]);
    expect(voice.install).not.toHaveBeenCalled();
    expect(voice.transcribe).not.toHaveBeenCalled();
  });
});

describe('voice companion', () => {
  it.each([
    "Dans ma liste de courses, rajoute sirop d'érable et rajoute aussi beurre de cacahuète.",
    "Je rajoute sirop d'érable et beurre de cacahuète dans ma liste de courses.",
  ])('classifies and saves a spoken batch once for %s', async (content) => {
    const seen: ModelTurn[] = [];
    const { baseUrl, store } = await start(undefined, {
      id: 'acp',
      async *complete(turn) {
        seen.push(turn);
        yield 'Unexpected model call';
      },
    });
    const inspect = vi.fn(async () => ({ p0: 'Épicerie' as const, p1: 'Épicerie' as const }));
    store.shopping.setClassifier(inspect);
    const post = (path: string, body: unknown) =>
      fetch(baseUrl + '/v1/bots' + path, { method: 'POST', body: JSON.stringify(body) });
    const { id } = await (await post('', { name: 'Chef des Golems' })).json();
    store.updateBot(id, { orchestration: true });
    const callId = crypto.randomUUID();
    expect((await post('/' + id + '/companion', { callId, content })).status).toBe(204);
    expect(store.listMessages(id)).toEqual([]);
    const requestId = crypto.randomUUID();
    for (let i = 0; i < 2; i++) {
      const answer = await post('/' + id + '/messages', {
        content,
        requestId,
        voiceCall: true,
        voiceWorker: true,
        voiceCallId: callId,
      });
      expect(await answer.text()).toContain('C’est fait, j’ai ajouté 2 articles à ta liste.');
    }
    expect(inspect).toHaveBeenCalledTimes(1);
    expect(inspect).toHaveBeenCalledWith(
      { request: content, current: [], add: { p0: "sirop d'érable", p1: 'beurre de cacahuète' } },
      expect.any(AbortSignal),
    );
    expect(seen).toEqual([]);
    expect(store.listMessages(id)).toMatchObject([
      { spoken: true, content },
      { role: 'assistant', shoppingListId: 'default' },
    ]);
    expect(store.shopping.read()).toMatchObject({
      revision: 1,
      items: [{ label: "sirop d'érable" }, { label: 'beurre de cacahuète' }],
    });
  });

  it('keeps local searches and journey times out of the tool-free conversation', async () => {
    const seen: ModelTurn[] = [];
    const { baseUrl, store } = await start(undefined, {
      id: 'acp',
      async *complete(turn) {
        seen.push(turn);
        yield turn.companion ? 'Dix minutes.' : 'Je ne peux pas confirmer la durée.';
      },
    });
    const post = (path: string, body: unknown) =>
      fetch(baseUrl + '/v1/bots' + path, { method: 'POST', body: JSON.stringify(body) });
    const { id } = await (await post('', { name: 'Sorties' })).json();
    const callId = crypto.randomUUID();
    const route = (content: string, external = false) =>
      post('/' + id + '/companion', { callId, content, external });
    const request = 'Quel marché de Noël est proche de chez moi ?';
    for (const question of [
      request,
      'Et près d’Hayange ?',
      'Combien de temps en voiture entre Xousse et Hayange ?',
      'How far is that?',
    ]) {
      expect((await route(question)).status).toBe(204);
    }
    store.saveGolemSecret(
      id,
      'PRIVATE_PLACE',
      'private-place',
      { hosts: [], computers: [] },
      new Date().toISOString(),
    );
    expect((await route('Près de private-place ?', true)).status).toBe(503);
    const shared = (content: string) =>
      post('/' + id + '/companion', { callId, content, external: true, shared: true });
    expect((await shared('Regarde ceci.')).status).toBe(204);
    expect((await shared('Regarde private-place.')).status).toBe(403);
    expect(seen).toHaveLength(0);
    expect(store.listMessages(id)).toEqual([]);
    const answer = await post('/' + id + '/messages', {
      content: request,
      voiceCall: true,
      voiceWorker: true,
      voiceCallId: callId,
    });
    expect(await answer.text()).toContain('Je ne peux pas confirmer la durée.');
    expect(seen).toHaveLength(1);
    expect(seen[0]?.turnContext).toContain('route between the actual endpoints');
    expect(seen[0]?.turnContext).toContain('omit estimates');
    expect(seen[0]?.voiceCall).toBeUndefined();
  });

  it('lets the caller continue talking while a worker is blocked and saves only work', async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let started!: () => void;
    const ready = new Promise<void>((resolve) => {
      started = resolve;
    });
    const seen: ModelTurn[] = [];
    const answer = vi.fn();
    const provider: ModelProvider = {
      id: 'acp',
      async *complete(turn) {
        seen.push(turn);
        if (turn.companion === 'prepare') return;
        if (!turn.companion) {
          started();
          await held;
          yield 'Je vérifie les tests.';
          yield { kind: 'status', text: 'Running tests' };
          yield 'Les tests passent.';
          return;
        }
        if (turn.messages.at(-1)?.content === 'Lance les tests.') {
          yield '[[WO';
          yield 'RK]]';
          return;
        }
        yield { kind: 'permission', toolKind: 'execute', summary: 'No tools', answer };
        yield 'Rome.';
      },
    };
    const { baseUrl, store } = await start(undefined, provider);
    store.writeSettings({ preferredName: 'Sam' });
    const post = (path: string, body: unknown) =>
      fetch(baseUrl + '/v1/bots' + path, { method: 'POST', body: JSON.stringify(body) });
    const { id } = await (await post('', { name: 'Ada' })).json();
    const callId = crypto.randomUUID();
    const path = '/' + id + '/companion';
    const work = 'Lance les tests.';
    expect((await post(path, { callId: 'bad', prepare: true })).status).toBe(400);
    expect(await (await post(path, { callId, prepare: true })).json()).toEqual({ active: true });
    const route = await post(path, { callId, content: work });
    expect(route.status).toBe(204);
    const result = post('/' + id + '/messages', {
      content: work,
      voiceCallId: callId,
      voiceCall: true,
      voiceWorker: true,
    }).then((res) => res.text());
    try {
      await ready;
      const reply = await post(path, { callId, content: 'Capitale italienne ?' });
      expect(await reply.text()).toContain('Rome.');
      expect(seen[3]?.instructions).toContain('"Sam"');
      expect(seen[3]?.context).toContain('"working":true');
      expect(seen[3]?.context).toContain('"workInThisCall":["Lance les tests."]');
      expect(seen[3]?.warmKey).toBe(seen[0]?.warmKey);
      expect(seen[3]?.warmKey).not.toBe(seen[2]?.warmKey);
      expect(seen[2]?.voiceCall).toBeUndefined();
      expect(seen[3]?.mcpServers).toBeUndefined();
      expect(answer).toHaveBeenCalledWith('reject');
    } finally {
      release();
    }
    const stream = await result;
    expect(stream).toContain('Je vérifie les tests.');
    expect(stream).toContain('Les tests passent.');
    const saved = await (await fetch(baseUrl + '/v1/bots/' + id + '/messages')).json();
    expect(saved.messages).toMatchObject([
      { content: work, spoken: true },
      { content: 'Les tests passent.' },
    ]);
    expect(await (await post(path, { callId, end: true })).json()).toEqual({ active: false });
  });

  it('never promotes malformed routing output or an empty response to a task', async () => {
    const { baseUrl } = await start(undefined, {
      id: 'acp',
      async *complete(turn) {
        if (turn.messages[0]?.content === 'Bad') yield '[[WORK]] invented command';
      },
    });
    const { id } = await (
      await fetch(baseUrl + '/v1/bots', { method: 'POST', body: JSON.stringify({ name: 'Test' }) })
    ).json();
    const url = baseUrl + '/v1/bots/' + id + '/companion';
    for (const content of ['Bad', 'Empty']) {
      const response = await fetch(url, {
        method: 'POST',
        body: JSON.stringify({ callId: crypto.randomUUID(), content }),
      });
      expect(response.status).toBe(503);
    }
    expect(await (await fetch(baseUrl + '/v1/bots/' + id + '/messages')).json()).toEqual({
      messages: [],
    });
  });
});

describe('spoken replies', () => {
  const speech = { engine: 'kokoro', voice: 'ff_siwis', rate: 1 };
  const synthesize = vi.fn<Kokoro['synthesize']>(async () => ({
    kind: 'ok',
    value: Buffer.from([1, 2]),
  }));
  const kokoro: Kokoro = {
    status: () => ready,
    install: vi.fn(() => ready),
    warm: vi.fn(),
    synthesize,
  };
  it('uses the saved server voice on the next call and skips model warm-up for system voices', async () => {
    const { baseUrl } = await start(fakeVoice(), undefined, kokoro);
    const warm = async () => (await fetch(baseUrl + '/v1/voice/warm', { method: 'POST' })).json();
    expect(await warm()).toEqual({ ...ready, speech, synthesis: ready });
    const save = (value: unknown) =>
      fetch(baseUrl + '/v1/settings', { method: 'PATCH', body: JSON.stringify({ speech: value }) });
    expect((await save({ ...speech, voice: 'Thomas' })).status).toBe(400);
    expect((await save({ ...speech, rate: 2 })).status).toBe(400);
    const system = { engine: 'system', voice: 'Thomas', rate: 0.85 };
    expect((await save(system)).ok).toBe(true);
    expect(await warm()).toMatchObject({ speech: system });
    expect(kokoro.warm).toHaveBeenCalledTimes(1);
  });

  it('authorizes downloads, validates previews, and returns uncached PCM without logging text', async () => {
    const { baseUrl, logs } = await start(fakeVoice(), undefined, kokoro);
    const url = baseUrl + '/v1/voice/';
    const audio = { ...speech, text: 'Une phrase confidentielle.' };
    const request = (body: unknown, headers = {}) =>
      fetch(url + 'synthesize', { method: 'POST', headers, body: JSON.stringify(body) });
    expect(
      (await fetch(url + 'kokoro/install', { method: 'POST', headers: offLoopback })).status,
    ).toBe(401);
    expect(kokoro.install).not.toHaveBeenCalled();
    expect(await (await fetch(url + 'kokoro/install', { method: 'POST' })).json()).toEqual(ready);
    expect(await (await fetch(url + 'kokoro')).json()).toEqual(ready);
    expect((await request(audio, offLoopback)).status).toBe(401);
    for (const bad of [
      { text: '' },
      { text: 'a'.repeat(201) },
      { voice: 'unknown' },
      { rate: 0 },
      { engine: 'system' },
    ]) {
      expect((await request({ ...audio, ...bad })).status).toBe(400);
    }
    expect(synthesize).not.toHaveBeenCalled();
    const res = await request(audio);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(new Uint8Array([1, 2]));
    expect(synthesize).toHaveBeenCalledWith(audio, expect.any(AbortSignal));
    expect(logs.join('')).not.toContain(audio.text);
    synthesize.mockResolvedValueOnce({ kind: 'busy' });
    expect((await request(audio)).status).toBe(429);
  });
});

describe('Mistral live calls', () => {
  const api = 'https://api.mistral.ai/v1/';
  function mockMistral() {
    const upstream = vi.fn(async (url: string, init: RequestInit) => {
      expect(init.redirect).toBe('error');
      expect(new Headers(init.headers).get('authorization')).toBe('Bearer only-on-server');
      if (url === api + 'audio/sessions')
        return Response.json({
          id: 'remote',
          participant_token: 'short-lived',
          server_url: 'wss://rtc.example',
          created_at: '2026-12-17T01:00:00Z',
          expires_at: '2026-12-17T02:00:00Z',
          secret: 'never-return',
        });
      if (url === api + 'chat/completions')
        return Response.json({
          choices: [{ message: { content: 'Le train part à huit heures.' } }],
        });
      if (url === api + 'audio/speech')
        return Response.json({ audio_data: Buffer.from('RIFF audio').toString('base64') });
      if (url === api + 'audio/sessions/remote/close') return new Response(null, { status: 204 });
      throw new Error('unexpected');
    });
    vi.stubGlobal('fetch', upstream);
    return upstream;
  }

  it('checks one redacted exchange per turn, with the original profile, without granting the reviewer a tool', async () => {
    const upstream = mockMistral();
    const { baseUrl, store, logs } = await start().finally(() => vi.unstubAllGlobals());
    const post = (path: string, data: unknown) =>
      fetch(baseUrl + '/v1/' + path, { method: 'POST', body: JSON.stringify(data) });
    const { id } = await (await post('bots', { name: 'Reviewer' })).json();
    const channel = await (await post('channels', { title: 'Documents', bearerId: id })).json();
    const callId = crypto.randomUUID();
    const send = (command: unknown) =>
      post('bots/' + id + '/live-voice', {
        callId,
        channel: { id: channel.id, shareContext: true },
        command,
      });
    const now = new Date().toISOString();
    store.writeMemory(id, 'personal note', now);
    store.writeSharedMemory('personal memory', now);
    store.saveGolemSecret(id, 'SECRET', 'confidential-value', { hosts: [], computers: [] }, now);
    store.stt.save(
      {
        provider: 'voxtral',
        apiKey: 'only-on-server',
        vocabulary: [],
        limitCents: 0,
        live: {
          limitCents: 6,
          voice: 'fr_marie_neutral',
          concise: true,
          idleSeconds: 120,
          interruptions: true,
          memory: true,
        },
      },
      now.slice(0, 7),
    );
    expect((await send({ action: 'open' })).status).toBe(200);
    const instructions = JSON.parse(String(upstream.mock.calls[0]![1].body)).instructions;
    expect(
      (
        await send({
          action: 'record',
          segmentId: 'previous',
          role: 'assistant',
          text: 'Il reste deux fiches.',
        })
      ).status,
    ).toBe(200);
    const review = {
      action: 'review',
      segmentId: 'next',
      text: 'Les deux, confidential-value.',
      reply: 'Entendu, confidential-value.',
      checkedStatus: false,
    };
    expect((await send({ ...review, workerId: id })).status).toBe(400);
    upstream.mockResolvedValueOnce(Response.json({ choices: [{ message: { content: 'work' } }] }));
    expect(await (await send(review)).json()).toEqual({ decision: 'work' });
    const [url, options] = upstream.mock.calls[1]!;
    expect(url).toBe(api + 'chat/completions');
    const body = JSON.parse(String(options.body));
    expect(body.tools).toBeUndefined();
    expect(body.messages[0].content).toContain('An admission of ignorance is not a refusal');
    const exchange = body.messages[1].content;
    expect(exchange).toContain(JSON.stringify(instructions));
    expect(exchange).toContain('Il reste deux fiches.');
    expect(exchange).toContain('Les deux');
    expect(exchange).toContain('Entendu');
    expect(exchange).not.toMatch(/confidential-value|personal note|personal memory/);
    expect((await send(review)).status).toBe(409);
    expect((await send({ ...review, segmentId: 'bad' })).status).toBe(503);
    expect((await send({ ...review, segmentId: 'over-limit' })).status).toBe(429);
    expect(upstream).toHaveBeenCalledTimes(3);
    expect(await (await send({ action: 'pulse' })).json()).toMatchObject({
      reserved: 6,
      pending: 0,
      jobs: [],
    });
    expect(store.getChannel(channel.id)?.messages).toHaveLength(0);
    expect(logs.join('')).not.toMatch(/confidential-value|personal note|Entendu|Les deux/);
    expect((await send({ action: 'end' })).status).toBe(200);
    expect((await send(review)).status).toBe(410);
  });

  it('redacts a bounded callback history and ignores the previous connection closing late', async () => {
    const upstream = mockMistral();
    const { baseUrl, store, logs } = await start().finally(() => vi.unstubAllGlobals());
    const post = (path: string, data: unknown) =>
      fetch(baseUrl + '/v1/' + path, { method: 'POST', body: JSON.stringify(data) });
    const { id } = await (await post('bots', { name: 'Scout' })).json();
    const callId = crypto.randomUUID();
    const send = (command: unknown, attempt?: string) =>
      post('bots/' + id + '/live-voice', { callId, attempt, command });
    const now = new Date().toISOString();
    store.saveGolemSecret(id, 'SECRET', 'confidential-value', { hosts: [], computers: [] }, now);
    store.stt.save(
      {
        provider: 'voxtral',
        apiKey: 'only-on-server',
        vocabulary: [],
        limitCents: 0,
        live: {
          limitCents: 20,
          voice: 'fr_marie_neutral',
          concise: true,
          idleSeconds: 120,
          interruptions: true,
        },
      },
      now.slice(0, 7),
    );
    expect((await send({ action: 'open' })).status).toBe(200);
    const attempt = crypto.randomUUID();
    const user = { role: 'user', text: 'Pour Lyon confidential-value' };
    expect((await send({ action: 'open', interrupted: Array(9).fill(user) }, attempt)).status).toBe(
      400,
    );
    expect(
      (
        await send(
          {
            action: 'open',
            interrupted: [user, { role: 'assistant', text: 'Le prochain départ' }],
          },
          attempt,
        )
      ).status,
    ).toBe(200);
    const instructions = JSON.parse(String(upstream.mock.calls.at(-1)![1].body)).instructions;
    expect(instructions).toContain('Pour Lyon');
    expect(instructions).toContain('Le prochain départ');
    expect(instructions).not.toContain('confidential-value');
    expect((await send({ action: 'end' })).status).toBe(410);
    expect((await send({ action: 'pulse' }, attempt)).status).toBe(200);
    expect((await send({ action: 'end' }, attempt)).status).toBe(200);
    expect(store.listMessages(id)).toHaveLength(0);
    expect(logs.join('')).not.toContain('Pour Lyon');
  });

  it('synthesizes only fixed acknowledgements for accepted segments and budgets once per voice and language', async () => {
    const upstream = mockMistral();
    const { baseUrl, store } = await start().finally(() => vi.unstubAllGlobals());
    const post = (path: string, data: unknown) =>
      fetch(baseUrl + '/v1/' + path, { method: 'POST', body: JSON.stringify(data) });
    const { id } = await (await post('bots', { name: 'Recherche' })).json();
    const callId = crypto.randomUUID();
    const send = (command: unknown) => post('bots/' + id + '/live-voice', { callId, command });
    const month = new Date().toISOString().slice(0, 7);
    store.stt.save(
      {
        provider: 'voxtral',
        apiKey: 'only-on-server',
        vocabulary: [],
        limitCents: 0,
        live: {
          limitCents: 6,
          voice: 'fr_marie_neutral',
          concise: true,
          idleSeconds: 120,
          interruptions: true,
        },
      },
      month,
    );
    expect((await send({ action: 'open' })).status).toBe(200);
    const notice = { action: 'notice', segmentId: 'a', language: 'fr' };
    const work = {
      action: 'work',
      segmentId: 'a',
      workerId: id,
      text: 'Qui est Camille Exemple ?',
    };
    expect((await send(notice)).status).toBe(409);
    expect((await send(work)).status).toBe(200);
    expect((await send({ ...notice, text: 'arbitrary' })).status).toBe(400);
    const first = await (await send(notice)).json();
    expect(first).toMatchObject({ text: 'Je vérifie ça pour toi.', audio: expect.any(String) });
    expect((await send(notice)).status).toBe(409);
    expect((await send({ ...work, segmentId: 'b' })).status).toBe(200);
    expect(await (await send({ ...notice, segmentId: 'b' })).json()).toEqual(first);
    expect(upstream).toHaveBeenCalledTimes(2);
    expect(upstream.mock.calls[1]![0]).toBe(api + 'audio/speech');
    expect(JSON.parse(String(upstream.mock.calls[1]![1].body))).toMatchObject({
      input: first.text,
      voice_id: 'fr_marie_neutral',
    });
    expect(store.stt.view(month).liveUsedCents).toBe(5);
    expect((await send({ ...work, segmentId: 'c' })).status).toBe(200);
    expect((await send({ ...notice, segmentId: 'c', language: 'en' })).status).toBe(429);
    expect((await send({ action: 'end' })).status).toBe(200);
  });

  it('keeps a spoken search correction separate from a start notice and charges only once', async () => {
    const upstream = mockMistral();
    const { baseUrl, store } = await start().finally(() => vi.unstubAllGlobals());
    const post = (path: string, data: unknown) =>
      fetch(baseUrl + '/v1/' + path, { method: 'POST', body: JSON.stringify(data) });
    const { id } = await (await post('bots', { name: 'Recherche' })).json();
    const callId = crypto.randomUUID();
    const send = (command: unknown) => post('bots/' + id + '/live-voice', { callId, command });
    const month = new Date().toISOString().slice(0, 7);
    store.stt.save(
      {
        provider: 'voxtral',
        apiKey: 'only-on-server',
        vocabulary: [],
        limitCents: 0,
        live: {
          limitCents: 7,
          voice: 'fr_marie_neutral',
          concise: true,
          idleSeconds: 120,
          interruptions: true,
        },
      },
      month,
    );
    expect((await send({ action: 'open' })).status).toBe(200);
    const notice = { action: 'notice', segmentId: 'a', language: 'fr' };
    const correction = { ...notice, unsent: true };
    expect((await send(correction)).status).toBe(409);
    for (const segmentId of ['a', 'b']) {
      expect(
        (
          await send({
            action: 'record',
            role: 'assistant',
            segmentId,
            text: 'Je lance une recherche.',
          })
        ).status,
      ).toBe(200);
      expect((await send({ ...notice, segmentId })).status).toBe(409);
      const response = await send({ ...correction, segmentId });
      expect(await response.json()).toMatchObject({
        text: 'Aucune recherche lancée. Peux-tu préciser ta demande ?',
        audio: expect.any(String),
      });
      expect((await send({ ...correction, segmentId })).status).toBe(409);
    }
    expect(
      (await send({ action: 'work', segmentId: 'a', workerId: id, text: 'Cherche le train.' }))
        .status,
    ).toBe(200);
    expect(await (await send(notice)).json()).toMatchObject({ text: 'Je vérifie ça pour toi.' });
    expect(upstream).toHaveBeenCalledTimes(3);
    expect(store.stt.view(month).liveUsedCents).toBe(6);
    await send({ action: 'end' });
  });

  it('pins the owner call, delegates the original utterance and briefs only its actual saved result', async () => {
    const upstream = mockMistral();
    const turns: ModelTurn[] = [];
    const { baseUrl, store, logs } = await start(undefined, {
      id: 'acp',
      async *complete(turn) {
        turns.push(turn);
        yield 'Départ à huit heures.';
      },
    }).finally(() => vi.unstubAllGlobals());
    const post = (path: string, data: unknown, headers?: Record<string, string>) =>
      fetch(baseUrl + '/v1/' + path, { method: 'POST', headers, body: JSON.stringify(data) });
    const { id } = await (await post('bots', { name: 'Sorties' })).json();
    store.writeSettings({ preferredName: 'Sam' });
    const workerId = (await (await post('bots', { name: 'Voyages' })).json()).id;
    const callId = crypto.randomUUID();
    const path = 'bots/' + id + '/live-voice';
    const command = (command: unknown) => post(path, { callId, command });
    const open = { action: 'open' };
    expect((await command(open)).status).toBe(409);
    const month = new Date().toISOString().slice(0, 7);
    store.stt.save(
      {
        provider: 'voxtral',
        apiKey: 'only-on-server',
        vocabulary: ['SNCF'],
        models: defaultVoxtralModels,
        limitCents: 0,
        live: {
          limitCents: 6,
          voice: 'fr_marie_neutral',
          concise: true,
          idleSeconds: 120,
          interruptions: true,
        },
      },
      month,
    );
    expect(await (await post('voice/warm', {})).json()).toMatchObject({
      live: true,
      provider: 'voxtral',
    });
    expect((await post(path, { callId, command: open }, offLoopback)).status).toBe(401);
    expect(
      (await post(path, { callId, command: open }, { origin: 'https://other.example' })).status,
    ).toBe(403);
    expect((await command({ ...open, tools: [] })).status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
    const response = await command(open);
    expect(response.headers.get('cache-control')).toContain('no-store');
    const session = await response.json();
    expect(session).toMatchObject({ id: 'remote', participant_token: 'short-lived' });
    expect(JSON.stringify(session)).not.toMatch(/never-return|only-on-server/);
    const config = JSON.parse(String(upstream.mock.calls[0]![1].body));
    expect(config.stt).toMatchObject({
      model: 'voxtral-mini-transcribe-realtime-3-1',
      context_bias: ['SNCF'],
      target_streaming_delay_ms: 480,
      turn_detection: { min_silence_ms: 850 },
    });
    expect(config.tts).toEqual({ model: 'voxtral-mini-tts-3-1', voice_id: 'fr_marie_neutral' });
    expect(config.turn.allow_interruptions).toBe(true);
    expect(config.instructions).toContain('call submit_work BEFORE answering');
    expect(config.instructions).toContain('je lance une recherche');
    expect(config.instructions).toContain('For queued');
    expect(config.instructions).toContain('Elle est en attente de quoi');
    expect(config.instructions).not.toMatch(/Je transmets ta demande|Ta demande est en attente/);
    expect(config.instructions).toContain('"Sam"');
    expect(config.tools.map((item: { function: { name: string } }) => item.function.name)).toEqual([
      'submit_work',
      'work_status',
    ]);
    expect((await command(open)).status).toBe(409);
    expect((await post(path, { callId: crypto.randomUUID(), command: open })).status).toBe(429);
    expect(
      (await post(path, { callId: crypto.randomUUID(), command: { action: 'pulse' } })).status,
    ).toBe(410);
    const row = { action: 'record', role: 'user', segmentId: 'one', text: 'Quel temps demain ?' };
    expect(await (await command(row)).json()).toMatchObject({
      recorded: true,
    });
    expect((await command(row)).status).toBe(409);
    store.saveGolemSecret(
      id,
      'PRIVATE',
      'private-value',
      { hosts: [], computers: [] },
      new Date().toISOString(),
    );
    const work = { action: 'work', segmentId: 'two', workerId, text: 'Horaires de train' };
    expect((await command({ ...work, text: 'private-value' })).status).toBe(403);
    expect(await (await command(work)).json()).toEqual({ accepted: true });
    expect((await command(work)).status).toBe(409);
    const requestId = crypto.randomUUID();
    const done = await post('bots/' + workerId + '/messages', {
      requestId,
      voiceCallId: callId,
      voiceCall: true,
      voiceWorker: true,
      content: work.text,
    });
    expect(await done.text()).toContain('chat.done');
    expect(turns.at(-1)?.turnContext).not.toContain(row.text);
    const watch = [
      { workerId, requestId },
      { workerId: id, requestId },
    ];
    const completion = await (await command({ action: 'pulse', watch })).json();
    expect(completion.completed).toEqual([
      { requestId, replyId: store.getChatRequest(workerId, requestId)?.replyId },
    ]);
    expect(JSON.stringify(completion)).not.toContain('Départ');
    store.writeSharedMemory('Le propriétaire habite à Nantes.', new Date().toISOString());
    const clarification = 'Dans ma ville.';
    expect(
      (await command({ action: 'work', segmentId: 'three', workerId: id, text: clarification }))
        .status,
    ).toBe(200);
    const followUp = await post('bots/' + id + '/messages', {
      requestId: crypto.randomUUID(),
      voiceCallId: callId,
      voiceCall: true,
      voiceWorker: true,
      content: clarification,
    });
    expect(await followUp.text()).toContain('chat.done');
    const turn = turns.at(-1)!;
    expect(turn.context).toContain('Nantes');
    expect(turn.turnContext).toContain(row.text);
    expect(turn.messages.at(-1)?.content).toContain(clarification);
    expect(
      store
        .listMessages(id)
        ?.filter((message) => message.role === 'user')
        .map((message) => message.content),
    ).toEqual([clarification]);
    const brief = { action: 'brief', workerId, requestId };
    expect((await command({ ...brief, requestId: 'another' })).status).toBe(409);
    const result = await command(brief);
    expect(await result.json()).toMatchObject({ text: 'Le train part à huit heures.' });
    expect(JSON.parse(String(upstream.mock.calls[2]![1].body))).toMatchObject({
      input: 'Le train part à huit heures.',
      model: 'voxtral-mini-tts-3-1',
    });
    expect((await command(brief)).status).toBe(409);
    for (let i = 0; i < 10; i++) {
      expect(
        (
          await command({
            action: 'record',
            role: 'user',
            segmentId: 'aside-' + i,
            text: 'Aside ' + i,
          })
        ).status,
      ).toBe(200);
    }
    upstream.mockResolvedValueOnce(Response.json({ choices: [{ message: { content: 'work' } }] }));
    const followUpCheck = await command({
      action: 'review',
      segmentId: 'four',
      checkedStatus: true,
      text: 'Et combien coûte le billet ?',
      reply: 'Je vérifie.',
    });
    expect(await followUpCheck.json()).toEqual({ decision: 'work' });
    const check = JSON.parse(String(upstream.mock.calls.at(-1)![1].body));
    expect(check.messages[1].content).toContain(
      '"role":"brief","text":"Le train part à huit heures."',
    );
    expect(check.messages[1].content).toContain(clarification);
    expect(check.messages[1].content).toContain('Aside 9');
    expect(check.messages[1].content).not.toContain('Aside 0');
    expect(check.messages[1].content).toContain('"checkedStatus":true');
    expect(check.messages[1].content).not.toContain('Départ à huit heures.');
    expect(await (await command({ action: 'pulse' })).json()).toEqual({ reserved: 6 });
    expect((await command({ action: 'end' })).status).toBe(200);
    expect(upstream.mock.calls.at(-1)?.[0]).toBe(api + 'audio/sessions/remote/close');
    expect(store.stt.view(month)).toMatchObject({ usedSeconds: 0, liveUsedCents: 6 });
    expect(logs.join('')).not.toMatch(/only-on-server|short-lived/);
  });

  it('keeps ongoing conversation and queued work in the channel, briefing only completed turns', async () => {
    const upstream = mockMistral();
    const turns: string[] = [];
    const contexts: (string | undefined)[] = [];
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { baseUrl, store } = await start(undefined, {
      id: 'acp',
      async *complete(turn) {
        turns.push(turn.messages.at(-1)?.content ?? '');
        contexts.push(turn.turnContext);
        if (turns.length === 1) await held;
        yield turns.length === 1 ? 'Le train part à huit heures.' : 'Le musée ouvre à neuf heures.';
      },
    }).finally(() => vi.unstubAllGlobals());
    const post = (path: string, data: unknown) =>
      fetch(baseUrl + '/v1/' + path, { method: 'POST', body: JSON.stringify(data) });
    const { id } = await (await post('bots', { name: 'Atlas' })).json();
    const other = await (await post('bots', { name: 'Other' })).json();
    const channel = await (await post('channels', { title: 'Le voyage', bearerId: id })).json();
    const callId = crypto.randomUUID();
    const path = 'bots/' + id + '/live-voice';
    const send = (command: unknown) =>
      post(path, { callId, channel: { id: channel.id, shareContext: true }, command });
    const pulse = async () => (await send({ action: 'pulse' })).json();
    const now = new Date().toISOString();
    store.writeSharedMemory('private-town', now);
    store.writeMemory(id, 'private-note', now);
    store.appendMessage({
      id: crypto.randomUUID(),
      botId: id,
      role: 'user',
      content: 'private-chat',
      createdAt: now,
      screenshotId: null,
      sourceDeviceId: null,
    });
    store.stt.save(
      {
        provider: 'voxtral',
        apiKey: 'only-on-server',
        vocabulary: [],
        limitCents: 0,
        live: {
          limitCents: 20,
          voice: 'fr_marie_neutral',
          concise: true,
          idleSeconds: 120,
          interruptions: true,
          memory: true,
          relaxed: true,
        },
      },
      now.slice(0, 7),
    );
    expect(
      (
        await post('bots/' + other.id + '/live-voice', {
          callId,
          channel: { id: channel.id, shareContext: true },
          command: { action: 'open' },
        })
      ).status,
    ).toBe(409);
    expect(
      (await post(path, { callId, channel: { id: channel.id }, command: { action: 'open' } }))
        .status,
    ).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
    expect((await send({ action: 'open' })).status).toBe(200);
    const config = JSON.parse(String(upstream.mock.calls[0]![1].body));
    expect(config.stt.model).toBe('voxtral-mini-transcribe-realtime-3-0');
    expect(config.tts.model).toBe('voxtral-mini-tts-3-0');
    expect(config.instructions).toContain('Le voyage');
    expect(config.instructions).not.toMatch(/private-town|private-note|private-chat/);
    expect(config.stt).toMatchObject({
      target_streaming_delay_ms: 480,
      turn_detection: { min_silence_ms: 1100 },
    });
    const first = { action: 'work', workerId: id, segmentId: 'one', text: 'Vérifie les trains.' };
    try {
      expect((await post(path, { callId, command: first })).status).toBe(410);
      expect((await send({ ...first, workerId: other.id })).status).toBe(403);
      expect(await (await send(first)).json()).toMatchObject({
        accepted: true,
        job: { segmentId: 'one', state: 'running', rowId: expect.any(String) },
      });
      expect(
        (
          await send({
            action: 'review',
            segmentId: 'one',
            text: first.text,
            reply: 'Entendu.',
            checkedStatus: false,
          })
        ).status,
      ).toBe(409);
      expect((await send(first)).status).toBe(409);
      await vi.waitFor(() => expect(turns).toHaveLength(1));
      for (const [role, text] of [
        ['user', 'On en discute ?'],
        ['assistant', 'Bien sûr.'],
      ])
        expect((await send({ action: 'record', role, text, segmentId: 'talk' })).status).toBe(200);
      const share = (command: unknown) =>
        post(path + '?files=1', {
          callId,
          channel: { id: channel.id, shareContext: true },
          command,
          attachments: [{ name: 'plan.txt', mimeType: 'text/plain', dataBase64: 'YQ==' }],
        });
      expect((await share({ action: 'pulse' })).status).toBe(400);
      const second = { ...first, segmentId: 'two', text: 'Vérifie le musée.' };
      expect((await share(second)).status).toBe(200);
      expect((await share(second)).status).toBe(409);
      expect(
        store.getChannel(channel.id)?.messages.find((m) => m.text === second.text)?.attachments,
      ).toMatchObject([{ name: 'plan.txt' }]);
      expect((await send({ ...first, segmentId: 'three', text: 'Et ses tarifs.' })).status).toBe(
        200,
      );
      expect(await pulse()).toMatchObject({
        pending: 3,
        ready: [],
        jobs: [
          { segmentId: 'one', state: 'running' },
          { segmentId: 'two', state: 'queued' },
          { segmentId: 'three', state: 'queued' },
        ],
      });
      expect(turns).toHaveLength(1);
    } finally {
      release();
    }
    await vi.waitFor(async () => expect(await pulse()).toMatchObject({ pending: 0, failed: 0 }));
    const { ready, jobs } = await pulse();
    expect(jobs).toEqual([
      { segmentId: 'one', state: 'done', rowId: ready[0] },
      { segmentId: 'two', state: 'done', rowId: ready[1] },
      { segmentId: 'three', state: 'done', rowId: ready[1] },
    ]);
    expect(ready).toHaveLength(2);
    expect(turns).toHaveLength(2);
    expect(turns[1]).toContain('Vérifie le musée.');
    expect(turns[1]).toContain('The owner attached the file "plan.txt"');
    expect(turns[1]).toContain('Et ses tarifs.');
    expect(contexts[1]).toContain('On en discute ?');
    expect(turns[1]).not.toContain('On en discute ?');
    const history = store.getChannel(channel.id)?.messages.map((m) => m.text);
    expect(history).not.toContain('Bien sûr.');
    expect(history).not.toContain('On en discute ?');
    expect(
      store
        .getChannel(channel.id)
        ?.messages.slice(-2)
        .map((m) => m.text),
    ).toEqual(['Le train part à huit heures.', 'Le musée ouvre à neuf heures.']);
    expect(
      store
        .listMessages(id)
        ?.filter((m) => m.role === 'user' && m.origin !== 'routine')
        .map((m) => m.content),
    ).toEqual(['private-chat']);
    const brief = (requestId: string) => send({ action: 'brief', workerId: id, requestId });
    expect((await brief('unrelated')).status).toBe(409);
    expect((await brief(ready[1])).status).toBe(200);
    expect(String(upstream.mock.calls[1]![1].body)).toContain('Le musée ouvre');
    expect((await brief(ready[1])).status).toBe(409);
    expect(await pulse()).toMatchObject({ ready: [ready[0]] });
    const another = crypto.randomUUID();
    const reload = (command: unknown) =>
      post(path, { callId: another, channel: { id: channel.id, shareContext: true }, command });
    expect((await reload({ action: 'open' })).status).toBe(200);
    expect(String(upstream.mock.calls[3]![1].body)).toContain('Vérifie le musée.');
    expect((await reload({ action: 'brief', workerId: id, requestId: ready[0] })).status).toBe(409);
    expect((await reload({ action: 'end' })).status).toBe(200);
    store.archiveChannel(channel.id, now);
    expect((await brief(ready[0])).status).toBe(410);
    const direct = (command: unknown) => post(path, { callId, command });
    expect((await direct({ action: 'open' })).status).toBe(200);
    const directConfig = JSON.parse(String(upstream.mock.calls.at(-1)![1].body));
    expect(directConfig.instructions).not.toContain('the bearer of the shared channel');
    expect((await direct({ action: 'end' })).status).toBe(200);
  });
});
