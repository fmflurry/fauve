import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { claudePrefix, claudeRuntimePackage, managedClaude } from './claude-runtime.js';
import { preparePrivateDir } from './claude-provider.js';
import {
  agentSearchPath,
  findUv as findUvOn,
  forgetUvToolBinDirs,
  rememberInstalledUv,
  resolveOnPath,
  spawnTarget,
  withPath,
} from './path-lookup.js';

export type InstallMethod =
  | { readonly kind: 'npm'; readonly package: string; readonly replaces?: readonly string[] }
  | { readonly kind: 'uv-tool'; readonly package: string; readonly python?: string }
  | {
      readonly kind: 'script';
      readonly url: string;
      readonly hint: string;
      readonly args?: readonly string[];
      readonly updateArgs?: readonly string[];
    };

export type InstallMethodKind = InstallMethod['kind'];

export type AgentInstallResult =
  | { readonly kind: 'installed' }
  | { readonly kind: 'unknown' }
  | { readonly kind: 'failed'; readonly message: string }
  | { readonly kind: 'prerequisite'; readonly tool: string; readonly message: string };

const packagePattern = /^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]{0,213}$/i;
const pythonPattern = /^\d{1,2}\.\d{1,3}$/;
const scriptArgPattern = /^--?[a-z0-9][a-z0-9-]*$|^[a-z0-9][a-z0-9._-]*$/i;

export function validInstallMethod(method: InstallMethod): boolean {
  if (method.kind === 'script') {
    try {
      const parsed = new URL(method.url);
      const argsValid =
        (method.args === undefined || method.args.every((arg) => scriptArgPattern.test(arg))) &&
        (method.updateArgs === undefined ||
          method.updateArgs.every((arg) => scriptArgPattern.test(arg)));
      return (
        parsed.protocol === 'https:' &&
        parsed.username === '' &&
        parsed.password === '' &&
        parsed.hostname !== '' &&
        method.hint.trim() !== '' &&
        argsValid
      );
    } catch {
      return false;
    }
  }
  const names =
    method.kind === 'npm' ? [method.package, ...(method.replaces ?? [])] : [method.package];
  return (
    names.every((name) => packagePattern.test(name)) &&
    (method.kind !== 'uv-tool' || method.python === undefined || pythonPattern.test(method.python))
  );
}

export function installHint(method: InstallMethod | null): string | null {
  if (method === null) {
    return null;
  }
  if (method.kind === 'npm') {
    return `npm install -g ${method.package}`;
  }
  if (method.kind === 'script') {
    return method.hint;
  }
  const python = method.python === undefined ? '' : ` --python ${method.python}`;
  return `uv tool install${python} ${method.package}`;
}

export type RunResult = { readonly ok: true } | { readonly ok: false; readonly message: string };

export type InstallDeps = {
  readonly run?: (
    file: string,
    args: readonly string[],
    env: NodeJS.ProcessEnv,
  ) => Promise<RunResult>;
  readonly download?: (url: string) => Promise<string>;
  readonly brewDirs?: readonly string[];
  readonly platform?: NodeJS.Platform;
};

const installTimeoutMs = 10 * 60_000;
const scriptMaxBytes = 512 * 1024;
export const uvInstallerUrl = 'https://astral.sh/uv/install.sh';
export const uvWindowsInstallerUrl = 'https://astral.sh/uv/install.ps1';
export const antigravityInstallerUrl = 'https://antigravity.google/cli/install.sh';
const defaultBrewDirs = ['/opt/homebrew/bin', '/usr/local/bin'];

function defaultRun(
  file: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv,
): Promise<RunResult> {
  return new Promise((resolve) => {
    let target: ReturnType<typeof spawnTarget>;
    try {
      target = spawnTarget(file, args);
    } catch (error) {
      resolve({ ok: false, message: error instanceof Error ? error.message : String(error) });
      return;
    }
    execFile(
      target.command,
      [...target.args],
      {
        env,
        timeout: installTimeoutMs,
        maxBuffer: 4 * 1024 * 1024,
        ...(target.windowsHide === true ? { windowsHide: true } : {}),
        ...(target.windowsVerbatimArguments === true ? { windowsVerbatimArguments: true } : {}),
      },
      (error, _stdout, stderr) => {
        if (error === null) {
          resolve({ ok: true });
          return;
        }
        const tail = String(stderr).trim().split('\n').slice(-3).join(' ').slice(0, 300);
        resolve({ ok: false, message: tail === '' ? error.message : tail });
      },
    );
  });
}

async function defaultDownload(url: string): Promise<string> {
  const response = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(30_000) });
  if (!response.ok) {
    throw new Error(`${url} answered ${response.status}`);
  }
  const text = await response.text();
  if (text.length > scriptMaxBytes) {
    throw new Error(`${url} is larger than expected`);
  }
  return text;
}

export type Installer = {
  install(method: InstallMethod, command: string, label: string): Promise<AgentInstallResult>;
};

export function hostInstaller(env: NodeJS.ProcessEnv, deps: InstallDeps = {}): Installer {
  const run = deps.run ?? defaultRun;
  const download = deps.download ?? defaultDownload;
  const brewDirs = deps.brewDirs ?? defaultBrewDirs;
  const platform = deps.platform ?? process.platform;
  const win = platform === 'win32';
  const lookup = { platform };
  const delimiter = win ? ';' : ':';
  let uvJob: Promise<string | AgentInstallResult> | null = null;

  const searchPath = (): string => agentSearchPath(env, lookup);
  const installEnv = (extra: Record<string, string> = {}): NodeJS.ProcessEnv => ({
    ...withPath(env, searchPath()),
    ...extra,
  });
  const findUv = (): string | null => findUvOn(searchPath(), lookup);

  const installUvWindows = async (): Promise<string | AgentInstallResult> => {
    const failures: string[] = [];
    const systemRoot = env.SystemRoot?.trim() || env.SYSTEMROOT?.trim() || '';
    const psSearch = [
      searchPath(),
      ...(systemRoot === ''
        ? []
        : [path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0')]),
    ].join(delimiter);
    const powershell =
      resolveOnPath('powershell', psSearch, lookup) ?? resolveOnPath('pwsh', psSearch, lookup);
    if (powershell !== null) {
      let folder: string | null = null;
      try {
        const script = await download(uvWindowsInstallerUrl);
        if (script.trim() === '' || /^\s*</.test(script)) {
          throw new Error('the uv installer is not a PowerShell script');
        }
        folder = mkdtempSync(path.join(tmpdir(), 'fauve-uv-'));
        const file = path.join(folder, 'install.ps1');
        writeFileSync(file, script, { mode: 0o600 });
        const result = await run(
          powershell,
          ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file],
          installEnv({ UV_NO_MODIFY_PATH: '1' }),
        );
        forgetUvToolBinDirs();
        const uv = findUv();
        if (result.ok && uv !== null) {
          rememberInstalledUv(uv);
          return uv;
        }
        failures.push(`Astral installer: ${result.ok ? 'uv is still not found' : result.message}`);
      } catch (error) {
        failures.push(`Astral installer: ${error instanceof Error ? error.message : 'failed'}`);
      } finally {
        if (folder !== null) {
          rmSync(folder, { recursive: true, force: true });
        }
      }
    }
    return {
      kind: 'prerequisite',
      tool: 'uv',
      message:
        `uv is not installed on the host and could not be installed` +
        (failures.length === 0 ? '.' : ` (${failures.join('; ')}).`) +
        ' Install uv on the host (winget install astral-sh.uv), then try again.',
    };
  };

  const installUv = async (): Promise<string | AgentInstallResult> => {
    if (win) {
      return installUvWindows();
    }
    const failures: string[] = [];
    const brew = resolveOnPath('brew', [searchPath(), ...brewDirs].join(delimiter), lookup);
    if (brew !== null) {
      const result = await run(
        brew,
        ['install', 'uv'],
        installEnv({ HOMEBREW_NO_AUTO_UPDATE: '1', HOMEBREW_NO_ENV_HINTS: '1' }),
      );
      forgetUvToolBinDirs();
      const uv = findUv() ?? resolveOnPath('uv', path.dirname(brew), lookup);
      if (result.ok && uv !== null) {
        rememberInstalledUv(uv);
        return uv;
      }
      failures.push(`Homebrew: ${result.ok ? 'uv is still not found' : result.message}`);
    }
    const sh = resolveOnPath('sh', '/bin:/usr/bin', lookup);
    if (sh !== null) {
      let folder: string | null = null;
      try {
        const script = await download(uvInstallerUrl);
        if (!script.startsWith('#!')) {
          throw new Error('the uv installer is not a shell script');
        }
        folder = mkdtempSync(path.join(tmpdir(), 'fauve-uv-'));
        const file = path.join(folder, 'install.sh');
        writeFileSync(file, script, { mode: 0o600 });
        const result = await run(sh, [file], installEnv({ UV_NO_MODIFY_PATH: '1' }));
        forgetUvToolBinDirs();
        const uv = findUv();
        if (result.ok && uv !== null) {
          rememberInstalledUv(uv);
          return uv;
        }
        failures.push(`Astral installer: ${result.ok ? 'uv is still not found' : result.message}`);
      } catch (error) {
        failures.push(`Astral installer: ${error instanceof Error ? error.message : 'failed'}`);
      } finally {
        if (folder !== null) {
          rmSync(folder, { recursive: true, force: true });
        }
      }
    }
    return {
      kind: 'prerequisite',
      tool: 'uv',
      message:
        `uv is not installed on the host and could not be installed` +
        (failures.length === 0 ? '.' : ` (${failures.join('; ')}).`) +
        ' Install uv on the host (brew install uv), then try again.',
    };
  };

  const ensureUv = (): Promise<string | AgentInstallResult> => {
    const found = findUv();
    if (found !== null) {
      return Promise.resolve(found);
    }
    uvJob ??= installUv().finally(() => {
      uvJob = null;
    });
    return uvJob;
  };

  const installNpm = async (
    method: Extract<InstallMethod, { kind: 'npm' }>,
  ): Promise<AgentInstallResult> => {
    const npm = resolveOnPath('npm', searchPath(), lookup);
    if (npm === null) {
      return {
        kind: 'prerequisite',
        tool: 'npm',
        message: 'npm is not on the host PATH. Install Node.js on the host, then try again.',
      };
    }
    const runEnv = installEnv();
    for (const old of method.replaces ?? []) {
      const result = await run(npm, ['uninstall', '-g', old], runEnv);
      if (!result.ok) {
        return { kind: 'failed', message: result.message };
      }
    }
    const result = await run(npm, ['install', '-g', method.package], runEnv);
    if (!result.ok) return { kind: 'failed', message: result.message };
    if (
      method.package === '@agentclientprotocol/claude-agent-acp' &&
      !env.CLAUDE_CODE_EXECUTABLE?.trim()
    ) {
      try {
        const prefix = preparePrivateDir(claudePrefix(env));
        const runtime = await run(
          npm,
          [
            'install',
            '--prefix',
            prefix,
            '--no-save',
            '--no-package-lock',
            claudeRuntimePackage + '@latest',
          ],
          runEnv,
        );
        if (!runtime.ok) return { kind: 'failed', message: runtime.message };
        if (!managedClaude(env, platform))
          return { kind: 'failed', message: 'Claude Code was installed without an executable.' };
      } catch (error) {
        return {
          kind: 'failed',
          message: error instanceof Error ? error.message : 'Claude Code installation failed',
        };
      }
    }
    return { kind: 'installed' };
  };

  const installUvTool = async (
    method: Extract<InstallMethod, { kind: 'uv-tool' }>,
  ): Promise<AgentInstallResult> => {
    const uv = await ensureUv();
    if (typeof uv !== 'string') {
      return uv;
    }
    const args = [
      'tool',
      'install',
      '--upgrade',
      ...(method.python === undefined ? [] : ['--python', method.python]),
      method.package,
    ];
    const result = await run(uv, args, installEnv());
    forgetUvToolBinDirs();
    return result.ok ? { kind: 'installed' } : { kind: 'failed', message: result.message };
  };

  const installScript = async (
    method: Extract<InstallMethod, { kind: 'script' }>,
    command: string,
  ): Promise<AgentInstallResult> => {
    const existing = resolveOnPath(command, searchPath(), lookup);
    if (existing !== null && method.updateArgs !== undefined && method.updateArgs.length > 0) {
      const result = await run(existing, method.updateArgs, installEnv());
      return result.ok ? { kind: 'installed' } : { kind: 'failed', message: result.message };
    }
    const shell =
      resolveOnPath(
        'bash',
        [searchPath(), '/bin:/usr/bin:/opt/homebrew/bin:/usr/local/bin'].join(delimiter),
        lookup,
      ) ?? resolveOnPath('sh', '/bin:/usr/bin', lookup);
    if (shell === null) {
      return {
        kind: 'prerequisite',
        tool: 'bash',
        message: 'bash is not installed on the host.',
      };
    }
    let folder: string | null = null;
    try {
      const script = await download(method.url);
      if (!script.startsWith('#!')) {
        return { kind: 'failed', message: 'the installer is not a shell script' };
      }
      folder = mkdtempSync(path.join(tmpdir(), 'fauve-script-'));
      const file = path.join(folder, 'install.sh');
      writeFileSync(file, script, { mode: 0o600 });
      const result = await run(shell, [file, ...(method.args ?? [])], installEnv());
      return result.ok ? { kind: 'installed' } : { kind: 'failed', message: result.message };
    } catch (error) {
      return {
        kind: 'failed',
        message: error instanceof Error ? error.message : 'installer failed',
      };
    } finally {
      if (folder !== null) {
        rmSync(folder, { recursive: true, force: true });
      }
    }
  };

  return {
    async install(method, command, label) {
      if (!validInstallMethod(method)) {
        return { kind: 'unknown' };
      }
      const result =
        method.kind === 'npm'
          ? await installNpm(method)
          : method.kind === 'uv-tool'
            ? await installUvTool(method)
            : await installScript(method, command);
      if (result.kind !== 'installed') {
        return result;
      }
      if (resolveOnPath(command, searchPath(), lookup) === null) {
        return {
          kind: 'failed',
          message: `${label} was installed, but ${command} is not on the host PATH`,
        };
      }
      return result;
    },
  };
}
