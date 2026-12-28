import { spawn } from 'node:child_process';
import type { AgentSignIn } from '@fauve/shared';
import { allowlistedEnv, prepareGatewayFolder } from './acp-provider.js';
import type { AgentEntry, SignInTarget } from './agent-catalog.js';
import { isRecord, printable } from './claude-provider.js';
import { spawnTarget } from './path-lookup.js';

export type SignInOutcome =
  | { readonly kind: 'ok'; readonly signIns: readonly AgentSignIn[] }
  | { readonly kind: 'unknown' }
  | { readonly kind: 'failed'; readonly message: string };

export type AgentSignIns = {
  list(agentId: string): Promise<SignInOutcome>;
  signIn(agentId: string, accountId: string, key: string): Promise<SignInOutcome>;
};

export type AgentSignInOptions = {
  readonly entries: readonly AgentEntry[];
  readonly resolve: (command: string) => string | null;
  readonly root: string;
  readonly privateEnv: (root: string) => Readonly<Record<string, string>>;
  readonly ids?: () => string;
  readonly timeoutMs?: number;
};

type Run =
  { readonly ok: true; readonly stdout: string } | { readonly ok: false; readonly message: string };

const maxOutputChars = 1_048_576;
const credentialId = /^[A-Za-z0-9_][A-Za-z0-9_-]{0,127}$/;

export function agentSignIns(options: AgentSignInOptions): AgentSignIns {
  const ids =
    options.ids ?? (() => `cred_fauve${Date.now().toString(36)}${crypto.randomUUID().slice(0, 8)}`);
  const running = new Map<string, Promise<SignInOutcome>>();

  const run = (
    entry: AgentEntry,
    command: string,
    args: readonly string[],
    stdin = '',
  ): Promise<Run> => {
    const cwd = prepareGatewayFolder(options.root, '_models');
    const [subcommand = 'list', ...rest] = args;
    const target = spawnTarget(command, ['auth', subcommand, '--standalone', ...rest]);
    const child = spawn(target.command, [...target.args], {
      cwd,
      env: {
        ...allowlistedEnv(),
        ...entry.env,
        ...(entry.isolated === true ? options.privateEnv(options.root) : {}),
        PWD: cwd,
      },
      stdio: ['pipe', 'pipe', 'pipe'],
      ...(target.windowsHide === true ? { windowsHide: true } : {}),
      ...(target.windowsVerbatimArguments === true ? { windowsVerbatimArguments: true } : {}),
    });
    return new Promise<Run>((resolve) => {
      let stdout = '';
      let stderr = '';
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        resolve({ ok: false, message: `${entry.command} auth timed out` });
      }, options.timeoutMs ?? 60_000);
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (chunk: string) => {
        stdout = (stdout + chunk).slice(0, maxOutputChars);
      });
      child.stderr.on('data', (chunk: string) => {
        stderr = (stderr + chunk).slice(-4_096);
      });
      child.on('error', () => {
        clearTimeout(timer);
        resolve({ ok: false, message: `${entry.command} could not start` });
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (code === 0) {
          resolve({ ok: true, stdout });
          return;
        }
        const last = stderr
          .split('\n')
          .map((line) => line.trim())
          .filter((line) => line.length > 0)
          .at(-1);
        resolve({ ok: false, message: last ?? `${entry.command} auth exited (code ${code})` });
      });
      child.stdin.on('error', () => undefined);
      child.stdin.end(stdin);
    });
  };

  const credentials = async (
    entry: AgentEntry,
    command: string,
  ): Promise<
    | { readonly ok: true; readonly byAccount: ReadonlyMap<string, string[]> }
    | { readonly ok: false; readonly message: string }
  > => {
    const listed = await run(entry, command, ['list', '--format', 'json']);
    if (!listed.ok) {
      return listed;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(listed.stdout);
    } catch {
      return { ok: false, message: `${entry.command} auth list is not JSON` };
    }
    const byAccount = new Map<string, string[]>();
    for (const account of Array.isArray(parsed) ? parsed : []) {
      if (!isRecord(account) || typeof account['id'] !== 'string') {
        continue;
      }
      const connections = Array.isArray(account['connections']) ? account['connections'] : [];
      byAccount.set(
        account['id'],
        connections.flatMap((connection: unknown) =>
          isRecord(connection) &&
          connection['type'] === 'credential' &&
          typeof connection['id'] === 'string' &&
          credentialId.test(connection['id'])
            ? [connection['id']]
            : [],
        ),
      );
    }
    return { ok: true, byAccount };
  };

  const summary = (
    targets: readonly SignInTarget[],
    byAccount: ReadonlyMap<string, string[]>,
  ): AgentSignIn[] =>
    targets.map((target) => ({
      id: target.id,
      label: target.label,
      signedIn: (byAccount.get(target.id)?.length ?? 0) > 0,
      keyUrl: target.keyUrl,
    }));

  const locate = (
    agentId: string,
  ): { readonly entry: AgentEntry; readonly command: string | null } | null => {
    const entry = options.entries.find((candidate) => candidate.id === agentId);
    return entry === undefined ? null : { entry, command: options.resolve(entry.command) };
  };

  const notOnPath = (entry: AgentEntry): SignInOutcome => ({
    kind: 'failed',
    message: `${entry.command} is not on the gateway's PATH`,
  });

  const list = async (agentId: string): Promise<SignInOutcome> => {
    const found = locate(agentId);
    if (found === null) {
      return { kind: 'unknown' };
    }
    const targets = found.entry.signIns ?? [];
    if (targets.length === 0) {
      return { kind: 'ok', signIns: [] };
    }
    if (found.command === null) {
      return notOnPath(found.entry);
    }
    const read = await credentials(found.entry, found.command);
    return read.ok
      ? { kind: 'ok', signIns: summary(targets, read.byAccount) }
      : { kind: 'failed', message: printable(read.message).slice(0, 300) };
  };

  const signIn = async (
    agentId: string,
    accountId: string,
    key: string,
  ): Promise<SignInOutcome> => {
    const found = locate(agentId);
    const target = found?.entry.signIns?.find((candidate) => candidate.id === accountId);
    if (found === null || target === undefined) {
      return { kind: 'unknown' };
    }
    const { entry, command } = found;
    if (command === null) {
      return notOnPath(entry);
    }
    const failed = (message: string): SignInOutcome => ({
      kind: 'failed',
      message: printable(message.split(key).join('***')).slice(0, 300),
    });
    const before = await credentials(entry, command);
    if (!before.ok) {
      return failed(before.message);
    }
    const id = ids();
    const imported = await run(
      entry,
      command,
      ['import'],
      JSON.stringify([
        {
          id,
          integrationID: target.id,
          label: target.label,
          active: true,
          value: { type: 'key', key },
        },
      ]),
    );
    if (!imported.ok) {
      return failed(imported.message);
    }
    for (const old of before.byAccount.get(target.id) ?? []) {
      if (old === id) {
        continue;
      }
      const dropped = await run(entry, command, ['logout', target.id, old]);
      if (!dropped.ok) {
        return failed(dropped.message);
      }
    }
    const after = await credentials(entry, command);
    return after.ok
      ? { kind: 'ok', signIns: summary(entry.signIns ?? [], after.byAccount) }
      : failed(after.message);
  };

  return {
    list,
    signIn(agentId, accountId, key) {
      const previous = running.get(agentId) ?? Promise.resolve<SignInOutcome>({ kind: 'unknown' });
      const next = previous.then(
        () => signIn(agentId, accountId, key),
        () => signIn(agentId, accountId, key),
      );
      const settled = next.finally(() => {
        if (running.get(agentId) === settled) {
          running.delete(agentId);
        }
      });
      running.set(agentId, settled);
      return next;
    },
  };
}
