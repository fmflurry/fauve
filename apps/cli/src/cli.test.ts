import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import {
  exitDone,
  exitFailed,
  exitInterrupted,
  exitRefused,
  exitUnreachable,
  main,
  type Io,
} from './cli.js';

const token = 'f'.repeat(64);
const runId = '0f0e0d0c-0b0a-4908-8706-050403020100';
const golem = { id: '11111111-2222-4333-8444-555555555555', name: 'Nimbus' };

type Handler = (req: IncomingMessage, body: string, res: ServerResponse) => void;

let servers: Server[] = [];

afterEach(async () => {
  for (const server of servers) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  servers = [];
});

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

async function fakeApi(handler: Handler): Promise<{
  url: string;
  seen: { method: string; url: string; auth: string | undefined; body: string }[];
}> {
  const seen: { method: string; url: string; auth: string | undefined; body: string }[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      seen.push({
        method: req.method ?? '',
        url: req.url ?? '',
        auth: req.headers.authorization,
        body,
      });
      handler(req, body, res);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  servers.push(server);
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen };
}

type Captured = { io: Io; out: () => string; err: () => string; interrupt: () => void };

function capture(overrides: Partial<Io> = {}): Captured {
  let out = '';
  let err = '';
  let handler: (() => void) | null = null;
  const io: Io = {
    stdout: (text) => {
      out += text;
    },
    stderr: (text) => {
      err += text;
    },
    readFile: () => `${token}\n`,
    onInterrupt: (next) => {
      handler = next;
      return () => {
        handler = null;
      };
    },
    now: () => Date.now(),
    version: '9.9.9',
    pollMs: 5,
    home: '/home/me',
    ...overrides,
  };
  return { io, out: () => out, err: () => err, interrupt: () => handler?.() };
}

function runApi(
  final: { status: 'done' | 'failed'; report: string | null; error: string | null },
  polls = 2,
): Handler {
  let reads = 0;
  return (req, _body, res) => {
    if (req.method === 'POST' && req.url === '/v1/run') {
      send(res, 202, { runId });
      return;
    }
    if (req.method === 'GET' && req.url === `/v1/run/${runId}`) {
      reads += 1;
      const status = reads > polls ? final.status : 'running';
      send(res, 200, {
        runId,
        golem,
        status,
        startedAt: '2026-11-27T10:00:00.000Z',
        finishedAt: status === 'running' ? null : '2026-11-27T10:01:00.000Z',
        report: status === 'running' ? null : final.report,
        error: status === 'running' ? null : final.error,
        tail: 'Reading the log',
      });
      return;
    }
    send(res, 404, { error: { code: 'not_found' } });
  };
}

describe('fauve run', () => {
  it('starts a run, prints the run id and a follow command, and exits 0', async () => {
    const api = await fakeApi(runApi({ status: 'done', report: 'ok', error: null }));
    const c = capture();
    const code = await main(['run', 'Nimbus', 'Check the build', '--url', api.url], {}, c.io);
    expect(code).toBe(exitDone);
    expect(c.out()).toContain(`Started run ${runId} on Nimbus.`);
    expect(c.out()).toContain(`fauve follow ${runId}`);
    expect(api.seen[0]).toMatchObject({ method: 'POST', url: '/v1/run', auth: `Bearer ${token}` });
    expect(JSON.parse(api.seen[0]?.body ?? '{}')).toEqual({
      golem: 'Nimbus',
      task: 'Check the build',
    });
    expect(api.seen.every((request) => !request.url.includes(token))).toBe(true);
  });

  it('prints one JSON object with --json', async () => {
    const api = await fakeApi(runApi({ status: 'done', report: 'ok', error: null }));
    const c = capture();
    await main(['run', 'Nimbus', 'x', '--json', '--url', api.url], {}, c.io);
    expect(JSON.parse(c.out())).toEqual({
      runId,
      golem: 'Nimbus',
      status: 'running',
      follow: `fauve follow ${runId}`,
    });
  });

  it('waits for a done run, prints the report, and exits 0', async () => {
    const api = await fakeApi(runApi({ status: 'done', report: 'All green.', error: null }));
    const c = capture();
    const code = await main(['run', 'Nimbus', 'x', '--wait', '--url', api.url], {}, c.io);
    expect(code).toBe(exitDone);
    expect(c.out()).toBe('All green.\n');
    expect(api.seen.filter((request) => request.method === 'GET')).toHaveLength(3);
  });

  it('waits for a failed run and exits 1, with the reason on stderr', async () => {
    const api = await fakeApi(runApi({ status: 'failed', report: null, error: 'Signed out' }));
    const c = capture();
    const code = await main(['run', 'Nimbus', 'x', '--wait', '--url', api.url], {}, c.io);
    expect(code).toBe(exitFailed);
    expect(c.err()).toContain('failed: Signed out');
  });

  it('prints the finished run as JSON with --wait --json', async () => {
    const api = await fakeApi(
      runApi({ status: 'failed', report: 'Half done', error: 'Stopped' }, 0),
    );
    const c = capture();
    const code = await main(['run', 'Nimbus', 'x', '--wait', '--json', '--url', api.url], {}, c.io);
    expect(code).toBe(exitFailed);
    expect(JSON.parse(c.out())).toMatchObject({
      runId,
      status: 'failed',
      report: 'Half done',
      exitCode: 1,
    });
  });

  it('exits 2 on a refusal: unknown golem, rate limit, bad token', async () => {
    for (const [status, body] of [
      [404, { error: { code: 'golem_not_found', message: 'No agent has this name or id' } }],
      [
        429,
        { error: { code: 'golem_rate_limited', message: 'Nimbus already ran 30' }, retryAfter: 60 },
      ],
      [401, { error: { code: 'unauthorized' } }],
      [403, { error: { code: 'golem_sealed' } }],
    ] as const) {
      const api = await fakeApi((_req, _body, res) => send(res, status, body));
      const c = capture();
      const code = await main(['run', 'Nimbus', 'x', '--wait', '--url', api.url], {}, c.io);
      expect(code, String(status)).toBe(exitRefused);
      expect(c.err()).toContain(status === 401 ? 'refused the token' : body.error.code);
    }
    const api = await fakeApi((_req, _body, res) =>
      send(res, 429, { error: { code: 'golem_rate_limited' } }),
    );
    const c = capture();
    expect(await main(['run', 'Nimbus', 'x', '--json', '--url', api.url], {}, c.io)).toBe(
      exitRefused,
    );
    expect(JSON.parse(c.out())).toMatchObject({
      status: 429,
      error: { code: 'golem_rate_limited' },
      exitCode: 2,
    });
  });

  it('stops following on Ctrl-C, says the run goes on, and exits 130', async () => {
    const api = await fakeApi(
      runApi({ status: 'done', report: 'never read', error: null }, 1_000_000),
    );
    const c = capture({ pollMs: 20 });
    const running = main(['run', 'Nimbus', 'x', '--wait', '--url', api.url], {}, c.io);
    await new Promise((resolve) => setTimeout(resolve, 60));
    c.interrupt();
    expect(await running).toBe(exitInterrupted);
    expect(c.err()).toContain('The run was not stopped');
    expect(c.err()).toContain(`fauve follow ${runId}`);
    expect(api.seen.some((request) => request.method !== 'GET' && request.method !== 'POST')).toBe(
      false,
    );
  });

  it('gives up after --timeout and exits 3, leaving the run alone', async () => {
    const api = await fakeApi(runApi({ status: 'done', report: 'late', error: null }, 1_000_000));
    let time = 0;
    const c = capture({
      now: () => {
        time += 400;
        return time;
      },
    });
    const code = await main(
      ['run', 'Nimbus', 'x', '--wait', '--timeout', '1', '--url', api.url],
      {},
      c.io,
    );
    expect(code).toBe(exitUnreachable);
    expect(c.err()).toContain('still running after 1 s');
  });

  it('exits 3 when the gateway does not answer, and 3 on a server error', async () => {
    const c = capture();
    expect(await main(['run', 'Nimbus', 'x', '--url', 'http://127.0.0.1:1'], {}, c.io)).toBe(
      exitUnreachable,
    );
    expect(c.err()).toContain('did not answer');
    const api = await fakeApi((_req, _body, res) =>
      send(res, 500, { error: { code: 'internal_error' } }),
    );
    const d = capture();
    expect(await main(['run', 'Nimbus', 'x', '--url', api.url], {}, d.io)).toBe(exitUnreachable);
  });

  it('exits 2 with no token file or an empty one, and on bad usage', async () => {
    const missing = capture({
      readFile: () => {
        throw new Error('ENOENT');
      },
    });
    expect(await main(['run', 'Nimbus', 'x'], {}, missing.io)).toBe(exitRefused);
    expect(missing.err()).toContain('/home/me/.config/fauve/local-api-token');
    const empty = capture({ readFile: () => '\n' });
    expect(await main(['golems', '--json'], {}, empty.io)).toBe(exitRefused);
    expect(JSON.parse(empty.out())).toMatchObject({ error: { code: 'no_token' }, exitCode: 2 });
    const usage = capture();
    expect(await main(['run'], {}, usage.io)).toBe(exitRefused);
    expect(usage.err()).toContain('Usage:');
  });
});

describe('fauve follow, golems, help, and version', () => {
  it('follows a run by id', async () => {
    const api = await fakeApi(runApi({ status: 'done', report: 'Done.', error: null }, 0));
    const c = capture();
    expect(await main(['follow', runId, '--url', api.url], {}, c.io)).toBe(exitDone);
    expect(c.out()).toBe('Done.\n');
    const unknown = capture();
    expect(await main(['follow', 'nope', '--url', api.url], {}, unknown.io)).toBe(exitRefused);
  });

  it('lists golem names and ids', async () => {
    const api = await fakeApi((req, _body, res) =>
      req.url === '/v1/golems'
        ? send(res, 200, [golem, { id: 'x', name: 'Ledger', extra: 1 }])
        : send(res, 404, {}),
    );
    const c = capture();
    expect(await main(['agents', '--url', api.url], {}, c.io)).toBe(exitDone);
    expect(c.out()).toBe(`Nimbus\t${golem.id}\nLedger\tx\n`);
    const j = capture();
    await main(['golems', '--json', '--url', api.url], {}, j.io);
    expect(JSON.parse(j.out())).toEqual({ golems: [golem, { id: 'x', name: 'Ledger' }] });
    const bad = await fakeApi((_req, _body, res) =>
      send(res, 401, { error: { code: 'unauthorized' } }),
    );
    expect(await main(['golems', '--url', bad.url], {}, capture().io)).toBe(exitRefused);
  });

  it('prints the usage and the version', async () => {
    const help = capture();
    expect(await main(['--help'], {}, help.io)).toBe(exitDone);
    expect(help.out()).toContain('fauve run "<agent>" "<task>"');
    const version = capture();
    expect(await main(['--version'], {}, version.io)).toBe(exitDone);
    expect(version.out()).toBe('9.9.9\n');
  });
});
