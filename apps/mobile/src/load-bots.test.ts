import { describe, expect, it, vi } from 'vitest';
import { loadBots, visibleBots } from './load-bots';

const nimbus = {
  id: '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6',
  name: 'Nimbus',
  createdAt: '2026-11-03T21:00:00.000Z',
};

describe('loadBots', () => {
  it('reveals automatic golems only on request', async () => {
    const bots = await loadBots(
      'http://localhost',
      async () =>
        new Response(
          JSON.stringify({
            bots: [
              nimbus,
              { ...nimbus, name: 'Writer', templateId: 'mascot:' + nimbus.id + ':writer' },
            ],
          }),
        ),
    );
    expect(visibleBots(bots, false).map((b) => b.name)).toEqual(['Nimbus']);
    expect(visibleBots(bots, true)).toHaveLength(2);
  });
  it('reads bots from the gateway list', async () => {
    const fetchImpl = vi.fn(
      async () => new Response(JSON.stringify({ bots: [nimbus] }), { status: 200 }),
    );
    await expect(loadBots('http://127.0.0.1:4937/', fetchImpl)).resolves.toEqual([
      {
        ...nimbus,
        pinned: false,
        group: null,
        description: null,
        lastMessage: null,
        unread: false,
        appearance: null,
        agent: null,
        model: null,
        effort: null,
        notificationLevel: 'full',
        notificationGuidance: null,
        providerFallback: null,
        providerFallbacks: null,
        orchestration: null,
        contextCompactAt: null,
        contextAutoCompact: true,
        capabilities: ['bots', 'browser', 'computer', 'board'],
        lastMessageAt: null,
        position: 0,
      },
    ]);
    expect(fetchImpl).toHaveBeenCalledWith('http://127.0.0.1:4937/v1/bots');
  });

  it('sends a device token when the phone has one', async () => {
    const fetchImpl = vi.fn(
      async () => new Response(JSON.stringify({ bots: [nimbus] }), { status: 200 }),
    );
    await loadBots('http://127.0.0.1:4937', fetchImpl, 'abc');
    expect(fetchImpl).toHaveBeenCalledWith('http://127.0.0.1:4937/v1/bots', {
      headers: { authorization: 'Bearer abc' },
    });
  });

  it('rejects a gateway that cannot be reached', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error('offline');
    });
    await expect(loadBots('http://127.0.0.1:4937', fetchImpl)).rejects.toThrow(
      'Gateway unavailable',
    );
  });

  it('rejects an error response from the gateway', async () => {
    const fetchImpl = vi.fn(async () => new Response('nope', { status: 500 }));
    await expect(loadBots('http://127.0.0.1:4937', fetchImpl)).rejects.toThrow(
      'Gateway unavailable',
    );
  });

  it('rejects a list that does not match the protocol', async () => {
    const fetchImpl = vi.fn(
      async () => new Response(JSON.stringify({ bots: [{ name: 'x' }] }), { status: 200 }),
    );
    await expect(loadBots('http://127.0.0.1:4937', fetchImpl)).rejects.toThrow(
      'Golem list is invalid',
    );
  });
});
