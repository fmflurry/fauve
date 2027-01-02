import { randomUUID } from 'node:crypto';
import {
  nextReceipts,
  type ServerEvent,
  statusWithoutLabel,
  type BotTurn,
  type BotTurnKind,
  type BotTurnsEvent,
  type SessionReply,
} from '@fauve/shared';

export type TurnInfo = {
  readonly kind: BotTurnKind;
  readonly label: string;
  readonly sessionId?: string;
  readonly boardId?: string;
  readonly status?: string;
  readonly receipts?: BotTurn['receipts'];
};

const fallbackTurn: TurnInfo = { kind: 'other', label: 'Working' };

type TurnNotice = Pick<BotTurnsEvent, 'reply' | 'approvalId'>;
type TurnListener = (botId: string, turns: readonly BotTurn[], notice?: TurnNotice) => void;

type RunningTurn = {
  readonly stop: AbortController;
  summary: BotTurn;
};

export const statusEveryMs = 1000;
const statusMaxLength = 200;

function cutStatus(text: string, label: string): string {
  const line = statusWithoutLabel(text, label);
  const points = Array.from(line);
  return points.length > statusMaxLength ? points.slice(0, statusMaxLength).join('') : line;
}

export class BotTurns {
  private readonly running = new Map<string, Map<string, RunningTurn>>();
  private readonly listeners = new Set<
    (botId: string, working: boolean, turns: readonly BotTurn[]) => void
  >();
  private readonly turnListeners = new Set<TurnListener>();
  private readonly statusTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly statusTold = new Map<string, number>();

  constructor(private readonly clock: () => Date = () => new Date()) {}

  get(botId: string): ReadonlySet<AbortController> | undefined {
    const turns = this.running.get(botId);
    return turns === undefined ? undefined : new Set([...turns.values()].map((turn) => turn.stop));
  }

  has(botId: string): boolean {
    return this.running.has(botId);
  }

  working(): string[] {
    return [...this.running.keys()];
  }

  list(botId: string): readonly BotTurn[] {
    return [...(this.running.get(botId)?.values() ?? [])].map((turn) => turn.summary);
  }

  idFor(botId: string, signal: AbortSignal): string | undefined {
    return [...(this.running.get(botId)?.values() ?? [])].find(
      (turn) => turn.stop.signal === signal,
    )?.summary.id;
  }

  join(
    botId: string,
    stop: AbortController,
    info: TurnInfo = fallbackTurn,
  ): (reply?: Omit<SessionReply, 'turnId'>) => void {
    const turns = this.running.get(botId) ?? new Map<string, RunningTurn>();
    const started = turns.size === 0;
    this.running.set(botId, turns);
    const label = turnLabel(info.label);
    const status = info.status === undefined ? '' : cutStatus(info.status, label);
    const summary: BotTurn = {
      id: randomUUID(),
      kind: info.kind,
      label,
      startedAt: this.clock().toISOString(),
      ...(info.boardId ? { boardId: info.boardId } : {}),
      ...(info.sessionId === undefined ? {} : { sessionId: info.sessionId }),
      ...(status.length === 0 ? {} : { status }),
      ...(info.receipts?.length ? { receipts: info.receipts } : {}),
    };
    turns.set(summary.id, { stop, summary });
    if (started) {
      this.tell(botId, true);
    }
    this.tellTurns(botId);
    let left = false;
    return (reply) => {
      if (left) {
        return;
      }
      left = true;
      const current = this.running.get(botId);
      if (current?.get(summary.id) === undefined) {
        return;
      }
      current.delete(summary.id);
      if (current.size === 0) {
        this.running.delete(botId);
      }
      // Send the verdict before bot.working clears the client's last running turn.
      if (reply) this.tellTurns(botId, { reply: { ...reply, turnId: summary.id } });
      if (!this.has(botId)) this.tell(botId, false);
      if (!reply) this.tellTurns(botId);
    };
  }

  requestApproval(botId: string, approvalId: string): void {
    this.tellTurns(botId, { approvalId });
  }

  followBoard(
    botId: string,
    stop: AbortController,
    boardId: string | undefined,
    content: string,
  ): void {
    const turn = [...(this.running.get(botId)?.values() ?? [])].find((row) => row.stop === stop);
    if (!turn || turn.summary.boardId === boardId) return;
    // The preview and status can still describe the previous board.
    turn.summary = {
      ...turn.summary,
      boardId,
      label: turnLabel(content),
      preview: undefined,
      receipts: undefined,
      status: undefined,
    };
    this.tellTurns(botId);
  }

  receive(botId: string, stop: AbortController, event: ServerEvent): void {
    if (
      event.type !== 'chat.ack' &&
      event.type !== 'chat.message' &&
      !(event.type === 'chat.status' && event.kind === 'intent')
    )
      return;
    const turn = [...(this.running.get(botId)?.values() ?? [])].find((row) => row.stop === stop);
    if (!turn) return;
    const previous = turn.summary.receipts ?? [];
    const receipts = nextReceipts(previous, event);
    if (receipts === previous) return;
    turn.summary = { ...turn.summary, receipts };
    this.tellTurns(botId);
  }

  setPreview(botId: string, stop: AbortController, preview: string | undefined): void {
    const turn = [...(this.running.get(botId)?.values() ?? [])].find((row) => row.stop === stop);
    if (!turn || turn.summary.preview === preview) return;
    turn.summary = { ...turn.summary, preview };
    this.tellTurns(botId);
  }

  setStatus(botId: string, stop: AbortController, status: string): void {
    const turn = [...(this.running.get(botId)?.values() ?? [])].find(
      (running) => running.stop === stop,
    );
    if (turn === undefined) {
      return;
    }
    const text = cutStatus(status, turn.summary.label);
    if (text.length === 0 || turn.summary.status === text) {
      return;
    }
    turn.summary = { ...turn.summary, status: text };
    if (this.statusTimers.has(botId)) {
      return;
    }
    const wait = Math.max(0, (this.statusTold.get(botId) ?? 0) + statusEveryMs - Date.now());
    const timer = setTimeout(() => {
      this.statusTimers.delete(botId);
      if (this.running.has(botId)) {
        this.statusTold.set(botId, Date.now());
        this.tellTurns(botId);
      } else {
        this.statusTold.delete(botId);
      }
    }, wait);
    timer.unref();
    this.statusTimers.set(botId, timer);
  }

  stop(botId: string, turnId: string, reason?: unknown): boolean {
    const turns = this.running.get(botId);
    const turn = turns?.get(turnId);
    if (turns === undefined || turn === undefined) {
      return false;
    }
    turns.delete(turnId);
    if (turns.size === 0) {
      this.running.delete(botId);
    }
    turn.stop.abort(reason);
    if (turns.size === 0) {
      this.tell(botId, false);
    }
    this.tellTurns(botId);
    return true;
  }

  onWorking(
    listener: (botId: string, working: boolean, turns: readonly BotTurn[]) => void,
  ): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  onTurns(listener: TurnListener): () => void {
    this.turnListeners.add(listener);
    return () => {
      this.turnListeners.delete(listener);
    };
  }

  private tell(botId: string, working: boolean): void {
    const turns = this.list(botId);
    for (const listener of [...this.listeners]) {
      try {
        listener(botId, working, turns);
      } catch {
        // A broken listener must not stop a turn or the other listeners.
      }
    }
  }

  private tellTurns(botId: string, notice?: TurnNotice): void {
    const turns = this.list(botId);
    for (const listener of [...this.turnListeners]) {
      try {
        listener(botId, turns, notice);
      } catch {
        // A broken listener must not stop a turn or the other listeners.
      }
    }
  }
}

export function turnLabel(content: string, max = 80): string {
  const line = content.replace(/\s+/g, ' ').trim();
  if (line.length === 0) {
    return 'Working';
  }
  const points = Array.from(line);
  return points.length > max ? `${points.slice(0, max).join('')}…` : line;
}
