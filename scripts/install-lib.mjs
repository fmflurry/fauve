/* global AbortSignal */
import { URL } from 'node:url';

export const defaultPort = 4937;
export const tlsDefaultPort = 4938;
export const pnpmMajor = 10;
export const rustMinimum = '1.90.0';
export const launchdLabel = 'com.fauve.gateway';
export const legacyLabel = 'com.fauve.fauve-gateway';
export const watchdogLabel = 'com.fauve.gateway-watchdog';
export const systemdUnitName = 'fauve-gateway.service';
export const pairingRequest = Object.freeze({ name: 'Phone', platform: 'ios' });
const pairingCodePattern = /^[A-Z2-9]{8}$/;

export const usage = `Usage: install.sh --source [options]
       install.ps1 --source [options]
       pnpm wizard [options]

Choose a role in the graphical installer or in the terminal on headless computers.

  --cli               Use the terminal instead of the graphical installer
  --client-only       Install the desktop client and pair with another gateway (needs Rust)
  --gateway-only      Install the gateway (it also serves the web app to phones and browsers)
  --watchdog-only     Monitor an existing macOS gateway without rebuilding it
  --with-client       Install the gateway and build the native desktop app (needs Rust)
  --pair              Only pair a phone with the gateway already running here
  --yes, -y           Ask nothing: take the defaults (gateway only unless a role is specified)
  --dir <path>        Where Fauve is cloned (default: this checkout, or ~/fauve)
  --port <port>       The gateway port (default ${defaultPort}, env FAUVE_PORT)
  --phone-url <url>   The gateway address your phone opens (default: found from tailscale serve)
  --no-service        Install without starting the gateway
  --auto-update       Let a macOS gateway follow the master branch by itself when it is idle
  --no-auto-update    Stop that (default: keep the current choice, off on a new installation)
  --no-pair           Skip the phone pairing step
  --dry-run           Print what would be done, change nothing
  --help, -h          Show this help

From your Fauve checkout
  node scripts/install.mjs
  node scripts/install.mjs --gateway-only --yes`;

const valueFlags = new Set(['--dir', '--port', '--phone-url']);

export function parseArgs(argv, env = {}) {
  const options = {
    mode: null,
    cli: false,
    pairOnly: false,
    watchdogOnly: false,
    yes: false,
    dir: null,
    port: null,
    phoneUrl: null,
    service: true,
    pair: true,
    autoUpdate: null,
    dryRun: false,
    help: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const raw = argv[index];
    const eq = raw.startsWith('--') ? raw.indexOf('=') : -1;
    const flag = eq === -1 ? raw : raw.slice(0, eq);
    let value = eq === -1 ? null : raw.slice(eq + 1);
    if (valueFlags.has(flag) && value === null) {
      value = argv[index + 1] ?? null;
      if (value === null || value.startsWith('--')) {
        return { ok: false, error: `${flag} needs a value` };
      }
      index += 1;
    } else if (!valueFlags.has(flag) && value !== null) {
      return { ok: false, error: `${flag} takes no value` };
    }
    switch (flag) {
      case '--cli':
        options.cli = true;
        break;
      case '--gateway-only':
      case '--client-only':
      case '--with-client': {
        const mode =
          flag === '--gateway-only' ? 'server' : flag === '--client-only' ? 'client' : 'both';
        if (options.mode !== null && options.mode !== mode) {
          return {
            ok: false,
            error: 'pick one of --gateway-only, --client-only and --with-client',
          };
        }
        options.mode = mode;
        break;
      }
      case '--pair':
        options.pairOnly = true;
        break;
      case '--watchdog-only':
        options.watchdogOnly = true;
        break;
      case '--yes':
      case '-y':
        options.yes = true;
        break;
      case '--dir':
        if (value.trim().length === 0) {
          return { ok: false, error: '--dir needs a folder' };
        }
        options.dir = value;
        break;
      case '--port': {
        const port = parsePort(value);
        if (port === null) {
          return { ok: false, error: `--port must be a port from 1 to 65535, not "${value}"` };
        }
        options.port = port;
        break;
      }
      case '--phone-url': {
        const url = normalizePhoneUrl(value);
        if (!url.ok) {
          return { ok: false, error: `--phone-url: ${url.error}` };
        }
        options.phoneUrl = url.url;
        break;
      }
      case '--no-service':
        options.service = false;
        break;
      case '--no-pair':
        options.pair = false;
        break;
      case '--auto-update':
      case '--no-auto-update':
        options.autoUpdate = flag === '--auto-update';
        break;
      case '--dry-run':
        options.dryRun = true;
        break;
      case '--help':
      case '-h':
        options.help = true;
        break;
      default:
        return { ok: false, error: `unknown option "${raw}"` };
    }
  }
  if (options.watchdogOnly && (options.mode || options.pairOnly || !options.service)) {
    return { ok: false, error: '--watchdog-only requires an existing macOS service' };
  }
  if (options.pairOnly && options.mode !== null) {
    return { ok: false, error: '--pair pairs a phone only; drop the installation role' };
  }
  if (options.pairOnly && !options.pair) {
    return { ok: false, error: '--pair and --no-pair cannot go together' };
  }
  if (
    options.autoUpdate !== null &&
    (options.mode === 'client' || options.pairOnly || options.watchdogOnly || !options.service)
  ) {
    return { ok: false, error: '--auto-update and --no-auto-update need the gateway service' };
  }
  if (options.port === null) {
    const fromEnv = env.FAUVE_PORT?.trim();
    if (fromEnv !== undefined && fromEnv.length > 0) {
      const port = parsePort(fromEnv);
      if (port === null) {
        return { ok: false, error: `FAUVE_PORT must be a port from 1 to 65535, not "${fromEnv}"` };
      }
      options.port = port;
    } else {
      options.port = defaultPort;
    }
  }
  return { ok: true, options };
}

function parsePort(raw) {
  if (!/^\d{1,5}$/.test(raw ?? '')) {
    return null;
  }
  const port = Number(raw);
  return port >= 1 && port <= 65_535 ? port : null;
}

export function parseVersion(text) {
  const match = /(\d+)\.(\d+)(?:\.(\d+))?/.exec(text ?? '');
  return match === null ? null : [Number(match[1]), Number(match[2]), Number(match[3] ?? 0)];
}

export function atLeast(found, minimum) {
  const have = parseVersion(found);
  const need = parseVersion(minimum);
  if (have === null || need === null) {
    return false;
  }
  for (let index = 0; index < 3; index += 1) {
    if (have[index] !== need[index]) {
      return have[index] > need[index];
    }
  }
  return true;
}

// The gateway also builds the Angular web client.
export function supportsBuildNode(version) {
  const major = parseVersion(version)?.[0];
  return (
    (major === 22 && atLeast(version, '22.22.3')) ||
    (major === 24 && atLeast(version, '24.15.0')) ||
    major >= 26
  );
}

export function checkPrerequisites({ platform, mode, versions, checkout = true }) {
  const results = [];
  const macHint = (brew) => (platform === 'darwin' ? ` (or: brew install ${brew})` : '');
  results.push(
    versions.git === null && !checkout
      ? { name: 'git', ok: true, skipped: true, found: 'source archive, no Git updates' }
      : versions.git === null
        ? {
            name: 'git',
            ok: false,
            fix:
              platform === 'darwin'
                ? 'Install git: xcode-select --install'
                : platform === 'win32'
                  ? 'Install Git for Windows from https://git-scm.com/download/win'
                  : 'Install git with your package manager, e.g. sudo apt install git',
          }
        : { name: 'git', ok: true, found: parseVersion(versions.git)?.join('.') ?? versions.git },
  );
  results.push(
    versions.node === null
      ? {
          name: 'Node.js',
          ok: false,
          fix: `Install Node.js 22 LTS from https://nodejs.org${macHint('node@22')}`,
        }
      : supportsBuildNode(versions.node)
        ? { name: 'Node.js', ok: true, found: parseVersion(versions.node).join('.') }
        : {
            name: 'Node.js',
            ok: false,
            found: parseVersion(versions.node)?.join('.') ?? versions.node,
            fix: `The web build needs Node.js 22.22.3+ (22.x), 24.15+ (24.x) or 26+.`,
          },
  );
  const pnpm = parseVersion(versions.pnpm);
  results.push(
    pnpm === null
      ? { name: 'pnpm', ok: false, fix: 'Install npm or run: corepack enable' }
      : pnpm[0] === pnpmMajor
        ? { name: 'pnpm', ok: true, found: pnpm.join('.') }
        : {
            name: 'pnpm',
            ok: false,
            found: pnpm.join('.'),
            fix: `pnpm ${pnpmMajor} is needed. Run: corepack enable  (the repository pins its pnpm)`,
          },
  );
  if (mode === 'client' || mode === 'both') {
    results.push(
      versions.cargo === null
        ? {
            name: 'Rust',
            ok: false,
            fix: 'The desktop app needs Rust. Install it from https://rustup.rs, then open a new terminal',
          }
        : atLeast(versions.cargo, rustMinimum)
          ? { name: 'Rust', ok: true, found: parseVersion(versions.cargo).join('.') }
          : {
              name: 'Rust',
              ok: false,
              found: parseVersion(versions.cargo)?.join('.') ?? versions.cargo,
              fix: `Rust ${rustMinimum} or newer is needed. Run: rustup update stable`,
            },
    );
    if (platform === 'linux') {
      results.push(
        versions.webkit === null
          ? {
              name: 'WebKitGTK 4.1',
              ok: false,
              fix: 'The desktop app needs the Tauri system packages, e.g. sudo apt install libwebkit2gtk-4.1-dev build-essential libssl-dev libayatana-appindicator3-dev librsvg2-dev',
            }
          : { name: 'WebKitGTK 4.1', ok: true, found: versions.webkit },
      );
    }
  } else {
    results.push({
      name: 'Rust',
      ok: true,
      skipped: true,
      found: 'not needed for the gateway only',
    });
  }
  return results;
}

const loopbackHosts = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

export function normalizePhoneUrl(raw) {
  const text = (raw ?? '').trim();
  if (text.length === 0) {
    return { ok: false, error: 'the address is empty' };
  }
  let url;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return { ok: false, error: `"${text}" is not an address` };
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return { ok: false, error: 'the address must start with https:// or http://' };
  }
  if (url.username !== '' || url.password !== '') {
    return { ok: false, error: 'the address must not carry a user name or password' };
  }
  if (url.search !== '' || url.hash !== '') {
    return { ok: false, error: 'the address must not carry a query or a fragment' };
  }
  const warnings = [];
  if (loopbackHosts.has(url.hostname)) {
    warnings.push(
      `${url.hostname} is this computer only: a phone cannot open it. Use the tailscale serve name or your HTTPS address.`,
    );
  } else if (url.protocol === 'http:') {
    warnings.push(
      'A phone needs HTTPS to install the app, use the microphone and get notifications.',
    );
  }
  const href = url.pathname === '/' ? url.origin : url.href.replace(/\/$/, '');
  return { ok: true, url: href, warnings };
}

export function urlFromTailscaleServe(json, port) {
  const status = typeof json === 'string' ? safeJson(json) : json;
  const web = status?.Web;
  if (web === null || typeof web !== 'object') {
    return null;
  }
  for (const [hostPort, config] of Object.entries(web)) {
    const handlers = config?.Handlers;
    if (handlers === null || typeof handlers !== 'object') {
      continue;
    }
    const root = handlers['/'];
    if (typeof root?.Proxy !== 'string' || !proxiesTo(root.Proxy, port)) {
      continue;
    }
    const match = /^(.+):(\d+)$/.exec(hostPort);
    if (match === null) {
      continue;
    }
    const [, host, servePort] = match;
    return {
      url: servePort === '443' ? `https://${host}` : `https://${host}:${servePort}`,
      funnel: status?.AllowFunnel?.[hostPort] === true,
    };
  }
  return null;
}

function proxiesTo(target, port) {
  if (/^\d+$/.test(target)) {
    return Number(target) === port;
  }
  try {
    const url = new URL(target);
    const targetPort = Number(url.port || (url.protocol === 'https:' ? 443 : 80));
    return loopbackHosts.has(url.hostname) && targetPort === port;
  } catch {
    return false;
  }
}

export function tailnetName(json) {
  const status = typeof json === 'string' ? safeJson(json) : json;
  if (status?.BackendState !== undefined && status.BackendState !== 'Running') {
    return null;
  }
  const name = status?.Self?.DNSName;
  return typeof name === 'string' && name.length > 1 ? name.replace(/\.$/, '') : null;
}

function safeJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function detectPhoneUrl({ given, port, serveStatus, tailscaleStatus, env, hostname }) {
  if (given !== null && given !== undefined) {
    return { url: given, source: 'given' };
  }
  const served = serveStatus === null ? null : urlFromTailscaleServe(serveStatus, port);
  if (served !== null) {
    return { url: served.url, source: 'tailscale serve', funnel: served.funnel };
  }
  const tls = env.FAUVE_TLS_CERT?.trim();
  if (tls !== undefined && tls.length > 0 && hostname) {
    const tlsPort = parsePort(env.FAUVE_TLS_PORT?.trim() ?? '') ?? tlsDefaultPort;
    const host = env.FAUVE_HOSTNAMES?.split(',')[0]?.trim() || hostname;
    return { url: `https://${host}:${tlsPort}`, source: 'FAUVE_TLS_CERT' };
  }
  const name = tailscaleStatus === null ? null : tailnetName(tailscaleStatus);
  if (name !== null) {
    return {
      url: null,
      source: null,
      suggestion: { command: `tailscale serve --bg ${port}`, url: `https://${name}` },
    };
  }
  return { url: null, source: null };
}

const xml = (text) =>
  String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

export const forwardedEnv = Object.freeze([
  'FAUVE_DATA_DIR',
  'FAUVE_TLS_CERT',
  'FAUVE_TLS_KEY',
  'FAUVE_TLS_HOST',
  'FAUVE_TLS_PORT',
  'FAUVE_HOSTNAMES',
  'FAUVE_PRIVATE_NETWORKS',
  'FAUVE_LOCAL_API_PORT',
]);

export function serviceEnv({ path, port, env = {} }) {
  const kept = {};
  for (const key of forwardedEnv) {
    const value = env[key]?.trim();
    if (value) {
      kept[key] = value;
    }
  }
  return { PATH: path, ...kept, FAUVE_HOST: '127.0.0.1', FAUVE_PORT: String(port) };
}

/** Whether the owner accepted automatic updates when the wizard wrote this launchd agent. */
export const autoUpdates = (plist) =>
  /<key>FAUVE_GATEWAY_AUTO_UPDATE<\/key>\s*<string>launchd<\/string>/.test(plist);

export function launchdPlist({
  node,
  repo,
  path,
  port,
  logFile,
  autoUpdate = false,
  env: shellEnv = {},
}) {
  const env = Object.entries({
    ...serviceEnv({ path, port, env: shellEnv }),
    ...(autoUpdate ? { FAUVE_GATEWAY_AUTO_UPDATE: 'launchd' } : {}),
  })
    .map(([key, value]) => `    <key>${xml(key)}</key>\n    <string>${xml(value)}</string>`)
    .join('\n');
  const args = [node, '--experimental-sqlite', `${repo}/apps/gateway/dist/index.js`]
    .map((arg) => `    <string>${xml(arg)}</string>`)
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<!-- Written by the Fauve install wizard (scripts/install.sh). Run it again to update. -->
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${launchdLabel}</string>
  <key>ProgramArguments</key>
  <array>
${args}
  </array>
  <key>WorkingDirectory</key>
  <string>${xml(`${repo}/apps/gateway`)}</string>
  <key>EnvironmentVariables</key>
  <dict>
${env}
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ThrottleInterval</key>
  <integer>10</integer>
  <key>StandardOutPath</key>
  <string>${xml(logFile)}</string>
  <key>StandardErrorPath</key>
  <string>${xml(logFile)}</string>
</dict>
</plist>
`;
}

export function watchdogPlist({ repo, nodeDir, port, gatewayLabel }) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${watchdogLabel}</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>${xml(repo)}/scripts/watch-gateway.sh</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>/usr/bin:/bin:/usr/sbin:/sbin:${xml(nodeDir)}</string>
    <key>FAUVE_GATEWAY_PORT</key>
    <string>${xml(port)}</string>
    <key>FAUVE_RESTART_GATEWAY_LABEL</key>
    <string>${xml(gatewayLabel)}</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>StartInterval</key>
  <integer>15</integer>
</dict>
</plist>
`;
}

const systemdWord = (text, { command = false } = {}) => {
  let escaped = String(text).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/%/g, '%%');
  if (command) {
    escaped = escaped.replace(/\$/g, '$$$$');
  }
  return `"${escaped}"`;
};
const systemdPath = (text) => String(text).replace(/%/g, '%%');

export function systemdUnit({ node, repo, path, port, env: shellEnv = {} }) {
  const env = Object.entries(serviceEnv({ path, port, env: shellEnv }))
    .map(([key, value]) => `Environment=${systemdWord(`${key}=${value}`)}`)
    .join('\n');
  return `# Written by the Fauve install wizard (scripts/install.sh). Run it again to update.
[Unit]
Description=Fauve gateway
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=${systemdPath(`${repo}/apps/gateway`)}
${env}
ExecStart=${[node, '--experimental-sqlite', `${repo}/apps/gateway/dist/index.js`].map((word) => systemdWord(word, { command: true })).join(' ')}
Restart=on-failure
RestartSec=5

[Install]
WantedBy=default.target
`;
}

export const windowsTaskName = (user) => `Fauve gateway ${user}`;

export function windowsServiceConfig({ repo, path, port, logFile, env = {} }) {
  const config = { cwd: `${repo}/apps/gateway`, logFile, env: serviceEnv({ path, port, env }) };
  return `${JSON.stringify(config, null, 2)}\n`;
}

/**
 * node.exe opens a console window. Windows Script Host has none and starts it hidden. It reads this
 * file in the ANSI code page, so every other character is escaped.
 */
export function windowsLauncher({ node, runner, config }) {
  const command = JSON.stringify([node, runner, config].map((file) => `"${file}"`).join(' '));
  const ascii = command.replace(
    /[^ -~]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
  return `// Written by the Fauve install wizard (scripts/install.ps1). Run it again to update.
new ActiveXObject('WScript.Shell').Run(${ascii}, 0, true);
`;
}

/** Save it as UTF-16. A trigger that names its user needs no administrator rights. */
export function windowsTaskXml({ user, launcher }) {
  return `\ufeff<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Description>Fauve gateway, written by the Fauve install wizard</Description>
  </RegistrationInfo>
  <Triggers>
    <LogonTrigger>
      <Enabled>true</Enabled>
      <UserId>${xml(user)}</UserId>
    </LogonTrigger>
  </Triggers>
  <Principals>
    <Principal id="Author">
      <UserId>${xml(user)}</UserId>
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>LeastPrivilege</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>StopExisting</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Priority>5</Priority>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>%SystemRoot%\\System32\\wscript.exe</Command>
      <Arguments>//B //Nologo //E:JScript ${xml(`"${launcher}"`)}</Arguments>
    </Exec>
  </Actions>
</Task>
`;
}

function authHeaders(token) {
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export async function gatewayHealth({ fetch, port, token, timeoutMs = 3_000 }) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/health`, {
      headers: { Accept: 'application/json', ...authHeaders(token) },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.status === 401) {
      return { up: true, version: null };
    }
    const body = await res.json().catch(() => null);
    if (res.status === 200 && body?.ok === true) {
      return { up: true, version: typeof body.version === 'string' ? body.version : null };
    }
    return { up: false, reason: `GET /health answered ${res.status}` };
  } catch (error) {
    return { up: false, reason: error?.cause?.code ?? error?.name ?? 'no answer' };
  }
}

export async function waitForGateway({ fetch, port, token, deadlineMs, sleep, now = Date.now }) {
  const end = now() + deadlineMs;
  let last = { up: false, reason: 'not tried' };
  while (now() < end) {
    last = await gatewayHealth({ fetch, port, token });
    if (last.up) {
      return last;
    }
    await sleep(1_000);
  }
  return last;
}

export async function setupPreferredName({ fetch, port, token, ask }) {
  const url = `http://127.0.0.1:${port}/v1/settings`;
  const headers = { Accept: 'application/json', ...authHeaders(token) };
  const settings = async (patch) => {
    const response = await fetch(url, {
      method: patch ? 'PATCH' : 'GET',
      redirect: 'error',
      headers: patch ? { ...headers, 'Content-Type': 'application/json' } : headers,
      body: patch ? JSON.stringify(patch) : undefined,
      signal: AbortSignal.timeout(5_000),
    });
    return response.ok ? response.json() : null;
  };
  const current = await settings().catch(() => null);
  if (current?.preferredName !== null) return;
  const preferredName = (
    await ask('What should your agents call you? (first name or nickname, optional)', '')
  ).trim();
  if (!preferredName) return;
  const saved = await settings({ preferredName }).catch(() => null);
  return saved?.preferredName === preferredName;
}

export async function requestPairingCode({ fetch, port, token, timeoutMs = 10_000 }) {
  let res;
  try {
    res = await fetch(`http://127.0.0.1:${port}/v1/pairing`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        ...authHeaders(token),
      },
      body: JSON.stringify(pairingRequest),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    return {
      ok: false,
      code: 'gateway_unreachable',
      message: `The gateway at http://127.0.0.1:${port} did not answer (${error?.cause?.code ?? error?.name ?? 'no answer'}). Is it running?`,
    };
  }
  const body = await res.json().catch(() => null);
  if (res.status === 401 || res.status === 403) {
    return {
      ok: false,
      code: 'unauthorized',
      message: token
        ? 'The gateway refused FAUVE_GATEWAY_TOKEN. Check that it is the token the gateway runs with.'
        : 'The gateway wants a token: run again with FAUVE_GATEWAY_TOKEN set to the gateway token, or pair from Settings › This server › Pair a phone.',
    };
  }
  if (res.status !== 200 && res.status !== 201) {
    const reason = typeof body?.error?.message === 'string' ? `: ${body.error.message}` : '';
    return {
      ok: false,
      code: 'refused',
      message: `The gateway refused the pairing request (${res.status}${reason}).`,
    };
  }
  if (
    typeof body?.code !== 'string' ||
    !pairingCodePattern.test(body.code) ||
    typeof body.expiresAt !== 'string' ||
    Number.isNaN(Date.parse(body.expiresAt))
  ) {
    return {
      ok: false,
      code: 'invalid_reply',
      message: 'The gateway sent an invalid pairing code.',
    };
  }
  return { ok: true, code: body.code, expiresAt: body.expiresAt };
}

export function minutesLeft(expiresAt, now = Date.now()) {
  return Math.max(0, Math.round((Date.parse(expiresAt) - now) / 60_000));
}
