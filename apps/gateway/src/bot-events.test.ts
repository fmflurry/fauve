import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { parseBotStreamEvent, type BotStreamEvent } from '@fauve/shared';
import { EchoModelProvider, type ModelProvider } from './echo-provider.js';
import { createGatewayServer } from './server.js';
import { openBotStore, type BotStore } from './store.js';

const botId = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';
const otherId = '7a2d2f4b-8c3e-4d9f-8b21-22c3d4e5f607';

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

async function start(
  provider: ModelProvider = new EchoModelProvider(),
): Promise<{ baseUrl: string; store: BotStore }> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-events-'));
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  store.createBot({ id: botId, name: 'Nimbus', createdAt: '2026-11-08T11:00:00.000Z' });
  store.createBot({ id: otherId, name: 'Atlas', createdAt: '2026-11-08T11:00:00.000Z' });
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

type Feed = {
  readonly response: Response;
  changed(count: number): Promise<string[]>;
  until(match: (event: BotStreamEvent) => boolean): Promise<BotStreamEvent[]>;
};

async function listen(baseUrl: string): Promise<Feed> {
  const controller = new AbortController();
  streams.push(controller);
  const response = await fetch(`${baseUrl}/v1/events`, { signal: controller.signal });
  const received: BotStreamEvent[] = [];
  const reader = response.body?.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const readMore = async (): Promise<void> => {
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
      if (data.length > 0) {
        const parsed = parseBotStreamEvent(JSON.parse(data));
        if (parsed.success) {
          received.push(parsed.data);
        }
      }
    }
  };
  return {
    response,
    async changed(count) {
      const named = (): string[] =>
        received.flatMap((event) => (event.type === 'bot.changed' ? [event.botId] : []));
      while (named().length < count) {
        await readMore();
      }
      return named();
    },
    async until(match) {
      while (!received.some(match)) {
        await readMore();
      }
      return [...received];
    },
  };
}

describe('GET /v1/events', () => {
  it('names the golem a message was sent to from another client', async () => {
    const { baseUrl } = await start();
    const feed = await listen(baseUrl);
    expect(feed.response.status).toBe(200);
    expect(feed.response.headers.get('content-type')).toContain('text/event-stream');

    const sent = await fetch(`${baseUrl}/v1/bots/${botId}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content: 'from the phone', requestId: 'req-1' }),
    });
    await sent.text();

    const changed = await feed.changed(1);
    expect(new Set(changed)).toEqual(new Set([botId]));
  });

  it('names a golem whose message was deleted, reacted to, or read', async () => {
    const { baseUrl, store } = await start();
    const row = store.appendMessage({
      id: crypto.randomUUID(),
      botId: otherId,
      role: 'assistant',
      content: 'Hi',
      createdAt: '2026-11-08T11:01:00.000Z',
      sourceDeviceId: null,
      screenshotId: null,
    });
    const feed = await listen(baseUrl);

    const reacted = await fetch(`${baseUrl}/v1/bots/${otherId}/messages/${row.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ reactions: ['👍'] }),
    });
    expect(reacted.status).toBe(200);
    expect(await feed.changed(1)).toEqual([otherId]);

    const read = await fetch(`${baseUrl}/v1/bots/${otherId}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ read: true }),
    });
    expect(read.status).toBe(200);
    expect(await feed.changed(2)).toEqual([otherId, otherId]);

    const deleted = await fetch(`${baseUrl}/v1/bots/${otherId}/messages/${row.id}`, {
      method: 'DELETE',
    });
    expect(deleted.status).toBeLessThan(300);
    expect(await feed.changed(3)).toEqual([otherId, otherId, otherId]);
  });

  it('names a golem once for the writes of one step', async () => {
    const { baseUrl, store } = await start();
    const feed = await listen(baseUrl);
    for (const content of ['one', 'two', 'three']) {
      store.appendMessage({
        id: crypto.randomUUID(),
        botId,
        role: 'assistant',
        content,
        createdAt: '2026-11-08T11:01:00.000Z',
        sourceDeviceId: null,
        screenshotId: null,
      });
    }
    store.updateBot(otherId, { readAt: '2026-11-08T11:02:00.000Z' });
    expect(await feed.changed(2)).toEqual([botId, otherId]);
  });
});

function taggingNimbus(): { provider: ModelProvider; release: () => void } {
  let release = (): void => undefined;
  const provider: ModelProvider = {
    id: 'openai-compatible',
    async *complete(turn) {
      if (turn.botId === botId) {
        yield 'Big job. @Atlas, please open a PR.';
        return;
      }
      yield 'STATUS: Checking the branch\n';
      await new Promise<void>((resolve, reject) => {
        release = resolve;
        turn.signal?.addEventListener('abort', () => reject(new Error('stopped')));
      });
      yield 'PR opened.';
    },
  };
  return { provider, release: () => release() };
}

const working = (id: string, state: boolean) => (event: BotStreamEvent) =>
  event.type === 'bot.working' && event.botId === id && event.working === state;

describe('GET /v1/events working golems', () => {
  it('says a golem another golem tagged is working, until its hand-off ends', async () => {
    const nimbus = taggingNimbus();
    const { baseUrl, store } = await start(nimbus.provider);
    const feed = await listen(baseUrl);

    const tagger = new AbortController();
    const sent = await fetch(`${baseUrl}/v1/bots/${botId}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content: 'go', requestId: 'req-tag' }),
      signal: tagger.signal,
    });
    expect(sent.status).toBe(200);
    const started = await feed.until(working(otherId, true));
    expect(started.filter(working(botId, true))).toHaveLength(1);

    tagger.abort();
    await feed.until(working(botId, false));
    const late = await listen(baseUrl);
    expect((await late.until(working(otherId, true))).at(0)).toEqual({
      type: 'bot.working',
      botId: otherId,
      working: true,
    });
    const snapshot = await late.until(namedTurns(otherId, 1));
    expect(snapshot.find(namedTurns(otherId, 1))).toMatchObject({
      turns: [{ kind: 'tag', status: 'Checking the branch' }],
    });
    expect(store.listMessages(otherId)?.length ?? 0).toBeGreaterThan(0);

    nimbus.release();
    await feed.until(working(otherId, false));
    await late.until(working(otherId, false));
  });

  it('says nothing is working when the stream opens on an idle gateway', async () => {
    const { baseUrl, store } = await start();
    const feed = await listen(baseUrl);
    store.updateBot(botId, { readAt: '2026-11-08T11:02:00.000Z' });
    expect(await feed.until((event) => event.type === 'bot.changed')).toEqual([
      { type: 'activity.changed', golems: [], other: 0 },
      { type: 'bot.changed', botId },
    ]);
  });
});

function holdingAgent(): ModelProvider {
  return {
    id: 'openai-compatible',
    async *complete(turn) {
      yield 'Working.';
      await new Promise<void>((resolve) => {
        if (turn.signal?.aborted === true) {
          resolve();
          return;
        }
        turn.signal?.addEventListener('abort', () => resolve(), { once: true });
      });
      if (turn.signal?.aborted === true) {
        throw new Error('stopped');
      }
    },
  };
}

const namedTurns = (id: string, count: number) => (event: BotStreamEvent) =>
  event.type === 'bot.turns' && event.botId === id && event.turns.length === count;

describe('GET /v1/events running turns', () => {
  it('names what a golem runs, then says it runs nothing once the owner stops it', async () => {
    const { baseUrl } = await start(holdingAgent());
    const feed = await listen(baseUrl);
    const turn = await fetch(`${baseUrl}/v1/bots/${botId}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content: '  build the\n stop button ', requestId: 'req-turns' }),
    });

    const started = await feed.until(namedTurns(botId, 1));
    expect(
      started.flatMap((event) =>
        event.type === 'bot.turns' && event.botId === botId
          ? event.turns.map((named) => [named.kind, named.label])
          : [],
      ),
    ).toEqual([['chat', 'build the stop button']]);

    const listed = (await (await fetch(`${baseUrl}/v1/bots/${botId}/turns`)).json()) as {
      turns: { id: string }[];
    };
    const stopped = await fetch(
      `${baseUrl}/v1/bots/${botId}/turns/${listed.turns[0]?.id ?? ''}/stop`,
      { method: 'POST' },
    );
    expect(stopped.status).toBe(200);
    await feed.until(namedTurns(botId, 0));
    await turn.text();
  });
});

describe('GET /v1/events cleanup', () => {
  it('stops listening to the store once the client leaves', async () => {
    const { baseUrl, store } = await start();
    let listening = 0;
    const subscribe = store.onBotChange.bind(store);
    store.onBotChange = (listener) => {
      listening += 1;
      const leave = subscribe(listener);
      return () => {
        listening -= 1;
        leave();
      };
    };
    const feed = await listen(baseUrl);
    expect(feed.response.status).toBe(200);
    expect(listening).toBe(1);

    streams.at(-1)?.abort();
    for (let tries = 0; listening > 0 && tries < 50; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }

    expect(listening).toBe(0);
  });
});

describe('BotStore.onBotChange', () => {
  it('stops telling a listener that left', async () => {
    const { store } = await start();
    const heard: string[] = [];
    const leave = store.onBotChange((id) => heard.push(id));
    store.updateBot(botId, { readAt: '2026-11-08T11:02:00.000Z' });
    await Promise.resolve();
    leave();
    store.updateBot(otherId, { readAt: '2026-11-08T11:02:00.000Z' });
    await Promise.resolve();
    expect(heard).toEqual([botId]);
  });

  it('keeps telling the others when one listener throws', async () => {
    const { store } = await start();
    const heard: string[] = [];
    store.onBotChange(() => {
      throw new Error('broken client');
    });
    store.onBotChange((id) => heard.push(id));
    store.updateBot(botId, { readAt: '2026-11-08T11:02:00.000Z' });
    await Promise.resolve();
    expect(heard).toEqual([botId]);
  });
});
