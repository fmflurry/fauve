import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHostUpdater, type HostCommandRunner } from './host-update.js';
import { GatewayActivity } from './idle-update.js';

const runningSha = 'a'.repeat(40);
const target = 'b'.repeat(40);
const cleanup: (() => void)[] = [];

afterEach(() => {
  for (const fn of cleanup.splice(0)) fn();
  vi.useRealTimers();
});

function fixture() {
  vi.useFakeTimers();
  const repoRoot = mkdtempSync(path.join(tmpdir(), 'idle-update-'));
  for (const dir of ['.git', 'scripts', 'apps/gateway/dist'])
    mkdirSync(path.join(repoRoot, dir), { recursive: true });
  writeFileSync(path.join(repoRoot, 'scripts/restart-gateway.sh'), '');
  const stop = new AbortController();
  const activity = new GatewayActivity();
  const restart = vi.fn(() => stop.abort());
  cleanup.push(() => {
    stop.abort();
    rmSync(repoRoot, { recursive: true, force: true });
  });
  const state = {
    head: runningSha,
    remote: target,
    busy: false,
    branch: 'master',
    dirty: false,
    onBuild: () => {},
    stamp: target,
    fail: '',
  };
  activity.observe(() => state.busy);
  const calls: string[] = [];
  const run: HostCommandRunner = async (file, args, options) => {
    const command = [file, ...args].join(' ');
    calls.push(command);
    expect(options.env.FAUVE_GATEWAY_TOKEN).toBeUndefined();
    let stdout = '';
    if (args[0] === 'ls-remote') stdout = state.remote + '\trefs/heads/master';
    if (args[0] === 'status' && state.dirty) stdout = ' M src/index.ts';
    if (command === 'git rev-parse --absolute-git-dir') stdout = path.join(repoRoot, '.git');
    if (command === 'git rev-parse --abbrev-ref HEAD') stdout = state.branch;
    if (command === 'git rev-parse HEAD') stdout = state.head;
    if (command === 'git rev-parse origin/master') stdout = state.remote;
    if (args[0] === 'merge') state.head = args.at(-1)!;
    if (command === 'pnpm --filter @fauve/gateway build') {
      writeFileSync(
        path.join(repoRoot, 'apps/gateway/dist/build-info.json'),
        JSON.stringify({ sha: state.stamp }),
      );
      state.onBuild();
    }
    return { ok: state.fail !== command, stdout, stderr: '' };
  };
  const updater = createHostUpdater({ repoRoot, run, env: { FAUVE_GATEWAY_TOKEN: 'secret' } });
  const watch = () => updater.watch({ runningSha, restart, activity, signal: stop.signal });
  return { watch, updater, calls, state, restart, activity, stop };
}

describe('idle gateway updates', () => {
  it('polls master without rebuilding the running revision', async () => {
    const { state, watch, calls, restart } = fixture();
    state.remote = runningSha;
    void watch();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(calls).toEqual(Array(2).fill('git ls-remote origin refs/heads/master'));
    expect(restart).not.toHaveBeenCalled();
  });

  it('waits before checkout, then waits again for work accepted during a single build', async () => {
    const { state, watch, calls, restart, updater, activity } = fixture();
    let finish!: () => void;
    activity.track(
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
    );
    state.onBuild = () => {
      state.busy = true;
    };
    void watch();
    await vi.advanceTimersByTimeAsync(5000);
    expect(calls).toEqual(['git ls-remote origin refs/heads/master']);
    finish();
    await vi.advanceTimersByTimeAsync(10000);
    expect(updater.start().kind).toBe('busy');
    expect(restart).not.toHaveBeenCalled();
    state.busy = false;
    await vi.advanceTimersByTimeAsync(5000);
    expect(calls.filter((cmd) => cmd.endsWith('gateway build'))).toHaveLength(1);
    expect(restart).toHaveBeenCalledOnce();
    expect(calls.some((cmd) => cmd.startsWith('bash'))).toBe(false);
  });

  it.each([
    { branch: 'topic' },
    { dirty: true },
    { stamp: runningSha },
    { fail: 'pnpm --filter @fauve/gateway build' },
  ])('leaves the service running on %o', async (changes) => {
    const { state, watch, calls, restart, updater } = fixture();
    Object.assign(state, changes);
    void watch();
    await vi.advanceTimersByTimeAsync(0);
    expect(updater.status().state).toBe('failed');
    expect(calls.some((cmd) => /git (checkout|stash)/.test(cmd))).toBe(false);
    expect(restart).not.toHaveBeenCalled();
  });

  it('retries a failed build even with HEAD already at the target', async () => {
    const { state, watch, restart } = fixture();
    state.fail = 'pnpm --filter @fauve/gateway build';
    void watch();
    await vi.advanceTimersByTimeAsync(0);
    expect(state.head).toBe(target);
    expect(restart).not.toHaveBeenCalled();
    state.fail = '';
    await vi.advanceTimersByTimeAsync(15 * 60_000);
    expect(restart).toHaveBeenCalledOnce();
  });
});
