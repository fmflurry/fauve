import { spawnTarget } from './path-lookup.js';
import type { ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import { AgentMissingError } from './provider-retry.js';
import { isRecord, stopChild } from './claude-provider.js';
import type { AgentReaper } from './agent-reaper.js';
import {
  AcpLineReader,
  AcpLineTooLargeError,
  maxAcpLineBytes,
  spokenBytes,
  type DroppedLine,
} from './acp-line.js';

type Waiter = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  promptSessionId?: string;
};

export type AcpHandler = {
  notify(method: string, params: unknown): void;
  ask(id: unknown, method: string, params: unknown): void;
  dropped(error: AcpLineTooLargeError): void;
};

export const maxLineBytes = maxAcpLineBytes;

export const acpAuthRequiredCode = -32000;
export const authWords = /auth|log ?in|sign ?in|api key/i;

export class AcpRequestError extends Error {
  constructor(
    detail: string,
    readonly code: number | null,
    readonly reason: string,
    readonly details = '',
  ) {
    super(`ACP error: ${detail}`);
  }

  /** The ACP SDK files a plain exception under "Internal error", with its text in the details. */
  get answer(): string {
    // Agents quote their stderr after its name. It belongs in the log only.
    const own = (text: string) => text.split(/\bstderr\b/i)[0]!.trim();
    return (
      (/^internal error$/i.test(this.reason) && own(this.details)) ||
      own(this.reason) ||
      'The agent gave no reason.'
    );
  }

  get authRequired(): boolean {
    return (
      (this.code === acpAuthRequiredCode || this.code === -32603) && authWords.test(this.reason)
    );
  }
}

export class AcpConnection {
  readonly child: ChildProcessWithoutNullStreams;
  readonly startedAt = performance.now();
  handler: AcpHandler | null = null;
  closed = false;
  spawnError: Error | null = null;
  overflow: string | null = null;
  stderrTail = '';
  tooLarge: AcpLineTooLargeError | null = null;
  linger: ((stop: () => void) => boolean) | null = null;
  reaper: AgentReaper | null = null;
  private readonly pending = new Map<number, Waiter>();
  private readonly closeListeners = new Set<() => void>();
  private nextId = 0;
  private readonly lines: AcpLineReader;

  constructor(
    spawnImpl: typeof spawn,
    command: string,
    args: readonly string[],
    options: { readonly cwd: string; readonly env: NodeJS.ProcessEnv },
    private readonly killGraceMs: number,
    private readonly log: (line: string) => void = () => undefined,
    lineLimit: number = maxAcpLineBytes,
    private readonly pane?: import('./tmux-worker.js').WorkerPane,
  ) {
    this.lines = new AcpLineReader(
      lineLimit,
      (line) => this.onLine(line.toString('utf8')),
      (dropped) => this.onDropped(dropped),
    );
    const target = pane ? null : spawnTarget(command, args);
    this.child = pane
      ? pane.start(command, args, options)
      : (spawnImpl(target!.command, [...target!.args], {
          cwd: options.cwd,
          env: options.env,
          stdio: ['pipe', 'pipe', 'pipe'],
          ...(target!.windowsHide === true ? { windowsHide: true } : {}),
          ...(target!.windowsVerbatimArguments === true ? { windowsVerbatimArguments: true } : {}),
        }) as ChildProcessWithoutNullStreams);
    this.child.on('error', (error: NodeJS.ErrnoException) => {
      this.spawnError =
        error.code === 'ENOENT'
          ? new AgentMissingError('ACP agent not found. Install it or fix FAUVE_ACP_COMMAND')
          : new Error('ACP agent could not start');
      this.close(this.spawnError);
    });
    this.child.stdin.on('error', () => undefined);
    this.child.stderr.setEncoding('utf8');
    this.child.stderr.on('data', (chunk: string) => {
      this.stderrTail = (this.stderrTail + chunk).slice(-2_000);
    });
    this.child.stdout.on('data', (chunk: Buffer) => this.read(chunk));
    this.child.stdout.on('close', () => {
      this.flushLastLine();
      this.close(new Error('ACP agent output closed'));
    });
    this.child.on('close', () => {
      this.flushLastLine();
      this.close(new Error('ACP agent exited'));
    });
  }

  get alive(): boolean {
    return (
      !this.closed &&
      this.overflow === null &&
      this.child.exitCode === null &&
      this.child.signalCode === null
    );
  }

  get promptSessionId(): string | null {
    for (const waiter of this.pending.values()) {
      if (waiter.promptSessionId !== undefined) {
        return waiter.promptSessionId;
      }
    }
    return null;
  }

  send(message: Record<string, unknown>): void {
    this.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  }

  request(method: string, params: Record<string, unknown>): Promise<unknown> {
    return new Promise((resolve, reject) => {
      if (this.closed) {
        reject(new Error('ACP agent output closed'));
        return;
      }
      const id = this.nextId++;
      this.pending.set(id, {
        resolve,
        reject,
        ...(method === 'session/prompt' && typeof params['sessionId'] === 'string'
          ? { promptSessionId: params['sessionId'] }
          : {}),
      });
      this.send({ id, method, params });
    });
  }

  get agentPid() {
    return this.pane ? this.pane.agentPid() : this.child.pid;
  }

  private stopping = false;
  stop(): void {
    if (this.stopping) return;
    this.stopping = true;
    const pid = this.agentPid;
    const reaper = this.reaper;
    if (
      reaper === null ||
      pid === undefined ||
      this.child.exitCode !== null ||
      this.child.signalCode !== null
    ) {
      this.stopAgent();
      return;
    }
    const signal = (name: NodeJS.Signals) => {
      if (!this.pane) return this.child.kill(name);
      try {
        return process.kill(pid, name);
      } catch {
        return false;
      }
    };
    const frozen = process.platform !== 'win32' && signal('SIGSTOP');
    void reaper.kill(pid, () => {
      this.stopAgent();
      if (frozen) {
        signal('SIGCONT');
      }
    });
  }

  private stopAgent(): void {
    stopChild(this.child, this.killGraceMs);
  }

  retire(): void {
    const linger = this.linger;
    this.linger = null;
    if (linger === null || !this.alive || !linger(() => this.stopAgent())) {
      this.stopAgent();
    }
  }

  onClose(listener: () => void): () => void {
    this.closeListeners.add(listener);
    return () => this.closeListeners.delete(listener);
  }

  private close(error: Error): void {
    const first = !this.closed;
    this.closed = true;
    for (const waiter of this.pending.values()) {
      waiter.reject(error);
    }
    this.pending.clear();
    if (first) {
      for (const listener of [...this.closeListeners]) {
        listener();
      }
    }
  }

  private read(chunk: Buffer): void {
    if (this.overflow !== null) {
      return;
    }
    this.lines.push(chunk);
  }

  private flushLastLine(): void {
    if (this.overflow === null) {
      this.lines.flush();
    }
  }

  private onDropped({ error, id, kind }: DroppedLine): void {
    this.tooLarge = error;
    this.log(
      `acp: dropped an agent output line of ${spokenBytes(error.bytes)} (${kind}${id === null ? '' : ` ${String(id)}`}), over the ${spokenBytes(error.limit)} limit`,
    );
    if (kind === 'response' && typeof id === 'number') {
      const waiter = this.pending.get(id);
      this.pending.delete(id);
      waiter?.reject(error);
    } else if (kind === 'request' && id !== null) {
      this.send({ id, error: { code: -32603, message: error.message } });
    }
    this.handler?.dropped(error);
  }

  private onLine(line: string): void {
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    if (!isRecord(message)) {
      return;
    }
    const { id, method, params } = message;
    if (typeof method !== 'string') {
      const waiter = typeof id === 'number' ? this.pending.get(id) : undefined;
      if (waiter === undefined || typeof id !== 'number') {
        return;
      }
      this.pending.delete(id);
      if (message['error'] !== undefined) {
        const error = message['error'];
        const code = isRecord(error) && typeof error['code'] === 'number' ? error['code'] : null;
        const reason =
          isRecord(error) && typeof error['message'] === 'string' ? error['message'] : '';
        const data = isRecord(error) ? error['data'] : undefined;
        const details =
          isRecord(data) && typeof data['details'] === 'string' ? data['details'] : '';
        waiter.reject(
          new AcpRequestError(JSON.stringify(error).slice(0, 500), code, reason, details),
        );
      } else {
        waiter.resolve(message['result']);
      }
      return;
    }
    if (id === undefined || id === null) {
      this.handler?.notify(method, params);
      return;
    }
    if (this.handler === null) {
      this.send({ id, error: { code: -32601, message: 'No turn is running' } });
      return;
    }
    this.handler.ask(id, method, params);
  }
}
