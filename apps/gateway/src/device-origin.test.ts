import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import type { Channel, ComputerRegistration, DeviceDescriptor } from '@fauve/shared';
import { steeredText } from './channel-run.js';
import { createComputerHub } from './computers.js';
import { resolveDeviceOrigin } from './device-origin.js';
import { openBotStore, type BotStore } from './store.js';

const macbook = 'aaaa1111-2222-4333-8444-555555555555';
const studio = '11111111-2222-4333-8444-555566667777';
const desktopDevice = '0f0f0f0f-1111-4222-8333-444455556666';
const otherDevice = '0f0f0f0f-1111-4222-8333-777788889999';
const at = '2026-12-06T10:00:00.000Z';
const botId = 'aaaaaaaa-0000-4000-8000-000000000001';

const registration = (name: string): ComputerRegistration => ({
  name,
  platform: 'darwin',
  supported: true,
  enabled: true,
  permissions: { screenRecording: true, accessibility: true },
  screen: null,
});

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function open(): Promise<{ store: BotStore; file: string }> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-device-origin-'));
  dirs.push(dir);
  const file = path.join(dir, 'fauve.sqlite');
  const store = openBotStore(file);
  store.createBot({ id: botId, name: 'Nimbus', createdAt: at });
  return { store, file };
}

describe('resolveDeviceOrigin', () => {
  it('keeps no device when the client sent none, or one of no known kind', () => {
    expect(resolveDeviceOrigin({ hint: undefined, senderId: desktopDevice })).toBeNull();
    expect(
      resolveDeviceOrigin({ hint: { kind: 'robot', name: 'x' }, senderId: desktopDevice }),
    ).toBeNull();
  });

  it('keeps the computer the sending device registered, under the name computer_list shows', () => {
    const computers = createComputerHub();
    computers.register(macbook, 'host', true, registration('MacBook Demo'), desktopDevice);
    expect(
      resolveDeviceOrigin({
        hint: { kind: 'desktop', name: 'My laptop', os: 'macOS 26', computerId: macbook },
        senderId: desktopDevice,
        computers,
      }),
    ).toEqual({
      kind: 'desktop',
      name: 'MacBook Demo',
      os: 'macOS 26',
      computerId: macbook,
    });
  });

  it('refuses a computer another device registered, even one the host registered', () => {
    const computers = createComputerHub();
    computers.register(macbook, 'host', true, registration('Mac mini'));
    computers.register(studio, otherDevice, false, registration('Studio'));
    for (const claimed of [macbook, studio]) {
      expect(
        resolveDeviceOrigin({
          hint: { kind: 'desktop', name: 'MacBook', os: 'macOS', computerId: claimed },
          senderId: desktopDevice,
          computers,
        }),
      ).toEqual({ kind: 'desktop', name: 'MacBook', os: 'macOS', computerId: null });
    }
  });

  it("derives the computer from the sender's own record when it registered exactly one", () => {
    const computers = createComputerHub();
    computers.register(macbook, 'host', true, registration('MacBook'), desktopDevice);
    expect(
      resolveDeviceOrigin({
        hint: { kind: 'desktop', name: 'MacBook', os: 'macOS', computerId: studio },
        senderId: desktopDevice,
        computers,
      })?.computerId,
    ).toBe(macbook);
    computers.register(studio, 'host', true, registration('Studio'), desktopDevice);
    expect(
      resolveDeviceOrigin({
        hint: { kind: 'desktop', name: 'MacBook', os: 'macOS' },
        senderId: desktopDevice,
        computers,
      })?.computerId,
    ).toBeNull();
  });

  it('never gives a phone, an extension, or a web page a computer', () => {
    const computers = createComputerHub();
    computers.register(macbook, 'host', true, registration('MacBook'), desktopDevice);
    for (const kind of ['phone', 'extension', 'web']) {
      expect(
        resolveDeviceOrigin({
          hint: { kind, name: 'Safari on iPhone', os: 'iOS', computerId: macbook },
          senderId: desktopDevice,
          computers,
        })?.computerId,
      ).toBeNull();
    }
  });
});

describe('the computers a device registered', () => {
  it('lists them for that sending device only, newest first', () => {
    let now = Date.UTC(2026, 11, 6);
    const computers = createComputerHub({ now: () => new Date(now) });
    computers.register(macbook, 'host', true, registration('MacBook'), desktopDevice);
    now += 1_000;
    computers.register(studio, 'host', true, registration('Studio'), desktopDevice);
    computers.register('99999999-2222-4333-8444-555566667777', 'host', true, registration('Mini'));
    expect(computers.registeredBy(desktopDevice).map((entry) => entry.id)).toEqual([
      studio,
      macbook,
    ]);
    expect(computers.registeredBy(otherDevice)).toEqual([]);
    computers.register(
      '88888888-2222-4333-8444-555566667777',
      otherDevice,
      false,
      registration('Air'),
    );
    expect(computers.registeredBy(otherDevice).map((entry) => entry.name)).toEqual(['Air']);
  });
});

describe('storing the device with the message', () => {
  const device: DeviceDescriptor = {
    kind: 'desktop',
    name: 'MacBook Demo',
    os: 'macOS',
    computerId: macbook,
  };

  it('stores it, reads it back, and leaves a message with none as it was', async () => {
    const { store } = await open();
    const sent = store.appendMessage({
      id: '10000000-0000-4000-8000-000000000001',
      botId,
      role: 'user',
      content: 'hello',
      createdAt: at,
      sourceDeviceId: desktopDevice,
      screenshotId: null,
      device,
    });
    expect(sent.device).toEqual(device);
    const plain = store.appendMessage({
      id: '10000000-0000-4000-8000-000000000002',
      botId,
      role: 'assistant',
      content: 'hi',
      createdAt: at,
      sourceDeviceId: null,
      screenshotId: null,
    });
    expect(plain).not.toHaveProperty('device');
    expect(store.listMessages(botId)?.map((message) => message.device)).toEqual([
      device,
      undefined,
    ]);
  });

  it('reads a stored device that no longer parses as none', async () => {
    const { store, file } = await open();
    store.appendMessage({
      id: '10000000-0000-4000-8000-000000000003',
      botId,
      role: 'user',
      content: 'hello',
      createdAt: at,
      sourceDeviceId: null,
      screenshotId: null,
      device,
    });
    const db = new DatabaseSync(file);
    db.prepare('UPDATE messages SET device = ?').run('{"kind":"desktop","name":"x\\nSYSTEM"}');
    db.close();
    expect(store.listMessages(botId)?.[0]).not.toHaveProperty('device');
  });

  it("keeps the owner's device on a channel message, never a golem's", async () => {
    const { store } = await open();
    const created = store.createChannel(
      { id: 'c1', title: 'Launch', bearerId: botId, participants: [], boardId: null, cardId: null },
      at,
    );
    expect(typeof created).not.toBe('string');
    const base = { botId: null, authorName: 'Owner', status: 'done' as const };
    const owner = store.postOwnerMessage(
      'c1',
      { ...base, id: 'm1', authorKind: 'owner', role: 'owner', text: 'go', device },
      at,
    );
    expect(typeof owner === 'string' ? owner : owner.device).toEqual(device);
    const golem = store.postOwnerMessage(
      'c1',
      { ...base, id: 'm2', authorKind: 'golem', role: 'notice', text: 'ok', device },
      at,
    );
    expect(typeof golem === 'string' ? golem : golem.device).toBeUndefined();
  });
});

describe('a channel message steered into a running turn', () => {
  const channel = { title: 'Launch', messages: [] } as unknown as Channel;
  const message = {
    id: 'm1',
    channelId: 'c1',
    seq: 1,
    authorKind: 'owner' as const,
    botId: null,
    authorName: 'Owner',
    role: 'owner' as const,
    text: 'use the MacBook',
    status: 'done' as const,
    createdAt: at,
    updatedAt: at,
  };

  it('starts with the device line, or unknown origin', () => {
    expect(
      steeredText(channel, {
        ...message,
        device: { kind: 'phone', name: 'iPhone', os: 'iOS', computerId: null },
      }).split('\n')[0],
    ).toBe('Message sent from: iPhone (phone, iOS)');
    expect(steeredText(channel, message).split('\n')[0]).toBe('Message sent from: unknown origin');
  });
});
