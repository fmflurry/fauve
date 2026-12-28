import type { ApprovalDecisionName } from '@fauve/shared';

export type ApprovalWaitResult = ApprovalDecisionName | 'expired';

export type DecisionGate = {
  wait(id: string, expiresAtMs: number): Promise<ApprovalWaitResult>;
  settle(id: string, result: ApprovalWaitResult): boolean;
  expireDue(nowMs: number): string[];
};

type Cancel = () => void;

type Waiter = {
  expiresAtMs: number;
  resolve: (result: ApprovalWaitResult) => void;
  cancelTimer: Cancel;
};

export function createDecisionGate(deps: {
  now: () => number;
  schedule: (fn: () => void, delayMs: number) => Cancel;
}): DecisionGate {
  const waiters = new Map<string, Waiter>();

  const finish = (id: string, result: ApprovalWaitResult): boolean => {
    const waiter = waiters.get(id);
    if (waiter === undefined) {
      return false;
    }
    waiters.delete(id);
    waiter.cancelTimer();
    waiter.resolve(result);
    return true;
  };

  return {
    wait(id, expiresAtMs) {
      return new Promise((resolve) => {
        const delay = Math.max(0, expiresAtMs - deps.now());
        const cancelTimer = deps.schedule(() => {
          finish(id, 'expired');
        }, delay);
        waiters.set(id, { expiresAtMs, resolve, cancelTimer });
      });
    },
    settle(id, result) {
      return finish(id, result);
    },
    expireDue(nowMs) {
      const due = [...waiters.entries()]
        .filter(([, waiter]) => waiter.expiresAtMs <= nowMs)
        .map(([id]) => id);
      for (const id of due) {
        finish(id, 'expired');
      }
      return due;
    },
  };
}
