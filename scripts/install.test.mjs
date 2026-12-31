/* global fetch */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir, userInfo } from 'node:os';
import { dirname, resolve } from 'node:path';
import process from 'node:process';
import { describe, it } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import {
  atLeast,
  autoUpdates,
  checkPrerequisites,
  defaultPort,
  detectPhoneUrl,
  gatewayHealth,
  launchdPlist,
  normalizePhoneUrl,
  pairingRequest,
  parseArgs,
  requestPairingCode,
  setupPreferredName,
  serviceEnv,
  systemdUnit,
  tailnetName,
  urlFromTailscaleServe,
  waitForGateway,
  watchdogPlist,
  windowsLauncher,
  windowsServiceConfig,
  windowsTaskName,
  windowsTaskXml,
} from './install-lib.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

describe('parseArgs', () => {
  it('asks for everything when no option is given', () => {
    const parsed = parseArgs([], {});
    assert.equal(parsed.ok, true);
    assert.deepEqual(parsed.options, {
      mode: null,
      cli: false,
      pairOnly: false,
      watchdogOnly: false,
      yes: false,
      dir: null,
      port: defaultPort,
      phoneUrl: null,
      service: true,
      pair: true,
      autoUpdate: null,
      dryRun: false,
      help: false,
    });
  });

  it('reads the non-interactive flags an agent passes', () => {
    const parsed = parseArgs(['--with-client', '-y', '--dir', '/opt/fauve', '--port=4800'], {});
    assert.equal(parsed.ok, true);
    assert.equal(parsed.options.mode, 'both');
    assert.equal(parsed.options.yes, true);
    assert.equal(parsed.options.dir, '/opt/fauve');
    assert.equal(parsed.options.port, 4800);
  });

  it('reads --gateway-only, --pair, --no-service, --no-pair, --dry-run and --help', () => {
    assert.equal(parseArgs(['--gateway-only'], {}).options.mode, 'server');
    assert.equal(parseArgs(['--client-only'], {}).options.mode, 'client');
    assert.equal(parseArgs(['--cli'], {}).options.cli, true);
    assert.equal(parseArgs(['--pair'], {}).options.pairOnly, true);
    assert.equal(parseArgs(['--watchdog-only'], {}).options.watchdogOnly, true);
    assert.equal(parseArgs(['--no-service'], {}).options.service, false);
    assert.equal(parseArgs(['--no-pair'], {}).options.pair, false);
    assert.equal(parseArgs(['--auto-update'], {}).options.autoUpdate, true);
    assert.equal(parseArgs(['--no-auto-update'], {}).options.autoUpdate, false);
    assert.equal(parseArgs(['--dry-run'], {}).options.dryRun, true);
    assert.equal(parseArgs(['-h'], {}).options.help, true);
  });

  it('normalizes --phone-url and takes the port from FAUVE_PORT', () => {
    const parsed = parseArgs(['--phone-url', 'mini.tail1234.ts.net/'], { FAUVE_PORT: '4800' });
    assert.equal(parsed.options.phoneUrl, 'https://mini.tail1234.ts.net');
    assert.equal(parsed.options.port, 4800);
    assert.equal(parseArgs(['--port', '4801'], { FAUVE_PORT: '4800' }).options.port, 4801);
  });

  it('refuses what it cannot run', () => {
    const refused = [
      [['--gateway-only', '--with-client'], 'pick one'],
      [['--client-only', '--gateway-only'], 'pick one'],
      [['--client-only', '--with-client'], 'pick one'],
      [['--pair', '--client-only'], '--pair pairs a phone only'],
      [['--watchdog-only', '--no-service'], 'existing macOS service'],
      [['--watchdog-only', '--pair'], 'existing macOS service'],
      [['--pair', '--gateway-only'], '--pair pairs a phone only'],
      [['--pair', '--no-pair'], 'cannot go together'],
      [['--auto-update', '--no-service'], 'need the gateway service'],
      [['--auto-update', '--client-only'], 'need the gateway service'],
      [['--no-auto-update', '--pair'], 'need the gateway service'],
      [['--port', '0'], '--port must be'],
      [['--port', '70000'], '--port must be'],
      [['--port', 'abc'], '--port must be'],
      [['--port'], '--port needs a value'],
      [['--dir', '--yes'], '--dir needs a value'],
      [['--dir='], '--dir needs a folder'],
      [['--yes=1'], 'takes no value'],
      [['--phone-url', 'ftp://mini'], '--phone-url'],
      [['--frobnicate'], 'unknown option'],
    ];
    for (const [argv, error] of refused) {
      const parsed = parseArgs(argv, {});
      assert.equal(parsed.ok, false, argv.join(' '));
      assert.match(parsed.error, new RegExp(error.replace(/[-]/g, '\\-')), argv.join(' '));
    }
    assert.equal(parseArgs([], { FAUVE_PORT: 'x' }).ok, false);
  });
});

describe('prerequisites', () => {
  const good = {
    git: 'git version 2.43.0',
    node: 'v22.22.3',
    pnpm: '10.33.4',
    cargo: 'cargo 1.91.0 (ea2d97820 2025-10-10)',
    webkit: '2.44.0',
  };

  it('compares versions', () => {
    assert.equal(atLeast('v22.16.0', '22.16.0'), true);
    assert.equal(atLeast('v22.23.5', '22.16.0'), true);
    assert.equal(atLeast('v24.0.0', '22.16.0'), true);
    assert.equal(atLeast('v22.15.9', '22.16.0'), false);
    assert.equal(atLeast('v20.19.0', '22.16.0'), false);
    assert.equal(atLeast('garbage', '22.16.0'), false);
  });

  it('checks the Node release lines supported by the Angular build', () => {
    for (const [node, ok] of [
      ['v22.22.2', false],
      ['v22.22.3', true],
      ['v23.11.0', false],
      ['v24.14.0', false],
      ['v24.15.0', true],
      ['v25.9.0', false],
      ['v26.0.0', true],
    ]) {
      const results = checkPrerequisites({
        platform: 'darwin',
        mode: 'server',
        versions: { ...good, node },
      });
      assert.equal(results.find((result) => result.name === 'Node.js').ok, ok, node);
    }
  });

  it('needs no Rust for the gateway only', () => {
    const results = checkPrerequisites({
      platform: 'darwin',
      mode: 'server',
      versions: { ...good, cargo: null },
    });
    assert.equal(
      results.every((result) => result.ok),
      true,
    );
    assert.equal(results.find((result) => result.name === 'Rust').skipped, true);
  });

  it('needs Rust and, on Linux, WebKitGTK for the desktop app', () => {
    const results = checkPrerequisites({
      platform: 'linux',
      mode: 'client',
      versions: { ...good, cargo: null, webkit: null },
    });
    const missing = results.filter((result) => !result.ok).map((result) => result.name);
    assert.deepEqual(missing, ['Rust', 'WebKitGTK 4.1']);
    assert.match(results.find((result) => result.name === 'Rust').fix, /rustup\.rs/);
    const mac = checkPrerequisites({ platform: 'darwin', mode: 'client', versions: good });
    assert.equal(
      mac.some((result) => result.name === 'WebKitGTK 4.1'),
      false,
    );
  });

  it('explains each missing or old tool', () => {
    const results = checkPrerequisites({
      platform: 'darwin',
      mode: 'client',
      versions: { git: null, node: 'v20.11.1', pnpm: '9.15.0', cargo: 'cargo 1.80.0' },
    });
    const fixes = Object.fromEntries(results.map((result) => [result.name, result.fix]));
    assert.match(fixes.git, /xcode-select --install/);
    assert.match(fixes['Node.js'], /22\.22\.3/);
    assert.match(fixes.pnpm, /corepack enable/);
    assert.match(fixes.Rust, /rustup update stable/);
    const noPnpm = checkPrerequisites({
      platform: 'linux',
      mode: 'server',
      versions: { ...good, pnpm: null },
    });
    assert.match(noPnpm.find((result) => result.name === 'pnpm').fix, /corepack enable/);
  });
});

describe('the phone address', () => {
  const serve = {
    TCP: { 443: { HTTPS: true } },
    Web: {
      'mini.tail1234.ts.net:443': { Handlers: { '/': { Proxy: 'http://127.0.0.1:4937' } } },
    },
  };

  it('normalizes an address and warns when a phone cannot use it', () => {
    assert.deepEqual(normalizePhoneUrl('https://mini.tail1234.ts.net/'), {
      ok: true,
      url: 'https://mini.tail1234.ts.net',
      warnings: [],
    });
    assert.equal(normalizePhoneUrl('mini.home.arpa:4938').url, 'https://mini.home.arpa:4938');
    assert.equal(normalizePhoneUrl('https://host/fauve/').url, 'https://host/fauve');
    assert.match(normalizePhoneUrl('http://192.168.1.10:4937').warnings[0], /needs HTTPS/);
    assert.match(normalizePhoneUrl('http://127.0.0.1:4937').warnings[0], /this computer only/);
    assert.equal(normalizePhoneUrl('').ok, false);
    assert.equal(normalizePhoneUrl('https://user:pw@host').ok, false);
    assert.equal(normalizePhoneUrl('https://host/?token=x').ok, false);
    assert.equal(normalizePhoneUrl('javascript://alert(1)').ok, false);
  });

  it('reads the tailscale serve address that forwards to the gateway', () => {
    assert.deepEqual(urlFromTailscaleServe(JSON.stringify(serve), 4937), {
      url: 'https://mini.tail1234.ts.net',
      funnel: false,
    });
    assert.equal(urlFromTailscaleServe(serve, 4800), null);
    const other = {
      Web: {
        'mini.tail1234.ts.net:8443': { Handlers: { '/': { Proxy: 'http://localhost:4937' } } },
      },
      AllowFunnel: { 'mini.tail1234.ts.net:8443': true },
    };
    assert.deepEqual(urlFromTailscaleServe(other, 4937), {
      url: 'https://mini.tail1234.ts.net:8443',
      funnel: true,
    });
    const bare = {
      Web: { 'mini.tail1234.ts.net:443': { Handlers: { '/': { Proxy: '4937' } } } },
    };
    assert.equal(urlFromTailscaleServe(bare, 4937).url, 'https://mini.tail1234.ts.net');
    const elsewhere = {
      Web: { 'mini.ts.net:443': { Handlers: { '/': { Proxy: 'http://10.0.0.2:4937' } } } },
    };
    assert.equal(urlFromTailscaleServe(elsewhere, 4937), null);
    assert.equal(urlFromTailscaleServe('{}', 4937), null);
    assert.equal(urlFromTailscaleServe('not json', 4937), null);
  });

  it('reads the tailnet name only when Tailscale runs', () => {
    assert.equal(
      tailnetName({ BackendState: 'Running', Self: { DNSName: 'mini.tail1234.ts.net.' } }),
      'mini.tail1234.ts.net',
    );
    assert.equal(tailnetName({ BackendState: 'NeedsLogin', Self: { DNSName: 'x.' } }), null);
    assert.equal(tailnetName('nope'), null);
  });

  it('picks the given address, then tailscale serve, then the gateway HTTPS', () => {
    const base = {
      port: 4937,
      serveStatus: null,
      tailscaleStatus: null,
      env: {},
      hostname: 'mini',
    };
    assert.deepEqual(detectPhoneUrl({ ...base, given: 'https://given', serveStatus: serve }), {
      url: 'https://given',
      source: 'given',
    });
    assert.deepEqual(detectPhoneUrl({ ...base, given: null, serveStatus: serve }), {
      url: 'https://mini.tail1234.ts.net',
      source: 'tailscale serve',
      funnel: false,
    });
    assert.deepEqual(
      detectPhoneUrl({
        ...base,
        given: null,
        env: { FAUVE_TLS_CERT: '/c.pem', FAUVE_TLS_PORT: '9443' },
      }),
      { url: 'https://mini:9443', source: 'FAUVE_TLS_CERT' },
    );
    assert.equal(
      detectPhoneUrl({
        ...base,
        given: null,
        env: { FAUVE_TLS_CERT: '/c.pem', FAUVE_HOSTNAMES: 'mini.home.arpa,other' },
      }).url,
      'https://mini.home.arpa:4938',
    );
  });

  it('suggests tailscale serve when Tailscale runs without it, and finds nothing otherwise', () => {
    const base = { given: null, port: 4937, serveStatus: '{}', env: {}, hostname: 'mini' };
    assert.deepEqual(
      detectPhoneUrl({
        ...base,
        tailscaleStatus: { BackendState: 'Running', Self: { DNSName: 'mini.tail1234.ts.net.' } },
      }),
      {
        url: null,
        source: null,
        suggestion: { command: 'tailscale serve --bg 4937', url: 'https://mini.tail1234.ts.net' },
      },
    );
    assert.deepEqual(detectPhoneUrl({ ...base, tailscaleStatus: null }), {
      url: null,
      source: null,
    });
  });
});

describe('the background service', () => {
  const service = {
    node: '/opt/homebrew/bin/node',
    repo: '/Users/me/My Fauve',
    path: '/opt/homebrew/bin:/usr/bin',
    port: 4937,
    logFile: '/Users/me/Library/Logs/Fauve/gateway.log',
  };

  it('keeps paths and names from the shell, never a token, and stays on loopback', () => {
    assert.deepEqual(
      serviceEnv({
        path: '/usr/bin',
        port: 4800,
        env: {
          FAUVE_TLS_CERT: '/c.pem',
          FAUVE_GATEWAY_TOKEN: 'secret',
          FAUVE_HOST: '0.0.0.0',
          FAUVE_DATA_DIR: ' ',
        },
      }),
      { PATH: '/usr/bin', FAUVE_TLS_CERT: '/c.pem', FAUVE_HOST: '127.0.0.1', FAUVE_PORT: '4800' },
    );
  });

  it('writes a launchd agent that runs the built gateway', () => {
    const plist = launchdPlist({ ...service, repo: '/Users/me/a&b' });
    assert.match(plist, /<string>com\.fauve\.gateway<\/string>/);
    assert.match(plist, /<string>--experimental-sqlite<\/string>/);
    assert.match(plist, /<string>\/Users\/me\/a&amp;b\/apps\/gateway\/dist\/index\.js<\/string>/);
    assert.match(
      plist,
      /<key>WorkingDirectory<\/key>\n {2}<string>\/Users\/me\/a&amp;b\/apps\/gateway/,
    );
    assert.match(plist, /<key>FAUVE_HOST<\/key>\n {4}<string>127\.0\.0\.1<\/string>/);
    assert.match(plist, /<key>KeepAlive<\/key>\n {2}<true\/>/);
    assert.doesNotMatch(plist, /a&b/);
  });

  it('turns on automatic updates only when the owner accepted them', () => {
    const exported = { FAUVE_GATEWAY_AUTO_UPDATE: 'launchd' };
    const off = launchdPlist({ ...service, env: exported });
    assert.doesNotMatch(off, /AUTO_UPDATE/);
    assert.equal(autoUpdates(off), false);
    assert.equal(autoUpdates(launchdPlist({ ...service, autoUpdate: true })), true);
    assert.doesNotMatch(systemdUnit({ ...service, env: exported }), /AUTO_UPDATE/);
  });

  it('schedules a separate periodic health check without keeping the restart command alive', () => {
    const plist = watchdogPlist({
      repo: '/Users/me/a&b',
      nodeDir: '/opt/homebrew/bin',
      port: 4800,
      gatewayLabel: 'com.fauve.fauve-gateway',
    });
    assert.match(plist, /com\.fauve\.gateway-watchdog/);
    assert.match(plist, /<key>StartInterval<\/key>\s+<integer>15<\/integer>/);
    assert.match(plist, /a&amp;b\/scripts\/watch-gateway\.sh/);
    assert.match(plist, /<string>4800<\/string>/);
    assert.match(plist, /<string>com\.fauve\.fauve-gateway<\/string>/);
    assert.doesNotMatch(plist, /KeepAlive|restart-gateway|TOKEN/);
  });

  it('writes a systemd user unit with every word quoted', () => {
    const unit = systemdUnit({ ...service, path: '/usr/bin:/home/me/100%' });
    assert.match(
      unit,
      /ExecStart="\/opt\/homebrew\/bin\/node" "--experimental-sqlite" "\/Users\/me\/My Fauve\/apps\/gateway\/dist\/index\.js"/,
    );
    assert.match(unit, /^WorkingDirectory=\/Users\/me\/My Fauve\/apps\/gateway$/m);
    assert.match(unit, /Environment="PATH=\/usr\/bin:\/home\/me\/100%%"/);
    assert.match(unit, /Environment="FAUVE_PORT=4937"/);
    assert.match(unit, /WantedBy=default\.target/);
    const odd = systemdUnit({ ...service, repo: '/a"b$HOME%' });
    assert.match(odd, /^WorkingDirectory=\/a"b\$HOME%%\/apps\/gateway$/m);
    assert.match(odd, /"\/a\\"b\$\$HOME%%\/apps\/gateway\/dist\/index\.js"/);
  });

  const profile = "C:\\Users\\Zoé & O'Neil 🐈";

  it('writes a Windows task that needs no administrator and never expires', () => {
    const task = windowsTaskXml({ user: 'S-1-5-21-7', launcher: `${profile}\\gateway.js` });
    assert.ok(task.startsWith('\ufeff<?xml version="1.0" encoding="UTF-16"?>'));
    assert.match(task, /<LogonTrigger>\s+<Enabled>true<\/Enabled>\s+<UserId>S-1-5-21-7<\/UserId>/);
    assert.match(task, /<LogonType>InteractiveToken<\/LogonType>/);
    assert.match(task, /<RunLevel>LeastPrivilege<\/RunLevel>/);
    assert.match(task, /<DisallowStartIfOnBatteries>false</);
    assert.match(task, /<StopIfGoingOnBatteries>false</);
    assert.match(task, /<ExecutionTimeLimit>PT0S</);
    assert.ok(
      task.includes(
        `//B //Nologo //E:JScript &quot;C:\\Users\\Zoé &amp; O'Neil 🐈\\gateway.js&quot;<`,
      ),
    );
    assert.equal(windowsTaskName("Zoé O'Neil"), "Fauve gateway Zoé O'Neil");
  });

  it('writes a hidden Windows launcher that survives any code page', () => {
    const files = {
      node: 'C:\\Program Files\\nodejs\\node.exe',
      runner: `${profile}\\fauve\\scripts\\gateway-service.mjs`,
      config: `${profile}\\.fauve\\service\\gateway.json`,
    };
    const launcher = windowsLauncher(files);
    assert.match(launcher, /^[\n -~]+$/);
    const runs = [];
    class Shell {
      constructor(name) {
        assert.equal(name, 'WScript.Shell');
      }
      Run(...args) {
        runs.push(args);
      }
    }
    new Function('ActiveXObject', launcher)(Shell);
    const command = `"${files.node}" "${files.runner}" "${files.config}"`;
    assert.deepEqual(runs, [[command, 0, true]]);
  });

  it('gives the Windows service the environment of the others, without a token', () => {
    const env = { FAUVE_DATA_DIR: `${profile}\\data`, FAUVE_GATEWAY_TOKEN: 'secret' };
    const options = { repo: profile, path: 'C:\\bin', port: 4800, logFile: 'gateway.log', env };
    assert.deepEqual(JSON.parse(windowsServiceConfig(options)), {
      cwd: `${profile}/apps/gateway`,
      logFile: 'gateway.log',
      env: serviceEnv(options),
    });
    assert.doesNotMatch(windowsServiceConfig(options), /secret/);
  });

  it('starts a crashed gateway again and stops it with the Windows task', async (t) => {
    const home = mkdtempSync(resolve(tmpdir(), "fauve Zoé O'Neil "));
    const file = (name) => resolve(home, name);
    mkdirSync(file('dist'));
    // The test treats each PID as a ready signal, so write the startup log first.
    writeFileSync(
      file('dist/index.js'),
      `console.log('port ' + process.env.FAUVE_PORT);
require('node:fs').appendFileSync('pids', process.pid + '\\n');
setInterval(() => {}, 1000);`,
    );
    const config = { cwd: home, logFile: file('gateway.log'), env: { FAUVE_PORT: '4800' } };
    writeFileSync(file('gateway.json'), JSON.stringify(config));
    // Stands in for wscript.exe.
    const task = spawn(process.execPath, [
      '-e',
      `require('node:child_process').spawn(process.execPath, process.argv.slice(1));
setInterval(() => {}, 1000);`,
      resolve(repoRoot, 'scripts/gateway-service.mjs'),
      file('gateway.json'),
    ]);
    const pids = () =>
      existsSync(file('pids')) ? readFileSync(file('pids'), 'utf8').trim().split('\n') : [];
    const alive = (pid) => {
      try {
        return process.kill(Number(pid), 0);
      } catch {
        return false;
      }
    };
    const until = async (done) => {
      for (let tries = 0; tries < 150 && !done(); tries += 1) {
        await delay(100);
      }
      assert.ok(done());
    };
    t.after(() => {
      task.kill('SIGKILL');
      rmSync(home, { recursive: true, force: true });
    });
    await until(() => pids().length === 1);
    process.kill(Number(pids()[0]), 'SIGKILL');
    await until(() => pids().length === 2);
    assert.match(
      readFileSync(file('gateway.log'), 'utf8'),
      /^port 4800\n\S+ Gateway stopped \(SIGKILL\)\. Next start in 5 s\.\nport 4800\n$/,
    );
    assert.ok(alive(pids()[1]));
    task.kill('SIGKILL');
    await until(() => !alive(pids()[1]));
  });
});

function fakeGateway({
  token = null,
  pairingStatus = 201,
  pairingBody,
  running = () => true,
} = {}) {
  const seen = [];
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, headers: req.headers, body: raw });
      const allowed = token === null || req.headers.authorization === `Bearer ${token}`;
      res.setHeader('Content-Type', 'application/json');
      if (!running()) {
        res.writeHead(503).end('{}');
      } else if (!allowed) {
        res.writeHead(401).end(JSON.stringify({ error: { code: 'unauthorized' } }));
      } else if (req.method === 'GET' && req.url === '/health') {
        res.writeHead(200).end(JSON.stringify({ ok: true, version: '0.112.0' }));
      } else if (req.method === 'POST' && req.url === '/v1/pairing') {
        const body = pairingBody ?? {
          code: 'K7M2QX9P',
          expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
          ...JSON.parse(raw),
        };
        res.writeHead(pairingStatus).end(JSON.stringify(body));
      } else {
        res.writeHead(404).end('{}');
      }
    });
  });
  return new Promise((resolveServer) =>
    server.listen(0, '127.0.0.1', () =>
      resolveServer({ server, port: server.address().port, seen }),
    ),
  );
}

describe('the gateway', () => {
  it('asks for an optional name on a new gateway and preserves an existing one', async () => {
    let settings = { name: 'Studio', preferredName: null };
    const request = async (url, options) => {
      assert.equal(url, 'http://127.0.0.1:4937/v1/settings');
      assert.equal(options.headers.Authorization, 'Bearer test');
      if (options.method === 'PATCH') {
        assert.deepEqual(JSON.parse(options.body), { preferredName: 'Sam' });
        settings = { ...settings, ...JSON.parse(options.body) };
      }
      return { ok: true, json: async () => settings };
    };
    const run = (ask) => setupPreferredName({ fetch: request, port: 4937, token: 'test', ask });
    await run(async () => ' ');
    assert.equal(settings.preferredName, null);
    assert.equal(await run(async () => '  Sam '), true);
    assert.deepEqual(settings, { name: 'Studio', preferredName: 'Sam' });
    await run(() => assert.fail('already named'));
  });

  it('fetches a pairing code with the same request as Settings › Pair a phone', async () => {
    const { server, port, seen } = await fakeGateway();
    try {
      const pairing = await requestPairingCode({ fetch, port });
      assert.equal(pairing.ok, true);
      assert.equal(pairing.code, 'K7M2QX9P');
      assert.deepEqual(JSON.parse(seen[0].body), pairingRequest);
      assert.equal(seen[0].headers.authorization, undefined);
      assert.equal(seen[0].headers['content-type'], 'application/json');
    } finally {
      server.close();
    }
  });

  it('sends FAUVE_GATEWAY_TOKEN as a bearer header when given', async () => {
    const { server, port, seen } = await fakeGateway({ token: 'host-token' });
    try {
      assert.equal((await requestPairingCode({ fetch, port, token: 'host-token' })).ok, true);
      assert.equal(seen[0].headers.authorization, 'Bearer host-token');
      const refused = await requestPairingCode({ fetch, port });
      assert.equal(refused.code, 'unauthorized');
      assert.match(refused.message, /FAUVE_GATEWAY_TOKEN/);
      const wrong = await requestPairingCode({ fetch, port, token: 'nope' });
      assert.match(wrong.message, /refused FAUVE_GATEWAY_TOKEN/);
    } finally {
      server.close();
    }
  });

  it('refuses a reply that is not a pairing code', async () => {
    for (const [pairingStatus, pairingBody, code] of [
      [201, { code: 'lowercase', expiresAt: '2026-12-07T10:00:00.000Z' }, 'invalid_reply'],
      [201, { code: 'K7M2QX9P', expiresAt: 'never' }, 'invalid_reply'],
      [
        400,
        { error: { code: 'invalid_pairing', message: 'Pairing request is invalid' } },
        'refused',
      ],
    ]) {
      const { server, port } = await fakeGateway({ pairingStatus, pairingBody });
      try {
        assert.equal((await requestPairingCode({ fetch, port })).code, code);
      } finally {
        server.close();
      }
    }
  });

  it('says when no gateway answers', async () => {
    const { server, port } = await fakeGateway();
    await new Promise((done) => server.close(done));
    const pairing = await requestPairingCode({ fetch, port, timeoutMs: 1_000 });
    assert.equal(pairing.code, 'gateway_unreachable');
    assert.equal((await gatewayHealth({ fetch, port, timeoutMs: 1_000 })).up, false);
  });

  it('counts a 401 on /health as up, and waits until the deadline', async () => {
    const { server, port } = await fakeGateway({ token: 't' });
    try {
      assert.deepEqual(await gatewayHealth({ fetch, port }), { up: true, version: null });
      assert.deepEqual(await gatewayHealth({ fetch, port, token: 't' }), {
        up: true,
        version: '0.112.0',
      });
    } finally {
      server.close();
    }
    let clock = 0;
    let calls = 0;
    const down = async () => {
      calls += 1;
      throw new TypeError('fetch failed');
    };
    const result = await waitForGateway({
      fetch: down,
      port: 1,
      deadlineMs: 3_000,
      sleep: async (ms) => {
        clock += ms;
      },
      now: () => clock,
    });
    assert.equal(result.up, false);
    assert.equal(calls, 3);
  });
});

function runWizard(args, env = {}) {
  return new Promise((resolveRun) => {
    const child = spawn(process.execPath, [resolve(repoRoot, 'scripts/install.mjs'), ...args], {
      env: { ...process.env, NO_COLOR: '1', FAUVE_GATEWAY_TOKEN: '', ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('close', (code) => resolveRun({ code, stdout, stderr }));
  });
}

describe('the wizard', () => {
  it(
    'only builds the native client and never configures a gateway',
    { skip: process.platform === 'win32' },
    async (t) => {
      const home = mkdtempSync(resolve(tmpdir(), 'fauve-client-'));
      t.after(() => rmSync(home, { recursive: true, force: true }));
      for (const [tool, version] of Object.entries({
        git: '2.45',
        pnpm: '10.33.4',
        cargo: '1.90.0',
        'pkg-config': '2.44',
      })) {
        writeFileSync(resolve(home, tool), '#!/bin/sh\necho ' + version, { mode: 0o755 });
      }
      const result = await runWizard(['--client-only', '--yes', '--dry-run'], {
        HOME: home,
        PATH: home,
      });
      assert.equal(result.code, 0, result.stderr + result.stdout);
      assert.match(result.stdout, /pnpm --filter @fauve\/desktop\.\.\. install/);
      assert.match(result.stdout, /tauri build --config src-tauri\/tauri.client.conf.json/);
      assert.doesNotMatch(
        result.stdout,
        /pnpm build|systemctl|launchctl|Pair a phone|127\.0\.0\.1|watchdog|apps\/gateway/,
      );
    },
  );

  it(
    'installs and verifies the watchdog automatically on install and reinstall',
    {
      skip: process.platform !== 'darwin',
    },
    async (t) => {
      const home = mkdtempSync(resolve(tmpdir(), 'fauve-auto-watchdog-'));
      t.after(() => rmSync(home, { recursive: true, force: true }));
      const { server, port } = await fakeGateway({
        running: () => existsSync(resolve(home, 'com.fauve.gateway')),
      });
      t.after(() => server.close());
      const stub = (name, body) =>
        writeFileSync(resolve(home, name), '#!/bin/sh\n' + body, { mode: 0o755 });
      stub('git', 'echo git version 2.45.0');
      stub('pnpm', 'echo 10.33.4');
      stub('cargo', 'echo cargo 1.90.0');
      stub(
        'launchctl',
        `
job=$(/usr/bin/basename "$2")
case "$1" in
  print) test -f "$HOME/$job" ;;
  bootout) /bin/mv "$HOME/$job" "$HOME/$job.old" ;;
  bootstrap)
    name=$(/usr/bin/basename "$3" .plist)
    if [ "$name" != com.fauve.gateway-watchdog ] || [ -z "$FAIL_MONITOR" ]; then
      /bin/cp "$3" "$HOME/$name"
    fi ;;
  *) exit 1 ;;
esac`,
      );
      const env = { HOME: home, PATH: home, FAUVE_PORT: String(port) };
      const args = ['--yes', '--no-pair'];
      for (const mode of ['--gateway-only', '--with-client']) {
        const run = await runWizard([...args, mode], env);
        assert.equal(run.code, 0, run.stdout + run.stderr);
        const loaded = readFileSync(resolve(home, 'com.fauve.gateway-watchdog'), 'utf8');
        assert.ok(loaded.includes(`<string>${port}</string>`));
        assert.match(loaded, /<string>com\.fauve\.gateway<\/string>/);
      }
      const gateway = resolve(home, 'Library/LaunchAgents/com.fauve.gateway.plist');
      const updates = async (...flags) => {
        const run = await runWizard([...args, '--gateway-only', ...flags], env);
        assert.equal(run.code, 0, run.stdout + run.stderr);
        return autoUpdates(readFileSync(gateway, 'utf8'));
      };
      assert.equal(autoUpdates(readFileSync(gateway, 'utf8')), false);
      assert.equal(await updates('--auto-update'), true);
      assert.equal(await updates(), true, 'a reinstall keeps the choice');
      assert.equal(await updates('--no-auto-update'), false);
      const failed = await runWizard([...args, '--gateway-only'], { ...env, FAIL_MONITOR: '1' });
      assert.equal(failed.code, 1);
      assert.match(failed.stdout, /Automatic recovery failed/);
    },
  );

  it(
    'can add monitoring to the Mac mini without reinstalling its service',
    {
      skip: process.platform !== 'darwin',
    },
    async (t) => {
      const home = mkdtempSync(resolve(tmpdir(), 'fauve-watchdog-'));
      t.after(() => rmSync(home, { recursive: true, force: true }));
      writeFileSync(
        resolve(home, 'launchctl'),
        `#!/bin/sh
echo "$*" >> "$HOME/calls"
case "$1 $2" in
  "print "*/com.fauve.fauve-gateway) echo 'FAUVE_PORT => 4800' ;;
  "print "*/com.fauve.gateway-watchdog) test -f "$HOME/loaded" ;;
  "bootstrap "*) echo ready > "$HOME/loaded" ;;
  *) exit 1 ;;
esac
`,
        { mode: 0o755 },
      );
      const env = { HOME: home, PATH: home, FAUVE_PORT: '4937' };
      const wrongPort = await runWizard(['--watchdog-only'], env);
      assert.equal(wrongPort.code, 1);
      assert.match(wrongPort.stdout, /--port 4800/);
      const installed = await runWizard(['--watchdog-only', '--port', '4800'], env);
      assert.equal(installed.code, 0, installed.stdout + installed.stderr);
      const file = resolve(home, 'Library/LaunchAgents/com.fauve.gateway-watchdog.plist');
      assert.match(readFileSync(file, 'utf8'), /com\.fauve\.fauve-gateway/);
      const changes = readFileSync(resolve(home, 'calls'), 'utf8')
        .trim()
        .split('\n')
        .filter((line) => !line.startsWith('print '));
      assert.deepEqual(changes, [`bootstrap gui/${process.getuid()} ${file}`]);
    },
  );

  it(
    'registers and replaces the Windows task, and says so when Windows refuses it',
    { skip: process.platform === 'win32' },
    async (t) => {
      const home = mkdtempSync(resolve(tmpdir(), "fauve Zoé O'Neil "));
      t.after(() => rmSync(home, { recursive: true, force: true }));
      const file = (name) => resolve(home, name);
      const { server, port } = await fakeGateway({ running: () => existsSync(file('running')) });
      t.after(() => server.close());
      const stub = (name, body) => writeFileSync(file(name), '#!/bin/sh\n' + body, { mode: 0o755 });
      stub('git', 'echo git version 2.45.0');
      stub('pnpm', 'echo 10.33.4');
      stub('whoami', `echo '"pc\\zoe","S-1-5-21-7"'`);
      stub(
        'schtasks',
        `echo "$1" >> "$HOME/calls"
case "$1" in
  /Query) test -f "$HOME/registered" ;;
  /Create)
    if [ -n "$REFUSE" ]; then echo 'Access is denied.' >&2; exit 1; fi
    : > "$HOME/registered" ;;
  /Run)
    if [ -n "$STUCK" ]; then echo 'The task cannot start.' >&2; exit 1; fi
    test -n "$SILENT" || : > "$HOME/running" ;;
  /Delete) /bin/rm "$HOME/registered" ;;
  /End) /bin/rm "$HOME/running" ;;
esac`,
      );
      const windows = `Object.defineProperty(process, 'platform', { value: 'win32' })`;
      const env = {
        HOME: home,
        PATH: home,
        comspec: '/bin/sh',
        FAUVE_PORT: String(port),
        NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(windows)}`,
      };
      const install = async (extra) => {
        writeFileSync(file('calls'), '');
        const run = await runWizard(['--yes', '--no-pair', '--gateway-only'], { ...env, ...extra });
        return { ...run, calls: readFileSync(file('calls'), 'utf8').trim().split('\n') };
      };

      const first = await install();
      assert.equal(first.code, 0, first.stdout + first.stderr);
      assert.deepEqual(first.calls, ['/Query', '/Create', '/Run']);
      assert.match(first.stdout, /Logs: .*gateway\.log/);
      for (const action of ['Restart: schtasks \\/Run', 'Stop .*\\/End', 'Remove: .*\\/Delete']) {
        assert.match(first.stdout, new RegExp(action));
      }
      const task = readFileSync(file('.fauve/service/task.xml'), 'utf16le');
      assert.match(task, /<UserId>S-1-5-21-7<\/UserId>/);

      stub('whoami', 'exit 1');
      const again = await install({ USERDOMAIN: 'CORP' });
      assert.equal(again.code, 0, again.stdout + again.stderr);
      assert.deepEqual(again.calls, ['/Query', '/End', '/Create', '/Run']);
      assert.match(
        readFileSync(file('.fauve/service/task.xml'), 'utf16le'),
        new RegExp(`<UserId>CORP\\\\${userInfo().username}</UserId>`),
      );

      rmSync(file('registered'));
      const byHand = await install();
      assert.equal(byHand.code, 1);
      assert.deepEqual(byHand.calls, ['/Query']);
      assert.match(byHand.stdout, /A gateway already answers/);

      rmSync(file('running'));
      const refused = await install({ REFUSE: '1' });
      assert.equal(refused.code, 0, refused.stdout + refused.stderr);
      assert.match(refused.stdout, /Windows refused the background service: Access is denied\./);
      assert.match(refused.stdout, /Start it yourself and keep that terminal open/);

      const stuck = await install({ STUCK: '1' });
      assert.equal(stuck.code, 0, stuck.stdout + stuck.stderr);
      assert.deepEqual(stuck.calls, ['/Query', '/Create', '/Run', '/Delete']);
      assert.match(stuck.stdout, /Windows refused the background service: The task cannot start\./);

      // Each look at the clock moves it on, so the wizard's minute lasts a few seconds.
      const clock = 'let now = Date.now(); Date.now = () => (now += 25_000)';
      const silent = await install({
        SILENT: '1',
        NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(`${windows};${clock}`)}`,
      });
      assert.equal(silent.code, 0, silent.stdout + silent.stderr);
      assert.deepEqual(silent.calls, ['/Query', '/Create', '/Run', '/End', '/Delete']);
      assert.match(silent.stdout, /The background service did not answer .* It is removed\./);
      assert.match(silent.stdout, /Start it yourself and keep that terminal open/);
      assert.ok(!existsSync(file('registered')));
    },
  );

  it('pairs a phone with --pair: QR code of the address, then a fresh code', async () => {
    const { server, port, seen } = await fakeGateway();
    try {
      const run = await runWizard([
        '--pair',
        '--yes',
        '--port',
        String(port),
        '--phone-url',
        'https://mini.tail1234.ts.net',
      ]);
      assert.equal(run.code, 0, run.stdout + run.stderr);
      assert.match(run.stdout, /Pair a phone/);
      assert.match(run.stdout, /▄▄▄▄▄▄▄/);
      assert.match(run.stdout, /It opens https:\/\/mini\.tail1234\.ts\.net/);
      assert.match(run.stdout, /enter K7M2QX9P and press Connect/);
      assert.match(run.stdout, /for 10 minutes/);
      assert.deepEqual(
        seen.map((request) => `${request.method} ${request.url}`),
        ['GET /health', 'POST /v1/pairing'],
      );
    } finally {
      server.close();
    }
  });

  it('stops with --pair when no gateway answers', async () => {
    const { server, port } = await fakeGateway();
    await new Promise((done) => server.close(done));
    const run = await runWizard([
      '--pair',
      '--yes',
      '--port',
      String(port),
      '--phone-url',
      'x.ts.net',
    ]);
    assert.equal(run.code, 1);
    assert.match(run.stdout, /No gateway answers/);
  });

  it('prints the plan with --dry-run and changes nothing', async () => {
    const run = await runWizard(['--dry-run', '--yes', '--gateway-only', '--no-pair']);
    assert.equal(run.code, 0, run.stdout + run.stderr);
    assert.match(run.stdout, /\$ pnpm install/);
    assert.match(run.stdout, /\$ pnpm build/);
    if (process.platform === 'darwin') {
      assert.match(run.stdout, /Watchdog for com\.fauve\.gateway on 127\.0\.0\.1:4937/);
    }
    assert.doesNotMatch(run.stdout, /tauri build/);
    assert.match(run.stdout, /http:\/\/127\.0\.0\.1:4937/);
    assert.match(run.stdout, /nothing was changed/);
  });

  it(
    'refuses automatic updates where the gateway cannot update itself',
    { skip: process.platform === 'darwin' },
    async () => {
      const run = await runWizard(['--dry-run', '--yes', '--gateway-only', '--auto-update']);
      assert.equal(run.code, 2);
      assert.match(run.stdout, /need macOS and a Git clone/);
    },
  );

  it('asks for --yes when there is no terminal, and refuses a bad option', async () => {
    const noTty = await runWizard(['--gateway-only']);
    assert.equal(noTty.code, 2);
    assert.match(noTty.stdout, /Pass --yes/);
    const bad = await runWizard(['--nope']);
    assert.equal(bad.code, 2);
    assert.match(bad.stderr, /unknown option "--nope"/);
  });

  it('runs from install.sh in a checkout', async () => {
    const run = await new Promise((resolveRun) => {
      const child = spawn('sh', [resolve(repoRoot, 'scripts/install.sh'), '--help'], {
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let stdout = '';
      child.stdout.on('data', (chunk) => (stdout += chunk));
      child.on('exit', (code) => resolveRun({ code, stdout }));
    });
    assert.equal(run.code, 0);
    assert.match(run.stdout, /--gateway-only/);
    assert.match(run.stdout, /--with-client/);
  });
});
