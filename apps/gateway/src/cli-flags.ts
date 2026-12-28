import { execFile, spawnSync } from 'node:child_process';
import { realpathSync, statSync } from 'node:fs';
import { childEnv } from './claude-provider.js';
import { spawnTarget } from './path-lookup.js';

export type HelpArgs = {
  readonly args: readonly string[];
  readonly serverArgs?: (names: readonly string[]) => readonly string[];
};

export type HelpArgsPicker = (help: string) => HelpArgs | string;

export type ArgsEntry = {
  readonly label: string;
  readonly args: readonly string[];
  readonly helpArgs?: HelpArgsPicker;
};

export type HelpReader = (command: string) => string;

const helpTimeoutMs = 30_000;
const helpMaxBytes = 1_048_576;
const helpCache = new Map<string, string>();
const lastHelp = new Map<string, string>();
const priming = new Map<string, Promise<void>>();

function binaryKey(command: string): string {
  try {
    const real = realpathSync(command);
    const stat = statSync(real);
    return `${real}:${stat.size}:${stat.mtimeMs}`;
  } catch {
    return command;
  }
}

function realPath(command: string): string {
  try {
    return realpathSync(command);
  } catch {
    return command;
  }
}

function keep(command: string, key: string, text: string): void {
  helpCache.set(key, text);
  lastHelp.set(realPath(command), text);
}

export const readHelp: HelpReader = (command) => {
  const key = binaryKey(command);
  const cached = helpCache.get(key);
  if (cached !== undefined) {
    return cached;
  }
  const previous = lastHelp.get(realPath(command));
  if (previous !== undefined) {
    void primeHelp(command);
    return previous;
  }
  const target = spawnTarget(command, ['--help']);
  const result = spawnSync(target.command, [...target.args], {
    env: childEnv(),
    encoding: 'utf8',
    timeout: helpTimeoutMs,
    maxBuffer: helpMaxBytes,
    stdio: ['ignore', 'pipe', 'pipe'],
    ...(target.windowsHide === true ? { windowsHide: true } : {}),
    ...(target.windowsVerbatimArguments === true ? { windowsVerbatimArguments: true } : {}),
  });
  if (result.error !== undefined) {
    throw new Error(`${command} --help could not run: ${result.error.message}`);
  }
  const text = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
  keep(command, key, text);
  return text;
};

export function primeHelp(command: string): Promise<void> {
  const key = binaryKey(command);
  if (helpCache.has(key)) {
    return Promise.resolve();
  }
  const running = priming.get(key);
  if (running !== undefined) {
    return running;
  }
  const read = new Promise<void>((resolve) => {
    let target: ReturnType<typeof spawnTarget>;
    try {
      target = spawnTarget(command, ['--help']);
    } catch {
      priming.delete(key);
      resolve();
      return;
    }
    execFile(
      target.command,
      [...target.args],
      {
        env: childEnv(),
        encoding: 'utf8',
        timeout: helpTimeoutMs,
        maxBuffer: helpMaxBytes,
        ...(target.windowsHide === true ? { windowsHide: true } : {}),
        ...(target.windowsVerbatimArguments === true ? { windowsVerbatimArguments: true } : {}),
      },
      (error, stdout, stderr) => {
        if (error === null || typeof error.code === 'number') {
          keep(command, key, `${stdout}\n${stderr}`);
        }
        priming.delete(key);
        resolve();
      },
    );
  });
  priming.set(key, read);
  return read;
}

export function clearHelpCache(): void {
  helpCache.clear();
  lastHelp.clear();
  priming.clear();
}

export function entryArgs(
  entry: ArgsEntry,
  command: string,
  help: HelpReader = readHelp,
): { readonly args: readonly string[]; readonly serverArgs?: HelpArgs['serverArgs'] } {
  if (entry.helpArgs === undefined) {
    return { args: entry.args };
  }
  const picked = entry.helpArgs(help(command));
  if (typeof picked === 'string') {
    throw new Error(picked);
  }
  return {
    args: [...entry.args, ...picked.args],
    ...(picked.serverArgs === undefined ? {} : { serverArgs: picked.serverArgs }),
  };
}

export function helpLists(help: string, flag: string): boolean {
  const escaped = flag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^[ \\t]*(?:-[A-Za-z0-9], )?${escaped}(?=[ \\t]|$)`, 'm').test(help);
}
