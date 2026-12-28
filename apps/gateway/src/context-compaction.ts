import {
  contextBudget,
  contextErrorMaxLength,
  contextThresholdTokens,
  maskedSecret,
  redactSecrets,
  type BotContext,
  type ChatMessage,
} from '@fauve/shared';
import { maxNewSessionMessages, newestRows } from './acp-provider.js';
import type { GolemContextState } from './context-store.js';
import type { ModelProvider } from './echo-provider.js';
import { printable } from './printable.js';
import type { AgentSession, BotStore } from './store.js';

export const compactionMinHeadroomShare = 0.2;
export const compactionStopAfter = 2;
export const summaryInputMaxChars = 150_000;
export const summaryMaxChars = 16_000;
export const compactionLabel = 'Compacting context';
const running = new Map<string, AbortController>();

export function compactionRunning(botId: string): boolean {
  return running.has(botId);
}

export function holdCompaction(botId: string, stop: AbortController): (() => void) | null {
  if (running.has(botId)) {
    return null;
  }
  running.set(botId, stop);
  return () => {
    if (running.get(botId) === stop) {
      running.delete(botId);
    }
  };
}

export function withoutStatusLine(text: string): string {
  return text.replace(/^\s*STATUS:[^\n]*(?:\n|$)/, '').trim();
}

export function stoppedReason(state: GolemContextState): string | null {
  if (state.failures >= compactionStopAfter) {
    const why = state.lastError === null ? '' : ` Last error: ${state.lastError}`;
    return cut(`Automatic compaction stopped after ${state.failures} failed tries.${why}`);
  }
  if (state.ineffective >= compactionStopAfter) {
    return 'Automatic compaction stopped: twice it freed no room in the context.';
  }
  return null;
}

function cut(text: string): string {
  const line = printable(text).replace(/\s+/g, ' ').trim();
  return line.length > contextErrorMaxLength
    ? `${line.slice(0, contextErrorMaxLength - 1)}…`
    : line;
}

export type CompactionCheck = {
  readonly usedTokens: number | null;
  readonly windowTokens: number | null;
  readonly threshold: number | null;
  readonly autoCompact: boolean;
  readonly state: GolemContextState;
};

export function compactionHeadroom(budget: number, baseTokens: number | null): number {
  return Math.max(budget - (baseTokens ?? 0), Math.ceil(budget * compactionMinHeadroomShare));
}

export function compactionTriggerTokens(
  budget: number,
  threshold: number | null,
  baseTokens: number | null,
): number {
  return (
    (baseTokens ?? 0) + contextThresholdTokens(compactionHeadroom(budget, baseTokens), threshold)
  );
}

export function sessionCeilingTokens(budget: number, baseTokens: number | null): number {
  return Math.max(budget, (baseTokens ?? 0) + compactionHeadroom(budget, baseTokens));
}

export function compactionDue(check: CompactionCheck): boolean {
  const used = check.usedTokens;
  if (!check.autoCompact || used === null || stoppedReason(check.state) !== null) {
    return false;
  }
  const budget = contextBudget(check.windowTokens);
  return used >= compactionTriggerTokens(budget, check.threshold, check.state.baseTokens);
}

export function afterTurn(
  state: GolemContextState,
  usage: {
    readonly usedTokens: number | null;
    readonly windowTokens: number | null;
    readonly threshold: number | null;
  },
): GolemContextState {
  const windowTokens = usage.windowTokens ?? state.windowTokens;
  const next = { ...state, windowTokens };
  if (usage.usedTokens === null || !state.awaitingAfter) {
    return next;
  }
  const freedNothing = state.beforeTokens !== null && usage.usedTokens >= state.beforeTokens;
  return {
    ...next,
    awaitingAfter: false,
    baseTokens: usage.usedTokens,
    ineffective: freedNothing ? state.ineffective + 1 : 0,
  };
}

export function afterFailure(state: GolemContextState, error: string): GolemContextState {
  return { ...state, failures: state.failures + 1, lastError: cut(error) };
}

export function contextView(input: {
  readonly session: AgentSession | null;
  readonly state: GolemContextState;
  readonly threshold: number | null;
  readonly autoCompact: boolean;
  readonly compacting: boolean;
  readonly canCompact: boolean;
}): BotContext {
  return {
    usedTokens: input.session?.usedTokens ?? null,
    budgetTokens: contextBudget(input.state.windowTokens),
    windowTokens: input.state.windowTokens,
    threshold: input.threshold ?? 80,
    autoCompact: input.autoCompact,
    compacting: input.compacting,
    lastCompactedAt: input.state.compactedAt,
    lastError: stoppedReason(input.state) ?? input.state.lastError,
    canCompact: input.canCompact,
  };
}

type Row = Pick<ChatMessage, 'role' | 'content'> & { readonly seq: number };

export function summarySplit(
  rows: readonly Row[],
  previous: string | null,
): { readonly older: readonly Row[]; readonly kept: readonly Row[]; readonly dropped: number } {
  const { older, kept } = newestRows(rows);
  let room = summaryInputMaxChars - (previous?.length ?? 0);
  let start = older.length;
  while (start > 0) {
    const length = older[start - 1]?.content.length ?? 0;
    if (length > room) {
      break;
    }
    room -= length;
    start -= 1;
  }
  return { older: older.slice(start), kept, dropped: start };
}

export function summarizerInstructions(botName: string): string {
  return [
    `You are ${printable(botName)}, an agent in Fauve. Your conversation with the owner has grown too long for your context, so you are writing notes to your future self. The next session starts from these notes and the newest messages only.`,
    'Write dense notes, in the language of the conversation, under these headings: Goals of the owner; Decisions; Facts; Open tasks; Files and paths; Current work; Warnings.',
    'Keep names, numbers, commands, paths, URLs, and the owner preferences exactly. Fold the previous notes in: keep what still holds, drop what was finished or replaced.',
    'Never write a secret: no password, token, key, or credential, even if the conversation shows one.',
    'Reply with the notes only. Do not answer the conversation, do not ask a question, do not use a tool, and do not write a STATUS line.',
  ].join('\n\n');
}

export function summarizerPrompt(
  previous: string | null,
  older: readonly Pick<ChatMessage, 'role' | 'content'>[],
  dropped: number,
): string {
  const lines = older.map(
    (row) => `${row.role === 'user' ? 'Owner' : 'You'}: ${row.content.replace(/\r/g, '')}`,
  );
  return [
    previous === null
      ? 'There are no previous notes.'
      : `<previous-notes>\n${previous}\n</previous-notes>`,
    dropped > 0 ? `${dropped} messages before these did not fit and are left out.` : '',
    lines.length > 0 ? `<conversation>\n${lines.join('\n\n')}\n</conversation>` : '',
    'Write the notes now.',
  ]
    .filter((part) => part.length > 0)
    .join('\n\n');
}

export type CompactionRun = {
  readonly store: BotStore;
  readonly botId: string;
  readonly botName: string;
  readonly agent: string | null;
  readonly generation: number;
  readonly model: string | null;
  readonly provider: ModelProvider;
  readonly modelId?: string;
  readonly effort?: string;
  readonly signal?: AbortSignal;
  readonly clock: () => Date;
  readonly automatic?: boolean;
  readonly secrets?: ReadonlyMap<string, string>;
};

export type CompactionOutcome =
  | {
      readonly kind: 'compacted';
      readonly summary: string;
      readonly summarySeq: number | null;
      readonly folded: number;
    }
  | { readonly kind: 'nothing' }
  | { readonly kind: 'stale' }
  | { readonly kind: 'failed'; readonly error: string };

export function hasOlderRows(store: BotStore, botId: string): boolean {
  const state = store.readContext(botId);
  const recent = store.listContextRows(botId, state.summarySeq ?? 0, maxNewSessionMessages + 1);
  return newestRows(recent).older.length > 0;
}

const compactionRowsMax = 20_000;

function scrubSecrets(text: string, secrets: ReadonlyMap<string, string> | undefined): string {
  return secrets === undefined || secrets.size === 0
    ? text
    : redactSecrets(text, secrets, maskedSecret);
}

export async function runCompaction(run: CompactionRun): Promise<CompactionOutcome> {
  const { store, botId } = run;
  const state = store.readContext(botId);
  const session = store.getAgentSession(botId, run.agent);
  const { older, dropped } = summarySplit(
    store.listContextRows(botId, state.summarySeq ?? 0, compactionRowsMax),
    state.summary,
  );
  const last = older.at(-1);
  if (!last) return { kind: 'nothing' };
  const prompt = scrubSecrets(summarizerPrompt(state.summary, older, dropped), run.secrets);
  let text = '';
  try {
    for await (const chunk of run.provider.complete({
      botName: run.botName,
      botId,
      messages: [{ role: 'user', content: prompt }],
      instructions: summarizerInstructions(run.botName),
      warmKey: `${botId}:compact`,
      ...(run.modelId === undefined ? {} : { model: run.modelId }),
      ...(run.effort !== undefined
        ? { effort: run.effort }
        : run.automatic
          ? { autoEffort: 'low' as const }
          : {}),
      ...(run.signal === undefined ? {} : { signal: run.signal }),
    })) {
      if (typeof chunk === 'string') {
        text += chunk;
      } else if (chunk.kind === 'permission') {
        chunk.answer('reject');
      }
    }
  } catch (error) {
    return { kind: 'failed', error: error instanceof Error ? error.message : 'unknown error' };
  }
  if (run.signal?.aborted === true) {
    return { kind: 'stale' };
  }
  const summary = scrubSecrets(withoutStatusLine(text), run.secrets)
    .slice(0, summaryMaxChars)
    .trim();
  if (summary.length === 0) {
    return { kind: 'failed', error: 'The agent wrote no notes' };
  }
  const bot = store.getBot(botId);
  const now = store.getAgentSession(botId, run.agent);
  const latestState = store.readContext(botId);
  if (
    bot === null ||
    store.agentGeneration(botId) !== run.generation ||
    bot.model !== run.model ||
    now?.id !== session?.id ||
    now?.replySeq !== session?.replySeq ||
    now?.seenSeq !== session?.seenSeq ||
    latestState.summarySeq !== state.summarySeq ||
    (run.automatic && !bot.contextAutoCompact)
  ) {
    return { kind: 'stale' };
  }
  const summarySeq = last.seq;
  store.writeContext(botId, {
    ...latestState,
    summary,
    summarySeq,
    compactedAt: run.clock().toISOString(),
    awaitingAfter: true,
    beforeTokens: session?.usedTokens ?? null,
    failures: 0,
    lastError: null,
  });
  store.clearAgentSession(botId, run.generation);
  return { kind: 'compacted', summary, summarySeq, folded: older.length };
}
