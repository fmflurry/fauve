import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ownerMemberId, type Device } from '@fauve/shared';
import { hostDeviceId, openBotStore, type BotStore } from './store.js';

const memberId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const golemId = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';
const missingGolem = '11111111-2222-4333-8444-555555555555';
const deviceId = 'cccccccc-dddd-4eee-8fff-000000000000';
const at = '2026-11-23T10:00:00.000Z';

let cleanup: (() => Promise<void>) | undefined;

afterEach(async () => {
  await cleanup?.();
  cleanup = undefined;
});

async function open(): Promise<{ store: BotStore; file: string }> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-members-'));
  const file = path.join(dir, 'fauve.sqlite');
  const store = openBotStore(file);
  cleanup = async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  };
  return { store, file };
}

function device(id: string): Device {
  return {
    id,
    name: 'Ana phone',
    platform: 'ios',
    role: 'phone',
    createdAt: at,
    revokedAt: null,
    lastSeenAt: null,
  };
}

function withMember(store: BotStore): void {
  store.createMember({ id: memberId, name: 'Ana', createdAt: at });
  store.insertDevice(device(deviceId), 'f'.repeat(64), memberId);
}

describe('member store', () => {
  it('has the owner from the start, holding every permission, with the host device', async () => {
    const { store } = await open();
    store.ensureHostDevice(at);
    const [owner] = store.listMembers();
    expect(owner).toMatchObject({ id: ownerMemberId, owner: true, disabledAt: null });
    expect(owner?.permissions).toHaveLength(4);
    expect(owner?.devices.map((item) => item.id)).toEqual([hostDeviceId]);
    expect(store.memberAccess(hostDeviceId)?.owner).toBe(true);
  });

  it('gives a new member nothing: no permission, no golem', async () => {
    const { store } = await open();
    withMember(store);
    expect(store.getMember(memberId)).toMatchObject({
      owner: false,
      permissions: [],
      golemIds: [],
      devices: [expect.objectContaining({ id: deviceId })],
    });
    const access = store.memberAccess(deviceId);
    expect(access?.owner).toBe(false);
    expect([...(access?.permissions ?? [])]).toEqual([]);
  });

  it('shares golems and grants permissions in one write, and refuses an unknown golem whole', async () => {
    const { store } = await open();
    store.createBot({ id: golemId, name: 'Nimbus', createdAt: at });
    withMember(store);
    expect(
      store.updateMember(memberId, { permissions: ['golems.chat'], golemIds: [missingGolem] }),
    ).toBe('unknown_golem');
    expect(store.getMember(memberId)?.permissions).toEqual([]);
    const updated = store.updateMember(memberId, {
      permissions: ['golems.chat'],
      golemIds: [golemId],
    });
    expect(updated).toMatchObject({ permissions: ['golems.chat'], golemIds: [golemId] });
    expect([...(store.memberAccess(deviceId)?.golemIds ?? [])]).toEqual([golemId]);
  });

  it('never changes the owner rights, state, or golems', async () => {
    const { store } = await open();
    expect(store.updateMember(ownerMemberId, { permissions: [] })).toBe('owner');
    expect(store.updateMember(ownerMemberId, { disabledAt: at })).toBe('owner');
    expect(store.updateMember(ownerMemberId, { golemIds: [] })).toBe('owner');
    expect(store.deleteMember(ownerMemberId, at)).toBe('owner');
    expect(store.updateMember(ownerMemberId, { name: 'Camille' })).toMatchObject({
      name: 'Camille',
      owner: true,
    });
  });

  it('shuts a disabled member out of every device at once, and lets it back when enabled', async () => {
    const { store } = await open();
    withMember(store);
    const token = 'a'.repeat(64);
    store.insertDevice(device('dddddddd-dddd-4ddd-8ddd-dddddddddddd'), sha(token), memberId);
    expect(store.findDeviceByToken(token)).not.toBeNull();
    store.updateMember(memberId, { disabledAt: at });
    expect(store.findDeviceByToken(token)).toBeNull();
    expect(store.memberAccess(deviceId)).toBeNull();
    store.updateMember(memberId, { disabledAt: null });
    expect(store.findDeviceByToken(token)).not.toBeNull();
  });

  it('revokes every device and drops unused pairing codes of a deleted member', async () => {
    const { store } = await open();
    withMember(store);
    const token = 'b'.repeat(64);
    store.insertDevice(device('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'), sha(token), memberId);
    store.insertPairing({
      id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
      code: 'ABCDEFGH',
      name: 'Ana laptop',
      platform: 'darwin',
      expiresAt: '2026-11-23T10:10:00.000Z',
      memberId,
    });
    expect(store.deleteMember(memberId, at)).toBe('deleted');
    expect(store.findDeviceByToken(token)).toBeNull();
    expect(store.getDevice(deviceId)?.revokedAt).toBe(at);
    expect(store.takePairing('ABCDEFGH', at)).toBeNull();
    expect(store.getMember(memberId)).toBeNull();
    expect(store.deleteMember(memberId, at)).toBe('missing');
  });

  it('spends the pairing codes of a member it disables', async () => {
    const { store } = await open();
    withMember(store);
    store.insertPairing({
      id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
      code: 'ABCDEFGH',
      name: 'Ana laptop',
      platform: 'darwin',
      expiresAt: '2026-11-23T10:10:00.000Z',
      memberId,
    });
    store.updateMember(memberId, { disabledAt: at });
    store.updateMember(memberId, { disabledAt: null });
    expect(store.takePairing('ABCDEFGH', at)).toBeNull();
  });

  it('binds a redeemed pairing code to its member', async () => {
    const { store } = await open();
    withMember(store);
    store.insertPairing({
      id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
      code: 'ABCDEFGH',
      name: 'Ana laptop',
      platform: 'darwin',
      expiresAt: '2026-11-23T10:10:00.000Z',
      memberId,
    });
    expect(store.takePairing('ABCDEFGH', at)).toEqual({
      name: 'Ana laptop',
      platform: 'darwin',
      memberId,
    });
  });

  it('keeps a device paired before members existed as the owner', async () => {
    const { store } = await open();
    store.insertDevice(device(deviceId), 'f'.repeat(64));
    expect(store.memberAccess(deviceId)?.owner).toBe(true);
  });

  it('stops sharing a golem that is deleted', async () => {
    const { store } = await open();
    store.createBot({ id: golemId, name: 'Nimbus', createdAt: at });
    withMember(store);
    store.updateMember(memberId, { golemIds: [golemId] });
    store.deleteBot(golemId);
    expect(store.getMember(memberId)?.golemIds).toEqual([]);
  });

  it('migrates a database whose devices and pairing codes have no member column', async () => {
    const { store, file } = await open();
    store.close();
    const { DatabaseSync } = await import('node:sqlite');
    const raw = new DatabaseSync(file);
    raw.exec('DROP TABLE member_golems; DROP TABLE members;');
    raw.exec(
      'ALTER TABLE devices DROP COLUMN member_id; ALTER TABLE pairing_codes DROP COLUMN member_id;',
    );
    raw.close();
    const reopened = openBotStore(file);
    cleanup = async () => {
      reopened.close();
      await rm(path.dirname(file), { recursive: true, force: true });
    };
    reopened.insertDevice(device(deviceId), 'f'.repeat(64));
    expect(reopened.memberAccess(deviceId)?.owner).toBe(true);
  });
});

function sha(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
