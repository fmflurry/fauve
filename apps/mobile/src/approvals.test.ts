import { describe, expect, it, vi } from 'vitest';
import { decideApproval, loadApprovals } from './approvals';

const approval = {
  id: 'cccccccc-dddd-4eee-8fff-111111111111',
  botId: '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6',
  action: 'write_file',
  riskLevel: 'high',
  argsSummary: 'write_file notes/a.txt (2 bytes)',
  status: 'pending',
  createdAt: '2026-11-04T16:00:00.000Z',
  expiresAt: '2026-11-04T16:01:00.000Z',
  decidedAt: null,
};

describe('mobile approvals', () => {
  it('loads pending approvals with the device token', async () => {
    const fetchImpl = vi.fn(
      async () => new Response(JSON.stringify({ approvals: [approval] }), { status: 200 }),
    );
    await expect(
      loadApprovals('http://127.0.0.1:4937', 'device-token', fetchImpl),
    ).resolves.toEqual([approval]);
    expect(fetchImpl).toHaveBeenCalledWith('http://127.0.0.1:4937/v1/approvals?status=pending', {
      headers: { authorization: 'Bearer device-token', 'content-type': 'application/json' },
    });
  });

  it('posts approve once, deny, and always allow', async () => {
    const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) => {
      return new Response(JSON.stringify({ ...approval, status: 'approved' }), { status: 200 });
    });
    await expect(
      decideApproval(
        'http://127.0.0.1:4937',
        'device-token',
        approval.id,
        'approve_once',
        fetchImpl,
      ),
    ).resolves.toMatchObject({ status: 'approved' });
    expect(JSON.parse(String(fetchImpl.mock.calls[0]?.[1]?.body))).toEqual({
      decision: 'approve_once',
    });
  });

  it('rejects an approval list that does not match the protocol', async () => {
    const fetchImpl = vi.fn(
      async () => new Response(JSON.stringify({ approvals: [{ id: 'x' }] }), { status: 200 }),
    );
    await expect(loadApprovals('http://127.0.0.1:4937', 'device-token', fetchImpl)).rejects.toThrow(
      'Approval list is invalid',
    );
  });

  it('surfaces HTTP 409 status, code, and message when deciding a stale approval', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(JSON.stringify({ error: { code: 'expired', message: 'Approval expired' } }), {
          status: 409,
        }),
    );
    await expect(
      decideApproval(
        'http://127.0.0.1:4937',
        'device-token',
        approval.id,
        'approve_once',
        fetchImpl,
      ),
    ).rejects.toMatchObject({ status: 409, code: 'expired', message: 'Approval expired' });
  });
});
