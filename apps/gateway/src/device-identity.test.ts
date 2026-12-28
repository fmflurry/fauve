import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { sha256Text } from './device-crypto.js';
import { namedDevice } from './server.js';
import { hostDeviceId, openBotStore } from './store.js';

const desktopId = '11111111-2222-4333-8444-555555555555';
const phoneId = '22222222-3333-4444-8555-666666666666';

describe('namedDevice', () => {
  it('reads the three headers a desktop sends', () => {
    expect(
      namedDevice({
        'x-fauve-device-id': desktopId,
        'x-fauve-device-name': '  Fauve app on macOS ',
        'x-fauve-device-platform': 'darwin',
      }),
    ).toEqual({ id: desktopId, name: 'Fauve app on macOS', platform: 'darwin' });
  });

  it('infers the platform from the user agent when the header is missing', () => {
    expect(
      namedDevice({
        'x-fauve-device-id': desktopId,
        'x-fauve-device-name': 'Safari on iPad',
        'user-agent': 'Mozilla/5.0 (iPad; CPU OS 18_0) AppleWebKit/605.1.15 Safari/604.1',
      }),
    ).toEqual({ id: desktopId, name: 'Safari on iPad', platform: 'ios' });
    expect(
      namedDevice({
        'x-fauve-device-id': desktopId,
        'x-fauve-device-name': 'Fauve app on macOS',
        'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
      })?.platform,
    ).toBe('darwin');
  });

  it('refuses a client that names no valid id or no name', () => {
    expect(namedDevice({ 'x-fauve-device-name': 'Fauve app on macOS' })).toBeNull();
    expect(
      namedDevice({ 'x-fauve-device-id': 'not-a-uuid', 'x-fauve-device-name': 'Mac' }),
    ).toBeNull();
    expect(
      namedDevice({ 'x-fauve-device-id': desktopId, 'x-fauve-device-name': '   ' }),
    ).toBeNull();
  });

  it('strips control characters and cuts the name to forty characters', () => {
    const named = namedDevice({
      'x-fauve-device-id': desktopId,
      'x-fauve-device-name': `Mac\nBook\u0007 ${'x'.repeat(60)}`,
    });
    expect(named?.name).toBe(`MacBook ${'x'.repeat(32)}`);
    expect(named?.name).toHaveLength(40);
    expect(named?.name).not.toContain('\n');
  });
});

describe('identifyDevice', () => {
  async function withStore<T>(run: (store: ReturnType<typeof openBotStore>) => T): Promise<T> {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-device-'));
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    try {
      return run(store);
    } finally {
      store.close();
      await rm(dir, { recursive: true, force: true });
    }
  }

  it('creates the row once and keeps its name current', async () => {
    await withStore((store) => {
      const first = store.identifyDevice(
        { id: desktopId, name: 'Fauve app on macOS', platform: 'darwin' },
        '2026-11-26T09:00:00.000Z',
      );
      expect(first).toMatchObject({
        id: desktopId,
        name: 'Fauve app on macOS',
        platform: 'darwin',
        role: 'node',
        lastSeenAt: '2026-11-26T09:00:00.000Z',
      });
      const twice = store.identifyDevice(
        { id: desktopId, name: 'Fauve app on macOS', platform: 'darwin' },
        '2026-11-26T09:00:01.000Z',
      );
      expect(twice?.id).toBe(desktopId);
      expect(twice?.lastSeenAt).toBe('2026-11-26T09:00:00.000Z');
      const renamed = store.identifyDevice(
        { id: desktopId, name: 'Fauve app on macOS 27', platform: 'darwin' },
        '2026-11-26T09:02:00.000Z',
      );
      expect(renamed?.name).toBe('Fauve app on macOS 27');
      expect(renamed?.lastSeenAt).toBe('2026-11-26T09:02:00.000Z');
      expect(store.listDevices().filter((device) => device.id === desktopId)).toHaveLength(1);
    });
  });

  it('answers the host for the host id', async () => {
    await withStore((store) => {
      expect(
        store.identifyDevice(
          { id: hostDeviceId, name: 'Host', platform: 'host' },
          '2026-11-26T09:00:00.000Z',
        )?.name,
      ).toBe('Host');
    });
  });

  it('never takes over a paired or a revoked device', async () => {
    await withStore((store) => {
      store.insertDevice(
        {
          id: phoneId,
          name: 'Phone',
          platform: 'ios',
          role: 'phone',
          createdAt: '2026-11-26T08:00:00.000Z',
          revokedAt: null,
          lastSeenAt: null,
        },
        sha256Text('ab'.repeat(32)),
      );
      expect(
        store.identifyDevice(
          { id: phoneId, name: 'Someone else', platform: 'ios' },
          '2026-11-26T09:00:00.000Z',
        ),
      ).toBeNull();
      expect(store.getDevice(phoneId)?.name).toBe('Phone');
      expect(
        store.identifyDevice(
          { id: desktopId, name: 'Fauve app on macOS', platform: 'darwin' },
          '2026-11-26T09:00:00.000Z',
        )?.id,
      ).toBe(desktopId);
      store.revokeDevice(desktopId, '2026-11-26T09:01:00.000Z');
      expect(
        store.identifyDevice(
          { id: desktopId, name: 'Fauve app on macOS', platform: 'darwin' },
          '2026-11-26T09:02:00.000Z',
        ),
      ).toBeNull();
    });
  });
});
