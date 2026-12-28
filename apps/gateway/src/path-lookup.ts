import { execFileSync } from 'node:child_process';
import { accessSync, constants, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

const windowsExeExts = ['.exe', '.cmd', '.bat', '.com'] as const;
const windowsExeSuffix = /\.(?:exe|cmd|bat|com)$/i;
const windowsBatchSuffix = /\.(?:cmd|bat)$/i;
const cmdShimNodePattern = /"%_prog%"\s+"%dp0%[\\/]([^"\r\n]+\.(?:[cm]?js))"\s+%\*/i;
const cmdShimExePattern = /"%dp0%[\\/]([^"\r\n]+\.exe)"\s+%\*/i;
const plainCmdArg = /^[A-Za-z0-9_\-+=.,:/\\@]+$/;
const maxShimBytes = 8_192;

export type SpawnTarget = {
  readonly command: string;
  readonly args: readonly string[];
  readonly windowsHide?: boolean;
  readonly windowsVerbatimArguments?: boolean;
};

export type ResolveOptions = {
  readonly platform?: NodeJS.Platform;
};

export type SpawnTargetOptions = {
  readonly platform?: NodeJS.Platform;
  readonly node?: string;
  readonly comspec?: string;
};

function isFile(file: string): boolean {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

function executable(file: string, win: boolean): boolean {
  try {
    accessSync(file, win ? constants.R_OK : constants.X_OK);
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

function isAbsolutePath(value: string, win: boolean): boolean {
  return path.isAbsolute(value) || (win && /^[A-Za-z]:[\\/]/.test(value));
}

function candidatesFor(base: string, win: boolean): string[] {
  if (!win) {
    return [base];
  }
  if (windowsExeSuffix.test(base)) {
    return [base];
  }
  return windowsExeExts.map((ext) => `${base}${ext}`);
}

export function envPath(env: NodeJS.ProcessEnv): string {
  if (typeof env.PATH === 'string') {
    return env.PATH;
  }
  for (const [key, value] of Object.entries(env)) {
    if (key.toLowerCase() === 'path' && typeof value === 'string') {
      return value;
    }
  }
  return '';
}

export function withPath(env: NodeJS.ProcessEnv, value: string): NodeJS.ProcessEnv {
  const next: NodeJS.ProcessEnv = {};
  for (const [key, entry] of Object.entries(env)) {
    if (key.toLowerCase() !== 'path') {
      next[key] = entry;
    }
  }
  next.PATH = value;
  return next;
}

export function envHome(env: NodeJS.ProcessEnv): string {
  return env.HOME?.trim() || env.USERPROFILE?.trim() || '';
}

export function resolveOnPath(
  command: string,
  pathEnv: string,
  options: ResolveOptions = {},
): string | null {
  const win = (options.platform ?? process.platform) === 'win32';
  if (isAbsolutePath(command, win)) {
    return candidatesFor(command, win).find((file) => executable(file, win)) ?? null;
  }
  if (command.includes('/') || command.includes('\\') || command.includes(path.sep)) {
    return null;
  }
  const delimiter = win ? ';' : ':';
  for (const dir of pathEnv.split(delimiter)) {
    if (!isAbsolutePath(dir, win)) {
      continue;
    }
    const base = path.join(dir, command);
    const match = candidatesFor(base, win).find((file) => executable(file, win));
    if (match !== undefined) {
      return match;
    }
  }
  return null;
}

function containedChild(dir: string, relative: string): string | null {
  const parts = relative.split(/[\\/]+/).filter((part) => part.length > 0 && part !== '.');
  if (parts.length === 0 || parts.some((part) => part === '..')) {
    return null;
  }
  const resolved = path.resolve(dir, ...parts);
  const root = path.resolve(dir);
  const prefix = root.endsWith(path.sep) ? root : `${root}${path.sep}`;
  if (!resolved.startsWith(prefix) || !isFile(resolved)) {
    return null;
  }
  return resolved;
}

function unwrapWindowsBatch(
  command: string,
  args: readonly string[],
  node: string,
): SpawnTarget | null {
  const dir = path.dirname(command);
  const base = path.basename(command).toLowerCase();
  const siblingNode = path.join(dir, 'node.exe');
  const nodeBin = isFile(siblingNode) ? siblingNode : node;
  if (base === 'npm.cmd' || base === 'npx.cmd') {
    const cli = containedChild(
      dir,
      path.join('node_modules', 'npm', 'bin', base === 'npm.cmd' ? 'npm-cli.js' : 'npx-cli.js'),
    );
    if (cli !== null) {
      return { command: nodeBin, args: [cli, ...args], windowsHide: true };
    }
  }
  let text: string;
  try {
    const stat = statSync(command);
    if (!stat.isFile() || stat.size > maxShimBytes) {
      return null;
    }
    text = readFileSync(command, 'utf8');
  } catch {
    return null;
  }
  const nodeMatch = cmdShimNodePattern.exec(text);
  if (nodeMatch?.[1] !== undefined) {
    const target = containedChild(dir, nodeMatch[1]);
    if (target !== null) {
      return { command: nodeBin, args: [target, ...args], windowsHide: true };
    }
  }
  const exeMatch = cmdShimExePattern.exec(text);
  if (exeMatch?.[1] !== undefined) {
    const target = containedChild(dir, exeMatch[1]);
    if (target !== null) {
      return { command: target, args: [...args], windowsHide: true };
    }
  }
  return null;
}

function quoteCmdArg(value: string): string {
  if (/[\r\n\0]/.test(value)) {
    throw new Error('Command arguments cannot contain line breaks on Windows');
  }
  if (plainCmdArg.test(value)) {
    return value;
  }
  return `"${value.replace(/"/g, '""').replace(/%/g, '%%')}"`;
}

export function spawnTarget(
  command: string,
  args: readonly string[],
  options: SpawnTargetOptions = {},
): SpawnTarget {
  const platform = options.platform ?? process.platform;
  if (platform !== 'win32') {
    return { command, args: [...args] };
  }
  if (!windowsBatchSuffix.test(command)) {
    return { command, args: [...args], windowsHide: true };
  }
  const unwrapped = unwrapWindowsBatch(command, args, options.node ?? process.execPath);
  if (unwrapped !== null) {
    return unwrapped;
  }
  const line = [quoteCmdArg(command), ...args.map(quoteCmdArg)].join(' ');
  return {
    command: options.comspec?.trim() || 'cmd.exe',
    args: ['/d', '/s', '/c', `"${line}"`],
    windowsHide: true,
    windowsVerbatimArguments: true,
  };
}

const uvBinDirs = new Map<string, string | null>();
const uvDirTimeoutMs = 5_000;

export function uvToolBinDir(uv: string, env: NodeJS.ProcessEnv): string | null {
  const cached = uvBinDirs.get(uv);
  if (cached !== undefined) {
    return cached;
  }
  let dir: string | null;
  try {
    const target = spawnTarget(uv, ['tool', 'dir', '--bin']);
    const out = execFileSync(target.command, target.args, {
      env,
      timeout: uvDirTimeoutMs,
      maxBuffer: 64 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
      ...(target.windowsHide === true ? { windowsHide: true } : {}),
      ...(target.windowsVerbatimArguments === true ? { windowsVerbatimArguments: true } : {}),
    })
      .toString()
      .trim();
    dir = isAbsolutePath(out, process.platform === 'win32') && !out.includes('\n') ? out : null;
  } catch {
    dir = null;
  }
  uvBinDirs.set(uv, dir);
  return dir;
}

export function forgetUvToolBinDirs(): void {
  uvBinDirs.clear();
}

let installedUv: string | null = null;
export function rememberInstalledUv(uv: string | null): void {
  installedUv = uv;
}

export function findUv(searchPath: string, options: ResolveOptions = {}): string | null {
  return (
    resolveOnPath('uv', searchPath, options) ??
    (installedUv === null ? null : resolveOnPath(installedUv, '', options))
  );
}

function userBinDirs(env: NodeJS.ProcessEnv, win: boolean): string[] {
  const home = envHome(env);
  return [
    env.UV_TOOL_BIN_DIR?.trim() ?? '',
    env.XDG_BIN_HOME?.trim() ?? '',
    home === '' ? '' : path.join(home, '.local', 'bin'),
  ].filter((dir) => dir !== '' && isAbsolutePath(dir, win));
}

export function agentSearchPath(env: NodeJS.ProcessEnv, options: ResolveOptions = {}): string {
  const win = (options.platform ?? process.platform) === 'win32';
  const delimiter = win ? ';' : ':';
  const own = envPath(env)
    .split(delimiter)
    .filter((dir) => dir !== '');
  const withUser = [...own, ...userBinDirs(env, win)];
  const uv = findUv(withUser.join(delimiter), options);
  const uvBin = uv === null ? null : uvToolBinDir(uv, env);
  const dirs = uvBin === null ? withUser : [...withUser, uvBin];
  return [...new Set(dirs)].join(delimiter);
}
