import { mkdtemp } from 'node:fs/promises';
import { withoutOriginLine } from './echo-provider.js';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { consumeSseBuffer, type ChatMessage, type ServerEvent } from '@fauve/shared';
import { createBotsMcp, type BotsMcp } from './bots-mcp.js';
import { steerPreamble, stepQueue } from './chat-turn.js';
import type { ModelProvider } from './echo-provider.js';
import { createGatewayServer } from './server.js';
import { openBotStore, type BotStore } from './store.js';

const botId = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';

let servers: Server[] = [];

afterEach(async () => {
  await Promise.all(
    servers.map((server) => new Promise((resolve) => server.close(() => resolve(null)))),
  );
  servers = [];
});

type Agent = {
  readonly model: ModelProvider;
  readonly heard: string[];
  readonly said: string[];
  running(): boolean;
  finish(): void;
};

function agent(
  steers = true,
  { ending = ' Done.', answers = true }: { ending?: string; answers?: boolean } = {},
): Agent {
  const heard: string[] = [];
  const said: string[] = [];
  let running = false;
  let finish = (): void => undefined;
  const finished = new Promise<void>((resolve) => (finish = resolve));
  const model: ModelProvider = {
    id: 'echo',
    async *complete(turn) {
      heard.push(withoutOriginLine(turn.messages.at(-1)?.content ?? ''));
      const steered: string[] = [];
      let wake = (): void => undefined;
      if (steers && turn.steering !== undefined) {
        turn.steering.send = (text) => {
          if (!answers) {
            return new Promise<boolean>(() => undefined);
          }
          said.push(text);
          const words = withoutOriginLine(
            text.startsWith(steerPreamble) ? text.slice(steerPreamble.length) : text,
          );
          heard.push(words);
          steered.push(words);
          wake();
          return Promise.resolve(true);
        };
      }
      try {
        yield 'Working.';
        running = true;
        let ended = false;
        void finished.then(() => {
          ended = true;
          wake();
        });
        const stopped = new Promise<void>((resolve) =>
          turn.signal?.addEventListener('abort', () => resolve()),
        );
        while (!ended && turn.signal?.aborted !== true) {
          const text = steered.shift();
          if (text !== undefined) {
            yield `re: ${text}.`;
            continue;
          }
          await Promise.race([new Promise<void>((resolve) => (wake = resolve)), stopped]);
        }
        if (turn.signal?.aborted === true) {
          throw new Error('stopped');
        }
        yield ending;
      } finally {
        running = false;
        if (turn.steering !== undefined) {
          turn.steering.send = null;
        }
      }
    },
  };
  return { model, heard, said, running: () => running, finish: () => finish() };
}

async function start(
  model: ModelProvider,
  { botsMcp }: { botsMcp?: BotsMcp } = {},
): Promise<{ baseUrl: string; store: BotStore }> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-steer-'));
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  store.createBot({ id: botId, name: 'Nimbus', createdAt: '2026-11-08T11:00:00.000Z' });
  const server = createGatewayServer({
    store,
    provider: model,
    corsOrigin: 'http://localhost:4200',
    ids: () => crypto.randomUUID(),
    clock: () => new Date(),
    rateLimitMax: 100,
    rateLimitWindowMs: 10_000,
    bodyLimitBytes: 64 * 1024,
    steerTimeoutMs: 200,
    ...(botsMcp !== undefined ? { botsMcp } : {}),
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('no port');
  }
  return { baseUrl: `http://127.0.0.1:${address.port}`, store };
}

function post(baseUrl: string, route: string, body: unknown, bot = botId): Promise<Response> {
  return fetch(`${baseUrl}/v1/bots/${bot}/${route}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

async function events(response: Response): Promise<ServerEvent[]> {
  return consumeSseBuffer(await response.text()).events;
}

function rows(store: BotStore): string[] {
  return (store.listMessages(botId) ?? []).map((row) => `${row.role}: ${row.content}`);
}

describe('POST /v1/bots/:id/steer', () => {
  it('sends a message into the running turn, which answers it in the same stream', async () => {
    const nimbus = agent();
    const { baseUrl, store } = await start(nimbus.model);
    const turn = post(baseUrl, 'messages', { content: 'plan the trip', requestId: 'first' });
    await expect.poll(() => nimbus.running()).toBe(true);

    const steered = await post(baseUrl, 'steer', { content: 'by train', requestId: 'second' });
    expect(steered.status).toBe(200);
    const { message } = (await steered.json()) as { message: ChatMessage };
    expect(message).toMatchObject({ botId, role: 'user', content: 'by train' });

    nimbus.finish();
    const stream = await events(await turn);
    expect(
      stream.flatMap((event) =>
        event.type === 'chat.message' ? [`${event.message.role}: ${event.message.content}`] : [],
      ),
    ).toEqual(['assistant: Working.', 'user: by train']);
    expect(stream.at(-1)).toMatchObject({
      type: 'chat.done',
      assistantMessage: { content: 're: by train. Done.' },
    });
    expect(nimbus.heard).toEqual(['plan the trip', 'by train']);
    expect(rows(store)).toEqual([
      'user: plan the trip',
      'assistant: Working.',
      'user: by train',
      'assistant: re: by train. Done.',
    ]);
    expect(store.getChatRequest(botId, 'second')).toMatchObject({
      messageId: message.id,
      finished: true,
    });
  });

  it('tells the agent the steered message comes before its task, and stores only the words', async () => {
    const nimbus = agent();
    const { baseUrl, store } = await start(nimbus.model);
    const turn = post(baseUrl, 'messages', { content: 'plan the trip', requestId: 'first' });
    await expect.poll(() => nimbus.running()).toBe(true);
    expect(
      (await post(baseUrl, 'steer', { content: 'by train', requestId: 'second' })).status,
    ).toBe(200);
    nimbus.finish();
    await (await turn).text();
    expect(nimbus.said).toEqual([`${steerPreamble}Message sent from: unknown origin\n\nby train`]);
    expect(steerPreamble).toMatch(/comes before the task in progress/);
    expect(steerPreamble).toMatch(/do not put it off/i);
    expect(rows(store)[2]).toBe('user: by train');
  });

  it('quotes the message a steered reply answers', async () => {
    const nimbus = agent();
    const { baseUrl, store } = await start(nimbus.model);
    const turn = post(baseUrl, 'messages', { content: 'plan the trip', requestId: 'first' });
    await expect.poll(() => nimbus.running()).toBe(true);
    const target = store.listMessages(botId)?.[0];
    const steered = await post(baseUrl, 'steer', {
      content: 'by train',
      requestId: 'second',
      replyToId: target?.id,
    });
    expect(steered.status).toBe(200);
    nimbus.finish();
    await (await turn).text();
    expect(nimbus.heard[1]).toBe('Replying to my message:\n> plan the trip\n\nby train');
    expect(store.listMessages(botId)?.[2]).toMatchObject({ replyToId: target?.id });
  });

  it('stores a steered message once when its request is sent again', async () => {
    const nimbus = agent();
    const { baseUrl, store } = await start(nimbus.model);
    const turn = post(baseUrl, 'messages', { content: 'plan the trip', requestId: 'first' });
    await expect.poll(() => nimbus.running()).toBe(true);
    const body = { content: 'by train', requestId: 'second' };
    const first = (await (await post(baseUrl, 'steer', body)).json()) as { message: ChatMessage };
    const again = await post(baseUrl, 'steer', body);
    expect(again.status).toBe(200);
    expect(((await again.json()) as { message: ChatMessage }).message.id).toBe(first.message.id);
    const fallback = post(baseUrl, 'messages', body);
    nimbus.finish();
    await (await turn).text();
    expect(await events(await fallback)).toMatchObject([
      { type: 'chat.ack', userMessage: { id: first.message.id } },
      { type: 'chat.done', assistantMessage: { content: 're: by train. Done.' } },
    ]);
    expect(nimbus.heard).toEqual(['plan the trip', 'by train']);
    expect(rows(store).filter((row) => row === 'user: by train')).toHaveLength(1);
  });

  it('refuses a reused requestId with other text', async () => {
    const nimbus = agent();
    const { baseUrl, store } = await start(nimbus.model);
    const turn = post(baseUrl, 'messages', { content: 'plan the trip', requestId: 'first' });
    await expect.poll(() => nimbus.running()).toBe(true);
    const reused = await post(baseUrl, 'steer', { content: 'by train', requestId: 'first' });
    expect(reused.status).toBe(409);
    nimbus.finish();
    await (await turn).text();
    expect(rows(store)).toEqual(['user: plan the trip', 'assistant: Working. Done.']);
  });

  it('answers 409 and stores nothing when no turn is running', async () => {
    const { baseUrl, store } = await start(agent().model);
    const refused = await post(baseUrl, 'steer', { content: 'by train', requestId: 'second' });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ error: { code: 'not_steerable' } });
    expect(rows(store)).toEqual([]);
  });

  it('answers 409 when the agent of the running turn cannot be steered', async () => {
    const nimbus = agent(false);
    const { baseUrl, store } = await start(nimbus.model);
    const turn = post(baseUrl, 'messages', { content: 'plan the trip', requestId: 'first' });
    await expect.poll(() => nimbus.running()).toBe(true);
    const refused = await post(baseUrl, 'steer', { content: 'by train', requestId: 'second' });
    expect(refused.status).toBe(409);
    nimbus.finish();
    await (await turn).text();
    expect(rows(store)).toEqual(['user: plan the trip', 'assistant: Working. Done.']);
  });

  it('never steers a command', async () => {
    const nimbus = agent();
    const { baseUrl, store } = await start(nimbus.model);
    const turn = post(baseUrl, 'messages', { content: 'plan the trip', requestId: 'first' });
    await expect.poll(() => nimbus.running()).toBe(true);
    const refused = await post(baseUrl, 'steer', { content: '/do memory x', requestId: 'second' });
    expect(refused.status).toBe(409);
    nimbus.finish();
    await (await turn).text();
    expect(nimbus.heard).toEqual(['plan the trip']);
    expect(rows(store)).toEqual(['user: plan the trip', 'assistant: Working. Done.']);
  });

  it('answers the steered message, not the first one, when the client leaves mid-turn', async () => {
    const nimbus = agent();
    const { baseUrl, store } = await start(nimbus.model);
    const client = new AbortController();
    const turn = await fetch(`${baseUrl}/v1/bots/${botId}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content: 'plan the trip', requestId: 'first' }),
      signal: client.signal,
    });
    await expect.poll(() => nimbus.running()).toBe(true);
    await turn.body?.getReader().read();
    expect(
      (await post(baseUrl, 'steer', { content: 'by train', requestId: 'second' })).status,
    ).toBe(200);
    client.abort();
    await expect.poll(() => nimbus.heard).toEqual(['plan the trip', 'by train', 'by train']);
    await expect.poll(() => nimbus.running()).toBe(true);
    nimbus.finish();
    await expect
      .poll(() => store.getChatRequest(botId, 'second'))
      .toMatchObject({ finished: true, resumed: true });
    expect(rows(store).at(-1)).toBe('assistant: Working. Done.');
    const reply = store.listMessages(botId)?.at(-1);
    await expect
      .poll(() => store.getChatRequest(botId, 'first'))
      .toMatchObject({ finished: true, replyId: reply?.id });
    const retry = await post(baseUrl, 'messages', { content: 'plan the trip', requestId: 'first' });
    expect((await events(retry)).at(-1)).toMatchObject({
      type: 'chat.done',
      assistantMessage: { id: reply?.id },
    });
    expect(nimbus.heard).toHaveLength(3);
  });

  it('runs no second turn when the client leaves while a tagged golem is asked', async () => {
    const nimbus = agent(true, { ending: ' Done. @Cirrus what do you think?' });
    let calls = 0;
    const model: ModelProvider = {
      id: 'echo',
      async *complete(turn) {
        calls += 1;
        if (calls === 1) {
          yield* nimbus.model.complete(turn);
          return;
        }
        await new Promise<void>((resolve) =>
          turn.signal?.addEventListener('abort', () => resolve()),
        );
        yield 'late';
      },
    };
    const { baseUrl, store } = await start(model);
    store.createBot({
      id: '9f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6',
      name: 'Cirrus',
      createdAt: '2026-11-08T11:00:00.000Z',
    });
    const client = new AbortController();
    const turn = await fetch(`${baseUrl}/v1/bots/${botId}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content: 'plan the trip', requestId: 'first' }),
      signal: client.signal,
    });
    await expect.poll(() => nimbus.running()).toBe(true);
    await turn.body?.getReader().read();
    expect(
      (await post(baseUrl, 'steer', { content: 'by train', requestId: 'second' })).status,
    ).toBe(200);
    nimbus.finish();
    await expect.poll(() => calls).toBe(2);
    client.abort();
    await expect.poll(() => store.getChatRequest(botId, 'second')?.finished).toBe(true);
    expect(store.getChatRequest(botId, 'second')?.replyId).toEqual(expect.any(String));
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(nimbus.heard).toEqual(['plan the trip', 'by train']);
  });

  it('takes a message while the golem waits on another golem it asked', async () => {
    const cirrusId = '9f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';
    const botsMcp = createBotsMcp('http://127.0.0.1:0');
    const heard: string[] = [];
    let release = (): void => undefined;
    const released = new Promise<void>((resolve) => (release = resolve));
    const model: ModelProvider = {
      id: 'acp',
      async *complete(turn) {
        if (turn.botId === cirrusId) {
          await released;
          yield 'By plane.';
          return;
        }
        heard.push(withoutOriginLine(turn.messages.at(-1)?.content ?? ''));
        if (turn.steering !== undefined) {
          turn.steering.send = (text) => {
            heard.push(text);
            return Promise.resolve(true);
          };
        }
        try {
          yield 'Asking Cirrus.';
          await botsMcp.answer(
            botId,
            {
              jsonrpc: '2.0',
              id: 1,
              method: 'tools/call',
              params: { name: 'ask_bot', arguments: { bot: 'Cirrus', message: 'how?' } },
            },
            turn.botsMcp?.url.split('/').at(-1),
          );
          yield ' Done.';
        } finally {
          if (turn.steering !== undefined) {
            turn.steering.send = null;
          }
        }
      },
    };
    const { baseUrl, store } = await start(model, { botsMcp });
    store.createBot({ id: cirrusId, name: 'Cirrus', createdAt: '2026-11-08T11:00:00.000Z' });
    const turn = post(baseUrl, 'messages', { content: 'plan the trip', requestId: 'first' });
    await expect.poll(() => store.listMessages(cirrusId)?.length ?? 0).toBeGreaterThan(0);

    try {
      const steered = await post(baseUrl, 'steer', { content: 'by train', requestId: 'second' });
      expect(steered.status).toBe(200);
      expect(heard).toEqual([
        'plan the trip',
        `${steerPreamble}Message sent from: unknown origin\n\nby train`,
      ]);
    } finally {
      release();
    }
    const stream = await events(await turn);
    expect(
      stream.flatMap((event) =>
        event.type === 'chat.message' ? [`${event.message.role}: ${event.message.content}`] : [],
      ),
    ).toContain('user: by train');
    expect(store.getChatRequest(botId, 'second')).toMatchObject({ finished: true });
  });

  it('gives up on an agent that never answers, and the turn goes on', async () => {
    const nimbus = agent(true, { answers: false });
    const { baseUrl, store } = await start(nimbus.model);
    const turn = post(baseUrl, 'messages', { content: 'plan the trip', requestId: 'first' });
    await expect.poll(() => nimbus.running()).toBe(true);
    const refused = await post(baseUrl, 'steer', { content: 'by train', requestId: 'second' });
    expect(refused.status).toBe(409);
    nimbus.finish();
    await (await turn).text();
    expect(rows(store)).toEqual(['user: plan the trip', 'assistant: Working. Done.']);
    expect(store.getChatRequest(botId, 'second')).toBeNull();
  });

  it('never steers a message that carries an image', async () => {
    const nimbus = agent();
    const { baseUrl } = await start(nimbus.model);
    const turn = post(baseUrl, 'messages', { content: 'plan the trip', requestId: 'first' });
    await expect.poll(() => nimbus.running()).toBe(true);
    const refused = await post(baseUrl, 'steer', { content: 'see this', screenshotPng: 'aGk=' });
    expect(refused.status).toBe(409);
    nimbus.finish();
    await (await turn).text();
    expect(nimbus.heard).toEqual(['plan the trip']);
  });

  it('withdraws the turn once it ends', async () => {
    const nimbus = agent();
    const { baseUrl } = await start(nimbus.model);
    const turn = post(baseUrl, 'messages', { content: 'plan the trip', requestId: 'first' });
    await expect.poll(() => nimbus.running()).toBe(true);
    nimbus.finish();
    await (await turn).text();
    const late = await post(baseUrl, 'steer', { content: 'by train', requestId: 'second' });
    expect(late.status).toBe(409);
  });

  it('validates the bot, the text, and the message replied to', async () => {
    const { baseUrl } = await start(agent().model);
    const unknown = await post(baseUrl, 'steer', { content: 'hi' }, crypto.randomUUID());
    expect(unknown.status).toBe(404);
    expect((await post(baseUrl, 'steer', { content: '  ' })).status).toBe(400);
    const reply = await post(baseUrl, 'steer', { content: 'hi', replyToId: 'missing' });
    expect(reply.status).toBe(404);
    expect(await reply.json()).toMatchObject({ error: { code: 'message_not_found' } });
  });
});

describe('a steered message waiting in the step queue', () => {
  it('is refused when its caller stops waiting before the turn takes it', async () => {
    const steps = stepQueue();
    const stop = new AbortController();
    const waiting = steps.steer({ content: 'by train', requestId: 'second', signal: stop.signal });
    stop.abort();
    expect(await waiting).toBeNull();
    expect(steps.take()).toBeUndefined();
  });

  it('is taken ahead of the other steps, which stay queued for the agent', async () => {
    const steps = stepQueue();
    void steps.askBot('Cirrus', 'how?');
    void steps.steer({ content: 'by train', requestId: 'second' });
    expect(steps.takeSteer()).toMatchObject({ kind: 'steer', message: { content: 'by train' } });
    expect(steps.takeSteer()).toBeUndefined();
    expect(steps.take()).toMatchObject({ kind: 'bot_ask', bot: 'Cirrus' });
  });

  it('is refused when the turn has ended', async () => {
    const steps = stepQueue();
    const queued = steps.steer({ content: 'by train', requestId: 'second' });
    steps.close();
    expect(await queued).toBeNull();
    expect(await steps.steer({ content: 'later', requestId: 'third' })).toBeNull();
  });
});
