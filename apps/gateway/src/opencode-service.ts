import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';

export type OpenCodeService = {
  readonly id: string;
  readonly pid: number;
  readonly url: string;
  readonly password: string;
};

const maxTextLength = 500;

export function openCodeServiceFile(env: NodeJS.ProcessEnv = process.env): string {
  const state = env.XDG_STATE_HOME?.trim() ?? '';
  const home = env.HOME?.trim() || homedir();
  return path.join(
    state === '' ? path.join(home, '.local', 'state') : state,
    'opencode',
    'service.json',
  );
}

export async function readOpenCodeService(
  env: NodeJS.ProcessEnv = process.env,
): Promise<OpenCodeService | null> {
  try {
    return parseOpenCodeService(await readFile(openCodeServiceFile(env), 'utf8'));
  } catch {
    return null;
  }
}

export function parseOpenCodeService(raw: string): OpenCodeService | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) {
    return null;
  }
  const record = parsed as Record<string, unknown>;
  const id = text(record['id']);
  const pid = record['pid'];
  const url = text(record['url']);
  const password = text(record['password']);
  if (id === null || password === null || typeof pid !== 'number' || !Number.isInteger(pid)) {
    return null;
  }
  if (pid < 1 || pid > 10_000_000 || !isLocalAddress(url)) {
    return null;
  }
  return { id, pid, url, password };
}

function isLocalAddress(value: string | null): value is string {
  if (value === null) {
    return false;
  }
  try {
    const url = new URL(value);
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.host !== '';
  } catch {
    return false;
  }
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 && value.length <= maxTextLength
    ? value
    : null;
}
