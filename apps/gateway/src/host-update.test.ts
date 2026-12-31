import { execFile, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createHostUpdater, type HostCommandRunner } from './host-update.js';
import { updateFailure } from './host-update-failure.js';
import { parseHostUpdateStatus } from '@fauve/shared';
import { openBotStore } from './store.js';
import { EchoModelProvider } from './echo-provider.js';
import { createGatewayServer } from './server.js';

const dirs: string[] = [];

function makeRepo(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'fauve-host-update-'));
  dirs.push(dir);
  mkdirSync(path.join(dir, '.git'), { recursive: true });
  mkdirSync(path.join(dir, 'scripts'), { recursive: true });
  mkdirSync(path.join(dir, 'node_modules'), { recursive: true });
  writeFileSync(path.join(dir, 'scripts', 'restart-gateway.sh'), '#!/usr/bin/env bash\n');
  return dir;
}

const gitIdentityEnv: NodeJS.ProcessEnv = {
  GIT_AUTHOR_NAME: 'Fauve Test',
  GIT_AUTHOR_EMAIL: 'fauve-test@example.com',
  GIT_COMMITTER_NAME: 'Fauve Test',
  GIT_COMMITTER_EMAIL: 'fauve-test@example.com',
};

function gitSync(cwd: string, args: readonly string[]): string {
  return execFileSync('git', [...args], {
    cwd,
    env: { ...process.env, ...gitIdentityEnv },
    encoding: 'utf8',
  }).trim();
}

function runRealGit(
  args: readonly string[],
  options: { readonly cwd: string; readonly env: NodeJS.ProcessEnv; readonly timeoutMs: number },
) {
  return new Promise<{ ok: boolean; stdout: string; stderr: string }>((resolve) => {
    execFile(
      'git',
      [...args],
      { cwd: options.cwd, env: options.env, timeout: options.timeoutMs },
      (error, stdout, stderr) => {
        resolve({
          ok: error === null,
          stdout: String(stdout ?? ''),
          stderr: String(stderr ?? ''),
        });
      },
    );
  });
}

afterEach(() => {
  while (dirs.length > 0) {
    const dir = dirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

async function waitForDone(status: () => { state: string }): Promise<void> {
  for (let i = 0; i < 200; i += 1) {
    const s = status().state;
    if (s === 'done' || s === 'failed') {
      return;
    }
    await new Promise((r) => setTimeout(r, 10));
  }
}

describe('createHostUpdater', () => {
  it('fetches origin/master, checks dependencies, builds shared/desktop/gateway, and schedules restart', async () => {
    const repo = makeRepo();
    const calls: { file: string; args: readonly string[]; hasToken: boolean }[] = [];
    let revParseCount = 0;
    const run: HostCommandRunner = async (file, args, opts) => {
      calls.push({ file, args, hasToken: opts.env['FAUVE_GATEWAY_TOKEN'] !== undefined });
      if (file === 'git' && args[0] === 'status') {
        return { ok: true, stdout: '', stderr: '' };
      }
      if (file === 'git' && args[0] === 'rev-parse' && args[1] === 'HEAD') {
        revParseCount += 1;
        return {
          ok: true,
          stdout:
            revParseCount === 1
              ? 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\n'
              : 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb\n',
          stderr: '',
        };
      }
      if (file === 'git' && args[0] === 'rev-parse' && args[1] === '--abbrev-ref') {
        return { ok: true, stdout: 'master\n', stderr: '' };
      }
      return { ok: true, stdout: 'ok\n', stderr: '' };
    };

    const updater = createHostUpdater({
      repoRoot: repo,
      env: { PATH: process.env.PATH ?? '', FAUVE_GATEWAY_TOKEN: 'secret-token' },
      run,
    });
    expect(updater.status().supported).toBe(true);
    const started = updater.start();
    expect(started.kind).toBe('started');
    await waitForDone(() => updater.status());

    expect(updater.status()).toMatchObject({
      supported: true,
      state: 'done',
      error: null,
      fromSha: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      toSha: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    });

    expect(calls.map((c) => `${c.file} ${c.args.join(' ')}`)).toEqual([
      'git rev-parse HEAD',
      'git fetch origin master',
      'git rev-parse --absolute-git-dir',
      'git status --porcelain --untracked-files=no',
      'git rev-parse --abbrev-ref HEAD',
      'git merge --no-overwrite-ignore --ff-only origin/master',
      'git rev-parse HEAD',
      'pnpm install --frozen-lockfile --prod=false',
      'pnpm --filter @fauve/shared build',
      'pnpm --filter @fauve/desktop build',
      'pnpm --filter @fauve/gateway build',
      `bash ${path.join(repo, 'scripts', 'restart-gateway.sh')} --no-build --delay 2`,
    ]);
    expect(calls.slice(0, -1).every((c) => !c.hasToken)).toBe(true);
    expect(calls.at(-1)?.hasToken).toBe(true);
  });

  it('reinstalls on retry even at the same HEAD and keeps the useful build error', async () => {
    const repo = makeRepo();
    let installs = 0;
    let restarts = 0;
    const run: HostCommandRunner = async (file, args, opts) => {
      if (args[0] === 'install') {
        expect(opts.env.CI).toBe('true');
        installs++;
      }
      if (args.includes('@fauve/desktop') && installs === 1) {
        return {
          ok: false,
          code: 'exit 1',
          stderr: '✘ [ERROR] Could not resolve "qrcode-generator"\nng build failed (exit 1)',
          stdout: 'ERR_PNPM_RECURSIVE_RUN_FIRST_FAIL\nExit status 1',
        };
      }
      if (file === 'bash') restarts++;
      const stdout =
        args[0] === 'rev-parse' ? (args[1] === 'HEAD' ? 'a'.repeat(40) : 'master') : '';
      return { ok: true, stdout, stderr: '' };
    };
    const updater = createHostUpdater({ repoRoot: repo, run });
    updater.start();
    await waitForDone(updater.status);
    const failed = updater.status();
    expect(parseHostUpdateStatus(failed)).toEqual({ success: true, data: failed });
    expect(failed).toMatchObject({
      state: 'failed',
      step: 'Building the web and mobile app…',
      error: expect.stringContaining('qrcode-generator'),
      recovery: expect.stringContaining('reinstall'),
      detail: 'pnpm --filter @fauve/desktop build · exit 1',
    });
    expect(restarts).toBe(0);
    updater.start();
    await waitForDone(updater.status);
    expect(updater.status().state).toBe('done');
    expect(updater.status().detail).toBeUndefined();
    expect(installs).toBe(2);
    expect(restarts).toBe(1);
  });

  it('explains common failures without echoing credentials or generic pnpm wrappers', () => {
    const failure = (stderr: string, code = 'exit 1') =>
      updateFailure('pnpm install', { ok: false, stderr, stdout: 'Exit status 1', code });
    expect(failure('ENOSPC').recovery).toContain('Free up space');
    expect(failure('', 'timeout').error).toContain('too long');
    expect(failure('', 'ENOENT').error).toContain('pnpm');
    expect(
      failure('fatal: Authentication failed for https://user:private@example.com').recovery,
    ).toContain('Git access');
    expect(failure('fatal: https://user:private@example.com').detail).not.toContain('private');
    expect(failure('error TS1234: Something broke').detail).toContain('TS1234');
    expect(failure('refusing to restart: service_not_found').recovery).toContain('Restart Fauve');
  });

  it('detaches HEAD at origin/master when local master is already used by another worktree', async () => {
    const repo = makeRepo();
    const calls: string[] = [];
    const logs: string[] = [];
    let revParseCount = 0;
    const run: HostCommandRunner = async (file, args) => {
      calls.push(`${file} ${args.join(' ')}`);
      if (file === 'git' && args[0] === 'status') {
        return { ok: true, stdout: '', stderr: '' };
      }
      if (file === 'git' && args[0] === 'rev-parse' && args[1] === 'HEAD') {
        revParseCount += 1;
        return {
          ok: true,
          stdout:
            revParseCount === 1
              ? 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\n'
              : 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb\n',
          stderr: '',
        };
      }
      if (file === 'git' && args[0] === 'rev-parse' && args[1] === '--abbrev-ref') {
        return { ok: true, stdout: 'HEAD\n', stderr: '' };
      }
      if (file === 'git' && args[0] === 'checkout' && args.includes('master')) {
        return {
          ok: false,
          stdout: '',
          stderr:
            "fatal: 'master' is already used by worktree at '/Users/dev-user/fauve-wt/pr387'\n",
        };
      }
      return { ok: true, stdout: 'ok\n', stderr: '' };
    };

    const updater = createHostUpdater({
      repoRoot: repo,
      env: { PATH: process.env.PATH ?? '' },
      log: (line) => logs.push(line),
      run,
    });
    updater.start();
    await waitForDone(() => updater.status());

    expect(updater.status()).toMatchObject({
      state: 'done',
      error: null,
      toSha: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    });
    expect(calls).toEqual([
      'git rev-parse HEAD',
      'git fetch origin master',
      'git rev-parse --absolute-git-dir',
      'git status --porcelain --untracked-files=no',
      'git rev-parse --abbrev-ref HEAD',
      'git checkout --no-overwrite-ignore master',
      'git checkout --no-overwrite-ignore --detach origin/master',
      'git rev-parse HEAD',
      'pnpm install --frozen-lockfile --prod=false',
      'pnpm --filter @fauve/shared build',
      'pnpm --filter @fauve/desktop build',
      'pnpm --filter @fauve/gateway build',
      `bash ${path.join(repo, 'scripts', 'restart-gateway.sh')} --no-build --delay 2`,
    ]);
    expect(logs.some((line) => line.includes('another worktree'))).toBe(true);
  });

  it('detects worktree-held master via git worktree list even when git checkout error is localized', async () => {
    const repo = makeRepo();
    const calls: string[] = [];
    const run: HostCommandRunner = async (file, args) => {
      calls.push(`${file} ${args.join(' ')}`);
      if (file === 'git' && args[0] === 'rev-parse' && args[1] === '--abbrev-ref') {
        return { ok: true, stdout: 'HEAD\n', stderr: '' };
      }
      if (file === 'git' && args[0] === 'rev-parse' && args[1] === 'HEAD') {
        return { ok: true, stdout: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\n', stderr: '' };
      }
      if (file === 'git' && args[0] === 'checkout' && args.includes('master')) {
        return {
          ok: false,
          stdout: '',
          stderr: "fatal: 'master' est déjà utilisé par un arbre de travail ailleurs\n",
        };
      }
      if (file === 'git' && args[0] === 'worktree') {
        return {
          ok: true,
          stdout:
            'worktree /Users/dev-user/fauve\nHEAD aaaa\ndetached\n\nworktree /Users/dev-user/fauve-wt/pr387\nHEAD bbbb\nbranch refs/heads/master\n',
          stderr: '',
        };
      }
      return { ok: true, stdout: '', stderr: '' };
    };

    const updater = createHostUpdater({ repoRoot: repo, run });
    updater.start();
    await waitForDone(() => updater.status());

    expect(updater.status().state).toBe('done');
    expect(calls).toContain('git worktree list --porcelain');
    expect(calls).toContain('git checkout --no-overwrite-ignore --detach origin/master');
    expect(calls).not.toContain('git merge --no-overwrite-ignore --ff-only origin/master');
  });

  it('fails with the checkout error when no worktree holds master', async () => {
    const repo = makeRepo();
    const calls: string[] = [];
    const run: HostCommandRunner = async (file, args) => {
      calls.push(`${file} ${args.join(' ')}`);
      if (file === 'git' && args[0] === 'rev-parse' && args[1] === '--abbrev-ref') {
        return { ok: true, stdout: 'wip\n', stderr: '' };
      }
      if (file === 'git' && args[0] === 'rev-parse' && args[1] === 'HEAD') {
        return { ok: true, stdout: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\n', stderr: '' };
      }
      if (file === 'git' && args[0] === 'checkout' && args.includes('master')) {
        return {
          ok: false,
          stdout: '',
          stderr: 'error: The following untracked working tree files would be overwritten\n',
        };
      }
      if (file === 'git' && args[0] === 'worktree') {
        return {
          ok: true,
          stdout: 'worktree /repo\nHEAD aaaa\nbranch refs/heads/wip\n',
          stderr: '',
        };
      }
      return { ok: true, stdout: '', stderr: '' };
    };

    const updater = createHostUpdater({ repoRoot: repo, run });
    updater.start();
    await waitForDone(() => updater.status());

    expect(updater.status().state).toBe('failed');
    expect(updater.status().error).toContain('untracked working tree files');
    expect(calls).not.toContain('git checkout --no-overwrite-ignore --detach origin/master');
  });

  function realUpdate(incomingFile?: string, incomingText = 'incoming') {
    const root = mkdtempSync(path.join(tmpdir(), 'fauve-host-update-real-'));
    dirs.push(root);
    const bare = path.join(root, 'origin.git');
    const mainRepo = path.join(root, 'main');
    const otherWorktree = path.join(root, 'wt-pr387');
    const committerClone = path.join(root, 'committer');

    gitSync(root, ['init', '--bare', '--initial-branch=master', bare]);
    gitSync(root, ['clone', bare, mainRepo]);
    mkdirSync(path.join(mainRepo, 'scripts'), { recursive: true });
    writeFileSync(path.join(mainRepo, 'scripts', 'restart-gateway.sh'), '#!/usr/bin/env bash\n');
    writeFileSync(path.join(mainRepo, 'version.txt'), 'v1\n');
    writeFileSync(path.join(mainRepo, '.gitignore'), '.env\n');
    gitSync(mainRepo, ['checkout', '-B', 'master']);
    gitSync(mainRepo, ['add', 'scripts/restart-gateway.sh', 'version.txt', '.gitignore']);
    gitSync(mainRepo, ['commit', '-m', 'initial commit']);
    const firstSha = gitSync(mainRepo, ['rev-parse', 'HEAD']);
    gitSync(mainRepo, ['push', '-u', 'origin', 'master']);

    gitSync(root, ['clone', bare, committerClone]);
    if (incomingFile) {
      writeFileSync(path.join(committerClone, incomingFile), incomingText);
      gitSync(committerClone, ['add', '-f', incomingFile]);
    }
    writeFileSync(path.join(committerClone, 'version.txt'), 'v2\n');
    gitSync(committerClone, ['add', 'version.txt']);
    gitSync(committerClone, ['commit', '-m', 'second commit']);
    const secondSha = gitSync(committerClone, ['rev-parse', 'HEAD']);
    gitSync(committerClone, ['push', 'origin', 'master']);

    const builds: string[] = [];
    const updater = createHostUpdater({
      repoRoot: mainRepo,
      env: { PATH: process.env.PATH ?? '' },
      run: async (file, args, opts) => {
        if (file === 'git') {
          return runRealGit(args, opts);
        }
        builds.push(file);
        return { ok: true, stdout: 'ok\n', stderr: '' };
      },
    });
    return { mainRepo, otherWorktree, firstSha, secondSha, updater, builds };
  }

  it('updates a real git checkout to detached origin/master while another worktree holds master', async () => {
    const { mainRepo, otherWorktree, firstSha, secondSha, updater } = realUpdate();
    gitSync(mainRepo, ['checkout', '-b', 'wip']);
    gitSync(mainRepo, ['worktree', 'add', otherWorktree, 'master']);
    mkdirSync(path.join(mainRepo, 'node_modules'), { recursive: true });

    updater.start();
    await waitForDone(() => updater.status());

    expect(updater.status()).toMatchObject({
      state: 'done',
      error: null,
      fromSha: firstSha,
      toSha: secondSha,
    });
    expect(gitSync(mainRepo, ['rev-parse', 'HEAD'])).toBe(secondSha);
    expect(gitSync(mainRepo, ['rev-parse', '--abbrev-ref', 'HEAD'])).toBe('HEAD');
    expect(gitSync(otherWorktree, ['rev-parse', '--abbrev-ref', 'HEAD'])).toBe('master');
    expect(gitSync(otherWorktree, ['rev-parse', 'HEAD'])).toBe(firstSha);
  });

  it('backs up staged and unstaged edits and builds the incoming code without touching other files or stashes', async () => {
    const { mainRepo, firstSha, secondSha, updater, builds } = realUpdate();
    const version = path.join(mainRepo, 'version.txt');
    writeFileSync(version, 'earlier work');
    gitSync(mainRepo, ['stash', 'push', '-m', 'owner']);
    const previous = gitSync(mainRepo, ['rev-parse', 'refs/stash']);
    writeFileSync(version, 'staged');
    gitSync(mainRepo, ['add', 'version.txt']);
    writeFileSync(version, 'unstaged');
    writeFileSync(path.join(mainRepo, 'notes'), 'private notes');
    writeFileSync(path.join(mainRepo, '.env'), 'private settings');

    updater.start();
    await waitForDone(updater.status);
    const status = updater.status();
    expect(status).toMatchObject({ state: 'done', fromSha: firstSha, toSha: secondSha });
    expect(parseHostUpdateStatus(status)).toEqual({ success: true, data: status });
    expect(builds.at(-1)).toBe('bash');
    expect(readFileSync(version, 'utf8')).toBe('v2\n');
    expect(readFileSync(path.join(mainRepo, 'notes'), 'utf8')).toBe('private notes');
    expect(readFileSync(path.join(mainRepo, '.env'), 'utf8')).toBe('private settings');
    expect(gitSync(mainRepo, ['stash', 'list', '--format=%H'])).toBe(
      `${status.stashSha}\n${previous}`,
    );
    expect(gitSync(mainRepo, ['stash', 'list', '-1'])).toContain('Fauve update');
    expect(gitSync(mainRepo, ['show', `${status.stashSha}^2:version.txt`])).toBe('staged');
    expect(gitSync(mainRepo, ['show', `${status.stashSha}:version.txt`])).toBe('unstaged');
  });

  it.each(['notes', '.env'])(
    'protects a local %s file that the update would replace',
    async (file) => {
      const { mainRepo, firstSha, updater, builds } = realUpdate(file);
      writeFileSync(path.join(mainRepo, file), 'local');
      writeFileSync(path.join(mainRepo, 'version.txt'), 'local edit');
      updater.start();
      await waitForDone(updater.status);
      expect(updater.status().state).toBe('failed');
      expect(updater.status().stashSha).toBe(gitSync(mainRepo, ['rev-parse', 'refs/stash']));
      expect(gitSync(mainRepo, ['rev-parse', 'HEAD'])).toBe(firstSha);
      expect(readFileSync(path.join(mainRepo, file), 'utf8')).toBe('local');
      expect(builds).toEqual([]);
    },
  );

  it('leaves a merge in progress and its staged resolution alone', async () => {
    const { mainRepo, secondSha, updater, builds } = realUpdate();
    writeFileSync(path.join(mainRepo, '.git', 'MERGE_HEAD'), secondSha + '\n');
    writeFileSync(path.join(mainRepo, 'version.txt'), 'resolution');
    gitSync(mainRepo, ['add', 'version.txt']);
    updater.start();
    await waitForDone(updater.status);
    expect(updater.status().error).toContain('Git operation');
    expect(gitSync(mainRepo, ['show', ':version.txt'])).toBe('resolution');
    expect(gitSync(mainRepo, ['stash', 'list'])).toBe('');
    expect(builds).toEqual([]);
  });

  it.each(['fetch', 'push', 'missing backup', 'still dirty'])(
    'stops before checkout or building on %s failure',
    async (failure) => {
      const calls: string[] = [];
      const run: HostCommandRunner = async (file, args) => {
        calls.push(file === 'git' ? args[0]! : file);
        const ok = !args.includes(failure);
        const stdout =
          args[0] === 'status'
            ? ' M private.txt'
            : args[1] === 'list' && failure !== 'missing backup'
              ? 'a'.repeat(40)
              : '';
        return { ok, stdout, stderr: ok ? '' : 'error: private.txt' };
      };
      const updater = createHostUpdater({ repoRoot: makeRepo(), run });
      updater.start();
      await waitForDone(updater.status);
      expect(updater.status().state).toBe('failed');
      if (failure === 'fetch') expect(calls).not.toContain('stash');
      else {
        expect(updater.status().error).toContain('local changes');
        expect(JSON.stringify(updater.status())).not.toContain('private.txt');
      }
      expect(calls).not.toContain('checkout');
      expect(calls).not.toContain('merge');
      expect(calls).not.toContain('pnpm');
      expect(calls).not.toContain('bash');
    },
  );

  it('reads the version on master without touching the checkout or origin/master', async () => {
    const { mainRepo, firstSha, updater } = realUpdate(
      'package.json',
      '{\n  "version": "9.9.9"\n}',
    );
    expect(updater.masterVersion()).toBeNull();
    await updater.checkMaster();
    expect(updater.masterVersion()).toBe('9.9.9');
    expect(updater.status().state).toBe('idle');
    for (const ref of ['HEAD', 'origin/master']) {
      expect(gitSync(mainRepo, ['rev-parse', ref])).toBe(firstSha);
    }
    gitSync(mainRepo, ['remote', 'set-url', 'origin', path.join(mainRepo, 'missing')]);
    await updater.checkMaster();
    expect(updater.masterVersion()).toBe('9.9.9');
  });

  it('reports a master it cannot read once', async () => {
    const lines: string[] = [];
    const updater = createHostUpdater({
      repoRoot: makeRepo(),
      log: (line) => lines.push(line),
      run: async () => ({ ok: true, stdout: '{ "version": "$(id)" }', stderr: '' }),
    });
    await updater.checkMaster();
    await updater.checkMaster();
    expect(updater.masterVersion()).toBeNull();
    expect(lines).toHaveLength(1);
  });

  it('reports unsupported when not running from a git checkout', () => {
    const empty = mkdtempSync(path.join(tmpdir(), 'fauve-no-repo-'));
    dirs.push(empty);
    const updater = createHostUpdater({ repoRoot: empty });
    expect(updater.status().supported).toBe(false);
    expect(updater.start().kind).toBe('unsupported');
  });
});

describe('GET/POST /v1/host/update', () => {
  it('returns status, guards against foreign origins, and starts update with 202', async () => {
    const repo = makeRepo();
    const store = openBotStore(':memory:');
    const updater = createHostUpdater({
      repoRoot: repo,
      run: async (_file, args) => ({
        ok: true,
        stdout: args[0] === 'show' ? '{ "version": "9.9.9" }' : '',
        stderr: '',
      }),
    });
    const server = createGatewayServer({
      store,
      provider: new EchoModelProvider(),
      hostUpdater: updater,
      corsOrigin: '*',
      ids: () => crypto.randomUUID(),
      clock: () => new Date('2026-12-09T12:00:00.000Z'),
      rateLimitMax: 100,
      rateLimitWindowMs: 10_000,
      bodyLimitBytes: 64 * 1024,
      sandboxRoot: '/tmp/fauve-test-sandbox',
      workspaceRoot: '/tmp/fauve-test-workspace',
      sharedRoot: '/tmp/fauve-test-shared',
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    const port = typeof address === 'object' && address !== null ? address.port : 0;
    const base = `http://127.0.0.1:${port}`;

    try {
      const getRes = await fetch(`${base}/v1/host/update`);
      expect(getRes.status).toBe(200);
      expect(await getRes.json()).toMatchObject({ supported: true, state: 'idle' });
      const health = await fetch(`${base}/health`);
      expect(await health.json()).toMatchObject({ masterVersion: null });
      await updater.checkMaster();
      const later = await fetch(`${base}/health`);
      expect(await later.json()).toMatchObject({ masterVersion: '9.9.9' });

      const foreignRes = await fetch(`${base}/v1/host/update`, {
        method: 'POST',
        headers: { origin: 'https://evil.example' },
      });
      expect(foreignRes.status).toBe(403);

      const postRes = await fetch(`${base}/v1/host/update`, { method: 'POST' });
      expect(postRes.status).toBe(202);
      expect(await postRes.json()).toMatchObject({ supported: true, state: 'fetching' });
    } finally {
      server.close();
      store.close();
    }
  });
});
