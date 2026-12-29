#!/usr/bin/env node
// Maintainer-only publisher. No checkout of an open PR, GitHub runner or incoming connection.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const repo = process.env.FAUVE_RELEASE_REPO;

export function needsRelease(version, latest) {
  const pattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
  if (!pattern.test(version) || !latest.startsWith('v') || !pattern.test(latest.slice(1))) {
    throw new Error('Expected a stable version and a vX.Y.Z release');
  }
  return version.localeCompare(latest.slice(1), 'en', { numeric: true }) > 0;
}

export function releaseFiles(version) {
  return [
    'latest.json',
    'SHA256SUMS.txt',
    ...['aarch64', 'x64'].map((arch) => `Fauve_${version}_${arch}.dmg`),
    ...['aarch64', 'x86_64'].flatMap((arch) => [
      `Fauve-${arch}.app.tar.gz`,
      `Fauve-${arch}.app.tar.gz.sig`,
    ]),
  ];
}

function output(command, args, cwd) {
  return execFileSync(command, args, { cwd, encoding: 'utf8' }).trim();
}

function candidate() {
  const sha = output('gh', ['api', `repos/${repo}/commits/master`, '--jq', '.sha']);
  const manifest = output('gh', [
    'api',
    `repos/${repo}/contents/package.json?ref=${sha}`,
    '-H',
    'Accept: application/vnd.github.raw+json',
  ]);
  const { version } = JSON.parse(manifest);
  const latest = output('gh', ['api', `repos/${repo}/releases/latest`, '--jq', '.tag_name']);
  const pending = needsRelease(version, latest);
  process.stdout.write(
    `master ${sha} v${version}, latest ${latest}, ${pending ? 'update available' : 'nothing to publish'}\n`,
  );
  return pending ? { sha, version } : null;
}

export function agentConfig(home, node, path, settings = {}) {
  const log = join(home, 'Library/Logs/fauve-publisher.log');
  return {
    Label: 'app.fauve.publisher',
    ProgramArguments: [
      node,
      join(home, 'Library/Application Support/Fauve Publisher/publish-macos.mjs'),
      '--publish',
    ],
    StartInterval: 900,
    RunAtLoad: true,
    ProcessType: 'Background',
    EnvironmentVariables: {
      PATH: path,
      GH_PROMPT_DISABLED: '1',
      GIT_TERMINAL_PROMPT: '0',
      // Keep secrets out of the plist, including when installing via SSH.
      ...Object.fromEntries(
        ['FAUVE_RELEASE_REPO', 'GH_CONFIG_DIR', 'APPLE_SIGNING_IDENTITY', 'CARGO_BUILD_JOBS']
          .filter((name) => settings[name])
          .map((name) => [name, settings[name]]),
      ),
    },
    StandardOutPath: log,
    StandardErrorPath: log,
  };
}

function installAgent() {
  const config = agentConfig(homedir(), process.execPath, process.env.PATH, process.env);
  const domain = 'gui/' + process.getuid();
  const plist = join(homedir(), 'Library/LaunchAgents', config.Label + '.plist');
  const program = config.ProgramArguments[1];
  if (!statSync(join(homedir(), '.tauri/fauve-updater.key')).isFile())
    throw new Error('Signing key required');
  for (const dir of [
    'Library/LaunchAgents',
    'Library/Application Support/Fauve Publisher',
    'Library/Logs',
  ]) {
    mkdirSync(join(homedir(), dir), { recursive: true });
  }
  copyFileSync(fileURLToPath(import.meta.url), program);
  execFileSync('plutil', ['-convert', 'xml1', '-o', plist, '-'], { input: JSON.stringify(config) });
  execFileSync('launchctl', ['bootstrap', domain, plist]);
}

function publish({ sha, version }) {
  const cache = join(homedir(), 'Library/Caches/fauve-publisher');
  const key = process.env.TAURI_SIGNING_PRIVATE_KEY || join(homedir(), '.tauri/fauve-updater.key');
  if (!statSync(key).isFile()) throw new Error('Expected a key file');
  mkdirSync(cache, { recursive: true });
  const dir = mkdtempSync(join(tmpdir(), 'fauve-release-'));
  const checkout = join(dir, 'source');
  const out = join(dir, 'assets');
  const tag = `v${version}`;
  const env = {
    ...process.env,
    CI: 'true',
    CARGO_PROFILE_DEV_DEBUG: '0',
    CARGO_INCREMENTAL: '0',
    CARGO_TARGET_DIR: join(cache, 'target'),
    FAUVE_NODE_CACHE: cache,
  };
  const run = (cmd, args, extra) =>
    execFileSync(cmd, args, {
      cwd: checkout,
      stdio: 'inherit',
      env: { ...env, ...extra },
    });
  try {
    execFileSync(
      'gh',
      [
        'repo',
        'clone',
        repo,
        checkout,
        '--',
        '--single-branch',
        '--branch',
        'master',
        '--filter=blob:none',
        '--no-checkout',
      ],
      { stdio: 'inherit' },
    );
    const git = (...args) => output('git', args, checkout);
    // The version workflow may have tagged a previous commit with the same version.
    const existing = git('ls-remote', '--tags', 'origin', 'refs/tags/' + tag);
    if (existing) {
      run('git', ['fetch', 'origin', 'refs/tags/' + tag]);
      const tagged = git('rev-parse', 'FETCH_HEAD^{commit}');
      git('merge-base', '--is-ancestor', tagged, sha);
      sha = tagged;
    }
    run('git', ['checkout', '--detach', sha]);
    if (output(process.execPath, ['scripts/version.mjs', 'current'], checkout) !== version) {
      throw new Error('Release version does not match the selected commit');
    }
    run('pnpm', ['install', '--frozen-lockfile']);
    run('pnpm', ['--filter', '@fauve/desktop', 'test']);
    run('pnpm', ['--filter', '@fauve/desktop', 'build']);
    run('cargo', [
      'test',
      '--locked',
      '--manifest-path',
      'apps/desktop/src-tauri/Cargo.toml',
      '--lib',
    ]);
    run('bash', ['scripts/build-macos-updates.sh', out], {
      TAURI_SIGNING_PRIVATE_KEY: key,
      TAURI_SIGNING_PRIVATE_KEY_PASSWORD: process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD ?? '',
    });
    const files = releaseFiles(version).map((name) => join(out, name));
    if (
      files.some((file) => !statSync(file).size) ||
      JSON.parse(readFileSync(files[0])).version !== version
    ) {
      throw new Error('Incomplete release');
    }
    // Never let a slower build roll the public feed back after another release.
    if (candidate()?.version !== version) return;
    if (existing !== git('ls-remote', '--tags', 'origin', 'refs/tags/' + tag)) {
      throw new Error('Tag changed while building. Retry on the next check.');
    }
    run('gh', [
      'release',
      'create',
      tag,
      '--repo',
      repo,
      '--target',
      sha,
      '--title',
      'Fauve ' + tag,
      '--notes',
      `[What's new in Fauve ${version}](https://github.com/${repo}/blob/${sha}/CHANGELOG.md)`,
      '--generate-notes',
      '--latest',
      ...files,
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const mode = process.argv[2] ?? '--check';
  if (!['--check', '--publish', '--install'].includes(mode))
    throw new Error('Use --check, --publish or --install');
  if (!repo || !/^[a-z0-9_-]+\/[a-z0-9_.-]+$/i.test(repo))
    throw new Error('Set FAUVE_RELEASE_REPO to the target owner and repository.');
  const next = candidate();
  if (mode === '--install') installAgent();
  if (next && mode === '--publish') publish(next);
}
