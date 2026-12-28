import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { prepareGatewayFolder } from './acp-provider.js';
import { AcpLineReader } from './acp-line.js';
import { isolatedAgentEnv, type AgentEntry } from './agent-catalog.js';
import type { AgentLoginOutcome, AgentLogins } from './agent-login.js';
import { childEnv, stopChild } from './claude-provider.js';
import { LoginStatusCache } from './login-status-cache.js';
import { spawnTarget } from './path-lookup.js';
import { printable } from './printable.js';

export type AcpLoginOptions = {
  readonly entries: readonly AgentEntry[];
  readonly resolve: (command: string) => string | null;
  readonly root: string;
  readonly onSignedIn?: (agentId: string) => void;
  readonly spawnImpl?: typeof spawn;
  readonly urlTimeoutMs?: number;
  readonly waitMs?: number;
  readonly holdMs?: number;
  readonly statusTimeoutMs?: number;
  readonly fetchImpl?: typeof fetch;
};

class AcpRpc {
  private nextId = 0;
  private readonly pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (error: Error) => void }
  >();
  readonly exited: Promise<number | null>;
  stderr = '';

  constructor(readonly child: ChildProcessWithoutNullStreams) {
    this.exited = new Promise((resolve) => {
      child.on('error', () => resolve(null));
      child.on('close', (code) => resolve(code));
    });
    void this.exited.then(() => this.failAll(new Error(this.lastWords() ?? 'The agent stopped')));
    child.stdin.on('error', () => undefined);
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      this.stderr = (this.stderr + chunk).slice(-4_096);
    });
    const lines = new AcpLineReader(
      1024 * 1024,
      (bytes) => this.read(bytes.toString('utf8')),
      () => undefined,
    );
    child.stdout.on('data', (chunk: Buffer) => lines.push(chunk));
  }

  request(method: string, params: Record<string, unknown>): Promise<unknown> {
    const id = this.nextId;
    this.nextId += 1;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  }

  stop(): void {
    this.failAll(new Error('The sign-in was stopped'));
    if (this.child.exitCode === null && this.child.signalCode === null) {
      stopChild(this.child, 2_000);
    }
  }

  private read(line: string): void {
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    if (!isRecord(message) || typeof message['id'] !== 'number' || 'method' in message) {
      return;
    }
    const waiting = this.pending.get(message['id']);
    if (waiting === undefined) {
      return;
    }
    this.pending.delete(message['id']);
    const error = message['error'];
    if (error !== undefined) {
      const said = isRecord(error) && typeof error['message'] === 'string' ? error['message'] : '';
      waiting.reject(new Error(said || 'The agent refused the request'));
    } else {
      waiting.resolve(message['result']);
    }
  }

  private failAll(error: Error): void {
    for (const waiting of this.pending.values()) {
      waiting.reject(error);
    }
    this.pending.clear();
  }

  private lastWords(): string | null {
    return (
      this.stderr
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0)
        .at(-1) ?? null
    );
  }
}

type LoopbackTarget = {
  readonly port: number;
  readonly path: string;
};

type Running = {
  readonly rpc: AcpRpc;
  readonly done: Promise<AgentLoginOutcome>;
  readonly expiry: NodeJS.Timeout;
  readonly loopback: LoopbackTarget | null;
};

export type VibeAccount = { readonly signedIn: boolean | null; readonly budget?: unknown };

export function acpLogins(options: AcpLoginOptions): AgentLogins & {
  vibeAccount(): Promise<VibeAccount>;
} {
  const running = new Map<string, Running>();
  const statuses = new LoginStatusCache();
  const checking = new Set<AcpRpc>();
  const ended = new Map<string, AgentLoginOutcome>();
  const spawnImpl = options.spawnImpl ?? spawn;
  const fetchImpl = options.fetchImpl ?? fetch;

  const locate = (agentId: string): { entry: AgentEntry; command: string } | null => {
    const entry = options.entries.find((candidate) => candidate.id === agentId);
    if (entry?.acpLogin === undefined) {
      return null;
    }
    const command = options.resolve(entry.command);
    return command === null ? null : { entry, command };
  };

  const launch = (entry: AgentEntry, command: string, flow?: 'device'): AcpRpc => {
    const cwd = prepareGatewayFolder(options.root, '_models');
    const target = spawnTarget(command, entry.args);
    const child = spawnImpl(target.command, [...target.args], {
      cwd,
      env: {
        ...childEnv(),
        ...entry.env,
        ...isolatedAgentEnv(options.root, entry),
        ...(entry.id === 'vibe' && flow === 'device' ? { VIBE_CLI_OIDC_FLOW: 'device' } : {}),
        PWD: cwd,
        BROWSER: process.platform === 'win32' ? 'none' : '/usr/bin/true',
      },
      stdio: ['pipe', 'pipe', 'pipe'],
      ...(target.windowsHide === true ? { windowsHide: true } : {}),
      ...(target.windowsVerbatimArguments === true ? { windowsVerbatimArguments: true } : {}),
    }) as ChildProcessWithoutNullStreams;
    return new AcpRpc(child);
  };

  const initialize = (rpc: AcpRpc, methodId: string): Promise<unknown> =>
    rpc.request('initialize', {
      protocolVersion: 1,
      clientCapabilities: {
        fs: { readTextFile: false, writeTextFile: false },
        terminal: false,
        _meta: { [methodId]: true },
      },
      clientInfo: { name: 'fauve', version: '0.1.0' },
    });

  const stop = (agentId: string): void => {
    const login = running.get(agentId);
    if (login === undefined) {
      return;
    }
    running.delete(agentId);
    clearTimeout(login.expiry);
    login.rpc.stop();
  };

  const start = async (agentId: string, flow?: 'device'): Promise<AgentLoginOutcome> => {
    const found = locate(agentId);
    const acp = found?.entry.acpLogin;
    if (found === null || acp === undefined) {
      return { kind: 'unknown' };
    }
    const { entry, command } = found;
    stop(agentId);
    ended.delete(agentId);
    statuses.delete(agentId);
    const rpc = launch(entry, command, flow);
    const timeout = new Promise<never>((_, reject) => {
      setTimeout(
        () => reject(new Error(`${entry.label} gave no sign-in page in time`)),
        options.urlTimeoutMs ?? 30_000,
      ).unref();
    });
    let page: ReturnType<typeof signInPage>;
    try {
      page = await Promise.race([
        (async () => {
          const init = await initialize(rpc, acp.methodId);
          if (!offers(init, acp.methodId)) {
            throw new Error(`${entry.label} on the host offers no browser sign-in; update it`);
          }
          const reply = await rpc.request('authenticate', {
            methodId: acp.methodId,
            _meta: { action: 'start' },
          });
          return signInPage(reply, acp.methodId, acp.urlHosts);
        })(),
        timeout,
      ]);
      // Older Vibe releases force a host callback even when asked for device sign-in.
      if (
        flow === 'device' &&
        (page.flow === 'browser' || new URL(page.url).searchParams.has('redirect_uri'))
      ) {
        throw new Error(
          'Update Mistral Vibe in Settings to sign in from this device, or sign in on the host.',
        );
      }
    } catch (error) {
      rpc.stop();
      return { kind: 'failed', message: said(error, `${entry.label} could not start a sign-in`) };
    }
    const done = rpc
      .request('authenticate', {
        methodId: acp.methodId,
        _meta: { action: 'complete', attemptId: page.attemptId },
      })
      .then(async (): Promise<AgentLoginOutcome> => {
        const status = await readStatus(agentId);
        statuses.set(agentId, Promise.resolve(status));
        if (status === false) {
          return {
            kind: 'failed',
            message: `${entry.label} finished the sign-in, but it still reads no sign-in on the host; start it again`,
          };
        }
        options.onSignedIn?.(agentId);
        return { kind: 'signed-in' };
      })
      .catch((error: unknown): AgentLoginOutcome => ({
        kind: 'failed',
        message: said(error, 'The sign-in failed; start it again'),
      }));
    void done.then((outcome) => {
      if (running.get(agentId)?.rpc === rpc) {
        ended.set(agentId, outcome);
        stop(agentId);
      } else {
        rpc.stop();
      }
    });
    const login: Running = {
      rpc,
      done,
      expiry: setTimeout(
        () => {
          if (running.get(agentId) === login) {
            stop(agentId);
          }
        },
        options.waitMs ?? 10 * 60_000,
      ),
      loopback:
        flow === 'device' || page.flow === 'device' ? null : loopbackTargetFor(agentId, page.url),
    };
    login.expiry.unref();
    running.set(agentId, login);
    return {
      kind: 'started',
      url: page.url,
      needsCode: false,
      ...(page.userCode ? { userCode: page.userCode } : {}),
    };
  };

  const wait = async (agentId: string): Promise<AgentLoginOutcome> => {
    if (locate(agentId) === null) {
      return { kind: 'unknown' };
    }
    const login = running.get(agentId);
    if (login === undefined) {
      const outcome = ended.get(agentId);
      ended.delete(agentId);
      return outcome ?? { kind: 'none' };
    }
    const held = new Promise<'held'>((resolve) => {
      setTimeout(() => resolve('held'), options.holdMs ?? 60_000).unref();
    });
    const outcome = await Promise.race([login.done, held]);
    if (outcome !== 'held') {
      ended.delete(agentId);
    }
    return outcome === 'held'
      ? {
          kind: 'failed',
          message: 'The sign-in is not finished yet; finish it on the page, then press Done again',
        }
      : outcome;
  };

  const probe = async (agentId: string, withBudget = false): Promise<VibeAccount> => {
    const found = locate(agentId);
    let signedIn: boolean | null = null;
    if (found === null) {
      return { signedIn };
    }
    const rpc = launch(found.entry, found.command);
    checking.add(rpc);
    const timeout = new Promise<VibeAccount>((resolve) => {
      setTimeout(() => resolve({ signedIn }), options.statusTimeoutMs ?? 15_000).unref();
    });
    try {
      return await Promise.race([
        (async () => {
          await initialize(rpc, found.entry.acpLogin?.methodId ?? '');
          const reply = await rpc.request('_auth/status', {});
          signedIn =
            isRecord(reply) && typeof reply['authenticated'] === 'boolean'
              ? reply['authenticated']
              : null;
          if (!withBudget || !signedIn) return { signedIn };
          // Vibe scopes account/read to a session. No prompt or tools are needed.
          const session = await rpc.request('session/new', {
            cwd: prepareGatewayFolder(options.root, '_models'),
            mcpServers: [],
          });
          if (!isRecord(session) || typeof session['sessionId'] !== 'string') return { signedIn };
          const account = await rpc.request('_account/read', { sessionId: session['sessionId'] });
          return { signedIn, budget: isRecord(account) ? account['budget'] : undefined };
        })(),
        timeout,
      ]);
    } catch {
      // Older Vibe releases can report authentication without supporting account/read.
      return { signedIn };
    } finally {
      checking.delete(rpc);
      rpc.stop();
    }
  };

  const readStatus = async (agentId: string) => (await probe(agentId)).signedIn;

  const status = (agentId: string, fresh = false): Promise<boolean | null> => {
    return statuses.get(agentId, fresh) ?? statuses.set(agentId, readStatus(agentId));
  };

  return {
    vibeAccount: () => probe('vibe', true),
    supports: (agentId) => locate(agentId) !== null,
    start,
    finish: async (agentId, callbackUrl) => {
      if (locate(agentId) === null) {
        return { kind: 'unknown' };
      }
      const login = running.get(agentId);
      if (login === undefined || login.loopback === null) {
        return { kind: 'none' };
      }
      const target = forwardedLoopbackUrl(callbackUrl, login.loopback);
      if (target === null) {
        return { kind: 'none' };
      }
      try {
        await fetchImpl(target, { redirect: 'manual', signal: AbortSignal.timeout(10_000) });
      } catch {
        return {
          kind: 'failed',
          message: 'Could not reach the sign-in callback listener on the host',
        };
      }
      return wait(agentId);
    },
    wait,
    cancel: (agentId) => {
      stop(agentId);
      ended.delete(agentId);
    },
    status,
    renew: (agentId) => {
      statuses.delete(agentId);
      return status(agentId);
    },
    close() {
      for (const agentId of [...running.keys()]) {
        stop(agentId);
      }
      for (const rpc of checking) {
        rpc.stop();
      }
      checking.clear();
      statuses.clear();
      ended.clear();
    },
  };
}

export function combinedLogins(parts: readonly AgentLogins[]): AgentLogins {
  const pick = (agentId: string): AgentLogins | undefined =>
    parts.find((part) => part.supports(agentId));
  return {
    supports: (agentId) => pick(agentId) !== undefined,
    start: (agentId, flow) =>
      pick(agentId)?.start(agentId, flow) ?? Promise.resolve({ kind: 'unknown' }),
    finish: (agentId, code) =>
      pick(agentId)?.finish(agentId, code) ?? Promise.resolve({ kind: 'unknown' }),
    wait: (agentId) => {
      const part = pick(agentId);
      return (
        part?.wait?.(agentId) ??
        Promise.resolve(part === undefined ? { kind: 'unknown' } : { kind: 'none' })
      );
    },
    cancel: (agentId) => pick(agentId)?.cancel(agentId),
    status: (agentId, fresh) => pick(agentId)?.status(agentId, fresh) ?? Promise.resolve(null),
    renew: (agentId) => pick(agentId)?.renew(agentId) ?? Promise.resolve(null),
    close: () => {
      for (const part of parts) {
        part.close();
      }
    },
  };
}

function offers(init: unknown, methodId: string): boolean {
  const methods = isRecord(init) ? init['authMethods'] : undefined;
  return (
    Array.isArray(methods) &&
    methods.some((method) => isRecord(method) && method['id'] === methodId)
  );
}

function signInPage(
  reply: unknown,
  methodId: string,
  hosts: readonly string[],
): {
  readonly url: string;
  readonly attemptId: string;
  readonly flow?: 'browser' | 'device';
  readonly userCode?: string;
} {
  const meta = isRecord(reply) && isRecord(reply['_meta']) ? reply['_meta'][methodId] : undefined;
  const found = isRecord(meta) ? meta['signInUrl'] : undefined;
  const attemptId = isRecord(meta) ? meta['attemptId'] : undefined;
  if (typeof found !== 'string' || typeof attemptId !== 'string' || attemptId.length === 0) {
    throw new Error('The agent answered no sign-in page');
  }
  let url: URL;
  try {
    url = new URL(found);
  } catch {
    throw new Error('The agent answered no sign-in page');
  }
  const host = url.hostname.toLowerCase();
  if (
    url.protocol !== 'https:' ||
    !hosts.some((allowed) => host === allowed || host.endsWith(`.${allowed}`))
  ) {
    throw new Error(`The agent's sign-in page is not on ${hosts.join(' or ')}`);
  }
  const flow = isRecord(meta) ? meta['flow'] : undefined;
  const userCode = isRecord(meta) ? meta['userCode'] : undefined;
  if (flow === 'device') {
    if (typeof userCode !== 'string' || !/^[A-Za-z0-9-]{1,100}$/.test(userCode)) {
      throw new Error('Mistral Vibe returned an invalid device sign-in code. Start sign-in again.');
    }
    return { url: url.toString(), attemptId, flow, userCode };
  }
  return { url: url.toString(), attemptId, ...(flow === 'browser' ? { flow } : {}) };
}

function said(error: unknown, fallback: string): string {
  const message = error instanceof Error ? error.message : '';
  return printable(message || fallback).slice(0, 300);
}

function loopbackTargetFor(agentId: string, signInUrl: string): LoopbackTarget | null {
  try {
    const parsed = new URL(signInUrl);
    const redirect = parsed.searchParams.get('redirect_uri');
    if (redirect !== null) {
      const target = new URL(redirect);
      const port = Number(target.port);
      if (
        target.protocol === 'http:' &&
        (target.hostname === '127.0.0.1' || target.hostname === 'localhost') &&
        Number.isInteger(port) &&
        port >= 1024 &&
        port <= 65535
      ) {
        return { port, path: target.pathname || '/callback' };
      }
    }
  } catch {
    // Fall through to agent default below.
  }
  return agentId === 'vibe' ? { port: 8766, path: '/callback' } : null;
}

function forwardedLoopbackUrl(raw: string, expected: LoopbackTarget): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const port = Number(url.port);
  if (
    url.protocol !== 'http:' ||
    (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') ||
    port !== expected.port ||
    url.pathname !== expected.path ||
    url.search.length <= 1
  ) {
    return null;
  }
  return `http://127.0.0.1:${expected.port}${expected.path}${url.search}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
