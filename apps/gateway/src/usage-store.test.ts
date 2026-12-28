import { mkdtemp, rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseServerSettings } from '@fauve/shared';
import { parseUsageRecordPage, parseUsageSummary, type UsageRecord } from '@fauve/shared/usage';
import { afterEach, describe, expect, it } from 'vitest';
import { EchoModelProvider } from './echo-provider.js';
import { createGatewayServer } from './server.js';
import { openBotStore, type BotStore } from './store.js';

const alice = 'aaaaaaaa-0000-4000-8000-000000000001';
const bob = 'aaaaaaaa-0000-4000-8000-000000000002';
const gatewayToken = 'usage-test-token';
const may = { from: '2026-05-01T00:00:00.000Z', to: '2026-06-01T00:00:00.000Z' };

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

async function freshStore(): Promise<BotStore> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-usage-store-'));
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  store.createBot({ id: alice, name: 'Alice', createdAt: '2026-05-01T00:00:00.000Z' });
  store.createBot({ id: bob, name: 'Bob', createdAt: '2026-05-01T00:00:00.000Z' });
  cleanups.push(async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  });
  return store;
}

let next = 0;
function record(fields: Partial<UsageRecord>): UsageRecord {
  next += 1;
  return {
    id: `rec-${String(next).padStart(4, '0')}`,
    at: '2026-05-10T12:00:00.000Z',
    provider: 'claude',
    model: 'sonnet',
    golemId: alice,
    golemName: 'Alice',
    sessionId: null,
    roomId: null,
    trigger: 'owner',
    cardId: null,
    routineId: null,
    task: 'a task',
    outcome: 'completed',
    inputTokens: 100,
    outputTokens: 10,
    cacheReadTokens: null,
    cacheWriteTokens: null,
    totalTokens: 110,
    cost: null,
    costCurrency: null,
    durationMs: 1000,
    ...fields,
  };
}

describe('the usage summary', () => {
  it('sums each provider, keeps null for counts no turn reported, and counts outcomes', async () => {
    const store = await freshStore();
    store.recordUsage(record({ cost: 0.1, costCurrency: 'USD' }));
    store.recordUsage(record({ inputTokens: 50, totalTokens: 60, cost: 0.2, costCurrency: 'USD' }));
    store.recordUsage(
      record({ outcome: 'failed', inputTokens: null, outputTokens: null, totalTokens: null }),
    );
    store.recordUsage(
      record({ provider: 'opencode', model: 'glm', cacheReadTokens: 900, outcome: 'cancelled' }),
    );
    store.recordUsage(
      record({
        provider: 'echo',
        model: null,
        inputTokens: null,
        outputTokens: null,
        totalTokens: null,
      }),
    );
    const summary = store.usageSummary({ ...may, groupBy: 'provider' });
    expect(parseUsageSummary(summary).success).toBe(true);
    expect(summary.groups.map((group) => group.key)).toEqual(['claude', 'opencode', 'echo']);
    expect(summary.groups[0]).toMatchObject({
      turns: 3,
      unreported: 1,
      failed: 1,
      cancelled: 0,
      inputTokens: 150,
      outputTokens: 20,
      cacheReadTokens: null,
      totalTokens: 170,
      durationMs: 3000,
      costCurrency: 'USD',
    });
    expect(summary.groups[0]?.cost).toBeCloseTo(0.3);
    expect(summary.groups[1]).toMatchObject({ cancelled: 1, cacheReadTokens: 900, cost: null });
    expect(summary.groups[2]).toMatchObject({
      unreported: 1,
      inputTokens: null,
      totalTokens: null,
    });
    expect(summary.totals).toMatchObject({ turns: 5, unreported: 2, inputTokens: 250 });
  });

  it('sums no cost across two currencies', async () => {
    const store = await freshStore();
    store.recordUsage(record({ cost: 1, costCurrency: 'USD' }));
    store.recordUsage(record({ cost: 1, costCurrency: 'EUR' }));
    const summary = store.usageSummary({ ...may, groupBy: 'provider' });
    expect(summary.groups[0]).toMatchObject({ cost: null, costCurrency: null });
  });

  it('groups by golem under its name, by session per golem, by model, trigger, and day', async () => {
    const store = await freshStore();
    store.recordUsage(record({ at: '2026-05-02T08:00:00.000Z', sessionId: 's-1' }));
    store.recordUsage(record({ at: '2026-05-02T09:00:00.000Z', sessionId: 's-1' }));
    store.recordUsage(record({ at: '2026-05-03T09:00:00.000Z' }));
    store.recordUsage(
      record({
        at: '2026-05-03T10:00:00.000Z',
        golemId: bob,
        golemName: 'Bob',
        trigger: 'ask_bot',
        model: 'opus',
        totalTokens: 1000,
      }),
    );
    store.recordUsage(
      record({ at: '2026-05-04T10:00:00.000Z', golemId: 'gone', golemName: 'Ghost' }),
    );
    const golems = store.usageSummary({ ...may, groupBy: 'golem' });
    expect(golems.groups.map((group) => [group.key, group.label, group.turns])).toEqual([
      [bob, 'Bob', 1],
      [alice, 'Alice', 3],
      ['gone', 'Ghost', 1],
    ]);
    const sessions = store.usageSummary({ ...may, groupBy: 'session' });
    expect(
      sessions.groups.map((group) => [group.golemId, group.key, group.label, group.turns]),
    ).toEqual([
      [bob, null, 'Bob', 1],
      [alice, 's-1', 'Alice', 2],
      [alice, null, 'Alice', 1],
      ['gone', null, 'Ghost', 1],
    ]);
    const models = store.usageSummary({ ...may, groupBy: 'model' });
    expect(models.groups.map((group) => [group.key, group.totalTokens])).toEqual([
      ['opus', 1000],
      ['sonnet', 440],
    ]);
    const triggers = store.usageSummary({ ...may, groupBy: 'trigger' });
    expect(triggers.groups.map((group) => group.key)).toEqual(['ask_bot', 'owner']);
    const days = store.usageSummary({ ...may, groupBy: 'day' });
    expect(days.groups.map((group) => [group.key, group.turns])).toEqual([
      ['2026-05-02', 2],
      ['2026-05-03', 2],
      ['2026-05-04', 1],
    ]);
  });

  it('reads only the window and the filters', async () => {
    const store = await freshStore();
    store.recordUsage(record({ at: '2026-04-30T23:59:59.999Z' }));
    store.recordUsage(record({ at: '2026-05-01T00:00:00.000Z' }));
    store.recordUsage(record({ at: '2026-06-01T00:00:00.000Z' }));
    store.recordUsage(record({ golemId: bob, golemName: 'Bob', provider: 'gemini' }));
    expect(store.usageSummary({ ...may, groupBy: 'day' }).totals.turns).toBe(2);
    expect(store.usageSummary({ ...may, groupBy: 'day', golemId: bob }).totals.turns).toBe(1);
    expect(store.usageSummary({ ...may, groupBy: 'day', provider: 'claude' }).totals.turns).toBe(1);
    expect(store.usageSummary({ ...may, groupBy: 'day', trigger: 'card' }).totals).toMatchObject({
      turns: 0,
      inputTokens: null,
      durationMs: 0,
    });
  });
});

describe('the usage records', () => {
  it('pages newest first without skipping or repeating a record', async () => {
    const store = await freshStore();
    for (let index = 0; index < 5; index += 1) {
      store.recordUsage(record({ at: `2026-05-0${index + 1}T10:00:00.000Z` }));
    }
    store.recordUsage(record({ at: '2026-05-03T10:00:00.000Z' }));
    const seen: string[] = [];
    let cursor: string | undefined;
    for (;;) {
      const page = store.usageRecords({ ...may, limit: 2, ...(cursor ? { cursor } : {}) });
      expect(page).not.toBeNull();
      expect(parseUsageRecordPage(page).success).toBe(true);
      seen.push(...(page?.records.map((entry) => entry.at) ?? []));
      if (page?.nextCursor == null) {
        break;
      }
      cursor = page.nextCursor;
    }
    expect(seen).toEqual([
      '2026-05-05T10:00:00.000Z',
      '2026-05-04T10:00:00.000Z',
      '2026-05-03T10:00:00.000Z',
      '2026-05-03T10:00:00.000Z',
      '2026-05-02T10:00:00.000Z',
      '2026-05-01T10:00:00.000Z',
    ]);
    expect(store.usageRecords({ ...may, limit: 2, cursor: 'not-a-cursor' })).toBeNull();
  });

  it('filters by golem, provider, and session', async () => {
    const store = await freshStore();
    store.recordUsage(record({ sessionId: 's-1' }));
    store.recordUsage(record({ golemId: bob, provider: 'vibe' }));
    expect(store.usageRecords({ ...may, limit: 10, golemId: bob })?.records).toHaveLength(1);
    expect(store.usageRecords({ ...may, limit: 10, provider: 'vibe' })?.records).toHaveLength(1);
    expect(store.usageRecords({ ...may, limit: 10, sessionId: 's-1' })?.records).toHaveLength(1);
  });
});

describe('the usage retention', () => {
  it('keeps 90 days by default, and the setting it is given', async () => {
    const store = await freshStore();
    const now = new Date('2026-09-01T00:00:00.000Z');
    store.recordUsage(record({ id: 'old', at: '2026-05-01T00:00:00.000Z' }));
    store.recordUsage(record({ id: 'kept', at: '2026-06-10T00:00:00.000Z' }));
    expect(store.pruneUsage(now)).toBe(1);
    const all = { from: '2000-01-01T00:00:00.000Z', to: '2100-01-01T00:00:00.000Z', limit: 10 };
    expect(store.usageRecords(all)?.records.map((entry) => entry.id)).toEqual(['kept']);
    store.writeSettings({ usageRetentionDays: 365 });
    store.recordUsage(record({ id: 'year', at: '2025-12-01T00:00:00.000Z' }));
    expect(store.pruneUsage(now)).toBe(0);
  });

  it('prunes as it records, at most once an hour', async () => {
    const store = await freshStore();
    store.recordUsage(record({ id: 'ancient', at: '2025-01-01T00:00:00.000Z' }));
    store.recordUsage(record({ id: 'today', at: '2026-05-10T00:00:00.000Z' }));
    const all = { from: '2000-01-01T00:00:00.000Z', to: '2100-01-01T00:00:00.000Z', limit: 10 };
    expect(store.usageRecords(all)?.records.map((entry) => entry.id)).toEqual(['today']);
  });
});

async function startGateway(): Promise<{ baseUrl: string; store: BotStore }> {
  const store = await freshStore();
  const server = createGatewayServer({
    store,
    provider: new EchoModelProvider(),
    corsOrigin: 'http://localhost:4200',
    ids: () => crypto.randomUUID(),
    clock: () => new Date('2026-05-20T09:00:00.000Z'),
    now: () => new Date('2026-05-20T10:00:00.000Z'),
    rateLimitMax: 1000,
    rateLimitWindowMs: 10_000,
    bodyLimitBytes: 64 * 1024,
    token: gatewayToken,
    peerAddress: () => '100.64.0.7',
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  cleanups.unshift(
    () =>
      new Promise<void>((resolve, reject) => {
        (server as Server).closeAllConnections();
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  );
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('no port');
  }
  return { baseUrl: `http://127.0.0.1:${address.port}`, store };
}

function call(
  baseUrl: string,
  method: string,
  route: string,
  body?: unknown,
  token = gatewayToken,
) {
  return fetch(`${baseUrl}${route}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

describe('the usage routes', () => {
  it("record the owner's chat turn and answer its summary and records", async () => {
    const { baseUrl } = await startGateway();
    const sent = await call(baseUrl, 'POST', `/v1/bots/${alice}/messages`, {
      content: 'Summarize my week',
    });
    expect(sent.status).toBeLessThan(300);
    await sent.text();
    const summary = await call(baseUrl, 'GET', '/v1/usage/summary?groupBy=golem&to=2026-05-20');
    expect(summary.status).toBe(200);
    const parsed = parseUsageSummary(await summary.json());
    expect(parsed.success && parsed.data.groups).toEqual([
      expect.objectContaining({ key: alice, label: 'Alice', turns: 1, unreported: 1 }),
    ]);
    const page = await call(
      baseUrl,
      'GET',
      `/v1/usage/records?from=2026-05-20&to=2026-05-20&golem=${alice}&provider=echo&limit=10`,
    );
    expect(page.status).toBe(200);
    const records = parseUsageRecordPage(await page.json());
    expect(records.success && records.data.records).toEqual([
      expect.objectContaining({
        task: 'Summarize my week',
        trigger: 'owner',
        outcome: 'completed',
      }),
    ]);
  });

  it('refuse a bad query', async () => {
    const { baseUrl } = await startGateway();
    for (const query of [
      '/v1/usage/summary?groupBy=planet',
      '/v1/usage/summary?from=2026-05-03&to=2026-05-01',
      '/v1/usage/summary?from=yesterday',
      '/v1/usage/summary?golem=a&golem=b',
      '/v1/usage/records?limit=0',
      '/v1/usage/records?limit=501',
      '/v1/usage/records?cursor=nope',
      '/v1/usage/records?secret=1',
    ]) {
      const answer = await call(baseUrl, 'GET', query);
      expect([query, answer.status]).toEqual([query, 400]);
      expect(await answer.json()).toMatchObject({ error: { code: 'invalid_usage_query' } });
    }
    expect((await call(baseUrl, 'GET', '/v1/usage/summary', undefined, 'wrong')).status).toBe(401);
  });

  it('are the owner’s alone', async () => {
    const { baseUrl } = await startGateway();
    const member = (await (await call(baseUrl, 'POST', '/v1/members', { name: 'Ana' })).json()) as {
      id: string;
    };
    await (
      await call(baseUrl, 'PATCH', `/v1/members/${member.id}`, {
        permissions: ['golems.chat', 'golems.configure'],
        golemIds: [alice],
        acknowledgeHostAccess: true,
      })
    ).text();
    const { code } = (await (
      await call(baseUrl, 'POST', `/v1/members/${member.id}/pairing`, {
        name: 'Phone',
        platform: 'ios',
      })
    ).json()) as { code: string };
    const { token } = (await (
      await fetch(`${baseUrl}/v1/pairing/redeem`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code }),
      })
    ).json()) as { token: string };
    expect((await call(baseUrl, 'GET', '/v1/usage/summary', undefined, token)).status).toBe(403);
    expect((await call(baseUrl, 'GET', '/v1/usage/records', undefined, token)).status).toBe(403);
  });

  it('keep the retention as a server setting, never under 90 days', async () => {
    const { baseUrl } = await startGateway();
    const read = async () => {
      const parsed = parseServerSettings(await (await call(baseUrl, 'GET', '/v1/settings')).json());
      return parsed.success ? parsed.data.usageRetentionDays : null;
    };
    expect(await read()).toBe(90);
    expect((await call(baseUrl, 'PATCH', '/v1/settings', { usageRetentionDays: 30 })).status).toBe(
      400,
    );
    expect((await call(baseUrl, 'PATCH', '/v1/settings', { usageRetentionDays: 180 })).status).toBe(
      200,
    );
    expect(await read()).toBe(180);
    expect(
      (await call(baseUrl, 'PATCH', '/v1/settings', { usageRetentionDays: null })).status,
    ).toBe(200);
    expect(await read()).toBe(90);
  });
});
