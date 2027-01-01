import { spawn } from 'node:child_process';
import type { ModelList, ModelSummary } from '@fauve/shared';
import { catalogAgentIds, parseModelList } from '@fauve/shared';
import {
  allowlistedEnv,
  modelOption,
  prepareGatewayFolder,
  sessionEfforts,
  usesSetModel,
} from './acp-provider.js';
import { AcpRequestError } from './acp-connection.js';
import { privateHomeEnv, type AgentEntry } from './agent-catalog.js';
import { AcpLineReader, maxAcpLineBytes } from './acp-line.js';
import { spawnTarget } from './path-lookup.js';
import { entryArgs, type HelpArgsPicker } from './cli-flags.js';
import {
  ClaudeCodeModelProvider,
  childEnv,
  defaultLog,
  isRecord,
  printable,
  stopChild,
} from './claude-provider.js';
import type { ModelProvider } from './echo-provider.js';

type EffortSummary = ModelList['efforts'][number];

export type CliModels = {
  readonly models: readonly ModelSummary[];
  readonly currentId: string | null;
  readonly efforts: readonly EffortSummary[];
  readonly currentEffort: string | null;
  /** The adapter reports efforts only at session creation, independent of the requested model. */
  readonly sharedEfforts?: true;
};

export type ModelCatalog = {
  list(refresh?: boolean, model?: string | null): Promise<CliModels | null>;
  invalidate?(): void;
  known(): readonly string[] | null;
  knownEfforts(model: string | null): readonly string[] | null;
  failure(): string | null;
  signedOut?(): boolean;
};

export type ModelCatalogs = Readonly<Partial<Record<CatalogId, ModelCatalog>>>;
export const catalogIds = catalogAgentIds;
export type CatalogId = (typeof catalogIds)[number];

export function isCatalogId(id: string | null): id is CatalogId {
  return (catalogIds as readonly (string | null)[]).includes(id);
}

export type ModelCatalogOptions = {
  readonly command: () => string | null;
  readonly name?: string;
  readonly args?: readonly string[];
  readonly argsFor?: (command: string) => readonly string[];
  readonly signedOutHint?: string;
  readonly env?: () => Readonly<Record<string, string>>;
  readonly envAllowlist?: boolean;
  readonly root: string;
  readonly ttlMs?: number;
  readonly timeoutMs?: number;
  readonly log?: (line: string) => void;
  readonly now?: () => number;
  readonly spawnImpl?: typeof spawn;
};

const listFolder = '_models' as const;
const stderrTailChars = 4_096;

export function readAcpModels(
  options: ModelCatalogOptions,
  command: string,
  model: string | null = null,
): Promise<CliModels> {
  const cwd = prepareGatewayFolder(options.root, listFolder);
  const args = options.argsFor?.(command) ?? options.args ?? [];
  const target = spawnTarget(command, args);
  const child = (options.spawnImpl ?? spawn)(target.command, [...target.args], {
    cwd,
    ...(target.windowsHide === true ? { windowsHide: true } : {}),
    ...(target.windowsVerbatimArguments === true ? { windowsVerbatimArguments: true } : {}),
    env: {
      ...(options.envAllowlist === true ? allowlistedEnv() : childEnv()),
      ...options.env?.(),
      PWD: cwd,
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  return new Promise<CliModels>((resolve, reject) => {
    const timer = setTimeout(
      () => finish(new Error('model list timed out')),
      options.timeoutMs ?? 30_000,
    );
    let done = false;
    const finish = (outcome: Error | CliModels): void => {
      if (done) {
        return;
      }
      done = true;
      clearTimeout(timer);
      if (child.exitCode === null && child.signalCode === null) {
        stopChild(child, 2_000);
      }
      if (outcome instanceof Error) {
        reject(outcome);
      } else {
        resolve(outcome);
      }
    };
    const send = (id: number, method: string, params: Record<string, unknown>): void => {
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    };
    child.on('error', () => finish(new Error('model list agent could not start')));
    let stderrTail = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      stderrTail = (stderrTail + chunk).slice(-stderrTailChars);
    });
    child.on('close', (code: number | null, signal: NodeJS.Signals | null) => {
      const status = code !== null ? `code ${code}` : `signal ${signal ?? 'unknown'}`;
      const lastLine = stderrTail
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.length > 0)
        .at(-1);
      finish(new Error(`model list agent exited (${status})${lastLine ? `: ${lastLine}` : ''}`));
    });
    child.stdin.on('error', () => undefined);
    let first: unknown = null;
    const lines = new AcpLineReader(
      maxAcpLineBytes,
      (bytes) => {
        const line = bytes.toString('utf8');
        let message: unknown;
        try {
          message = JSON.parse(line);
        } catch {
          return;
        }
        if (!isRecord(message) || message['method'] !== undefined) {
          return;
        }
        const error = message['error'];
        if (error !== undefined) {
          const code = isRecord(error) && typeof error['code'] === 'number' ? error['code'] : null;
          const reason =
            isRecord(error) && typeof error['message'] === 'string' ? error['message'] : '';
          finish(new AcpRequestError(JSON.stringify(error).slice(0, 300), code, reason));
        } else if (message['id'] === 0) {
          send(1, 'session/new', { cwd, mcpServers: [] });
        } else if (message['id'] === 1) {
          const result = message['result'];
          const sessionId = isRecord(result) ? result['sessionId'] : undefined;
          if (model === null || typeof sessionId !== 'string' || usesSetModel(result)) {
            finish(sessionModels(result));
          } else {
            first = result;
            send(2, 'session/set_config_option', { sessionId, configId: 'model', value: model });
          }
        } else if (message['id'] === 2) {
          finish(withEfforts(sessionModels(first), message['result']));
        }
      },
      (dropped) => finish(new Error(`model list: ${dropped.error.message}`)),
    );
    child.stdout.on('data', (chunk: Buffer) => lines.push(chunk));
    send(0, 'initialize', {
      protocolVersion: 1,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: 'fauve', version: '0.1.0' },
    });
  });
}

export function sessionModels(result: unknown): CliModels | Error {
  const option = modelOption(result);
  if (option === null) {
    return new Error('the agent offers no model option');
  }
  const flat = option.entries;
  const models: ModelSummary[] = [];
  for (const entry of flat) {
    if (!isRecord(entry) || typeof entry['value'] !== 'string' || entry['value'] === 'default') {
      continue;
    }
    const label = typeof entry['name'] === 'string' ? printable(entry['name']).slice(0, 80) : '';
    const description =
      typeof entry['description'] === 'string' ? printable(entry['description']).slice(0, 200) : '';
    const candidate = {
      provider: 'claude',
      models: [
        {
          id: entry['value'],
          label: label || entry['value'],
          ...(description ? { description } : {}),
        },
      ],
      defaultId: null,
    };
    const parsed = parseModelList(candidate);
    if (parsed.success && parsed.data.models[0] !== undefined) {
      models.push(parsed.data.models[0]);
    }
  }
  const current = option.current;
  return {
    models,
    currentId:
      typeof current === 'string' && models.some((model) => model.id === current) ? current : null,
    ...sessionEfforts(result),
    ...(usesSetModel(result) ? { sharedEfforts: true } : {}),
  };
}

function withEfforts(models: CliModels | Error, result: unknown): CliModels | Error {
  return models instanceof Error ? models : { ...models, ...sessionEfforts(result) };
}

const oldOpencodeDatabase = 'Database is not empty and has no session table';

function withHint(failure: string, signedOut: boolean, signedOutHint: string | undefined): string {
  if (failure.includes(oldOpencodeDatabase)) {
    return `${failure}. The OpenCode on the host is older than its database: update OpenCode in Settings.`;
  }
  if (signedOutHint !== undefined && signedOut) {
    return `${failure}. Not signed in on the host: ${signedOutHint}`;
  }
  return failure;
}

export function modelCatalog(options: ModelCatalogOptions): ModelCatalog {
  const now = options.now ?? Date.now;
  const ttlMs = options.ttlMs ?? 300_000;
  let generation = 0;
  const cached = new Map<string, { readonly at: number; readonly value: CliModels }>();
  const cachedFor = (model: string | null) => {
    const base = cached.get('');
    if (model === null) return base;
    if (base?.value.sharedEfforts && base.value.models.some((entry) => entry.id === model)) {
      return base;
    }
    return cached.get(model);
  };
  const inFlight = new Map<string, Promise<CliModels | null>>();
  let failure: string | null = null;
  let signedOut = false;
  return {
    invalidate() {
      generation++;
      cached.clear();
      inFlight.clear();
      failure = null;
      signedOut = false;
    },
    list(refresh = false, model = null) {
      const started = generation;
      const key = model ?? '';
      const hit = cachedFor(model);
      if (!refresh && hit !== undefined && now() - hit.at < ttlMs) {
        return Promise.resolve(hit.value);
      }
      const running = inFlight.get(key);
      if (running !== undefined) {
        return running;
      }
      const read = Promise.resolve().then(async () => {
        try {
          if (started !== generation) return null;
          const command = options.command();
          if (command === null) {
            signedOut = false;
            failure = `${options.name ?? 'the agent'} is not on the gateway's PATH`;
            (options.log ?? defaultLog)(`models: ${failure}`);
            return null;
          }
          const value = await readAcpModels(options, command, model);
          if (started !== generation) return null;
          cached.set(key, { at: now(), value });
          failure = null;
          signedOut = false;
          return value;
        } catch (error) {
          if (started !== generation) return null;
          signedOut = error instanceof AcpRequestError && error.authRequired;
          failure = withHint(
            printable(error instanceof Error ? error.message : 'list failed').slice(0, 300),
            signedOut,
            options.signedOutHint,
          );
          (options.log ?? defaultLog)(`models: ${failure}`);
          return null;
        } finally {
          if (started === generation) inFlight.delete(key);
        }
      });
      inFlight.set(key, read);
      return read;
    },
    known() {
      const hit = cached.get('') ?? cached.values().next().value;
      return hit?.value.models.map((model) => model.id) ?? null;
    },
    failure: () => failure,
    signedOut: () => signedOut,
    knownEfforts(model) {
      return cachedFor(model)?.value.efforts.map((effort) => effort.id) ?? null;
    },
  };
}

export async function effortsFor(
  catalog: ModelCatalog,
  list: CliModels,
  model: string | null,
  refresh = false,
): Promise<Pick<CliModels, 'efforts' | 'currentEffort'>> {
  const none = { efforts: [], currentEffort: null };
  if (model === null || model === list.currentId) {
    return list;
  }
  if (!list.models.some((entry) => entry.id === model)) {
    return none;
  }
  // readAcpModels stops at session/new for these adapters. A second process,
  // even during an explicit refresh, would just return the same session options.
  if (list.sharedEfforts) return list;
  return (await catalog.list(refresh, model)) ?? none;
}

export type ModelTarget =
  | { readonly kind: 'agent'; readonly catalog: CatalogId }
  | { readonly kind: 'cli'; readonly catalog: 'claude'; readonly defaultId: string };

export function effectiveAgent(
  bot: { readonly agent: string | null },
  defaultAgent: string | null | undefined,
): string | null {
  return bot.agent ?? defaultAgent ?? null;
}

export function modelTarget(
  bot: { readonly agent: string | null },
  provider: ModelProvider,
  defaultAgent: string | null = null,
): ModelTarget | null {
  const agent = effectiveAgent(bot, defaultAgent);
  if (isCatalogId(agent)) {
    return { kind: 'agent', catalog: agent };
  }
  if (agent === null && provider instanceof ClaudeCodeModelProvider) {
    return { kind: 'cli', catalog: 'claude', defaultId: provider.defaultModel };
  }
  return null;
}

export function defaultCatalog(
  provider: ModelProvider,
  defaultAgent: string | null,
): CatalogId | null {
  return modelTarget({ agent: null }, provider, defaultAgent)?.catalog ?? null;
}

export function agentModelCatalogs(
  entries: readonly {
    readonly id: string;
    readonly command: string;
    readonly args: readonly string[];
    readonly env: Readonly<Record<string, string>>;
    readonly isolated?: boolean;
    readonly isolatedHome?: AgentEntry['isolatedHome'];
    readonly label?: string;
    readonly helpArgs?: HelpArgsPicker;
    readonly hostSignIn?: string;
  }[],
  resolve: (command: string) => string | null,
  root: string,
  privateEnv: (root: string) => Readonly<Record<string, string>>,
): ModelCatalogs {
  const catalogs: Partial<Record<CatalogId, ModelCatalog>> = {};
  for (const entry of entries) {
    if (!isCatalogId(entry.id)) {
      continue;
    }
    const helpArgs = entry.helpArgs;
    catalogs[entry.id] = modelCatalog({
      command: () => resolve(entry.command),
      name: entry.command,
      args: entry.args,
      ...(helpArgs === undefined
        ? {}
        : {
            argsFor: (command: string) => {
              const picked = entryArgs(
                { label: entry.label ?? entry.id, args: entry.args, helpArgs },
                command,
              );
              return [...picked.args, ...(picked.serverArgs?.([]) ?? [])];
            },
          }),
      ...(entry.hostSignIn === undefined ? {} : { signedOutHint: entry.hostSignIn }),
      env: () =>
        entry.isolated === true
          ? {
              ...entry.env,
              ...privateEnv(root),
              ...(entry.isolatedHome === undefined ? {} : privateHomeEnv(root, entry.isolatedHome)),
            }
          : entry.env,
      ...(entry.isolated === true ? { envAllowlist: true } : {}),
      root,
    });
  }
  return catalogs;
}
