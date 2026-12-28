import type { Server } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseHookAccepted, parseHookRun } from '@fauve/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBrowserDriver, createMemoryBrowserLauncher } from './browser-driver.js';
import { EchoModelProvider } from './echo-provider.js';
import { emptyMcpBridge } from './mcp-bridge.js';
import { createGatewayServer } from './server.js';
import { openBotStore, type BotStore } from './store.js';
import { signHook } from './hook-signature.js';

function ids(): () => string {
  let index = 0;
  return () => {
    index += 1;
    return `00000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}`;
  };
}

let cleanup: (() => Promise<void>) | undefined;

afterEach(async () => {
  if (cleanup) {
    await cleanup();
    cleanup = undefined;
  }
});

async function start(
  seed?: (store: BotStore) => void,
  provider = new EchoModelProvider(),
): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-m3-http-'));
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  seed?.(store);
  const browser = createBrowserDriver(path.join(dir, 'profiles'), createMemoryBrowserLauncher());
  const server = createGatewayServer({
    store,
    provider,
    corsOrigin: 'http://localhost:4200',
    ids: ids(),
    clock: () => new Date('2026-11-04T12:30:00.000Z'),
    rateLimitMax: 100,
    rateLimitWindowMs: 10_000,
    bodyLimitBytes: 64 * 1024,
    sandboxRoot: path.join(dir, 'sandbox'),
    workspaceRoot: path.join(dir, 'workspace'),
    sharedRoot: path.join(dir, 'shared'),
    browser,
    mcp: emptyMcpBridge(),
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('gateway test server did not bind a port');
  }
  cleanup = async () => {
    await closeServer(server);
    store.close();
    await rm(dir, { recursive: true, force: true });
  };
  return `http://127.0.0.1:${address.port}`;
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

describe('m3 http', () => {
  it('marks a webhook run a stopped gateway left open as failed when it starts', async () => {
    const botId = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';
    const routineId = '11111111-2222-4333-8444-555555555555';
    const runId = '88888888-2222-4333-8444-555555555555';
    const baseUrl = await start((store) => {
      store.createBot({ id: botId, name: 'Nimbus', createdAt: '2026-11-04T12:00:00.000Z' });
      store.insertRoutine({
        id: routineId,
        botId,
        name: 'Teams',
        kind: 'webhook',
        schedule: null,
        prompt: 'answer the chat',
        quiet: false,
        createdAt: '2026-11-04T12:00:00.000Z',
        nextRunAt: null,
      });
      store.startRoutineRun({ id: runId, routineId, botId, startedAt: '2026-11-04T12:10:00.000Z' });
    });
    const read = await fetch(`${baseUrl}/v1/hooks/${routineId}/runs/${runId}`);
    expect(read.status).toBe(200);
    const run = parseHookRun(await read.json());
    expect(run.success && run.data.status).toBe('failed');
    expect(run.success && run.data.output).toBe('The gateway stopped during this run');
  });

  it('creates a cron, fires a local webhook, and deletes the routine', async () => {
    const provider = new EchoModelProvider();
    const complete = vi.spyOn(provider, 'complete');
    const baseUrl = await start(undefined, provider);
    const created = await fetch(`${baseUrl}/v1/bots`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Atlas' }),
    });
    const bot = (await created.json()) as { id: string };
    const bad = await fetch(`${baseUrl}/v1/bots/${bot.id}/routines`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Hourly',
        kind: 'cron',
        schedule: 'nope',
        prompt: 'check the port',
      }),
    });
    expect(bad.status).toBe(400);

    const cron = await fetch(`${baseUrl}/v1/bots/${bot.id}/routines`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Hourly',
        kind: 'cron',
        schedule: '0 * * * *',
        prompt: 'check the port',
        quiet: true,
      }),
    });
    expect(cron.status).toBe(201);
    const saved = (await cron.json()) as { id: string; nextRunAt: string; hookPath: null };
    expect(saved.hookPath).toBeNull();
    expect(saved.nextRunAt).toBe('2026-11-04T13:00:00.000Z');

    const hook = await fetch(`${baseUrl}/v1/bots/${bot.id}/routines`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Ping',
        kind: 'webhook',
        prompt: 'hello hook',
        quiet: false,
      }),
    });
    const webhook = (await hook.json()) as { id: string; hookPath: string; secret: string };
    let delivery = 0;
    const fire = (body: string): Promise<Response> => {
      delivery += 1;
      const timestamp = String(Date.parse('2026-11-04T12:30:00.000Z') / 1000);
      const deliveryId = `delivery-${delivery}`;
      return fetch(`${baseUrl}${webhook.hookPath}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-fauve-timestamp': timestamp,
          'x-fauve-delivery-id': deliveryId,
          'x-fauve-signature': signHook(webhook.secret, timestamp, deliveryId, body),
        },
        body,
      });
    };
    const fired = await fire(JSON.stringify({ text: 'from curl' }));
    expect(fired.status).toBe(202);
    const accepted = parseHookAccepted(await fired.json());
    if (!accepted.success) {
      throw new Error('The hook did not answer its run id');
    }
    await vi.waitFor(async () => {
      const messages = await fetch(`${baseUrl}/v1/bots/${bot.id}/messages`);
      const transcript = (await messages.json()) as { messages: { content: string }[] };
      expect(transcript.messages.map((message) => message.content)).toContain(
        'Echo: hello hook\nfrom curl',
      );
    });
    expect(complete.mock.calls[0]?.[0].messages.at(-1)?.content).toBe(
      'Message sent from: Fauve webhook routine\n\nhello hook\nfrom curl',
    );

    const runPath = `${webhook.hookPath}/runs/${accepted.data.runId}`;
    await vi.waitFor(async () => {
      const read = await fetch(`${baseUrl}${runPath}`);
      expect(read.status).toBe(200);
      const run = parseHookRun(await read.json());
      expect(run.success && run.data.status).toBe('kept');
      expect(run.success && run.data.finishedAt).not.toBeNull();
    });
    const broken = await fetch(`${baseUrl}${webhook.hookPath}/runs/%E0%A4%A`);
    expect(broken.status).toBe(400);
    expect(((await broken.json()) as { error: { code: string } }).error.code).toBe('invalid_path');
    const brokenBot = await fetch(`${baseUrl}/v1/bots/%ZZ/messages`);
    expect(brokenBot.status).toBe(400);
    const unknownRun = await fetch(
      `${baseUrl}${webhook.hookPath}/runs/00000000-0000-4000-8000-000000000099`,
    );
    expect(unknownRun.status).toBe(404);
    expect(((await unknownRun.json()) as { error: { code: string } }).error.code).toBe(
      'hook_run_not_found',
    );

    await vi.waitFor(async () => {
      const afterFire = await fetch(`${baseUrl}/v1/bots/${bot.id}/routines`);
      const withRuns = (await afterFire.json()) as {
        routines: { name: string; runs: { result: string; output: string }[] }[];
      };
      const ping = withRuns.routines.find((entry) => entry.name === 'Ping');
      expect(ping?.runs.map((run) => run.result)).toEqual(['kept']);
      expect(ping?.runs[0]?.output).toContain('from curl');
      expect(withRuns.routines.find((entry) => entry.name === 'Hourly')?.runs).toEqual([]);
    });

    const event = { type: 'teams.bot', data: { conversationId: '19:abc', text: '/bot hi' } };
    const structured = await fire(JSON.stringify(event));
    expect(structured.status).toBe(202);
    await vi.waitFor(async () => {
      const afterEvent = await fetch(`${baseUrl}/v1/bots/${bot.id}/messages`);
      const eventTranscript = (await afterEvent.json()) as { messages: { content: string }[] };
      expect(eventTranscript.messages.map((message) => message.content)).toContain(
        `Echo: hello hook\n${JSON.stringify(event)}`,
      );
    });

    const atLimit = await fire(JSON.stringify({ text: 'x'.repeat(7989) }));
    expect(atLimit.status).toBe(202);
    const tooLong = await fire(JSON.stringify({ text: 'x'.repeat(7990) }));
    expect(tooLong.status).toBe(413);
    expect(((await tooLong.json()) as { error: { code: string } }).error.code).toBe(
      'hook_too_long',
    );

    const unreadable = await fire('['.repeat(8000) + ']'.repeat(8000));
    expect(unreadable.status).toBe(400);
    expect(((await unreadable.json()) as { error: { code: string } }).error.code).toBe(
      'hook_invalid',
    );

    const missing = await fetch(`${baseUrl}/v1/hooks/00000000-0000-4000-8000-000000000099`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    expect(missing.status).toBe(404);

    const removed = await fetch(`${baseUrl}/v1/bots/${bot.id}/routines/${webhook.id}`, {
      method: 'DELETE',
    });
    expect(removed.status).toBe(204);
    const listed = await fetch(`${baseUrl}/v1/bots/${bot.id}/routines`);
    const body = (await listed.json()) as { routines: { name: string }[] };
    expect(body.routines.map((routine) => routine.name)).toEqual(['Hourly']);
  });

  it("edits a routine's prompt, schedule, and quiet flag from its card", async () => {
    const baseUrl = await start();
    const created = await fetch(`${baseUrl}/v1/bots`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Atlas' }),
    });
    const bot = (await created.json()) as { id: string };
    const other = await fetch(`${baseUrl}/v1/bots`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Bruno' }),
    });
    const otherBot = (await other.json()) as { id: string };
    const post = (name: string, kind: 'cron' | 'webhook'): Promise<Response> =>
      fetch(`${baseUrl}/v1/bots/${bot.id}/routines`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name,
          kind,
          prompt: 'check the port',
          ...(kind === 'cron' ? { schedule: '0 * * * *' } : {}),
        }),
      });
    const cron = (await (await post('Hourly', 'cron')).json()) as { id: string };
    const hook = (await (await post('Ping', 'webhook')).json()) as { id: string };
    const patch = (botId: string, routineId: string, body: unknown): Promise<Response> =>
      fetch(`${baseUrl}/v1/bots/${botId}/routines/${routineId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });

    const edited = await patch(bot.id, cron.id, {
      prompt: 'read the inbox and sum it up',
      schedule: '30 8 * * *',
      quiet: false,
    });
    expect(edited.status).toBe(200);
    expect(await edited.json()).toMatchObject({
      id: cron.id,
      name: 'Hourly',
      kind: 'cron',
      prompt: 'read the inbox and sum it up',
      schedule: '30 8 * * *',
      quiet: false,
      nextRunAt: '2026-11-05T08:30:00.000Z',
    });
    const renamed = await patch(bot.id, cron.id, { name: 'Morning' });
    expect(await renamed.json()).toMatchObject({
      name: 'Morning',
      nextRunAt: '2026-11-05T08:30:00.000Z',
    });

    expect((await patch(bot.id, cron.id, { schedule: 'nope' })).status).toBe(400);
    expect((await patch(bot.id, cron.id, {})).status).toBe(400);
    expect((await patch(bot.id, hook.id, { schedule: '0 * * * *' })).status).toBe(400);
    expect((await patch(bot.id, hook.id, { prompt: 'hello' })).status).toBe(200);
    expect((await patch(otherBot.id, cron.id, { prompt: 'x' })).status).toBe(404);

    const listed = await fetch(`${baseUrl}/v1/bots/${bot.id}/routines`);
    const body = (await listed.json()) as { routines: { name: string; prompt: string }[] };
    expect(body.routines.map((routine) => [routine.name, routine.prompt])).toEqual([
      ['Morning', 'read the inbox and sum it up'],
      ['Ping', 'hello'],
    ]);
  });
});
