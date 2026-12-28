import type { OpenCodeService } from './opencode-service.js';
import type { CleanupResult } from './opencode-sessions.js';

export const restartPollMs = 1_000;
export const restartSettleMs = 180_000;
const maxAttempts = 60;

export type RestartOutcome = 'absent' | 'unchanged' | 'cleaned' | 'failed';

export type RestartDeps = {
  readonly read: () => Promise<OpenCodeService | null>;
  readonly clean: (service: OpenCodeService) => Promise<CleanupResult>;
  readonly log?: (line: string) => void;
  readonly now?: () => number;
  readonly settleMs?: number;
};

type Clearing = {
  readonly identity: string;
  readonly first: boolean;
  readonly until: number;
  total: CleanupResult;
  attempts: number;
};

export class OpenCodeRestartWatch {
  private seen: string | null = null;
  private clearing: Clearing | null = null;
  private checking = false;
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly deps: RestartDeps) {}

  async check(): Promise<RestartOutcome> {
    if (this.checking) {
      return 'unchanged';
    }
    this.checking = true;
    try {
      const service = await this.deps.read().catch(() => null);
      if (service === null) {
        return 'absent';
      }
      const identity = `${service.id}\n${service.pid}\n${service.url}`;
      if (this.clearing === null) {
        if (identity === this.seen) {
          return 'unchanged';
        }
        this.clearing = {
          identity,
          first: this.seen === null,
          until: this.now() + this.settleMs(),
          total: nothing(),
          attempts: 0,
        };
      } else if (this.clearing.identity !== identity) {
        this.finish();
        this.clearing = {
          identity,
          first: false,
          until: this.now() + this.settleMs(),
          total: nothing(),
          attempts: 0,
        };
      }
      const clearing = this.clearing;
      try {
        const result = await this.deps.clean(service);
        this.seen = identity;
        clearing.attempts = 0;
        clearing.total = add(clearing.total, result);
        if (this.now() >= clearing.until) {
          this.finish();
        }
        return 'cleaned';
      } catch (error) {
        clearing.attempts += 1;
        if (clearing.attempts === 1) {
          const reason = error instanceof Error ? error.message : String(error);
          this.deps.log?.(`opencode: could not clear the resumed sessions: ${reason}`);
        }
        if (clearing.attempts >= maxAttempts) {
          this.seen = identity;
          this.clearing = null;
        }
        return 'failed';
      }
    } finally {
      this.checking = false;
    }
  }

  start(intervalMs = restartPollMs): () => void {
    if (this.timer !== null) {
      return () => this.stop();
    }
    void this.check();
    this.timer = setInterval(() => {
      void this.check();
    }, intervalMs);
    this.timer.unref();
    return () => this.stop();
  }

  stop(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private finish(): void {
    const clearing = this.clearing;
    this.clearing = null;
    if (clearing !== null) {
      this.deps.log?.(describe(clearing));
    }
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  private settleMs(): number {
    return this.deps.settleMs ?? restartSettleMs;
  }
}

function nothing(): CleanupResult {
  return { active: 0, interrupted: 0, kept: 0, skipped: 0, failed: 0 };
}

function add(one: CleanupResult, two: CleanupResult): CleanupResult {
  return {
    active: Math.max(one.active, two.active),
    interrupted: one.interrupted + two.interrupted,
    kept: Math.max(one.kept, two.kept),
    skipped: Math.max(one.skipped, two.skipped),
    failed: one.failed + two.failed,
  };
}

function describe(clearing: Clearing): string {
  const result = clearing.total;
  const parts: string[] = [];
  if (result.interrupted === 0) {
    parts.push('no resumed session to interrupt');
  } else {
    parts.push(`interrupted ${result.interrupted} resumed session(s)`);
  }
  if (result.kept > 0) {
    parts.push(`kept ${result.kept} held by a running turn`);
  }
  if (result.skipped > 0) {
    parts.push(`left ${result.skipped} from another folder`);
  }
  if (result.failed > 0) {
    parts.push(`${result.failed} could not be interrupted`);
  }
  return `opencode: ${clearing.first ? 'at start' : 'after a restart'}, ${parts.join('; ')}`;
}
