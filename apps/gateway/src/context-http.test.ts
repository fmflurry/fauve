import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseBotStreamEvent, type BotContext, type BotStreamEvent } from '@fauve/shared';
import { BotTurns } from './bot-turns.js';
import { automaticCompactionMs, idleCompactions, onCompacting } from './context-http.js';
import { compactionRunning, holdCompaction } from './context-compaction.js';
import type { ModelChunk, ModelProvider, ModelTurn } from './echo-provider.js';
import { createGatewayServer } from './server.js';
import { openBotStore, type BotStore } from './store.js';

const botId = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';

let servers: Server[] = [];
let streams: AbortController[] = [];

afterEach(async () => {
  for (const stream of streams) {
    stream.abort();
  }
  streams = [];
  await Promise.all(
    servers.map((server) => new Promise((resolve) => server.close(() => resolve(null)))),
  );
  servers = [];
});

function scripted(usedTokens: number, windowTokens: number | null = null) {
  const summarizer: ModelTurn[] = [];
  const chat: ModelTurn[] = [];
  const provider: ModelProvider = {
    id: 'acp',
    async *complete(turn: ModelTurn): AsyncIterable<ModelChunk> {
      if (turn.instructions !== undefined) {
        summarizer.push(turn);
        yield '## Goals\nShip the gauge.';
        return;
      }
      chat.push(turn);
      turn.agentSession?.save(`session-${chat.length}`, {
        inputTokens: usedTokens,
        windowTokens,
      });
      yield `Answer ${chat.length}.`;
    },
  };
  return { provider, summarizer, chat };
}

async function start(
  provider: ModelProvider,
  rows = 0,
): Promise<{ baseUrl: string; store: BotStore }> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-context-http-'));
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  store.createBot({ id: botId, name: 'Chef des Golems', createdAt: '2026-11-08T11:00:00.000Z' });
  for (let index = 0; index < rows; index += 1) {
    store.appendMessage({
      id: crypto.randomUUID(),
      botId,
      role: index % 2 === 0 ? 'user' : 'assistant',
      content: `row ${index}`,
      createdAt: new Date(Date.UTC(2026, 10, 8, 11) + index * 1_000).toISOString(),
      sourceDeviceId: null,
      screenshotId: null,
    });
  }
  const server = createGatewayServer({
    store,
    provider,
    corsOrigin: 'http://localhost:4200',
    ids: () => crypto.randomUUID(),
    clock: () => new Date(),
    rateLimitMax: 100,
    rateLimitWindowMs: 10_000,
    bodyLimitBytes: 64 * 1024,
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('no port');
  }
  return { baseUrl: `http://127.0.0.1:${address.port}`, store };
}

async function listen(
  baseUrl: string,
): Promise<{ until(match: (context: BotContext) => boolean): Promise<BotContext> }> {
  const controller = new AbortController();
  streams.push(controller);
  const response = await fetch(`${baseUrl}/v1/events`, { signal: controller.signal });
  const reader = response.body?.getReader();
  const decoder = new TextDecoder();
  const received: BotStreamEvent[] = [];
  let buffer = '';
  return {
    async until(match) {
      for (;;) {
        const found = received.find(
          (event) => event.type === 'bot.context' && event.botId === botId && match(event.context),
        );
        if (found?.type === 'bot.context') {
          return found.context;
        }
        const chunk = await reader?.read();
        if (chunk === undefined || chunk.done) {
          throw new Error('the stream ended');
        }
        buffer += decoder.decode(chunk.value, { stream: true });
        const events = buffer.split('\n\n');
        buffer = events.pop() ?? '';
        for (const event of events) {
          const data = event
            .split('\n')
            .filter((line) => line.startsWith('data:'))
            .map((line) => line.slice('data:'.length).trim())
            .join('');
          const parsed = data.length > 0 ? parseBotStreamEvent(JSON.parse(data)) : null;
          if (parsed?.success === true) {
            received.push(parsed.data);
          }
        }
      }
    },
  };
}

async function send(baseUrl: string, content: string): Promise<void> {
  const response = await fetch(`${baseUrl}/v1/bots/${botId}/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ content, requestId: crypto.randomUUID() }),
  });
  await response.text();
}

async function context(baseUrl: string): Promise<{ status: number; body: unknown }> {
  const response = await fetch(`${baseUrl}/v1/bots/${botId}/context`);
  return { status: response.status, body: await response.json() };
}

const compact = (baseUrl: string): Promise<Response> =>
  fetch(`${baseUrl}/v1/bots/${botId}/context/compact`, { method: 'POST' });

describe('GET /v1/bots/:id/context', () => {
  it('answers an empty gauge for a golem with no session, and 404 for an unknown one', async () => {
    const { baseUrl } = await start(scripted(1_000).provider);
    expect(await context(baseUrl)).toEqual({
      status: 200,
      body: {
        usedTokens: null,
        budgetTokens: 50_000,
        windowTokens: null,
        threshold: 80,
        autoCompact: true,
        compacting: false,
        lastCompactedAt: null,
        lastError: null,
        canCompact: true,
      },
    });
    const unknown = await fetch(`${baseUrl}/v1/bots/${crypto.randomUUID()}/context`);
    expect(unknown.status).toBe(404);
  });

  it('shows the size a turn stored, the window the agent reported, and tells the stream', async () => {
    const { baseUrl } = await start(scripted(12_000, 32_000).provider);
    const feed = await listen(baseUrl);
    await send(baseUrl, 'hello');
    const told = await feed.until((gauge) => gauge.usedTokens === 12_000);
    expect(told).toMatchObject({ budgetTokens: 32_000, windowTokens: 32_000, threshold: 80 });
    expect((await context(baseUrl)).body).toMatchObject({
      usedTokens: 12_000,
      budgetTokens: 32_000,
      windowTokens: 32_000,
    });
  });
});

describe('automatic compaction after a reply', () => {
  it('compacts in the background once a reply reached the threshold', async () => {
    const { provider, summarizer } = scripted(46_000);
    const { baseUrl, store } = await start(provider, 60);
    const feed = await listen(baseUrl);
    await send(baseUrl, 'one more');
    await feed.until((gauge) => gauge.compacting);
    const done = await feed.until((gauge) => !gauge.compacting && gauge.lastCompactedAt !== null);
    expect(summarizer).toHaveLength(1);
    expect(done.usedTokens).toBeNull();
    expect(store.readContext(botId).summary).toBe('## Goals\nShip the gauge.');
    expect(store.getAgentSession(botId, null)).toBeNull();
    expect(store.listMessages(botId)).toHaveLength(62);
  });

  it('lets a new message preempt an unfinished summary, even if the provider ignores abort', async () => {
    const { provider, chat } = scripted(46_000);
    let finish!: () => void;
    const delayed = new Promise<void>((resolve) => {
      finish = resolve;
    });
    let signal: AbortSignal | undefined;
    const { baseUrl, store } = await start(
      {
        id: 'acp',
        async *complete(turn) {
          if (!turn.instructions) {
            yield* provider.complete(turn);
            return;
          }
          signal = turn.signal;
          await delayed;
          yield 'Stale notes.';
        },
      },
      60,
    );
    const feed = await listen(baseUrl);
    await send(baseUrl, 'first');
    await feed.until((gauge) => gauge.compacting);
    expect(signal?.aborted).toBe(false);
    await send(baseUrl, 'second');
    expect(signal?.aborted).toBe(true);
    expect(chat[1]?.agentSession?.id).toBe('session-1');
    store.updateBot(botId, { contextAutoCompact: false });
    finish();
    await new Promise((resolve) => setImmediate(resolve));
    expect(store.getAgentSession(botId, null)?.id).toBe('session-2');
    expect(store.readContext(botId)).toMatchObject({ summary: null, failures: 0 });
  });

  it('bounds idle work without marking the golem busy or discarding a live session', async () => {
    const { store } = await start(scripted(46_000).provider, 30);
    store.saveAgentSession(botId, null, 0, {
      id: 'still-here',
      seenSeq: 29,
      replySeq: 30,
      usedTokens: 46_000,
    });
    let signal: AbortSignal | undefined;
    const turns = new BotTurns();
    const idle = idleCompactions(turns, () => ({
      store,
      clock: () => new Date(),
      ids: () => crypto.randomUUID(),
      provider: {
        id: 'acp',
        async *complete(turn) {
          signal = turn.signal;
          await new Promise<void>((resolve) =>
            turn.signal?.addEventListener('abort', () => resolve()),
          );
          yield 'Too late.';
        },
      },
    }));
    vi.useFakeTimers();
    try {
      idle.schedule(botId);
      await vi.advanceTimersByTimeAsync(500);
      expect(turns.has(botId)).toBe(false);
      expect(compactionRunning(botId)).toBe(true);
      await vi.advanceTimersByTimeAsync(automaticCompactionMs);
      expect(signal?.aborted).toBe(true);
      expect(compactionRunning(botId)).toBe(false);
      expect(store.getAgentSession(botId, null)?.id).toBe('still-here');
      expect(store.readContext(botId)).toMatchObject({ summary: null, failures: 1 });
      signal = undefined;
      idle.schedule(botId);
      const leave = turns.join(botId, new AbortController());
      await vi.advanceTimersByTimeAsync(500);
      expect(signal).toBeUndefined();
      leave();
    } finally {
      idle.close();
      vi.useRealTimers();
    }
  });

  it('leaves short tool-heavy conversations alone without flashing the compacting gauge', async () => {
    const { provider, summarizer } = scripted(46_000);
    const { baseUrl, store } = await start(provider, 4);
    const changed = vi.fn();
    const off = onCompacting(changed);
    try {
      await send(baseUrl, 'one more');
      await new Promise((resolve) => setTimeout(resolve, 350));
      expect(changed).not.toHaveBeenCalled();
      expect(summarizer).toHaveLength(0);
      expect(store.getAgentSession(botId, null)?.usedTokens).toBe(46_000);
    } finally {
      off();
    }
  });

  it('leaves a session under the threshold alone', async () => {
    const { provider, summarizer } = scripted(20_000);
    const { baseUrl, store } = await start(provider, 60);
    await send(baseUrl, 'one more');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(summarizer).toHaveLength(0);
    expect(store.getAgentSession(botId, null)?.usedTokens).toBe(20_000);
  });
});

describe('POST /v1/bots/:id/context/compact', () => {
  it('compacts below the threshold on request and answers 202', async () => {
    const { provider, summarizer } = scripted(8_000);
    const { baseUrl, store } = await start(provider, 60);
    await send(baseUrl, 'hello');
    const feed = await listen(baseUrl);
    const started = await compact(baseUrl);
    expect(started.status).toBe(202);
    expect(await started.json()).toMatchObject({ compacting: true, usedTokens: 8_000 });
    await feed.until((gauge) => !gauge.compacting && gauge.lastCompactedAt !== null);
    expect(summarizer).toHaveLength(1);
    expect(store.readContext(botId).summary).toBe('## Goals\nShip the gauge.');
  });

  it('lifts the ineffective guard, so a stopped golem compacts on its own again', async () => {
    const { provider } = scripted(8_000);
    const { baseUrl, store } = await start(provider, 60);
    await send(baseUrl, 'hello');
    store.writeContext(botId, { ...store.readContext(botId), ineffective: 2 });
    expect((await context(baseUrl)).body).toMatchObject({
      lastError: expect.stringContaining('freed no room') as unknown,
    });
    const feed = await listen(baseUrl);
    expect((await compact(baseUrl)).status).toBe(202);
    await feed.until((gauge) => !gauge.compacting && gauge.lastCompactedAt !== null);
    expect(store.readContext(botId)).toMatchObject({ ineffective: 0, beforeTokens: 8_000 });
  });

  it('refuses while a compaction runs, with nothing to fold, or for an unknown golem', async () => {
    const { baseUrl } = await start(scripted(8_000).provider, 60);
    const release = holdCompaction(botId, new AbortController());
    const busy = await compact(baseUrl);
    expect(busy.status).toBe(409);
    expect(await busy.json()).toMatchObject({ error: { code: 'golem_busy' } });
    release?.();

    const few = await start(scripted(8_000).provider, 4);
    const nothing = await compact(few.baseUrl);
    expect(nothing.status).toBe(409);
    expect(await nothing.json()).toMatchObject({ error: { code: 'nothing_to_compact' } });

    const unknown = await fetch(`${baseUrl}/v1/bots/${crypto.randomUUID()}/context/compact`, {
      method: 'POST',
    });
    expect(unknown.status).toBe(404);
  });
});

describe('the context settings of a golem', () => {
  const patch = (baseUrl: string, body: unknown): Promise<Response> =>
    fetch(`${baseUrl}/v1/bots/${botId}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  it('saves a threshold from 50 to 95 and the switch, and refuses anything else', async () => {
    const { baseUrl } = await start(scripted(1_000).provider);
    const saved = await patch(baseUrl, { contextCompactAt: 60, contextAutoCompact: false });
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({ contextCompactAt: 60, contextAutoCompact: false });
    expect((await context(baseUrl)).body).toMatchObject({ threshold: 60, autoCompact: false });
    const reset = await patch(baseUrl, { contextCompactAt: null, contextAutoCompact: true });
    expect(await reset.json()).toMatchObject({ contextCompactAt: null, contextAutoCompact: true });
    for (const body of [
      { contextCompactAt: 49 },
      { contextCompactAt: 96 },
      { contextCompactAt: 72.5 },
      { contextCompactAt: '80' },
      { contextAutoCompact: 'off' },
    ]) {
      expect((await patch(baseUrl, body)).status, JSON.stringify(body)).toBe(400);
    }
  });

  it('takes the settings on a new golem', async () => {
    const { baseUrl } = await start(scripted(1_000).provider);
    const created = await fetch(`${baseUrl}/v1/bots`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Scout', contextCompactAt: 90, contextAutoCompact: false }),
    });
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({ contextCompactAt: 90, contextAutoCompact: false });
  });
});
