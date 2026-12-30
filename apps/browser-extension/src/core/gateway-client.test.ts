import {
  encodeServerEvent,
  voiceMaxBytes,
  type ChatMessage,
  type ServerEvent,
} from '@fauve/shared';
import { describe, expect, it } from 'vitest';
import {
  applyChatEvent,
  emptyTranscript,
  endTurn,
  loadHistory,
  startTurn,
  type Transcript,
} from './chat-turn';
import { connectGateway, GatewayClient, GatewayError, readChatStream } from './gateway-client';
import type { FetchLike } from './pairing';
import { memoryStorage, readSession, writeSession, type GatewaySession } from './session-store';

const botId = '0b1c2d3e-4f50-4617-8829-3a4b5c6d7e8f';
const requestId = 'req-1';
const session: GatewaySession = {
  baseUrl: 'http://127.0.0.1:4937',
  token: 'f'.repeat(64),
  device: {
    id: '6f1c2a3b-4d5e-4f60-8a7b-8c9d0e1f2a3b',
    name: 'Chrome',
    platform: 'darwin',
    role: 'phone',
    createdAt: '2026-11-27T10:00:00.000Z',
    revokedAt: null,
    lastSeenAt: null,
  },
};

function row(id: number, role: 'user' | 'assistant', content: string): ChatMessage {
  return {
    id: `00000000-0000-4000-8000-${String(id).padStart(12, '0')}`,
    botId,
    role,
    content,
    createdAt: `2026-11-27T10:00:0${id}.000Z`,
    sourceDeviceId: null,
    screenshotId: null,
  };
}

const owner = row(1, 'user', 'Hello');
const first = row(2, 'assistant', 'Looking.');
const reply = row(3, 'assistant', 'Here it is.');

function sse(events: readonly ServerEvent[], extra = ''): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(
    events.map(encodeServerEvent).join(': keepalive\n\n') + extra,
  );
  let offset = 0;
  return new ReadableStream({
    pull(controller) {
      if (offset >= bytes.length) {
        controller.close();
        return;
      }
      controller.enqueue(bytes.slice(offset, offset + 17));
      offset += 17;
    },
  });
}

function replay(events: readonly ServerEvent[], from: Transcript): Transcript[] {
  const states: Transcript[] = [];
  let state = from;
  for (const event of events) {
    state = applyChatEvent(state, event);
    states.push(state);
  }
  return states;
}

describe('chat stream', () => {
  it('turns ack, status, delta, message, and done into the transcript', async () => {
    const events: ServerEvent[] = [
      { type: 'chat.ack', requestId, userMessage: owner },
      { type: 'chat.status', requestId, status: 'Reading the page' },
      { type: 'chat.delta', requestId, delta: 'Look' },
      { type: 'chat.delta', requestId, delta: 'ing.' },
      { type: 'chat.message', requestId, message: first },
      { type: 'chat.delta', requestId, delta: 'Here' },
      { type: 'chat.done', requestId, assistantMessage: reply },
    ];
    const calls: { url: string; init: RequestInit | undefined }[] = [];
    const fetchFn: FetchLike = async (url, init) => {
      calls.push({ url, init });
      return new Response(sse(events), { headers: { 'Content-Type': 'text/event-stream' } });
    };
    const client = new GatewayClient(session, fetchFn, () => undefined);
    let state = startTurn(emptyTranscript, requestId, 'Hello');
    expect(state.pending).toEqual({ requestId, content: 'Hello' });
    const seen: Transcript[] = [];
    await client.sendMessage(botId, 'Hello', requestId, new AbortController().signal, (event) => {
      state = applyChatEvent(state, event);
      seen.push(state);
    });

    expect(calls[0]?.url).toBe(`http://127.0.0.1:4937/v1/bots/${botId}/messages`);
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ content: 'Hello', requestId });
    expect(new Headers(calls[0]?.init?.headers).get('Authorization')).toBe(
      `Bearer ${session.token}`,
    );
    expect(seen[0]?.pending).toBeNull();
    expect(seen[0]?.messages).toEqual([owner]);
    expect(seen[1]?.status).toBe('Reading the page');
    expect(seen[3]?.draft).toBe('Looking.');
    expect(seen[4]?.draft).toBe('');
    expect(seen[5]?.draft).toBe('Here');
    expect(state).toMatchObject({ draft: '', streaming: false, status: null, error: null });
    expect(state.messages).toEqual([owner, first, reply]);
  });

  it('sends the device the message is sent from (ADR 0245)', async () => {
    const calls: { init: RequestInit | undefined }[] = [];
    const fetchFn: FetchLike = async (_url, init) => {
      calls.push({ init });
      return new Response(sse([]), { headers: { 'Content-Type': 'text/event-stream' } });
    };
    const client = new GatewayClient(session, fetchFn, () => undefined);
    const device = {
      kind: 'extension' as const,
      name: 'Fauve extension in Chrome on macOS',
      os: 'macOS',
      computerId: null,
    };
    await client.sendMessage(
      botId,
      'Hello',
      requestId,
      new AbortController().signal,
      () => undefined,
      undefined,
      device,
    );
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
      content: 'Hello',
      requestId,
      device,
    });
  });

  it('keeps the stored rows and shows the message on chat.error', () => {
    const states = replay(
      [
        { type: 'chat.ack', requestId, userMessage: owner },
        { type: 'chat.delta', requestId, delta: 'Half a rep' },
        { type: 'chat.error', requestId, message: 'The agent failed' },
      ],
      startTurn(loadHistory(emptyTranscript, []), requestId, 'Hello'),
    );
    expect(states.at(-1)).toMatchObject({
      messages: [owner],
      draft: '',
      streaming: false,
      error: 'The agent failed',
    });
  });

  it('shows an approval and clears it when the turn ends', () => {
    const approval = {
      id: '11111111-2222-4333-8444-555555555555',
      botId,
      action: 'browser_navigate',
      riskLevel: 'medium' as const,
      argsSummary: 'Host: example.com',
      status: 'pending' as const,
      createdAt: '2026-11-27T10:00:00.000Z',
      expiresAt: '2026-11-27T10:05:00.000Z',
      decidedAt: null,
    };
    const states = replay(
      [
        { type: 'approval.required', requestId, approval },
        { type: 'chat.done', requestId, assistantMessage: reply },
      ],
      startTurn(emptyTranscript, requestId, 'Go'),
    );
    expect(states[0]?.approval).toEqual(approval);
    expect(states[1]?.approval).toBeNull();
  });

  it('clears the approval immediately on approval.settled before chat.done', () => {
    const approval = {
      id: '11111111-2222-4333-8444-555555555555',
      botId,
      action: 'browser_navigate',
      riskLevel: 'medium' as const,
      argsSummary: 'Host: example.com',
      status: 'pending' as const,
      createdAt: '2026-11-27T10:00:00.000Z',
      expiresAt: '2026-11-27T10:05:00.000Z',
      decidedAt: null,
    };
    const states = replay(
      [
        { type: 'approval.required', requestId, approval },
        {
          type: 'approval.settled',
          requestId,
          approvalId: '22222222-3333-4444-8555-666666666666',
          botId,
          status: 'approved',
          decidedAt: '2026-11-27T10:00:10.000Z',
        },
        {
          type: 'approval.settled',
          requestId,
          approvalId: approval.id,
          botId,
          status: 'approved',
          decidedAt: '2026-11-27T10:00:12.000Z',
        },
        { type: 'chat.delta', requestId, delta: 'Done.' },
      ],
      startTurn(emptyTranscript, requestId, 'Go'),
    );
    expect(states[0]?.approval).toEqual(approval);
    expect(states[1]?.approval).toEqual(approval);
    expect(states[2]?.approval).toBeNull();
    expect(states[3]?.approval).toBeNull();
  });

  it('drops the unsent row after a stop before the ack, and keeps it after', () => {
    const before = endTurn(startTurn(emptyTranscript, requestId, 'Hello'), null);
    expect(before).toMatchObject({ streaming: false, pending: { content: 'Hello' } });
    const acked = applyChatEvent(startTurn(emptyTranscript, requestId, 'Hello'), {
      type: 'chat.ack',
      requestId,
      userMessage: owner,
    });
    expect(endTurn(acked, null)).toMatchObject({ pending: null, messages: [owner] });
  });

  it('reads the last frame even without a closing blank line', async () => {
    const events: ServerEvent[] = [];
    await readChatStream(
      sse([], `data: ${JSON.stringify({ type: 'chat.done', requestId, assistantMessage: reply })}`),
      (event) => events.push(event),
    );
    expect(events.map((event) => event.type)).toEqual(['chat.done']);
  });

  it('gives up on a stream that stays silent', async () => {
    const silent = new ReadableStream<Uint8Array>({ pull: () => new Promise(() => undefined) });
    await expect(readChatStream(silent, () => undefined, 20)).rejects.toMatchObject({
      code: 'stream_idle',
    });
  });
});

describe('gateway client', () => {
  it('forgets the token on a 401 and tells the panel', async () => {
    const storage = memoryStorage();
    await writeSession(storage, session);
    await storage.set({ selectedBotId: botId });
    expect(await readSession(storage)).toEqual(session);
    const fetchFn: FetchLike = async () =>
      new Response(JSON.stringify({ error: { code: 'unauthorized', message: 'No' } }), {
        status: 401,
      });
    let rejection: Promise<void> | undefined;
    const forgotten = new Promise<void>((resolve) => {
      const client = connectGateway(session, fetchFn, storage, resolve);
      rejection = expect(client.listBots()).rejects.toMatchObject({ status: 401 });
    });
    await forgotten;
    await rejection;
    expect(await readSession(storage)).toBeNull();
    expect(storage.data.size).toBe(0);
  });

  it('parses golems with parseBot and skips a broken one', async () => {
    const bot = { id: botId, name: 'Scout', createdAt: '2026-11-27T10:00:00.000Z' };
    const fetchFn: FetchLike = async () =>
      new Response(JSON.stringify({ bots: [bot, { id: 'nope' }] }), { status: 200 });
    const bots = await new GatewayClient(session, fetchFn, () => undefined).listBots();
    expect(bots.map((entry) => [entry.name, entry.description])).toEqual([['Scout', null]]);
  });

  it('reads the history and refuses a broken one', async () => {
    let body: unknown = { messages: [owner, reply] };
    const fetchFn: FetchLike = async () => new Response(JSON.stringify(body), { status: 200 });
    const client = new GatewayClient(session, fetchFn, () => undefined);
    expect(await client.listMessages(botId)).toEqual([owner, reply]);
    body = { messages: 'no' };
    await expect(client.listMessages(botId)).rejects.toBeInstanceOf(GatewayError);
  });

  it('sends raw PCM and maps the voice errors', async () => {
    const calls: RequestInit[] = [];
    let status = 200;
    let body: unknown = { text: 'hello there' };
    const fetchFn: FetchLike = async (_url, init) => {
      calls.push(init ?? {});
      return new Response(JSON.stringify(body), { status });
    };
    const client = new GatewayClient(session, fetchFn, () => undefined);
    expect(await client.transcribe(new Uint8Array(4))).toBe('hello there');
    expect(new Headers(calls[0]?.headers).get('Content-Type')).toBe('application/octet-stream');
    expect(calls[0]?.body).toBeInstanceOf(Uint8Array);
    status = 409;
    body = { error: { code: 'voice_not_ready', message: 'Not ready' } };
    await expect(client.transcribe(new Uint8Array(4))).rejects.toMatchObject({
      code: 'voice_not_ready',
    });
    await expect(client.transcribe(new Uint8Array(voiceMaxBytes + 2))).rejects.toMatchObject({
      code: 'invalid_audio',
    });
    expect(calls).toHaveLength(2);
  });
});

describe('golem browser commands on the tab stream (ADR 0242)', () => {
  const golem = {
    type: 'golem.command',
    id: '00000000-0000-4000-8000-000000000009',
    botId,
    botName: 'Scout',
    command: { kind: 'open', url: 'https://example.com/' },
  };

  async function open(onGolem?: (event: unknown) => void) {
    const urls: string[] = [];
    const answers: { url: string; body: unknown }[] = [];
    const fetchFn: FetchLike = async (input, init) => {
      const url = String(input);
      if (init?.method === 'POST') {
        answers.push({ url, body: JSON.parse(String(init.body)) });
        return new Response(null, { status: 204 });
      }
      urls.push(url);
      return new Response(`: open\n\ndata: ${JSON.stringify(golem)}\n\n`, { status: 200 });
    };
    const client = new GatewayClient(session, fetchFn, () => undefined);
    const commands: unknown[] = [];
    await client.openTabStream(
      new AbortController().signal,
      (event) => commands.push(event),
      () => undefined,
      () => undefined,
      onGolem,
    );
    return { client, urls, answers, commands };
  }

  it('asks for golem commands only when the panel runs them', async () => {
    const golems: unknown[] = [];
    const withGolems = await open((event) => golems.push(event));
    expect(withGolems.urls).toEqual(['http://127.0.0.1:4937/v1/tabs/stream?golems=1']);
    expect(golems).toEqual([golem]);
    expect(withGolems.commands).toEqual([]);
    const without = await open();
    expect(without.urls).toEqual(['http://127.0.0.1:4937/v1/tabs/stream']);
  });

  it('answers a golem command on its own route', async () => {
    const { client, answers } = await open(() => undefined);
    const page = { url: 'https://example.com/', title: 'Example', text: 'Hi' };
    await client.answerGolemCommand(golem.id, { ok: true, page });
    expect(answers).toEqual([
      { url: `http://127.0.0.1:4937/v1/tabs/golem-commands/${golem.id}`, body: { ok: true, page } },
    ]);
  });
});
