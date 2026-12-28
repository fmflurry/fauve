import { spawn, type SpawnOptions } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { knownAgents } from './agent-catalog.js';
import type { AgentLogins } from './agent-login.js';
import { antigravityLogins, extractGoogleAuthUrl, stripAnsi } from './antigravity-login.js';

const fixture = fileURLToPath(new URL('../fixtures/fake-antigravity.mjs', import.meta.url));
const roots: string[] = [];

function createSetup(
  env: Record<string, string> = {},
  options: {
    resolved?: string | null;
    root?: string;
    spawnRecorder?: Array<{
      command: string;
      args: readonly string[];
      noBrowser: string | undefined;
    }>;
    spawnEnvRecorder?: Array<{ home: string | undefined; xdg: string | undefined }>;
  } = {},
): { logins: AgentLogins; signedIn: string[]; root: string; store: string } {
  const root = options.root ?? mkdtempSync(path.join(tmpdir(), 'fauve-agy-login-'));
  if (options.root === undefined) {
    roots.push(root);
  }
  const store = path.join(root, 'store');
  if (!existsSync(store)) {
    writeFileSync(store, 'out');
  }
  const signedIn: string[] = [];
  const spawnImpl: typeof spawn = ((
    command: string,
    args: readonly string[],
    spawnOpts: SpawnOptions,
  ) => {
    options.spawnRecorder?.push({
      command,
      args: [...args],
      noBrowser: spawnOpts.env?.['NO_BROWSER'],
    });
    options.spawnEnvRecorder?.push({
      home: spawnOpts.env?.['HOME'],
      xdg: spawnOpts.env?.['XDG_CONFIG_HOME'],
    });
    return spawn(process.execPath, [fixture, ...args], {
      ...spawnOpts,
      env: { ...spawnOpts.env, FAKE_AGY_STORE: store, ...env },
    });
  }) as typeof spawn;

  const logins = antigravityLogins({
    entries: knownAgents,
    resolve: (command) =>
      command === 'agy'
        ? options.resolved === undefined
          ? '/usr/local/bin/agy'
          : options.resolved
        : null,
    root,
    spawnImpl,
    onSignedIn: (agent) => signedIn.push(agent),
    urlTimeoutMs: 5_000,
    codeTimeoutMs: 5_000,
    statusTimeoutMs: 5_000,
  });
  return { logins, signedIn, root, store };
}

afterEach(() => {
  while (roots.length > 0) {
    const dir = roots.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('antigravity ANSI and Google OAuth URL helpers', () => {
  it('strips CSI and OSC-8 terminal escape sequences', () => {
    const url = 'https://accounts.google.com/o/oauth2/auth?client_id=test';
    const wrapped = `\u001b[36mSign in:\u001b[0m \u001b]8;;${url}\u0007${url}\u001b]8;;\u0007\n`;
    expect(stripAnsi(wrapped)).toBe(`Sign in: ${url}\n`);
    expect(extractGoogleAuthUrl(wrapped)).toBe(url);
  });

  it('accepts only https accounts.google.com URLs terminated by whitespace', () => {
    expect(extractGoogleAuthUrl('Open https://accounts.google.com/o/oauth2/auth?a=1&b=2\n')).toBe(
      'https://accounts.google.com/o/oauth2/auth?a=1&b=2',
    );
    expect(extractGoogleAuthUrl('Open https://example.com/o/oauth2/auth\n')).toBeNull();
    expect(extractGoogleAuthUrl('Open http://accounts.google.com/o/oauth2/auth\n')).toBeNull();
  });
});

describe('antigravityLogins', () => {
  it('supports only antigravity when agy resolves on PATH', () => {
    const { logins } = createSetup();
    expect(logins.supports('antigravity')).toBe(true);
    expect(logins.supports('claude')).toBe(false);
    expect(logins.supports('vibe')).toBe(false);
    expect(logins.supports('gemini')).toBe(false);
    logins.close();

    const missing = createSetup({}, { resolved: null }).logins;
    expect(missing.supports('antigravity')).toBe(false);
    missing.close();
  });

  it('spawns agy acp --login directly without /usr/bin/script, finishes login, and checks status', async () => {
    const calls: Array<{
      command: string;
      args: readonly string[];
      noBrowser: string | undefined;
    }> = [];
    const loginLog = path.join(tmpdir(), `fauve-agy-login-record-${process.pid}.log`);
    roots.push(loginLog);
    const { logins, signedIn, store } = createSetup(
      { FAKE_AGY_LOG: loginLog, FAKE_AGY_ANSI: '1' },
      { spawnRecorder: calls },
    );

    expect(await logins.status('antigravity')).toBe(false);
    const started = await logins.start('antigravity');
    expect(started).toEqual({
      kind: 'started',
      url: 'https://accounts.google.com/o/oauth2/auth?client_id=test&redirect_uri=https%3A%2F%2Fantigravity.google%2Foauth-callback',
      needsCode: true,
    });
    expect(calls.some((call) => call.command === '/usr/local/bin/agy')).toBe(true);
    expect(calls.every((call) => !call.command.includes('script'))).toBe(true);
    expect(JSON.parse(readFileSync(loginLog, 'utf8').trim())).toEqual({
      args: ['acp', '--login'],
      noBrowser: 'true',
      browser: '/usr/bin/true',
    });

    expect(await logins.finish('antigravity', 'good-oauth-code')).toEqual({ kind: 'signed-in' });
    expect(signedIn).toEqual(['antigravity']);
    expect(readFileSync(store, 'utf8')).toBe('in');
    expect(await logins.status('antigravity')).toBe(true);
    expect(await logins.finish('antigravity', 'good-oauth-code')).toEqual({ kind: 'none' });
    logins.close();
  });

  it('detects signed-out status from -32603 errors and stdout auth URL prompts', async () => {
    const err32603 = createSetup({ FAKE_AGY_ERR_CODE: '-32603' }).logins;
    expect(await err32603.status('antigravity')).toBe(false);
    err32603.close();

    const stdoutPrompt = createSetup({ FAKE_AGY_PROMPT_STDOUT: '1' }).logins;
    expect(await stdoutPrompt.status('antigravity')).toBe(false);
    stdoutPrompt.close();
  });

  it('scrubs the submitted authorization code from failure messages', async () => {
    const { logins, signedIn } = createSetup();
    const started = await logins.start('antigravity');
    expect(started.kind).toBe('started');
    const outcome = await logins.finish('antigravity', 'bad-code-secret-999');
    expect(outcome.kind).toBe('failed');
    if (outcome.kind === 'failed') {
      expect(outcome.message).not.toContain('bad-code-secret-999');
      expect(outcome.message).toContain('***');
    }
    expect(signedIn).toEqual([]);
    logins.close();
  });

  it('passes the same private HOME and XDG_CONFIG_HOME as turns on status and sign-in', async () => {
    const seen: Array<{ home: string | undefined; xdg: string | undefined }> = [];
    const root = mkdtempSync(path.join(tmpdir(), 'fauve-agy-env-'));
    roots.push(root);
    const { logins } = createSetup(
      {},
      {
        root,
        spawnEnvRecorder: seen,
      },
    );
    expect(await logins.status('antigravity')).toBe(false);
    const started = await logins.start('antigravity');
    expect(started.kind).toBe('started');
    logins.close();
    expect(seen).toEqual([
      { home: path.join(root, '_home'), xdg: path.join(root, '_config') },
      { home: path.join(root, '_home'), xdg: path.join(root, '_config') },
    ]);
  });
});
