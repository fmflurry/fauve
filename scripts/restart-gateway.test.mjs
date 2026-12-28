import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { describe, it } from 'node:test';
import { setTimeout } from 'node:timers';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const scriptPath = join(repoRoot, 'scripts', 'restart-gateway.sh');
const secret = 'gw-token-SHOULD-NOT-LEAK-9f3a';
const nodeDir = dirname(process.execPath);
const systemPath = '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin';

function writeExecutable(path, body) {
  writeFileSync(path, body);
  chmodSync(path, 0o755);
}

const staleSha = '1111111111111111111111111111111111111111';

function git(repo, ...args) {
  return execFileSync(
    'git',
    ['-C', repo, '-c', 'user.name=test', '-c', 'user.email=test@example.invalid', ...args],
    { encoding: 'utf8', env: { PATH: systemPath, HOME: repo, GIT_CONFIG_NOSYSTEM: '1' } },
  ).trim();
}

function makeRepo(root) {
  const repo = join(root, 'repo');
  mkdirSync(join(repo, 'apps/gateway'), { recursive: true });
  writeFileSync(join(repo, 'README.md'), 'fixture\n');
  git(repo, 'init', '-q');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'fixture');
  return repo;
}

function writeDist(repo, sha) {
  mkdirSync(join(repo, 'apps/gateway/dist'), { recursive: true });
  writeFileSync(
    join(repo, 'apps/gateway/dist/build-info.json'),
    `${JSON.stringify({ sha, builtAt: '2026-12-05T10:00:00.000Z' })}\n`,
  );
}

function pnpmStub(pnpmLog, options) {
  const build = options.build ?? 'head';
  return `#!/usr/bin/env bash
printf '%s|%s\\n' "$PWD" "$*" >> ${JSON.stringify(pnpmLog)}
if [[ ${JSON.stringify(build)} == fail ]]; then
  printf 'error TS2322: broken\\n' >&2
  exit 1
fi
if [[ ${JSON.stringify(build)} == head ]]; then
  mkdir -p apps/gateway/dist
  sha=$(git rev-parse HEAD)
  printf '{"sha":"%s"}\\n' "$sha" > apps/gateway/dist/build-info.json
fi
printf 'built\\n'
exit 0
`;
}

function fixture(options = {}) {
  const root = mkdtempSync(join(tmpdir(), 'fauve-restart-'));
  const bin = join(root, 'bin');
  const home = join(root, 'home');
  const scratch = join(root, 'tmp');
  mkdirSync(bin);
  mkdirSync(home, { recursive: true });
  mkdirSync(scratch);
  const repo = makeRepo(root);
  const sha = git(repo, 'rev-parse', 'HEAD');
  if (options.dist !== undefined) {
    writeDist(repo, options.dist === 'head' ? sha : options.dist);
  }
  const pnpmLog = join(root, 'pnpm.log');
  writeFileSync(pnpmLog, '');
  writeExecutable(join(bin, 'pnpm'), pnpmStub(pnpmLog, options));
  const launchLog = join(root, 'launchctl.log');
  const curlLog = join(root, 'curl.log');
  const curlStdin = join(root, 'curl.stdin');
  writeFileSync(launchLog, '');
  writeFileSync(curlLog, '');
  writeFileSync(curlStdin, '');
  writeExecutable(join(bin, 'launchctl'), launchctlStub(launchLog, options));
  const body =
    options.body ??
    JSON.stringify({ ok: true, version: '9.9.9-test', sha: options.runningSha ?? sha });
  writeExecutable(join(bin, 'curl'), curlStub(curlLog, curlStdin, { ...options, body }));
  return {
    root,
    repo,
    sha,
    pnpmLog,
    bin,
    home,
    scratch,
    launchLog,
    curlLog,
    curlStdin,
    log: join(home, '.local/share/fauve/logs/restart.log'),
    lock: join(home, '.local/share/fauve/restart.lock.d'),
  };
}

function launchctlStub(launchLog, options) {
  const oldPid = options.oldPid ?? '111';
  const newPid = options.newPid ?? '222';
  const pause = options.kickstartSleep ?? '0';
  return `#!/usr/bin/env bash
printf '%s\\n' "$*" >> ${JSON.stringify(launchLog)}
if [[ "$1" == submit ]]; then
  printf '%s\\n' 'submit' >&2
  exit 99
fi
if [[ "$1" == print ]]; then
  printf 'pid = %s\\n' ${JSON.stringify(oldPid)}
  exit 0
fi
if [[ "$1" == kickstart ]]; then
  if [[ ${JSON.stringify(pause)} != 0 ]]; then sleep ${JSON.stringify(pause)}; fi
  printf '%s\\n' ${JSON.stringify(newPid)}
  exit 0
fi
exit 0
`;
}

function curlStub(curlLog, curlStdin, options) {
  const httpCode = options.httpCode ?? '200';
  const contentType = options.contentType ?? 'application/json';
  const body = options.body ?? '{"ok":true,"version":"9.9.9-test"}';
  return `#!/usr/bin/env bash
printf '%s\\n' "$*" >> ${JSON.stringify(curlLog)}
output=""
read_header=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --output|-o)
      output="$2"
      shift 2
      ;;
    -H)
      if [[ "$2" == @- ]]; then
        read_header=1
      fi
      shift 2
      ;;
    --url|--max-time|--connect-timeout|--write-out|--proto|--noproxy)
      shift 2
      ;;
    *)
      shift
      ;;
  esac
done
if [[ -n "$output" ]]; then
  printf '%s' ${JSON.stringify(body)} > "$output"
fi
if [[ "$read_header" == 1 ]]; then
  cat > ${JSON.stringify(curlStdin)}
fi
printf '%s\\n%s\\n' ${JSON.stringify(httpCode)} ${JSON.stringify(contentType)}
`;
}

function baseEnv(fix, extra = {}) {
  const env = {
    PATH: `${fix.bin}:${nodeDir}:${systemPath}`,
    HOME: fix.home,
    TMPDIR: fix.scratch,
    FAUVE_RESTART_FOREGROUND: '1',
    FAUVE_RESTART_REPO: fix.repo,
    FAUVE_RESTART_LOG: fix.log,
    FAUVE_RESTART_LOCK_DIR: fix.lock,
    FAUVE_RESTART_HEALTH_DEADLINE: '2',
    FAUVE_RESTART_HEALTH_INTERVAL: '0',
    FAUVE_RESTART_HEALTH_PROBES: '3',
    FAUVE_RESTART_CURL_MAX_TIME: '1',
  };
  for (const [key, value] of Object.entries(extra)) {
    if (value === undefined) {
      delete env[key];
    } else {
      env[key] = value;
    }
  }
  return env;
}

function run(fix, args = ['--delay', '0'], extra = {}) {
  return spawnSync('bash', [scriptPath, ...args], {
    env: baseEnv(fix, extra),
    encoding: 'utf8',
    timeout: 15000,
  });
}

function text(path) {
  return existsSync(path) ? readFileSync(path, 'utf8') : '';
}

function kickstarts(fix) {
  return text(fix.launchLog)
    .split('\n')
    .filter((line) => line.includes('kickstart'));
}

function userId() {
  return execFileSync('id', ['-u'], { encoding: 'utf8' }).trim();
}

function waitUntil(predicate, timeoutMs) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      if (predicate()) {
        resolve();
        return;
      }
      if (Date.now() - started >= timeoutMs) {
        reject(new Error('timed out'));
        return;
      }
      setTimeout(tick, 30);
    };
    tick();
  });
}

function removeTree(path) {
  rmSync(path, { recursive: true, force: true });
}

describe('restart-gateway.sh', () => {
  it('does not hand the restart to launchctl submit or a KeepAlive job', () => {
    const source = readFileSync(scriptPath, 'utf8');
    assert.doesNotMatch(source, /(^|[;&|]\s*)launchctl\s+submit\b/m);
    assert.doesNotMatch(source, /KeepAlive/);
    const fix = fixture();
    const result = run(fix);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(text(fix.launchLog).includes('submit'), false);
    assert.equal(kickstarts(fix).length, 2);
    removeTree(fix.root);
  });

  it('kickstarts the node job and then the gateway job once', () => {
    const fix = fixture();
    const result = run(fix);
    assert.equal(result.status, 0, result.stderr);
    const uid = userId();
    const kicks = kickstarts(fix);
    assert.match(kicks[0], new RegExp(`gui/${uid}/com\\.fauve\\.fauve-node`));
    assert.match(kicks[1], new RegExp(`gui/${uid}/com\\.fauve\\.fauve-gateway`));
    assert.match(text(fix.curlLog), /http:\/\/127\.0\.0\.1:4937\/health/);
    assert.equal(text(fix.curlLog).includes('/api/health'), false);
    const log = text(fix.log);
    assert.match(log, /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z/);
    assert.match(log, new RegExp(` sha=${fix.sha} event=health result=up `));
    assert.match(log, new RegExp(`running=${fix.sha}`));
    assert.match(log, /old=111/);
    assert.match(log, /new=222/);
    assert.match(log, /result=up/);
    assert.match(log, /version=9\.9\.9-test/);
    assert.equal(existsSync(fix.lock), false);
    assert.deepEqual(readdirSync(fix.scratch), []);
    removeTree(fix.root);
  });

  it('restarts only the wizard gateway when it owns the calling process', () => {
    const fix = fixture();
    writeExecutable(join(fix.bin, 'uname'), '#!/bin/sh\necho Darwin\n');
    const result = run(fix, ['--delay', '0'], {
      FAUVE_RESTART_CALLER_PID: '111',
      FAUVE_PORT: '4800',
    });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(kickstarts(fix), [`kickstart -k -p gui/${userId()}/com.fauve.gateway`]);
    assert.match(text(fix.curlLog), /127\.0\.0\.1:4800/);
    removeTree(fix.root);
  });

  it('keeps both legacy jobs when a wrapper started the calling gateway', () => {
    const fix = fixture();
    writeExecutable(join(fix.bin, 'uname'), '#!/bin/sh\necho Darwin\n');
    writeExecutable(join(fix.bin, 'ps'), '#!/bin/sh\necho 111\n');
    const result = run(fix, ['--delay', '0'], { FAUVE_RESTART_CALLER_PID: '333' });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(kickstarts(fix).length, 2);
    assert.match(kickstarts(fix)[1], /fauve-gateway$/);
    removeTree(fix.root);
  });

  it('does not restart a different gateway when launched from Settings', () => {
    const fix = fixture();
    writeExecutable(join(fix.bin, 'uname'), '#!/bin/sh\necho Darwin\n');
    writeExecutable(join(fix.bin, 'ps'), '#!/bin/sh\necho 1\n');
    const result = run(fix, ['--delay', '0'], { FAUVE_RESTART_CALLER_PID: '999' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /service_not_found/);
    assert.deepEqual(kickstarts(fix), []);
    removeTree(fix.root);
  });

  it('queues the wizard unit restart on Linux only for its own gateway', () => {
    const fix = fixture();
    writeExecutable(join(fix.bin, 'uname'), '#!/bin/sh\necho Linux\n');
    writeExecutable(
      join(fix.bin, 'systemctl'),
      `#!/bin/sh
echo "$*" >> "${fix.launchLog}"
echo 111
`,
    );
    const result = run(fix, ['--delay', '0'], { FAUVE_RESTART_CALLER_PID: '111' });
    assert.equal(result.status, 0, result.stderr);
    assert.match(text(fix.launchLog), /--user --no-block restart fauve-gateway.service/);
    assert.deepEqual(kickstarts(fix), []);
    removeTree(fix.root);
  });

  it('uses labels from the environment', () => {
    const fix = fixture();
    const result = run(fix, ['--delay', '0'], {
      FAUVE_RESTART_NODE_LABEL: 'test.node',
      FAUVE_RESTART_GATEWAY_LABEL: 'test.gateway',
      FAUVE_GATEWAY_PORT: '9099',
    });
    assert.equal(result.status, 0, result.stderr);
    const kicks = kickstarts(fix);
    assert.match(kicks[0], /gui\/\d+\/test\.node$/);
    assert.match(kicks[1], /gui\/\d+\/test\.gateway$/);
    assert.match(text(fix.curlLog), /http:\/\/127\.0\.0\.1:9099\/health/);
    removeTree(fix.root);
  });

  it('treats an HTML body on /health as down', () => {
    const fix = fixture({
      httpCode: '200',
      contentType: 'text/html; charset=utf-8',
      body: '<!DOCTYPE html><html><body>index</body></html>',
    });
    const result = run(fix);
    assert.notEqual(result.status, 0);
    assert.match(text(fix.log), /result=down/);
    assert.equal(text(fix.log).includes('result=up'), false);
    removeTree(fix.root);
  });

  it('rejects HTML that merely contains a healthy-looking JSON snippet', () => {
    const fix = fixture({
      httpCode: '200',
      contentType: 'text/html',
      body: '<!DOCTYPE html><html><script>{"ok":true,"version":"9.9.9-test"}</script></html>',
    });
    const result = run(fix);
    assert.notEqual(result.status, 0);
    assert.match(text(fix.log), /result=down/);
    removeTree(fix.root);
  });

  it('reports gateway JSON on 401 as stale: up, but its sha cannot be read', () => {
    const fix = fixture({
      httpCode: '401',
      contentType: 'application/json; charset=utf-8',
      body: '{"error":{"code":"unauthorized","message":"A gateway token is required off loopback"}}',
    });
    const result = run(fix);
    assert.equal(result.status, 1);
    assert.match(text(fix.log), /event=health result=stale reason=no_sha running=none/);
    assert.equal(text(fix.log).includes('result=up'), false);
    removeTree(fix.root);
  });

  it('accepts 200 JSON ok:true when no token is set', () => {
    const fix = fixture();
    const result = run(fix);
    assert.equal(result.status, 0, result.stderr);
    assert.match(text(fix.log), /result=up/);
    assert.match(text(fix.log), /version=9\.9\.9-test/);
    removeTree(fix.root);
  });

  it('requires 200 JSON ok:true when a token is set and never prints the token', () => {
    const fix = fixture();
    const result = run(fix, ['--delay', '0'], { FAUVE_GATEWAY_TOKEN: secret });
    assert.equal(result.status, 0, result.stderr);
    assert.match(text(fix.log), /result=up/);
    assert.match(text(fix.log), /version=9\.9\.9-test/);
    const visible = `${result.stdout}${result.stderr}${text(fix.log)}${text(fix.launchLog)}${text(fix.curlLog)}`;
    assert.equal(visible.includes(secret), false);
    assert.match(text(fix.curlStdin), new RegExp(secret));
    assert.equal(text(fix.curlLog).includes('@-'), true);
    assert.match(text(fix.curlLog), /^-q --noproxy \* --proto =http --max-redirs 0 /m);
    removeTree(fix.root);
  });

  it('does not pass the token to commands it runs during the restart', () => {
    const fix = fixture();
    const envLog = join(fix.root, 'child.env');
    writeFileSync(envLog, '');
    writeExecutable(
      join(fix.bin, 'sleep'),
      `#!/usr/bin/env bash
if [[ -n "\${FAUVE_GATEWAY_TOKEN:-}" ]]; then
  printf 'present\\n' >> ${JSON.stringify(envLog)}
else
  printf 'absent\\n' >> ${JSON.stringify(envLog)}
fi
exit 0
`,
    );
    const result = run(fix, ['--delay', '1'], { FAUVE_GATEWAY_TOKEN: secret });
    assert.equal(result.status, 0, result.stderr);
    const seen = text(envLog);
    assert.match(seen, /absent/);
    assert.equal(seen.includes('present'), false);
    assert.equal(`${result.stdout}${result.stderr}${text(fix.log)}`.includes(secret), false);
    removeTree(fix.root);
  });

  it('does not treat 401 as up when a token is set', () => {
    const fix = fixture({
      httpCode: '401',
      body: '{"error":{"code":"unauthorized","message":"no"}}',
    });
    const result = run(fix, ['--delay', '0'], { FAUVE_GATEWAY_TOKEN: secret });
    assert.notEqual(result.status, 0);
    assert.match(text(fix.log), /result=down/);
    assert.equal(`${result.stdout}${result.stderr}${text(fix.log)}`.includes(secret), false);
    removeTree(fix.root);
  });

  it('rejects JSON that is not ok:true when a token is set', () => {
    const fix = fixture({ body: '{"ok":false,"version":"9.9.9-test"}' });
    const result = run(fix, ['--delay', '0'], { FAUVE_GATEWAY_TOKEN: secret });
    assert.notEqual(result.status, 0);
    assert.match(text(fix.log), /result=down/);
    removeTree(fix.root);
  });

  it('fails when the gateway pid does not change', () => {
    const fix = fixture({ oldPid: '111', newPid: '111' });
    const result = run(fix);
    assert.notEqual(result.status, 0);
    assert.match(text(fix.log), /result=down/);
    assert.equal(text(fix.curlLog), '');
    removeTree(fix.root);
  });

  it('prints the plan and does not call launchctl or curl', () => {
    const fix = fixture();
    const result = run(fix, ['--dry-run'], {
      FAUVE_RESTART_FOREGROUND: undefined,
      FAUVE_GATEWAY_TOKEN: secret,
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /delay=20/);
    assert.match(result.stdout, new RegExp(`build @fauve/gateway at ${fix.sha}`));
    assert.match(result.stdout, new RegExp(`until sha=${fix.sha}`));
    assert.equal(text(fix.pnpmLog), '');
    assert.match(result.stdout, /com\.fauve\.fauve-node/);
    assert.match(result.stdout, /com\.fauve\.fauve-gateway/);
    assert.match(result.stdout, /\/health/);
    assert.match(result.stdout, /no launchctl submit/);
    assert.equal(result.stdout.includes(secret), false);
    assert.equal(result.stderr.includes(secret), false);
    assert.equal(text(fix.launchLog), '');
    assert.equal(text(fix.curlLog), '');
    assert.equal(text(fix.log).includes(secret), false);
    removeTree(fix.root);
  });

  it('waits for the requested delay before kickstart', () => {
    const fix = fixture();
    const started = Date.now();
    const result = run(fix, ['--delay', '1']);
    assert.equal(result.status, 0, result.stderr);
    assert.ok(Date.now() - started >= 900);
    removeTree(fix.root);
  });

  it('skips kickstart when another restart holds the lock', () => {
    const fix = fixture();
    const sleeper = spawn('sleep', ['60'], { stdio: 'ignore' });
    mkdirSync(fix.lock, { recursive: true });
    writeFileSync(join(fix.lock, 'pid'), `${sleeper.pid}\n`);
    const result = run(fix);
    sleeper.kill('SIGKILL');
    assert.equal(result.status, 0, result.stderr);
    assert.equal(text(fix.launchLog), '');
    assert.match(text(fix.log), /lock=held/);
    assert.equal(existsSync(fix.lock), true);
    removeTree(fix.root);
  });

  it('replaces a lock whose pid is gone', async () => {
    const fix = fixture();
    const sleeper = spawn('sleep', ['60'], { stdio: 'ignore' });
    const pid = sleeper.pid;
    const exited = new Promise((resolve) => {
      sleeper.once('exit', resolve);
    });
    sleeper.kill('SIGKILL');
    await exited;
    mkdirSync(fix.lock, { recursive: true });
    writeFileSync(join(fix.lock, 'pid'), `${pid}\n`);
    const result = run(fix);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(kickstarts(fix).length, 2);
    assert.equal(existsSync(fix.lock), false);
    removeTree(fix.root);
  });

  it('runs one detached restart and does not relaunch', async () => {
    const fix = fixture();
    const result = run(fix, ['--delay', '0'], { FAUVE_RESTART_FOREGROUND: undefined });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /scheduled/);
    await waitUntil(() => text(fix.log).includes('result=up'), 5000);
    assert.equal(text(fix.launchLog).includes('submit'), false);
    assert.equal(kickstarts(fix).length, 2);
    await waitUntil(() => !existsSync(fix.lock), 5000);
    const after = kickstarts(fix).length;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 400);
    assert.equal(kickstarts(fix).length, after);
    assert.equal(text(fix.log).includes(secret), false);
    removeTree(fix.root);
  });

  it('does not stack a second kickstart while the first restart is in progress', async () => {
    const fix = fixture({ kickstartSleep: '1' });
    const first = spawn('bash', [scriptPath, '--delay', '0'], {
      env: baseEnv(fix),
      stdio: 'ignore',
    });
    await waitUntil(() => existsSync(fix.lock), 5000);
    const second = run(fix);
    assert.equal(second.status, 0, second.stderr);
    assert.match(text(fix.log), /lock=held/);
    await waitUntil(() => first.exitCode !== null, 8000);
    assert.equal(first.exitCode, 0);
    assert.equal(kickstarts(fix).length, 2);
    removeTree(fix.root);
  });

  it('refuses an unknown argument without calling launchctl', () => {
    const fix = fixture();
    const result = run(fix, ['--submit'], { FAUVE_GATEWAY_TOKEN: secret });
    assert.equal(result.status, 2);
    assert.match(result.stderr, /unknown argument/);
    assert.equal(text(fix.launchLog), '');
    assert.equal(`${result.stdout}${result.stderr}`.includes(secret), false);
    removeTree(fix.root);
  });

  it('survives a clean environment where SCRIPT is unset', () => {
    const fix = fixture();
    const assignments = Object.entries(baseEnv(fix)).map(([key, value]) => `${key}=${value}`);
    const result = spawnSync(
      'env',
      ['-i', ...assignments, 'bash', '--noprofile', '--norc', scriptPath, '--delay', '0'],
      { encoding: 'utf8', timeout: 15000 },
    );
    assert.equal(result.status, 0, result.stderr);
    assert.equal(kickstarts(fix).length, 2);
    assert.match(text(fix.log), /result=up/);
    removeTree(fix.root);
  });

  it('builds the gateway from the checkout before it restarts', () => {
    const fix = fixture();
    const result = run(fix);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(text(fix.pnpmLog), `${fix.repo}|--filter @fauve/gateway build\n`);
    assert.match(result.stdout, new RegExp(`gateway is up on ${fix.sha}`));
    removeTree(fix.root);
  });

  it('refuses to restart when the build leaves a dist older than HEAD', () => {
    const fix = fixture({ build: 'noop', dist: staleSha });
    const result = run(fix);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /refusing to restart: dist_older_than_head/);
    assert.equal(text(fix.launchLog), '');
    assert.equal(text(fix.curlLog), '');
    assert.match(
      text(fix.log),
      new RegExp(
        ` sha=${fix.sha} event=build result=stale reason=dist_older_than_head dist=${staleSha}`,
      ),
    );
    removeTree(fix.root);
  });

  it('refuses a stale dist with --no-build, before it detaches', () => {
    const fix = fixture({ dist: staleSha });
    const result = run(fix, ['--no-build', '--delay', '0'], {
      FAUVE_RESTART_FOREGROUND: undefined,
    });
    assert.equal(result.status, 1);
    assert.equal(result.stdout.includes('scheduled'), false);
    assert.equal(text(fix.pnpmLog), '');
    assert.equal(text(fix.launchLog), '');
    assert.match(text(fix.log), /event=build result=stale reason=dist_older_than_head/);
    assert.equal(text(fix.log).includes('event=scheduled'), false);
    removeTree(fix.root);
  });

  it('refuses when there is no dist at all', () => {
    const fix = fixture({ build: 'noop' });
    const result = run(fix);
    assert.equal(result.status, 1);
    assert.equal(text(fix.launchLog), '');
    assert.match(text(fix.log), /reason=dist_older_than_head dist=none/);
    removeTree(fix.root);
  });

  it('restarts with --no-build when dist already names HEAD', () => {
    const fix = fixture({ dist: 'head' });
    const result = run(fix, ['--no-build', '--delay', '0']);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(text(fix.pnpmLog), '');
    assert.equal(kickstarts(fix).length, 2);
    assert.match(text(fix.log), /event=health result=up/);
    removeTree(fix.root);
  });

  it('refuses to restart when the build fails', () => {
    const fix = fixture({ build: 'fail', dist: staleSha });
    const result = run(fix);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /error TS2322/);
    assert.equal(text(fix.launchLog), '');
    assert.match(text(fix.log), /event=build result=down reason=build_failed/);
    removeTree(fix.root);
  });

  it('logs stale and exits 1 when the restarted gateway runs another sha', () => {
    const fix = fixture({ runningSha: staleSha });
    const result = run(fix);
    assert.equal(result.status, 1);
    assert.equal(kickstarts(fix).length, 2);
    assert.match(
      text(fix.log),
      new RegExp(
        ` sha=${fix.sha} event=health result=stale reason=sha_mismatch running=${staleSha}`,
      ),
    );
    assert.equal(text(fix.log).includes('result=up'), false);
    removeTree(fix.root);
  });

  it('logs stale when /health does not report a sha', () => {
    const fix = fixture({ body: '{"ok":true,"version":"9.9.9-test"}' });
    const result = run(fix);
    assert.equal(result.status, 1);
    assert.match(text(fix.log), /result=stale reason=no_sha running=none/);
    removeTree(fix.root);
  });

  it('the detached child checks the sha its parent built', async () => {
    const fix = fixture();
    const result = run(fix, ['--delay', '0'], { FAUVE_RESTART_FOREGROUND: undefined });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, new RegExp(`must come up on ${fix.sha}`));
    await waitUntil(() => text(fix.log).includes('event=health'), 5000);
    assert.match(
      text(fix.log),
      new RegExp(` sha=${fix.sha} event=health result=up .*running=${fix.sha}`),
    );
    removeTree(fix.root);
  });

  it('--status exits 0 only when the last restart came up on HEAD', () => {
    const fix = fixture();
    const none = run(fix, ['--status']);
    assert.equal(none.status, 1);
    assert.match(none.stdout, /no restart recorded/);
    assert.equal(run(fix).status, 0);
    const up = run(fix, ['--status']);
    assert.equal(up.status, 0, up.stdout);
    assert.match(up.stdout, new RegExp(`up on HEAD ${fix.sha}`));
    writeFileSync(join(fix.repo, 'next.txt'), 'next\n');
    git(fix.repo, 'add', '.');
    git(fix.repo, 'commit', '-q', '-m', 'next');
    const behind = run(fix, ['--status']);
    assert.equal(behind.status, 1);
    assert.match(behind.stdout, /up, but not on HEAD/);
    assert.equal(text(fix.launchLog).split('\n').filter(Boolean).length > 0, true);
    removeTree(fix.root);
  });

  it('--status reports a pending restart with exit 3', () => {
    const fix = fixture();
    mkdirSync(dirname(fix.log), { recursive: true });
    writeFileSync(
      fix.log,
      `2026-12-05T10:00:00Z sha=${fix.sha} event=scheduled delay=20 child=42\n`,
    );
    const result = run(fix, ['--status']);
    assert.equal(result.status, 3);
    assert.match(result.stdout, /pending/);
    removeTree(fix.root);
  });
});

describe('watch-gateway.sh', () => {
  function watchdog(t, options = {}) {
    const fix = fixture(options);
    t.after(() => removeTree(fix.root));
    writeExecutable(join(fix.bin, 'sleep'), '#!/bin/sh\necho "$1" >> "$HOME/sleeps"\n');
    const check = (env = {}) =>
      spawnSync('bash', [join(repoRoot, 'scripts/watch-gateway.sh')], {
        env: baseEnv(fix, env),
        encoding: 'utf8',
        timeout: 10000,
      });
    return { ...fix, check, recovery: join(fix.home, '.local/share/fauve/logs/watchdog.log') };
  }

  it('accepts a healthy build and a protected gateway without checking out or building HEAD', (t) => {
    for (const options of [
      { runningSha: 'a'.repeat(40) },
      { httpCode: 401, body: '{"error":{}}' },
    ]) {
      const fix = watchdog(t, options);
      const result = fix.check({ FAUVE_GATEWAY_TOKEN: secret });
      assert.equal(result.status, 0, result.stderr);
      assert.match(text(fix.curlLog), /127\.0\.0\.1:4937\/health/);
      assert.equal(text(fix.curlStdin), '');
      assert.deepEqual(kickstarts(fix), []);
      assert.equal(text(fix.pnpmLog), '');
      assert.equal(text(fix.recovery), '');
    }
  });

  it('starts a crashed legacy service once and verifies recovery independently of git', (t) => {
    const fix = watchdog(t, { oldPid: '' });
    writeExecutable(
      join(fix.bin, 'curl'),
      `#!/bin/bash
if ! grep -q kickstart "${fix.launchLog}"; then exit 7; fi
${curlStub(fix.curlLog, fix.curlStdin, {})}`,
    );
    const result = fix.check({ FAUVE_GATEWAY_PORT: '4800' });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(kickstarts(fix), [`kickstart -k -p gui/${userId()}/com.fauve.fauve-gateway`]);
    assert.match(text(fix.curlLog), /127\.0\.0\.1:4800\/health/);
    assert.equal(text(join(fix.home, 'sleeps')), '15\n15\n');
    assert.match(text(fix.recovery), /old=none/);
    assert.match(text(fix.recovery), /result=up new=222/);
    assert.equal(text(fix.log), '');
    assert.equal(text(fix.pnpmLog), '');
    assert.equal(existsSync(fix.lock), false);
  });

  it('backs off after failed recovery and retries when the cooldown expires', (t) => {
    const fix = watchdog(t, { body: '<html>web app</html>' });
    const env = { FAUVE_RESTART_GATEWAY_LABEL: 'com.fauve.gateway' };
    assert.equal(fix.check(env).status, 1);
    assert.match(text(fix.recovery), /result=down reason=health/);
    assert.equal(fix.check(env).status, 0);
    assert.deepEqual(kickstarts(fix), [`kickstart -k -p gui/${userId()}/com.fauve.gateway`]);
    const stamp = join(fix.home, '.local/share/fauve/com.fauve.gateway.recovery');
    utimesSync(stamp, 1, 1);
    assert.equal(fix.check(env).status, 1);
    assert.equal(kickstarts(fix).length, 2);
  });

  it('leaves a transient outage, an unloaded job, a new pid, and a deployment alone', (t) => {
    for (const scenario of ['transient', 'unloaded', 'changed', 'deploy']) {
      const fix = watchdog(t, { httpCode: 503 });
      if (scenario === 'transient') {
        writeExecutable(
          join(fix.bin, 'curl'),
          `#!/bin/bash
if [[ ! -f "$HOME/sleeps" ]]; then exit 28; fi
${curlStub(fix.curlLog, fix.curlStdin, {})}`,
        );
      } else if (scenario === 'unloaded') {
        writeExecutable(join(fix.bin, 'launchctl'), '#!/bin/sh\nexit 1\n');
      } else if (scenario === 'changed') {
        writeExecutable(
          join(fix.bin, 'launchctl'),
          `#!/bin/bash
echo "$*" >> "${fix.launchLog}"
if [[ -f "$HOME/sleeps" ]]; then echo "pid = 222"; else echo "pid = 111"; fi`,
        );
      } else {
        mkdirSync(fix.lock, { recursive: true });
        writeFileSync(join(fix.lock, 'pid'), String(process.pid));
      }
      const result = fix.check();
      assert.equal(result.status, 0, scenario + result.stderr);
      assert.deepEqual(kickstarts(fix), [], scenario);
      assert.equal(existsSync(fix.lock), scenario === 'deploy');
    }
  });
});
