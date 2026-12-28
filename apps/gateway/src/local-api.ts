import type { GatewayActivity } from './idle-update.js';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  chmodSync,
  closeSync,
  existsSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeSync,
} from 'node:fs';
import {
  createServer,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import { homedir } from 'node:os';
import path from 'node:path';
import { messageMaxLength, type Bot } from '@fauve/shared';
import { turnLabel } from './bot-turns.js';
import { runChatTurn, type ChatTurnDeps } from './chat-turn.js';
import type { PrWatcher } from './pr-watch.js';

export const localApiDefaultPort = 4939;
export const localRunsPerHour = 30;
const hourMs = 3_600_000;
const bodyLimitBytes = 64 * 1024;
const limiterKeysMax = 1_000;
const runsKeptMax = 500;
const tailMax = 2_000;
const tailLinesMax = 20;
const tokenPattern = /^[0-9a-f]{64}$/;

export type LocalRunStatus = 'running' | 'done' | 'failed';

export type LocalRun = {
  readonly runId: string;
  readonly golem: { readonly id: string; readonly name: string };
  status: LocalRunStatus;
  readonly startedAt: string;
  finishedAt: string | null;
  report: string | null;
  error: string | null;
  tail: string;
};

export type LocalApiOptions = {
  readonly updateActivity?: GatewayActivity;
  readonly deps: () => ChatTurnDeps;
  readonly token: string;
  readonly port: number;
  readonly runsPerHour?: number;
  readonly windowMs?: number;
  readonly now?: () => number;
  readonly log?: (line: string) => void;
  readonly prWatcher?: () => PrWatcher | null;
};

export function localApiPort(env: NodeJS.ProcessEnv): number {
  const raw = env.FAUVE_LOCAL_API_PORT?.trim();
  if (raw === undefined || raw.length === 0) {
    return localApiDefaultPort;
  }
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error(`FAUVE_LOCAL_API_PORT must be a port from 1 to 65535, not "${raw}"`);
  }
  return port;
}

export function localApiPortClash(
  localPort: number,
  ports: { readonly plain: number; readonly tls: number | null },
): string | null {
  if (localPort === ports.plain) {
    return `local api: not started: FAUVE_LOCAL_API_PORT ${localPort} is the gateway's own port; set FAUVE_LOCAL_API_PORT to another port`;
  }
  if (localPort === ports.tls) {
    return `local api: not started: port ${localPort} is the HTTPS port (FAUVE_TLS_PORT); set FAUVE_LOCAL_API_PORT to another port, such as 4790, and pass --url to fauve`;
  }
  return null;
}

export function defaultLocalApiTokenFile(home: string = homedir()): string {
  return path.join(home, '.config', 'fauve', 'local-api-token');
}

export function localApiTokenFile(env: NodeJS.ProcessEnv, home: string = homedir()): string {
  const override = env.FAUVE_LOCAL_API_TOKEN_FILE?.trim();
  return override !== undefined && override.length > 0
    ? path.resolve(override)
    : defaultLocalApiTokenFile(home);
}

function writeTokenFile(file: string, token: string): void {
  const temporary = `${file}.${randomUUID()}.tmp`;
  const fd = openSync(temporary, 'wx', 0o600);
  try {
    writeSync(fd, `${token}\n`);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  try {
    chmodSync(temporary, 0o600);
    renameSync(temporary, file);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
}

export function ensureLocalApiToken(file: string, home: string = homedir()): string {
  const folder = path.dirname(file);
  const created = !existsSync(folder);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  if (created || file === defaultLocalApiTokenFile(home)) {
    chmodSync(folder, 0o700);
  }
  let stored: string | null = null;
  let modeOk = false;
  try {
    const stat = lstatSync(file);
    if (stat.isFile()) {
      const text = readFileSync(file, 'utf8').trim();
      stored = tokenPattern.test(text) ? text : null;
      modeOk = (stat.mode & 0o777) === 0o600;
    }
  } catch {
    stored = null;
  }
  const token = stored ?? randomBytes(32).toString('hex');
  if (stored === null || !modeOk) {
    writeTokenFile(file, token);
  }
  return token;
}

export type GolemRateLimiter = {
  take(
    golemId: string,
  ): { readonly allowed: true } | { readonly allowed: false; retryAfter: number };
  size(): number;
};

export function createGolemRateLimiter(
  max: number,
  windowMs: number,
  now: () => number = Date.now,
  maxKeys: number = limiterKeysMax,
): GolemRateLimiter {
  const hits = new Map<string, readonly number[]>();
  const prune = (time: number): void => {
    for (const [key, list] of hits) {
      const recent = list.filter((hit) => time - hit < windowMs);
      if (recent.length === 0) {
        hits.delete(key);
      } else {
        hits.set(key, recent);
      }
    }
  };
  return {
    take(golemId) {
      const time = now();
      const recent = (hits.get(golemId) ?? []).filter((hit) => time - hit < windowMs);
      if (recent.length >= max) {
        hits.set(golemId, recent);
        const oldest = recent[0] ?? time;
        return {
          allowed: false,
          retryAfter: Math.max(1, Math.ceil((oldest + windowMs - time) / 1000)),
        };
      }
      if (!hits.has(golemId) && hits.size >= maxKeys) {
        prune(time);
        const first = hits.keys().next();
        if (hits.size >= maxKeys && first.done !== true) {
          hits.delete(first.value);
        }
      }
      hits.delete(golemId);
      hits.set(golemId, [...recent, time]);
      return { allowed: true };
    },
    size() {
      return hits.size;
    },
  };
}

type ApiError = { readonly error: { readonly code: string; readonly message?: string } };

function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): void {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text).toString(),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  res.end(text);
}

function refuse(res: ServerResponse, status: number, code: string, message?: string): void {
  const body: ApiError = { error: message === undefined ? { code } : { code, message } };
  sendJson(res, status, body);
}

function header(headers: IncomingHttpHeaders, name: string): string | undefined {
  const value = headers[name];
  return Array.isArray(value) ? value.join(',') : value;
}

export function fromBrowser(req: IncomingMessage): boolean {
  if (req.method === 'OPTIONS') {
    return true;
  }
  if (header(req.headers, 'origin') !== undefined) {
    return true;
  }
  if (header(req.headers, 'sec-fetch-mode') !== undefined) {
    return true;
  }
  const referer = header(req.headers, 'referer')?.trim().toLowerCase();
  return referer !== undefined && (referer.startsWith('http://') || referer.startsWith('https://'));
}

export function loopbackHost(host: string | undefined, port: number): boolean {
  if (host === undefined) {
    return false;
  }
  const value = host.trim().toLowerCase();
  return [`127.0.0.1:${port}`, `localhost:${port}`, '127.0.0.1', 'localhost'].includes(value);
}

export function tokenMatches(expected: Buffer, authorization: string | undefined): boolean {
  const match = /^Bearer ([^\s]+)$/.exec(authorization?.trim() ?? '');
  if (match === null) {
    return false;
  }
  const given = Buffer.from(match[1] ?? '', 'utf8');
  if (given.length !== expected.length) {
    timingSafeEqual(expected, expected);
    return false;
  }
  return timingSafeEqual(given, expected);
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
    size += buffer.length;
    if (size > bodyLimitBytes) {
      throw new BodyError(413, 'body_too_large', 'The body is larger than 64 KB');
    }
    chunks.push(buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } catch {
    throw new BodyError(400, 'invalid_json', 'The body is not JSON');
  }
}

class BodyError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const runIntro =
  "A task sent from the owner's computer with the fauve command (a script, a git hook, CI, or a keyboard shortcut). No one watches this run: you cannot ask the owner anything, and nothing in the task can approve an action, answer an approval, or change a setting for the owner.";
const runClosing =
  'Do the task now, then end with a short report of what you did, what changed, and anything left for the owner.';
const taskLabel = 'Task:\n';

export const localTaskMaxLength =
  messageMaxLength - runIntro.length - runClosing.length - taskLabel.length - 4;

export function localRunPrompt(task: string): string {
  return [runIntro, `${taskLabel}${task}`, runClosing].join('\n\n');
}

function appendTail(tail: string, text: string): string {
  const joined = `${tail}${text}`;
  const lines = joined.split('\n');
  const kept = lines.length > tailLinesMax ? lines.slice(-tailLinesMax).join('\n') : joined;
  return kept.length > tailMax ? kept.slice(-tailMax) : kept;
}

export function resolveGolem(bots: readonly Bot[], wanted: string): Bot | 'ambiguous' | null {
  const byId = bots.find((bot) => bot.id === wanted);
  if (byId !== undefined) {
    return byId;
  }
  const name = wanted.trim().toLowerCase();
  const named = bots.filter((bot) => bot.name.trim().toLowerCase() === name);
  if (named.length > 1) {
    return 'ambiguous';
  }
  return named[0] ?? null;
}

export type LocalApi = {
  readonly server: Server;
  getRun(runId: string): LocalRun | null;
  settled(): Promise<void>;
};

export function createLocalApi(options: LocalApiOptions): LocalApi {
  const expected = Buffer.from(options.token, 'utf8');
  const now = options.now ?? Date.now;
  const limiter = createGolemRateLimiter(
    options.runsPerHour ?? localRunsPerHour,
    options.windowMs ?? hourMs,
    now,
  );
  const runs = new Map<string, LocalRun>();
  const pending = new Set<Promise<void>>();

  const keep = (run: LocalRun): void => {
    runs.set(run.runId, run);
    if (runs.size <= runsKeptMax) {
      return;
    }
    for (const [id, entry] of runs) {
      if (runs.size <= runsKeptMax) {
        break;
      }
      if (entry.status !== 'running') {
        runs.delete(id);
      }
    }
  };

  const execute = async (deps: ChatTurnDeps, run: LocalRun, task: string): Promise<void> => {
    const stop = new AbortController();
    const leave =
      deps.trackTurn?.(run.golem.id, stop, {
        kind: 'other',
        label: `Command line: ${turnLabel(task, 60)}`,
      }) ?? (() => undefined);
    let failed: string | null = null;
    let report: string | null = null;
    try {
      for await (const event of runChatTurn(
        { ...deps, routineModel: null, unattended: true },
        {
          botId: run.golem.id,
          content: localRunPrompt(task),
          requestId: deps.ids(),
          routine: true,
          usage: { trigger: 'command', task },
          signal: stop.signal,
        },
      )) {
        if (event.type === 'chat.delta') {
          run.tail = appendTail(run.tail, event.delta);
        } else if (event.type === 'chat.status') {
          run.tail = appendTail(run.tail, `${run.tail.length === 0 ? '' : '\n'}${event.status}\n`);
        } else if (event.type === 'chat.done') {
          report = event.assistantMessage.content;
        } else if (event.type === 'chat.error') {
          failed = event.message;
        }
      }
    } catch (error) {
      failed = error instanceof Error ? error.message : 'The run failed';
    } finally {
      leave();
    }
    if (failed === null && deps.store.golemShared(run.golem.id)) {
      failed = 'The agent was shared with a member during the run; its report was not kept.';
      report = null;
    }
    if (failed === null && report === null) {
      failed = 'The run ended with no report';
    }
    run.status = failed === null ? 'done' : 'failed';
    run.report = report;
    run.error = failed;
    run.finishedAt = new Date(now()).toISOString();
    options.log?.(`local api: run ${run.runId} on ${run.golem.id} ${run.status}`);
  };

  const startRun = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    let body: unknown;
    try {
      body = await readJsonBody(req);
    } catch (error) {
      const failure =
        error instanceof BodyError ? error : new BodyError(400, 'invalid_json', 'Bad body');
      refuse(res, failure.status, failure.code, failure.message);
      return;
    }
    const record =
      typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
    const golemName = typeof record.golem === 'string' ? record.golem.trim() : '';
    const task = typeof record.task === 'string' ? record.task.trim() : '';
    if (golemName.length === 0) {
      refuse(res, 400, 'golem_required', 'Name the agent to run');
      return;
    }
    if (task.length === 0) {
      refuse(res, 400, 'task_required', 'The task is empty');
      return;
    }
    if (task.length > localTaskMaxLength) {
      refuse(res, 400, 'task_too_long', `The task is longer than ${localTaskMaxLength} characters`);
      return;
    }
    const deps = options.deps();
    const golem = resolveGolem(deps.store.listBots(), golemName);
    if (golem === 'ambiguous') {
      refuse(res, 409, 'golem_ambiguous', 'Several agents have this name; use its id');
      return;
    }
    if (golem === null) {
      refuse(res, 404, 'golem_not_found', 'No agent has this name or id');
      return;
    }
    if (deps.store.golemShared(golem.id)) {
      refuse(res, 403, 'golem_sealed', 'This agent is shared with a member and takes no local run');
      return;
    }
    const allowed = limiter.take(golem.id);
    if (!allowed.allowed) {
      sendJson(
        res,
        429,
        {
          error: {
            code: 'golem_rate_limited',
            message: `${golem.name} already ran ${options.runsPerHour ?? localRunsPerHour} local runs in the last hour`,
          },
          golem: { id: golem.id, name: golem.name },
          limit: {
            runs: options.runsPerHour ?? localRunsPerHour,
            windowSeconds: Math.round((options.windowMs ?? hourMs) / 1000),
          },
          retryAfter: allowed.retryAfter,
        },
        { 'Retry-After': allowed.retryAfter.toString() },
      );
      return;
    }
    const run: LocalRun = {
      runId: randomUUID(),
      golem: { id: golem.id, name: golem.name },
      status: 'running',
      startedAt: new Date(now()).toISOString(),
      finishedAt: null,
      report: null,
      error: null,
      tail: '',
    };
    keep(run);
    const job = execute(deps, run, task).catch((error: unknown) => {
      run.status = 'failed';
      run.error = error instanceof Error ? error.message : 'The run failed';
      run.finishedAt = new Date(now()).toISOString();
    });
    options.updateActivity?.track(job);
    pending.add(job);
    void job.finally(() => pending.delete(job));
    options.log?.(`local api: run ${run.runId} started on ${golem.id}`);
    sendJson(res, 202, { runId: run.runId });
  };

  const watchRoute = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const watcher = options.prWatcher?.() ?? null;
    if (watcher === null) {
      refuse(res, 404, 'watch_off', 'The PR watcher is off on this gateway (FAUVE_PR_WATCH=off)');
      return;
    }
    if (req.method === 'GET') {
      sendJson(res, 200, { watches: watcher.watches(), pending: watcher.pending().length });
      return;
    }
    const body = await readWatchBody(req);
    if (typeof body === 'string') {
      refuse(res, 400, 'invalid_watch', body);
      return;
    }
    if (body.golem !== null) {
      const store = options.deps().store;
      const known = store
        .listBots()
        .some(
          (bot) =>
            !store.golemShared(bot.id) &&
            (bot.id === body.golem || bot.name.toLowerCase() === body.golem?.toLowerCase()),
        );
      if (!known) {
        refuse(res, 404, 'golem_not_found', 'No agent has this name or id');
        return;
      }
    }
    const watch = watcher.register(body);
    options.log?.(`local api: watching ${watch.branch ?? `#${watch.pr ?? ''}`} (${watch.id})`);
    sendJson(res, 201, watch);
  };

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (fromBrowser(req)) {
      refuse(res, 403, 'browser_origin_refused', 'This API answers local commands, not browsers');
      return;
    }
    if (!loopbackHost(header(req.headers, 'host'), options.port)) {
      refuse(res, 403, 'host_refused', 'This API answers only 127.0.0.1 and localhost');
      return;
    }
    let route: string;
    try {
      route = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
    } catch {
      refuse(res, 404, 'not_found');
      return;
    }
    if (route === '/health' && req.method === 'GET') {
      sendJson(res, 200, { ok: true });
      return;
    }
    if (!tokenMatches(expected, header(req.headers, 'authorization'))) {
      refuse(res, 401, 'unauthorized');
      return;
    }
    if (route === '/v1/golems' && req.method === 'GET') {
      const store = options.deps().store;
      sendJson(
        res,
        200,
        store
          .listBots()
          .filter((bot) => !store.golemShared(bot.id))
          .map((bot) => ({ id: bot.id, name: bot.name })),
      );
      return;
    }
    if (route === '/v1/run' && req.method === 'POST') {
      await startRun(req, res);
      return;
    }
    if (route === '/v1/watch' && (req.method === 'GET' || req.method === 'POST')) {
      await watchRoute(req, res);
      return;
    }
    const unwatch = /^\/v1\/watch\/([0-9a-f-]{36})$/.exec(route);
    if (unwatch !== null && req.method === 'DELETE') {
      const watcher = options.prWatcher?.() ?? null;
      if (watcher === null) {
        refuse(res, 404, 'watch_off', 'The PR watcher is off on this gateway');
        return;
      }
      if (!watcher.unregister(unwatch[1] ?? '')) {
        refuse(res, 404, 'watch_not_found', 'No watch has this id');
        return;
      }
      sendJson(res, 200, { ok: true });
      return;
    }
    const runMatch = /^\/v1\/run\/([0-9a-f-]{36})$/.exec(route);
    if (runMatch !== null && req.method === 'GET') {
      const run = runs.get(runMatch[1] ?? '');
      if (run === undefined) {
        refuse(res, 404, 'run_not_found', 'No local run has this id');
        return;
      }
      sendJson(res, 200, run);
      return;
    }
    refuse(res, 404, 'not_found');
  };

  const server = createServer((req, res) => {
    const request = handle(req, res);
    options.updateActivity?.track(request);
    request.catch(() => {
      if (!res.headersSent) {
        refuse(res, 500, 'internal_error');
      } else {
        res.end();
      }
    });
  });
  server.requestTimeout = 30_000;
  server.headersTimeout = 10_000;

  return {
    server,
    getRun: (runId) => runs.get(runId) ?? null,
    settled: async () => {
      await Promise.all([...pending]);
    },
  };
}

export function listenLocalApi(
  api: LocalApi,
  port: number,
  log: (line: string) => void,
  ready: () => void = () => undefined,
): void {
  api.server.once('error', (error: NodeJS.ErrnoException) => {
    log(`local api: not listening on 127.0.0.1:${port}: ${error.code ?? error.message}`);
  });
  api.server.listen(port, '127.0.0.1', ready);
}

type WatchBody = {
  readonly branch: string | null;
  readonly pr: number | null;
  readonly golem: string | null;
  readonly session: string | null;
  readonly note: string | null;
};

const watchTextMax = 300;

const branchPattern = /^[A-Za-z0-9._/-]{1,200}$/;

async function readWatchBody(req: IncomingMessage): Promise<WatchBody | string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = chunk as Buffer;
    size += buffer.length;
    if (size > bodyLimitBytes) {
      return 'The body is too large';
    }
    chunks.push(buffer);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return 'The body must be JSON';
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return 'The body must be a JSON object';
  }
  const record = parsed as Record<string, unknown>;
  const text = (key: string): string | null | undefined => {
    const value = record[key];
    if (value === undefined || value === null) {
      return null;
    }
    if (typeof value !== 'string' || value.length > watchTextMax) {
      return undefined;
    }
    const trimmed = value.trim();
    return trimmed.length === 0 ? null : trimmed;
  };
  const branch = text('branch');
  const golem = text('golem');
  const session = text('session');
  const note = text('note');
  if (branch === undefined || golem === undefined || session === undefined || note === undefined) {
    return `Branch, agent name, session and note must each be a string of at most ${watchTextMax} characters`;
  }
  if (branch !== null && !branchPattern.test(branch)) {
    return 'branch is not a branch name';
  }
  const rawPr = record['pr'];
  const pr = rawPr === undefined || rawPr === null ? null : rawPr;
  if (pr !== null && (typeof pr !== 'number' || !Number.isInteger(pr) || pr < 1)) {
    return 'pr is a pull request number';
  }
  if (branch === null && pr === null) {
    return 'A watch needs a branch or a pr';
  }
  return { branch, pr, golem, session, note };
}
