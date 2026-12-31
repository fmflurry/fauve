import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readBuildSha } from './build-info.js';
import { pause, waitForIdle, type IdleUpdate } from './idle-update.js';
import type { HostUpdateStatus } from '@fauve/shared';
import { updateFailure, type UpdateFailure } from './host-update-failure.js';

export type HostUpdateStartOutcome =
  | { readonly kind: 'started'; readonly status: HostUpdateStatus }
  | { readonly kind: 'busy'; readonly status: HostUpdateStatus }
  | { readonly kind: 'unsupported'; readonly status: HostUpdateStatus };

export type HostUpdater = {
  status(): HostUpdateStatus;
  /** The Fauve version on origin/master at the last check. */
  masterVersion(): string | null;
  start(): HostUpdateStartOutcome;
};

export type CommandResult = {
  readonly ok: boolean;
  readonly code?: string;
  readonly stdout: string;
  readonly stderr: string;
};

export type HostCommandRunner = (
  file: string,
  args: readonly string[],
  options: { readonly cwd: string; readonly env: NodeJS.ProcessEnv; readonly timeoutMs: number },
) => Promise<CommandResult>;

export type HostUpdaterOptions = {
  readonly repoRoot?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly clock?: () => Date;
  readonly log?: (line: string) => void;
  readonly run?: HostCommandRunner;
};

const defaultRepoRoot = (): string =>
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

const defaultRun: HostCommandRunner = (file, args, options) =>
  new Promise((resolve) => {
    execFile(
      file,
      [...args],
      {
        cwd: options.cwd,
        env: options.env,
        timeout: options.timeoutMs,
        maxBuffer: 16 * 1024 * 1024,
      },
      (error, stdout, stderr) => {
        resolve({
          ok: error === null,
          code: error?.killed
            ? 'timeout'
            : typeof error?.code === 'number'
              ? `exit ${error.code}`
              : (error?.code ?? error?.signal ?? undefined),
          stdout: String(stdout ?? ''),
          stderr: String(stderr ?? ''),
        });
      },
    );
  });

function cleanBuildEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const next = { ...env };
  delete next['FAUVE_GATEWAY_TOKEN'];
  return next;
}

const worktreeMasterError = /already (?:used by worktree|checked out) at/i;

function isMasterHeldByWorktreeError(result: CommandResult): boolean {
  return worktreeMasterError.test(`${result.stderr}\n${result.stdout}`);
}

function worktreeHoldsBranch(porcelain: string, ref: string): boolean {
  return porcelain.split(/\r?\n/).some((line) => line.trim() === `branch ${ref}`);
}

class FailedStep extends Error {
  constructor(readonly failure: UpdateFailure) {
    super(failure.error);
  }
}

const gitOperations = [
  'MERGE_HEAD',
  'CHERRY_PICK_HEAD',
  'REVERT_HEAD',
  'rebase-apply',
  'rebase-merge',
  'sequencer',
  'BISECT_START',
];

const trackedStatus = ['status', '--porcelain', '--untracked-files=no'];

const activeStates: ReadonlySet<HostUpdateStatus['state']> = new Set([
  'fetching',
  'installing',
  'building',
  'restarting',
]);

// Not origin/master: a background fetch there would race with an update and surprise the owner.
const masterRef = 'refs/fauve/master';

export function createHostUpdater(options: HostUpdaterOptions = {}): HostUpdater & {
  checkMaster(): Promise<void>;
  watch(update: IdleUpdate): Promise<void>;
} {
  const env = options.env ?? process.env;
  const repoRoot = options.repoRoot ?? (env['FAUVE_RESTART_REPO']?.trim() || defaultRepoRoot());
  const clock = options.clock ?? (() => new Date());
  const run = options.run ?? defaultRun;
  const restartScript = path.join(repoRoot, 'scripts', 'restart-gateway.sh');
  const isSupported = (): boolean =>
    existsSync(path.join(repoRoot, '.git')) && existsSync(restartScript);

  let current: HostUpdateStatus = {
    supported: isSupported(),
    state: 'idle',
    step: null,
    error: null,
    fromSha: null,
    toSha: null,
    startedAt: null,
    finishedAt: null,
  };

  let masterVersion: string | null = null;
  let masterUnreadable = false;

  const fail = (failure: UpdateFailure): void => {
    current = {
      ...current,
      ...failure,
      state: 'failed',
      finishedAt: clock().toISOString(),
    };
    options.log?.(`host update failed: ${current.step} ${failure.error} ${failure.detail}`);
  };

  const runUpdate = async (auto?: IdleUpdate): Promise<void> => {
    const buildEnv = cleanBuildEnv(env);
    const execStep = async (
      file: string,
      args: readonly string[],
      timeoutMs: number,
      stepEnv = buildEnv,
    ) => {
      const result = await run(file, args, { cwd: repoRoot, env: stepEnv, timeoutMs });
      if (!result.ok) {
        const command = [file, ...args]
          .join(' ')
          .replace(restartScript, 'scripts/restart-gateway.sh');
        throw new FailedStep(updateFailure(command, result));
      }
      return result.stdout.trim();
    };

    const unsafeCheckout = () =>
      new FailedStep({
        error: 'Automatic update paused because the server checkout changed.',
        recovery: 'Check the master branch and local changes on the server.',
        detail: 'Automatic updates require a clean fast-forward on master.',
      });

    const prepareCheckout = async (): Promise<void> => {
      if (current.state === 'fetching')
        current = { ...current, step: 'Checking the server’s files…' };
      const gitDir = await execStep('git', ['rev-parse', '--absolute-git-dir'], 15_000);
      if (gitOperations.some((name) => existsSync(path.join(gitDir, name)))) {
        throw new FailedStep({
          error: 'Another Git operation is in progress on the server.',
          recovery: 'Wait for the server owner to finish that operation, then try again.',
          detail: 'Git operation in progress',
        });
      }
      if (!(await execStep('git', trackedStatus, 15_000))) return;
      if (auto) throw unsafeCheckout();

      current = { ...current, step: 'Backing up local changes…' };
      // Stashes are shared by all worktrees. Identify ours even if another one is pushed.
      const label = `Fauve update ${randomUUID()}`;
      options.log?.(`host update: backing up tracked changes as ${label}`);
      // Limit cleanup to tracked paths so an untracked collision can stop it.
      const saved = await run('git', ['stash', 'push', '--message', label, '--', '.'], {
        cwd: repoRoot,
        env: buildEnv,
        timeoutMs: 60_000,
      });
      const stashSha = await execStep(
        'git',
        ['stash', 'list', '-1', '--format=%H', `--grep-reflog=${label}`],
        15_000,
      );
      if (/^[a-f0-9]{40}$/.test(stashSha)) {
        current = { ...current, stashSha };
        options.log?.(`host update: saved tracked changes in Git stash ${stashSha}`);
      }
      if (!saved.ok || !current.stashSha || (await execStep('git', trackedStatus, 15_000))) {
        throw new FailedStep({
          error: 'Fauve couldn’t safely set aside all local changes.',
          recovery:
            'Ask the server owner to check the local files and Git stashes before retrying.',
          detail: `git stash push · ${label}`,
        });
      }
    };

    try {
      const fromSha = await execStep('git', ['rev-parse', 'HEAD'], 15_000);
      current = {
        ...current,
        fromSha: fromSha.slice(0, 40) || null,
        step: 'Downloading the update…',
      };

      await execStep('git', ['fetch', 'origin', 'master'], 60_000);
      let target = 'origin/master';
      if (auto) {
        target = await execStep('git', ['rev-parse', 'origin/master'], 15_000);
        if (target === auto.runningSha) throw unsafeCheckout();
        await execStep('git', ['merge-base', '--is-ancestor', auto.runningSha, target], 15_000);
        await execStep('git', ['merge-base', '--is-ancestor', fromSha, target], 15_000);
      }
      let branch: string;
      do {
        if (auto) await waitForIdle(auto);
        await prepareCheckout();
        branch = await execStep('git', ['rev-parse', '--abbrev-ref', 'HEAD'], 15_000);
        if (auto && (await execStep('git', ['rev-parse', 'HEAD'], 15_000)) !== fromSha)
          throw unsafeCheckout();
        auto?.signal.throwIfAborted();
      } while (auto?.activity.busy());
      current = { ...current, step: 'Applying the update…' };
      let detachedAtOriginMaster = false;
      if (branch !== 'master') {
        if (auto) throw unsafeCheckout();
        const checkedOut = await run('git', ['checkout', '--no-overwrite-ignore', 'master'], {
          cwd: repoRoot,
          env: buildEnv,
          timeoutMs: 30_000,
        });
        if (!checkedOut.ok) {
          let heldByWorktree = isMasterHeldByWorktreeError(checkedOut);
          if (!heldByWorktree) {
            const worktrees = await run('git', ['worktree', 'list', '--porcelain'], {
              cwd: repoRoot,
              env: buildEnv,
              timeoutMs: 15_000,
            });
            heldByWorktree =
              worktrees.ok && worktreeHoldsBranch(worktrees.stdout, 'refs/heads/master');
          }
          if (!heldByWorktree) {
            fail(updateFailure('git checkout --no-overwrite-ignore master', checkedOut));
            return;
          }
          options.log?.(
            'host update: master is used by another worktree; checking out detached origin/master',
          );
          await execStep(
            'git',
            ['checkout', '--no-overwrite-ignore', '--detach', 'origin/master'],
            30_000,
          );
          detachedAtOriginMaster = true;
        }
      }
      if (!detachedAtOriginMaster) {
        await execStep('git', ['merge', '--no-overwrite-ignore', '--ff-only', target], 30_000);
      }
      const toSha = await execStep('git', ['rev-parse', 'HEAD'], 15_000);
      if (auto && target !== toSha) throw unsafeCheckout();
      current = { ...current, toSha: toSha.slice(0, 40) || null };

      current = { ...current, state: 'installing', step: 'Installing dependencies…' };
      await execStep('pnpm', ['install', '--frozen-lockfile', '--prod=false'], 5 * 60_000, {
        ...buildEnv,
        CI: 'true',
      });

      current = { ...current, state: 'building', step: 'Building shared components…' };
      await execStep('pnpm', ['--filter', '@fauve/shared', 'build'], 3 * 60_000);
      current = { ...current, step: 'Building the web and mobile app…' };
      await execStep('pnpm', ['--filter', '@fauve/desktop', 'build'], 6 * 60_000);
      current = { ...current, step: 'Building the gateway…' };
      await execStep('pnpm', ['--filter', '@fauve/gateway', 'build'], 3 * 60_000);

      if (auto) {
        options.log?.(`host update built ${toSha}; waiting for the gateway to be idle`);
        current = { ...current, step: 'Waiting for running tasks to finish…' };
        do {
          await waitForIdle(auto);
          await prepareCheckout();
          if (
            (await execStep('git', ['rev-parse', '--abbrev-ref', 'HEAD'], 15_000)) !== 'master' ||
            (await execStep('git', ['rev-parse', 'HEAD'], 15_000)) !== toSha ||
            readBuildSha(path.join(repoRoot, 'apps/gateway/dist')) !== toSha
          )
            throw unsafeCheckout();
          auto.signal.throwIfAborted();
          // No await between this last check and exit. launchd KeepAlive starts the new build.
        } while (auto.activity.busy());
        auto.restart();
        return;
      }

      current = { ...current, state: 'restarting', step: 'Restarting the gateway…' };
      options.log?.(`host update built ${toSha}; scheduling gateway restart`);
      await execStep('bash', [restartScript, '--no-build', '--delay', '2'], 60_000, {
        ...env,
        FAUVE_RESTART_CALLER_PID: String(process.pid),
      });

      current = {
        ...current,
        state: 'done',
        step: 'Restart scheduled; reconnecting…',
        finishedAt: clock().toISOString(),
      };
    } catch (error) {
      fail(
        error instanceof FailedStep
          ? error.failure
          : {
              error: 'The update stopped unexpectedly.',
              recovery:
                'Try again. If it happens again, ask the server owner to check the gateway log.',
              detail: current.step ?? 'Starting the update',
            },
      );
    }
  };

  const begin = () => {
    current = {
      supported: true,
      state: 'fetching',
      step: 'Starting update…',
      error: null,
      fromSha: null,
      toSha: null,
      startedAt: clock().toISOString(),
      finishedAt: null,
    };
  };

  return {
    masterVersion: () => masterVersion,
    async checkMaster() {
      if (!isSupported()) return;
      const git = (...args: string[]) =>
        run('git', args, {
          cwd: repoRoot,
          env: { ...cleanBuildEnv(env), GIT_TERMINAL_PROMPT: '0' },
          timeoutMs: 60_000,
        });
      const fetched = await git(
        'fetch',
        '--quiet',
        '--no-tags',
        '--no-write-fetch-head',
        '--refmap=',
        'origin',
        `+refs/heads/master:${masterRef}`,
      );
      const manifest = fetched.ok ? await git('show', `${masterRef}:package.json`) : fetched;
      const version = manifest.ok && /"version": "(\d+\.\d+\.\d+)"/.exec(manifest.stdout)?.[1];
      if (version) masterVersion = version;
      else if (!masterUnreadable)
        options.log?.('host update: could not read the version on origin/master; will retry');
      masterUnreadable = !version;
    },
    async watch(auto) {
      if (!isSupported()) return;
      options.log?.(`host update: watching origin/master from ${auto.runningSha}`);
      const occupied = () => activeStates.has(current.state) || current.state === 'done';
      const check = async () => {
        if (occupied()) return;
        const result = await run('git', ['ls-remote', 'origin', 'refs/heads/master'], {
          cwd: repoRoot,
          env: { ...cleanBuildEnv(env), GIT_TERMINAL_PROMPT: '0' },
          timeoutMs: 30_000,
        });
        const target = result.stdout.split(/\s/)[0];
        if (!result.ok || !target || !/^[a-f0-9]{40}$/.test(target)) {
          options.log?.('host update: could not read origin/master; will retry');
          return;
        }
        if (target === auto.runningSha) return;
        options.log?.(`host update: detected ${target}; waiting for idle`);
        await waitForIdle(auto);
        if (occupied()) return;
        begin();
        await runUpdate(auto);
      };
      while (!auto.signal.aborted) {
        try {
          await check();
        } catch {
          if (!auto.signal.aborted)
            options.log?.('host update: automatic check failed; will retry');
        }
        const delay = current.state === 'failed' ? 15 * 60_000 : 2 * 60_000;
        await pause(delay, auto.signal);
      }
    },
    status: () => ({ ...current, supported: isSupported() }),
    start() {
      const supported = isSupported();
      if (!supported) {
        current = { ...current, supported: false };
        return { kind: 'unsupported', status: { ...current } };
      }
      if (activeStates.has(current.state)) {
        return { kind: 'busy', status: { ...current, supported: true } };
      }
      begin();
      void runUpdate();
      return { kind: 'started', status: { ...current } };
    },
  };
}
