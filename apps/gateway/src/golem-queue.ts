import { printable } from './printable.js';

export type QueueTurns = {
  has(botId: string): boolean;
  onWorking(listener: (botId: string, working: boolean) => void): () => void;
};

export type QueuedRunKind = 'routine' | 'watch' | 'handoff';

export type QueuedRun = {
  readonly kind: QueuedRunKind;
  readonly label: string;
  readonly key?: string;
  readonly run: () => Promise<void>;
};

export type QueuedView = { readonly kind: QueuedRunKind; readonly label: string };

export type QueueSnapshot = {
  readonly botId: string;
  readonly running: (QueuedView & { readonly since: number }) | null;
  readonly waiting: readonly (QueuedView & { readonly since: number })[];
};

export function scheduledRoutineLimit(env: NodeJS.ProcessEnv, memoryBytes: number): number {
  const value = env.FAUVE_ROUTINE_CONCURRENCY?.trim() ?? '';
  if (/^\d{1,3}$/.test(value)) return Number(value) || Infinity;
  return memoryBytes <= 8 * 1024 ** 3 ? 2 : Infinity;
}

export class GolemQueue {
  private activeRoutines = 0;
  private readonly waiting = new Map<string, QueuedRun[]>();
  private readonly running = new Set<string>();
  private readonly runningKeys = new Map<string, string | undefined>();
  private readonly unsubscribe: () => void;
  private closed = false;
  private readonly settledListeners = new Set<() => void>();
  private readonly changeListeners = new Set<() => void>();
  private readonly queuedAt = new WeakMap<QueuedRun, number>();
  private readonly runningNow = new Map<string, QueuedView & { readonly since: number }>();

  constructor(
    private readonly turns: QueueTurns,
    private readonly log?: (line: string) => void,
    private readonly routineLimit = Infinity,
  ) {
    this.unsubscribe = turns.onWorking((botId, working) => {
      if (!working) {
        this.pump(botId);
      }
    });
  }

  enqueue(botId: string, run: QueuedRun): number {
    if (this.closed) {
      return -1;
    }
    const list = this.waiting.get(botId) ?? [];
    const ahead = list.length + (this.running.has(botId) || this.turns.has(botId) ? 1 : 0);
    list.push(run);
    this.queuedAt.set(run, Date.now());
    this.waiting.set(botId, list);
    this.pump(botId);
    this.tellChanged();
    return ahead;
  }

  pending(botId: string): readonly QueuedView[] {
    return (this.waiting.get(botId) ?? []).map(({ kind, label }) => ({ kind, label }));
  }

  snapshot(): QueueSnapshot[] {
    const ids = new Set([...this.waiting.keys(), ...this.runningNow.keys()]);
    return [...ids].map((botId) => ({
      botId,
      running: this.runningNow.get(botId) ?? null,
      waiting: (this.waiting.get(botId) ?? []).map((run) => ({
        kind: run.kind,
        label: run.label,
        since: this.queuedAt.get(run) ?? Date.now(),
      })),
    }));
  }

  onChange(listener: () => void): () => void {
    this.changeListeners.add(listener);
    return () => this.changeListeners.delete(listener);
  }

  holds(botId: string, key: string): boolean {
    return (
      this.runningKeys.get(botId) === key ||
      (this.waiting.get(botId) ?? []).some((run) => run.key === key)
    );
  }

  busy(botId: string): boolean {
    return this.running.has(botId);
  }

  forget(botId: string): void {
    this.waiting.delete(botId);
    this.tellChanged();
  }

  idle(): Promise<void> {
    if (this.quiet()) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      const check = (): void => {
        if (this.quiet()) {
          this.settledListeners.delete(check);
          resolve();
        }
      };
      this.settledListeners.add(check);
    });
  }

  close(): void {
    this.closed = true;
    this.unsubscribe();
    this.waiting.clear();
    this.tellSettled();
  }

  private quiet(): boolean {
    if (this.running.size > 0) {
      return false;
    }
    for (const [botId, list] of this.waiting) {
      if (list.length > 0 && !this.turns.has(botId)) {
        return false;
      }
    }
    return true;
  }

  private pump(botId: string): void {
    if (this.closed || this.running.has(botId) || this.turns.has(botId)) {
      return;
    }
    const list = this.waiting.get(botId);
    if (list?.[0]?.kind === 'routine' && this.activeRoutines >= this.routineLimit) return;
    const next = list?.shift();
    if (list !== undefined) {
      this.waiting.delete(botId);
      if (list.length > 0) this.waiting.set(botId, list);
    }
    if (next === undefined) {
      this.tellSettled();
      return;
    }
    if (next.kind === 'routine') this.activeRoutines++;
    this.running.add(botId);
    this.runningKeys.set(botId, next.key);
    this.runningNow.set(botId, { kind: next.kind, label: next.label, since: Date.now() });
    this.tellChanged();
    let done: Promise<void>;
    try {
      done = next.run();
    } catch (error) {
      done = Promise.reject(error);
    }
    void done
      .catch((error: unknown) => {
        this.log?.(
          `queue: bot=${botId} ${next.kind} "${printable(next.label)}" failed: ${printable(
            error instanceof Error ? error.message : String(error),
          )}`,
        );
      })
      .finally(() => {
        if (next.kind === 'routine') this.activeRoutines--;
        this.running.delete(botId);
        this.runningKeys.delete(botId);
        this.runningNow.delete(botId);
        this.tellChanged();
        if (next.kind === 'routine' && this.routineLimit !== Infinity) {
          for (const waitingId of [...this.waiting.keys()]) this.pump(waitingId);
        } else {
          this.pump(botId);
        }
        this.tellSettled();
      });
  }

  private tellChanged(): void {
    for (const listener of [...this.changeListeners]) {
      listener();
    }
  }

  private tellSettled(): void {
    for (const listener of [...this.settledListeners]) {
      listener();
    }
  }
}
