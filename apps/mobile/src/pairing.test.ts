import { describe, expect, it, vi } from 'vitest';
import { redeemPairing } from './pairing';

const session = {
  device: {
    id: '11111111-2222-4333-8444-555555555555',
    name: 'Phone',
    platform: 'ios',
    role: 'phone',
    createdAt: '2026-11-04T16:00:00.000Z',
    revokedAt: null,
    lastSeenAt: null,
  },
  token: 'ab'.repeat(32),
};

describe('redeemPairing', () => {
  it('posts the code and returns the device session', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify(session), { status: 201 }));
    await expect(redeemPairing('http://127.0.0.1:4937/', ' abcd2345 ', fetchImpl)).resolves.toEqual(
      session,
    );
    expect(fetchImpl).toHaveBeenCalledWith('http://127.0.0.1:4937/v1/pairing/redeem', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: 'ABCD2345' }),
    });
  });

  it('rejects a session that does not match the protocol', async () => {
    const fetchImpl = vi.fn(
      async () => new Response(JSON.stringify({ token: 'x' }), { status: 201 }),
    );
    await expect(redeemPairing('http://127.0.0.1:4937', 'ABCD2345', fetchImpl)).rejects.toThrow(
      'Pairing response is invalid',
    );
  });
});
