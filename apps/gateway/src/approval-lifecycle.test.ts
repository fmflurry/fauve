import { describe, expect, it } from 'vitest';
import type { Approval } from '@fauve/shared';
import { applyApprovalDecision, expirePending } from './approval-lifecycle.js';

const pending: Approval = {
  id: 'cccccccc-dddd-4eee-8fff-111111111111',
  botId: '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6',
  action: 'write_file',
  riskLevel: 'high',
  argsSummary: 'write_file hello.txt (2 bytes)',
  status: 'pending',
  createdAt: '2026-11-03T21:00:00.000Z',
  expiresAt: '2026-11-03T21:01:00.000Z',
  decidedAt: null,
};

const before = new Date('2026-11-03T21:00:30.000Z');
const atDeadline = new Date('2026-11-03T21:01:00.000Z');

describe('approval lifecycle', () => {
  it('approves once, denies, or allows the action from then on', () => {
    expect(applyApprovalDecision(pending, 'approve_once', before)).toEqual({
      ok: true,
      createRule: false,
      approval: { ...pending, status: 'approved', decidedAt: before.toISOString() },
    });
    expect(applyApprovalDecision(pending, 'deny', before)).toEqual({
      ok: true,
      createRule: false,
      approval: { ...pending, status: 'denied', decidedAt: before.toISOString() },
    });
    expect(applyApprovalDecision(pending, 'always_allow', before)).toEqual({
      ok: true,
      createRule: true,
      approval: { ...pending, status: 'approved', decidedAt: before.toISOString() },
    });
  });

  it('expires a pending approval at the deadline and ignores a late decision', () => {
    expect(expirePending(pending, before)).toBeNull();
    expect(expirePending(pending, atDeadline)).toEqual({
      ...pending,
      status: 'expired',
      decidedAt: atDeadline.toISOString(),
    });
    expect(applyApprovalDecision(pending, 'always_allow', atDeadline)).toEqual({
      ok: false,
      reason: 'expired',
      approval: { ...pending, status: 'expired', decidedAt: atDeadline.toISOString() },
    });
  });

  it('leaves a finished approval unchanged', () => {
    const approved = { ...pending, status: 'approved' as const, decidedAt: before.toISOString() };
    expect(applyApprovalDecision(approved, 'deny', before)).toEqual({
      ok: false,
      reason: 'not_pending',
      approval: approved,
    });
    expect(expirePending(approved, atDeadline)).toBeNull();
  });
});
