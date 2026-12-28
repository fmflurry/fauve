import type { Server } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { consumeSseBuffer, type ServerEvent } from '@fauve/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createBrowserDriver, createMemoryBrowserLauncher } from './browser-driver.js';
import { EchoModelProvider } from './echo-provider.js';
import { emptyMcpBridge } from './mcp-bridge.js';
import { createGatewayServer } from './server.js';
import { openBotStore, type BotStore } from './store.js';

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

async function start(): Promise<{ baseUrl: string; store: BotStore }> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-m2-http-'));
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  const browser = createBrowserDriver(
    path.join(dir, 'profiles'),
    createMemoryBrowserLauncher(),
    async () => false,
  );
  const server = createGatewayServer({
    autonomousOn: false,
    store,
    provider: new EchoModelProvider(),
    corsOrigin: 'http://localhost:4200',
    ids: ids(),
    clock: () => new Date('2026-11-03T21:06:00.000Z'),
    now: () => new Date(),
    rateLimitMax: 100,
    rateLimitWindowMs: 10_000,
    bodyLimitBytes: 64 * 1024,
    sandboxRoot: path.join(dir, 'sandbox'),
    workspaceRoot: path.join(dir, 'workspace'),
    sharedRoot: path.join(dir, 'shared'),
    browser,
    mcp: emptyMcpBridge(),
    approvalTimeoutMs: 5_000,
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
  return { baseUrl: `http://127.0.0.1:${address.port}`, store };
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

describe('m2 http', () => {
  it('lists empty context and refuses takeover until the browser is running', async () => {
    const { baseUrl } = await start();
    const created = await fetch(`${baseUrl}/v1/bots`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Atlas' }),
    });
    const bot = (await created.json()) as { id: string };
    const memory = await fetch(`${baseUrl}/v1/bots/${bot.id}/memory`);
    expect(await memory.json()).toMatchObject({ botId: bot.id, text: '', updatedAt: null });
    expect(await (await fetch(`${baseUrl}/v1/bots/${bot.id}/workspace`)).json()).toEqual({
      files: [],
      truncated: false,
    });
    expect(await (await fetch(`${baseUrl}/v1/shared`)).json()).toEqual({
      files: [],
      truncated: false,
    });
    expect(await (await fetch(`${baseUrl}/v1/skills`)).json()).toEqual({ skills: [] });
    expect(await (await fetch(`${baseUrl}/v1/bots/${bot.id}/skills`)).json()).toEqual({
      skills: [],
    });
    expect(await (await fetch(`${baseUrl}/v1/mcp/tools`)).json()).toEqual({ tools: [] });
    expect(
      (await (await fetch(`${baseUrl}/v1/bots/${bot.id}/browser`)).json()) as {
        phase: string;
      },
    ).toMatchObject({ phase: 'closed' });
    const takeover = await fetch(`${baseUrl}/v1/bots/${bot.id}/browser/takeover`, {
      method: 'POST',
    });
    expect(takeover.status).toBe(409);
    expect(await (await fetch(`${baseUrl}/v1/bots/not-a-bot/memory`)).status).toBe(404);
  });

  it('opens the browser after approval and then lets the user take over', async () => {
    const { baseUrl } = await start();
    const created = await fetch(`${baseUrl}/v1/bots`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Atlas' }),
    });
    const bot = (await created.json()) as { id: string };
    const response = await fetch(`${baseUrl}/v1/bots/${bot.id}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content: '/do browser_navigate https://example.com/docs' }),
    });
    const opened = await readUntil(response, (events) =>
      events.some((event) => event.type === 'approval.required'),
    );
    const approval = opened.events.find((event) => event.type === 'approval.required');
    if (approval?.type !== 'approval.required') {
      throw new Error('missing approval');
    }
    const decision = await fetch(`${baseUrl}/v1/approvals/${approval.approval.id}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ decision: 'approve_once' }),
    });
    expect(decision.status).toBe(200);
    const finished = await opened.finish();
    expect(finished.at(-1)).toMatchObject({
      type: 'chat.done',
      assistantMessage: { content: 'Opened https://example.com/docs.' },
    });
    const takeover = await fetch(`${baseUrl}/v1/bots/${bot.id}/browser/takeover`, {
      method: 'POST',
    });
    expect(takeover.status).toBe(200);
    expect(await takeover.json()).toMatchObject({ phase: 'taken_over' });
    const release = await fetch(`${baseUrl}/v1/bots/${bot.id}/browser/release`, {
      method: 'POST',
    });
    expect(release.status).toBe(200);
    expect(await release.json()).toMatchObject({ phase: 'running' });
    const again = await fetch(`${baseUrl}/v1/bots/${bot.id}/browser/release`, { method: 'POST' });
    expect(again.status).toBe(409);
  });
});

async function readUntil(
  response: Response,
  ready: (events: ServerEvent[]) => boolean,
): Promise<{ events: ServerEvent[]; finish: () => Promise<ServerEvent[]> }> {
  if (response.body === null) {
    throw new Error('missing stream');
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const events: ServerEvent[] = [];
  const pull = async (): Promise<void> => {
    const chunk = await reader.read();
    if (chunk.done) {
      return;
    }
    buffer += decoder.decode(chunk.value, { stream: true });
    const consumed = consumeSseBuffer(buffer);
    buffer = consumed.rest;
    events.push(...consumed.events);
  };
  while (!ready(events)) {
    const before = events.length;
    await pull();
    if (events.length === before) {
      break;
    }
  }
  return {
    events,
    finish: async () => {
      while (!events.some((event) => event.type === 'chat.done' || event.type === 'chat.error')) {
        const before = events.length;
        await pull();
        if (events.length === before) {
          break;
        }
      }
      return events;
    },
  };
}
