import { describe, expect, it, vi } from 'vitest';
import { claimLocalCommands } from './local-commands';

const command = {
  id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
  deviceId: '11111111-2222-4333-8444-555555555555',
  botId: '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6',
  content: 'ping',
  status: 'pending',
  result: null,
  createdAt: '2026-11-04T16:00:00.000Z',
};

describe('claimLocalCommands', () => {
  it('loads pending commands and completes each one', async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.endsWith('/commands')) {
        return new Response(JSON.stringify({ commands: [command] }), { status: 200 });
      }
      return new Response(
        JSON.stringify({ ...command, status: 'done', result: 'Claimed on this phone.' }),
        {
          status: 200,
        },
      );
    });
    await expect(
      claimLocalCommands('http://127.0.0.1:4937', 'device-token', command.deviceId, fetchImpl),
    ).resolves.toBe(1);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('rejects a command list that does not match the protocol', async () => {
    const fetchImpl = vi.fn(
      async () => new Response(JSON.stringify({ commands: [{ id: 'x' }] }), { status: 200 }),
    );
    await expect(
      claimLocalCommands('http://127.0.0.1:4937', 'device-token', command.deviceId, fetchImpl),
    ).rejects.toThrow('Command list is invalid');
  });
});
