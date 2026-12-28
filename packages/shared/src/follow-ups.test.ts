import { describe, it, expect } from 'vitest';
import { followUpCommand } from './follow-ups.js';
import { routinePolicy } from './autonomy.js';
const id = '11111111-2222-4333-8444-555555555555';
describe('follow-up commands and check settings', () => {
  it('requires a current revision, valid day and explicit routine details', () => {
    const date = { kind: 'date', id, revision: 1, due: '2026-02-28' };
    expect(followUpCommand.safeParse(date).success).toBe(true);
    expect(followUpCommand.safeParse({ ...date, revision: 0 }).success).toBe(false);
    expect(followUpCommand.safeParse({ ...date, due: '2026-02-29' }).success).toBe(false);
    expect(followUpCommand.safeParse({ kind: 'automate', id, revision: 1 }).success).toBe(false);
  });
  it('keeps old policies and accepts only simple check names', () => {
    const base = { dailyTokens: 0, goal: null };
    expect(routinePolicy.parse(base)).toEqual(base);
    for (const script of ['../probe', '/bin/true', 'test --flag', 'a;b', 'a\\b', '..', ''])
      expect(routinePolicy.safeParse({ ...base, check: { script } }).success).toBe(false);
    expect(routinePolicy.safeParse({ ...base, check: { script: 'mail-check.py' } }).success).toBe(
      true,
    );
  });
});
