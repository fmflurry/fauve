import type { ComputerRegistration } from '@fauve/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { computerOnlineMs, createComputerHub } from './computers.js';

const macId = '11111111-1111-4111-8111-111111111111';
const otherId = '22222222-2222-4222-8222-222222222222';
const shot = Buffer.from('png');

const mac: ComputerRegistration = {
  name: 'MacBook',
  platform: 'darwin',
  supported: true,
  enabled: true,
  permissions: { screenRecording: true, accessibility: true },
  screen: { width: 1280, height: 800 },
};

function hub(start = new Date('2026-11-17T10:00:00.000Z'), answerMs = 1_000) {
  let clock = start.getTime();
  let next = 0;
  const computers = createComputerHub({
    now: () => new Date(clock),
    ids: () => `00000000-0000-4000-8000-${String(++next).padStart(12, '0')}`,
    answerMs,
  });
  return {
    computers,
    advance(ms: number) {
      clock += ms;
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('computer hub', () => {
  it('lists a registered computer as online, then offline once its app stops polling', () => {
    const { computers, advance } = hub();
    expect(computers.register(macId, 'device-a', false, mac)).toBe('ok');
    expect(computers.list()).toEqual([
      expect.objectContaining({ id: macId, name: 'MacBook', online: true, enabled: true }),
    ]);
    advance(computerOnlineMs);
    expect(computers.list()[0]?.online).toBe(false);
  });

  it('forgets a computer unseen for a day', () => {
    const { computers, advance } = hub();
    computers.register(macId, 'device-a', false, mac);
    advance(24 * 60 * 60 * 1000 + 1);
    expect(computers.list()).toEqual([]);
  });

  it('keeps an id for the device that registered it, unless the host takes it', () => {
    const { computers } = hub();
    computers.register(macId, 'device-a', false, mac);
    expect(computers.register(macId, 'device-b', false, mac)).toBe('taken');
    expect(computers.access(macId, 'device-b', false)).toBe('forbidden');
    expect(computers.access(macId, 'device-a', false)).toBe('ok');
    expect(computers.access(macId, 'device-b', true)).toBe('ok');
    expect(computers.access(otherId, 'device-a', false)).toBe('missing');
    expect(computers.register(macId, 'host', true, mac)).toBe('ok');
    expect(computers.access(macId, 'device-a', false)).toBe('forbidden');
  });

  it('finds a computer by id or by name in any case, and says why when it cannot', () => {
    const { computers } = hub();
    computers.register(macId, 'device-a', false, mac);
    expect(computers.find('macbook')).toEqual(expect.objectContaining({ id: macId }));
    expect(computers.find(macId)).toEqual(expect.objectContaining({ name: 'MacBook' }));
    expect(computers.find('Mac mini')).toBe('No computer is named Mac mini.');
    computers.register(otherId, 'device-b', false, mac);
    expect(computers.find('MacBook')).toBe('More than one computer is named MacBook; use its id.');
  });

  it('hands an action to a waiting poll and returns the device answer', async () => {
    const { computers } = hub();
    computers.register(macId, 'device-a', false, mac);
    const polled = computers.poll(macId, 5_000);
    const ran = computers.run(macId, { kind: 'screenshot' });
    const commands = await polled;
    expect(commands).toEqual([{ id: expect.any(String), action: { kind: 'screenshot' } }]);
    const commandId = commands[0]?.id ?? '';
    expect(
      computers.complete(macId, commandId, { ok: true, message: 'Done.', screenshot: shot }),
    ).toBe(true);
    await expect(ran).resolves.toEqual({
      kind: 'done',
      ok: true,
      message: 'Done.',
      screenshot: shot,
    });
    expect(
      computers.complete(macId, commandId, { ok: true, message: 'Again', screenshot: null }),
    ).toBe(false);
  });

  it('hands an action to the newest poll, since an older one may be half-open', async () => {
    const { computers } = hub();
    computers.register(macId, 'device-a', false, mac);
    const stale = computers.poll(macId, 60_000);
    const fresh = computers.poll(macId, 60_000);
    void computers.run(macId, { kind: 'screenshot' });
    expect(await fresh).toHaveLength(1);
    computers.remove(macId);
    await expect(stale).resolves.toEqual([]);
  });

  it("ends the old device's polls when the host takes the id", async () => {
    const { computers } = hub();
    computers.register(macId, 'device-a', false, mac);
    const old = computers.poll(macId, 60_000);
    computers.register(macId, 'host', true, mac);
    await expect(old).resolves.toEqual([]);
    const ran = computers.run(macId, { kind: 'screenshot' });
    const [command] = await computers.poll(macId, 1_000);
    computers.complete(macId, command?.id ?? '', { ok: true, message: 'Done.', screenshot: null });
    await expect(ran).resolves.toEqual(expect.objectContaining({ kind: 'done' }));
  });

  it('queues an action for the next poll when none waits', async () => {
    const { computers } = hub();
    computers.register(macId, 'device-a', false, mac);
    const ran = computers.run(macId, { kind: 'move', x: 1, y: 2 });
    const commands = await computers.poll(macId, 5_000);
    expect(commands.map((command) => command.action)).toEqual([{ kind: 'move', x: 1, y: 2 }]);
    computers.complete(macId, commands[0]?.id ?? '', {
      ok: false,
      message: 'No',
      screenshot: null,
    });
    await expect(ran).resolves.toEqual(expect.objectContaining({ kind: 'done', ok: false }));
  });

  it('ends an empty poll after its wait, and at once when the client leaves', async () => {
    vi.useFakeTimers();
    const { computers } = hub();
    computers.register(macId, 'device-a', false, mac);
    const waited = computers.poll(macId, 1_000);
    vi.advanceTimersByTime(1_000);
    await expect(waited).resolves.toEqual([]);
    const stop = new AbortController();
    const left = computers.poll(macId, 60_000, stop.signal);
    stop.abort();
    await expect(left).resolves.toEqual([]);
    await expect(computers.poll(otherId, 1_000)).resolves.toEqual([]);
  });

  it('refuses an action the computer cannot take', async () => {
    const { computers, advance } = hub();
    computers.register(macId, 'device-a', false, { ...mac, enabled: false });
    await expect(computers.run(macId, { kind: 'screenshot' })).resolves.toEqual({
      kind: 'unavailable',
      message: 'Computer use is turned off on MacBook.',
    });
    computers.register(macId, 'device-a', false, { ...mac, supported: false, platform: 'windows' });
    await expect(computers.run(macId, { kind: 'screenshot' })).resolves.toEqual(
      expect.objectContaining({ message: expect.stringContaining('needs Fauve on macOS') }),
    );
    computers.register(macId, 'device-a', false, mac);
    advance(computerOnlineMs);
    await expect(computers.run(macId, { kind: 'screenshot' })).resolves.toEqual({
      kind: 'unavailable',
      message: 'MacBook is offline. Open Fauve on it, then try again.',
    });
    await expect(computers.run(otherId, { kind: 'screenshot' })).resolves.toEqual(
      expect.objectContaining({ kind: 'unavailable' }),
    );
  });

  it('fails waiting actions when the device turns computer use off', async () => {
    const { computers } = hub();
    computers.register(macId, 'device-a', false, mac);
    const ran = computers.run(macId, { kind: 'screenshot' });
    computers.register(macId, 'device-a', false, { ...mac, enabled: false });
    await expect(ran).resolves.toEqual({
      kind: 'unavailable',
      message: 'Computer use is turned off on MacBook.',
    });
    await expect(computers.poll(macId, 0)).resolves.toEqual([]);
  });

  it('fails waiting actions and ends polls when the computer is removed', async () => {
    const { computers } = hub();
    computers.register(macId, 'device-a', false, mac);
    const polled = computers.poll(macId, 60_000);
    computers.register(otherId, 'device-b', false, mac);
    const ran = computers.run(otherId, { kind: 'screenshot' });
    expect(computers.remove(macId)).toBe(true);
    await expect(polled).resolves.toEqual([]);
    expect(computers.remove(otherId)).toBe(true);
    await expect(ran).resolves.toEqual(expect.objectContaining({ kind: 'unavailable' }));
    expect(computers.remove(otherId)).toBe(false);
  });

  it('removes pending sequence inputs on release and prevents live control from interleaving', async () => {
    const { computers } = hub();
    computers.register(macId, 'device-a', false, mac);
    const lease = computers.reserve(macId)!;
    const pending = computers.run(macId, { kind: 'key', key: 'Return', modifiers: [] }, 'bot', {
      lease,
    });
    const release = computers.run(macId, { kind: 'release' });
    const again = computers.run(macId, { kind: 'release' });
    expect(lease.valid()).toBe(false);
    expect(await pending).toMatchObject({ kind: 'unavailable' });
    const [cmd] = await computers.poll(macId, 0);
    expect(cmd?.action.kind).toBe('release');
    computers.complete(macId, cmd!.id, { ok: true, message: 'Released', screenshot: null });
    await Promise.all([release, again]);
    expect(await computers.poll(macId, 0)).toEqual([]);
    const next = computers.reserve(macId)!;
    const end = computers.startLive(macId);
    expect(next.signal.aborted).toBe(true);
    expect(computers.reserve(macId)).toBeUndefined();
    end();
    expect(computers.reserve(macId)?.valid()).toBe(true);
  });

  it('times out an action its device never answers, and refuses past five waiting', async () => {
    vi.useFakeTimers();
    const { computers } = hub(new Date(), 1_000);
    computers.register(macId, 'device-a', false, mac);
    const runs = Array.from({ length: 5 }, () => computers.run(macId, { kind: 'screenshot' }));
    await expect(computers.run(macId, { kind: 'screenshot' })).resolves.toEqual({
      kind: 'unavailable',
      message: 'MacBook is busy with other actions; try again in a moment.',
    });
    vi.advanceTimersByTime(1_000);
    for (const run of runs) {
      await expect(run).resolves.toEqual({
        kind: 'timeout',
        message: 'MacBook did not answer in time.',
      });
    }
    const empty = computers.poll(macId, 10);
    vi.advanceTimersByTime(10);
    await expect(empty).resolves.toEqual([]);
  });
});
