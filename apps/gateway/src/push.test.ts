import { mkdtemp, rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { EchoModelProvider } from './echo-provider.js';
import { createPushNotifier, pushBody, pushEndpointAllowed, type PushSend } from './push.js';
import { createGatewayServer } from './server.js';
import { openBotStore, type BotStore } from './store.js';

const apple = 'https://web.push.apple.com/QGuQyavXutnMH8mm';
const keys = { p256dh: 'BOrw_p256dh-key', auth: 'auth_key-1' };

let cleanup: (() => Promise<void>) | undefined;

afterEach(async () => {
  await cleanup?.();
  cleanup = undefined;
});

async function openStore(): Promise<BotStore> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-push-'));
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  cleanup = async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  };
  return store;
}

function phone(store: BotStore, id: string): void {
  store.insertDevice(
    {
      id,
      name: 'Phone',
      platform: 'ios',
      role: 'phone',
      createdAt: '2026-11-11T09:00:00.000Z',
      revokedAt: null,
      lastSeenAt: null,
    },
    `hash-${id}`,
  );
}

const phoneId = '00000000-0000-4000-8000-0000000000aa';

describe('push endpoints', () => {
  it('accepts only https endpoints of the browsers push services', () => {
    expect(pushEndpointAllowed(apple)).toBe(true);
    expect(pushEndpointAllowed('https://fcm.googleapis.com/fcm/send/abc')).toBe(true);
    expect(pushEndpointAllowed('https://wns2-par02p.notify.windows.com/w/?token=x')).toBe(true);
    expect(pushEndpointAllowed('http://web.push.apple.com/x')).toBe(false);
    expect(pushEndpointAllowed('https://evil.example/web.push.apple.com')).toBe(false);
    expect(pushEndpointAllowed('https://web.push.apple.com.evil.example/x')).toBe(false);
    expect(pushEndpointAllowed('https://web.push.apple.com:8443/x')).toBe(false);
    expect(pushEndpointAllowed('https://user@web.push.apple.com/x')).toBe(false);
    expect(pushEndpointAllowed('not a url')).toBe(false);
  });

  it('flattens and shortens the body', () => {
    expect(pushBody('a\n\n b  ')).toBe('a b');
    expect(pushBody('x'.repeat(400))).toHaveLength(180);
  });
});

describe('push notifier', () => {
  it('sends to live subscriptions, skips revoked devices, and forgets gone endpoints', async () => {
    const store = await openStore();
    phone(store, phoneId);
    const revokedId = '00000000-0000-4000-8000-0000000000bb';
    phone(store, revokedId);
    store.revokeDevice(revokedId, '2026-11-11T09:30:00.000Z');
    const gone = 'https://fcm.googleapis.com/fcm/send/gone';
    for (const [endpoint, deviceId] of [
      [apple, phoneId],
      [gone, phoneId],
      ['https://fcm.googleapis.com/fcm/send/revoked', revokedId],
    ] as const) {
      store.savePushSubscription({
        endpoint,
        deviceId,
        ...keys,
        createdAt: '2026-11-11T10:00:00.000Z',
      });
    }
    const sent: { endpoint: string; payload: string; subject?: string }[] = [];
    const send: PushSend = (subscription, payload, options) => {
      sent.push({
        endpoint: subscription.endpoint,
        payload,
        subject: options.vapidDetails?.subject,
      });
      return subscription.endpoint === gone
        ? Promise.reject(Object.assign(new Error('gone'), { statusCode: 410 }))
        : Promise.resolve();
    };
    const notify = createPushNotifier(store, { subject: 'mailto:owner@example.com', send });

    notify({
      title: 'Inbox Watch',
      body: 'Two mails need you',
      botId: 'bot-1',
      event: { kind: 'attention' },
    });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(sent.map((item) => item.endpoint)).toEqual([apple, gone]);
    expect(JSON.parse(sent[0]?.payload ?? '')).toEqual({
      title: 'Inbox Watch',
      body: 'Two mails need you',
      botId: 'bot-1',
    });
    const target = { kind: 'channel', channelId: '00000000-0000-4000-8000-000000000003' } as const;
    notify({ title: 'Topic', body: 'Reply', botId: 'bot-1', event: { kind: 'attention' }, target });
    expect(JSON.parse(sent[2]?.payload ?? '')).toMatchObject({ target });
    expect(sent[0]?.subject).toBe('mailto:owner@example.com');
    expect(store.listPushSubscriptions().map((row) => row.endpoint)).toEqual([apple]);
    expect(store.readVapidKeys()?.publicKey).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it("sends a member's device only its shared golems, and a disabled member nothing", async () => {
    const store = await openStore();
    const memberId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    const shared = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';
    const owned = '11111111-2222-4333-8444-555555555555';
    const memberPhone = '00000000-0000-4000-8000-0000000000cc';
    const at = '2026-11-11T09:00:00.000Z';
    store.createBot({ id: shared, name: 'Nimbus', createdAt: at });
    store.createBot({ id: owned, name: 'Ledger', createdAt: at });
    store.createMember({ id: memberId, name: 'Ana', createdAt: at });
    store.updateMember(memberId, { permissions: ['golems.chat'], golemIds: [shared] });
    store.insertDevice(
      {
        id: memberPhone,
        name: 'Ana phone',
        platform: 'ios',
        role: 'phone',
        createdAt: at,
        revokedAt: null,
        lastSeenAt: null,
      },
      'c'.repeat(64),
      memberId,
    );
    store.savePushSubscription({ endpoint: apple, deviceId: memberPhone, ...keys, createdAt: at });
    const sent: string[] = [];
    const send: PushSend = (subscription, payload) => {
      sent.push(`${subscription.endpoint} ${(JSON.parse(payload) as { botId: string }).botId}`);
      return Promise.resolve();
    };
    const notify = createPushNotifier(store, { subject: 'mailto:owner@example.com', send });
    const event = { kind: 'attention' } as const;
    notify({ title: 'Ledger', body: 'Bank statement', botId: owned, event });
    notify({ title: 'Nimbus', body: 'Hello', botId: shared, event });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(sent).toEqual([`${apple} ${shared}`]);
    notify({
      title: 'Private',
      body: 'Board',
      botId: shared,
      event,
      target: { kind: 'card', boardId: 'board', cardId: 'card' },
    });
    expect(sent).toHaveLength(1);
    store.updateMember(memberId, { disabledAt: at });
    notify({ title: 'Nimbus', body: 'Again', botId: shared, event });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(sent).toHaveLength(1);
  });

  it('makes no keys and sends nothing with no subscription', async () => {
    const store = await openStore();
    let calls = 0;
    const notify = createPushNotifier(store, {
      subject: 'mailto:owner@example.com',
      send: () => {
        calls += 1;
        return Promise.resolve();
      },
    });
    notify({ title: 't', body: 'b', botId: 'x', event: { kind: 'attention' } });
    expect(calls).toBe(0);
    expect(store.readVapidKeys()).toBeNull();
  });
});

describe('push routes', () => {
  async function start(): Promise<{ baseUrl: string; store: BotStore }> {
    const store = await openStore();
    phone(store, phoneId);
    const server = createGatewayServer({
      store,
      provider: new EchoModelProvider(),
      corsOrigin: 'http://localhost:4200',
      ids: () => crypto.randomUUID(),
      clock: () => new Date('2026-11-11T10:00:00.000Z'),
      rateLimitMax: 100,
      rateLimitWindowMs: 10_000,
      bodyLimitBytes: 64 * 1024,
      token: 'shared-secret',
      peerAddress: () => '100.64.0.2',
    });
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const address = server.address();
    if (address === null || typeof address === 'string') {
      throw new Error('no port');
    }
    const closeStore = cleanup;
    cleanup = async () => {
      await new Promise<void>((resolve) => (server as Server).close(() => resolve()));
      await closeStore?.();
    };
    return { baseUrl: `http://127.0.0.1:${address.port}`, store };
  }

  it('gives the key, saves a device subscription, and refuses a foreign host', async () => {
    const { baseUrl, store } = await start();
    const headers = { authorization: 'Bearer shared-secret', 'content-type': 'application/json' };

    expect((await fetch(`${baseUrl}/v1/push/key`)).status).toBe(401);
    const key = await fetch(`${baseUrl}/v1/push/key`, { headers });
    expect(key.status).toBe(200);
    const { publicKey } = (await key.json()) as { publicKey: string };
    expect(publicKey).toBe(store.readVapidKeys()?.publicKey);

    const refused = await fetch(`${baseUrl}/v1/push/subscriptions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ endpoint: 'https://169.254.169.254/latest', keys }),
    });
    expect(refused.status).toBe(400);
    const malformed = await fetch(`${baseUrl}/v1/push/subscriptions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ endpoint: apple, keys: { p256dh: 'not base64!', auth: 'x' } }),
    });
    expect(malformed.status).toBe(400);

    const saved = await fetch(`${baseUrl}/v1/push/subscriptions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ endpoint: apple, keys, expirationTime: null }),
    });
    expect(saved.status).toBe(204);
    expect(store.listPushSubscriptions()).toEqual([
      expect.objectContaining({ endpoint: apple, p256dh: keys.p256dh, auth: keys.auth }),
    ]);

    for (let index = 0; index < 7; index += 1) {
      store.savePushSubscription({
        endpoint: `https://fcm.googleapis.com/fcm/send/${index}`,
        deviceId: phoneId,
        ...keys,
        createdAt: `2099-01-01T00:0${index}:00.000Z`,
      });
    }
    expect(store.listPushSubscriptions().map((row) => row.endpoint)).toEqual([
      apple,
      ...[2, 3, 4, 5, 6].map((index) => `https://fcm.googleapis.com/fcm/send/${index}`),
    ]);
  });
});
