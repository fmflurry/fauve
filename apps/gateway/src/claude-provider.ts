import { spawn, type ChildProcess } from 'node:child_process';
import {
  closeSync,
  constants as fsConstants,
  fchmodSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  realpathSync,
  type Stats,
} from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { reasoningStatus } from './activity-status.js';
import { botIntro, type ModelChunk, type ModelProvider, type ModelTurn } from './echo-provider.js';
import { printable } from './printable.js';
import { AgentMissingError, AgentSignedOutError, LastingProviderError } from './provider-retry.js';

export { printable } from './printable.js';

export type ClaudeCodeOptions = {
  readonly command: string;
  readonly model: string;
  readonly effort: string | undefined;
  readonly cwd: string;
  readonly timeoutMs?: number;
  readonly killGraceMs?: number;
  readonly log?: (line: string) => void;
  readonly spawnImpl?: typeof spawn;
};

export function preparePrivateDir(dir: string, platform = process.platform): string {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const parent = path.dirname(dir);
  if (!isPrivate(lstatSync(dir), platform, false)) {
    throw new Error(
      `Refusing the agent folder ${dir}: it must be a private directory (only mode bits are checked; remove any ACL that grants others access)`,
    );
  }
  if (!isPrivate(lstatSync(parent), platform, true)) {
    throw new Error(
      `Refusing the agent folder ${dir}: its parent ${parent} must be a real directory that others cannot write`,
    );
  }
  if (platform === 'win32') {
    return dir;
  }
  for (const ancestor of ancestors(path.dirname(parent))) {
    if (!isSafeAncestor(lstatSync(ancestor), platform)) {
      throw new Error(
        `Refusing the agent folder ${dir}: its ancestor ${ancestor} must be a real directory that others cannot write`,
      );
    }
  }
  return dir;
}

function ancestors(start: string): string[] {
  const chain = new Set<string>();
  for (const from of [path.resolve(start), realpathSync(start)]) {
    for (let at = from; !chain.has(at); at = path.dirname(at)) {
      chain.add(at);
    }
  }
  return [...chain];
}

function isSafeAncestor(stat: Stats, platform: NodeJS.Platform): boolean {
  if (stat.isSymbolicLink()) {
    const uid = process.getuid?.();
    return uid === undefined || stat.uid === uid || stat.uid === 0;
  }
  return isPrivate(stat, platform, true);
}

export function prepareFauveHome(dir: string, platform = process.platform): string {
  try {
    mkdirSync(dir, { mode: 0o700 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
      throw error;
    }
  }
  const refuse = (why: string) => new Error(`Refusing ${dir}: ${why}`);
  const notDirectory = refuse('it is not a directory');
  const symlink = refuse('it is a symlink');
  if (platform === 'win32') {
    const stat = lstatSync(dir);
    if (!stat.isDirectory()) {
      throw stat.isSymbolicLink() ? symlink : notDirectory;
    }
    return dir;
  }
  const { O_RDONLY, O_NOFOLLOW, O_DIRECTORY = 0, O_NONBLOCK } = fsConstants;
  let fd: number;
  try {
    fd = openSync(dir, O_RDONLY | O_NOFOLLOW | O_DIRECTORY | O_NONBLOCK);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? '';
    if (['ELOOP', 'EMLINK', 'ENOTDIR'].includes(code)) {
      throw lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink() ? symlink : notDirectory;
    }
    if (['EACCES', 'EPERM'].includes(code)) {
      throw refuse('cannot open it (permission denied) (check permissions or ACLs)');
    }
    throw error;
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isDirectory()) {
      throw notDirectory;
    }
    const uid = process.getuid?.();
    if (uid !== undefined && stat.uid !== uid) {
      throw refuse('it belongs to another user (Fauve checks mode bits, not ACLs)');
    }
    if ((stat.mode & 0o077) !== 0) {
      fchmodSync(fd, 0o700);
    }
  } finally {
    closeSync(fd);
  }
  return dir;
}

function isPrivate(stat: Stats, platform: NodeJS.Platform, parent: boolean): boolean {
  if (!stat.isDirectory()) {
    return false;
  }
  if (platform === 'win32') {
    return true;
  }
  const uid = process.getuid?.();
  const owned = uid === undefined || stat.uid === uid || (parent && stat.uid === 0);
  if (!parent) {
    return owned && (stat.mode & 0o077) === 0;
  }
  const sticky = (stat.mode & 0o1000) !== 0;
  return owned && ((stat.mode & 0o022) === 0 || sticky);
}

export function defaultLog(line: string): void {
  process.stderr.write(`${line}\n`);
}

export function stopChild(child: ChildProcess, killGraceMs: number): void {
  child.kill();
  const forceKill = setTimeout(() => {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL');
    }
  }, killGraceMs);
  forceKill.unref();
}

export function childEnv(): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) => !key.startsWith('FAUVE_') && !key.startsWith('OPENAI_'),
    ),
  );
}

export type ClaudeLine =
  | { kind: 'text'; text: string }
  | { kind: 'thinking' }
  | { kind: 'error'; signedOut: boolean }
  | { kind: 'other' };

const loginRequired = /\brun \/login\b/i;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseClaudeLine(line: string): ClaudeLine {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return { kind: 'other' };
  }
  if (!isRecord(value)) {
    return { kind: 'other' };
  }
  if (value['type'] === 'result' && value['is_error'] === true) {
    const said = value['result'];
    return { kind: 'error', signedOut: typeof said === 'string' && loginRequired.test(said) };
  }
  const event = value['event'];
  if (value['type'] === 'stream_event' && isRecord(event)) {
    const block = event['content_block'];
    if (
      event['type'] === 'message_start' ||
      (event['type'] === 'content_block_start' && isRecord(block) && block['type'] === 'thinking')
    ) {
      return { kind: 'thinking' };
    }
  }
  if (value['type'] !== 'stream_event' || !isRecord(event) || !isRecord(event['delta'])) {
    return { kind: 'other' };
  }
  const delta = event['delta'];
  if (delta['type'] === 'text_delta' && typeof delta['text'] === 'string') {
    return { kind: 'text', text: delta['text'] };
  }
  return { kind: 'other' };
}

export function claudeTranscript(messages: ModelTurn['messages']): string {
  const [only] = messages;
  if (messages.length === 1 && only !== undefined) {
    return only.content;
  }
  const lines = messages.map(
    (message) => `${message.role === 'user' ? 'User' : 'Assistant'}: ${message.content}`,
  );
  return `Conversation so far:\n\n${lines.join('\n\n')}\n\nReply to the last user message.`;
}

export class ClaudeCodeModelProvider implements ModelProvider {
  readonly id = 'claude-code' as const;

  constructor(private readonly options: ClaudeCodeOptions) {}

  get defaultModel(): string {
    return this.options.model;
  }

  get label(): string {
    return this.labelFor(this.options.model);
  }

  labelFor(model: string): string {
    const effort = this.options.effort;
    return effort === undefined ? `Claude · ${model}` : `Claude · ${model} · ${effort}`;
  }

  async *complete(turn: ModelTurn): AsyncIterable<ModelChunk> {
    if (turn.signal?.aborted === true) {
      throw new Error('Claude Code stopped');
    }
    const system = [botIntro(turn), turn.context ?? '']
      .filter((part) => part.length > 0)
      .join('\n\n');
    const args = [
      '-p',
      '--output-format',
      'stream-json',
      '--verbose',
      '--include-partial-messages',
      '--tools',
      '',
      '--strict-mcp-config',
      '--setting-sources',
      'project',
      '--disable-slash-commands',
      '--no-session-persistence',
      '--model',
      turn.model ?? this.options.model,
      ...effortArgs(turn.effort ?? this.options.effort),
      '--system-prompt',
      system,
    ];
    const child = (this.options.spawnImpl ?? spawn)(this.options.command, args, {
      cwd: this.options.cwd,
      env: { ...childEnv(), PWD: this.options.cwd },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const timeoutMs = this.options.timeoutMs ?? 180_000;
    let timedOut = false;
    const stop = (): void => stopChild(child, this.options.killGraceMs ?? 5_000);
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, timeoutMs);
    const signal = turn.signal;
    signal?.addEventListener('abort', stop, { once: true });
    let spawnError: Error | null = null;
    const exited = new Promise<number | null>((resolve) => {
      child.on('error', (error: NodeJS.ErrnoException) => {
        spawnError =
          error.code === 'ENOENT'
            ? new AgentMissingError(
                'Claude Code CLI not found. Install it or set FAUVE_CLAUDE_COMMAND',
              )
            : new Error('Claude Code could not start');
        resolve(null);
      });
      child.on('close', (code) => resolve(code));
    });
    child.stdin.on('error', () => undefined);
    let stderrTail = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      stderrTail = (stderrTail + chunk).slice(-2_000);
    });
    child.stdin.end(claudeTranscript(turn.messages));
    let failed = false;
    let signedOut = false;
    let thinking = false;
    try {
      for await (const line of createInterface({ input: child.stdout })) {
        const parsed = parseClaudeLine(line);
        if (parsed.kind === 'text') {
          thinking = false;
          yield parsed.text;
        } else if (parsed.kind === 'thinking' && !thinking) {
          thinking = true;
          yield { kind: 'status', text: reasoningStatus };
        } else if (parsed.kind === 'error') {
          failed = true;
          signedOut ||= parsed.signedOut;
        }
      }
      const code = await exited;
      if (spawnError !== null) {
        throw spawnError;
      }
      if (signal?.aborted === true) {
        throw new Error('Claude Code stopped');
      }
      if (timedOut) {
        throw new LastingProviderError(`Claude Code timed out after ${timeoutMs / 1000} s`);
      }
      if (failed || code !== 0) {
        if (stderrTail.trim().length > 0) {
          (this.options.log ?? defaultLog)(`claude: ${printable(stderrTail)}`);
        }
        if (signedOut) {
          throw new AgentSignedOutError('Claude Code is not signed in');
        }
        throw new Error(`Claude Code failed (exit ${code ?? 'signal'})`);
      }
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
      if (child.exitCode === null && child.signalCode === null) {
        stop();
      }
    }
  }
}

function effortArgs(effort: string | undefined): string[] {
  return effort === undefined ? [] : ['--effort', effort];
}
