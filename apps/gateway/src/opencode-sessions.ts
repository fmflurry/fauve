import path from 'node:path';
import { botFolderPattern } from './acp-provider.js';
import { isRecord } from './claude-provider.js';
import type { OpenCodeService } from './opencode-service.js';

export type CleanupResult = {
  readonly active: number;
  readonly interrupted: number;
  readonly kept: number;
  readonly skipped: number;
  readonly failed: number;
};

export type CleanupDeps = {
  readonly service: OpenCodeService;
  readonly root: string;
  readonly keep: (sessionId: string) => boolean;
  readonly fetch: typeof fetch;
  readonly directories?: Map<string, string>;
  readonly listTimeoutMs?: number;
  readonly interruptTimeoutMs?: number;
};

const listTimeoutMs = 10_000;
const interruptTimeoutMs = 5_000;
const requestWorkers = 8;
const listThreshold = 50;
const sessionPageSize = 10_000;
const maxCachedDirectories = 10_000;

export async function interruptStaleSessions(deps: CleanupDeps): Promise<CleanupResult> {
  const empty: CleanupResult = { active: 0, interrupted: 0, kept: 0, skipped: 0, failed: 0 };
  const active = activeSessions(await getJson(deps, '/api/session/active', listTimeout(deps)));
  if (active.length === 0) {
    return empty;
  }
  const directories = deps.directories ?? new Map<string, string>();
  if (directories.size > maxCachedDirectories) {
    directories.clear();
  }
  const missing = active.filter((sessionId) => !directories.has(sessionId));
  if (missing.length > listThreshold) {
    const page = await getJson(deps, `/api/session?limit=${sessionPageSize}`, listTimeout(deps));
    for (const [sessionId, directory] of sessionDirectories(page)) {
      directories.set(sessionId, directory);
    }
    for (const sessionId of missing) {
      if (!directories.has(sessionId)) {
        directories.set(sessionId, '');
      }
    }
  } else if (missing.length > 0) {
    await eachSession(missing, async (sessionId) => {
      const directory = await sessionDirectory(deps, sessionId);
      if (directory !== null) {
        directories.set(sessionId, directory);
      }
    });
  }

  const stale: string[] = [];
  let kept = 0;
  let skipped = 0;
  for (const sessionId of active) {
    const directory = directories.get(sessionId) ?? null;
    if (!golemSession(directory, deps.root)) {
      skipped += 1;
      continue;
    }
    if (deps.keep(sessionId)) {
      kept += 1;
      continue;
    }
    stale.push(sessionId);
  }

  const queue = [...stale];
  let interrupted = 0;
  let failed = 0;
  await pool(queue.length, async () => {
    for (;;) {
      const sessionId = queue.shift();
      if (sessionId === undefined) {
        return;
      }
      try {
        const response = await call(
          deps,
          `/api/session/${encodeURIComponent(sessionId)}/interrupt?resume=false`,
          { method: 'POST' },
        );
        if (response.ok) {
          if (interruptedValue(await response.json().catch(() => null))) {
            interrupted += 1;
          }
        } else if (response.status !== 404) {
          failed += 1;
        }
      } catch {
        failed += 1;
      }
    }
  });
  return { active: active.length, interrupted, kept, skipped, failed };
}

export function activeSessions(body: unknown): string[] {
  const data = isRecord(body) ? body['data'] : undefined;
  if (!isRecord(data)) {
    return [];
  }
  return Object.keys(data).filter(isSessionId);
}

export function sessionDirectories(body: unknown): Map<string, string> {
  const data = isRecord(body) ? body['data'] : undefined;
  const answer = new Map<string, string>();
  if (!Array.isArray(data)) {
    return answer;
  }
  for (const entry of data) {
    if (!isRecord(entry)) {
      continue;
    }
    const id = entry['id'];
    const location = entry['location'];
    const directory = isRecord(location) ? location['directory'] : undefined;
    if (typeof id === 'string' && isSessionId(id) && typeof directory === 'string') {
      answer.set(id, directory);
    }
  }
  return answer;
}

export function golemSession(directory: string | null, root: string): boolean {
  if (directory === null) {
    return false;
  }
  const relative = path.relative(path.resolve(root), path.resolve(directory));
  return !relative.includes(path.sep) && botFolderPattern.test(relative);
}

function isSessionId(value: string): boolean {
  return /^ses[A-Za-z0-9_-]{1,200}$/.test(value);
}

function interruptedValue(body: unknown): boolean {
  const data = isRecord(body) && isRecord(body['data']) ? body['data'] : body;
  return isRecord(data) && data['interrupted'] === true;
}

function listTimeout(deps: CleanupDeps): number {
  return deps.listTimeoutMs ?? listTimeoutMs;
}

async function sessionDirectory(deps: CleanupDeps, sessionId: string): Promise<string | null> {
  try {
    const body = await getJson(
      deps,
      `/api/session/${encodeURIComponent(sessionId)}`,
      listTimeout(deps),
    );
    const data = isRecord(body) ? body['data'] : undefined;
    const location = isRecord(data) ? data['location'] : undefined;
    const directory = isRecord(location) ? location['directory'] : undefined;
    return typeof directory === 'string' ? directory : null;
  } catch {
    return null;
  }
}

async function eachSession(
  sessionIds: readonly string[],
  run: (sessionId: string) => Promise<void>,
): Promise<void> {
  const queue = [...sessionIds];
  await pool(queue.length, async () => {
    for (;;) {
      const sessionId = queue.shift();
      if (sessionId === undefined) {
        return;
      }
      await run(sessionId);
    }
  });
}

async function pool(count: number, run: () => Promise<void>): Promise<void> {
  await Promise.all(
    Array.from({ length: Math.max(1, Math.min(requestWorkers, count)) }, () => run()),
  );
}

async function getJson(deps: CleanupDeps, route: string, timeoutMs: number): Promise<unknown> {
  const response = await call(deps, route, { method: 'GET' }, timeoutMs);
  if (!response.ok) {
    throw new Error(`OpenCode answered ${response.status}`);
  }
  return response.json();
}

function call(
  deps: CleanupDeps,
  route: string,
  init: RequestInit,
  timeoutMs = deps.interruptTimeoutMs ?? interruptTimeoutMs,
): Promise<Response> {
  const base = deps.service.url.replace(/\/+$/, '');
  const password = Buffer.from(`opencode:${deps.service.password}`).toString('base64');
  return deps.fetch(`${base}${route}`, {
    ...init,
    headers: { authorization: `Basic ${password}` },
    signal: AbortSignal.timeout(timeoutMs),
  });
}
