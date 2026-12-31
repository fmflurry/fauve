#!/usr/bin/env node
/* global Buffer, fetch */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { createInterface } from 'node:readline/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { installClient, releaseFolder } from './install-client.mjs';
import { graphicalChoice, hasDisplay, launch } from './install-ui.mjs';
import { binCommand } from './command.mjs';
import {
  autoUpdates,
  checkPrerequisites,
  detectPhoneUrl,
  gatewayHealth,
  launchdLabel,
  launchdPlist,
  legacyLabel,
  minutesLeft,
  normalizePhoneUrl,
  parseArgs,
  requestPairingCode,
  serviceEnv,
  setupPreferredName,
  systemdUnit,
  systemdUnitName,
  usage,
  waitForGateway,
  watchdogLabel,
  watchdogPlist,
  windowsLauncher,
  windowsServiceConfig,
  windowsTaskName,
  windowsTaskXml,
} from './install-lib.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const color = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code) => (text) => (color ? `\u001b[${code}m${text}\u001b[0m` : String(text));
const bold = paint('1');
const dim = paint('2');
const green = paint('32');
const red = paint('31');
const yellow = paint('33');
const violet = paint('35');

const out = (text = '') => process.stdout.write(`${text}\n`);
const say = (text = '') => out(`  ${text}`);
const tick = (text) => say(`${green('✓')} ${text}`);
const cross = (text) => say(`${red('✗')} ${text}`);
const warn = (text) => say(`${yellow('!')} ${text}`);
const note = (text) => say(dim(text));

let stepNumber = 0;
function step(title) {
  stepNumber += 1;
  out();
  out(`${violet(bold(` ${stepNumber} `))} ${bold(title)}`);
}

class Stop extends Error {
  constructor(message, exitCode = 1) {
    super(message);
    this.exitCode = exitCode;
  }
}

let prompt = null;
async function ask(question, fallback) {
  prompt = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = (await prompt.question(`  ${question} `)).trim();
    return answer.length === 0 ? fallback : answer;
  } finally {
    prompt.close();
    prompt = null;
  }
}

async function confirm(question, interactive, fallback) {
  if (!interactive) {
    return fallback;
  }
  const answer = await ask(`${question} ${fallback ? '[Y/n]' : '[y/N]'}`, fallback ? 'y' : 'n');
  return /^y(es)?$/i.test(answer);
}

// Only these package managers use .cmd shims. Keep paths and user input out of cmd.exe.
function invocation(command, args) {
  return ['npm', 'pnpm', 'corepack'].includes(command)
    ? binCommand(command, args)
    : { command, args, shell: false };
}

function capture(command, args) {
  const cmd = invocation(command, args);
  const result = spawnSync(cmd.command, cmd.args, {
    cwd: repo,
    shell: cmd.shell,
    encoding: 'utf8',
    timeout: 15_000,
  });
  return result.status === 0 ? result.stdout.trim() : null;
}

function run(command, args, { dryRun, cwd = repo, env = process.env } = {}) {
  say(dim(`$ ${[command, ...args].join(' ')}`));
  if (dryRun) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const cmd = invocation(command, args);
    const child = spawn(cmd.command, cmd.args, { cwd, env, shell: cmd.shell, stdio: 'inherit' });
    child.on('error', (error) => reject(new Stop(`${command} did not start: ${error.message}`)));
    child.on('exit', (code) =>
      code === 0
        ? resolve()
        : reject(new Stop(`"${[command, ...args].join(' ')}" failed (exit ${code}).`)),
    );
  });
}

const sleep = (ms) => delay(ms);
const home = os.homedir();
const powershellQuote = (value) => `'${value.replaceAll("'", "''")}'`;
const tilde = (file) => (file.startsWith(`${home}/`) ? `~${file.slice(home.length)}` : file);

async function chooseMode(options, interactive) {
  step('What to install');
  let mode = options.mode;
  if (mode === null && interactive) {
    say(
      `1) ${bold('Gateway only')}         runs your agents; phones and browsers open its web app`,
    );
    say(`2) ${bold('Gateway + desktop app')} also builds the native app for this computer (Rust)`);
    say(`3) ${bold('Client only')}          joins a gateway on another computer (Rust)`);
    const answer = await ask('Choose 1, 2 or 3 [1]:', '1');
    if (!/^[123]$/.test(answer)) {
      throw new Stop(`"${answer}" is not 1, 2 or 3.`, 2);
    }
    mode = ['server', 'both', 'client'][Number(answer) - 1];
  }
  mode ??= 'server';
  tick({ server: 'Gateway only', both: 'Gateway + desktop app', client: 'Client only' }[mode]);
  return mode;
}

function versions(mode) {
  return {
    git: capture('git', ['--version']),
    node: process.version,
    pnpm: capture('pnpm', ['--version']),
    cargo: mode !== 'server' ? capture('cargo', ['--version']) : null,
    webkit:
      mode !== 'server' && process.platform === 'linux'
        ? capture('pkg-config', ['--modversion', 'webkit2gtk-4.1'])
        : null,
  };
}

function requirements(mode) {
  return checkPrerequisites({
    platform: process.platform,
    mode,
    versions: versions(mode),
    checkout: existsSync(path.join(repo, '.git')),
  });
}

async function prerequisites(mode, options, interactive) {
  step('Prerequisites');
  const tools = path.join(home, '.fauve', 'tools');
  const bin = path.join(tools, 'node_modules', '.bin');
  const useLocalTools = () => {
    process.env.PATH = bin + path.delimiter + process.env.PATH;
  };
  if (existsSync(bin)) useLocalTools();
  const check = () => requirements(mode);
  let results = check();
  const pnpm = results.find((result) => result.name === 'pnpm');
  if (!pnpm.ok && results.find((result) => result.name === 'Node.js').ok) {
    if (capture('npm', ['--version']) !== null) {
      const { packageManager } = JSON.parse(readFileSync(path.join(repo, 'package.json'), 'utf8'));
      if (!/^pnpm@\d+\.\d+\.\d+$/.test(packageManager)) throw new Stop('Invalid pnpm version.');
      note(`Installing ${packageManager} in ${tilde(tools)}`);
      if (!options.dryRun) mkdirSync(tools, { recursive: true, mode: 0o700 });
      await run(
        'npm',
        [
          'install',
          '--prefix',
          '.',
          '--no-save',
          '--ignore-scripts',
          '--no-audit',
          '--no-fund',
          packageManager,
        ],
        { cwd: tools, dryRun: options.dryRun },
      );
      if (options.dryRun) {
        pnpm.ok = true;
        pnpm.found = 'planned';
      } else {
        useLocalTools();
        results = check();
      }
    } else if (
      !options.dryRun &&
      capture('corepack', ['--version']) !== null &&
      (await confirm('pnpm is missing. Run "corepack enable" to get it?', interactive, true))
    ) {
      await run('corepack', ['enable']).catch(() => undefined);
      results = check();
    }
  }
  for (const result of results) {
    if (result.ok) {
      say(
        `${result.skipped ? dim('–') : green('✓')} ${result.name}${result.found ? dim(`  ${result.found}`) : ''}`,
      );
    } else {
      cross(`${result.name}${result.found ? dim(`  ${result.found}`) : dim('  missing')}`);
      say(`    ${result.fix}`);
    }
  }
  if (results.some((result) => !result.ok)) {
    throw new Stop(
      results
        .filter((item) => !item.ok)
        .map((item) => item.fix)
        .join(' '),
    );
  }
}

const desktopDependencies = ['--filter', '@fauve/desktop...', 'install', '--frozen-lockfile'];

async function showInstaller(options) {
  await prerequisites('server', options, false);
  step('Preparing graphical setup');
  await run('pnpm', desktopDependencies);
  await run('pnpm', ['--filter', '@fauve/shared', 'build']);
  await run('pnpm', [
    '--filter',
    '@fauve/desktop',
    'exec',
    'ng',
    'build',
    '--configuration',
    'installer',
  ]);
  note('Choose what to install in your browser. Keep this terminal open.');
  const ui = await graphicalChoice(path.join(repo, 'apps/desktop/dist/installer/browser'), () => ({
    missing: requirements('client')
      .filter((result) => !result.ok)
      .map((result) => result.fix),
    // Null hides the choice.
    autoUpdate: savedAutoUpdate() === null ? null : (options.autoUpdate ?? savedAutoUpdate()),
  }));
  if (!ui) warn('Could not open a browser. Continuing here.');
  return ui;
}

async function install(mode, options, ui) {
  step('Install and build');
  note(`In ${tilde(repo)}`);
  if (mode !== 'client') {
    ui?.update({ phase: 'gateway' });
    await run('pnpm', ['install'], options);
    await run('pnpm', ['build'], options);
  } else if (!ui) {
    await run('pnpm', desktopDependencies, options);
  }
  if (mode !== 'server') {
    ui?.update({ phase: 'desktop' });
    const args = ['--filter', '@fauve/desktop', 'tauri', 'build'];
    if (mode === 'client') {
      args.push('--config', 'src-tauri/tauri.client.conf.json');
      if (process.platform === 'darwin') args.push('--bundles', 'app');
      else args.push('--no-bundle');
    }
    await run('pnpm', args, options);
  }
  tick('Built');
}

function writeFileShown(file, text, dryRun) {
  say(dim(`write ${tilde(file)}`));
  if (!dryRun) {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text, { mode: 0o644 });
  }
}

const gatewayPlist = path.join(home, 'Library', 'LaunchAgents', `${launchdLabel}.plist`);

/** The owner's earlier choice, or null where the gateway cannot update itself. */
function savedAutoUpdate() {
  if (process.platform !== 'darwin' || !existsSync(path.join(repo, '.git'))) return null;
  return existsSync(gatewayPlist) && autoUpdates(readFileSync(gatewayPlist, 'utf8'));
}

async function chooseAutoUpdate(options, interactive) {
  const saved = savedAutoUpdate();
  if (saved === null) return false;
  const autoUpdate =
    options.autoUpdate ??
    (await confirm(
      'Let the gateway update itself from the master branch when it is idle?',
      interactive,
      saved,
    ));
  if (autoUpdate) tick('The gateway follows the master branch when it is idle');
  else note('Automatic updates are off. Turn them on with --auto-update.');
  return autoUpdate;
}

/** False when the system refuses the service. */
async function service(options, interactive) {
  step('Background service');
  const { port, dryRun } = options;
  const node = process.execPath;
  const envPath = process.env.PATH ?? '/usr/bin:/bin';
  const before = dryRun ? { up: false } : await gatewayHealth({ fetch, port });
  if (process.platform === 'darwin') {
    const plist = gatewayPlist;
    const logFile = path.join(home, 'Library', 'Logs', 'Fauve', 'gateway.log');
    await guardPort(before, existsSync(plist), port, interactive);
    const autoUpdate = await chooseAutoUpdate(options, interactive);
    if (!dryRun) {
      mkdirSync(path.dirname(logFile), { recursive: true });
    }
    writeFileShown(
      plist,
      launchdPlist({ node, repo, path: envPath, port, logFile, autoUpdate, env: process.env }),
      dryRun,
    );
    const target = `gui/${process.getuid()}`;
    await reloadLaunchAgent(target, launchdLabel, plist, dryRun);
    tick(`launchd agent ${launchdLabel}, started at login`);
    note(`Logs: ${tilde(logFile)}`);
    note(`Restart: launchctl kickstart -k ${target}/${launchdLabel}`);
    await installWatchdog(options, launchdLabel);
  } else if (process.platform === 'win32') {
    if (!(await registerTask(options, interactive, envPath, before))) {
      return false;
    }
  } else {
    const unit = path.join(home, '.config', 'systemd', 'user', systemdUnitName);
    await guardPort(before, existsSync(unit), port, interactive);
    writeFileShown(
      unit,
      systemdUnit({ node, repo, path: envPath, port, env: process.env }),
      dryRun,
    );
    await run('systemctl', ['--user', 'daemon-reload'], { dryRun });
    await run('systemctl', ['--user', 'enable', systemdUnitName], { dryRun });
    await run('systemctl', ['--user', 'restart', systemdUnitName], { dryRun });
    tick(`systemd user unit ${systemdUnitName}, started at login`);
    note(`Logs: journalctl --user -u ${systemdUnitName} -f`);
    note(`Keep it running after you log out: loginctl enable-linger ${os.userInfo().username}`);
  }
  if (dryRun) {
    return true;
  }
  const health = await waitForGateway({ fetch, port, deadlineMs: 60_000, sleep });
  if (!health.up && process.platform === 'win32') {
    // A company policy can disable Windows Script Host: the task then runs and starts nothing.
    const task = windowsTaskName(os.userInfo().username);
    capture('schtasks', ['/End', '/TN', task]);
    capture('schtasks', ['/Delete', '/TN', task, '/F']);
    // The runner looks for the end of its task every second.
    await sleep(2_000);
    warn(
      `The background service did not answer on port ${port} (${health.reason}). It is removed.`,
    );
    note('Fauve works without it, but only while its window stays open.');
    return false;
  }
  if (!health.up) {
    throw new Stop(`The gateway did not come up on port ${port} (${health.reason}). See its logs.`);
  }
  tick(`Gateway up${health.version ? ` (version ${health.version})` : ''}`);
  return true;
}

async function registerTask({ port, dryRun }, interactive, envPath, before) {
  const { username } = os.userInfo();
  const task = windowsTaskName(username);
  const quoted = powershellQuote(task);
  const folder = path.join(home, '.fauve', 'service');
  const logFile = path.join(folder, 'gateway.log');
  const schtasks = (action, ...args) => {
    say(dim(['$ schtasks', action, '/TN', quoted, ...args].join(' ')));
    return dryRun
      ? { status: 0 }
      : spawnSync('schtasks', [action, '/TN', task, ...args], { encoding: 'utf8' });
  };
  const write = (name, text) => {
    const file = path.join(folder, name);
    writeFileShown(file, text, dryRun);
    return file;
  };
  if (!dryRun && capture('schtasks', ['/Query', '/TN', task]) !== null) {
    schtasks('/End');
    for (let tries = 0; tries < 20 && before.up; tries += 1) {
      await sleep(500);
      before = await gatewayHealth({ fetch, port });
    }
  }
  // Our own gateway has stopped by now: one that still answers was started by hand.
  await guardPort(before, false, port, interactive);
  const config = write(
    'gateway.json',
    windowsServiceConfig({ repo, path: envPath, port, logFile, env: process.env }),
  );
  if (!repo.toLowerCase().startsWith(home.toLowerCase() + path.sep)) {
    warn(`${repo} is outside your user folder. Other accounts here may be able to change it,`);
    note('and so what runs when you sign in.');
  }
  const runner = path.join(repo, 'scripts', 'gateway-service.mjs');
  const launcher = write('gateway.js', windowsLauncher({ node: process.execPath, runner, config }));
  // Git for Windows can put a whoami on the PATH that knows no /user.
  const sid = capture('whoami', ['/user', '/fo', 'csv', '/nh'])?.match(/S-1-[\d-]+/)?.[0];
  const account = [process.env.USERDOMAIN, username].filter(Boolean).join('\\');
  const definition = write(
    'task.xml',
    Buffer.from(windowsTaskXml({ user: sid ?? account, launcher }), 'utf16le'),
  );
  for (const args of [['/Create', '/XML', definition, '/F'], ['/Run']]) {
    const result = schtasks(...args);
    if (result.status !== 0) {
      // A task that cannot start now must not take the port at the next sign-in either.
      if (args[0] === '/Run') schtasks('/Delete', '/F');
      const reason = (result.stderr || result.error?.message || '').trim();
      warn(`Windows refused the background service${reason ? `: ${reason}` : '.'}`);
      note('Fauve works without it, but only while its window stays open.');
      return false;
    }
  }
  tick(`Scheduled task ${quoted}, started when you sign in`);
  note(`Logs: ${logFile}`);
  note(`Restart: schtasks /Run /TN ${quoted}`);
  note(`Stop until you sign in again: schtasks /End /TN ${quoted}`);
  note(`Remove: schtasks /End /TN ${quoted}; schtasks /Delete /TN ${quoted} /F`);
  return true;
}

async function installWatchdog({ port, dryRun }, gatewayLabel) {
  if (process.platform !== 'darwin') {
    throw new Stop('The gateway watchdog requires macOS and launchd.');
  }
  const target = `gui/${process.getuid()}`;
  if (!gatewayLabel) {
    const jobs = [legacyLabel, launchdLabel]
      .map((label) => ({ label, info: capture('launchctl', ['print', `${target}/${label}`]) }))
      .filter(({ info }) => info !== null);
    if (jobs.length !== 1) {
      throw new Stop(
        `Expected one loaded gateway (${legacyLabel} or ${launchdLabel}), found ${jobs.length}.`,
      );
    }
    gatewayLabel = jobs[0].label;
    const configuredPort = jobs[0].info.match(/^\s*FAUVE_PORT\s*=>\s*(\d+)\s*$/m)?.[1];
    if (configuredPort && Number(configuredPort) !== port) {
      throw new Stop(
        `The loaded gateway uses port ${configuredPort}. Pass --port ${configuredPort}.`,
      );
    }
  }
  const plist = path.join(home, 'Library', 'LaunchAgents', `${watchdogLabel}.plist`);
  const nodeDir = path.dirname(process.execPath);
  for (const script of ['watch-gateway.sh', 'restart-gateway.sh']) {
    if (!existsSync(path.join(repo, 'scripts', script))) {
      throw new Stop(`Cannot install automatic recovery. Missing scripts/${script}.`);
    }
  }
  writeFileShown(plist, watchdogPlist({ repo, nodeDir, port, gatewayLabel }), dryRun);
  await reloadLaunchAgent(target, watchdogLabel, plist, dryRun);
  if (!dryRun && !agentLoaded(`${target}/${watchdogLabel}`)) {
    throw new Stop(`Automatic recovery failed. launchd did not load ${watchdogLabel}.`);
  }
  tick(`Watchdog for ${gatewayLabel} on 127.0.0.1:${port}`);
  note('Recovery log: ~/.local/share/fauve/logs/watchdog.log');
}

function agentLoaded(job) {
  return spawnSync('launchctl', ['print', job], { stdio: 'ignore' }).status === 0;
}

async function reloadLaunchAgent(target, label, plist, dryRun) {
  const job = `${target}/${label}`;
  if (dryRun) {
    say(dim(`$ launchctl bootout ${job}`));
    say(dim(`$ launchctl bootstrap ${target} ${tilde(plist)}`));
    return;
  }
  if (agentLoaded(job)) {
    say(dim(`$ launchctl bootout ${job}`));
    spawnSync('launchctl', ['bootout', job], { stdio: 'ignore' });
    for (let tries = 0; tries < 20 && agentLoaded(job); tries += 1) {
      await sleep(250);
    }
  }
  say(dim(`$ launchctl bootstrap ${target} ${tilde(plist)}`));
  let last = '';
  for (let tries = 0; tries < 5; tries += 1) {
    const result = spawnSync('launchctl', ['bootstrap', target, plist], { encoding: 'utf8' });
    if (result.status === 0) {
      return;
    }
    last = (result.stderr || result.stdout || '').trim();
    await sleep(1_000);
  }
  throw new Stop(`launchctl bootstrap failed: ${last || 'no reason given'}`);
}

function hasUserSystemd(dryRun) {
  return dryRun
    ? capture('systemctl', ['--version']) !== null
    : capture('systemctl', ['--user', 'show-environment']) !== null;
}

async function guardPort(before, ours, port, interactive) {
  if (!before.up || ours) {
    return;
  }
  warn(`A gateway already answers on port ${port} (pnpm dev:host in a terminal?).`);
  note('Stop it first, or the service cannot take the port.');
  if (!(await confirm('Go on anyway?', interactive, false))) {
    throw new Stop(`Stop the gateway on port ${port}, then run the wizard again.`);
  }
}

function manualStart(port) {
  note('Start it yourself and keep that terminal open:');
  const cwd = path.join(repo, 'apps', 'gateway');
  if (process.platform === 'win32') {
    say(
      `  Set-Location -LiteralPath ${powershellQuote(cwd)}; $env:FAUVE_PORT='${port}'; & ${powershellQuote(process.execPath)} --experimental-sqlite dist/index.js`,
    );
  } else {
    const quote = (value) => `'${value.replaceAll("'", "'\\''")}'`;
    say(
      `  cd ${quote(cwd)} && FAUVE_PORT=${port} ${quote(process.execPath)} --experimental-sqlite dist/index.js`,
    );
  }
}

async function foreground({ port, dryRun }) {
  step('Start Fauve');
  say(`Open ${bold(`http://127.0.0.1:${port}`)} when the gateway is ready.`);
  note('Keep this terminal open. Press Ctrl+C to stop Fauve.');
  await run(process.execPath, ['--experimental-sqlite', 'dist/index.js'], {
    dryRun,
    cwd: path.join(repo, 'apps', 'gateway'),
    env: { ...process.env, ...serviceEnv({ path: process.env.PATH, port, env: process.env }) },
  });
}

function listening(port, serviceUp) {
  step('Where it listens');
  say(`Gateway and web app: ${bold(`http://127.0.0.1:${port}`)} ${dim('(this computer only)')}`);
  const localApi = process.env.FAUVE_LOCAL_API_PORT?.trim() || '4939';
  say(`Loopback API for the fauve command: ${bold(`http://127.0.0.1:${localApi}`)}`);
  if (!serviceUp) {
    note('Once you have started it.');
  }
  note('Phones and other computers reach it through tailscale serve or HTTPS; see the next step.');
}

function desktopApp(port) {
  step('Desktop app');
  const bundles = path.join(repo, 'apps', 'desktop', 'src-tauri', 'target', 'release', 'bundle');
  const found = [];
  for (const kind of ['macos', 'dmg', 'appimage', 'deb', 'rpm', 'msi', 'nsis']) {
    const folder = path.join(bundles, kind);
    if (existsSync(folder)) {
      found.push(...readdirSync(folder).map((name) => path.join(folder, name)));
    }
  }
  if (found.length === 0) {
    say(`The installers are in ${tilde(bundles)}`);
  } else {
    for (const file of found) {
      tick(tilde(file));
    }
  }
  if (process.platform === 'darwin') {
    note('Drag Fauve.app to Applications. It is unsigned: open it once with Control-click › Open.');
  }
  note(`In the app, set Gateway URL to http://127.0.0.1:${port} and press Save connection.`);
}

function tailscale(args) {
  for (const bin of ['tailscale', '/Applications/Tailscale.app/Contents/MacOS/Tailscale']) {
    const output = capture(bin, args);
    if (output !== null) {
      return output;
    }
  }
  return null;
}

async function phoneUrl(options, interactive) {
  const detect = () =>
    detectPhoneUrl({
      given: options.phoneUrl,
      port: options.port,
      serveStatus: options.phoneUrl ? null : tailscale(['serve', 'status', '--json']),
      tailscaleStatus: options.phoneUrl ? null : tailscale(['status', '--json']),
      env: process.env,
      hostname: os.hostname(),
    });
  let found = detect();
  if (found.url === null && found.suggestion && !options.dryRun) {
    say(`Tailscale is on: ${bold(found.suggestion.command)} would give your phone`);
    say(`${bold(found.suggestion.url)}, reachable only from your tailnet.`);
    if (await confirm('Run it now?', interactive, false)) {
      try {
        await run(tailscaleBin(), ['serve', '--bg', String(options.port)]);
        found = detect();
      } catch {
        warn('tailscale serve did not run. On Linux it needs root or the Tailscale operator:');
        note(`  sudo tailscale set --operator=${os.userInfo().username}`);
      }
    }
  }
  if (found.url !== null) {
    tick(`Found ${bold(found.url)} ${dim(`(${found.source})`)}`);
    if (found.funnel) {
      warn('Tailscale Funnel is on for it: the gateway is on the public internet.');
    }
  }
  let url = found.url;
  if (interactive) {
    const answer = await ask(
      url === null
        ? 'Address your phone opens (e.g. https://mini.tail1234.ts.net), empty to skip:'
        : `Phone address [${url}]:`,
      url ?? '',
    );
    url = answer.length === 0 ? null : answer;
  }
  if (url === null) {
    return null;
  }
  const checked = normalizePhoneUrl(url);
  if (!checked.ok) {
    throw new Stop(`Phone address: ${checked.error}.`, 2);
  }
  for (const warning of checked.warnings) {
    warn(warning);
  }
  return checked.url;
}

function tailscaleBin() {
  return capture('tailscale', ['version']) !== null
    ? 'tailscale'
    : '/Applications/Tailscale.app/Contents/MacOS/Tailscale';
}

function qr(text) {
  try {
    const generator = createRequire(path.join(repo, 'package.json'))('qrcode-terminal');
    let rendered = '';
    generator.generate(text, { small: true }, (code) => {
      rendered = code;
    });
    return rendered;
  } catch {
    return null;
  }
}

async function pair(options, interactive) {
  step('Pair a phone');
  const url = await phoneUrl(options, interactive);
  if (url === null) {
    warn('No address a phone can open yet.');
    note(`Run tailscale serve --bg ${options.port}, or serve HTTPS yourself (docs/reference.md),`);
    note('then pair with: pnpm pair   (or scripts/install.sh --pair)');
    return false;
  }
  const code = qr(url);
  out();
  if (code === null) {
    note('(Run pnpm install to draw the QR code here.)');
  } else {
    for (const line of code.trimEnd().split('\n')) {
      say(`  ${line}`);
    }
  }
  out();
  say(`1. Scan this with your phone's camera. It opens ${bold(url)}`);
  say(
    '2. Add it to the home screen: Share › Add to Home Screen (iPhone), ⋮ › Install app (Android).',
  );
  if (options.dryRun) {
    say('3. Enter the pairing code the wizard gets here from the gateway.');
    return true;
  }
  const token = process.env.FAUVE_GATEWAY_TOKEN?.trim() || undefined;
  const pairing = await requestPairingCode({ fetch, port: options.port, token });
  if (!pairing.ok) {
    cross(pairing.message);
    throw new Stop('No pairing code. Pair from Settings › This server › Pair a phone instead.');
  }
  const minutes = minutesLeft(pairing.expiresAt);
  say(`3. Under ${bold('Pairing code')}, enter ${bold(green(pairing.code))} and press Connect.`);
  note(`   It works once, for ${minutes} minutes. A new one: pnpm pair`);
  return true;
}

function version() {
  try {
    return JSON.parse(readFileSync(path.join(repo, 'package.json'), 'utf8')).version ?? '';
  } catch {
    return '';
  }
}

async function main() {
  const parsed = parseArgs(process.argv.slice(2), process.env);
  if (!parsed.ok) {
    process.stderr.write(`install: ${parsed.error}\n\n${usage}\n`);
    return 2;
  }
  const options = parsed.options;
  if (options.help) {
    out(usage);
    return 0;
  }
  if (options.watchdogOnly) {
    await installWatchdog(options);
    return 0;
  }
  if (options.dir !== null && path.resolve(options.dir) !== repo) {
    warn(`--dir is read by the launcher. This checkout is ${tilde(repo)}.`);
  }
  const interactive = !options.yes && process.stdin.isTTY === true;
  if (!options.yes && !interactive) {
    throw new Stop(
      'There is no terminal to ask in. Pass --yes with --gateway-only, --client-only or --with-client (or --pair).',
      2,
    );
  }
  out();
  out(`${violet(bold('Fauve'))} ${bold('install wizard')} ${dim(`v${version()}`)}`);
  if (options.dryRun) {
    note('Dry run: nothing is changed.');
  }
  if (options.pairOnly) {
    const health = options.dryRun
      ? { up: true }
      : await gatewayHealth({ fetch, port: options.port });
    if (!health.up) {
      throw new Stop(
        `No gateway answers on http://127.0.0.1:${options.port}. Install it first, or pass --port.`,
      );
    }
    await pair(options, interactive);
    return 0;
  }
  if (options.autoUpdate && savedAutoUpdate() === null) {
    throw new Stop('Automatic gateway updates need macOS and a Git clone of Fauve.', 2);
  }
  const graphical =
    interactive &&
    !options.mode &&
    !options.cli &&
    !options.dryRun &&
    options.service &&
    !options.phoneUrl &&
    hasDisplay();
  const ui = graphical ? await showInstaller(options) : null;
  try {
    const mode = ui?.mode ?? (await chooseMode(options, interactive));
    if (ui) options.autoUpdate = ui.autoUpdate;
    return await installRole(mode, options, interactive && !ui, ui);
  } catch (error) {
    ui?.finish({ error: error.message });
    throw error;
  }
}

async function installRole(mode, options, interactive, ui) {
  if (!ui || mode !== 'server') await prerequisites(mode, options, interactive);
  await install(mode, options, ui);
  if (mode === 'client') {
    const app = await installClient(repo, options, run);
    tick(tilde(app));
    note('Open Fauve Client and paste the pairing link from your gateway.');
    ui?.finish({ done: true, app: tilde(app) });
    return 0;
  }
  ui?.update({ phase: 'starting' });
  const showReady = async (inTerminal) => {
    if (!ui) return;
    let app;
    if (mode === 'both') {
      const mac = process.platform === 'darwin';
      app = path.join(
        releaseFolder(repo),
        mac
          ? 'bundle/macos/Fauve.app'
          : process.platform === 'win32'
            ? 'fauve-desktop.exe'
            : 'fauve-desktop',
      );
      if (mac) await launch('open', [app]);
      else await launch(app, []);
    }
    ui.finish({
      done: true,
      foreground: inTerminal,
      url: 'http://127.0.0.1:' + options.port,
      app: app && tilde(app),
    });
  };
  const serviceUp =
    options.service &&
    (['darwin', 'win32'].includes(process.platform) ||
      (process.platform === 'linux' && hasUserSystemd(options.dryRun))) &&
    (await service(options, interactive));
  if (serviceUp) {
    await showReady(false);
  } else if (options.service && (interactive || ui)) {
    if (mode === 'both') desktopApp(options.port);
    const running = foreground(options);
    if (ui) {
      const health = await Promise.race([
        waitForGateway({ fetch, port: options.port, deadlineMs: 60_000, sleep }),
        running.then(() => ({ up: false })),
      ]);
      if (health.up) await showReady(true);
      else ui.finish({ error: 'The gateway did not start. Check the terminal.' });
    }
    await running;
    return 0;
  } else {
    step('Background service');
    note(options.service ? 'No background service available.' : 'Skipped (--no-service).');
    manualStart(options.port);
  }
  listening(options.port, serviceUp);
  if (interactive && serviceUp && !options.dryRun) {
    const saved = await setupPreferredName({
      fetch,
      port: options.port,
      token: process.env.FAUVE_GATEWAY_TOKEN?.trim(),
      ask,
    });
    if (saved === false)
      warn('Could not save your name. Set it in Settings › This server › About you.');
  }
  if (mode === 'both') {
    desktopApp(options.port);
  }
  if (ui) return 0;
  if (options.pair && (serviceUp || options.dryRun)) {
    await pair(options, interactive);
  } else if (options.pair) {
    step('Pair a phone');
    note('Once the gateway runs: pnpm pair   (or scripts/install.sh --pair)');
  }
  out();
  tick(
    bold(
      options.dryRun
        ? 'Dry run done: nothing was changed.'
        : serviceUp
          ? 'Fauve is installed and running.'
          : 'Fauve is installed. Start the gateway as shown above.',
    ),
  );
  out();
  return 0;
}

main()
  .then((code) => {
    prompt?.close();
    process.exitCode = code;
  })
  .catch((error) => {
    prompt?.close();
    out();
    cross(error instanceof Stop ? error.message : (error?.stack ?? String(error)));
    process.exitCode = error instanceof Stop ? error.exitCode : 1;
  });
