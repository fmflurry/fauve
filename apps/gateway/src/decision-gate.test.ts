import { describe, expect, it } from 'vitest';
import { createDecisionGate } from './decision-gate.js';

type Timer = { fn: () => void; cancelled: boolean };

function harness(nowMs: number) {
  const timers: Timer[] = [];
  let now = nowMs;
  const gate = createDecisionGate({
    now: () => now,
    schedule(fn) {
      const timer = { fn, cancelled: false };
      timers.push(timer);
      return () => {
        timer.cancelled = true;
      };
    },
  });
  return {
    gate,
    timers,
    setNow(value: number) {
      now = value;
    },
  };
}

describe('decision gate', () => {
  it('wakes a waiter with one decision and ignores a second one', async () => {
    const { gate, timers } = harness(0);
    const waiting = gate.wait('approval-1', 1_000);
    expect(gate.settle('approval-1', 'approve_once')).toBe(true);
    await expect(waiting).resolves.toBe('approve_once');
    expect(timers[0]?.cancelled).toBe(true);
    expect(gate.settle('approval-1', 'deny')).toBe(false);
  });

  it('expires a waiter at the deadline', async () => {
    const { gate, timers, setNow } = harness(0);
    const waiting = gate.wait('approval-1', 1_000);
    setNow(1_000);
    expect(gate.expireDue(1_000)).toEqual(['approval-1']);
    await expect(waiting).resolves.toBe('expired');
    expect(timers[0]?.cancelled).toBe(true);
    expect(gate.settle('approval-1', 'deny')).toBe(false);
  });
});
