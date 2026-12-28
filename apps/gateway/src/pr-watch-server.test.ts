import { mkdtemp, rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ModelProvider } from './echo-provider.js';
import type { PrSnapshot, PrSource } from './pr-watch.js';
import { createGatewayServer, gatewayPrWatcher } from './server.js';
import { openBotStore, type BotStore } from './store.js';

const createdAt = '2026-12-03T10:00:00.000Z';
const dev = { id: '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6', name: 'Fauve Dev', createdAt };
const shipper = { id: '7a2d2f4b-8c3e-4d9f-8b21-22c3d4e5f607', name: 'Fauve Shipper', createdAt };

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

function pr(number: number, patch: Partial<PrSnapshot> = {}): PrSnapshot {
  return {
    number,
    title: `PR ${number}`,
    url: `https://github.com/examples/fauve/pull/${number}`,
    branch: `claude/branch-${number}`,
    base: 'master',
    fork: false,
    headSha: `sha${number}`,
    state: 'open',
    draft: false,
    mergeable: 'MERGEABLE',
    reviewDecision: '',
    checks: 'success',
    failedChecks: [],
    mergedAt: null,
    ...patch,
  };
}

async function until(check: () => boolean, ms = 5000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) {
      throw new Error('timed out');
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function start(
  provider: ModelProvider,
  open: PrSnapshot[],
): Promise<{ server: Server; store: BotStore }> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-pr-watch-server-'));
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  store.createBot(dev);
  store.createBot(shipper);
  const source: PrSource = {
    listOpen: async () => open,
    get: async () => null,
    merge: async () => undefined,
  };
  const server = createGatewayServer({
    store,
    provider,
    corsOrigin: 'http://localhost:4200',
    ids: () => crypto.randomUUID(),
    clock: () => new Date(),
    rateLimitMax: 100,
    rateLimitWindowMs: 10_000,
    bodyLimitBytes: 64 * 1024,
    backgroundJobs: false,
    prWatch: {
      config: {
        repo: 'examples/fauve',
        shipper: 'Fauve Shipper',
        dev: 'Fauve Dev',
        allOpen: true,
        everyMs: 0,
      },
      stateFile: path.join(dir, 'pr-watch.json'),
      source,
    },
  });
  cleanups.push(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    store.close();
    await rm(dir, { recursive: true, force: true });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  return { server, store };
}

describe('the PR watcher in the gateway (ADR 0223)', () => {
  it('starts a quiet turn in the shipper chat for a green PR; its note never stays', async () => {
    const heard: { botId: string; text: string }[] = [];
    const provider: ModelProvider = {
      id: 'echo',
      async *complete(turn) {
        heard.push({ botId: turn.botId ?? '', text: turn.messages.at(-1)?.content ?? '' });
        yield 'Merged #323.';
      },
    };
    const { server, store } = await start(provider, [pr(323)]);
    await until(() => heard.length === 1);
    expect(heard[0]?.botId).toBe(shipper.id);
    expect(heard[0]?.text).toContain('examples/fauve PR #323 is green and mergeable.');
    await until(() => store.listMessages(shipper.id).length === 1);
    expect(store.listMessages(shipper.id).map((row) => row.content)).toEqual(['Merged #323.']);
    await gatewayPrWatcher(server)?.poll();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(heard).toHaveLength(1);
  });

  it('leaves nothing in the chat when the golem answers NO_REPLY', async () => {
    let turns = 0;
    const provider: ModelProvider = {
      id: 'echo',
      async *complete() {
        turns += 1;
        yield 'NO_REPLY';
      },
    };
    const { store } = await start(provider, [pr(5, { checks: 'failure', failedChecks: ['ci'] })]);
    await until(() => turns === 1);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(store.listMessages(dev.id)).toEqual([]);
  });
});
