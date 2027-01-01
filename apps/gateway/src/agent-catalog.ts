// global skills, hooks, .env) never reaches a golem; a key kept in ~/.vibe/.env does not
import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { promisify } from 'node:util';
import { agentVersionPattern, type AgentSummary, type AgentVersion } from '@fauve/shared';
import { claudeRuntimeEnv, claudeRuntimePackage } from './claude-runtime.js';
import { preparePrivateDir } from './claude-provider.js';
import { AcpModelProvider, allowlistedEnv, prepareGatewayFolder } from './acp-provider.js';
import { agentTurnLimits } from './turn-limits.js';
import { AgentReaper } from './agent-reaper.js';
import { agentSearchPath, resolveOnPath, spawnTarget } from './path-lookup.js';
import {
  antigravityInstallerUrl,
  hostInstaller,
  installHint,
  type AgentInstallResult,
  type InstallDeps,
  type InstallMethod,
} from './agent-install.js';
import type { ModelProvider } from './echo-provider.js';
import { acpArgs, acpRoot } from './select-provider.js';
import { WarmAgents, warmAgentsOptions } from './warm-agents.js';
import { LiveSessions } from './live-sessions.js';
import { entryArgs, primeHelp, type HelpArgsPicker } from './cli-flags.js';
import { claudeBashOutputMaxChars, claudeMaxMcpOutputTokens } from './tool-output.js';

const warmLog = (line: string): void => {
  process.stderr.write(`${line}\n`);
};

export { agentSearchPath, resolveOnPath } from './path-lookup.js';
export type { AgentInstallResult, InstallMethod } from './agent-install.js';

export type AgentEntry = {
  readonly id: string;
  readonly label: string;
  readonly command: string;
  readonly args: readonly string[];
  readonly env: Readonly<Record<string, string>>;
  readonly sessionMode?: string;
  readonly sessionMeta?: Readonly<Record<string, unknown>>;
  readonly uiSkill?: boolean;
  readonly isolated?: boolean;
  readonly isolatedHome?: 'vibe' | 'agy' | 'grok';
  readonly install: InstallMethod | null;
  readonly signIns?: readonly SignInTarget[];
  readonly login?: AgentLoginCommand;
  readonly helpArgs?: HelpArgsPicker;
  readonly onceOnly?: boolean;
  readonly hostSignIn?: string;
  readonly acpLogin?: AgentAcpLogin;
};

export type AgentAcpLogin = {
  readonly methodId: string;
  readonly urlHosts: readonly string[];
};

export type AgentLoginCommand = {
  readonly args: readonly string[];
  readonly urlHosts: readonly string[];
} & (
  | { readonly deviceCode: true }
  | { readonly deviceCode?: false; readonly statusArgs: readonly string[] }
);

export type SignInTarget = {
  readonly id: string;
  readonly label: string;
  readonly keyUrl: string;
};

const opencodeRules = {
  '*': 'ask',
  read: { '*': 'allow', '*.env': 'ask', '*.env.*': 'ask' },
  glob: 'allow',
  grep: 'allow',
  list: 'allow',
};
const opencodeEnv = {
  OPENCODE_CONFIG_CONTENT: JSON.stringify({
    permission: opencodeRules,
    default_agent: 'build',
    agent: Object.fromEntries(
      ['build', 'plan', 'general', 'explore'].map((name) => [name, { permission: opencodeRules }]),
    ),
    websearch: { provider: 'tinyfish' },
  }),
  OPENCODE_PERMISSION: JSON.stringify(opencodeRules),
  OPENCODE_DISABLE_PROJECT_CONFIG: '1',
  OPENCODE_PURE: '1',
  OPENCODE_DISABLE_EXTERNAL_SKILLS: '1',
};

export function privateConfigEnv(root: string): Record<string, string> {
  return { XDG_CONFIG_HOME: prepareGatewayFolder(root, '_config') };
}

export function privateHomeEnv(
  root: string,
  home: NonNullable<AgentEntry['isolatedHome']>,
): Record<string, string> {
  if (home === 'grok') {
    const dir = prepareGatewayFolder(root, '_grok');
    return { HOME: dir, USERPROFILE: dir, GROK_HOME: preparePrivateDir(path.join(dir, '.grok')) };
  }
  return home === 'vibe'
    ? { VIBE_HOME: prepareGatewayFolder(root, '_vibe') }
    : { HOME: prepareGatewayFolder(root, '_home') };
}

export function isolatedAgentEnv(
  root: string,
  entry: Pick<AgentEntry, 'isolated' | 'isolatedHome'>,
): Record<string, string> {
  if (entry.isolated !== true) {
    return {};
  }
  return {
    ...privateConfigEnv(root),
    ...(entry.isolatedHome === undefined ? {} : privateHomeEnv(root, entry.isolatedHome)),
  };
}

export function golemClaudeSettings(home: string): Readonly<Record<string, unknown>> {
  return {
    disableClaudeAiConnectors: true,
    bashOutputMaxChars: claudeBashOutputMaxChars,
    claudeMdExcludes: [
      path.join(home, 'CLAUDE.md'),
      path.join(home, 'CLAUDE.local.md'),
      path.join(home, '.claude', 'CLAUDE.md'),
      path.join(home, '.claude', 'rules', '**'),
    ],
  };
}

function claudeEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  return { MAX_MCP_OUTPUT_TOKENS: claudeMaxMcpOutputTokens, ...claudeRuntimeEnv(env) };
}

export const knownAgents: readonly AgentEntry[] = [
  {
    id: 'claude',
    label: 'Claude Code',
    command: 'claude-agent-acp',
    args: [],
    get env() {
      return claudeEnv(process.env);
    },
    sessionMode: 'default',
    sessionMeta: {
      claudeCode: {
        options: {
          settingSources: ['project'],
          disallowedTools: ['Workflow', 'ScheduleWakeup', 'ReportFindings'],
          settings: golemClaudeSettings(homedir()),
        },
      },
    },
    uiSkill: true,
    install: { kind: 'npm', package: '@agentclientprotocol/claude-agent-acp' },
    login: {
      args: ['--cli', 'auth', 'login', '--claudeai'],
      urlHosts: ['claude.com', 'claude.ai', 'anthropic.com'],
      statusArgs: ['--cli', 'auth', 'status', '--json'],
    },
  },
  {
    id: 'opencode',
    label: 'OpenCode',
    command: 'opencode',
    args: ['acp'],
    env: opencodeEnv,
    isolated: true,
    install: { kind: 'npm', package: '@opencode/cli', replaces: ['opencode-ai'] },
    signIns: [{ id: 'opencode-go', label: 'OpenCode Go', keyUrl: 'https://opencode.ai/go' }],
  },
  {
    id: 'codex',
    label: 'Codex',
    command: 'codex-acp',
    args: [],
    env: { INITIAL_AGENT_MODE: 'read-only' },
    install: { kind: 'npm', package: '@agentclientprotocol/codex-acp' },
  },
  {
    id: 'antigravity',
    label: 'Antigravity',
    command: 'agy',
    args: ['acp', '--process-per-session'],
    env: { NO_BROWSER: 'true' },
    isolated: true,
    isolatedHome: 'agy',
    onceOnly: true,
    install: {
      kind: 'script',
      url: antigravityInstallerUrl,
      hint: 'curl -fsSL https://antigravity.google/cli/install.sh | bash',
      updateArgs: ['update'],
    },
    hostSignIn: 'Sign in from Providers, or run agy acp --login on the host.',
  },
  {
    id: 'vibe',
    label: 'Mistral Vibe',
    command: 'vibe-acp',
    args: [],
    isolated: true,
    isolatedHome: 'vibe',
    env: {
      VIBE_ENABLE_CONNECTORS: 'false',
      VIBE_DEFAULT_APPROVAL_POLICY: 'ask',
    },
    sessionMode: 'ask',
    onceOnly: true,
    install: { kind: 'uv-tool', package: 'mistral-vibe', python: '3.14' },
    hostSignIn: 'Sign it in from Providers, or run vibe --setup on the host.',
    acpLogin: { methodId: 'browser-auth-delegated', urlHosts: ['mistral.ai'] },
  },
  {
    id: 'grok',
    label: 'Grok',
    command: 'grok',
    args: ['agent', 'stdio'],
    env: { GROK_MEMORY: '0' },
    isolated: true,
    isolatedHome: 'grok',
    sessionMeta: { yoloMode: false, autoMode: false },
    install: { kind: 'npm', package: '@xai-official/grok' },
    hostSignIn: 'Sign in to Grok from Providers on this gateway.',
    login: {
      args: ['login', '--device-auth'],
      urlHosts: ['accounts.x.ai', 'auth.x.ai'],
      deviceCode: true,
    },
  },
];

export type AgentResolution =
  | { readonly kind: 'ready'; readonly provider: ModelProvider }
  | { readonly kind: 'missing'; readonly label: string; readonly reason?: string }
  | { readonly kind: 'unknown' };

export type AgentCatalog = {
  list(): AgentSummary[];
  install?(id: string): Promise<AgentInstallResult>;
  versions?(): Promise<AgentVersion[]>;
  has(id: string): boolean;
  resolve(id: string): AgentResolution;
  forget?(botId?: string): void;
  signInAdvice?(id: string): string | null;
};

export function agentCatalog(
  env: NodeJS.ProcessEnv,
  root = acpRoot(env),
  warm = new WarmAgents({ ...warmAgentsOptions(env), log: warmLog }),
  live = new LiveSessions(),
  reaper = new AgentReaper({ capMs: agentTurnLimits(env).jobMaxMs, log: warmLog }),
  installDeps: InstallDeps = {},
): AgentCatalog {
  const custom = env.FAUVE_ACP_COMMAND?.trim() ?? '';
  const limits = agentTurnLimits(env);
  const entries = (): readonly AgentEntry[] => {
    return custom === ''
      ? knownAgents
      : [
          ...knownAgents,
          {
            id: 'custom',
            label: `Custom (${path.basename(custom)})`,
            command: custom,
            args: acpArgs(env.FAUVE_ACP_ARGS),
            env: {},
            install: null,
          },
        ];
  };
  const pathEnv = (): string => agentSearchPath(env);
  const installed = (entry: AgentEntry): boolean =>
    resolveOnPath(entry.command, pathEnv()) !== null;
  const installs = new Map<string, Promise<AgentInstallResult>>();
  const registry = registryLookup(env);
  const installer = hostInstaller(env, installDeps);
  const prime = (entry: AgentEntry): void => {
    const command = entry.helpArgs === undefined ? null : resolveOnPath(entry.command, pathEnv());
    if (command !== null) {
      void primeHelp(command);
    }
  };
  for (const entry of entries()) {
    prime(entry);
  }
  return {
    list: () =>
      entries().map((entry) => ({
        id: entry.id,
        label: entry.label,
        installed: installed(entry),
        installHint: installHint(entry.install),
        installable: entry.install !== null,
        ...(entry.install === null ? {} : { installMethod: entry.install.kind }),
      })),
    install(id) {
      const entry = entries().find((candidate) => candidate.id === id);
      const method = entry?.install ?? null;
      if (entry === undefined || method === null) {
        return Promise.resolve({ kind: 'unknown' });
      }
      const running = installs.get(id);
      if (running !== undefined) {
        return running;
      }
      const target =
        entry.isolatedHome === 'grok'
          ? hostInstaller(
              { ...env, GROK_HOME: privateHomeEnv(root, 'grok').GROK_HOME },
              installDeps,
            )
          : installer;
      const job = target
        .install(method, entry.command, entry.label)
        .then((result) => {
          if (result.kind === 'installed') {
            registry.forget(id);
            if (id === 'claude') registry.forget(claudeRuntimePackage);
            warm.clear();
            prime(entry);
          }
          return result;
        })
        .finally(() => installs.delete(id));
      installs.set(id, job);
      return job;
    },
    versions: () =>
      Promise.all(
        entries()
          .filter(
            (entry): entry is AgentEntry & { install: InstallMethod } => entry.install !== null,
          )
          .map(async ({ id, command, install }) => {
            const binary = resolveOnPath(command, pathEnv());
            if (binary === null) {
              return { id, version: null, latest: null };
            }
            const [version, latest] = await Promise.all([
              installedVersion(binary, install, env, root),
              registry.latest(id, install),
            ]);
            // The adapter and the CLI it bundles have independent release schedules.
            if (
              id === 'claude' &&
              version !== null &&
              version === latest &&
              !env.CLAUDE_CODE_EXECUTABLE?.trim()
            ) {
              const [cli, published] = await Promise.all([
                claudeVersion(binary, env),
                registry.latest(claudeRuntimePackage, {
                  kind: 'npm',
                  package: claudeRuntimePackage,
                }),
              ]);
              return { id, version: cli, latest: published };
            }
            return { id, version, latest };
          }),
      ),
    has: (id) => entries().some((entry) => entry.id === id),
    forget: (botId) => warm.clear(botId),
    signInAdvice: (id) => entries().find((entry) => entry.id === id)?.hostSignIn ?? null,
    resolve(id) {
      const entry = entries().find((candidate) => candidate.id === id);
      if (entry === undefined) {
        return { kind: 'unknown' };
      }
      const command = resolveOnPath(entry.command, pathEnv());
      if (command === null) {
        return { kind: 'missing', label: entry.label };
      }
      let picked: ReturnType<typeof entryArgs>;
      try {
        picked = entryArgs(entry, command);
      } catch (error) {
        const reason = error instanceof Error ? error.message : `${entry.label} cannot run`;
        warmLog(`agent ${entry.id}: ${reason}`);
        return { kind: 'missing', label: entry.label, reason };
      }
      return {
        kind: 'ready',
        provider: new AcpModelProvider({
          command,
          args: picked.args,
          ...(picked.serverArgs === undefined ? {} : { serverArgs: picked.serverArgs }),
          env:
            entry.isolated === true
              ? { ...entry.env, ...isolatedAgentEnv(root, entry) }
              : entry.id === 'claude'
                ? claudeEnv(env)
                : entry.env,
          ...(entry.isolated === true ? { envAllowlist: true, onceOnly: true } : {}),
          ...(entry.onceOnly === true ? { onceOnly: true } : {}),
          ...(entry.sessionMode === undefined ? {} : { sessionMode: entry.sessionMode }),
          ...(entry.sessionMeta === undefined ? {} : { sessionMeta: entry.sessionMeta }),
          ...(entry.uiSkill === true ? { uiSkill: true } : {}),
          root,
          label: entry.label,
          ...(entry.id === 'claude'
            ? {
                definitionMeta: {
                  disableBuiltInTools: true,
                  claudeCode: {
                    options: {
                      settingSources: ['project'],
                      settings: golemClaudeSettings(homedir()),
                      tools: [],
                      persistSession: false,
                      promptSuggestions: false,
                      systemPrompt:
                        'You answer short definition questions in the user’s language. Give the definition immediately in plain text, then a short example if useful. No tools, actions or progress reports. If unsure, say so.',
                    },
                  },
                },
              }
            : {}),
          prewarm: true,
          reuseConfig: entry.id === 'vibe',
          ...(entry.id === 'vibe'
            ? {
                briefQuestions: true,
                redirectCorrections: true,
                routerEnv: {
                  VIBE_EXPERIMENTAL_MINIMAL_HARNESS_PROMPT: 'true',
                  VIBE_INCLUDE_PROJECT_CONTEXT: 'false',
                  VIBE_ENABLE_SUBAGENTS: 'false',
                  VIBE_ENABLE_BACKGROUND_PROCESSES: 'false',
                  VIBE_SESSION_LOGGING__GENERATE_TITLES: 'false',
                  VIBE_DISABLED_TOOLS: '["*"]',
                },
              }
            : {}),
          idleTimeoutMs: limits.idleMs,
          maxTurnMs: limits.maxMs,
          warm,
          live,
          reaper,
        }),
      };
    },
  };
}

const viewTimeoutMs = 20_000;
const latestTtlMs = 60 * 60_000;
const failedTtlMs = 5 * 60_000;
const manifestDepth = 6;

function packageVersion(command: string, pkg: string): string | null {
  let dir: string;
  try {
    dir = path.dirname(realpathSync(command));
  } catch {
    return null;
  }
  const direct = readManifest(path.join(dir, 'node_modules', ...pkg.split('/'), 'package.json'));
  if (direct?.name === pkg) {
    return checkedVersion(direct.version);
  }
  for (let depth = 0; depth < manifestDepth; depth += 1) {
    const manifest = readManifest(path.join(dir, 'package.json'));
    if (manifest?.name === pkg) {
      return checkedVersion(manifest.version);
    }
    const parent = path.dirname(dir);
    if (parent === dir) {
      return null;
    }
    dir = parent;
  }
  return null;
}

function readManifest(file: string): { name?: unknown; version?: unknown } | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
    return typeof parsed === 'object' && parsed !== null ? parsed : null;
  } catch {
    return null;
  }
}

const run = promisify(execFile);

function runCommand(
  command: string,
  args: readonly string[],
  options: {
    readonly env: NodeJS.ProcessEnv;
    readonly timeout: number;
    readonly maxBuffer: number;
  },
): Promise<{ stdout: string; stderr: string }> {
  const target = spawnTarget(command, args);
  return run(target.command, [...target.args], {
    ...options,
    ...(target.windowsHide === true ? { windowsHide: true } : {}),
    ...(target.windowsVerbatimArguments === true ? { windowsVerbatimArguments: true } : {}),
  });
}

function checkedVersion(value: unknown): string | null {
  return typeof value === 'string' && agentVersionPattern.test(value) ? value : null;
}

async function claudeVersion(command: string, env: NodeJS.ProcessEnv): Promise<string | null> {
  try {
    const { stdout } = await runCommand(command, ['--cli', '--version'], {
      env: { ...allowlistedEnv(env), ...claudeRuntimeEnv(env) },
      timeout: 5000,
      maxBuffer: 4096,
    });
    return checkedVersion(stdout.trim().split(/\s+/)[0]);
  } catch {
    return null;
  }
}

async function installedVersion(
  command: string,
  method: InstallMethod,
  env: NodeJS.ProcessEnv,
  root: string,
): Promise<string | null> {
  if (method.kind === 'npm') {
    return packageVersion(command, method.package);
  }
  try {
    const vibe = method.kind === 'uv-tool';
    const dir = path.dirname(realpathSync(command));
    const file = vibe ? (resolveOnPath('vibe', dir) ?? path.join(dir, 'vibe')) : command;
    const { stdout } = await runCommand(file, ['--version'], {
      env: { ...allowlistedEnv(env), ...privateHomeEnv(root, vibe ? 'vibe' : 'agy') },
      timeout: 5_000,
      maxBuffer: 4096,
    });
    const output = stdout.trim();
    return checkedVersion(vibe ? output.replace(/^vibe\s+/i, '') : output);
  } catch {
    return null;
  }
}

function antigravityManifest(): string | null {
  const arch = process.arch === 'x64' ? 'amd64' : process.arch;
  if (arch !== 'amd64' && arch !== 'arm64') {
    return null;
  }
  const musl =
    process.platform === 'linux' &&
    (existsSync('/lib/libc.musl-x86_64.so.1') || existsSync('/lib/libc.musl-aarch64.so.1'));
  const platform = `${process.platform}_${arch}${musl ? '_musl' : ''}`;
  return `https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/${platform}.json`;
}

async function publishedVersion(
  method: InstallMethod,
  env: NodeJS.ProcessEnv,
): Promise<string | null> {
  try {
    if (method.kind === 'npm') {
      const npm = resolveOnPath('npm', agentSearchPath(env));
      if (npm === null) {
        return null;
      }
      const { stdout } = await runCommand(npm, ['view', method.package, 'version'], {
        env,
        timeout: viewTimeoutMs,
        maxBuffer: 64 * 1024,
      });
      return checkedVersion(stdout.trim());
    }
    const url =
      method.kind === 'uv-tool'
        ? `https://pypi.org/pypi/${method.package}/json`
        : antigravityManifest();
    if (url === null) {
      return null;
    }
    const response = await fetch(url, { signal: AbortSignal.timeout(8_000) });
    if (!response.ok) {
      return null;
    }
    const data = (await response.json()) as { version?: unknown; info?: { version?: unknown } };
    return checkedVersion(method.kind === 'uv-tool' ? data.info?.version : data.version);
  } catch {
    return null;
  }
}

function registryLookup(env: NodeJS.ProcessEnv) {
  const cache = new Map<string, { result: Promise<string | null>; expires: number }>();
  return {
    latest(id: string, method: InstallMethod): Promise<string | null> {
      const cached = cache.get(id);
      if (cached !== undefined && Date.now() < cached.expires) {
        return cached.result;
      }
      const result = publishedVersion(method, env);
      const entry = { result, expires: Infinity };
      cache.set(id, entry);
      void result.then((version) => {
        entry.expires = Date.now() + (version === null ? failedTtlMs : latestTtlMs);
      });
      return result;
    },
    forget: (id: string) => cache.delete(id),
  };
}
