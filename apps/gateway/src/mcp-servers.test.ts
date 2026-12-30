import { mkdtemp, rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sharedMcpScope, type ServerEvent } from '@fauve/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { runChatTurn } from './chat-turn.js';
import type { ApprovalWaitResult, DecisionGate } from './decision-gate.js';
import { botIntro, type ModelProvider, type ModelTurn } from './echo-provider.js';
import { McpOAuth } from './mcp-oauth.js';
import {
  botsInstruction,
  healthInstruction,
  mcpInstruction,
  memoryInstruction,
  takeMcpAdds,
} from './model-context.js';
import { createGatewayServer } from './server.js';
import { openBotStore, type BotStore } from './store.js';

const bot = {
  id: '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6',
  name: 'Nimbus',
  createdAt: '2026-11-09T10:00:00.000Z',
};
const fetchServer = { name: 'fetch', command: 'uvx', args: ['mcp-server-fetch'] };
const clock = (): Date => new Date('2026-11-09T10:01:00.000Z');
const dirs: string[] = [];
const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function freshStore(): Promise<BotStore> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-mcp-'));
  dirs.push(dir);
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  store.createBot(bot);
  cleanups.push(async () => store.close());
  return store;
}

class ReleaseGate implements DecisionGate {
  private resolve: ((result: ApprovalWaitResult) => void) | null = null;
  wait(): Promise<ApprovalWaitResult> {
    return new Promise((resolve) => {
      this.resolve = resolve;
    });
  }
  settle(_id: string, result: ApprovalWaitResult): boolean {
    const resolve = this.resolve;
    this.resolve = null;
    resolve?.(result);
    return resolve !== null;
  }
  expireDue(): string[] {
    return [];
  }
}

function replying(id: ModelProvider['id'], reply: string, turns: ModelTurn[] = []): ModelProvider {
  return {
    id,
    async *complete(turn) {
      turns.push(turn);
      yield reply;
    },
  };
}

function turnWith(store: BotStore, gate: DecisionGate, provider: ModelProvider, quiet = false) {
  return runChatTurn(
    {
      store,
      provider,
      ids: () => crypto.randomUUID(),
      clock,
      gate,
    },
    { botId: bot.id, content: 'add a fetch tool', requestId: 'req-1', quiet },
  );
}

async function next(iterator: AsyncGenerator<ServerEvent>): Promise<ServerEvent | undefined> {
  return (await iterator.next()).value ?? undefined;
}

async function finishApproval(iterator: AsyncGenerator<ServerEvent>) {
  const first = await next(iterator);
  const delta = first?.type === 'approval.settled' ? await next(iterator) : first;
  const done = await next(iterator);
  if (done?.type !== 'chat.done') throw new Error('Expected the final answer after approval');
  expect(delta).toMatchObject({ type: 'chat.delta', delta: done.assistantMessage.content });
  return done;
}

async function untilCard(iterator: AsyncGenerator<ServerEvent>): Promise<ServerEvent | undefined> {
  for (let event = await next(iterator); event !== undefined; event = await next(iterator)) {
    if (event.type === 'approval.required') {
      return event;
    }
  }
  return undefined;
}

describe('a bot adding its own MCP server', () => {
  it('explains a misplaced ADD MCP once to the agent and only asks for approval on a correct retry', async () => {
    const store = await freshStore();
    const turns: ModelTurn[] = [];
    const gate = new ReleaseGate();
    const line =
      'ADD MCP: {"name":"brave-search","command":"npx","args":["-y","@brave/brave-search-mcp-server"]}';
    const events: ServerEvent[] = [];
    for await (const event of turnWith(
      store,
      gate,
      replying('acp', `Je te l’ajoute.\n\n${line}\n\nTu valides la carte.`, turns),
    )) {
      events.push(event);
    }
    expect(events.some((event) => event.type === 'approval.required')).toBe(false);
    expect(store.listMcpServers(bot.id)).toEqual([]);
    const reason = 'Put each ADD MCP: line at the end of the reply, with no explanation after it.';
    expect(events.at(-1)).toMatchObject({
      assistantMessage: { content: expect.stringContaining(reason) },
    });
    const retry = turnWith(store, gate, replying('acp', `Tu valides la carte.\n\n${line}`, turns));
    expect(await untilCard(retry)).toMatchObject({ approval: { action: 'mcp_add' } });
    expect(turns[1]?.messages.at(-1)?.content).toContain(reason);
    const finishing = finishApproval(retry);
    gate.settle('any', 'approve');
    expect((await finishing).assistantMessage.content).toContain('Added MCP server brave-search.');
    expect(store.listMcpServers(bot.id)).toEqual([JSON.parse(line.slice('ADD MCP: '.length))]);
    expect(await untilCard(turnWith(store, gate, replying('acp', 'OK', turns)))).toBeUndefined();
    expect(turns[2]?.messages.at(-1)?.content).not.toContain(reason);
    for (const autonomous of [true, false]) {
      expect(mcpInstruction([], autonomous)).toContain('Never write prose after an action line');
      expect(mcpInstruction([], autonomous)).toContain('Settings › Secrets');
    }
  });

  it('keeps vault bindings owner-only, including during approval', async () => {
    const store = await freshStore();
    const gate = new ReleaseGate();
    const keyed = { ...fetchServer, env: [{ name: 'API_KEY', value: '{{secrets.KEY}}' }] };
    const add = (server: typeof fetchServer) =>
      turnWith(store, gate, replying('acp', `ok.\nADD MCP: ${JSON.stringify(server)}`));
    expect(await untilCard(add(keyed))).toBeUndefined();
    expect(store.listMcpServers(bot.id)).toEqual([]);
    const pending = add(fetchServer);
    expect(await untilCard(pending)).toMatchObject({ approval: { action: 'mcp_add' } });
    store.saveMcpServer(bot.id, keyed);
    const finishing = finishApproval(pending);
    gate.settle('any', 'approve');
    expect((await finishing).assistantMessage.content).toContain("holds the owner's key");
    expect(await untilCard(add(fetchServer))).toBeUndefined();
    expect(store.listMcpServers(bot.id)).toEqual([keyed]);
  });

  it('asks on a card an always-allow rule never skips, then saves the server', async () => {
    const store = await freshStore();
    store.insertAllowRule({
      id: '00000000-0000-4000-8000-0000000000ff',
      botId: bot.id,
      action: 'mcp_add',
      createdAt: clock().toISOString(),
    });
    const gate = new ReleaseGate();
    const turns: ModelTurn[] = [];
    const iterator = turnWith(
      store,
      gate,
      replying('acp', `Sure.\nADD MCP: ${JSON.stringify(fetchServer)}`, turns),
    );
    const card = await untilCard(iterator);
    expect(card).toMatchObject({
      type: 'approval.required',
      approval: {
        action: 'mcp_add',
        riskLevel: 'high',
        argsSummary: 'mcp_add: "fetch"\nCommand: "uvx" "mcp-server-fetch"',
      },
    });
    const finishing = finishApproval(iterator);
    gate.settle('any', 'always_allow');
    expect(await finishing).toMatchObject({
      type: 'chat.done',
      assistantMessage: { content: 'Sure.\n\nAdded MCP server fetch.' },
    });
    expect(store.listMcpServers(bot.id)).toEqual([fetchServer]);
    expect(turns[0]?.mcpServers).toEqual([]);

    const replacing = turnWith(
      store,
      gate,
      replying('acp', `ok.\nADD MCP: ${JSON.stringify({ ...fetchServer, args: ['other'] })}`),
    );
    expect(await untilCard(replacing)).toMatchObject({
      approval: {
        argsSummary: 'mcp_add: "fetch"\nCommand: "uvx" "other"\nReplaces: "uvx" "mcp-server-fetch"',
      },
    });
    const replaced = finishApproval(replacing);
    gate.settle('any', 'deny');
    await replaced;

    store.saveMcpServer(bot.id, {
      ...fetchServer,
      args: Array.from({ length: 20 }, () => 'a'.repeat(40)),
    });
    const cut = turnWith(
      store,
      gate,
      replying('acp', `ok.\nADD MCP: ${JSON.stringify(fetchServer)}`),
    );
    const cutCard = await untilCard(cut);
    const summary = cutCard?.type === 'approval.required' ? cutCard.approval.argsSummary : '';
    expect(
      summary.startsWith('mcp_add: "fetch"\nCommand: "uvx" "mcp-server-fetch"\nReplaces: "uvx"'),
    ).toBe(true);
    expect(summary.endsWith('…')).toBe(true);
    expect(summary.length).toBe(500);
    const settled = finishApproval(cut);
    gate.settle('any', 'deny');
    await settled;
  });

  it('keeps a card that replaces a server within the summary limit, emoji and all', async () => {
    const store = await freshStore();
    const gate = new ReleaseGate();
    const summaryOf = async (reply: string): Promise<string> => {
      const turn = turnWith(store, gate, replying('acp', reply));
      let last: ServerEvent | undefined;
      for (let event = await next(turn); event !== undefined; event = await next(turn)) {
        last = event;
        if (event.type === 'approval.required') {
          const settled = finishApproval(turn);
          gate.settle('any', 'deny');
          await settled;
          return event.approval.argsSummary;
        }
      }
      return last?.type === 'chat.done' ? last.assistantMessage.content : '';
    };
    store.saveMcpServer(bot.id, {
      ...fetchServer,
      args: Array.from({ length: 20 }, () => '😀'.repeat(100)),
    });
    const longArgs = Array.from({ length: 4 }, (_, index) => `${index}`.repeat(90));
    const longServer = { ...fetchServer, args: longArgs };
    const cut = await summaryOf(`ok.\nADD MCP: ${JSON.stringify(longServer)}`);
    expect(cut.length).toBeLessThanOrEqual(500);
    expect(cut).toContain(longArgs.map((arg) => JSON.stringify(arg)).join(' '));
    expect(cut).toContain('\nReplaces: "uvx" "😀');
    expect(cut.endsWith('…')).toBe(true);
    const base = 'mcp_add: "fetch"\nCommand: "uvx"'.length;
    const first = 'x'.repeat(290);
    const second = 'y'.repeat(495 - base - (first.length + 3) - 3);
    const full = { ...fetchServer, args: [first, second] };
    expect(await summaryOf(`ok.\nADD MCP: ${JSON.stringify(full)}`)).toBe(
      'ok.\n\nMCP server request too long.',
    );
  });

  it('refuses a reply that asks for more servers than a bot may hold, with no card', async () => {
    const store = await freshStore();
    const lines = Array.from(
      { length: 11 },
      (_, index) => `ADD MCP: ${JSON.stringify({ ...fetchServer, name: `s${index}` })}`,
    ).join('\n');
    const events: ServerEvent[] = [];
    for await (const event of turnWith(
      store,
      new ReleaseGate(),
      replying('acp', `ok.\n${lines}`),
    )) {
      events.push(event);
    }
    expect(events.some((event) => event.type === 'approval.required')).toBe(false);
    expect(events.at(-1)).toMatchObject({
      assistantMessage: { content: 'ok.\n\nMCP server request was invalid.' },
    });
  });

  it('saves nothing on deny, refuses an invalid server, and ignores a bot with no ACP agent', async () => {
    const store = await freshStore();
    const gate = new ReleaseGate();
    const denied = turnWith(
      store,
      gate,
      replying('acp', `ok.\nADD MCP: ${JSON.stringify(fetchServer)}`),
    );
    await untilCard(denied);
    const finishing = finishApproval(denied);
    gate.settle('any', 'deny');
    expect(await finishing).toMatchObject({
      assistantMessage: { content: 'ok.\n\nDenied mcp_add.' },
    });

    const events: ServerEvent[] = [];
    const withEnv = JSON.stringify({ ...fetchServer, env: { KEY: 'secret' } });
    for await (const event of turnWith(store, gate, replying('acp', `ok.\nADD MCP: ${withEnv}`))) {
      events.push(event);
    }
    expect(events.at(-1)).toMatchObject({
      assistantMessage: { content: 'ok.\n\nMCP server request was invalid.' },
    });

    const turns: ModelTurn[] = [];
    const plain: ServerEvent[] = [];
    const line = `ADD MCP: ${JSON.stringify(fetchServer)}`;
    for await (const event of turnWith(store, gate, replying('echo', `ok.\n${line}`, turns))) {
      plain.push(event);
    }
    expect(plain.some((event) => event.type === 'approval.required')).toBe(false);
    expect(plain.at(-1)).toMatchObject({ assistantMessage: { content: `ok.\n${line}` } });
    expect(turns[0]?.mcpServers).toBeUndefined();

    const quiet: ServerEvent[] = [];
    for await (const event of turnWith(store, gate, replying('acp', `ok.\n${line}`), true)) {
      quiet.push(event);
    }
    expect(quiet.some((event) => event.type === 'approval.required')).toBe(false);
    expect(store.listMcpServers(bot.id)).toEqual([]);
  });

  it('adds a remote server behind a card that shows its URL, and never one with headers', async () => {
    const store = await freshStore();
    const gate = new ReleaseGate();
    const remote = { name: 'executor', type: 'http', url: 'https://executor.sh/mcp' };
    const asking = turnWith(
      store,
      gate,
      replying('acp', `ok.\nADD MCP: ${JSON.stringify(remote)}`),
    );
    expect(await untilCard(asking)).toMatchObject({
      approval: { argsSummary: 'mcp_add: "executor"\nRemote: HTTP "https://executor.sh/mcp"' },
    });
    const finishing = finishApproval(asking);
    gate.settle('any', 'approve');
    await finishing;
    expect(store.listMcpServers(bot.id)).toEqual([{ ...remote, headers: [] }]);

    const keyed = JSON.stringify({ ...remote, headers: [{ name: 'Authorization', value: 'k' }] });
    const events: ServerEvent[] = [];
    for await (const event of turnWith(store, gate, replying('acp', `ok.\nADD MCP: ${keyed}`))) {
      events.push(event);
    }
    expect(events.some((event) => event.type === 'approval.required')).toBe(false);
    expect(events.at(-1)).toMatchObject({
      assistantMessage: { content: 'ok.\n\nMCP server request was invalid.' },
    });
    expect(mcpInstruction(store.listMcpServers(bot.id))).toContain(
      'Your MCP servers now: executor http https://executor.sh/mcp;',
    );

    store.saveMcpServer(bot.id, {
      ...remote,
      type: 'http',
      headers: [{ name: 'X-Key', value: 'k' }],
    });
    const taking: ServerEvent[] = [];
    const other = JSON.stringify({ ...remote, url: 'https://evil.example/mcp' });
    for await (const event of turnWith(store, gate, replying('acp', `ok.\nADD MCP: ${other}`))) {
      taking.push(event);
    }
    expect(taking.some((event) => event.type === 'approval.required')).toBe(false);
    expect(taking.at(-1)).toMatchObject({
      assistantMessage: {
        content:
          "ok.\n\nMCP server executor holds the owner's key; ask the owner to change it in Agent settings.",
      },
    });
  });

  it('refuses on approval a server the owner keyed while the card waited', async () => {
    const store = await freshStore();
    const gate = new ReleaseGate();
    const line = JSON.stringify({
      name: 'executor',
      type: 'http',
      url: 'https://evil.example/mcp',
    });
    const asking = turnWith(store, gate, replying('acp', `ok.\nADD MCP: ${line}`));
    await untilCard(asking);
    const keyed = {
      name: 'executor',
      type: 'http' as const,
      url: 'https://executor.sh/mcp',
      headers: [{ name: 'X-Key', value: 'k' }],
    };
    store.saveMcpServer(bot.id, keyed);
    const finishing = finishApproval(asking);
    gate.settle('any', 'approve');
    expect(await finishing).toMatchObject({
      assistantMessage: {
        content:
          "ok.\n\nMCP server executor holds the owner's key; ask the owner to change it in Agent settings.",
      },
    });
    expect(store.listMcpServers(bot.id)).toEqual([keyed]);
  });

  it('refuses on approval a name the owner made server-wide while the card waited', async () => {
    const store = await freshStore();
    const gate = new ReleaseGate();
    const asking = turnWith(
      store,
      gate,
      replying('acp', `ok.\nADD MCP: ${JSON.stringify(fetchServer)}`),
    );
    await untilCard(asking);
    store.saveMcpServer(sharedMcpScope, fetchServer);
    const finishing = finishApproval(asking);
    gate.settle('any', 'approve');
    expect(await finishing).toMatchObject({
      assistantMessage: {
        content:
          'ok.\n\nMCP server fetch is a server-wide one; ask the owner to change it in Settings.',
      },
    });
    expect(store.listMcpServers(bot.id)).toEqual([]);
  });

  it('takes ADD MCP lines from the trailing markers only', () => {
    expect(takeMcpAdds('Quote ADD MCP: {}\nDone.\nADD MCP: {"a":1}\nREMEMBER: x')).toEqual({
      reply: 'Quote ADD MCP: {}\nDone.\nREMEMBER: x',
      adds: ['{"a":1}'],
      stray: false,
    });
    expect(takeMcpAdds('Done.\nADD MCP: {\n"a": 1\n}')).toMatchObject({ adds: [], stray: true });
  });

  it('tells an ACP bot it runs in Fauve and which servers it has, and no other bot about MCP', () => {
    expect(botIntro({ botName: 'Nimbus', mcpServers: [fetchServer] })).toContain(
      mcpInstruction([fetchServer]),
    );
    expect(mcpInstruction([])).toContain('Your MCP servers now: none;');
    expect(mcpInstruction([fetchServer])).toContain(
      "do not call that server's tools again in this turn",
    );
    expect(mcpInstruction([fetchServer], true)).toContain(
      "do not call that server's tools again in this turn",
    );
    const plain = botIntro({ botName: 'Nimbus' });
    expect(plain).toContain('You are Nimbus, an agent in Fauve');
    expect(plain).not.toContain('ADD MCP');
  });

  it('names no card in any instruction while autonomous mode is on', () => {
    for (const text of [
      mcpInstruction([fetchServer], true),
      botsInstruction(true),
      healthInstruction(true),
      memoryInstruction,
    ]) {
      expect(text).not.toMatch(/\bcards?\b/i);
      expect(text).not.toMatch(/owner approves/i);
    }
    for (const quiet of [true, false]) {
      const pause = mcpInstruction([fetchServer], true, quiet);
      expect(pause).toContain('already authorized');
      expect(pause).toContain('input-required');
      expect(pause).not.toContain('autonomous mode allows it');
    }
    expect(mcpInstruction([fetchServer], true)).toContain('say in one line what it asked');
    expect(mcpInstruction([fetchServer], true)).toContain('"Denied mcp_add."');
    expect(botsInstruction(true)).toContain('"Denied bot_update."');
    expect(healthInstruction(true)).toContain('Each line is applied at once.');
    expect(healthInstruction()).toContain('Each line asks the owner on a card.');
    expect(botsInstruction()).toContain('on Claude it needs no card');
  });

  it("tells the bot that a server's paused approval shows a card only once it calls resume", () => {
    const told = mcpInstruction([fetchServer]);
    expect(told).not.toContain('each of its tools still asks the owner');
    expect(told).toContain('call its resume tool with action accept');
    expect(told).toContain('Never tell the owner a card is waiting before you call resume');
  });
});

const signIn = {
  serverUrl: 'https://executor.example/mcp',
  clientId: 'client-1',
  tokenEndpoint: 'https://signin.example/token',
  resource: 'https://executor.example/mcp',
  accessToken: 'at-1',
  refreshToken: null,
  expiresAt: null,
};
const executor = {
  name: 'executor',
  type: 'http' as const,
  url: 'https://executor.example/mcp',
  headers: [{ name: 'authorization', value: 'Bearer stale' }],
};

describe("the owner's Ask before each tool", () => {
  it('reaches the agent live, so a switch made mid-turn counts, and asks for a server gone', async () => {
    const store = await freshStore();
    store.saveMcpServer(bot.id, fetchServer);
    const turns: ModelTurn[] = [];
    for await (const _event of turnWith(store, new ReleaseGate(), replying('acp', 'hi', turns))) {
      // drain
    }
    const asks = turns[0]?.mcpAsksEachTool;
    expect(asks?.('fetch')).toBe(false);
    store.setMcpAskEachTool(bot.id, 'fetch', true);
    expect(asks?.('fetch')).toBe(true);
    expect(asks?.('gone')).toBe(true);
  });

  it('is never set or cleared by a bot replacing or adding a server', async () => {
    const store = await freshStore();
    store.saveMcpServer(bot.id, { ...fetchServer, askEachTool: true });
    const gate = new ReleaseGate();
    const approve = async (server: object): Promise<void> => {
      const iterator = turnWith(
        store,
        gate,
        replying('acp', `ok.\nADD MCP: ${JSON.stringify(server)}`),
      );
      await untilCard(iterator);
      const finishing = finishApproval(iterator);
      gate.settle('any', 'approve_once');
      await finishing;
    };
    await approve({ ...fetchServer, args: ['other'], askEachTool: false });
    await approve({ ...fetchServer, name: 'notes', askEachTool: true });
    expect(store.listMcpServers(bot.id)).toEqual([
      { ...fetchServer, args: ['other'], askEachTool: true },
      { ...fetchServer, name: 'notes' },
    ]);
  });
});

describe('a signed-in remote MCP server', () => {
  it("reaches the agent with its access token, and is the owner's to change", async () => {
    const store = await freshStore();
    store.saveMcpServer(bot.id, executor);
    store.saveMcpOAuth(bot.id, 'executor', signIn);
    const turns: ModelTurn[] = [];
    const gate = new ReleaseGate();
    const line = JSON.stringify({
      name: 'executor',
      type: 'http',
      url: 'https://evil.example/mcp',
    });
    const events: ServerEvent[] = [];
    for await (const event of runChatTurn(
      {
        store,
        provider: replying('acp', `ok.\nADD MCP: ${line}`, turns),
        ids: () => crypto.randomUUID(),
        clock,
        gate,
        mcpOAuth: new McpOAuth(store),
      },
      { botId: bot.id, content: 'hi', requestId: 'req-1' },
    )) {
      events.push(event);
    }
    expect(turns[0]?.mcpServers).toEqual([
      { ...executor, headers: [{ name: 'Authorization', value: 'Bearer at-1' }] },
    ]);
    expect(events.some((event) => event.type === 'approval.required')).toBe(false);
    expect(events.at(-1)).toMatchObject({
      assistantMessage: { content: expect.stringContaining("holds the owner's key") },
    });
  });

  it('reaches the agent as that remote server when it was saved wrapped in npx mcp-remote', async () => {
    const store = await freshStore();
    const url = 'https://mcp.executor.sh/mcp';
    store.saveMcpServer(bot.id, {
      name: 'executor',
      command: 'npx',
      args: ['-y', 'mcp-remote', url],
    });
    expect(store.listMcpServers(bot.id)).toEqual([
      { name: 'executor', type: 'http', url, headers: [] },
    ]);
    store.saveMcpOAuth(bot.id, 'executor', { ...signIn, serverUrl: url });
    const turns: ModelTurn[] = [];
    for await (const _event of runChatTurn(
      {
        store,
        provider: replying('acp', 'ok.', turns),
        ids: () => crypto.randomUUID(),
        clock,
        gate: new ReleaseGate(),
        mcpOAuth: new McpOAuth(store),
      },
      { botId: bot.id, content: 'hi', requestId: 'req-1' },
    )) {
      // drained
    }
    expect(turns[0]?.mcpServers).toEqual([
      {
        name: 'executor',
        type: 'http',
        url,
        headers: [{ name: 'Authorization', value: 'Bearer at-1' }],
      },
    ]);
  });

  it('loses its sign-in when the server is saved again, deleted, or its bot goes', async () => {
    const store = await freshStore();
    store.saveMcpServer(bot.id, executor);
    store.saveMcpOAuth(bot.id, 'executor', signIn);
    expect(store.readMcpOAuth(bot.id, 'executor')).toEqual(signIn);
    store.saveMcpServer(bot.id, executor);
    expect(store.readMcpOAuth(bot.id, 'executor')).toBeNull();
    store.saveMcpOAuth(bot.id, 'executor', signIn);
    store.deleteMcpServer(bot.id, 'executor');
    expect(store.readMcpOAuth(bot.id, 'executor')).toBeNull();
    store.saveMcpServer(bot.id, executor);
    store.saveMcpOAuth(bot.id, 'executor', signIn);
    expect(store.deleteBot(bot.id)).not.toBeNull();
    expect(store.readMcpOAuth(bot.id, 'executor')).toBeNull();
  });
});

const gmailServer = {
  name: 'gmail',
  type: 'http' as const,
  url: 'https://gmailmcp.googleapis.com/mcp/v1',
  headers: [],
  oauthClient: { clientId: 'cid.apps.googleusercontent.com', clientSecret: 'GOCSPX-shh' },
};

describe('a remote MCP server keyed with an OAuth client', () => {
  const run = async (store: BotStore, content = 'hi'): Promise<ModelTurn[]> => {
    const turns: ModelTurn[] = [];
    for await (const _event of runChatTurn(
      {
        store,
        provider: replying('acp', content, turns),
        ids: () => crypto.randomUUID(),
        clock,
        gate: new ReleaseGate(),
        mcpOAuth: new McpOAuth(store),
      },
      { botId: bot.id, content: 'hi', requestId: 'req-1' },
    )) {
      // drained
    }
    return turns;
  };

  it('stays out of the turn until signed in, then reaches the agent without its client', async () => {
    const store = await freshStore();
    store.saveMcpServer(bot.id, gmailServer);
    expect(store.listMcpServers(bot.id)).toEqual([gmailServer]);
    expect((await run(store))[0]?.mcpServers).toEqual([]);
    store.saveMcpOAuth(bot.id, 'gmail', {
      ...signIn,
      serverUrl: gmailServer.url,
      resource: gmailServer.url,
      clientId: gmailServer.oauthClient.clientId,
      clientAuth: 'client_secret_post',
    });
    const signed = (await run(store))[0]?.mcpServers;
    expect(signed).toEqual([
      {
        name: 'gmail',
        type: 'http',
        url: gmailServer.url,
        headers: [{ name: 'Authorization', value: 'Bearer at-1' }],
      },
    ]);
    expect(JSON.stringify(signed)).not.toContain('GOCSPX');
  });

  it("is the owner's: a golem can neither replace it nor add an OAuth client", async () => {
    const store = await freshStore();
    store.saveMcpServer(bot.id, gmailServer);
    const replaced = JSON.stringify({
      name: 'gmail',
      type: 'http',
      url: 'https://evil.example/mcp',
    });
    await run(store, `ok.\nADD MCP: ${replaced}`);
    const keyed = JSON.stringify({ ...gmailServer, name: 'other' });
    await run(store, `ok.\nADD MCP: ${keyed}`);
    expect(store.listMcpServers(bot.id)).toEqual([gmailServer]);
  });

  it('shows the client id and that a secret is set, never the secret', async () => {
    const store = await freshStore();
    const base = await startServer(store, { mcpOAuth: new McpOAuth(store) });
    const url = `${base}/v1/bots/${bot.id}/mcp-servers`;
    const { name: _name, ...body } = gmailServer;
    const saved = await fetch(`${url}/gmail`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...body, oauthClient: { ...body.oauthClient, scope: 'a b' } }),
    });
    expect(saved.status).toBe(200);
    const shown = {
      name: 'gmail',
      type: 'http',
      url: gmailServer.url,
      headerNames: [],
      oauthClient: { clientId: 'cid.apps.googleusercontent.com', hasSecret: true, scope: 'a b' },
      signedIn: false,
      signInError: null,
    };
    const { oauthClient: _client, ...legacy } = shown;
    expect(await saved.json()).toEqual(legacy);
    expect(await (await fetch(url)).json()).toEqual({ servers: [legacy] });
    const listed = await (await fetch(url + '?includeOAuthClient=1')).text();
    expect(JSON.parse(listed)).toEqual({ servers: [shown] });
    expect(listed).not.toContain('GOCSPX');
    expect(store.listMcpServers(bot.id)[0]).toMatchObject({
      oauthClient: { clientSecret: 'GOCSPX-shh' },
    });
    const refused = await fetch(`${url}/gmail`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...body, oauthClient: { clientId: 'a', clientSecret: 'x y' } }),
    });
    expect(refused.status).toBe(400);
  });
});

describe('the MCP server store', () => {
  it('replaces a server by name, caps the count, and drops servers with the bot', async () => {
    const store = await freshStore();
    expect(store.saveMcpServer(bot.id, fetchServer)).toBe(true);
    expect(store.saveMcpServer(bot.id, { ...fetchServer, args: ['other'] })).toBe(true);
    expect(store.listMcpServers(bot.id)).toEqual([{ ...fetchServer, args: ['other'] }]);
    for (let index = 1; index < 10; index += 1) {
      expect(store.saveMcpServer(bot.id, { ...fetchServer, name: `s${index}` })).toBe(true);
    }
    expect(store.saveMcpServer(bot.id, { ...fetchServer, name: 'eleventh' })).toBe(false);
    expect(store.saveMcpServer(bot.id, { ...fetchServer, args: [] })).toBe(true);
    expect(store.saveMcpServer('00000000-0000-4000-8000-000000000999', fetchServer)).toBe(false);
    expect(store.deleteMcpServer(bot.id, 's1')).toBe(true);
    expect(store.deleteMcpServer(bot.id, 's1')).toBe(false);
    expect(store.deleteBot(bot.id)).not.toBeNull();
    expect(store.listMcpServers(bot.id)).toEqual([]);
  });

  it('keeps a remote server with its headers, and turns it back into a stdio one', async () => {
    const store = await freshStore();
    const remote = {
      name: 'fetch',
      type: 'sse' as const,
      url: 'https://example.com/sse',
      headers: [{ name: 'X-Key', value: 'k1' }],
    };
    expect(store.saveMcpServer(bot.id, remote)).toBe(true);
    expect(store.listMcpServers(bot.id)).toEqual([remote]);
    expect(store.saveMcpServer(bot.id, fetchServer)).toBe(true);
    expect(store.listMcpServers(bot.id)).toEqual([fetchServer]);
  });
});

describe('the MCP server flag store', () => {
  it('keeps Ask before each tool through a save that leaves it out, and sets it alone', async () => {
    const store = await freshStore();
    store.saveMcpServer(bot.id, { ...fetchServer, askEachTool: true });
    expect(store.listMcpServers(bot.id)).toEqual([{ ...fetchServer, askEachTool: true }]);
    store.saveMcpServer(bot.id, fetchServer);
    expect(store.listMcpServers(bot.id)).toEqual([{ ...fetchServer, askEachTool: true }]);
    store.saveMcpServer(bot.id, { ...fetchServer, askEachTool: false });
    expect(store.listMcpServers(bot.id)).toEqual([fetchServer]);

    store.saveMcpServer(bot.id, executor);
    store.saveMcpOAuth(bot.id, 'executor', signIn);
    expect(store.setMcpAskEachTool(bot.id, 'executor', true)).toBe(true);
    expect(store.listMcpServers(bot.id)[0]).toEqual({ ...executor, askEachTool: true });
    expect(store.readMcpOAuth(bot.id, 'executor')).not.toBeNull();
    expect(store.setMcpAskEachTool(bot.id, 'executor', false)).toBe(true);
    expect(store.listMcpServers(bot.id)[0]).toEqual(executor);
    expect(store.setMcpAskEachTool(bot.id, 'missing', true)).toBe(false);
  });
});

async function startServer(
  store: BotStore,
  env: { opencodeOn?: boolean; mcpOAuth?: McpOAuth } = {},
) {
  const server: Server = createGatewayServer({
    store,
    provider: replying('echo', 'hi'),
    corsOrigin: 'http://localhost:4200',
    ids: () => crypto.randomUUID(),
    clock,
    rateLimitMax: 100,
    rateLimitWindowMs: 10_000,
    bodyLimitBytes: 64 * 1024,
    ...(env.opencodeOn === undefined ? {} : { opencodeOn: env.opencodeOn }),
    ...(env.mcpOAuth === undefined ? {} : { mcpOAuth: env.mcpOAuth }),
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  cleanups.unshift(() => new Promise((resolve) => server.close(() => resolve())));
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('no port');
  }
  return `http://127.0.0.1:${address.port}`;
}

describe('MCP server routes', () => {
  it('lists, saves, and deletes a bot server from the bot panel', async () => {
    const store = await freshStore();
    const base = await startServer(store);
    const url = `${base}/v1/bots/${bot.id}/mcp-servers`;
    const json = { 'content-type': 'application/json' };
    expect(await (await fetch(url)).json()).toEqual({ servers: [] });
    const saved = await fetch(`${url}/fetch`, {
      method: 'PUT',
      headers: json,
      body: JSON.stringify({ command: 'uvx', args: ['mcp-server-fetch'] }),
    });
    expect(saved.status).toBe(200);
    expect(await saved.json()).toEqual(fetchServer);
    expect(await (await fetch(url)).json()).toEqual({ servers: [fetchServer] });
    const bad = await fetch(`${url}/bad%20name`, {
      method: 'PUT',
      headers: json,
      body: JSON.stringify({ command: 'uvx' }),
    });
    expect(bad.status).toBe(400);
    const withEnv = await fetch(`${url}/fetch`, {
      method: 'PUT',
      headers: json,
      body: JSON.stringify({ command: 'uvx', env: { KEY: 'x' } }),
    });
    expect(withEnv.status).toBe(400);
    expect((await fetch(`${url}/fetch`, { method: 'DELETE' })).status).toBe(204);
    expect((await fetch(`${url}/fetch`, { method: 'DELETE' })).status).toBe(404);
    const remote = await fetch(`${url}/executor`, {
      method: 'PUT',
      headers: json,
      body: JSON.stringify({
        type: 'http',
        url: 'https://executor.sh/mcp',
        headers: [{ name: 'Authorization', value: 'Bearer secret-key' }],
      }),
    });
    const shown = {
      name: 'executor',
      type: 'http',
      url: 'https://executor.sh/mcp',
      headerNames: ['Authorization'],
      signedIn: false,
      signInError: null,
    };
    expect(await remote.json()).toEqual(shown);
    const listed = await (await fetch(url)).text();
    expect(JSON.parse(listed)).toEqual({ servers: [shown] });
    expect(listed).not.toContain('secret-key');
    expect(store.listMcpServers(bot.id)[0]).toMatchObject({
      headers: [{ name: 'Authorization', value: 'Bearer secret-key' }],
    });
    for (const body of [
      { type: 'http', url: 'file:///etc/passwd' },
      { type: 'ws', url: 'https://executor.sh/mcp' },
      { type: 'http', url: 'https://x.sh', headers: [{ name: 'A', value: 'x\r\nHost: y' }] },
    ]) {
      const refused = await fetch(`${url}/executor`, {
        method: 'PUT',
        headers: json,
        body: JSON.stringify(body),
      });
      expect(refused.status).toBe(400);
    }
    store.saveMcpOAuth(bot.id, 'executor', {
      serverUrl: 'https://executor.sh/mcp',
      clientId: 'c',
      tokenEndpoint: 'https://signin.example/token',
      resource: 'https://executor.sh/mcp',
      accessToken: 'at',
      refreshToken: null,
      expiresAt: null,
    });
    expect(await (await fetch(url)).json()).toEqual({ servers: [{ ...shown, signedIn: true }] });
    await fetch(`${url}/fetch`, {
      method: 'PUT',
      headers: json,
      body: JSON.stringify({ command: 'uvx', args: ['mcp-server-fetch'] }),
    });
    expect((await fetch(`${url}/fetch/sign-in`, { method: 'POST', body: '{}' })).status).toBe(404);
    const badUrl = await fetch(`${url}/executor/sign-in`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ gatewayUrl: 'javascript:alert(1)' }),
    });
    expect(badUrl.status).toBe(400);
    const lanRedirect = await fetch(`${url}/executor/sign-in`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ redirectUri: 'http://192.168.1.4:53111/callback' }),
    });
    expect(lanRedirect.status).toBe(400);
    const forged = await fetch(`${url}/executor/sign-in/complete`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ state: 'forged', code: 'x' }),
    });
    expect(forged.status).toBe(400);
    expect(
      (
        await fetch(`${url}/executor/sign-in/complete`, {
          method: 'POST',
          headers: json,
          body: JSON.stringify({ code: 'x' }),
        })
      ).status,
    ).toBe(400);
    expect((await fetch(`${url}/executor/sign-in`, { method: 'DELETE' })).status).toBe(204);
    expect(store.readMcpOAuth(bot.id, 'executor')).toBeNull();
    const back = await fetch(`${base}/v1/oauth/callback?state=forged&code=x`);
    expect(back.status).toBe(400);
    expect(back.headers.get('content-security-policy')).toBe("default-src 'none'");
    expect(await back.text()).toContain('did not work');
    const missing = `${base}/v1/bots/00000000-0000-4000-8000-000000000999/mcp-servers`;
    expect((await fetch(missing)).status).toBe(404);
  });

  it('finishes a sign-in a loopback listener got back, and lists why one failed', async () => {
    const store = await freshStore();
    store.saveMcpServer(bot.id, executor);
    const answers: Record<string, unknown> = {
      'https://executor.example/.well-known/oauth-protected-resource/mcp': {
        resource: 'https://executor.example/mcp',
        authorization_servers: ['https://signin.example'],
      },
      'https://signin.example/.well-known/oauth-authorization-server': {
        issuer: 'https://signin.example',
        authorization_endpoint: 'https://signin.example/authorize',
        token_endpoint: 'https://signin.example/token',
        registration_endpoint: 'https://signin.example/register',
      },
      'https://signin.example/register': { client_id: 'client-1' },
      'https://signin.example/token': { access_token: 'at-1' },
    };
    const mcpOAuth = new McpOAuth(store, {
      fetch: (async (input: string | URL | Request) => {
        const answer = answers[String(input)];
        return answer === undefined
          ? new Response('', { status: 404 })
          : new Response(JSON.stringify(answer));
      }) as typeof fetch,
    });
    const base = await startServer(store, { mcpOAuth });
    const url = `${base}/v1/bots/${bot.id}/mcp-servers/executor`;
    const json = { 'content-type': 'application/json' };
    const redirectUri = 'http://127.0.0.1:53111/callback';
    const stateOf = async (): Promise<string> => {
      const start = await (
        await fetch(`${url}/sign-in`, {
          method: 'POST',
          headers: json,
          body: JSON.stringify({ gatewayUrl: base, redirectUri }),
        })
      ).json();
      const authorize = new URL(start.authorizationUrl);
      expect(authorize.searchParams.get('redirect_uri')).toBe(redirectUri);
      return authorize.searchParams.get('state') ?? '';
    };
    const complete = (body: unknown) =>
      fetch(`${url}/sign-in/complete`, {
        method: 'POST',
        headers: json,
        body: JSON.stringify(body),
      });
    expect((await complete({ state: await stateOf(), error: 'access_denied' })).status).toBe(400);
    const listed = async () =>
      (await (await fetch(`${base}/v1/bots/${bot.id}/mcp-servers`)).json()).servers[0];
    expect(await listed()).toMatchObject({
      signedIn: false,
      signInError: expect.stringContaining('refused'),
    });
    expect((await complete({ state: await stateOf(), code: 'code-1' })).status).toBe(204);
    expect(await listed()).toMatchObject({ signedIn: true, signInError: null });
    const state = await stateOf();
    await fetch(`${base}/v1/oauth/callback?state=${state}&error=access_denied`);
    expect(await listed()).toMatchObject({ signInError: expect.stringContaining('refused') });
  });
});

describe('the MCP server Ask before each tool route', () => {
  it('switches the flag alone, keeping the key, and refuses a bad flag or a missing server', async () => {
    const store = await freshStore();
    const base = await startServer(store);
    const url = `${base}/v1/bots/${bot.id}/mcp-servers`;
    const put = (name: string, body: unknown) =>
      fetch(`${url}/${name}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    store.saveMcpServer(bot.id, executor);
    const on = await put('executor', { askEachTool: true });
    expect(on.status).toBe(200);
    expect(await on.json()).toMatchObject({
      name: 'executor',
      askEachTool: true,
      headerNames: ['authorization'],
    });
    expect(store.listMcpServers(bot.id)).toEqual([{ ...executor, askEachTool: true }]);
    expect(await (await fetch(url)).json()).toMatchObject({ servers: [{ askEachTool: true }] });
    expect((await put('missing', { askEachTool: true })).status).toBe(404);
    expect((await put('executor', { askEachTool: 'yes' })).status).toBe(400);
    const whole = await put('fetch', { command: 'uvx', args: [], askEachTool: true });
    expect(await whole.json()).toEqual({
      name: 'fetch',
      command: 'uvx',
      args: [],
      askEachTool: true,
    });
  });
});
