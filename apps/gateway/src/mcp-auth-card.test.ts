import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { McpRemoteServer } from '@fauve/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runChatTurn } from './chat-turn.js';
import { createMcpAuthCards } from './mcp-auth-card.js';
import { openBotStore, type BotStore } from './store.js';

const bot = {
  id: '5214afb8-4f3b-4de0-931a-f245e203fc52',
  name: 'Inbox Watch',
  createdAt: '2026-12-10T10:00:00.000Z',
};
const board = { id: 'b0000000-0000-4000-8000-000000000001', name: 'Fauve' };
const executor: McpRemoteServer = {
  name: 'executor',
  type: 'http',
  url: 'https://mcp.executor.sh',
  headers: [],
};
const mail: McpRemoteServer = {
  name: 'mail',
  type: 'http',
  url: 'https://mcp.mail.example',
  headers: [],
};
const clock = (): Date => new Date('2026-12-10T10:01:00.000Z');

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function freshStore(withBoard = true): BotStore {
  const dir = mkdtempSync(path.join(tmpdir(), 'fauve-mcp-auth-card-'));
  dirs.push(dir);
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  store.createBot(bot);
  if (withBoard) {
    store.createBoard(
      { ...board, description: '', context: '', autoRun: false },
      '2026-12-10T10:00:00.000Z',
    );
  }
  return store;
}

function openCards(store: BotStore) {
  return store.getBoard(board.id)?.cards ?? [];
}

function counter(): () => string {
  let next = 0;
  return () => {
    next += 1;
    return `c${next}`;
  };
}

describe('MCP auth reconnect cards', () => {
  it('adds one card to the first board for a server that answers 401', async () => {
    const store = freshStore();
    const cards = createMcpAuthCards({
      store,
      oauth: { requiresAuth: async () => true },
      ids: counter(),
      clock,
    });
    await cards.missing(bot.id, [executor]);
    await cards.missing(bot.id, [executor]);
    const made = openCards(store);
    expect(made).toHaveLength(1);
    expect(made[0]?.title).toBe('Reconnect the MCP server executor');
    expect(made[0]?.column).toBe('todo');
    expect(made[0]?.priority).toBe('high');
    expect(made[0]?.golemId).toBeNull();
    expect(made[0]?.description).toContain('Inbox Watch');
    expect(made[0]?.description).toContain('https://mcp.executor.sh');
    store.close();
  });

  it('adds no second card while the first one is blocked', async () => {
    const store = freshStore();
    const deps = { store, oauth: { requiresAuth: async () => true }, ids: counter(), clock };
    await createMcpAuthCards(deps).missing(bot.id, [executor]);
    store.moveCard(board.id, openCards(store)[0]?.id ?? '', 'blocked', 0, clock().toISOString());
    await createMcpAuthCards(deps).missing(bot.id, [executor]);
    expect(openCards(store).map((card) => card.column)).toEqual(['blocked']);
    store.close();
  });

  it('probes once per server and golem for ten minutes', async () => {
    const store = freshStore();
    const requiresAuth = vi.fn(async () => true);
    const cards = createMcpAuthCards({ store, oauth: { requiresAuth }, ids: counter(), clock });
    await cards.missing(bot.id, [executor, mail]);
    await cards.missing(bot.id, [executor, mail]);
    expect(requiresAuth).toHaveBeenCalledTimes(2);
    expect(openCards(store)).toHaveLength(2);
    store.close();
  });

  it('shares an outstanding probe and measures ten minutes from the probe, even on a busy chat', async () => {
    const store = freshStore();
    let now = clock().getTime();
    const requiresAuth = vi.fn(async () => true);
    const cards = createMcpAuthCards({
      store,
      oauth: { requiresAuth },
      ids: counter(),
      clock: () => new Date(now),
    });
    await Promise.all([cards.missing(bot.id, [executor]), cards.missing(bot.id, [executor])]);
    now += 9 * 60_000;
    await cards.missing(bot.id, [executor]);
    expect(requiresAuth).toHaveBeenCalledTimes(1);
    now += 60_000;
    await cards.missing(bot.id, [executor]);
    expect(requiresAuth).toHaveBeenCalledTimes(2);
    expect(openCards(store)).toHaveLength(1);
    store.close();
  });

  it.each([true, false])(
    'delivers text before a probe resolves and rechecks sign-in (connected %s)',
    async (connected) => {
      const store = freshStore();
      store.saveMcpServer(bot.id, executor);
      const ids = counter();
      let finish!: (needed: boolean) => void;
      const pending = new Promise<boolean>((resolve) => {
        finish = resolve;
      });
      const requiresAuth = vi.fn(() => pending);
      const cards = createMcpAuthCards({ store, oauth: { requiresAuth }, ids, clock });
      let signedIn = false;
      const events = [];
      for await (const event of runChatTurn(
        {
          store,
          clock,
          ids,
          mcpOAuth: { bearer: async () => null, signedIn: () => signedIn },
          mcpAuthCards: cards,
          provider: {
            id: 'acp',
            async *complete(turn) {
              expect(turn.mcpServers).toContainEqual(executor);
              yield 'Hello';
            },
          },
        },
        { botId: bot.id, requestId: ids(), content: 'Hi' },
      )) {
        events.push(event.type);
      }
      expect(requiresAuth).toHaveBeenCalledOnce();
      expect(events).toContain('chat.delta');
      expect(events.at(-1)).toBe('chat.done');
      expect(openCards(store)).toHaveLength(0);
      signedIn = connected;
      finish(true);
      await new Promise((resolve) => setImmediate(resolve));
      expect(openCards(store)).toHaveLength(connected ? 0 : 1);
      store.close();
    },
  );

  it('leaves a server that answers without 401 alone', async () => {
    const store = freshStore();
    const cards = createMcpAuthCards({
      store,
      oauth: { requiresAuth: async () => false },
      ids: counter(),
      clock,
    });
    await cards.missing(bot.id, [executor]);
    expect(openCards(store)).toHaveLength(0);
    store.close();
  });

  it('adds a card at once for a call the server refused, without probing', async () => {
    const store = freshStore();
    const requiresAuth = vi.fn(async () => false);
    const cards = createMcpAuthCards({ store, oauth: { requiresAuth }, ids: counter(), clock });
    await cards.refused(bot.id, executor);
    expect(requiresAuth).not.toHaveBeenCalled();
    expect(openCards(store)).toHaveLength(1);
    store.close();
  });

  it('keeps quiet when the host has no board', async () => {
    const store = freshStore(false);
    const log = vi.fn();
    const cards = createMcpAuthCards({
      store,
      oauth: { requiresAuth: async () => true },
      ids: counter(),
      clock,
      log,
    });
    await expect(cards.missing(bot.id, [executor])).resolves.toBeUndefined();
    expect(log).toHaveBeenCalledWith('mcp auth card: no board to put a reconnect card on');
    store.close();
  });

  it('never lets a probe that throws stop the turn', async () => {
    const store = freshStore();
    const cards = createMcpAuthCards({
      store,
      oauth: {
        requiresAuth: async () => {
          throw new Error('unreachable');
        },
      },
      ids: counter(),
      clock,
    });
    await expect(cards.missing(bot.id, [executor])).resolves.toBeUndefined();
    expect(openCards(store)).toHaveLength(0);
    store.close();
  });
});
