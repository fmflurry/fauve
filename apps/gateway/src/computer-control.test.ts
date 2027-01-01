import { mkdtemp, rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  parseBotStreamEvent,
  type ServerEvent,
  type ComputerControl,
  type ComputerRegistration,
} from '@fauve/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { samplePng } from './computer.js';
import { computerControlStoppedMessage, createComputerControls } from './computer-control.js';
import { createComputerMcp, type ComputerStep } from './computer-mcp.js';
import { createComputerHub, type ComputerHub } from './computers.js';
import { runChatTurn } from './chat-turn.js';
import { createDecisionGate } from './decision-gate.js';
import { EchoModelProvider, type ModelProvider } from './echo-provider.js';
import { createGatewayServer } from './server.js';
import { openBotStore, type BotStore } from './store.js';

const macId = '11111111-1111-4111-8111-111111111111';
const mac: ComputerRegistration = {
  name: 'MacBook',
  platform: 'darwin',
  supported: true,
  enabled: true,
  permissions: { screenRecording: true, accessibility: true },
  screen: { width: 1280, height: 800 },
};

type ToolReply = {
  result: { content: { type: string; text?: string }[]; isError: boolean };
};

let cleanup: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const step of cleanup.reverse()) {
    await step();
  }
  cleanup = [];
});

async function tempStore(): Promise<{ store: BotStore; dbPath: string }> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-computer-control-'));
  const dbPath = path.join(dir, 'fauve.sqlite');
  const store = openBotStore(dbPath);
  cleanup.push(async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  });
  return { store, dbPath };
}

function botIn(store: BotStore, name = 'Pilot'): string {
  const id = `22222222-2222-4222-8222-${String(store.listBots().length + 1).padStart(12, '0')}`;
  store.createBot({ id, name, createdAt: new Date().toISOString() });
  return id;
}

async function next(computers: ComputerHub, answer = true): Promise<unknown> {
  const [command] = await computers.poll(macId, 1_000);
  if (answer && command !== undefined) {
    computers.complete(macId, command.id, { ok: true, message: 'Done.', screenshot: samplePng });
  }
  return command?.action;
}

async function setup(answerCard: (step: ComputerStep) => Promise<boolean>) {
  const { store } = await tempStore();
  const botId = botIn(store);
  const computers = createComputerHub();
  computers.register(macId, 'device-a', false, mac);
  const controls = createComputerControls({ hub: computers, store });
  const seen: ComputerControl[] = [];
  controls.onChange((changed, control) => {
    if (changed === botId) {
      seen.push(control);
    }
  });
  const mcp = createComputerMcp(
    computers,
    'http://127.0.0.1:4937',
    Buffer.alloc(32, 1),
    undefined,
    controls,
  );
  const turn = mcp.attach(botId, answerCard);
  const call = (name: string, args: Record<string, unknown> = {}, connection?: AbortSignal) =>
    mcp.answer(
      botId,
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
      turn.turn,
      connection,
    ) as Promise<ToolReply>;
  return { store, botId, computers, controls, seen, turn, call };
}

describe('machine control emergency stop', () => {
  it('withdraws approval and releases the computer on MCP disconnect', async () => {
    let request: ComputerStep | undefined;
    const { call, computers } = await setup(async (step) => {
      request = step;
      return new Promise<boolean>(() => {});
    });
    const connection = new AbortController();
    const pending = call(
      'computer_sequence',
      {
        computer: macId,
        actions: [
          { kind: 'move', x: 1, y: 2 },
          { kind: 'key', key: 'Return' },
        ],
      },
      connection.signal,
    );
    await new Promise((resolve) => setImmediate(resolve));
    expect(request?.signal?.aborted).toBe(false);
    connection.abort();
    expect((await pending).result.content[0]?.text).toContain('interrupted');
    expect(request?.signal?.aborted).toBe(true);
    expect(await computers.poll(macId, 0)).toEqual([]);
    const nextLease = computers.reserve(macId);
    expect(nextLease?.valid()).toBe(true);
    nextLease?.release();
  });

  it('cannot revive a sequence when a new message follows Stop during the second approval', async () => {
    let cards = 0;
    let waiting!: () => void;
    const second = new Promise<void>((resolve) => {
      waiting = resolve;
    });
    const { call, botId, controls, computers } = await setup(async () => {
      if (++cards === 1) return true;
      waiting();
      return new Promise<boolean>(() => {});
    });
    const pending = call('computer_sequence', {
      computer: macId,
      actions: [
        { kind: 'move', x: 1, y: 2 },
        { kind: 'key', key: 'Return' },
      ],
    });
    await next(computers);
    await second;
    controls.stop(botId, 'phone');
    controls.allow(botId);
    const reply = await pending;
    expect(reply.result.isError).toBe(true);
    expect(reply.result.content[0]?.text).toContain('1 of 2 confirmed');
    expect(await next(computers)).toEqual({ kind: 'release' });
    expect(await computers.poll(macId, 0)).toEqual([]);
  });

  it('stops the sequence at the first denial without posting the refused action', async () => {
    const { call, computers } = await setup(async (step) => step.action.kind === 'move');
    const pending = call('computer_sequence', {
      computer: macId,
      actions: [
        { kind: 'move', x: 1, y: 2 },
        { kind: 'key', key: 'Return' },
      ],
    });
    await next(computers);
    expect((await pending).result.content[0]?.text).toContain('owner did not allow');
    expect(await computers.poll(macId, 0)).toEqual([]);
  });

  it('takes control on the first computer step, and gives it back when the turn leaves', async () => {
    const { controls, seen, turn, call, computers, botId } = await setup(async () => true);
    expect(controls.view(botId)).toEqual({ computer: null, active: false, stopped: false });
    await call('computer_list');
    expect(seen).toEqual([]);
    const replied = call('computer_screenshot', { computer: 'MacBook' });
    expect(await next(computers)).toEqual({ kind: 'screenshot' });
    expect((await replied).result.isError).toBe(false);
    expect(seen).toEqual([
      { computer: { id: macId, name: 'MacBook' }, active: true, stopped: false },
    ]);
    const again = call('computer_move', { computer: macId, x: 1, y: 2 });
    await next(computers);
    await again;
    expect(seen).toHaveLength(1);
    turn.leave();
    expect(seen.at(-1)).toEqual({ computer: null, active: false, stopped: false });
    expect(controls.list()).toEqual([]);
  });

  it('ends a pending card at once, refuses every later call, and logs the stop', async () => {
    let signal: AbortSignal | undefined;
    const { controls, call, botId, store, seen } = await setup(
      (step) =>
        new Promise<boolean>(() => {
          signal = step.signal;
        }),
    );
    const pending = call('computer_click', { computer: 'MacBook', x: 3, y: 4 });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(controls.view(botId).active).toBe(true);
    const outcome = controls.stop(botId, 'device-phone');
    expect(outcome.stopped).toBe(true);
    expect(signal?.aborted).toBe(true);
    const reply = await pending;
    expect(reply.result).toEqual({
      content: [{ type: 'text', text: computerControlStoppedMessage }],
      isError: true,
    });
    expect(computerControlStoppedMessage).toMatch(/^machine control stopped by the owner/);
    for (const [name, args] of [
      ['computer_list', {}],
      ['computer_screenshot', { computer: 'MacBook' }],
      ['computer_type', { computer: 'MacBook', text: 'hello' }],
      ['computer_key', { computer: 'MacBook', key: 'a', modifiers: ['cmd'] }],
    ] as const) {
      const refused = await call(name, args);
      expect(refused.result.isError).toBe(true);
      expect(refused.result.content[0]?.text).toBe(computerControlStoppedMessage);
    }
    expect(seen.at(-1)).toEqual({
      computer: { id: macId, name: 'MacBook' },
      active: false,
      stopped: true,
    });
    expect(controls.stop(botId, 'device-phone').stopped).toBe(false);
    const audit = store.listComputerControlAudit(botId);
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      botId,
      kind: 'stopped',
      computerId: macId,
      computerName: 'MacBook',
    });
    expect(audit[0]?.detail).toContain('device-phone');
  });

  it('cancels an action waiting for the device and releases held keys and buttons', async () => {
    const { controls, call, botId, computers } = await setup(async () => true);
    const pending = call('computer_key', { computer: 'MacBook', key: 'a', modifiers: ['shift'] });
    expect(await next(computers, false)).toMatchObject({ kind: 'key' });
    const outcome = controls.stop(botId, 'device-a');
    expect(outcome.cancelled).toBe(1);
    expect(outcome.released).toEqual([macId]);
    expect((await pending).result.content[0]?.text).toBe(computerControlStoppedMessage);
    expect(await next(computers)).toEqual({ kind: 'release' });
  });

  it('only cancels the stopped golem actions', async () => {
    const computers = createComputerHub({ ids: () => crypto.randomUUID() });
    computers.register(macId, 'device-a', false, mac);
    const mine = computers.run(macId, { kind: 'screenshot' }, 'golem-a');
    const theirs = computers.run(macId, { kind: 'screenshot' }, 'golem-b');
    expect(computers.cancel('golem-a', 'stopped')).toBe(1);
    expect(await mine).toEqual({ kind: 'unavailable', message: 'stopped' });
    const handed = await computers.poll(macId, 100);
    expect(handed).toHaveLength(1);
    computers.complete(macId, handed[0]?.id ?? '', { ok: true, message: 'ok', screenshot: null });
    expect(await theirs).toMatchObject({ kind: 'done', ok: true });
  });

  it('is lifted only by the owner message, and the stop survives a restart', async () => {
    const { store } = await tempStore();
    const botId = botIn(store);
    const hub = createComputerHub();
    const first = createComputerControls({ hub, store });
    first.stop(botId, 'device-a');
    const second = createComputerControls({ hub, store });
    expect(second.stopped(botId)).toBe(true);
    expect(second.begin(botId, 'turn-1', { id: macId, name: 'MacBook' })).toBe(false);
    expect(second.allow(botId)).toBe(true);
    expect(second.stopped(botId)).toBe(false);
    expect(second.allow(botId)).toBe(false);
    expect(store.listComputerControlAudit(botId).map((row) => row.kind)).toEqual([
      'stopped',
      'allowed',
    ]);
    expect(second.begin(botId, 'turn-2', { id: macId, name: 'MacBook' })).toBe(true);
  });
});

describe('machine control in the chat stream', () => {
  it('shows the stop on the first step, ends the card on a stop, and lets the turn finish', async () => {
    const { store } = await tempStore();
    const botId = '33333333-3333-4333-8333-333333333333';
    store.createBot({
      id: botId,
      name: 'Nimbus',
      createdAt: '2026-12-07T10:00:00.000Z',
      capabilities: ['computer'],
    });
    const computers = createComputerHub();
    computers.register(macId, 'device-a', false, mac);
    const controls = createComputerControls({ hub: computers, store });
    const computerMcp = createComputerMcp(
      computers,
      'http://127.0.0.1:4937',
      undefined,
      undefined,
      controls,
    );
    const gate = createDecisionGate({
      now: () => Date.now(),
      schedule: (fn, delayMs) => {
        const timer = setTimeout(fn, delayMs);
        return () => clearTimeout(timer);
      },
    });
    const replies: ToolReply[] = [];
    const provider: ModelProvider = {
      id: 'acp',
      async *complete(turn) {
        const route = turn.computerMcp?.url.split('/').at(-1);
        const rpc = (name: string, args: Record<string, unknown>) => ({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name, arguments: args },
        });
        replies.push(
          (await computerMcp.answer(
            botId,
            rpc('computer_click', { computer: 'MacBook', x: 1, y: 1 }),
            route,
          )) as ToolReply,
        );
        replies.push(
          (await computerMcp.answer(
            botId,
            rpc('computer_screenshot', { computer: 'MacBook' }),
            route,
          )) as ToolReply,
        );
        yield 'I stopped, as you asked.';
      },
    };
    const events: ServerEvent[] = [];
    for await (const event of runChatTurn(
      {
        store,
        provider,
        agents: { list: () => [], has: () => true, resolve: () => ({ kind: 'ready', provider }) },
        defaultAgent: 'claude',
        ids: () => crypto.randomUUID(),
        clock: () => new Date(),
        gate,
        computerMcp,
        computerControls: controls,
      },
      { botId, content: 'click on my mac', requestId: 'r1' },
    )) {
      events.push(event);
      if (event.type === 'approval.required') {
        setTimeout(() => controls.stop(botId, 'device-a'), 0);
      }
    }
    const shown = events.flatMap((event) =>
      event.type === 'chat.computer'
        ? [event.control]
        : event.type === 'approval.required'
          ? ['card']
          : [],
    );
    expect(shown).toEqual([
      { computer: { id: macId, name: 'MacBook' }, active: true, stopped: false },
      'card',
      { computer: { id: macId, name: 'MacBook' }, active: false, stopped: true },
    ]);
    expect(replies.map((reply) => reply.result.content[0]?.text)).toEqual([
      computerControlStoppedMessage,
      computerControlStoppedMessage,
    ]);
    expect(store.listApprovals({ status: 'pending' })).toEqual([]);
    expect(events.at(-1)?.type).toBe('chat.done');
  });
});

describe('machine control routes', () => {
  async function start() {
    const { store } = await tempStore();
    const controls = createComputerControls({ hub: createComputerHub(), store });
    let index = 0;
    const server: Server = createGatewayServer({
      store,
      provider: new EchoModelProvider(),
      corsOrigin: 'http://localhost:4200',
      ids: () => `00000000-0000-4000-8000-${(++index).toString(16).padStart(12, '0')}`,
      clock: () => new Date(),
      rateLimitMax: 1_000,
      rateLimitWindowMs: 10_000,
      bodyLimitBytes: 64 * 1024,
      computerControls: controls,
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    if (address === null || typeof address === 'string') {
      throw new Error('no port');
    }
    cleanup.push(async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });
    return { baseUrl: `http://127.0.0.1:${address.port}`, store, controls };
  }

  it('stops with one POST and no body, tells the live stream, and a new message lifts it', async () => {
    const { baseUrl, store, controls } = await start();
    const botId = botIn(store, 'Driver');
    controls.begin(botId, 'turn-1', { id: macId, name: 'MacBook' });
    const read = async (): Promise<ComputerControl> =>
      (
        (await (await fetch(`${baseUrl}/v1/bots/${botId}/computer-control`)).json()) as {
          control: ComputerControl;
        }
      ).control;
    expect(await read()).toEqual({
      computer: { id: macId, name: 'MacBook' },
      active: true,
      stopped: false,
    });

    const abort = new AbortController();
    cleanup.push(async () => abort.abort());
    const stream = await fetch(`${baseUrl}/v1/events`, { signal: abort.signal });
    const reader = stream.body?.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const nextComputerEvent = async (): Promise<ComputerControl> => {
      for (;;) {
        const frames = buffer.split('\n\n');
        buffer = frames.pop() ?? '';
        for (const frame of frames) {
          if (frame.startsWith('data: ')) {
            const parsed = parseBotStreamEvent(JSON.parse(frame.slice(6)));
            if (parsed.success && parsed.data.type === 'bot.computer') {
              buffer =
                frames
                  .slice(frames.indexOf(frame) + 1)
                  .map((rest) => `${rest}\n\n`)
                  .join('') + buffer;
              return parsed.data.control;
            }
          }
        }
        const chunk = await reader?.read();
        if (chunk === undefined || chunk.done) {
          throw new Error('stream ended');
        }
        buffer += decoder.decode(chunk.value, { stream: true });
      }
    };
    expect((await nextComputerEvent()).active).toBe(true);

    const stopped = await fetch(`${baseUrl}/v1/bots/${botId}/computer-control/stop`, {
      method: 'POST',
    });
    expect(stopped.status).toBe(200);
    expect(await stopped.json()).toEqual({
      control: { computer: { id: macId, name: 'MacBook' }, active: false, stopped: true },
      cancelled: 0,
    });
    expect(await nextComputerEvent()).toMatchObject({ stopped: true, active: false });
    expect(store.listComputerControlAudit(botId).map((row) => row.kind)).toEqual(['stopped']);

    const sent = await fetch(`${baseUrl}/v1/bots/${botId}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content: 'Go on, carefully' }),
    });
    await sent.text();
    expect((await read()).stopped).toBe(false);
    expect(store.listComputerControlAudit(botId).map((row) => row.kind)).toEqual([
      'stopped',
      'allowed',
    ]);
    expect(
      (await fetch(`${baseUrl}/v1/bots/missing/computer-control/stop`, { method: 'POST' })).status,
    ).toBe(404);
  });
});
