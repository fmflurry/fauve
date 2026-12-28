import { spawn, type SpawnOptions } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { knownAgents, type AgentEntry } from './agent-catalog.js';
import { agentLogins, type AgentLogins } from './agent-login.js';

const fixture = fileURLToPath(new URL('../fixtures/fake-claude-login.mjs', import.meta.url));

const fakeSpawn: typeof spawn = ((_command: string, args: readonly string[], options: object) =>
  spawn(process.execPath, [fixture, ...args], options)) as typeof spawn;

const claude = knownAgents.find((entry) => entry.id === 'claude');
if (claude === undefined) {
  throw new Error('the catalog has no Claude Code');
}

let root: string;
let logins: AgentLogins | null = null;

function setUp(
  env: Record<string, string>,
  extra: Partial<Parameters<typeof agentLogins>[0]> = {},
): { logins: AgentLogins; signedIn: string[] } {
  root = mkdtempSync(path.join(tmpdir(), 'fauve-login-'));
  const signedIn: string[] = [];
  const entry: AgentEntry = { ...claude, env };
  logins = agentLogins({
    entries: [entry, ...knownAgents.filter((other) => other.id !== 'claude')],
    resolve: (command) =>
      command === 'claude-agent-acp' ? '/usr/local/bin/claude-agent-acp' : null,
    root,
    spawnImpl: fakeSpawn,
    onSignedIn: (agent) => signedIn.push(agent),
    ...extra,
  });
  return { logins, signedIn };
}

const savedUser = process.env['USER'];

beforeEach(() => {
  process.env['USER'] = 'owner';
});

afterEach(() => {
  logins?.close();
  logins = null;
  rmSync(root, { recursive: true, force: true });
  if (savedUser === undefined) {
    delete process.env['USER'];
  } else {
    process.env['USER'] = savedUser;
  }
});

describe('agent browser sign-in', () => {
  it("starts Claude Code's sign-in with no browser on the host, and finishes it with the code", async () => {
    const record = path.join(tmpdir(), `fauve-login-record-${process.pid}.json`);
    const { logins, signedIn } = setUp({ FAKE_LOGIN_RECORD: record });
    expect(logins.supports('claude')).toBe(true);
    expect(await logins.start('claude')).toEqual({
      kind: 'started',
      url: 'https://claude.com/cai/oauth/authorize?code=true&client_id=test&state=abc',
    });
    expect(JSON.parse(readFileSync(record, 'utf8'))).toEqual({
      args: ['--cli', 'auth', 'login', '--claudeai'],
      browser: '/usr/bin/true',
      user: 'owner',
    });
    rmSync(record, { force: true });
    expect(await logins.finish('claude', 'good-code#abc')).toEqual({ kind: 'signed-in' });
    rmSync(record, { force: true });
    expect(signedIn).toEqual(['claude']);
    expect(await logins.finish('claude', 'good-code#abc')).toEqual({ kind: 'none' });
  });

  it('never says signed in when Claude Code still reads no sign-in after taking the code', async () => {
    const { logins, signedIn } = setUp({ FAKE_STATUS: 'out' });
    await logins.start('claude');
    expect(await logins.finish('claude', 'good-code#abc')).toEqual({
      kind: 'failed',
      message:
        'Claude Code took the code, but it still reads no sign-in on the host; start it again',
    });
    expect(signedIn).toEqual([]);
    expect(await logins.finish('claude', 'good-code#abc')).toEqual({ kind: 'none' });
  });

  it("trusts the CLI's exit when its sign-in status cannot be read", async () => {
    const { logins, signedIn } = setUp({ FAKE_STATUS: 'broken' });
    await logins.start('claude');
    expect(await logins.finish('claude', 'good-code#abc')).toEqual({ kind: 'signed-in' });
    expect(signedIn).toEqual(['claude']);
  });

  it("reads Claude Code's own sign-in status on the host", async () => {
    const record = path.join(tmpdir(), `fauve-status-record-${process.pid}.json`);
    const signedOut = setUp({ FAKE_STATUS: 'out', FAKE_LOGIN_RECORD: record }).logins;
    expect(await signedOut.status('claude')).toBe(false);
    expect(JSON.parse(readFileSync(record, 'utf8'))).toEqual({
      args: ['--cli', 'auth', 'status', '--json'],
      browser: '/usr/bin/true',
      user: 'owner',
    });
    rmSync(record, { force: true });
    expect(await signedOut.status('opencode')).toBeNull();
    signedOut.close();
    rmSync(root, { recursive: true, force: true });

    expect(await setUp({ FAKE_STATUS: 'in' }).logins.status('claude')).toBe(true);
  });

  it('reads a stored sign-in whose login ran out as signed out', async () => {
    expect(await setUp({ FAKE_STATUS: 'expired' }).logins.status('claude')).toBe(false);
  });

  it('keeps a status for a while, and reads it again once a sign-in starts or ends', async () => {
    const asked: string[] = [];
    let status = 'out';
    const counting = ((command: string, args: readonly string[], options: SpawnOptions) => {
      if (args.includes('status')) {
        asked.push(status);
      }
      return fakeSpawn(command, args, {
        ...options,
        env: { ...options.env, FAKE_STATUS: status },
      });
    }) as typeof spawn;
    const { logins } = setUp({}, { spawnImpl: counting });
    expect(await logins.status('claude')).toBe(false);
    expect(await logins.status('claude')).toBe(false);
    expect(asked).toHaveLength(1);
    await logins.start('claude');
    expect(await logins.status('claude')).toBe(false);
    expect(asked).toHaveLength(2);
    status = 'in';
    expect(await logins.finish('claude', 'good-code#abc')).toEqual({ kind: 'signed-in' });
    expect(asked).toHaveLength(3);
    expect(await logins.status('claude')).toBe(true);
    expect(asked).toHaveLength(3);
    status = 'out';
    const first = logins.status('claude', true);
    const second = logins.status('claude', true);
    expect(await Promise.all([first, second])).toEqual([false, false]);
    expect(await logins.status('claude')).toBe(false);
    expect(asked).toHaveLength(4);
    status = 'in';
    expect(await logins.status('claude', true)).toBe(true);
    expect(asked).toHaveLength(5);
  });

  it('runs the status again to renew a token, whatever answer is kept', async () => {
    const asked: string[][] = [];
    const counting = ((command: string, args: readonly string[], options: SpawnOptions) => {
      asked.push([...args]);
      return fakeSpawn(command, args, { ...options, env: { ...options.env, FAKE_STATUS: 'in' } });
    }) as typeof spawn;
    const { logins } = setUp({}, { spawnImpl: counting });
    expect(await logins.status('claude')).toBe(true);
    expect(await logins.renew('claude')).toBe(true);
    expect(asked).toEqual([
      ['--cli', 'auth', 'status', '--json'],
      ['--cli', 'auth', 'status', '--json'],
    ]);
    expect(await logins.status('claude')).toBe(true);
    expect(asked).toHaveLength(2);
    expect(await logins.renew('opencode')).toBeNull();
  });

  it('runs one renewal for callers that ask at once', async () => {
    let runs = 0;
    const counting = ((command: string, args: readonly string[], options: SpawnOptions) => {
      runs += 1;
      return fakeSpawn(command, args, { ...options, env: { ...options.env, FAKE_STATUS: 'in' } });
    }) as typeof spawn;
    const { logins } = setUp({}, { spawnImpl: counting });
    expect(await Promise.all([logins.renew('claude'), logins.renew('claude')])).toEqual([
      true,
      true,
    ]);
    expect(runs).toBe(1);
  });

  it('gives up on a status the CLI never answers', async () => {
    const { logins } = setUp({ FAKE_STATUS: 'hang' }, { statusTimeoutMs: 300 });
    expect(await logins.status('claude')).toBeNull();
  });

  it('says why a code was refused, never repeating the code, and ends that sign-in', async () => {
    const { logins, signedIn } = setUp({});
    await logins.start('claude');
    const refused = await logins.finish('claude', 'bad-code#abc');
    expect(refused).toEqual({
      kind: 'failed',
      message: "Login failed: That code wasn't accepted (***). Sign in again to get a new code.",
    });
    expect(signedIn).toEqual([]);
    expect(await logins.finish('claude', 'good-code#abc')).toEqual({ kind: 'none' });
  });

  it('masks the code when the CLI echoes only its part before the state', async () => {
    const { logins } = setUp({ FAKE_LOGIN_MODE: 'head' });
    await logins.start('claude');
    expect(await logins.finish('claude', 'refused-code-1234#abc')).toEqual({
      kind: 'failed',
      message: "Login failed: That code wasn't accepted (***). Sign in again to get a new code.",
    });
  });

  it('keeps a newer sign-in when an older one fails to print its page', async () => {
    let calls = 0;
    const firstSilent = ((command: string, args: readonly string[], options: SpawnOptions) => {
      calls += 1;
      const mode = calls === 1 ? 'silent' : 'normal';
      return fakeSpawn(command, args, {
        ...options,
        env: { ...options.env, FAKE_LOGIN_MODE: mode },
      });
    }) as typeof spawn;
    const { logins } = setUp({}, { spawnImpl: firstSilent, urlTimeoutMs: 400 });
    const first = logins.start('claude');
    const second = await logins.start('claude');
    expect(second.kind).toBe('started');
    expect((await first).kind).toBe('failed');
    expect(await logins.finish('claude', 'good-code#abc')).toEqual({ kind: 'signed-in' });
  });

  it('keeps the second of two starts at once, which a double click or two devices send', async () => {
    const { logins } = setUp({});
    const [first, second] = await Promise.all([logins.start('claude'), logins.start('claude')]);
    expect(first.kind).toBe('failed');
    expect(second.kind).toBe('started');
    expect(await logins.finish('claude', 'good-code#abc')).toEqual({ kind: 'signed-in' });
  });

  it('keeps a new sign-in started while an older code was still being checked', async () => {
    let calls = 0;
    const slowThenNormal = ((command: string, args: readonly string[], options: SpawnOptions) => {
      calls += 1;
      const mode = calls === 1 ? 'slow' : 'normal';
      return fakeSpawn(command, args, {
        ...options,
        env: { ...options.env, FAKE_LOGIN_MODE: mode },
      });
    }) as typeof spawn;
    const { logins } = setUp({}, { spawnImpl: slowThenNormal });
    await logins.start('claude');
    const checking = logins.finish('claude', 'old-code#abc');
    logins.cancel('claude');
    expect((await logins.start('claude')).kind).toBe('started');
    const old = await checking;
    expect(old.kind).toBe('failed');
    expect(old.kind === 'failed' && old.message.length > 0).toBe(true);
    expect(await logins.finish('claude', 'good-code#abc')).toEqual({ kind: 'signed-in' });
  });

  it('refuses a sign-in page on a host the catalog does not name', async () => {
    const { logins } = setUp({ FAKE_LOGIN_MODE: 'foreign' }, { urlTimeoutMs: 300 });
    const started = await logins.start('claude');
    expect(started.kind).toBe('failed');
  });

  it('fails a CLI that prints no sign-in page in time', async () => {
    const { logins } = setUp({ FAKE_LOGIN_MODE: 'silent' }, { urlTimeoutMs: 200 });
    expect(await logins.start('claude')).toEqual({
      kind: 'failed',
      message: 'claude-agent-acp printed no sign-in page',
    });
  });

  it('counts a sign-in finished in a browser on the host itself', async () => {
    const { logins, signedIn } = setUp({ FAKE_LOGIN_MODE: 'self' });
    expect((await logins.start('claude')).kind).toBe('started');
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(signedIn).toEqual(['claude']);
    expect(await logins.finish('claude', 'good-code#abc')).toEqual({ kind: 'none' });
  });

  it('drops a cancelled sign-in, and has no browser sign-in for other agents', async () => {
    const { logins } = setUp({});
    await logins.start('claude');
    logins.cancel('claude');
    expect(await logins.finish('claude', 'good-code#abc')).toEqual({ kind: 'none' });
    expect(logins.supports('opencode')).toBe(false);
    expect(await logins.start('opencode')).toEqual({ kind: 'unknown' });
    expect(await logins.finish('codex', 'good-code#abc')).toEqual({ kind: 'unknown' });
  });

  it('has no sign-in when the agent is not on the PATH', async () => {
    const { logins } = setUp({}, { resolve: () => null });
    expect(logins.supports('claude')).toBe(false);
    expect(await logins.start('claude')).toEqual({ kind: 'unknown' });
  });
});
