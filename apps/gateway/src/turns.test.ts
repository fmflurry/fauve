import { GatewayActivity } from './idle-update.js';
import { mkdtemp } from 'node:fs/promises';
import { withoutOriginLine } from './echo-provider.js';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import {
  consumeSseBuffer,
  parseBotTurnList,
  parseHostActivity,
  type ServerEvent,
} from '@fauve/shared';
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

function agent(): { model: ModelProvider; running(): number; heard: string[] } {
  const heard: string[] = [];
  let running = 0;
  const model: ModelProvider = {
    id: 'echo',
    async *complete(turn) {
      heard.push(withoutOriginLine(turn.messages.at(-1)?.content ?? ''));
      yield 'Working.';
      running += 1;
      try {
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
      } finally {
        running -= 1;
      }
    },
  };
  return { model, running: () => running, heard };
}

async function start(
  model: ModelProvider,
  updateActivity?: GatewayActivity,
): Promise<{ baseUrl: string; store: BotStore }> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-turns-'));
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  store.createBot({ id: botId, name: 'Nimbus', createdAt: '2026-11-24T20:00:00.000Z' });
  const server = createGatewayServer({
    store,
    provider: model,
    updateActivity,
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

function post(baseUrl: string, content: string, requestId: string): Promise<Response> {
  return fetch(`${baseUrl}/v1/bots/${botId}/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ content, requestId }),
  });
}

async function turns(baseUrl: string, bot = botId): Promise<readonly unknown[]> {
  const response = await fetch(`${baseUrl}/v1/bots/${bot}/turns`);
  expect(response.status).toBe(200);
  const parsed = parseBotTurnList(await response.json());
  if (!parsed.success) {
    throw new Error('invalid turn list');
  }
  return parsed.data;
}

function stop(baseUrl: string, turnId: string, bot = botId): Promise<Response> {
  return fetch(`${baseUrl}/v1/bots/${bot}/turns/${encodeURIComponent(turnId)}/stop`, {
    method: 'POST',
  });
}

async function events(response: Response): Promise<ServerEvent[]> {
  return consumeSseBuffer(await response.text()).events;
}

describe('GET /v1/bots/:id/turns', () => {
  it('names each running turn with what it is about', async () => {
    const nimbus = agent();
    const { baseUrl } = await start(nimbus.model);
    const turn = post(baseUrl, '  plan the\n trip ', 'first');
    await expect.poll(() => nimbus.running()).toBe(1);

    expect(await turns(baseUrl)).toMatchObject([{ kind: 'chat', label: 'plan the trip' }]);

    const [only] = (await turns(baseUrl)) as { id: string }[];
    expect((await stop(baseUrl, only?.id ?? '')).status).toBe(200);
    await (await turn).text();
  });
});

describe('GET /v1/host/activity', () => {
  it('says which golems a stop of the gateway would cut (ADR 0252)', async () => {
    const nimbus = agent();
    const activity = new GatewayActivity();
    const { baseUrl } = await start(nimbus.model, activity);
    const idle = await fetch(`${baseUrl}/v1/host/activity`);
    expect(idle.status).toBe(200);
    expect(activity.busy()).toBe(false);
    expect(parseHostActivity(await idle.json())).toEqual({ turns: 0, jobs: 0, golems: [] });

    const turn = post(baseUrl, 'plan the trip', 'activity');
    await expect.poll(() => nimbus.running()).toBe(1);
    const busy = await fetch(`${baseUrl}/v1/host/activity`);
    expect(activity.busy()).toBe(true);
    expect(parseHostActivity(await busy.json())).toEqual({
      turns: 1,
      jobs: 0,
      golems: [{ id: botId, name: 'Nimbus', turns: 1, jobs: 0 }],
    });

    const [only] = (await turns(baseUrl)) as { id: string }[];
    expect((await stop(baseUrl, only?.id ?? '')).status).toBe(200);
    await (await turn).text();
    await expect.poll(() => activity.busy()).toBe(false);
  });
});

describe('POST /v1/bots/:id/turns/:id/stop', () => {
  it('stops the chosen turn, says so in its chat, and never resumes it', async () => {
    const nimbus = agent();
    const { baseUrl, store } = await start(nimbus.model);
    const turn = post(baseUrl, 'plan the trip', 'first');
    await expect.poll(() => nimbus.running()).toBe(1);
    const [only] = (await turns(baseUrl)) as { id: string }[];

    const answer = await stop(baseUrl, only?.id ?? '');
    expect(answer.status).toBe(200);
    expect(parseBotTurnList(await answer.json())).toEqual({ success: true, data: [] });

    expect((await events(await turn)).at(-1)).toMatchObject({
      type: 'chat.error',
      message: 'Stopped by you',
    });
    expect(store.getChatRequest(botId, 'first')).toMatchObject({
      finished: true,
      replyId: null,
    });
    const next = post(baseUrl, 'next', 'second');
    await expect.poll(() => nimbus.running()).toBe(1);
    const [second] = (await turns(baseUrl)) as { id: string }[];
    await stop(baseUrl, second?.id ?? '');
    await (await next).text();
    expect(nimbus.heard).toEqual(['plan the trip', 'next']);
    await expect.poll(() => turns(baseUrl)).toEqual([]);
  });

  it('leaves the other work running when one turn is stopped', async () => {
    const nimbus = agent();
    const { baseUrl } = await start(nimbus.model);
    const first = post(baseUrl, 'plan the trip', 'first');
    const second = post(baseUrl, 'book the hotel', 'second');
    await expect.poll(() => nimbus.running()).toBe(2);
    const running = (await turns(baseUrl)) as { id: string; label: string }[];
    expect(running.map((turn) => turn.label)).toEqual(['plan the trip', 'book the hotel']);

    const chosen = running.find((turn) => turn.label === 'plan the trip');
    const answer = await stop(baseUrl, chosen?.id ?? '');
    expect(answer.status).toBe(200);
    await expect
      .poll(async () => (await turns(baseUrl)).map((turn) => (turn as { label: string }).label))
      .toEqual(['book the hotel']);
    expect((await events(await first)).at(-1)).toMatchObject({
      type: 'chat.error',
      message: 'Stopped by you',
    });

    const [left] = (await turns(baseUrl)) as { id: string }[];
    await stop(baseUrl, left?.id ?? '');
    expect((await events(await second)).at(-1)).toMatchObject({
      type: 'chat.error',
      message: 'Stopped by you',
    });
  });

  it('answers 404 for a turn that is not running, and for an unknown golem', async () => {
    const nimbus = agent();
    const { baseUrl } = await start(nimbus.model);
    const gone = await stop(baseUrl, 'not-a-turn');
    expect(gone.status).toBe(404);
    expect(await gone.json()).toMatchObject({ error: { code: 'turn_not_found' } });

    const unknown = await stop(baseUrl, 'not-a-turn', '11111111-2222-4333-8444-555555555555');
    expect(unknown.status).toBe(404);
    expect(await unknown.json()).toMatchObject({ error: { code: 'bot_not_found' } });
  });

  it('answers 404 when the turn is already gone', async () => {
    const nimbus = agent();
    const { baseUrl } = await start(nimbus.model);
    const turn = post(baseUrl, 'plan the trip', 'first');
    await expect.poll(() => nimbus.running()).toBe(1);
    const [only] = (await turns(baseUrl)) as { id: string }[];

    expect((await stop(baseUrl, only?.id ?? '')).status).toBe(200);
    await (await turn).text();
    expect((await stop(baseUrl, only?.id ?? '')).status).toBe(404);
  });
});
