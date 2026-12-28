import { mkdtemp, rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ComputerRegistration, ServerEvent } from '@fauve/shared';
import { runChatTurn } from './chat-turn.js';
import { samplePng } from './computer.js';
import { createComputerMcp, type ComputerStep, type ComputerVault } from './computer-mcp.js';
import { createComputerHub, type ComputerHub } from './computers.js';
import { createDecisionGate } from './decision-gate.js';
import type { ModelProvider } from './echo-provider.js';
import { computerInstruction } from './model-context.js';
import { createGatewayServer } from './server.js';
import { openBotStore, type BotStore } from './store.js';

const at = '2026-12-06T10:00:00.000Z';
const botId = '33333333-3333-4333-8333-333333333333';
const otherBot = '44444444-4444-4444-8444-444444444444';
const miniId = '11111111-1111-4111-8111-111111111111';
const bookId = '22222222-2222-4222-8222-222222222222';
const password = 'Mini-Login-2026!';
const gatewayToken = 'g'.repeat(40);

const registration = (name: string): ComputerRegistration => ({
  name,
  platform: 'darwin',
  supported: true,
  enabled: true,
  permissions: { screenRecording: true, accessibility: true },
  screen: { width: 1280, height: 800 },
});

type ToolReply = {
  result: {
    content: { type: string; text?: string; data?: string; mimeType?: string }[];
    isError: boolean;
  };
};

type Typable = ReturnType<ComputerVault['typable']>;

function hub(): ComputerHub {
  const computers = createComputerHub();
  computers.register(miniId, 'device-mini', true, registration('Mac mini'));
  computers.register(bookId, 'device-book', false, registration('MacBook'));
  return computers;
}

function setup(typable: Typable, allow = true, values = new Map<string, string>()) {
  const computers = hub();
  let current = typable;
  const vault: ComputerVault = {
    values: (id) => (id === botId ? values : new Map()),
    typable: (id) => (id === botId ? current : new Map()),
  };
  const mcp = createComputerMcp(computers, 'http://127.0.0.1:4937', Buffer.alloc(32, 2), vault);
  const asked: ComputerStep[] = [];
  let beforeAnswer: (() => void) | null = null;
  const turn = mcp.attach(botId, async (step) => {
    asked.push(step);
    beforeAnswer?.();
    return allow;
  });
  const call = (name: string, args: Record<string, unknown> = {}) =>
    mcp.answer(
      botId,
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
      turn.turn,
    ) as Promise<ToolReply>;
  return {
    computers,
    asked,
    call,
    setVault: (next: Typable) => (current = next),
    onAsk: (fn: () => void) => (beforeAnswer = fn),
  };
}

async function device(
  computers: ComputerHub,
  id = miniId,
  ok = true,
  message = 'Done.',
): Promise<unknown> {
  const [command] = await computers.poll(id, 200);
  if (command === undefined) {
    return null;
  }
  computers.complete(id, command.id, { ok, message, screenshot: ok ? samplePng : null });
  return command.action;
}

const bound = (computers: string[]): Typable =>
  new Map([['MAC_PASSWORD', { value: password, computers }]]);

describe('computer_type with a vault secret', () => {
  it('types the value on the computer it is bound to and answers without it', async () => {
    const { call, asked, computers } = setup(bound([miniId]));
    const replied = call('computer_type', {
      computer: 'Mac mini',
      text: '{{secrets.MAC_PASSWORD}}',
    });
    expect(await device(computers)).toEqual({ kind: 'type', text: password });
    const reply = await replied;
    expect(reply.result.isError).toBe(false);
    expect(reply.result.content[0]?.text).toMatch(
      /^Typed \(secret MAC_PASSWORD filled from the vault\)\.\nThe screenshot of Mac mini follows\./,
    );
    expect(reply.result.content[1]?.type).toBe('image');
    expect(JSON.stringify(reply)).not.toContain(password);
    expect(asked).toEqual([
      {
        computerId: miniId,
        computerName: 'Mac mini',
        action: { kind: 'type', text: '{{secrets.MAC_PASSWORD}}' },
      },
    ]);
  });

  it('fills a reference embedded in other text', async () => {
    const { call, computers } = setup(bound([miniId]));
    const replied = call('computer_type', {
      computer: miniId,
      text: 'pw: {{ secrets.MAC_PASSWORD }} end',
    });
    expect(await device(computers)).toEqual({ kind: 'type', text: `pw: ${password} end` });
    expect((await replied).result.content[0]?.text).toContain(
      'Typed (secret MAC_PASSWORD filled from the vault).',
    );
  });

  it('types nothing and asks nothing for a secret it does not hold', async () => {
    const { call, asked, computers } = setup(bound([miniId]));
    const reply = await call('computer_type', {
      computer: 'Mac mini',
      text: '{{secrets.NOPE}}',
    });
    expect(reply.result.isError).toBe(true);
    expect(reply.result.content[0]?.text).toContain('No secret named NOPE can be typed for you.');
    expect(reply.result.content[0]?.text).toContain('Nothing was typed.');
    expect(asked).toEqual([]);
    expect(await device(computers)).toBeNull();
  });

  it('types nothing on a computer the secret is not bound to', async () => {
    const { call, asked, computers } = setup(bound([miniId]));
    const reply = await call('computer_type', {
      computer: 'MacBook',
      text: '{{secrets.MAC_PASSWORD}}',
    });
    expect(reply.result.isError).toBe(true);
    expect(reply.result.content[0]?.text).toBe(
      `The secret MAC_PASSWORD may be typed only on Mac mini (id ${miniId}), not on MacBook. Nothing was typed.`,
    );
    expect(asked).toEqual([]);
    expect(await device(computers, bookId)).toBeNull();
    expect(await device(computers, miniId)).toBeNull();
  });

  it('never types a secret bound only to web hosts', async () => {
    const { call, computers } = setup(new Map([['SITE', { value: 'site-pass-1', computers: [] }]]));
    const reply = await call('computer_type', { computer: 'Mac mini', text: '{{secrets.SITE}}' });
    expect(reply.result.isError).toBe(true);
    expect(reply.result.content[0]?.text).toContain('may be typed only on no computer');
    expect(await device(computers)).toBeNull();
  });

  it('checks again once allowed: a secret unbound while the card waited types nothing', async () => {
    const { call, computers, setVault, onAsk } = setup(bound([miniId]));
    onAsk(() => setVault(bound([bookId])));
    const reply = await call('computer_type', {
      computer: 'Mac mini',
      text: '{{secrets.MAC_PASSWORD}}',
    });
    expect(reply.result.isError).toBe(true);
    expect(reply.result.content[0]?.text).toContain('may be typed only on MacBook');
    expect(await device(computers)).toBeNull();
  });

  it('types nothing when the owner does not allow it', async () => {
    const { call, computers } = setup(bound([miniId]), false);
    const reply = await call('computer_type', {
      computer: 'Mac mini',
      text: '{{secrets.MAC_PASSWORD}}',
    });
    expect(reply.result.content[0]?.text).toBe('The owner did not allow this step');
    expect(await device(computers)).toBeNull();
  });

  it('masks a value a device error or another tool would show', async () => {
    const values = new Map([['OWNER_TOKEN', 'owner-token-abcdef']]);
    const { call, computers } = setup(bound([miniId]), true, values);
    const typed = call('computer_type', {
      computer: 'Mac mini',
      text: '{{secrets.MAC_PASSWORD}}',
    });
    await device(computers, miniId, false, `Could not type ${password} here`);
    const failed = await typed;
    expect(failed.result.isError).toBe(true);
    expect(failed.result.content[0]?.text).toBe(
      'Mac mini: Could not type «secret MAC_PASSWORD, masked» here',
    );
    const shot = call('computer_screenshot', { computer: 'Mac mini' });
    await device(computers, miniId, true, 'Saw owner-token-abcdef on screen.');
    const reply = await shot;
    expect(reply.result.content[0]?.text).toContain('«secret OWNER_TOKEN, masked»');
    expect(JSON.stringify(reply)).not.toContain('owner-token-abcdef');
  });

  it('refuses a filled text the device could not type as it is', async () => {
    const { call, computers } = setup(
      new Map([['LONG', { value: 'x'.repeat(490), computers: [miniId] }]]),
    );
    const reply = await call('computer_type', {
      computer: 'Mac mini',
      text: 'abcdefghijkl {{secrets.LONG}}',
    });
    expect(reply.result.isError).toBe(true);
    expect(reply.result.content[0]?.text).toContain('cannot be typed with computer_type');
    expect(reply.result.content[0]?.text).not.toContain('xxxx');
    expect(await device(computers)).toBeNull();
  });

  it('types plain text as before', async () => {
    const { call, computers } = setup(bound([miniId]));
    const replied = call('computer_type', { computer: 'Mac mini', text: 'hello' });
    expect(await device(computers, miniId, true, 'Typed 5 characters.')).toEqual({
      kind: 'type',
      text: 'hello',
    });
    expect((await replied).result.content[0]?.text).toMatch(/^Mac mini: Typed 5 characters\./);
  });

  it('tells golems about secrets and the computer target', () => {
    expect(computerInstruction()).toContain('{{secrets.NAME}}');
    expect(computerInstruction()).toContain('"computer"');
  });
});

describe('the chat turn and a computer secret', () => {
  async function turnWith(autonomous: boolean, text: string) {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-computer-secret-'));
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    store.createBot({
      id: botId,
      name: 'Nimbus',
      createdAt: at,
      capabilities: ['bots', 'computer'],
    });
    const computers = hub();
    const computerMcp = createComputerMcp(computers, 'http://127.0.0.1:4937', undefined, {
      values: (id) => store.secretValuesFor(id),
      typable: (id) => store.formSecretsFor(id),
    });
    store.saveGolemSecret(botId, 'MAC_PASSWORD', password, { hosts: [], computers: [miniId] }, at);
    const gate = createDecisionGate({
      now: () => Date.now(),
      schedule: (fn, delayMs) => {
        const timer = setTimeout(fn, delayMs);
        return () => clearTimeout(timer);
      },
    });
    const ran: unknown[] = [];
    const replies: ToolReply[] = [];
    const provider: ModelProvider = {
      id: 'acp',
      async *complete(turn) {
        const route = turn.computerMcp?.url.split('/').at(-1);
        const pending = computerMcp.answer(
          botId,
          {
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name: 'computer_type', arguments: { computer: 'Mac mini', text } },
          },
          route,
        );
        ran.push(await device(computers, miniId, true, 'Typed 16 characters.'));
        replies.push((await pending) as ToolReply);
        yield 'done';
      },
    };
    const logged: string[] = [];
    const spies = (['log', 'info', 'warn', 'error'] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        logged.push(args.map(String).join(' '));
      }),
    );
    const events: ServerEvent[] = [];
    try {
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
          autonomous: () => autonomous,
        },
        { botId, content: 'unlock the mini', requestId: 'r1' },
      )) {
        events.push(event);
        if (event.type === 'approval.required') {
          const id = event.approval.id;
          setTimeout(() => gate.settle(id, 'approve_once'), 0);
        }
      }
    } finally {
      for (const spy of spies) {
        spy.mockRestore();
      }
    }
    const approvals = events.flatMap((event) =>
      event.type === 'approval.required' ? [event.approval] : [],
    );
    const audits = approvals.flatMap((approval) => store.listAudit(approval.id));
    const messages = store.listMessages(botId);
    store.close();
    await rm(dir, { recursive: true, force: true });
    return { events, approvals, audits, ran, replies, logged, messages };
  }

  it('always asks the owner, even in autonomous mode, and keeps the value out of everything', async () => {
    const { events, approvals, audits, ran, replies, logged, messages } = await turnWith(
      true,
      '{{secrets.MAC_PASSWORD}}',
    );
    expect(approvals.map((approval) => [approval.action, approval.argsSummary])).toEqual([
      ['agent_computer_type', 'Computer: Mac mini\ntype (24 chars): "{{secrets.MAC_PASSWORD}}"'],
    ]);
    expect(audits.map((audit) => audit.decision)).not.toContain('allowed_autonomous');
    expect(ran).toEqual([{ kind: 'type', text: password }]);
    expect(replies[0]?.result.content[0]?.text).toContain(
      'Typed (secret MAC_PASSWORD filled from the vault).',
    );
    for (const place of [events, audits, replies, logged, messages]) {
      expect(JSON.stringify(place)).not.toContain(password);
    }
  });

  it('still approves plain typing with no card in autonomous mode', async () => {
    const { approvals, ran } = await turnWith(true, 'hello');
    expect(approvals).toEqual([]);
    expect(ran).toEqual([{ kind: 'type', text: 'hello' }]);
  });
});

describe('a secret input bound to a computer', () => {
  const dirs: string[] = [];
  const cleanups: (() => Promise<void>)[] = [];
  afterEach(async () => {
    await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
    await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  async function start(): Promise<{ baseUrl: string; store: BotStore }> {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-computer-secret-route-'));
    dirs.push(dir);
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    store.createBot({ id: botId, name: 'Nimbus', createdAt: at });
    store.createBot({ id: otherBot, name: 'Ledger', createdAt: at });
    cleanups.push(async () => store.close());
    const server: Server = createGatewayServer({
      store,
      computers: hub(),
      provider: { id: 'echo', async *complete() {} },
      corsOrigin: 'http://localhost:4200',
      ids: () => crypto.randomUUID(),
      clock: () => new Date(at),
      now: () => new Date(at),
      rateLimitMax: 500,
      rateLimitWindowMs: 10_000,
      bodyLimitBytes: 64 * 1024,
      token: gatewayToken,
      peerAddress: () => '100.64.0.7',
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    if (address === null || typeof address === 'string') {
      throw new Error('no port');
    }
    cleanups.unshift(
      () =>
        new Promise<void>((resolve) => {
          server.closeAllConnections();
          server.close(() => resolve());
        }),
    );
    return { baseUrl: `http://127.0.0.1:${address.port}`, store };
  }

  const put = (baseUrl: string, route: string, body: unknown) =>
    fetch(`${baseUrl}${route}`, {
      method: 'PUT',
      headers: { authorization: `Bearer ${gatewayToken}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  it('stores the computer with the grant and shows it, never the value', async () => {
    const { baseUrl, store } = await start();
    const saved = await put(baseUrl, `/v1/bots/${botId}/secrets/MAC_PASSWORD`, {
      value: password,
      computer: miniId.toUpperCase(),
    });
    expect(saved.status).toBe(201);
    const text = await saved.text();
    expect(text).not.toContain(password);
    expect(JSON.parse(text)).toEqual({
      name: 'MAC_PASSWORD',
      allGolems: false,
      botIds: [botId],
      updatedAt: at,
      origin: 'form',
      hosts: [],
      computers: [miniId],
    });
    expect(store.formSecretsFor(botId).get('MAC_PASSWORD')).toEqual({
      value: password,
      hosts: [],
      computers: [miniId],
    });
    expect(store.formSecretsFor(otherBot).has('MAC_PASSWORD')).toBe(false);
  });

  it('refuses an unknown computer, and a host with a computer', async () => {
    const { baseUrl, store } = await start();
    const unknown = await put(baseUrl, `/v1/bots/${botId}/secrets/MAC_PASSWORD`, {
      value: password,
      computer: '99999999-9999-4999-8999-999999999999',
    });
    expect(unknown.status).toBe(400);
    expect(await unknown.json()).toMatchObject({ error: { code: 'secret_unknown_computer' } });
    const both = await put(baseUrl, `/v1/bots/${botId}/secrets/MAC_PASSWORD`, {
      value: password,
      computer: miniId,
      hosts: ['example.com'],
    });
    expect(both.status).toBe(400);
    expect(store.listSecrets()).toEqual([]);
  });

  it('leaves a host-bound secret as it was, and adds a computer to a shared one', async () => {
    const { baseUrl, store } = await start();
    const site = await put(baseUrl, `/v1/bots/${botId}/secrets/SITE_PASSWORD`, {
      value: 'site-pass-2026',
      hosts: ['app.example.com'],
    });
    expect(await site.json()).toEqual({
      name: 'SITE_PASSWORD',
      allGolems: false,
      botIds: [botId],
      updatedAt: at,
      origin: 'form',
      hosts: ['app.example.com'],
    });
    expect(store.formSecretsFor(botId).get('SITE_PASSWORD')).toEqual({
      value: 'site-pass-2026',
      hosts: ['app.example.com'],
      computers: [],
    });
    store.saveSecret('SHARED_PASSWORD', { value: 'stale', allGolems: true }, at);
    store.saveSecret('SHARED_PASSWORD', { hosts: ['example.org'] }, at);
    const shared = await put(baseUrl, `/v1/bots/${botId}/secrets/SHARED_PASSWORD`, {
      value: 'shared-pass-2026',
      computer: miniId,
    });
    expect(shared.status).toBe(200);
    expect(store.formSecretsFor(botId).get('SHARED_PASSWORD')).toEqual({
      value: 'shared-pass-2026',
      hosts: ['example.org'],
      computers: [miniId],
    });
  });

  it('lets the owner unbind the computers from Settings', async () => {
    const { baseUrl, store } = await start();
    await put(baseUrl, `/v1/bots/${botId}/secrets/MAC_PASSWORD`, {
      value: password,
      computer: miniId,
    });
    const cleared = await put(baseUrl, '/v1/secrets/MAC_PASSWORD', { computers: [] });
    expect(cleared.status).toBe(200);
    expect(await cleared.json()).toMatchObject({ origin: 'owner', hosts: [] });
    expect(store.formSecretsFor(botId).has('MAC_PASSWORD')).toBe(false);
  });
});
