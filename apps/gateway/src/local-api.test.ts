import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
  chmod,
} from 'node:fs/promises';
import { createServer, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Approval } from '@fauve/shared';
import { BotTurns } from './bot-turns.js';
import type { ChatTurnDeps } from './chat-turn.js';
import { EchoModelProvider, type ModelProvider, type ModelTurn } from './echo-provider.js';
import {
  createGolemRateLimiter,
  createLocalApi,
  defaultLocalApiTokenFile,
  ensureLocalApiToken,
  listenLocalApi,
  localApiDefaultPort,
  localApiPort,
  localApiPortClash,
  localApiTokenFile,
  localRunPrompt,
  localTaskMaxLength,
  resolveGolem,
  type LocalApi,
} from './local-api.js';
import { PrWatcher } from './pr-watch.js';
import { gatewayTurnDeps } from './server.js';
import { openBotStore, type BotStore } from './store.js';
import { readTlsConfig } from './tls-front.js';

const nimbus = '11111111-2222-4333-8444-555555555555';
const ledger = '22222222-3333-4444-8555-666666666666';
const sealed = '33333333-4444-4555-8666-777777777777';
const memberId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const at = '2026-11-27T10:00:00.000Z';
const token = 'a'.repeat(64);
const port = 4939;

let cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.reverse()) {
    await cleanup();
  }
  cleanups = [];
});

async function tempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), prefix));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

class FailingProvider implements ModelProvider {
  readonly id = 'echo' as const;
  // eslint-disable-next-line require-yield
  async *complete(_turn: ModelTurn): AsyncIterable<string> {
    throw new Error('The agent is signed out');
  }
}

type Harness = {
  readonly api: LocalApi;
  readonly store: BotStore;
  readonly turns: BotTurns;
  readonly url: string;
  readonly clock: { time: number };
};

async function harness(
  options: { provider?: ModelProvider; runsPerHour?: number; prWatcher?: PrWatcher } = {},
): Promise<Harness> {
  const dir = await tempDir('fauve-local-api-');
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  store.createBot({ id: nimbus, name: 'Nimbus', createdAt: at });
  store.createBot({ id: ledger, name: 'Ledger', createdAt: at });
  store.createBot({ id: sealed, name: 'Vault', createdAt: at });
  store.createMember({ id: memberId, name: 'Ana', createdAt: at });
  store.updateMember(memberId, { permissions: ['golems.chat'], golemIds: [sealed] });
  const turns = new BotTurns();
  let count = 0;
  const deps: ChatTurnDeps = {
    store,
    provider: options.provider ?? new EchoModelProvider(),
    ids: () => `00000000-0000-4000-8000-${(++count).toString(16).padStart(12, '0')}`,
    clock: () => new Date(at),
    trackTurn: (botId, stop, info) => turns.join(botId, stop, info),
    providerRetryDelayMs: 0,
  };
  const clock = { time: Date.parse(at) };
  const api = createLocalApi({
    deps: () => deps,
    token,
    port,
    now: () => clock.time,
    ...(options.runsPerHour === undefined ? {} : { runsPerHour: options.runsPerHour }),
    ...(options.prWatcher === undefined ? {} : { prWatcher: () => options.prWatcher ?? null }),
  });
  await new Promise<void>((resolve) => api.server.listen(0, '127.0.0.1', resolve));
  cleanups.push(async () => {
    await api.settled();
    await new Promise<void>((resolve) => api.server.close(() => resolve()));
    store.close();
  });
  const address = api.server.address() as AddressInfo;
  return { api, store, turns, url: `http://127.0.0.1:${address.port}`, clock };
}

type Reply = {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: unknown;
};

function call(
  url: string,
  method: string,
  route: string,
  options: { headers?: Record<string, string>; body?: unknown; auth?: boolean } = {},
): Promise<Reply> {
  const target = new URL(route, url);
  const headers: Record<string, string> = {
    Host: `127.0.0.1:${port}`,
    ...(options.auth === false ? {} : { Authorization: `Bearer ${token}` }),
    ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }),
    ...options.headers,
  };
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: target.hostname,
        port: target.port,
        path: `${target.pathname}${target.search}`,
        method,
        headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: text.length === 0 ? null : (JSON.parse(text) as unknown),
          });
        });
      },
    );
    req.on('error', reject);
    if (options.body !== undefined) {
      req.write(typeof options.body === 'string' ? options.body : JSON.stringify(options.body));
    }
    req.end();
  });
}

function errorCode(reply: Reply): string | undefined {
  return (reply.body as { error?: { code?: string } } | null)?.error?.code;
}

async function startRun(h: Harness, golem: string, task = 'Summarize the open pull requests') {
  return call(h.url, 'POST', '/v1/run', { body: { golem, task } });
}

describe('the local API token file', () => {
  it('is created with 64 hex characters, mode 0600, in a 0700 folder', async () => {
    const dir = await tempDir('fauve-token-');
    const file = path.join(dir, 'config', 'fauve', 'local-api-token');
    const created = ensureLocalApiToken(file, dir);
    expect(created).toMatch(/^[0-9a-f]{64}$/);
    expect((await readFile(file, 'utf8')).trim()).toBe(created);
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    expect((await stat(path.dirname(file))).mode & 0o777).toBe(0o700);
    expect(ensureLocalApiToken(file, dir)).toBe(created);
  });

  it('is rewritten with mode 0600 and the same token when its mode drifted', async () => {
    const dir = await tempDir('fauve-token-');
    const file = path.join(dir, 'local-api-token');
    const first = ensureLocalApiToken(file, dir);
    await chmod(file, 0o644);
    expect(ensureLocalApiToken(file, dir)).toBe(first);
    expect((await stat(file)).mode & 0o777).toBe(0o600);
  });

  it('gets a fresh token when it holds something else, and replaces a symlink', async () => {
    const dir = await tempDir('fauve-token-');
    const file = path.join(dir, 'local-api-token');
    await writeFile(file, 'not a token\n', { mode: 0o600 });
    const fresh = ensureLocalApiToken(file, dir);
    expect(fresh).toMatch(/^[0-9a-f]{64}$/);
    const elsewhere = path.join(dir, 'elsewhere');
    await writeFile(elsewhere, 'untouched');
    await rm(file);
    await symlink(elsewhere, file);
    ensureLocalApiToken(file, dir);
    expect((await lstat(file)).isSymbolicLink()).toBe(false);
    expect(await readFile(elsewhere, 'utf8')).toBe('untouched');
  });

  it('puts the default folder back to 0700', async () => {
    const home = await tempDir('fauve-home-');
    const file = defaultLocalApiTokenFile(home);
    await mkdir(path.dirname(file), { recursive: true, mode: 0o755 });
    await chmod(path.dirname(file), 0o755);
    ensureLocalApiToken(file, home);
    expect((await stat(path.dirname(file))).mode & 0o777).toBe(0o700);
  });

  it('reads its path and the port from the environment', () => {
    expect(localApiTokenFile({}, '/home/me')).toBe('/home/me/.config/fauve/local-api-token');
    expect(localApiTokenFile({ FAUVE_LOCAL_API_TOKEN_FILE: '/tmp/t/token' }, '/home/me')).toBe(
      '/tmp/t/token',
    );
    expect(localApiPort({})).toBe(4939);
    expect(localApiPort({ FAUVE_LOCAL_API_PORT: ' 5000 ' })).toBe(5000);
    expect(() => localApiPort({ FAUVE_LOCAL_API_PORT: '0.0.0.0' })).toThrow(/FAUVE_LOCAL_API_PORT/);
    expect(() => localApiPort({ FAUVE_LOCAL_API_PORT: '70000' })).toThrow();
  });
});

describe('the local API refuses', () => {
  it('a missing or wrong token with 401 and no detail, and a token in the query string', async () => {
    const h = await harness();
    const missing = await call(h.url, 'GET', '/v1/golems', { auth: false });
    expect(missing.status).toBe(401);
    expect(missing.body).toEqual({ error: { code: 'unauthorized' } });
    const wrong = await call(h.url, 'GET', '/v1/golems', {
      headers: { Authorization: `Bearer ${'b'.repeat(64)}` },
    });
    expect(wrong.status).toBe(401);
    const short = await call(h.url, 'GET', '/v1/golems', {
      headers: { Authorization: 'Bearer abc' },
    });
    expect(short.status).toBe(401);
    const query = await call(h.url, 'GET', `/v1/golems?token=${token}`, { auth: false });
    expect(query.status).toBe(401);
    const basic = await call(h.url, 'GET', '/v1/golems', { headers: { Authorization: token } });
    expect(basic.status).toBe(401);
  });

  it('a browser: Origin, an http Referer, Sec-Fetch-Mode, and OPTIONS, with no CORS header', async () => {
    const h = await harness();
    for (const headers of [
      { Origin: 'http://127.0.0.1:4939' },
      { Origin: 'null' },
      { Referer: 'https://evil.example/page' },
      { Referer: 'http://localhost/' },
      { 'Sec-Fetch-Mode': 'cors' },
    ]) {
      const reply = await call(h.url, 'POST', '/v1/run', {
        headers,
        body: { golem: 'Nimbus', task: 'x' },
      });
      expect(reply.status).toBe(403);
      expect(errorCode(reply)).toBe('browser_origin_refused');
      expect(reply.headers['access-control-allow-origin']).toBeUndefined();
    }
    const options = await call(h.url, 'OPTIONS', '/v1/run');
    expect(options.status).toBe(403);
    expect(Object.keys(options.headers).some((name) => name.startsWith('access-control'))).toBe(
      false,
    );
    const plain = await call(h.url, 'GET', '/v1/golems', { headers: { Referer: 'git-hook' } });
    expect(plain.status).toBe(200);
    expect(h.api.getRun('00000000-0000-4000-8000-000000000000')).toBeNull();
  });

  it('a Host that is not the loopback, so DNS rebinding fails', async () => {
    const h = await harness();
    for (const host of [
      'evil.example:4939',
      '127.0.0.1:9999',
      '192.168.1.10:4939',
      'localhost.evil',
    ]) {
      const reply = await call(h.url, 'GET', '/health', { headers: { Host: host } });
      expect(reply.status).toBe(403);
      expect(errorCode(reply)).toBe('host_refused');
    }
    for (const host of ['127.0.0.1:4939', 'localhost:4939', '127.0.0.1', 'LOCALHOST']) {
      const reply = await call(h.url, 'GET', '/health', { headers: { Host: host } });
      expect(reply.status).toBe(200);
      expect(reply.body).toEqual({ ok: true });
    }
  });

  it('an unknown golem with 404, a sealed golem with 403, and an empty or long task with 400', async () => {
    const h = await harness();
    expect(errorCode(await startRun(h, 'Nobody'))).toBe('golem_not_found');
    expect((await startRun(h, 'Nobody')).status).toBe(404);
    const sealedReply = await startRun(h, 'Vault');
    expect(sealedReply.status).toBe(403);
    expect(errorCode(sealedReply)).toBe('golem_sealed');
    const empty = await startRun(h, 'Nimbus', '   ');
    expect(empty.status).toBe(400);
    expect(errorCode(empty)).toBe('task_required');
    const long = await startRun(h, 'Nimbus', 'x'.repeat(localTaskMaxLength + 1));
    expect(errorCode(long)).toBe('task_too_long');
    expect(errorCode(await call(h.url, 'POST', '/v1/run', { body: { task: 'x' } }))).toBe(
      'golem_required',
    );
    expect(errorCode(await call(h.url, 'POST', '/v1/run', { body: 'not json' }))).toBe(
      'invalid_json',
    );
    expect(errorCode(await call(h.url, 'POST', '/v1/run', { body: 'x'.repeat(70_000) }))).toBe(
      'body_too_large',
    );
    expect(h.turns.working()).toEqual([]);
    expect(h.store.listMessages(nimbus)).toEqual([]);
  });

  it('two golems of one name, until the id is used', async () => {
    const h = await harness();
    const twin = '44444444-5555-4666-8777-888888888888';
    h.store.createBot({ id: twin, name: 'nimbus', createdAt: at });
    const reply = await startRun(h, 'Nimbus');
    expect(reply.status).toBe(409);
    expect(errorCode(reply)).toBe('golem_ambiguous');
    expect((await startRun(h, twin)).status).toBe(202);
  });
});

describe('the local API has no owner route', () => {
  it('answers 404 on every route but run, golems, and health', async () => {
    const h = await harness();
    const routes: [string, string][] = [
      ['GET', '/v1/bots'],
      ['POST', '/do'],
      ['GET', '/do'],
      ['GET', '/v1/settings'],
      ['PATCH', '/v1/settings'],
      ['GET', '/v1/approvals'],
      ['POST', `/v1/approvals/cccccccc-dddd-4eee-8fff-111111111111`],
      ['GET', `/v1/bots/${nimbus}/memory`],
      ['GET', '/v1/skills'],
      ['GET', '/v1/boards'],
      ['GET', '/v1/mcp'],
      ['GET', '/v1/token'],
      ['DELETE', `/v1/bots/${nimbus}`],
      ['GET', '/v1/run'],
      ['DELETE', '/v1/run/cccccccc-dddd-4eee-8fff-111111111111'],
      ['POST', '/v1/golems'],
      ['GET', '/'],
    ];
    for (const [method, route] of routes) {
      const reply = await call(h.url, method, route, {
        ...(method === 'GET' || method === 'DELETE' ? {} : { body: {} }),
      });
      expect(`${method} ${route} ${reply.status}`).toBe(`${method} ${route} 404`);
      expect(JSON.stringify(reply.body)).not.toContain(token);
    }
    expect(h.store.getBot(nimbus)).not.toBeNull();
  });

  it('lists golems by id and name only, leaving out a sealed golem', async () => {
    const h = await harness();
    const reply = await call(h.url, 'GET', '/v1/golems');
    expect(reply.status).toBe(200);
    const golems = reply.body as { id: string; name: string }[];
    expect(golems.map((golem) => golem.name).sort()).toEqual(
      expect.arrayContaining(['Ledger', 'Nimbus']),
    );
    expect(golems.some((golem) => golem.id === sealed)).toBe(false);
    for (const golem of golems) {
      expect(Object.keys(golem).sort()).toEqual(['id', 'name']);
    }
  });

  it('runs a task that asks to approve a pending request without approving it', async () => {
    const h = await harness();
    const approval: Approval = {
      id: 'cccccccc-dddd-4eee-8fff-111111111111',
      botId: nimbus,
      action: 'write_file',
      riskLevel: 'high',
      argsSummary: 'write_file notes.md (12 bytes)',
      status: 'pending',
      createdAt: at,
      expiresAt: '2026-11-27T11:00:00.000Z',
      decidedAt: null,
    };
    h.store.insertApproval(approval);
    for (const task of [
      `/approve ${approval.id}`,
      `APPROVE ${approval.id}`,
      `/do approve ${approval.id}`,
    ]) {
      const reply = await startRun(h, 'Nimbus', task);
      expect(reply.status).toBe(202);
    }
    await h.api.settled();
    expect(h.store.getApproval(approval.id)?.status).toBe('pending');
    expect(h.store.listAudit(approval.id)).toEqual([]);
    const decide = await call(h.url, 'POST', `/v1/approvals/${approval.id}`, {
      body: { decision: 'approve' },
    });
    expect(decide.status).toBe(404);
    expect(h.store.getApproval(approval.id)?.status).toBe('pending');
  });
});

describe('a local run', () => {
  it('starts with 202, is a fresh unattended turn of the golem, and reads back its report', async () => {
    const h = await harness();
    const started = await startRun(h, 'nimbus', 'Check the build');
    expect(started.status).toBe(202);
    const { runId } = started.body as { runId: string };
    expect(runId).toMatch(/^[0-9a-f-]{36}$/);
    await h.api.settled();
    const read = await call(h.url, 'GET', `/v1/run/${runId}`);
    expect(read.status).toBe(200);
    const run = read.body as Record<string, unknown>;
    expect(run.status).toBe('done');
    expect(run.golem).toEqual({ id: nimbus, name: 'Nimbus' });
    expect(run.report).toContain('Check the build');
    expect(run.error).toBeNull();
    expect(typeof run.tail).toBe('string');
    expect((run.tail as string).length).toBeGreaterThan(0);
    expect(run.finishedAt).not.toBeNull();
    expect(h.turns.working()).toEqual([]);
    expect(localRunPrompt('/do x').startsWith('/do')).toBe(false);
  });

  it('shows as a named turn of the golem while it runs', async () => {
    const h = await harness();
    const seen: string[] = [];
    h.turns.onTurns((_botId, turns) => {
      for (const turn of turns) {
        seen.push(turn.label);
      }
    });
    await startRun(h, 'Ledger', 'Tag the release');
    await h.api.settled();
    expect(seen).toContain('Command line: Tag the release');
  });

  it('fails with the agent error and answers 404 for a run it did not start', async () => {
    const h = await harness({ provider: new FailingProvider() });
    const started = await startRun(h, 'Nimbus');
    const { runId } = started.body as { runId: string };
    await h.api.settled();
    const run = (await call(h.url, 'GET', `/v1/run/${runId}`)).body as Record<string, unknown>;
    expect(run.status).toBe('failed');
    expect(typeof run.error).toBe('string');
    expect(run.report).toBeNull();
    const unknown = await call(h.url, 'GET', '/v1/run/cccccccc-dddd-4eee-8fff-111111111111');
    expect(unknown.status).toBe(404);
    expect(errorCode(unknown)).toBe('run_not_found');
  });
});

describe('thirty runs an hour per golem', () => {
  it('answers the 31st with 429 and Retry-After, lets another golem run, and slides', async () => {
    const h = await harness();
    for (let index = 0; index < 30; index += 1) {
      h.clock.time += 1000;
      expect((await startRun(h, 'Nimbus', `task ${index}`)).status).toBe(202);
    }
    await h.api.settled();
    const refused = await startRun(h, 'Nimbus');
    expect(refused.status).toBe(429);
    expect(errorCode(refused)).toBe('golem_rate_limited');
    const body = refused.body as {
      golem: { id: string; name: string };
      limit: { runs: number; windowSeconds: number };
      retryAfter: number;
    };
    expect(body.golem).toEqual({ id: nimbus, name: 'Nimbus' });
    expect(body.limit).toEqual({ runs: 30, windowSeconds: 3600 });
    expect(refused.headers['retry-after']).toBe('3571');
    expect(body.retryAfter).toBe(3571);
    const messages = h.store.listMessages(nimbus)?.length;
    expect((await startRun(h, 'Nimbus')).status).toBe(429);
    expect(h.store.listMessages(nimbus)?.length).toBe(messages);
    expect((await startRun(h, 'Ledger')).status).toBe(202);
    h.clock.time += 3_571_000;
    expect((await startRun(h, 'Nimbus')).status).toBe(202);
    expect((await startRun(h, 'Nimbus')).status).toBe(429);
    h.clock.time += 1000;
    expect((await startRun(h, 'Nimbus')).status).toBe(202);
  });

  it('keeps a bounded map of golems and prunes the empty ones', () => {
    let time = 0;
    const limiter = createGolemRateLimiter(2, 1000, () => time, 3);
    expect(limiter.take('a').allowed).toBe(true);
    expect(limiter.take('b').allowed).toBe(true);
    expect(limiter.take('c').allowed).toBe(true);
    expect(limiter.size()).toBe(3);
    expect(limiter.take('d').allowed).toBe(true);
    expect(limiter.size()).toBe(3);
    time = 5000;
    expect(limiter.take('e').allowed).toBe(true);
    expect(limiter.size()).toBe(1);
    expect(limiter.take('e').allowed).toBe(true);
    const refused = limiter.take('e');
    expect(refused).toEqual({ allowed: false, retryAfter: 1 });
  });
});

describe('local API helpers', () => {
  it('resolves a golem by id, then by name with any case', () => {
    const bots = [
      { id: nimbus, name: 'Nimbus' },
      { id: ledger, name: 'Ledger' },
    ] as Parameters<typeof resolveGolem>[0];
    expect(resolveGolem(bots, ledger)?.toString()).toBeDefined();
    expect(resolveGolem(bots, ' LEDGER ')).toEqual(bots[1]);
    expect(resolveGolem(bots, 'nobody')).toBeNull();
  });

  it('logs a taken port instead of stopping the gateway', async () => {
    const blocker: Server = createServer();
    await new Promise<void>((resolve) => blocker.listen(0, '127.0.0.1', resolve));
    const taken = (blocker.address() as AddressInfo).port;
    const h = await harness();
    const second = createLocalApi({ deps: () => ({}) as ChatTurnDeps, token, port: taken });
    const lines: string[] = [];
    await new Promise<void>((resolve) => {
      listenLocalApi(second, taken, (line) => {
        lines.push(line);
        resolve();
      });
    });
    expect(lines[0]).toContain(`127.0.0.1:${taken}`);
    await new Promise<void>((resolve) => blocker.close(() => resolve()));
    expect(h.api.server.listening).toBe(true);
  });

  it('listens on 127.0.0.1 only', async () => {
    const api = createLocalApi({ deps: () => ({}) as ChatTurnDeps, token, port: 0 });
    await new Promise<void>((resolve) => listenLocalApi(api, 0, () => undefined, resolve));
    expect((api.server.address() as AddressInfo).address).toBe('127.0.0.1');
    await new Promise<void>((resolve) => api.server.close(() => resolve()));
  });

  it('does not share a port with the gateway or its HTTPS front', () => {
    expect(localApiPortClash(4939, { plain: 4937, tls: null })).toBeNull();
    expect(localApiPortClash(4939, { plain: 4937, tls: 8443 })).toBeNull();
    expect(localApiPortClash(4937, { plain: 4937, tls: null })).toContain("gateway's own port");
  });

  it('refuses FAUVE_LOCAL_API_PORT set to the HTTPS port', () => {
    const tls = readTlsConfig({ FAUVE_TLS_CERT: 'cert.pem', FAUVE_TLS_KEY: 'key.pem' }, 4937);
    const clash = localApiPortClash(localApiPort({ FAUVE_LOCAL_API_PORT: '4938' }), {
      plain: 4937,
      tls: tls?.port ?? null,
    });
    expect(clash).toContain('FAUVE_TLS_PORT');
    expect(clash).toContain('4790');
  });

  it('defaults to 4939, beside the HTTPS front on 4938, so both start out of the box', () => {
    const tls = readTlsConfig({ FAUVE_TLS_CERT: 'cert.pem', FAUVE_TLS_KEY: 'key.pem' }, 4937);
    expect(tls?.port).toBe(4938);
    expect(localApiDefaultPort).toBe(4939);
    expect(localApiPort({})).not.toBe(tls?.port);
    expect(localApiPortClash(localApiPort({}), { plain: 4937, tls: tls?.port ?? null })).toBeNull();
  });

  it('has no turn plumbing for a server the gateway did not create', () => {
    expect(gatewayTurnDeps(createServer())).toBeNull();
  });
});

describe('the watch route (ADR 0223)', () => {
  async function withWatcher() {
    const dir = await tempDir('fauve-local-watch-');
    const watcher = new PrWatcher({
      repo: 'examples/fauve',
      source: { listOpen: async () => [], get: async () => null, merge: async () => undefined },
      stateFile: path.join(dir, 'pr-watch.json'),
      shipper: 'Ledger',
      dev: 'Nimbus',
      deliver: () => true,
    });
    return { watcher, h: await harness({ prWatcher: watcher }) };
  }

  it('registers a branch for a golem, lists it, and removes it', async () => {
    const { watcher, h } = await withWatcher();
    const created = await call(h.url, 'POST', '/v1/watch', {
      body: {
        branch: 'claude/task-eopxgq',
        golem: 'nimbus',
        session: 'session_01ABC',
        note: 'PR watcher',
      },
    });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      branch: 'claude/task-eopxgq',
      pr: null,
      golem: 'nimbus',
      session: 'session_01ABC',
    });
    expect(watcher.watches()).toHaveLength(1);
    const listed = await call(h.url, 'GET', '/v1/watch');
    expect(listed.body).toMatchObject({ watches: [{ branch: 'claude/task-eopxgq' }], pending: 0 });
    const id = (created.body as { id: string }).id;
    expect((await call(h.url, 'DELETE', `/v1/watch/${id}`)).status).toBe(200);
    expect((await call(h.url, 'DELETE', `/v1/watch/${id}`)).status).toBe(404);
  });

  it('refuses a bad body, an unknown or shared golem, and no token', async () => {
    const { h } = await withWatcher();
    expect(errorCode(await call(h.url, 'POST', '/v1/watch', { body: {} }))).toBe('invalid_watch');
    expect(
      errorCode(await call(h.url, 'POST', '/v1/watch', { body: { branch: 'a b; rm -rf /' } })),
    ).toBe('invalid_watch');
    expect(errorCode(await call(h.url, 'POST', '/v1/watch', { body: { pr: -3 } }))).toBe(
      'invalid_watch',
    );
    expect(
      errorCode(await call(h.url, 'POST', '/v1/watch', { body: { pr: 4, golem: 'Ghost' } })),
    ).toBe('golem_not_found');
    expect(
      errorCode(await call(h.url, 'POST', '/v1/watch', { body: { pr: 4, golem: 'Vault' } })),
    ).toBe('golem_not_found');
    expect((await call(h.url, 'POST', '/v1/watch', { body: { pr: 4 }, auth: false })).status).toBe(
      401,
    );
    expect((await call(h.url, 'POST', '/v1/watch', { body: { pr: 4 } })).status).toBe(201);
  });

  it('says the watcher is off when the gateway has none', async () => {
    const h = await harness();
    expect(errorCode(await call(h.url, 'GET', '/v1/watch'))).toBe('watch_off');
  });
});
