import { LastingProviderError } from './provider-retry.js';

export const defaultAgentIdleMs = 10 * 60_000;
export const defaultAgentMaxTurnMs = 2 * 3_600_000;
export const defaultJobWatchMs = 6 * 3_600_000;
export const defaultJobMaxMs = defaultAgentMaxTurnMs;

export type TurnLimit = 'idle' | 'max';

export class TurnLimitError extends LastingProviderError {
  constructor(
    readonly limit: TurnLimit,
    readonly afterMs: number,
  ) {
    super(
      limit === 'idle'
        ? `Stopped: no agent activity for ${spokenDuration(afterMs)}`
        : `Stopped: turn reached the ${spokenDuration(afterMs)} limit`,
    );
    this.name = 'TurnLimitError';
  }
}

export function spokenDuration(ms: number): string {
  if (ms % 3_600_000 === 0) {
    return `${ms / 3_600_000} h`;
  }
  if (ms % 60_000 === 0) {
    return `${ms / 60_000} min`;
  }
  if (ms % 1_000 === 0) {
    return `${ms / 1_000} s`;
  }
  return `${ms} ms`;
}

export type AgentTurnLimits = {
  readonly idleMs: number;
  readonly maxMs: number;
  readonly jobWatchMs: number;
  readonly jobMaxMs: number;
};

function millis(raw: string | undefined, fallback: number, name: string): number {
  const value = raw?.trim() ?? '';
  if (value === '') {
    return fallback;
  }
  if (!/^[0-9]+$/.test(value) || Number(value) <= 0) {
    throw new Error(`${name} must be a whole number of milliseconds above 0`);
  }
  return Number(value);
}

export function agentTurnLimits(env: NodeJS.ProcessEnv): AgentTurnLimits {
  return {
    idleMs: millis(env.FAUVE_ACP_IDLE_TIMEOUT_MS, defaultAgentIdleMs, 'FAUVE_ACP_IDLE_TIMEOUT_MS'),
    maxMs: millis(env.FAUVE_ACP_MAX_TURN_MS, defaultAgentMaxTurnMs, 'FAUVE_ACP_MAX_TURN_MS'),
    jobWatchMs: millis(env.FAUVE_JOB_WATCH_MAX_MS, defaultJobWatchMs, 'FAUVE_JOB_WATCH_MAX_MS'),
    jobMaxMs: millis(env.FAUVE_JOB_MAX_MS, defaultJobMaxMs, 'FAUVE_JOB_MAX_MS'),
  };
}
