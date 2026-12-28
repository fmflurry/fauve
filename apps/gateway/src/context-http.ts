import type { BotContext } from '@fauve/shared';
import { defaultLog } from './claude-provider.js';
import type { BotTurns } from './bot-turns.js';
import { compactBotContext, type ChatTurnDeps } from './chat-turn.js';
import {
  afterFailure,
  compactionDue,
  compactionLabel,
  compactionRunning,
  contextView,
  hasOlderRows,
  holdCompaction,
} from './context-compaction.js';
import { effectiveAgent } from './model-catalog.js';
import type { BotStore } from './store.js';

export function golemContext(
  store: BotStore,
  botId: string,
  defaultAgent: string | null,
  canCompact: boolean,
): BotContext | null {
  const bot = store.getBot(botId);
  if (bot === null) {
    return null;
  }
  return contextView({
    session: store.getAgentSession(botId, effectiveAgent(bot, defaultAgent)),
    state: store.readContext(botId),
    threshold: bot.contextCompactAt,
    autoCompact: bot.contextAutoCompact,
    compacting: compactionRunning(botId),
    canCompact,
  });
}

const compactingListeners = new Set<(botId: string) => void>();

export function onCompacting(listener: (botId: string) => void): () => void {
  compactingListeners.add(listener);
  return () => {
    compactingListeners.delete(listener);
  };
}

function tellCompacting(botId: string): void {
  for (const listener of [...compactingListeners]) {
    try {
      listener(botId);
    } catch {
      // One broken client stream must not keep the others from hearing it.
    }
  }
}

export const automaticCompactionMs = 10_000;

// Housekeeping never joins the queue. A new turn takes priority even when a
// provider ignores cancellation or finishes late with the same ACP session id.
export function idleCompactions(turns: BotTurns, chat: () => ChatTurnDeps) {
  let closed = false;
  const pending = new Map<string, NodeJS.Timeout>();
  const active = new Map<string, AbortController>();

  function cancel(botId: string) {
    clearTimeout(pending.get(botId));
    pending.delete(botId);
    active.get(botId)?.abort();
  }

  const unsubscribe = turns.onWorking((botId, working) => {
    if (working) cancel(botId);
  });

  function schedule(botId: string) {
    if (closed) return;
    cancel(botId);
    const timer = setTimeout(() => {
      pending.delete(botId);
      if (closed || turns.has(botId) || compactionRunning(botId)) return;
      try {
        startIfDue(chat(), botId);
      } catch (error) {
        defaultLog(`Could not start idle compaction for ${botId}: ${String(error)}`);
      }
    }, 250).unref();
    pending.set(botId, timer);
  }

  function startIfDue(deps: ChatTurnDeps, botId: string) {
    const { store } = deps;
    const bot = store.getBot(botId);
    if (!bot) return;
    const session = store.getAgentSession(botId, effectiveAgent(bot, deps.defaultAgent));
    const state = store.readContext(botId);
    const due = compactionDue({
      usedTokens: session?.usedTokens ?? null,
      windowTokens: state.windowTokens,
      threshold: bot.contextCompactAt,
      autoCompact: bot.contextAutoCompact,
      state,
    });
    if (!due || !hasOlderRows(store, botId)) return;
    startCompaction(deps, turns, botId, active);
  }

  function close() {
    closed = true;
    unsubscribe();
    for (const id of [...pending.keys(), ...active.keys()]) cancel(id);
  }

  return { schedule, close };
}

function startCompaction(
  deps: ChatTurnDeps,
  turns: BotTurns,
  botId: string,
  idle?: Map<string, AbortController>,
): void {
  const generation = deps.store.agentGeneration(botId) ?? 0;
  const stop = new AbortController();
  const release = holdCompaction(botId, stop);
  if (!release) return;
  const leave = idle
    ? undefined
    : turns.join(botId, stop, { kind: 'other', label: compactionLabel });
  let deadline: NodeJS.Timeout | undefined;
  if (idle) {
    idle.set(botId, stop);
    deadline = setTimeout(() => {
      // Only a deadline counts as a failure. A new turn simply takes over.
      stop.abort();
      try {
        if (deps.store.agentGeneration(botId) === generation) {
          deps.store.writeContext(
            botId,
            afterFailure(deps.store.readContext(botId), 'Idle compaction timed out'),
          );
        }
        deps.log?.(`context compaction timed out: bot=${botId} limit=${automaticCompactionMs}ms`);
      } catch (error) {
        deps.log?.(`Could not record idle compaction timeout for ${botId}: ${String(error)}`);
      }
    }, automaticCompactionMs).unref();
  }
  const finish = () => {
    stop.signal.removeEventListener('abort', finish);
    clearTimeout(deadline);
    idle?.delete(botId);
    release();
    leave?.();
    tellCompacting(botId);
  };
  stop.signal.addEventListener('abort', finish, { once: true });
  tellCompacting(botId);
  void compactBotContext(deps, botId, stop.signal, generation, idle !== undefined)
    .catch((error: unknown) => {
      deps.log?.(`context compaction crashed: bot=${botId} ${String(error)}`);
    })
    .finally(() => {
      if (!stop.signal.aborted) finish();
    });
}

export type ContextHttp = {
  readonly store: BotStore;
  readonly turns: BotTurns;
  readonly method: string;
  readonly path: string;
  readonly defaultAgent: string | null;
  readonly canCompact: boolean;
  readonly chat: () => ChatTurnDeps;
  readonly write: (status: number, body: unknown) => void;
};

const notFound = { error: { code: 'bot_not_found', message: 'Agent not found' } };
const busy = {
  error: { code: 'golem_busy', message: 'The agent is working; compact once it is idle' },
};
const nothing = {
  error: {
    code: 'nothing_to_compact',
    message: 'Nothing to compact yet: the context holds only the newest messages',
  },
};

export function contextRoutes(http: ContextHttp): boolean {
  const match = http.path.match(/^\/v1\/bots\/([^/]+)\/context(\/compact)?$/);
  if (match === null) {
    return false;
  }
  let botId: string;
  try {
    botId = decodeURIComponent(match[1] ?? '');
  } catch {
    http.write(404, notFound);
    return true;
  }
  const compact = match[2] !== undefined;
  if (!compact && http.method === 'GET') {
    const context = golemContext(http.store, botId, http.defaultAgent, http.canCompact);
    http.write(context === null ? 404 : 200, context ?? notFound);
    return true;
  }
  if (!compact || http.method !== 'POST') {
    return false;
  }
  if (http.store.getBot(botId) === null) {
    http.write(404, notFound);
    return true;
  }
  if (http.turns.has(botId) || compactionRunning(botId)) {
    http.write(409, busy);
    return true;
  }
  if (!hasOlderRows(http.store, botId)) {
    http.write(409, nothing);
    return true;
  }
  http.store.writeContext(botId, { ...http.store.readContext(botId), ineffective: 0 });
  startCompaction(http.chat(), http.turns, botId);
  http.write(202, golemContext(http.store, botId, http.defaultAgent, http.canCompact));
  return true;
}
