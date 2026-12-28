import { mkdtemp, readFile, rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { consumeSseBuffer, type ServerEvent } from '@fauve/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { AcpModelProvider } from './acp-provider.js';
import { EchoModelProvider, type ModelProvider } from './echo-provider.js';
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

async function start(options?: {
  token?: string;
  peerAddress?: string;
  approvalTimeoutMs?: number;
  provider?: (dir: string) => ModelProvider;
  autonomousOn?: boolean;
  log?: (line: string) => void;
}): Promise<{ baseUrl: string; store: BotStore; sandbox: string }> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-approval-http-'));
  const sandbox = path.join(dir, 'sandbox');
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  const server = createGatewayServer({
    store,
    provider: options?.provider?.(dir) ?? new EchoModelProvider(),
    corsOrigin: 'http://localhost:4200',
    ids: ids(),
    clock: () => new Date('2026-11-03T21:06:00.000Z'),
    now: () => new Date(),
    rateLimitMax: 100,
    rateLimitWindowMs: 10_000,
    bodyLimitBytes: 64 * 1024,
    sandboxRoot: sandbox,
    approvalTimeoutMs: options?.approvalTimeoutMs ?? 5_000,
    autonomousOn: options?.autonomousOn ?? false,
    log: options?.log,
    token: options?.token,
    peerAddress: options?.peerAddress === undefined ? undefined : () => options.peerAddress,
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
  return { baseUrl: `http://127.0.0.1:${address.port}`, store, sandbox };
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

async function createBot(baseUrl: string, name = 'Nimbus'): Promise<string> {
  const response = await fetch(`${baseUrl}/v1/bots`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name }),
  });
  const bot = (await response.json()) as { id: string };
  return bot.id;
}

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

const acpFixture = fileURLToPath(new URL('../fixtures/fake-acp-agent.mjs', import.meta.url));

describe('agent approval http', () => {
  it('stores no allow rule for always allow on an execute card and answers allow_once', async () => {
    const { baseUrl, store } = await start({
      provider: (dir) =>
        new AcpModelProvider({
          command: process.execPath,
          args: [acpFixture],
          root: path.join(dir, 'acp'),
          log: () => undefined,
        }),
    });
    const botId = await createBot(baseUrl);
    const response = await fetch(`${baseUrl}/v1/bots/${botId}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content: 'ASK KIND=execute', requestId: 'req-1' }),
    });
    const paused = await readUntil(response, (events) =>
      events.some((event) => event.type === 'approval.required'),
    );
    const card = paused.events.find((event) => event.type === 'approval.required');
    if (card?.type !== 'approval.required') {
      throw new Error('missing approval');
    }
    expect(card.approval.action).toBe('agent_tool_execute');
    const decision = await fetch(`${baseUrl}/v1/approvals/${card.approval.id}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ decision: 'always_allow' }),
    });
    expect(decision.status).toBe(200);
    const finished = await paused.finish();
    expect(finished.at(-1)).toMatchObject({
      type: 'chat.done',
      assistantMessage: { content: 'permission: yes' },
    });
    expect(store.findAllowRule(botId, 'agent_tool_execute')).toBeNull();
  });
});

describe('approval http', () => {
  it('runs with no card in autonomous mode, and asks again once Settings turns it off', async () => {
    const lines: string[] = [];
    const { baseUrl, sandbox, store } = await start({
      autonomousOn: true,
      log: (line) => lines.push(line),
    });
    const botId = await createBot(baseUrl);
    const send = (content: string, requestId: string): Promise<Response> =>
      fetch(`${baseUrl}/v1/bots/${botId}/messages`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ content, requestId }),
      });
    const settings = (await (await fetch(`${baseUrl}/v1/settings`)).json()) as {
      autonomous: boolean;
    };
    expect(settings.autonomous).toBe(true);

    const auto = await (
      await readUntil(await send('/do write_file a.txt yes', 'req-1'), () => false)
    ).finish();
    expect(auto.some((event) => event.type === 'approval.required')).toBe(false);
    expect(auto.at(-1)).toMatchObject({ type: 'chat.done' });
    expect(await readFile(path.join(sandbox, botId, 'a.txt'), 'utf8')).toBe('yes');
    const kinds = store
      .listApprovals({})
      .flatMap((approval) => store.listAudit(approval.id).map((event) => event.kind));
    expect(kinds).toEqual(['allowed_autonomous']);

    const off = await fetch(`${baseUrl}/v1/settings`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ autonomous: false }),
    });
    expect(off.status).toBe(200);
    const again = await fetch(`${baseUrl}/v1/settings`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ autonomous: false }),
    });
    expect(again.status).toBe(200);
    expect(lines.filter((line) => line.startsWith('settings: autonomous'))).toEqual([
      expect.stringMatching(/^settings: autonomous on -> off by device [0-9a-f-]{36} \(.+\)$/),
    ]);
    const asked = await readUntil(await send('/do write_file b.txt no', 'req-2'), (events) =>
      events.some((event) => event.type === 'approval.required'),
    );
    expect(asked.events.some((event) => event.type === 'approval.required')).toBe(true);
    const card = asked.events.find((event) => event.type === 'approval.required');
    if (card?.type === 'approval.required') {
      await fetch(`${baseUrl}/v1/approvals/${card.approval.id}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ decision: 'deny' }),
      });
    }
    await asked.finish();
  });

  it('writes the sandbox file only after approve once', async () => {
    const { baseUrl, sandbox, store } = await start();
    const botId = await createBot(baseUrl);
    const response = await fetch(`${baseUrl}/v1/bots/${botId}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        content: '/do write_file notes/hello.txt hello fauve',
        requestId: 'req-1',
      }),
    });
    const paused = await readUntil(response, (events) =>
      events.some((event) => event.type === 'approval.required'),
    );
    const approval = paused.events.find((event) => event.type === 'approval.required');
    if (approval?.type !== 'approval.required') {
      throw new Error('missing approval');
    }
    const listed = await fetch(`${baseUrl}/v1/approvals?status=pending&botId=${botId}`);
    expect(listed.status).toBe(200);
    expect(await listed.json()).toMatchObject({
      approvals: [{ id: approval.approval.id, status: 'pending' }],
    });

    const decision = await fetch(`${baseUrl}/v1/approvals/${approval.approval.id}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ decision: 'approve_once' }),
    });
    expect(decision.status).toBe(200);
    const finished = await paused.finish();
    expect(finished.at(-1)).toMatchObject({
      type: 'chat.done',
      assistantMessage: { content: 'Wrote notes/hello.txt in the sandbox.' },
    });
    expect(await readFile(path.join(sandbox, botId, 'notes', 'hello.txt'), 'utf8')).toBe(
      'hello fauve',
    );
    const audit = await fetch(`${baseUrl}/v1/approvals/${approval.approval.id}/audit`);
    expect(await audit.json()).toMatchObject({
      audit: [{ kind: 'requested' }, { kind: 'approved' }],
    });
    const again = await fetch(`${baseUrl}/v1/approvals/${approval.approval.id}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ decision: 'deny' }),
    });
    expect(again.status).toBe(409);
    expect(store.listApprovals({ status: 'pending' })).toEqual([]);
  });

  it('expires a pending /do card when the client disconnects', async () => {
    const { baseUrl, sandbox } = await start({ approvalTimeoutMs: 60_000 });
    const botId = await createBot(baseUrl);
    const client = new AbortController();
    const response = await fetch(`${baseUrl}/v1/bots/${botId}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content: '/do write_file left.txt too late', requestId: 'req-1' }),
      signal: client.signal,
    });
    const paused = await readUntil(response, (events) =>
      events.some((event) => event.type === 'approval.required'),
    );
    const card = paused.events.find((event) => event.type === 'approval.required');
    if (card?.type !== 'approval.required') {
      throw new Error('missing approval');
    }
    client.abort();
    const status = async (): Promise<string | undefined> => {
      const listed = (await (await fetch(`${baseUrl}/v1/approvals?botId=${botId}`)).json()) as {
        approvals: { id: string; status: string }[];
      };
      return listed.approvals.find((approval) => approval.id === card.approval.id)?.status;
    };
    await expect.poll(status, { timeout: 2_000 }).toBe('expired');
    const audit = await fetch(`${baseUrl}/v1/approvals/${card.approval.id}/audit`);
    expect(await audit.json()).toMatchObject({
      audit: [{ kind: 'requested' }, { kind: 'expired' }],
    });
    const late = await fetch(`${baseUrl}/v1/approvals/${card.approval.id}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ decision: 'approve_once' }),
    });
    expect(late.status).toBe(409);
    await expect(readFile(path.join(sandbox, botId, 'left.txt'), 'utf8')).rejects.toThrow();
  });

  it('denies a write, expires when nobody answers, and skips the prompt after always-allow', async () => {
    const { baseUrl, sandbox } = await start({ approvalTimeoutMs: 300 });
    const botId = await createBot(baseUrl);
    const deniedResponse = await fetch(`${baseUrl}/v1/bots/${botId}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content: '/do write_file secret.txt nope', requestId: 'req-deny' }),
    });
    const deniedPause = await readUntil(deniedResponse, (events) =>
      events.some((event) => event.type === 'approval.required'),
    );
    const deniedApproval = deniedPause.events.find((event) => event.type === 'approval.required');
    if (deniedApproval?.type !== 'approval.required') {
      throw new Error('missing approval');
    }
    const deny = await fetch(`${baseUrl}/v1/approvals/${deniedApproval.approval.id}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ decision: 'deny' }),
    });
    expect(deny.status).toBe(200);
    expect((await deniedPause.finish()).at(-1)).toMatchObject({
      type: 'chat.done',
      assistantMessage: { content: 'Denied write_file.' },
    });
    await expect(readFile(path.join(sandbox, botId, 'secret.txt'), 'utf8')).rejects.toThrow();

    const expiredResponse = await fetch(`${baseUrl}/v1/bots/${botId}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content: '/do write_file late.txt nope', requestId: 'req-late' }),
    });
    const expired = await readUntil(expiredResponse, (events) =>
      events.some((event) => event.type === 'chat.done'),
    );
    expect(expired.events.at(-1)).toMatchObject({
      type: 'chat.done',
      assistantMessage: { content: 'Expired write_file.' },
    });

    const allowedResponse = await fetch(`${baseUrl}/v1/bots/${botId}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content: '/do write_file first.txt one', requestId: 'req-allow' }),
    });
    const allowedPause = await readUntil(allowedResponse, (events) =>
      events.some((event) => event.type === 'approval.required'),
    );
    const allowed = allowedPause.events.find((event) => event.type === 'approval.required');
    if (allowed?.type !== 'approval.required') {
      throw new Error('missing approval');
    }
    expect(
      (
        await fetch(`${baseUrl}/v1/approvals/${allowed.approval.id}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ decision: 'always_allow' }),
        })
      ).status,
    ).toBe(200);
    await allowedPause.finish();
    const second = await fetch(`${baseUrl}/v1/bots/${botId}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content: '/do write_file second.txt two', requestId: 'req-second' }),
    });
    const secondEvents = consumeSseBuffer(await second.text()).events;
    expect(secondEvents.map((event) => event.type)).toEqual(['chat.ack', 'chat.done']);
    expect(await readFile(path.join(sandbox, botId, 'second.txt'), 'utf8')).toBe('two');
  });

  it('requires the shared token for a non-loopback peer', async () => {
    const { baseUrl } = await start({ token: 'fauve-shared-token', peerAddress: '100.64.0.2' });
    const missing = await fetch(`${baseUrl}/health`);
    expect(missing.status).toBe(401);
    expect(await missing.json()).toEqual({
      error: { code: 'unauthorized', message: 'A gateway token is required off loopback' },
    });
    const wrong = await fetch(`${baseUrl}/health`, { headers: { authorization: 'Bearer nope' } });
    expect(wrong.status).toBe(401);
    const ok = await fetch(`${baseUrl}/health`, {
      headers: { authorization: 'Bearer fauve-shared-token' },
    });
    expect(ok.status).toBe(200);
    const preflight = await fetch(`${baseUrl}/health`, { method: 'OPTIONS' });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-headers')).toContain('authorization');
  });

  it('lets a loopback peer through without the shared token', async () => {
    const { baseUrl } = await start({ token: 'fauve-shared-token' });
    expect((await fetch(`${baseUrl}/health`)).status).toBe(200);
  });
});
