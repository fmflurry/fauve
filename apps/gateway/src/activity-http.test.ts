import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  parseActivityList,
  parseBotStreamEvent,
  parseTmuxFrame,
  type ActivityChanged,
  type TmuxFrame,
} from '@fauve/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ModelProvider } from './echo-provider.js';
import { createGatewayServer } from './server.js';
import { openBotStore, type BotStore } from './store.js';
import { hostTmuxProbe } from './tmux-sessions.js';

const createdAt = '2026-12-09T10:00:00.000Z';
const golem = { id: '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6', name: 'Builder', createdAt };
const gatewayToken = 'test-gateway-token-0123456789abcdef';
const esc = String.fromCharCode(27);

const hasTmux = (() => {
  try {
    execFileSync('tmux', ['-V']);
    return true;
  } catch {
    return false;
  }
})();

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

async function start(
  provider: ModelProvider,
  socket: string,
  taskPanes = false,
): Promise<{
  baseUrl: string;
  store: BotStore;
}> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-activity-http-'));
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  store.createBot(golem);
  const server: Server = createGatewayServer({
    store,
    provider,
    corsOrigin: 'http://localhost:4200',
    ids: () => crypto.randomUUID(),
    clock: () => new Date(),
    rateLimitMax: 500,
    rateLimitWindowMs: 10_000,
    bodyLimitBytes: 64 * 1024,
    sandboxRoot: path.join(dir, 'sandbox'),
    workspaceRoot: path.join(dir, 'workspace'),
    sharedRoot: path.join(dir, 'shared'),
    attachmentsRoot: path.join(dir, 'attachments'),
    screenshotsRoot: path.join(dir, 'screenshots'),
    token: gatewayToken,
    peerAddress: () => '100.64.0.7',
    tmux: { taskPanes, probe: hostTmuxProbe('tmux', socket), checkDelaysMs: [300, 1_000] },
    activityTickMs: 500,
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('no port');
  }
  cleanups.push(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    store.close();
    await rm(dir, { recursive: true, force: true });
  });
  return { baseUrl: `http://127.0.0.1:${address.port}`, store };
}

function call(baseUrl: string, route: string, init: RequestInit = {}, token = gatewayToken) {
  return fetch(`${baseUrl}${route}`, {
    ...init,
    headers: { authorization: `Bearer ${token}`, ...(init.headers ?? {}) },
  });
}

async function readEvents<T>(
  response: Response,
  parse: (data: unknown) => T | null,
  done: (seen: readonly T[]) => boolean,
  ms = 6_000,
): Promise<T[]> {
  const reader = response.body?.getReader();
  if (reader === undefined) {
    throw new Error('no body');
  }
  const decoder = new TextDecoder();
  const seen: T[] = [];
  let buffer = '';
  const end = Date.now() + ms;
  while (!done(seen) && Date.now() < end) {
    const chunk = await Promise.race([
      reader.read(),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), end - Date.now())),
    ]);
    if (chunk === null || chunk.done) {
      break;
    }
    buffer += decoder.decode(chunk.value, { stream: true });
    const parts = buffer.split('\n\n');
    buffer = parts.pop() ?? '';
    for (const part of parts) {
      const data = part
        .split('\n')
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trim())
        .join('');
      if (data.length > 0) {
        const parsed = parse(JSON.parse(data));
        if (parsed !== null) {
          seen.push(parsed);
        }
      }
    }
  }
  await reader.cancel().catch(() => undefined);
  return seen;
}

const activityEvent = (data: unknown): ActivityChanged | null => {
  const parsed = parseBotStreamEvent(data);
  return parsed.success && parsed.data.type === 'activity.changed' ? parsed.data : null;
};

const frame = (data: unknown): TmuxFrame | null => {
  const parsed = parseTmuxFrame(data);
  return parsed.success ? parsed.data : null;
};

describe.skipIf(!hasTmux)('background work over HTTP (ADR 0266)', () => {
  it('streams a tracked agent in a real read-only pane and closes it with the task', async () => {
    const socket = `fauve-task-${process.pid}`;
    const probe = hostTmuxProbe('tmux', socket);
    const gate = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    const secret = 'never-print-this-value';
    const { baseUrl, store } = await start(
      {
        id: 'echo',
        async *complete() {
          yield 'STATUS: Preparing build\n';
          yield { kind: 'status', text: 'Reading files' };
          await gate.promise;
          yield { kind: 'status', text: 'Checking tests ' + secret };
          await finish.promise;
          yield 'Done';
        },
      },
      socket,
      true,
    );
    store.saveSecret('TOKEN', { value: secret, allGolems: true }, createdAt);
    const send = call(baseUrl, `/v1/bots/${golem.id}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content: 'Build the project', requestId: crypto.randomUUID() }),
    }).then((response) => response.text());
    try {
      await vi.waitFor(async () => expect(await probe.list()).toHaveLength(1), { timeout: 3000 });
      const [row] = await probe.list();
      expect(row?.name).toMatch(/^fauve-/);
      const listed = parseActivityList(await (await call(baseUrl, '/v1/activity')).json());
      if (!listed.success) throw Error('Invalid activity');
      expect(listed.data.items).toMatchObject([
        {
          kind: 'tmux',
          botId: golem.id,
          label: expect.stringContaining('Build the project'),
          tmux: { name: row?.name, turnId: expect.any(String) },
        },
      ]);
      const route = '/v1/activity/' + encodeURIComponent(listed.data.items[0]!.id);
      await vi.waitFor(async () =>
        expect(await probe.capture(row!.id, true)).toContain('Reading files'),
      );
      gate.resolve();
      const live = await call(baseUrl, route + '/live');
      const frames = await readEvents(
        live,
        frame,
        (seen) => seen.some((f) => f.type === 'frame' && f.text.includes('Checking tests')),
        3000,
      );
      expect(frames.at(-1)).toMatchObject({
        type: 'frame',
        text: expect.stringContaining('Checking tests'),
      });
      expect(await probe.capture(row!.id, true)).not.toContain(secret);
      const keys = await call(baseUrl, route + '/keys', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ input: [{ type: 'text', text: 'x' }] }),
      });
      expect(keys.status).toBe(409);
    } finally {
      gate.resolve();
      finish.resolve();
      await send;
    }
    await vi.waitFor(async () => expect(await probe.list()).toHaveLength(0));
  }, 10000);

  it('counts, lists, and streams the tmux session a golem started, read-only', async () => {
    const socket = `fauve-activity-${process.pid}`;
    cleanups.push(() => {
      try {
        execFileSync('tmux', ['-L', socket, 'kill-server'], { stdio: 'ignore' });
      } catch {
        // Already gone.
      }
    });
    const provider: ModelProvider = {
      id: 'echo',
      async *complete(turn) {
        const command =
          'tmux new-session -d -s golem-build \'while :; do printf "\\033[32mTests 12 passed\\033[0m\\n"; sleep 0.4; done\'';
        turn.toolInput?.({ command, description: 'Start the build in tmux' });
        execFileSync('tmux', [
          '-L',
          socket,
          'new-session',
          '-d',
          '-s',
          'golem-build',
          'while :; do printf "\\033[32mTests 12 passed\\033[0m\\n"; sleep 0.4; done',
        ]);
        yield 'Started the build in tmux.';
      },
    };
    const { baseUrl } = await start(provider, socket);
    const events = await call(baseUrl, '/v1/events');
    expect(events.status).toBe(200);
    const started = Date.now();
    const sent = await call(baseUrl, `/v1/bots/${golem.id}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content: 'Run the build in tmux', requestId: crypto.randomUUID() }),
    });
    expect(sent.status).toBeLessThan(300);
    await sent.text();
    const counts = await readEvents(events, activityEvent, (seen) =>
      seen.some((event) => event.golems.some((entry) => entry.botId === golem.id)),
    );
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(counts[0]).toEqual({ type: 'activity.changed', golems: [], other: 0 });
    expect(counts.at(-1)).toEqual({
      type: 'activity.changed',
      golems: [{ botId: golem.id, running: 1 }],
      other: 0,
    });

    const listed = await call(baseUrl, '/v1/activity');
    expect(listed.status).toBe(200);
    const list = parseActivityList(await listed.json());
    expect(list.success).toBe(true);
    const item = list.success ? list.data.items.find((entry) => entry.kind === 'tmux') : undefined;
    expect(item).toMatchObject({
      botId: golem.id,
      label: 'golem-build',
      tmux: { name: 'golem-build', mappedBy: 'tool-call' },
      endedAt: null,
    });
    expect(['detected', 'running']).toContain(item?.state);

    const live = await call(baseUrl, `/v1/activity/${encodeURIComponent(item?.id ?? '')}/live`);
    expect(live.status).toBe(200);
    const frames = await readEvents(live, frame, (seen) => seen.length >= 1, 4_000);
    expect(frames[0]).toMatchObject({ type: 'frame', truncated: false });
    expect(frames[0]?.type === 'frame' ? frames[0].text : '').toContain(
      `${esc}[32mTests 12 passed`,
    );

    for (const method of ['POST', 'PUT', 'PATCH']) {
      const refused = await call(
        baseUrl,
        `/v1/activity/${encodeURIComponent(item?.id ?? '')}/live`,
        { method, headers: { 'content-type': 'application/json' }, body: '{"keys":"q"}' },
      );
      expect(refused.status).toBeGreaterThanOrEqual(400);
    }

    const again = await call(baseUrl, `/v1/activity/${encodeURIComponent(item?.id ?? '')}/live`);
    execFileSync('tmux', ['-L', socket, 'kill-session', '-t', '=golem-build']);
    const tail = await readEvents(again, frame, (seen) => seen.some((f) => f.type === 'ended'));
    expect(tail.at(-1)?.type).toBe('ended');
    const after = parseActivityList(await (await call(baseUrl, '/v1/activity')).json());
    const ended = after.success ? after.data.items.find((entry) => entry.id === item?.id) : null;
    expect(ended?.state).toBe('ended');
  }, 20_000);

  it('answers a member with 403 and an unknown session with 404', async () => {
    const socket = `fauve-activity-member-${process.pid}`;
    const { baseUrl } = await start({ id: 'echo', async *complete() {} }, socket);
    const created = await call(baseUrl, '/v1/members', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Ana' }),
    });
    const member = (await created.json()) as { id: string };
    const pairing = await call(baseUrl, `/v1/members/${member.id}/pairing`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Ana phone', platform: 'ios' }),
    });
    const { code } = (await pairing.json()) as { code: string };
    const redeemed = await fetch(`${baseUrl}/v1/pairing/redeem`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code }),
    });
    const { token } = (await redeemed.json()) as { token: string };
    expect((await call(baseUrl, '/v1/activity', {}, token)).status).toBe(403);
    const steer = await call(
      baseUrl,
      '/v1/activity/tmux%3A%249%401/keys',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ input: [{ type: 'key', key: 'Enter' }] }),
      },
      token,
    );
    expect(steer.status).toBe(403);
    expect((await call(baseUrl, '/v1/activity/tmux%3A%249%401/live')).status).toBe(200);
    expect((await call(baseUrl, '/v1/activity/job%3A1/live')).status).toBe(404);
  });

  it('steers a running session with keys, and refuses bad input, unknown and ended sessions (ADR 0267)', async () => {
    const socket = `fauve-activity-steer-${process.pid}`;
    cleanups.push(() => {
      try {
        execFileSync('tmux', ['-L', socket, 'kill-server'], { stdio: 'ignore' });
      } catch {
        // Already gone.
      }
    });
    const { baseUrl } = await start({ id: 'echo', async *complete() {} }, socket);
    const steer = (id: string, body: unknown, raw?: string): Promise<Response> =>
      call(baseUrl, `/v1/activity/${encodeURIComponent(id)}/keys`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: raw ?? JSON.stringify(body),
      });
    const enter = { input: [{ type: 'key', key: 'Enter' }] };

    execFileSync('tmux', [
      '-L',
      socket,
      'new-session',
      '-d',
      '-s',
      'agent',
      'sleep 1.2; echo ready; while IFS= read -r line; do echo "got:$line"; done',
    ]);
    let id = '';
    await vi.waitFor(
      async () => {
        const list = parseActivityList(await (await call(baseUrl, '/v1/activity')).json());
        const item = list.success ? list.data.items.find((entry) => entry.label === 'agent') : null;
        expect(item?.state).toBe('running');
        id = item?.id ?? '';
      },
      { timeout: 6_000, interval: 300 },
    );

    expect((await steer(id, {}, 'not json')).status).toBe(400);
    expect((await steer(id, { input: [] })).status).toBe(400);
    expect((await steer(id, { input: [{ type: 'key', key: 'kill-server' }] })).status).toBe(400);
    expect((await steer(id, { input: [{ type: 'text', text: 'a\u001b[2J' }] })).status).toBe(400);
    const invalid = await steer(id, { input: [{ type: 'raw', text: 'x' }] });
    expect(await invalid.json()).toEqual({
      error: { code: 'invalid_input', message: 'The keys are not valid' },
    });

    expect((await steer('tmux:$99@1', enter)).status).toBe(404);
    expect((await steer('job:1', enter)).status).toBe(404);

    const sent = await steer(id, {
      input: [
        { type: 'text', text: 'hello; world' },
        { type: 'key', key: 'Enter' },
      ],
    });
    expect(sent.status).toBe(200);
    expect(await sent.json()).toEqual({ sent: 2 });
    const key = id.slice('tmux:'.length).split('@')[0] ?? '';
    await vi.waitFor(
      () => {
        const pane = execFileSync('tmux', ['-L', socket, 'capture-pane', '-p', '-t', `${key}:`], {
          encoding: 'utf8',
        });
        expect(pane).toContain('got:hello; world');
      },
      { timeout: 3_000 },
    );

    execFileSync('tmux', ['-L', socket, 'kill-session', '-t', '=agent']);
    await call(baseUrl, '/v1/activity');
    const ended = await steer(id, enter);
    expect(ended.status).toBe(409);
    expect(((await ended.json()) as { error: { code: string } }).error.code).toBe('not_steerable');
  }, 20_000);
});
