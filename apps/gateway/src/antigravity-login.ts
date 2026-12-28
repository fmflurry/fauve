import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { AcpLineReader } from './acp-line.js';
import { prepareGatewayFolder } from './acp-provider.js';
import { isolatedAgentEnv, type AgentEntry } from './agent-catalog.js';
import type { AgentLoginOutcome, AgentLogins } from './agent-login.js';
import { childEnv, stopChild } from './claude-provider.js';
import { LoginStatusCache } from './login-status-cache.js';
import { printable } from './printable.js';

export type AntigravityLoginOptions = {
  readonly entries: readonly AgentEntry[];
  readonly resolve: (command: string) => string | null;
  readonly root: string;
  readonly onSignedIn?: (agentId: string) => void;
  readonly spawnImpl?: typeof spawn;
  readonly urlTimeoutMs?: number;
  readonly codeTimeoutMs?: number;
  readonly waitMs?: number;
  readonly statusTimeoutMs?: number;
};

type Running = {
  readonly child: ChildProcessWithoutNullStreams;
  readonly exited: Promise<number | null>;
  output: string;
  rawOutput: string;
  finishing: boolean;
  readonly expiry: NodeJS.Timeout;
};

const antigravityAgentId = 'antigravity';
const allowedHosts = ['accounts.google.com'] as const;
const maxOutputChars = 32_768;
const urlPattern = /https:\/\/accounts\.google\.com\/[^\s"'<>]+(?=\s)/;
// eslint-disable-next-line no-control-regex -- strips ANSI terminal escape codes from CLI output
const ansiPattern = /\x1b(?:\[[0-9;?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-Z\\-_])/g;
const authWords = /\b(?:auth\w*|login|log in|sign in|api key|no browser)\b/i;
const acpInitializeLine = `${JSON.stringify({
  jsonrpc: '2.0',
  id: 0,
  method: 'initialize',
  params: {
    protocolVersion: 1,
    clientCapabilities: {
      fs: { readTextFile: false, writeTextFile: false },
      terminal: false,
    },
    clientInfo: { name: 'fauve', version: '0.1.0' },
  },
})}\n`;

export function stripAnsi(text: string): string {
  return text.replace(ansiPattern, '');
}

export function extractGoogleAuthUrl(output: string): string | null {
  const clean = stripAnsi(output);
  const found = urlPattern.exec(clean)?.[0];
  if (found === undefined) {
    return null;
  }
  try {
    const url = new URL(found);
    const host = url.hostname.toLowerCase();
    return url.protocol === 'https:' &&
      allowedHosts.some((allowed) => host === allowed || host.endsWith(`.${allowed}`))
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

export function antigravityLogins(options: AntigravityLoginOptions): AgentLogins {
  const running = new Map<string, Running>();
  const statuses = new LoginStatusCache();
  const spawnImpl = options.spawnImpl ?? spawn;

  const locate = (agentId: string): { entry: AgentEntry; command: string } | null => {
    if (agentId !== antigravityAgentId) {
      return null;
    }
    const entry = options.entries.find((candidate) => candidate.id === antigravityAgentId);
    if (entry === undefined) {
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
      stopChild(login.child, 2_000);
    }
  };

  const end = (agentId: string, login: Running): void => {
    if (running.get(agentId) === login) {
      stop(agentId);
      return;
    }
    clearTimeout(login.expiry);
    if (login.child.exitCode === null && login.child.signalCode === null) {
      stopChild(login.child, 2_000);
    }
  };

  const readStatus = (
    agentId: string,
    timeoutMs = options.statusTimeoutMs ?? 15_000,
  ): Promise<boolean | null> => {
    const found = locate(agentId);
    if (found === null) {
      return Promise.resolve(null);
    }
    const cwd = prepareGatewayFolder(options.root, '_models');
    const child = spawnImpl(found.command, [...found.entry.args], {
      cwd,
      env: {
        ...childEnv(),
        ...found.entry.env,
        ...isolatedAgentEnv(options.root, found.entry),
        PWD: cwd,
        NO_BROWSER: 'true',
        BROWSER: '/usr/bin/true',
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    }) as ChildProcessWithoutNullStreams;
    return new Promise((resolve) => {
      let settled = false;
      let probeOutput = '';
      const done = (value: boolean | null): void => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timer);
        if (child.exitCode === null && child.signalCode === null) {
          stopChild(child, 2_000);
        }
        resolve(value);
      };
      const timer = setTimeout(() => done(null), timeoutMs);
      timer.unref();
      child.stdin.on('error', () => undefined);
      child.stderr.resume();
      child.on('error', () => done(null));
      child.on('close', () => done(null));
      const lines = new AcpLineReader(
        1024 * 1024,
        (bytes) => {
          let message: unknown;
          try {
            message = JSON.parse(bytes.toString('utf8'));
          } catch {
            return;
          }
          if (!isRecord(message) || typeof message['id'] !== 'number') {
            return;
          }
          if (message['id'] === 0) {
            if (message['error'] !== undefined) {
              done(null);
              return;
            }
            child.stdin.write(
              `${JSON.stringify({
                jsonrpc: '2.0',
                id: 1,
                method: 'session/new',
                params: { cwd, mcpServers: [] },
              })}\n`,
            );
          } else if (message['id'] === 1) {
            const error = message['error'];
            if (error === undefined) {
              done(true);
              return;
            }
            const code = isRecord(error) ? error['code'] : null;
            const msg =
              isRecord(error) && typeof error['message'] === 'string' ? error['message'] : '';
            done((code === -32000 || code === -32603) && authWords.test(msg) ? false : null);
          }
        },
        () => undefined,
      );
      child.stdout.on('data', (chunk: Buffer) => {
        probeOutput = (probeOutput + chunk.toString('utf8')).slice(-maxOutputChars);
        if (
          extractGoogleAuthUrl(probeOutput) !== null ||
          /Enter the authorization code|paste the authorization code/i.test(stripAnsi(probeOutput))
        ) {
          done(false);
          return;
        }
        lines.push(chunk);
      });
      child.stdin.write(acpInitializeLine);
    });
  };

  const start = async (agentId: string): Promise<AgentLoginOutcome> => {
    const found = locate(agentId);
    if (found === null) {
      return { kind: 'unknown' };
    }
    const { entry, command } = found;
    stop(agentId);
    statuses.delete(agentId);
    const cwd = prepareGatewayFolder(options.root, '_models');
    const env: Record<string, string> = {
      ...childEnv(),
      ...entry.env,
      ...isolatedAgentEnv(options.root, entry),
      PWD: cwd,
      NO_BROWSER: 'true',
      BROWSER: '/usr/bin/true',
    };
    const child = spawnImpl(command, ['acp', '--login'], {
      cwd,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
    }) as ChildProcessWithoutNullStreams;
    let spawnError: string | null = null;
    const exited = new Promise<number | null>((resolve) => {
      child.on('error', (error) => {
        spawnError = error.message;
        resolve(null);
      });
      child.on('close', (code) => resolve(code));
    });
    const entryState: Running = {
      child,
      exited,
      output: '',
      rawOutput: '',
      finishing: false,
      expiry: setTimeout(() => end(agentId, entryState), options.waitMs ?? 5 * 60_000),
    };
    entryState.expiry.unref();
    running.set(agentId, entryState);
    child.stdin.on('error', () => undefined);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');

    const url = await new Promise<string | null>((resolve) => {
      let settled = false;
      const done = (value: string | null): void => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timer);
        child.stdout.off('data', read);
        child.stderr.off('data', read);
        resolve(value);
      };
      const timer = setTimeout(() => done(null), options.urlTimeoutMs ?? 30_000);
      timer.unref();
      const read = (chunk: string): void => {
        entryState.rawOutput = (entryState.rawOutput + chunk).slice(-maxOutputChars);
        entryState.output = stripAnsi(entryState.rawOutput).slice(-maxOutputChars);
        const page = extractGoogleAuthUrl(entryState.output);
        if (page !== null) {
          done(page);
        }
      };
      child.stdout.on('data', read);
      child.stderr.on('data', read);
      void exited.then(() => done(null));
    });

    if (url === null) {
      const message =
        lastLine(entryState.output) ??
        spawnError ??
        `${entry.label} printed no Google sign-in page; update Antigravity CLI or run agy acp --login on the host`;
      end(agentId, entryState);
      return { kind: 'failed', message: printable(message).slice(0, 300) };
    }
    return { kind: 'started', url, needsCode: true };
  };

  const finish = async (agentId: string, code: string): Promise<AgentLoginOutcome> => {
    const found = locate(agentId);
    if (found === null) {
      return { kind: 'unknown' };
    }
    const login = running.get(agentId);
    if (login === undefined || login.finishing) {
      return { kind: 'none' };
    }
    login.finishing = true;
    try {
      login.child.stdin.write(`${code}\n`);
    } catch {
      end(agentId, login);
      return { kind: 'failed', message: 'The sign-in process stopped before taking the code' };
    }

    let recentRaw = '';
    const result = await new Promise<'done' | 'failed' | 'timeout'>((resolve) => {
      let settled = false;
      const onOutput = (chunk: string): void => {
        recentRaw = (recentRaw + chunk).slice(-maxOutputChars);
        const recentClean = stripAnsi(recentRaw);
        if (/Failed to authenticate|Authorization code is required/i.test(recentClean)) {
          done('failed');
        }
      };
      const done = (value: 'done' | 'failed' | 'timeout'): void => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timer);
        login.child.stdout.off('data', onOutput);
        login.child.stderr.off('data', onOutput);
        resolve(value);
      };
      const timer = setTimeout(() => done('timeout'), options.codeTimeoutMs ?? 45_000);
      timer.unref();
      login.child.stdout.on('data', onOutput);
      login.child.stderr.on('data', onOutput);
      void login.exited.then((exitCode) => done(exitCode === 0 ? 'done' : 'failed'));
    });

    const recentOutput = stripAnsi(recentRaw);
    end(agentId, login);
    statuses.delete(agentId);

    if (result === 'failed') {
      const reason = lastLine(recentOutput) ?? 'Google did not accept the authorization code';
      return {
        kind: 'failed',
        message: printable(reason.split(code).join('***')).slice(0, 300),
      };
    }

    const verified = await readStatus(agentId);
    statuses.set(agentId, Promise.resolve(verified));
    if (verified === false) {
      return {
        kind: 'failed',
        message: `${found.entry.label} finished the sign-in, but it still reads no sign-in on the host; start it again`,
      };
    }
    if (result === 'timeout' && verified !== true) {
      return { kind: 'failed', message: `${found.entry.label} sign-in timed out` };
    }
    options.onSignedIn?.(agentId);
    return { kind: 'signed-in' };
  };

  return {
    supports: (agentId) => locate(agentId) !== null,
    start,
    finish,
    cancel: (agentId) => stop(agentId),
    status(agentId, fresh = false) {
      if (locate(agentId) === null) {
        return Promise.resolve(null);
      }
      return statuses.get(agentId, fresh) ?? statuses.set(agentId, readStatus(agentId));
    },
    renew: () => Promise.resolve(null),
    close() {
      for (const agentId of [...running.keys()]) {
        stop(agentId);
      }
      statuses.clear();
    },
  };
}

function lastLine(output: string): string | null {
  return (
    output
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !line.startsWith('https://'))
      .at(-1) ?? null
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
