import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ProviderUsage, ProviderUsageWindow, ProviderUsageWindowId } from '@fauve/shared';
import { agentVersionPattern, compareVersions, providerUsageWindowIds } from '@fauve/shared';
import type { VibeAccount } from './acp-login.js';
import { allowlistedEnv, prepareGatewayFolder } from './acp-provider.js';
import { isolatedAgentEnv } from './agent-catalog.js';
import { agentSearchPath, envHome, resolveOnPath, spawnTarget } from './path-lookup.js';
import { acpRoot } from './select-provider.js';

export type CommandRunner = (
  file: string,
  args: readonly string[],
  env?: NodeJS.ProcessEnv,
  cwd?: string,
) => Promise<string>;

export type ProviderUsageDeps = {
  readonly home: string;
  readonly platform: NodeJS.Platform;
  readonly env: NodeJS.ProcessEnv;
  readonly fetch: typeof fetch;
  readonly command: CommandRunner;
  readonly timeoutMs: number;
  readonly renewClaude?: () => Promise<unknown>;
  readonly vibeAccount?: () => Promise<VibeAccount>;
};

const commandTimeoutMs = 8_000;
const fetchTimeoutMs = 8_000;
const usageCacheMs = 60_000;
const maxBodyBytes = 256 * 1024;
const windowOrder = providerUsageWindowIds;

const runCommand: CommandRunner = (file, args, env, cwd) =>
  new Promise((resolve, reject) => {
    let target: ReturnType<typeof spawnTarget>;
    try {
      target = spawnTarget(file, args);
    } catch (error) {
      reject(error);
      return;
    }
    const child = execFile(
      target.command,
      [...target.args],
      {
        timeout: commandTimeoutMs,
        maxBuffer: 2 * 1024 * 1024,
        env,
        cwd,
        ...(target.windowsHide === true ? { windowsHide: true } : {}),
        ...(target.windowsVerbatimArguments === true ? { windowsVerbatimArguments: true } : {}),
      },
      (error, stdout) => (error === null ? resolve(stdout) : reject(error)),
    );
    child.stdin?.end();
  });

export function defaultUsageDeps(env: NodeJS.ProcessEnv = process.env): ProviderUsageDeps {
  return {
    home: envHome(env) || os.homedir(),
    platform: process.platform,
    env,
    fetch: globalThis.fetch,
    command: runCommand,
    timeoutMs: fetchTimeoutMs,
  };
}

let cache: { readonly at: number; readonly value: readonly ProviderUsage[] } | null = null;
let inflight: {
  readonly generation: number;
  readonly read: Promise<readonly ProviderUsage[]>;
} | null = null;
let generation = 0;

export async function readProviderUsage(
  fresh = false,
  deps: ProviderUsageDeps = defaultUsageDeps(),
): Promise<ProviderUsage[]> {
  const at = Date.now();
  if (fresh) {
    cache = null;
  } else if (cache !== null && at - cache.at < usageCacheMs) {
    return [...cache.value];
  }
  if (inflight === null || inflight.generation !== generation) {
    const started = { generation, read: collectProviderUsage(deps) };
    inflight = started;
    void started.read
      .finally(() => {
        if (inflight === started) {
          inflight = null;
        }
      })
      .catch(() => undefined);
  }
  const { generation: readGeneration, read } = inflight;
  const value = await read;
  if (readGeneration === generation) {
    cache = { at, value };
  }
  return [...value];
}

export function clearProviderUsageCache(): void {
  cache = null;
  generation += 1;
}

export async function collectProviderUsage(deps: ProviderUsageDeps): Promise<ProviderUsage[]> {
  const searchPath = agentSearchPath(deps.env);
  const agy = resolveOnPath('agy', searchPath);
  return Promise.all([
    readOne('claude', 'Claude Code', () => claudeUsage(deps)),
    readOne('opencode', 'OpenCode', () => openCodeUsage(deps, searchPath)),
    readOne('codex', 'Codex', () => codexUsage(deps)),
    ...(agy === null
      ? []
      : [readOne('antigravity', 'Antigravity', () => antigravityUsage(agy, deps))]),
    ...(resolveOnPath('vibe-acp', searchPath) === null
      ? []
      : [readOne('vibe', 'Mistral Vibe', () => vibeUsage(deps))]),
    ...(resolveOnPath('grok', searchPath) === null
      ? []
      : [readOne('grok', 'Grok', async () => checkLogin)]),
  ]);
}

// The HTTP layer verifies the host login when the CLI cannot report a quota.
const checkLogin: ProviderRead = {
  state: 'signed-out',
  windows: [],
  message: 'Not signed in on the host',
};

type ProviderRead = Pick<ProviderUsage, 'state' | 'windows' | 'groups' | 'message' | 'signedIn'>;

async function readOne(
  id: string,
  label: string,
  read: () => Promise<ProviderRead>,
): Promise<ProviderUsage> {
  try {
    return { id, label, ...(await read()), canSignIn: false };
  } catch {
    return {
      id,
      label,
      state: 'unavailable',
      windows: [],
      message: 'Usage could not be read',
      canSignIn: false,
    };
  }
}

function result(windows: ProviderUsageWindow[]): ProviderRead {
  return windows.length > 0
    ? { state: 'ok', windows, message: null }
    : { state: 'unavailable', signedIn: true, windows: [], message: 'No limit reported' };
}

async function vibeUsage(deps: ProviderUsageDeps): Promise<ProviderRead> {
  const account = await deps.vibeAccount?.();
  if (account?.signedIn !== true) {
    return account?.signedIn === false ? { ...checkLogin, signedIn: false } : checkLogin;
  }
  const budget = record(account.budget);
  const windows = budget?.['windows'];
  const week = Array.isArray(windows)
    ? record(windows.find((entry) => record(entry)?.['name'] === 'week'))
    : null;
  return result(
    ordered([
      meter('week', week, week?.['resets_at'] ?? week?.['resetsAt']),
      meter('month', budget, budget?.['reset_at'] ?? budget?.['resetAt']),
    ]),
  );
}

async function antigravityUsage(binary: string, deps: ProviderUsageDeps): Promise<ProviderRead> {
  const root = acpRoot(deps.env);
  const cwd = prepareGatewayFolder(root, '_models');
  const env = {
    ...allowlistedEnv(deps.env, deps.platform),
    ...isolatedAgentEnv(root, { isolated: true, isolatedHome: 'agy' }),
    PWD: cwd,
    AGY_CLI_DISABLE_AUTO_UPDATE: 'true',
    NO_BROWSER: 'true',
    BROWSER: deps.platform === 'win32' ? 'none' : '/usr/bin/true',
  };
  try {
    // Older releases do not support the non-interactive usage subcommand.
    const version = (await deps.command(binary, ['--version'], env, cwd)).trim().replace(/^v/i, '');
    if (!agentVersionPattern.test(version) || compareVersions(version, '1.5.22') < 0) {
      return checkLogin;
    }
    const output = await deps.command(binary, ['usage', '--json'], env, cwd);
    const groups = antigravityUsageGroups(JSON.parse(output));
    if (groups.length) return { state: 'ok', windows: [], groups, message: null };
  } catch {
    // Never pass through CLI diagnostics, which may contain a sign-in URL.
  }
  return checkLogin;
}

export function antigravityUsageGroups(input: unknown): NonNullable<ProviderUsage['groups']> {
  const root = record(input);
  if (!root || (root['status'] !== undefined && root['status'] !== 'SUCCESS')) return [];
  const command = record(root['command']);
  if (
    root['command'] !== undefined &&
    (root['status'] !== 'SUCCESS' || command?.['name'] !== 'usage')
  )
    return [];
  const groups = (command ? record(command['data']) : root)?.['groups'];
  if (!Array.isArray(groups)) return [];
  return groups
    .flatMap((item) => {
      const group = record(item);
      const name = group?.['name'] ?? group?.['displayName'];
      const buckets = group?.['buckets'];
      if (typeof name !== 'string' || !name.trim() || !Array.isArray(buckets)) return [];
      const windows = ordered(buckets.map(antigravityWindow));
      return windows.length ? [{ label: name.trim().slice(0, 80), windows }] : [];
    })
    .slice(0, 16);
}

function antigravityWindow(input: unknown): ProviderUsageWindow | null {
  const bucket = record(input);
  if (!bucket || bucket['disabled'] === true) return null;
  const fraction = number(bucket['remaining_fraction'] ?? bucket['remainingFraction']);
  if (fraction === null || fraction < 0 || fraction > 1) return null;
  const window = bucket['window'] ?? String(bucket['id']).split('-').at(-1);
  const id = window === 'weekly' ? 'week' : window === '5h' ? '5h' : null;
  if (!id) return null;
  const reset = isoTime(bucket['reset_time'] ?? bucket['resetTime']);
  return {
    id,
    usedPercent: Math.round((1 - fraction) * 1000) / 10,
    resetsAt: reset && Date.parse(reset) > 0 ? reset : null,
  };
}

async function claudeUsage(deps: ProviderUsageDeps): Promise<ProviderRead> {
  let credential = await claudeCredential(deps);
  if (credential === null) {
    return { state: 'signed-out', windows: [], message: 'Not signed in on the host' };
  }
  if (credential.loginExpiresAt !== null && credential.loginExpiresAt <= Date.now()) {
    return { state: 'signed-out', windows: [], message: 'Claude Code sign-in expired' };
  }
  if (tokenExpired(credential) && deps.renewClaude !== undefined) {
    try {
      await deps.renewClaude();
      credential = (await claudeCredential(deps)) ?? credential;
    } catch {
      // The token stays the expired one, which is never sent.
    }
  }
  if (tokenExpired(credential)) {
    return {
      state: 'unavailable',
      windows: [],
      message: 'Shows again once Claude Code renews its token on its next turn',
    };
  }
  const response = await deps.fetch('https://api.anthropic.com/api/oauth/usage', {
    headers: {
      authorization: `Bearer ${credential.token}`,
      accept: 'application/json',
      'anthropic-beta': 'oauth-2025-04-20',
    },
    signal: AbortSignal.timeout(deps.timeoutMs),
  });
  if (response.status === 401 || response.status === 403) {
    return {
      state: 'signed-out',
      windows: [],
      message: 'Claude Code sign-in expired',
    };
  }
  if (!response.ok) {
    return {
      state: 'unavailable',
      windows: [],
      message: `Anthropic answered ${response.status}`,
    };
  }
  return result(claudeUsageWindows(await readProviderJson(response)));
}

type ClaudeCredential = {
  readonly token: string;
  readonly expiresAt: number | null;
  readonly loginExpiresAt: number | null;
};

function tokenExpired(credential: ClaudeCredential): boolean {
  return credential.expiresAt !== null && credential.expiresAt <= Date.now();
}

async function claudeCredential(deps: ProviderUsageDeps): Promise<ClaudeCredential | null> {
  const user = deps.env.USER?.trim() ?? '';
  if (deps.platform === 'darwin' && user !== '') {
    const security = resolveOnPath('security', deps.env.PATH ?? '');
    if (security !== null) {
      try {
        const raw = await deps.command(
          security,
          ['find-generic-password', '-a', user, '-s', 'Claude Code-credentials', '-w'],
          deps.env,
        );
        const credential = claudeCredentialFrom(raw);
        if (credential !== null) {
          return credential;
        }
      } catch {
        // The keychain entry may be absent or still locked; the credentials file is the fallback.
      }
    }
  }
  try {
    const raw = await readFile(path.join(deps.home, '.claude', '.credentials.json'), 'utf8');
    return claudeCredentialFrom(raw);
  } catch {
    return null;
  }
}

function claudeCredentialFrom(raw: string): ClaudeCredential | null {
  try {
    const body = record(JSON.parse(raw));
    const oauth = record(body?.['claudeAiOauth']);
    const token = oauth?.['accessToken'];
    if (typeof token !== 'string' || token.length === 0) {
      return null;
    }
    return {
      token,
      expiresAt: number(oauth?.['expiresAt']),
      loginExpiresAt: number(oauth?.['refreshTokenExpiresAt']),
    };
  } catch {
    return null;
  }
}

export function claudeUsageWindows(input: unknown): ProviderUsageWindow[] {
  const body = record(input);
  if (body === null) {
    return [];
  }
  const reported: Array<ProviderUsageWindow | null> = [];
  const limits = body['limits'];
  if (Array.isArray(limits)) {
    for (const row of limits) {
      const entry = record(row);
      if (entry === null) {
        continue;
      }
      const id = claudeWindowId(entry['kind']);
      if (id !== null) {
        reported.push(meter(id, entry, entry['resets_at']));
      }
    }
  }
  if (!reported.some((window) => window !== null)) {
    const fiveHour = record(body['five_hour']);
    const week = record(body['seven_day']);
    reported.push(meter('5h', fiveHour, fiveHour?.['resets_at']));
    reported.push(meter('week', week, week?.['resets_at']));
  }
  const extra = record(body['extra_usage']);
  if (extra?.['is_enabled'] === true) {
    reported.push(meter('month', extra, null));
  }
  return ordered(reported);
}

function claudeWindowId(kind: unknown): ProviderUsageWindowId | null {
  if (kind === 'session') {
    return '5h';
  }
  if (kind === 'weekly_all') {
    return 'week';
  }
  return kind === 'monthly' || kind === 'monthly_all' ? 'month' : null;
}

async function codexUsage(deps: ProviderUsageDeps): Promise<ProviderRead> {
  const auth = await readCodexAuth(deps.home);
  if (auth === null) {
    return { state: 'signed-out', windows: [], message: 'Not signed in on the host' };
  }
  const response = await deps.fetch('https://chatgpt.com/backend-api/wham/usage', {
    headers: {
      authorization: `Bearer ${auth.token}`,
      accept: 'application/json',
      ...(auth.accountId === null ? {} : { 'chatgpt-account-id': auth.accountId }),
    },
    signal: AbortSignal.timeout(deps.timeoutMs),
  });
  if (response.status === 401 || response.status === 403) {
    return { state: 'signed-out', windows: [], message: 'Codex sign-in expired' };
  }
  if (!response.ok) {
    return { state: 'unavailable', windows: [], message: `OpenAI answered ${response.status}` };
  }
  return result(codexUsageWindows(await readProviderJson(response)));
}

async function readCodexAuth(
  home: string,
): Promise<{ readonly token: string; readonly accountId: string | null } | null> {
  try {
    const raw = await readFile(path.join(home, '.codex', 'auth.json'), 'utf8');
    const tokens = record(record(JSON.parse(raw))?.['tokens']);
    const token = tokens?.['access_token'];
    const accountId = tokens?.['account_id'];
    if (typeof token !== 'string' || token.length === 0) {
      return null;
    }
    return {
      token,
      accountId: typeof accountId === 'string' && accountId.length > 0 ? accountId : null,
    };
  } catch {
    return null;
  }
}

export function codexUsageWindows(input: unknown): ProviderUsageWindow[] {
  const root = record(input);
  const payload = record(root?.['rate_limits']) ?? root;
  const limit = record(payload?.['rate_limit']) ?? payload;
  if (limit === null) {
    return [];
  }
  return ordered([
    codexWindow(record(limit['primary_window']), '5h'),
    codexWindow(record(limit['secondary_window']), 'week'),
  ]);
}

function codexWindow(
  window: Record<string, unknown> | null,
  fallback: ProviderUsageWindowId,
): ProviderUsageWindow | null {
  if (window === null) {
    return null;
  }
  const seconds = number(window['limit_window_seconds']);
  const id = seconds === null ? fallback : windowFromSeconds(seconds);
  return id === null ? null : meter(id, window, window['reset_at']);
}

export function windowFromSeconds(seconds: number): ProviderUsageWindowId | null {
  if (seconds >= 4 * 3600 && seconds <= 6 * 3600) {
    return '5h';
  }
  if (seconds >= 6 * 86400 && seconds <= 8 * 86400) {
    return 'week';
  }
  return seconds >= 28 * 86400 && seconds <= 32 * 86400 ? 'month' : null;
}

const openCodeUsageUrl = 'https://opencode.ai/zen/go/v1/usage';
const openCodeAccounts = ['opencode-go', 'opencode'] as const;

async function openCodeUsage(deps: ProviderUsageDeps, searchPath: string): Promise<ProviderRead> {
  const binary = resolveOnPath('opencode', searchPath);
  if (binary === null) {
    return { state: 'unavailable', windows: [], message: 'Not installed on the host' };
  }
  const credential = await openCodeCredential(binary, deps);
  if (credential === null) {
    return { state: 'signed-out', windows: [], message: 'Sign in to OpenCode Go on the host' };
  }
  const response = await deps.fetch(openCodeUsageUrl, {
    headers: {
      authorization: `Bearer ${credential.token}`,
      accept: 'application/json',
      ...(credential.orgId === null ? {} : { 'x-opencode-org-id': credential.orgId }),
    },
    redirect: 'error',
    signal: AbortSignal.timeout(deps.timeoutMs),
  });
  if (response.status === 401) {
    return {
      state: 'signed-out',
      windows: [],
      message: 'OpenCode refused the host credential; sign in again',
    };
  }
  if (response.status === 403) {
    return { state: 'unavailable', windows: [], message: 'No OpenCode Go subscription' };
  }
  if (!response.ok) {
    return { state: 'unavailable', windows: [], message: `OpenCode answered ${response.status}` };
  }
  return result(openCodeUsageWindows(await readProviderJson(response)));
}

type OpenCodeCredential = { readonly token: string; readonly orgId: string | null };

async function openCodeCredential(
  binary: string,
  deps: ProviderUsageDeps,
): Promise<OpenCodeCredential | null> {
  const standalone = (await openCodeServiceRunning(binary, deps)) ? [] : ['--standalone'];
  for (const account of openCodeAccounts) {
    let output: string;
    try {
      output = await deps.command(binary, ['auth', 'export', account, ...standalone], deps.env);
    } catch (error) {
      if (error instanceof Error && /integration not found/i.test(error.message)) {
        continue;
      }
      throw error;
    }
    const credential = openCodeCredentialFrom(output);
    if (credential !== null) {
      return credential;
    }
  }
  return null;
}

async function openCodeServiceRunning(binary: string, deps: ProviderUsageDeps): Promise<boolean> {
  try {
    return (await deps.command(binary, ['service', 'status'], deps.env)).trim() !== '';
  } catch {
    return false;
  }
}

export function openCodeCredentialFrom(output: string): OpenCodeCredential | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(output);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) {
    return null;
  }
  const entries = parsed.flatMap((row) => {
    const entry = record(row);
    return entry === null ? [] : [entry];
  });
  const chosen = entries.find((entry) => entry['active'] === true) ?? entries[0];
  const value = record(chosen?.['value']);
  const token =
    value?.['type'] === 'oauth' ? value['access'] : value?.['type'] === 'key' ? value['key'] : null;
  if (typeof token !== 'string' || token.length === 0) {
    return null;
  }
  const orgId = record(value?.['metadata'])?.['orgID'];
  return {
    token,
    orgId: typeof orgId === 'string' && orgId.length > 0 ? orgId : null,
  };
}

export function openCodeUsageWindows(input: unknown): ProviderUsageWindow[] {
  const usage = record(record(input)?.['usage']);
  if (usage === null) {
    return [];
  }
  return ordered([
    openCodeMeter('5h', record(usage['rolling'])),
    openCodeMeter('week', record(usage['weekly'])),
    openCodeMeter('month', record(usage['monthly'])),
  ]);
}

function openCodeMeter(
  id: ProviderUsageWindowId,
  meterBody: Record<string, unknown> | null,
): ProviderUsageWindow | null {
  if (meterBody === null) {
    return null;
  }
  return meter(id, meterBody, meterBody['resetsAt']);
}

function meter(
  id: ProviderUsageWindowId,
  body: Record<string, unknown> | null,
  resetsAt: unknown,
): ProviderUsageWindow | null {
  const usedPercent = percent(
    body?.['utilization'] ??
      body?.['percent'] ??
      body?.['used_percent'] ??
      body?.['usage_percentage'] ??
      body?.['usagePercentage'],
  );
  return usedPercent === null ? null : { id, usedPercent, resetsAt: isoTime(resetsAt) };
}

function percent(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return null;
  }
  return Math.round(Math.min(100, Math.max(0, value)) * 10) / 10;
}

function ordered(candidates: ReadonlyArray<ProviderUsageWindow | null>): ProviderUsageWindow[] {
  const byId = new Map<ProviderUsageWindowId, ProviderUsageWindow>();
  for (const candidate of candidates) {
    if (candidate !== null && !byId.has(candidate.id)) {
      byId.set(candidate.id, candidate);
    }
  }
  return windowOrder.flatMap((id) => byId.get(id) ?? []);
}

function number(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

async function readProviderJson(response: Response): Promise<unknown> {
  if (response.body === null) {
    return response.json();
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    size += value.byteLength;
    if (size > maxBodyBytes) {
      await reader.cancel();
      throw new Error('The provider answer was too large');
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return JSON.parse(new TextDecoder().decode(merged));
}

function isoTime(value: unknown): string | null {
  if (typeof value === 'string') {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return null;
  }
  const date = new Date(value < 1e12 ? value * 1000 : value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}
