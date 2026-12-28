import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseTokenUsageReport } from '@fauve/shared/token-usage';
import { promptUsage } from './acp-provider.js';
import { runChatTurn } from './chat-turn.js';
import {
  EchoModelProvider,
  type ModelChunk,
  type ModelProvider,
  type ModelTurn,
} from './echo-provider.js';
import { parseOllamaNdjson } from './ollama-provider.js';
import { openBotStore, type BotStore } from './store.js';
import type { TokenUsageRecord } from './token-usage-store.js';
import {
  shortTitle,
  tokenUsageReport,
  tokenUsageSessionPage,
  usageKind,
  usageRecord,
  type UsageTurn,
} from './token-usage.js';

const bot = {
  id: '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6',
  name: 'Nimbus',
  createdAt: '2026-12-01T00:00:00.000Z',
};
const other = {
  id: '11111111-2222-4333-8444-555555555555',
  name: 'Pebble',
  createdAt: '2026-12-01T00:00:00.000Z',
};

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function freshStore(): Promise<BotStore> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-usage-'));
  dirs.push(dir);
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  store.createBot(bot);
  store.createBot(other);
  return store;
}

function row(overrides: Partial<TokenUsageRecord>): TokenUsageRecord {
  return {
    at: '2026-12-07T10:00:00.000Z',
    botId: bot.id,
    golemName: bot.name,
    provider: 'claude',
    model: 'sonnet',
    kind: 'chat',
    sessionKey: 'agent:s1',
    title: 'Fix the build',
    inputTokens: 100,
    outputTokens: 20,
    cacheReadTokens: 1000,
    cacheWriteTokens: null,
    ...overrides,
  };
}

const noSecrets = { redactableSecretsFor: () => new Map<string, string>() };

const baseTurn: UsageTurn = {
  botId: bot.id,
  golemName: bot.name,
  requestId: 'req-1',
  content: 'Hello',
  provider: 'claude',
  model: null,
};

describe('token usage store', () => {
  it('sums each count over the turns that reported it, and keeps unknown as null', async () => {
    const store = await freshStore();
    store.recordTokenUsage(row({}));
    store.recordTokenUsage(
      row({
        at: '2026-12-07T11:00:00.000Z',
        title: 'Later words',
        inputTokens: 50,
        outputTokens: 5,
        cacheReadTokens: null,
        cacheWriteTokens: 7,
      }),
    );
    store.recordTokenUsage(
      row({
        at: '2026-12-06T09:00:00.000Z',
        botId: other.id,
        golemName: other.name,
        provider: 'echo',
        model: null,
        sessionKey: 'chat:p',
        title: 'Hi',
        inputTokens: null,
        outputTokens: null,
        cacheReadTokens: null,
        cacheWriteTokens: null,
      }),
    );
    const usage = store.tokenUsage(null, '2026-12-08T00:00:00.000Z');
    expect(usage.totals).toEqual({
      turns: 3,
      unknownTurns: 1,
      inputTokens: 150,
      outputTokens: 25,
      cacheReadTokens: 1000,
      cacheWriteTokens: 7,
      totalTokens: 1182,
    });
    expect(usage.byProvider.map((entry) => [entry.provider, entry.totalTokens])).toEqual([
      ['claude', 1182],
      ['echo', null],
    ]);
    expect(usage.byGolem.map((entry) => [entry.name, entry.turns])).toEqual([
      ['Nimbus', 2],
      ['Pebble', 1],
    ]);
    expect(usage.sessions[0]).toMatchObject({
      key: 'agent:s1',
      golemName: 'Nimbus',
      title: 'Fix the build',
      kind: 'chat',
      provider: 'claude',
      model: 'sonnet',
      firstAt: '2026-12-07T10:00:00.000Z',
      lastAt: '2026-12-07T11:00:00.000Z',
      turns: 2,
    });
    expect(usage.sessions[1]).toMatchObject({ key: 'chat:p', model: null, totalTokens: null });
    expect(usage.daily.map((day) => [day.day, day.turns])).toEqual([
      ['2026-12-06', 1],
      ['2026-12-07', 2],
    ]);
  });

  it('counts only the turns inside the range', async () => {
    const store = await freshStore();
    store.recordTokenUsage(row({ at: '2026-11-01T00:00:00.000Z' }));
    store.recordTokenUsage(row({ at: '2026-12-07T00:00:00.000Z' }));
    const usage = store.tokenUsage('2026-12-01T00:00:00.000Z', '2026-12-08T00:00:00.000Z');
    expect(usage.totals.turns).toBe(1);
    const empty = store.tokenUsage('2027-01-01T00:00:00.000Z', '2027-02-01T00:00:00.000Z');
    expect(empty.totals).toEqual({
      turns: 0,
      unknownTurns: 0,
      inputTokens: null,
      outputTokens: null,
      cacheReadTokens: null,
      cacheWriteTokens: null,
      totalTokens: null,
    });
    expect(empty.sessions).toEqual([]);
  });

  it('drops a deleted golem’s rows with it, and keeps the others', async () => {
    const store = await freshStore();
    store.recordTokenUsage(row({}));
    store.recordTokenUsage(row({ botId: other.id, golemName: other.name }));
    store.deleteBot(bot.id);
    const left = store.tokenUsage(null, '2027-01-01T00:00:00.000Z');
    expect(left.byGolem.map((entry) => entry.name)).toEqual(['Pebble']);
  });
});

describe('token usage aggregates for the dashboard (ADR 0262)', () => {
  it('sums each UTC hour and each kind, and counts every session', async () => {
    const store = await freshStore();
    store.recordTokenUsage(row({ at: '2026-12-07T10:05:00.000Z' }));
    store.recordTokenUsage(row({ at: '2026-12-07T10:55:00.000Z', inputTokens: 1 }));
    store.recordTokenUsage(
      row({ at: '2026-12-07T13:00:00.000Z', kind: 'routine', sessionKey: 'routine:r1' }),
    );
    store.recordTokenUsage(
      row({ at: '2026-12-07T14:00:00.000Z', kind: 'routine', sessionKey: 'routine:r2' }),
    );
    const usage = store.tokenUsage(null, '2026-12-08T00:00:00.000Z');
    expect(usage.hourly.map((hour) => [hour.hour, hour.turns, hour.inputTokens])).toEqual([
      ['2026-12-07T10', 2, 101],
      ['2026-12-07T13', 1, 100],
      ['2026-12-07T14', 1, 100],
    ]);
    expect(usage.byKind.map((kind) => [kind.kind, kind.sessions, kind.turns])).toEqual([
      ['routine', 2, 2],
      ['chat', 1, 2],
    ]);
    expect(usage.sessionCount).toBe(3);
  });
});

describe('token usage session pages (ADR 0262)', () => {
  const now = new Date('2026-12-08T12:00:00.000Z');
  const all = (query: Record<string, string>): URLSearchParams =>
    new URLSearchParams({ period: 'all', ...query });

  async function seeded(count: number): Promise<BotStore> {
    const store = await freshStore();
    for (let index = 0; index < count; index += 1) {
      const minute = String(index % 60).padStart(2, '0');
      const hour = String(Math.floor(index / 60) % 24).padStart(2, '0');
      store.recordTokenUsage(
        row({
          at: `2026-12-0${1 + (index % 7)}T${hour}:${minute}:00.000Z`,
          botId: index % 2 === 0 ? bot.id : other.id,
          golemName: index % 2 === 0 ? bot.name : other.name,
          provider: index % 3 === 0 ? 'codex' : 'claude',
          sessionKey: `session:${index}`,
          kind: 'session',
          title: `Task ${String(index).padStart(4, '0')}`,
          inputTokens: (index * 37) % 1000,
          outputTokens: index % 5 === 0 ? null : 10,
          cacheReadTokens: null,
          cacheWriteTokens: null,
        }),
      );
    }
    return store;
  }

  it('pages through every session once, in the order asked, with the total', async () => {
    const store = await seeded(1234);
    for (const sort of ['tokens', 'date', 'golem', 'title', 'provider']) {
      for (const order of ['asc', 'desc']) {
        const seen: string[] = [];
        let total = 0;
        for (let offset = 0; offset < 1234; offset += 500) {
          const page = tokenUsageSessionPage(
            store,
            all({ sort, order, offset: String(offset), limit: '500' }),
            now,
          );
          total = page?.total ?? -1;
          seen.push(...(page?.sessions ?? []).map((session) => session.key));
        }
        expect(total).toBe(1234);
        expect(new Set(seen).size).toBe(1234);
      }
    }
    const byTitle = tokenUsageSessionPage(
      store,
      all({ sort: 'title', order: 'asc', limit: '3' }),
      now,
    );
    expect(byTitle?.sessions.map((session) => session.title)).toEqual([
      'Task 0000',
      'Task 0001',
      'Task 0002',
    ]);
    const newest = tokenUsageSessionPage(store, all({ sort: 'date', limit: '2' }), now);
    const [first, second] = newest?.sessions ?? [];
    expect((first?.lastAt ?? '') >= (second?.lastAt ?? '')).toBe(true);
  });

  it('reads the next pages from the first page’s snapshot while golems keep spending', async () => {
    const store = await seeded(10);
    const first = tokenUsageSessionPage(store, all({ sort: 'date', limit: '5' }), now);
    expect(first?.total).toBe(10);
    store.recordTokenUsage(row({ at: '2026-12-08T11:00:00.000Z', sessionKey: 'session:new' }));
    const second = tokenUsageSessionPage(
      store,
      all({ sort: 'date', limit: '5', offset: '5', upTo: String(first?.snapshot) }),
      now,
    );
    expect(second?.total).toBe(10);
    const keys = [...(first?.sessions ?? []), ...(second?.sessions ?? [])].map((s) => s.key);
    expect(new Set(keys).size).toBe(10);
    expect(keys).not.toContain('session:new');
    const fresh = tokenUsageSessionPage(store, all({ sort: 'date', limit: '1' }), now);
    expect(fresh?.total).toBe(11);
    expect(fresh?.sessions[0]?.key).toBe('session:new');
    expect(fresh?.snapshot).toBeGreaterThan(first?.snapshot ?? 0);
  });

  it('keeps an unknown total last, whichever way tokens sort', async () => {
    const store = await freshStore();
    store.recordTokenUsage(row({ sessionKey: 'a', inputTokens: 5, outputTokens: null }));
    store.recordTokenUsage(
      row({
        sessionKey: 'b',
        inputTokens: null,
        outputTokens: null,
        cacheReadTokens: null,
        cacheWriteTokens: null,
      }),
    );
    store.recordTokenUsage(row({ sessionKey: 'c', inputTokens: 900 }));
    const keys = (order: string): string[] =>
      (tokenUsageSessionPage(store, all({ sort: 'tokens', order }), now)?.sessions ?? []).map(
        (session) => session.key,
      );
    expect(keys('desc')).toEqual(['c', 'a', 'b']);
    expect(keys('asc')).toEqual(['a', 'c', 'b']);
  });

  it('filters by search, golem, provider and a start time', async () => {
    const store = await seeded(60);
    const search = tokenUsageSessionPage(store, all({ q: 'Task 001' }), now);
    expect(search?.total).toBe(10);
    expect(tokenUsageSessionPage(store, all({ q: '%' }), now)?.total).toBe(0);
    expect(tokenUsageSessionPage(store, all({ q: 'pebble' }), now)?.total).toBe(30);
    expect(tokenUsageSessionPage(store, all({ golem: bot.id }), now)?.total).toBe(30);
    expect(tokenUsageSessionPage(store, all({ provider: 'codex' }), now)?.total).toBe(20);
    expect(
      tokenUsageSessionPage(store, all({ golem: other.id, provider: 'codex' }), now)?.total,
    ).toBe(10);
    const today = tokenUsageSessionPage(store, all({ since: '2026-12-07T00:00:00.000Z' }), now);
    expect(today?.total).toBe(8);
    expect(today?.sessions.every((session) => session.firstAt >= '2026-12-07')).toBe(true);
    const week = tokenUsageSessionPage(
      store,
      new URLSearchParams({ period: '7d', since: '2020-01-01T00:00:00.000Z' }),
      now,
    );
    expect(week?.total).toBe(
      tokenUsageSessionPage(store, new URLSearchParams({ period: '7d' }), now)?.total,
    );
    expect(tokenUsageSessionPage(store, all({ offset: '100' }), now)).toMatchObject({
      total: 60,
      offset: 100,
      sessions: [],
    });
  });

  it('refuses a query it does not understand', async () => {
    const store = await freshStore();
    for (const query of [
      { period: '1y' },
      { sort: 'cost' },
      { order: 'up' },
      { offset: '-1' },
      { offset: '1.5' },
      { limit: '0' },
      { limit: '501' },
      { since: 'yesterday' },
      { q: 'x'.repeat(101) },
      { golem: '' },
      { upTo: 'latest' },
    ]) {
      expect(tokenUsageSessionPage(store, all(query), now), JSON.stringify(query)).toBeNull();
    }
  });
});

describe('token usage records', () => {
  it('names the kind of each turn', () => {
    expect(usageKind(baseTurn)).toBe('chat');
    expect(usageKind({ ...baseTurn, session: { id: 's', title: 'T' } })).toBe('session');
    expect(usageKind({ ...baseTurn, routine: true })).toBe('routine');
    expect(usageKind({ ...baseTurn, routine: true, channel: true })).toBe('channel');
    expect(usageKind({ ...baseTurn, askedBy: 'Ada' })).toBe('asked');
    expect(usageKind({ ...baseTurn, wake: true })).toBe('other');
    expect(usageKind({ ...baseTurn, reaction: true })).toBe('other');
  });

  it('keeps one short line of the owner’s words, never more', () => {
    expect(shortTitle('\n  first   line  \nsecond line')).toBe('first line');
    expect(shortTitle('x'.repeat(200))).toHaveLength(60);
    expect(shortTitle('x'.repeat(200)).endsWith('…')).toBe(true);
    expect(shortTitle('   ')).toBe('');
  });

  it('groups each kind under its own key and title', () => {
    const at = '2026-12-07T00:00:00.000Z';
    const usage = {
      inputTokens: 1,
      outputTokens: 2,
      cacheReadTokens: null,
      cacheWriteTokens: null,
    };
    expect(
      usageRecord(
        noSecrets,
        { ...baseTurn, content: 'Message sent from: Mac\n\nPlan the trip', agentSessionId: 'a1' },
        usage,
        at,
      ),
    ).toEqual({
      at,
      botId: bot.id,
      golemName: 'Nimbus',
      provider: 'claude',
      model: null,
      kind: 'chat',
      sessionKey: 'agent:a1',
      title: 'Plan the trip',
      inputTokens: 1,
      outputTokens: 2,
      cacheReadTokens: null,
      cacheWriteTokens: null,
    });
    const pick = (turn: UsageTurn) => {
      const record = usageRecord(noSecrets, turn, null, at);
      return [record.sessionKey, record.title, record.inputTokens];
    };
    expect(pick({ ...baseTurn, content: '' })).toEqual(['chat:' + bot.id, 'Chat', null]);
    expect(pick({ ...baseTurn, session: { id: 's1', title: 'Refactor' } })).toEqual([
      'session:s1',
      'Refactor',
      null,
    ]);
    expect(pick({ ...baseTurn, session: { id: 's1', title: '' } })).toEqual([
      'session:s1',
      'Untitled session',
      null,
    ]);
    expect(pick({ ...baseTurn, routine: true, routineName: 'Morning news' })).toEqual([
      'routine:req-1',
      'Morning news',
      null,
    ]);
    expect(pick({ ...baseTurn, routine: true })).toEqual(['routine:req-1', 'Routine run', null]);
    expect(pick({ ...baseTurn, askedBy: 'Ada' })).toEqual(['asked:req-1', 'Asked by Ada', null]);
    expect(pick({ ...baseTurn, channel: true })).toEqual(['channel:req-1', 'Channel turn', null]);
    expect(pick({ ...baseTurn, wake: true })).toEqual([
      'other:req-1',
      'Background work finished',
      null,
    ]);
    expect(pick({ ...baseTurn, reaction: true })).toEqual(['other:req-1', 'Reaction', null]);
  });

  it('never keeps a secret value the owner typed in the title', () => {
    const vault = { redactableSecretsFor: () => new Map([['GITHUB', 'ghp_supersecretvalue']]) };
    const record = usageRecord(
      vault,
      { ...baseTurn, content: 'use ghp_supersecretvalue now' },
      null,
      '2026-12-07T00:00:00.000Z',
    );
    expect(record.title).toBe('use {{secrets.GITHUB}} now');
  });

  it('answers a period report, and refuses an unknown period', async () => {
    const store = await freshStore();
    store.recordTokenUsage(row({ at: '2026-12-07T23:59:59.999Z' }));
    store.recordTokenUsage(row({ at: '2026-10-01T00:00:00.000Z' }));
    const now = new Date('2026-12-08T00:00:00.000Z');
    const week = tokenUsageReport(store, '7d', now);
    expect(week?.from).toBe('2026-12-01T00:00:00.000Z');
    expect(week?.totals.turns).toBe(1);
    expect(parseTokenUsageReport(week).success).toBe(true);
    expect(tokenUsageReport(store, 'all', now)?.totals.turns).toBe(2);
    expect(tokenUsageReport(store, null, now)?.period).toBe('30d');
    expect(tokenUsageReport(store, '1y', now)).toBeNull();
  });
});

describe('the dashboard filter (ADR 0268)', () => {
  const now = new Date('2026-12-08T00:00:00.000Z');
  const third = {
    id: '99999999-2222-4333-8444-555555555555',
    name: 'Flint',
    createdAt: '2026-12-01T00:00:00.000Z',
  };

  async function seeded(): Promise<BotStore> {
    const store = await freshStore();
    store.createBot(third);
    store.recordTokenUsage(row({}));
    store.recordTokenUsage(
      row({
        kind: 'routine',
        sessionKey: 'routine:brief',
        title: 'Morning brief',
        inputTokens: 10,
        outputTokens: null,
        cacheReadTokens: null,
      }),
    );
    store.recordTokenUsage(
      row({
        at: '2026-12-06T08:00:00.000Z',
        botId: other.id,
        golemName: other.name,
        provider: 'codex',
        kind: 'routine',
        sessionKey: 'routine:mail',
        title: 'Mail sweep',
        inputTokens: 20,
        outputTokens: null,
        cacheReadTokens: null,
      }),
    );
    store.recordTokenUsage(
      row({
        botId: third.id,
        golemName: third.name,
        kind: 'session',
        sessionKey: 'agent:f1',
        title: 'Refactor',
        inputTokens: 40,
        outputTokens: null,
        cacheReadTokens: null,
      }),
    );
    return store;
  }

  function report(store: BotStore, query: Record<string, string | string[]>) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      for (const one of Array.isArray(value) ? value : [value]) {
        params.append(key, one);
      }
    }
    return tokenUsageReport(store, 'all', now, params);
  }

  it('keeps only the routines, or every turn but the routines', async () => {
    const store = await seeded();
    const routines = report(store, { type: 'routines' });
    expect(routines?.totals.turns).toBe(2);
    expect(routines?.totals.totalTokens).toBe(30);
    expect(routines?.byKind.map((row) => row.kind)).toEqual(['routine']);
    expect(routines?.sessions.map((row) => row.title).sort()).toEqual([
      'Mail sweep',
      'Morning brief',
    ]);
    expect(routines?.sessionCount).toBe(2);
    expect(routines?.byProvider.map((row) => row.provider).sort()).toEqual(['claude', 'codex']);

    const sessions = report(store, { type: 'sessions' });
    expect(sessions?.totals.turns).toBe(2);
    expect(sessions?.byKind.map((row) => row.kind).sort()).toEqual(['chat', 'session']);
    expect(sessions?.totals.totalTokens).toBe(1160);

    expect(report(store, { type: 'all' })?.totals.turns).toBe(4);
    expect(report(store, {})?.totals.turns).toBe(4);
  });

  it('narrows every figure to the golems picked, and combines with the type', async () => {
    const store = await seeded();
    const two = report(store, { golem: [bot.id, other.id] });
    expect(two?.totals.turns).toBe(3);
    expect(two?.daily.map((day) => day.day)).toEqual(['2026-12-06', '2026-12-07']);
    expect(two?.hourly.reduce((sum, hour) => sum + hour.turns, 0)).toBe(3);
    expect(two?.sessions.every((row) => row.botId !== third.id)).toBe(true);

    const both = report(store, { type: 'routines', golem: bot.id });
    expect(both?.totals.turns).toBe(1);
    expect(both?.totals.totalTokens).toBe(10);
    expect(both?.sessions.map((row) => row.title)).toEqual(['Morning brief']);

    const none = report(store, { type: 'routines', golem: third.id });
    expect(none?.totals.turns).toBe(0);
    expect(none?.sessions).toEqual([]);
    expect(none?.daily).toEqual([]);
    expect(parseTokenUsageReport(none).success).toBe(true);
  });

  it('lists every golem the type keeps under By golem, picked or not', async () => {
    const store = await seeded();
    const picked = report(store, { golem: bot.id });
    expect(picked?.byGolem.map((row) => row.name).sort()).toEqual(['Flint', 'Nimbus', 'Pebble']);
    const routines = report(store, { type: 'routines', golem: bot.id });
    expect(routines?.byGolem.map((row) => row.name).sort()).toEqual(['Nimbus', 'Pebble']);
    expect(routines?.byGolem.find((row) => row.name === 'Nimbus')?.totalTokens).toBe(10);
  });

  it('filters the session pages the same way', async () => {
    const store = await seeded();
    const page = (query: Record<string, string | string[]>) => {
      const params = new URLSearchParams({ period: 'all' });
      for (const [key, value] of Object.entries(query)) {
        for (const one of Array.isArray(value) ? value : [value]) {
          params.append(key, one);
        }
      }
      return tokenUsageSessionPage(store, params, now);
    };
    expect(page({ type: 'routines' })?.total).toBe(2);
    expect(page({ type: 'sessions' })?.total).toBe(2);
    expect(page({ golem: [bot.id, third.id] })?.total).toBe(3);
    expect(page({ type: 'sessions', golem: [bot.id, other.id] })?.total).toBe(1);
  });

  it('refuses an unknown type, an empty golem, or too many golems', async () => {
    const store = await seeded();
    expect(report(store, { type: 'chats' })).toBeNull();
    expect(report(store, { golem: '' })).toBeNull();
    expect(
      report(store, { golem: Array.from({ length: 51 }, (_, index) => `g${index}`) }),
    ).toBeNull();
    expect(
      tokenUsageSessionPage(store, new URLSearchParams({ period: 'all', type: 'x' }), now),
    ).toBeNull();
  });
});

describe('providers report what a turn spent', () => {
  it('reads an ACP prompt response, in each spelling, or nothing', () => {
    expect(
      promptUsage({
        stopReason: 'end_turn',
        usage: {
          inputTokens: 55,
          outputTokens: 12,
          cachedReadTokens: 17536,
          cachedWriteTokens: 3,
          totalTokens: 17606,
        },
      }),
    ).toEqual({
      inputTokens: 55,
      outputTokens: 12,
      cacheReadTokens: 17536,
      cacheWriteTokens: 3,
      totalTokens: 17606,
      cost: null,
      costCurrency: null,
    });
    expect(promptUsage({ _meta: { usage: { input_tokens: 9, output_tokens: 1 } } })).toEqual({
      inputTokens: 9,
      outputTokens: 1,
      cacheReadTokens: null,
      cacheWriteTokens: null,
      totalTokens: null,
      cost: null,
      costCurrency: null,
    });
    expect(promptUsage({ usage: {} })).toBeNull();
    expect(promptUsage({ stopReason: 'end_turn' })).toBeNull();
    expect(promptUsage('end_turn')).toBeNull();
  });

  it('reads Ollama’s final counts', () => {
    const done = JSON.stringify({
      message: { content: '' },
      done: true,
      prompt_eval_count: 26,
      eval_count: 290,
    });
    expect(parseOllamaNdjson(`${done}\n`).usage).toEqual({
      inputTokens: 26,
      outputTokens: 290,
      cacheReadTokens: null,
      cacheWriteTokens: null,
      totalTokens: 316,
      cost: null,
      costCurrency: null,
    });
    expect(parseOllamaNdjson(`${JSON.stringify({ done: true })}\n`).usage).toBeNull();
    expect(parseOllamaNdjson('{"message"').usage).toBeNull();
  });
});

class SpendingProvider implements ModelProvider {
  readonly id = 'acp' as const;
  async *complete(turn: ModelTurn): AsyncIterable<ModelChunk> {
    yield 'Done.';
    turn.usage?.({
      inputTokens: 40,
      outputTokens: 8,
      cacheReadTokens: 900,
      cacheWriteTokens: null,
    });
  }
}

async function chat(store: BotStore, provider: ModelProvider, content: string, requestId: string) {
  let at = 0;
  for await (const event of runChatTurn(
    {
      store,
      provider,
      ids: () => crypto.randomUUID(),
      clock: () => new Date(Date.UTC(2026, 11, 7, 10, 0, (at += 1))),
    },
    { botId: bot.id, content, requestId },
  )) {
    void event;
  }
}

describe('a finished chat turn', () => {
  it('records what its provider reported, and an unreported turn as unknown', async () => {
    const store = await freshStore();
    await chat(store, new SpendingProvider(), 'Plan the trip to Lyon', 'req-1');
    await chat(store, new EchoModelProvider(), 'hello', 'req-2');
    const usage = store.tokenUsage(null, '2027-01-01T00:00:00.000Z');
    expect(usage.totals).toMatchObject({
      turns: 2,
      unknownTurns: 1,
      inputTokens: 40,
      outputTokens: 8,
      cacheReadTokens: 900,
      cacheWriteTokens: null,
      totalTokens: 948,
    });
    expect(usage.byProvider.map((entry) => entry.provider)).toEqual(['acp', 'echo']);
    expect(usage.sessions[0]).toMatchObject({
      golemName: 'Nimbus',
      kind: 'chat',
      title: 'Plan the trip to Lyon',
    });
  });
});
