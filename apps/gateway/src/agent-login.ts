import { spawn, type ChildProcess, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { AcpConnection, AcpRequestError } from './acp-connection.js';
import { allowlistedEnv, prepareGatewayFolder } from './acp-provider.js';
import { isolatedAgentEnv, type AgentEntry } from './agent-catalog.js';
import { isRecord } from './claude-provider.js';
import { LoginStatusCache } from './login-status-cache.js';
import { spawnTarget } from './path-lookup.js';
import { printable } from './printable.js';

export type AgentLoginOutcome =
  | {
      readonly kind: 'started';
      readonly url: string;
      readonly needsCode?: boolean;
      readonly userCode?: string;
    }
  | { readonly kind: 'signed-in' }
  | { readonly kind: 'unknown' }
  | { readonly kind: 'none' }
  | { readonly kind: 'failed'; readonly message: string };

export type AgentLogins = {
  supports(agentId: string): boolean;
  start(agentId: string, flow?: 'device'): Promise<AgentLoginOutcome>;
  finish(agentId: string, code: string): Promise<AgentLoginOutcome>;
  wait?(agentId: string): Promise<AgentLoginOutcome>;
  cancel(agentId: string): void;
  status(agentId: string, fresh?: boolean): Promise<boolean | null>;
  renew(agentId: string): Promise<boolean | null>;
  close(): void;
};

export type AgentLoginOptions = {
  readonly entries: readonly AgentEntry[];
  readonly resolve: (command: string) => string | null;
  readonly root: string;
  readonly onSignedIn?: (agentId: string) => void;
  readonly spawnImpl?: typeof spawn;
  readonly urlTimeoutMs?: number;
  readonly codeTimeoutMs?: number;
  readonly waitMs?: number;
  readonly statusTimeoutMs?: number;
  readonly renewTimeoutMs?: number;
};

type Running = {
  readonly child: ChildProcessWithoutNullStreams;
  readonly exited: Promise<number | null>;
  deviceResult?: Promise<AgentLoginOutcome>;
  output: string;
  finishing: boolean;
  readonly expiry: NodeJS.Timeout;
};

const maxOutputChars = 16_384;
const urlPattern = /https:\/\/[^\s"'<>]+(?=\s)/;
const promptPrefix = /^.*?>\s*/;

export function agentLogins(options: AgentLoginOptions): AgentLogins {
  const running = new Map<string, Running>();
  const statuses = new LoginStatusCache();
  const checking = new Set<ChildProcess>();
  const renewing = new Map<string, Promise<boolean | null>>();
  const spawnImpl = options.spawnImpl ?? spawn;

  const cliEnv = (entry: AgentEntry, cwd: string): Record<string, string> => ({
    ...allowlistedEnv(),
    ...entry.env,
    ...isolatedAgentEnv(options.root, entry),
    PWD: cwd,
    BROWSER: process.platform === 'win32' ? 'none' : '/usr/bin/true',
  });

  const locate = (agentId: string): { entry: AgentEntry; command: string } | null => {
    const entry = options.entries.find((candidate) => candidate.id === agentId);
    if (entry?.login === undefined) {
      return null;
    }
    const command = options.resolve(entry.command);
    return command === null ? null : { entry, command };
  };

  const stop = (agentId: string): void => {
    const login = running.get(agentId);
    if (login === undefined) {
      return;
    }
    running.delete(agentId);
    clearTimeout(login.expiry);
    if (login.child.exitCode === null && login.child.signalCode === null) {
      login.child.kill('SIGTERM');
    }
  };

  const end = (agentId: string, login: Running): void => {
    if (running.get(agentId) === login) {
      stop(agentId);
      return;
    }
    clearTimeout(login.expiry);
    if (login.child.exitCode === null && login.child.signalCode === null) {
      login.child.kill('SIGTERM');
    }
  };

  const pageUrl = (output: string, hosts: readonly string[]): string | null => {
    const found = urlPattern.exec(output)?.[0];
    if (found === undefined) {
      return null;
    }
    try {
      const url = new URL(found);
      const host = url.hostname.toLowerCase();
      return url.protocol === 'https:' &&
        !url.username &&
        !url.password &&
        !url.port &&
        hosts.some((allowed) => host === allowed || host.endsWith(`.${allowed}`))
        ? url.toString()
        : null;
    } catch {
      return null;
    }
  };

  const start = async (agentId: string): Promise<AgentLoginOutcome> => {
    const found = locate(agentId);
    if (found === null) {
      return { kind: 'unknown' };
    }
    const { entry, command } = found;
    const login = entry.login;
    if (login === undefined) {
      return { kind: 'unknown' };
    }
    stop(agentId);
    statuses.delete(agentId);
    const cwd = prepareGatewayFolder(options.root, '_models');
    const target = spawnTarget(command, login.args);
    const child = spawnImpl(target.command, [...target.args], {
      cwd,
      env: cliEnv(entry, cwd),
      stdio: ['pipe', 'pipe', 'pipe'],
      ...(target.windowsHide === true ? { windowsHide: true } : {}),
      ...(target.windowsVerbatimArguments === true ? { windowsVerbatimArguments: true } : {}),
    }) as ChildProcessWithoutNullStreams;
    const exited = new Promise<number | null>((resolve) => {
      child.on('error', () => resolve(null));
      child.on('close', (code) => resolve(code));
    });
    const entryState: Running = {
      child,
      exited,
      output: '',
      finishing: false,
      expiry: setTimeout(() => end(agentId, entryState), options.waitMs ?? 10 * 60_000),
    };
    entryState.expiry.unref();
    running.set(agentId, entryState);
    child.stdin.on('error', () => undefined);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    const url = await new Promise<string | null>((resolve) => {
      const timer = setTimeout(() => resolve(null), options.urlTimeoutMs ?? 20_000);
      const read = (chunk: string): void => {
        entryState.output = (entryState.output + chunk).slice(-maxOutputChars);
        const page = pageUrl(entryState.output, login.urlHosts);
        if (page !== null) {
          clearTimeout(timer);
          resolve(page);
        }
      };
      child.stdout.on('data', read);
      child.stderr.on('data', read);
      void exited.then(() => {
        clearTimeout(timer);
        resolve(null);
      });
    });
    if (login.deviceCode) {
      const code = url && new URL(url).searchParams.get('user_code');
      if (!url || !code || !/^[A-Za-z0-9-]{1,100}$/.test(code)) {
        end(agentId, entryState);
        return { kind: 'failed', message: `${entry.label} returned no valid device sign-in page` };
      }
      entryState.deviceResult = exited.then(async (status): Promise<AgentLoginOutcome> => {
        if (running.get(agentId) !== entryState) return { kind: 'none' };
        if (status !== 0 || (await freshStatus(agentId)) !== true) {
          return {
            kind: 'failed',
            message: `Could not confirm sign-in to ${entry.label}. Start sign-in again.`,
          };
        }
        if (running.get(agentId) !== entryState) return { kind: 'none' };
        options.onSignedIn?.(agentId);
        return { kind: 'signed-in' };
      });
      return { kind: 'started', url, userCode: code, needsCode: false };
    }
    if (url === null) {
      const message = lastLine(entryState.output) ?? `${entry.command} printed no sign-in page`;
      end(agentId, entryState);
      return { kind: 'failed', message: printable(message).slice(0, 300) };
    }
    void exited.then((code) => {
      if (running.get(agentId) === entryState && !entryState.finishing) {
        end(agentId, entryState);
        statuses.delete(agentId);
        if (code === 0) {
          options.onSignedIn?.(agentId);
        }
      }
    });
    return { kind: 'started', url };
  };

  const sessionStatus = async (
    entry: AgentEntry,
    command: string,
    timeoutMs: number,
  ): Promise<boolean | null> => {
    const cwd = prepareGatewayFolder(options.root, '_models');
    const rpc = new AcpConnection(
      spawnImpl,
      command,
      entry.args,
      { cwd, env: cliEnv(entry, cwd) },
      2_000,
    );
    checking.add(rpc.child);
    const timer = setTimeout(() => rpc.stop(), timeoutMs);
    try {
      await rpc.request('initialize', {
        protocolVersion: 1,
        clientCapabilities: {},
        clientInfo: { name: 'fauve', version: '0.1.0' },
      });
      const session = await rpc.request('session/new', { cwd, mcpServers: [] });
      return isRecord(session) && typeof session['sessionId'] === 'string' ? true : null;
    } catch (error) {
      return error instanceof AcpRequestError && error.authRequired ? false : null;
    } finally {
      clearTimeout(timer);
      checking.delete(rpc.child);
      rpc.stop();
    }
  };

  const readStatus = (
    agentId: string,
    timeoutMs = options.statusTimeoutMs ?? 15_000,
  ): Promise<boolean | null> => {
    const found = locate(agentId);
    const login = found?.entry.login;
    if (found === null || login === undefined) {
      return Promise.resolve(null);
    }
    if (login.deviceCode)
      return sessionStatus(found.entry, found.command, timeoutMs).catch(() => null);
    return new Promise((resolve) => {
      let output = '';
      try {
        const cwd = prepareGatewayFolder(options.root, '_models');
        const target = spawnTarget(found.command, login.statusArgs);
        const child = spawnImpl(target.command, [...target.args], {
          cwd,
          env: cliEnv(found.entry, cwd),
          stdio: ['ignore', 'pipe', 'pipe'],
          ...(target.windowsHide === true ? { windowsHide: true } : {}),
          ...(target.windowsVerbatimArguments === true ? { windowsVerbatimArguments: true } : {}),
        });
        checking.add(child);
        const timer = setTimeout(() => {
          child.kill('SIGTERM');
          resolve(null);
        }, timeoutMs);
        timer.unref();
        child.stdout?.setEncoding('utf8');
        child.stdout?.on('data', (chunk: string) => {
          output = (output + chunk).slice(0, maxOutputChars);
        });
        child.stderr?.resume();
        child.on('error', () => {
          checking.delete(child);
          clearTimeout(timer);
          resolve(null);
        });
        child.on('close', () => {
          checking.delete(child);
          clearTimeout(timer);
          resolve(loggedIn(output));
        });
      } catch {
        resolve(null);
      }
    });
  };

  const freshStatus = (agentId: string, timeoutMs?: number): Promise<boolean | null> => {
    return statuses.set(agentId, readStatus(agentId, timeoutMs));
  };

  const renew = (agentId: string): Promise<boolean | null> => {
    const running = renewing.get(agentId);
    if (running !== undefined) {
      return running;
    }
    const read = freshStatus(agentId, options.renewTimeoutMs ?? 30_000).finally(() =>
      renewing.delete(agentId),
    );
    renewing.set(agentId, read);
    return read;
  };

  const status = (agentId: string, fresh = false): Promise<boolean | null> => {
    const renewal = renewing.get(agentId);
    if (renewal !== undefined) {
      return renewal;
    }
    return statuses.get(agentId, fresh) ?? freshStatus(agentId);
  };

  const finish = async (agentId: string, code: string): Promise<AgentLoginOutcome> => {
    const found = locate(agentId);
    if (found === null) {
      return { kind: 'unknown' };
    }
    const login = running.get(agentId);
    if (login === undefined || login.finishing || found.entry.login?.deviceCode) {
      return { kind: 'none' };
    }
    login.finishing = true;
    const before = login.output.length;
    login.child.stdin.write(`${code}\n`);
    const timeout = new Promise<'timeout'>((resolve) => {
      setTimeout(() => resolve('timeout'), options.codeTimeoutMs ?? 60_000).unref();
    });
    const result = await Promise.race([login.exited, timeout]);
    const said = login.output.slice(Math.max(0, before - 200));
    end(agentId, login);
    if (result === 0) {
      if ((await freshStatus(agentId)) === false) {
        return {
          kind: 'failed',
          message: `${found.entry.label} took the code, but it still reads no sign-in on the host; start it again`,
        };
      }
      options.onSignedIn?.(agentId);
      return { kind: 'signed-in' };
    }
    const message =
      result === 'timeout'
        ? 'The sign-in did not finish in time; start it again'
        : lastLine(said)?.replace(promptPrefix, '') || 'The sign-in failed; start it again';
    return { kind: 'failed', message: printable(masked(message, code)).slice(0, 300) };
  };

  return {
    supports: (agentId) => locate(agentId) !== null,
    start,
    finish,
    async wait(agentId) {
      const login = running.get(agentId);
      if (!login?.deviceResult) return { kind: 'none' };
      const held = new Promise<'held'>((resolve) => {
        setTimeout(() => resolve('held'), options.codeTimeoutMs ?? 60_000).unref();
      });
      const result = await Promise.race([login.deviceResult, held]);
      if (result === 'held') {
        return { kind: 'failed', message: 'Finish signing in on the page, then try again.' };
      }
      end(agentId, login);
      return result;
    },
    cancel: stop,
    status,
    renew,
    close() {
      for (const agentId of [...running.keys()]) {
        stop(agentId);
      }
      for (const child of checking) {
        child.kill('SIGTERM');
      }
      checking.clear();
      statuses.clear();
    },
  };
}

function loggedIn(output: string, now = Date.now()): boolean | null {
  try {
    const parsed: unknown = JSON.parse(output);
    if (typeof parsed !== 'object' || parsed === null || !('loggedIn' in parsed)) {
      return null;
    }
    if (typeof parsed.loggedIn !== 'boolean') {
      return null;
    }
    const expires =
      'loginExpiresAt' in parsed && typeof parsed.loginExpiresAt === 'string'
        ? Date.parse(parsed.loginExpiresAt)
        : Number.NaN;
    return parsed.loggedIn && (Number.isNaN(expires) || expires > now);
  } catch {
    return null;
  }
}

function lastLine(output: string): string | null {
  return (
    output
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .at(-1) ?? null
  );
}

function masked(message: string, code: string): string {
  const head = code.split('#')[0] ?? '';
  const parts = head.length >= 8 && head !== code ? [code, head] : [code];
  return parts.reduce((text, part) => text.split(part).join('***'), message);
}
