import { messageMaxLength } from '@fauve/shared';
import type { BotTurns } from './bot-turns.js';
import { quietReply, reactionLines, runChatTurn, type ChatTurnDeps } from './chat-turn.js';

export const reactionTurnDelayMs = 10_000;

export const reactionTurnInstruction =
  `Reply ${quietReply} unless a short follow-up really helps the owner, e.g. ask what went ` +
  'wrong after a sad or angry reaction, or go ahead after a thumbs up on a proposal you made.';

export type ReactionTurnResult = 'none' | 'quiet' | 'kept' | 'failed';

export function reactionTurnContent(lines: readonly string[]): string {
  const kept = [...lines];
  const size = (): number => [...kept, '', reactionTurnInstruction].join('\n').length;
  while (kept.length > 1 && size() > messageMaxLength) {
    kept.shift();
  }
  return [...kept, '', reactionTurnInstruction].join('\n');
}

export async function runReactionTurn(
  deps: ChatTurnDeps,
  botId: string,
): Promise<ReactionTurnResult> {
  const bot = deps.store.getBot(botId);
  if (bot === null) {
    return 'none';
  }
  const lines = reactionLines(deps.store.takeNewReactions(botId));
  if (lines.length === 0) {
    return 'none';
  }
  const stop = new AbortController();
  const leave =
    deps.trackTurn?.(botId, stop, { kind: 'other', label: 'Reading your reaction' }) ??
    (() => undefined);
  let promptId: string | null = null;
  let replyId: string | null = null;
  let reply = '';
  let failed = false;
  let asked = false;
  try {
    for await (const event of runChatTurn(deps, {
      botId,
      content: reactionTurnContent(lines),
      requestId: deps.ids(),
      quiet: true,
      reaction: true,
      signal: stop.signal,
    })) {
      if (event.type === 'chat.ack') {
        promptId = event.userMessage.id;
      } else if (event.type === 'chat.done') {
        asked = event.notify === true;
        replyId = event.assistantMessage.id;
        reply = event.assistantMessage.content;
      } else if (event.type === 'chat.error') {
        failed = true;
      }
    }
  } catch {
    failed = true;
  } finally {
    leave();
    if (promptId !== null) {
      deps.store.deleteMessage(promptId);
    }
  }
  if (failed || replyId === null) {
    if (replyId !== null) {
      deps.store.deleteMessage(replyId);
    }
    deps.log?.(`reactions: the quiet turn of bot=${botId} failed`);
    return 'failed';
  }
  const said = reply.trim();
  if (said.length === 0 || said.endsWith(quietReply)) {
    deps.store.deleteMessage(replyId);
    return 'quiet';
  }
  deps.notify?.({
    title: bot.name,
    body: reply,
    botId,
    event: { kind: 'reply', asked },
    direct: true,
  });
  return 'kept';
}

type Clock = {
  readonly set: (fn: () => void, ms: number) => unknown;
  readonly clear: (handle: unknown) => void;
};

const realClock: Clock = {
  set(fn, ms) {
    const timer = setTimeout(fn, ms);
    timer.unref();
    return timer;
  },
  clear(handle) {
    clearTimeout(handle as ReturnType<typeof setTimeout>);
  },
};

export type ReactionTurnsOptions = {
  readonly turns: BotTurns;
  readonly changed: (botId: string, messageId: string) => boolean;
  readonly run: (botId: string) => Promise<unknown>;
  readonly delayMs?: number;
  readonly clock?: Clock;
};

export class ReactionTurns {
  private readonly timers = new Map<string, unknown>();
  private readonly waiting = new Set<string>();
  private readonly running = new Set<string>();
  private readonly delayMs: number;
  private readonly clock: Clock;
  private readonly unlisten: () => void;

  constructor(private readonly options: ReactionTurnsOptions) {
    this.delayMs = options.delayMs ?? reactionTurnDelayMs;
    this.clock = options.clock ?? realClock;
    this.unlisten = options.turns.onWorking((botId, working) => {
      if (!working) {
        this.kick(botId);
      }
    });
  }

  reacted(botId: string, messageId: string): void {
    const key = `${botId}\n${messageId}`;
    const pending = this.timers.get(key);
    if (pending !== undefined) {
      this.clock.clear(pending);
      this.timers.delete(key);
    }
    if (!this.options.changed(botId, messageId)) {
      return;
    }
    this.timers.set(
      key,
      this.clock.set(() => {
        this.timers.delete(key);
        this.waiting.add(botId);
        this.kick(botId);
      }, this.delayMs),
    );
  }

  hasWork(): boolean {
    return this.timers.size > 0 || this.waiting.size > 0 || this.running.size > 0;
  }

  pending(botId: string): boolean {
    return (
      this.waiting.has(botId) || [...this.timers.keys()].some((key) => key.startsWith(`${botId}\n`))
    );
  }

  close(): void {
    this.unlisten();
    for (const handle of this.timers.values()) {
      this.clock.clear(handle);
    }
    this.timers.clear();
    this.waiting.clear();
  }

  private kick(botId: string): void {
    if (!this.waiting.has(botId) || this.running.has(botId) || this.options.turns.has(botId)) {
      return;
    }
    this.waiting.delete(botId);
    this.running.add(botId);
    void this.options
      .run(botId)
      .catch(() => undefined)
      .finally(() => {
        this.running.delete(botId);
        this.kick(botId);
      });
  }
}
