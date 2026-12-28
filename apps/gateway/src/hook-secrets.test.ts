import type { Server } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { hookSecretName, parseCreatedRoutine, parseHookSecretIssued } from '@fauve/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBrowserDriver, createMemoryBrowserLauncher } from './browser-driver.js';
import { EchoModelProvider } from './echo-provider.js';
import {
  generateHookSecret,
  HookDeliveries,
  hookSignatureToleranceMs,
  signHook,
  verifyHookSignature,
} from './hook-signature.js';
import { emptyMcpBridge } from './mcp-bridge.js';
import { createGatewayServer } from './server.js';
import { openBotStore, type BotStore } from './store.js';

const now = new Date('2026-12-01T10:00:00.000Z');
const nowSeconds = String(now.getTime() / 1000);

function ids(): () => string {
  let index = 0;
  return () => {
    index += 1;
    return `00000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}`;
  };
}

let cleanup: (() => Promise<void>) | undefined;

afterEach(async () => {
  vi.restoreAllMocks();
  if (cleanup) {
    await cleanup();
    cleanup = undefined;
  }
});

type Gateway = {
  readonly baseUrl: string;
  readonly store: BotStore;
  readonly dbPath: string;
  readonly logs: string[];
};

async function start(seed?: (store: BotStore) => void): Promise<Gateway> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-hook-secrets-'));
  const dbPath = path.join(dir, 'fauve.sqlite');
  const store = openBotStore(dbPath);
  seed?.(store);
  const logs: string[] = [];
  const browser = createBrowserDriver(path.join(dir, 'profiles'), createMemoryBrowserLauncher());
  const server = createGatewayServer({
    store,
    provider: new EchoModelProvider(),
    corsOrigin: 'http://localhost:4200',
    ids: ids(),
    clock: () => now,
    rateLimitMax: 1000,
    rateLimitWindowMs: 10_000,
    bodyLimitBytes: 64 * 1024,
    sandboxRoot: path.join(dir, 'sandbox'),
    workspaceRoot: path.join(dir, 'workspace'),
    sharedRoot: path.join(dir, 'shared'),
    browser,
    mcp: emptyMcpBridge(),
    log: (line) => logs.push(line),
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('gateway test server did not bind a port');
  }
  cleanup = async () => {
    await closeServer(server);
    store.close();
    await rm(dir, { recursive: true, force: true });
  };
  return { baseUrl: `http://127.0.0.1:${address.port}`, store, dbPath, logs };
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

function json(method: string, body?: unknown): RequestInit {
  return {
    method,
    headers: { 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  };
}

async function createBot(baseUrl: string, name = 'Atlas'): Promise<string> {
  const created = await fetch(`${baseUrl}/v1/bots`, json('POST', { name }));
  return ((await created.json()) as { id: string }).id;
}

async function createWebhook(
  baseUrl: string,
  botId: string,
  secret?: string,
): Promise<{ id: string; hookPath: string; secret: string; signed: boolean | undefined }> {
  const response = await fetch(
    `${baseUrl}/v1/bots/${botId}/routines`,
    json('POST', {
      name: 'Teams',
      kind: 'webhook',
      prompt: 'answer the chat',
      quiet: false,
      ...(secret === undefined ? {} : { secret }),
    }),
  );
  expect(response.status).toBe(201);
  const parsed = parseCreatedRoutine(await response.json());
  if (!parsed.success || parsed.data.hookPath === null || parsed.data.secret === undefined) {
    throw new Error('the create did not answer a webhook with its secret');
  }
  return {
    id: parsed.data.id,
    hookPath: parsed.data.hookPath,
    secret: parsed.data.secret,
    signed: parsed.data.signed,
  };
}

let delivery = 0;

function signedPost(
  url: string,
  secret: string,
  body: string,
  overrides: { timestamp?: string; deliveryId?: string; signature?: string } = {},
): Promise<Response> {
  delivery += 1;
  const timestamp = overrides.timestamp ?? nowSeconds;
  const deliveryId = overrides.deliveryId ?? `delivery-${delivery}`;
  return fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-fauve-timestamp': timestamp,
      'x-fauve-delivery-id': deliveryId,
      'x-fauve-signature': overrides.signature ?? signHook(secret, timestamp, deliveryId, body),
    },
    body,
  });
}

async function errorCode(response: Response): Promise<string> {
  return ((await response.json()) as { error: { code: string } }).error.code;
}

describe('verifyHookSignature', () => {
  const secret = generateHookSecret();
  const body = Buffer.from('{"text":"hi"}');
  const check = (
    headers: Record<string, string>,
    deliveries = new HookDeliveries(),
    nowMs = now.getTime(),
  ) => verifyHookSignature({ secret, headers, body, nowMs, routineId: 'r1', deliveries });
  const signed = (deliveryId = 'd1', timestamp = nowSeconds): Record<string, string> => ({
    'x-fauve-timestamp': timestamp,
    'x-fauve-delivery-id': deliveryId,
    'x-fauve-signature': signHook(secret, timestamp, deliveryId, body),
  });

  it('makes a whsec_ secret of 32 random bytes, a new one each time', () => {
    const first = generateHookSecret();
    expect(first).toMatch(/^whsec_[A-Za-z0-9+/]{43}=$/);
    expect(Buffer.from(first.slice(6), 'base64')).toHaveLength(32);
    expect(generateHookSecret()).not.toBe(first);
  });

  it('signs timestamp, delivery id, and the raw body with HMAC-SHA256', () => {
    const vector = 'sha256=3a2116329d5ebbe85f51bb8ad8ac917388937e564c4670802bbaabd0af25e4d5';
    expect(signHook('whsec_test', '1700000000', 'abc', '{}')).toBe(vector);
    expect(signHook('whsec_test', '1700000000', 'abc', Buffer.from('{}'))).toBe(vector);
    expect(signHook('k', '1', 'd', 'a')).not.toBe(signHook('k', '1', 'd', 'b'));
    expect(signHook('k', '1', 'd', 'a')).not.toBe(signHook('k', '2', 'd', 'a'));
    expect(signHook('k', '1', 'd', 'a')).not.toBe(signHook('k', '1', 'e', 'a'));
    expect(signHook('k', '1', 'd', 'a')).toMatch(/^sha256=[0-9a-f]{64}$/);
  });

  it('takes a request its secret signed', () => {
    expect(check(signed())).toEqual({ ok: true });
  });

  it('refuses a missing or malformed header as missing', () => {
    const headers = signed();
    for (const name of Object.keys(headers)) {
      const without = { ...headers };
      delete without[name];
      expect(check(without)).toEqual({ ok: false, reason: 'missing' });
    }
    expect(check({ ...headers, 'x-fauve-signature': 'sha256=abc' })).toEqual({
      ok: false,
      reason: 'missing',
    });
    expect(check({ ...headers, 'x-fauve-timestamp': 'yesterday' })).toEqual({
      ok: false,
      reason: 'missing',
    });
  });

  it('refuses a signature made with another secret, or over another body', () => {
    const other = signHook(generateHookSecret(), nowSeconds, 'd1', body);
    expect(check({ ...signed(), 'x-fauve-signature': other })).toEqual({
      ok: false,
      reason: 'mismatch',
    });
    const tampered = verifyHookSignature({
      secret,
      headers: signed(),
      body: Buffer.from('{"text":"rm -rf"}'),
      nowMs: now.getTime(),
      routineId: 'r1',
      deliveries: new HookDeliveries(),
    });
    expect(tampered).toEqual({ ok: false, reason: 'mismatch' });
  });

  it('refuses a timestamp more than 5 minutes off, either way', () => {
    const seconds = (offsetMs: number) => String((now.getTime() + offsetMs) / 1000);
    expect(check(signed('d1', seconds(-hookSignatureToleranceMs)))).toEqual({ ok: true });
    expect(check(signed('d2', seconds(-hookSignatureToleranceMs - 1000)))).toEqual({
      ok: false,
      reason: 'stale',
    });
    expect(check(signed('d3', seconds(hookSignatureToleranceMs + 1000)))).toEqual({
      ok: false,
      reason: 'stale',
    });
  });

  it('takes a delivery id once, so a captured request cannot run again', () => {
    const deliveries = new HookDeliveries();
    expect(check(signed('same'), deliveries)).toEqual({ ok: true });
    expect(check(signed('same'), deliveries)).toEqual({ ok: false, reason: 'replayed' });
    expect(
      verifyHookSignature({
        secret,
        headers: signed('same'),
        body,
        nowMs: now.getTime(),
        routineId: 'r2',
        deliveries,
      }),
    ).toEqual({ ok: true });
  });

  it('forgets delivery ids past the window and stays bounded', () => {
    const deliveries = new HookDeliveries(3);
    expect(deliveries.take('r', 'a', 0)).toBe(true);
    expect(deliveries.take('r', 'a', 1)).toBe(false);
    expect(deliveries.take('r', 'a', 2 * hookSignatureToleranceMs + 1)).toBe(true);
    for (const id of ['b', 'c', 'd', 'e']) {
      expect(deliveries.take('r', id, 2 * hookSignatureToleranceMs + 2)).toBe(true);
    }
    expect(deliveries.take('r', 'a', 2 * hookSignatureToleranceMs + 3)).toBe(true);
  });
});

describe('webhook secrets', () => {
  it("stores a new webhook's secret in the golem's vault entry, never in the routine", async () => {
    const gateway = await start();
    const botId = await createBot(gateway.baseUrl);
    const webhook = await createWebhook(gateway.baseUrl, botId);
    expect(webhook.secret).toMatch(/^whsec_/);
    expect(webhook.signed).toBe(true);

    expect(gateway.store.hookSecret(webhook.id)).toBe(webhook.secret);
    expect(gateway.store.secretValuesFor(botId).get(hookSecretName(webhook.id))).toBe(
      webhook.secret,
    );
    const otherBot = await createBot(gateway.baseUrl, 'Bruno');
    expect(gateway.store.secretValuesFor(otherBot).has(hookSecretName(webhook.id))).toBe(false);

    const db = new DatabaseSync(gateway.dbPath, { readOnly: true });
    const row = db.prepare('SELECT * FROM routines WHERE id = ?').get(webhook.id);
    db.close();
    expect(JSON.stringify(row)).not.toContain(webhook.secret);

    const routines = await (await fetch(`${gateway.baseUrl}/v1/bots/${botId}/routines`)).text();
    expect(routines).not.toContain(webhook.secret);
    expect(JSON.parse(routines)).toMatchObject({ routines: [{ id: webhook.id, signed: true }] });
    const vault = await (await fetch(`${gateway.baseUrl}/v1/secrets`)).text();
    expect(vault).not.toContain(webhook.secret);
    expect(JSON.parse(vault)).toEqual({
      secrets: [
        {
          name: hookSecretName(webhook.id),
          allGolems: false,
          botIds: [botId],
          updatedAt: now.toISOString(),
          routineId: webhook.id,
          origin: 'owner',
          hosts: [],
        },
      ],
    });
  });

  it("takes the sender's own secret, and refuses a secret on a cron or one too short", async () => {
    const gateway = await start();
    const botId = await createBot(gateway.baseUrl);
    const own = 'sender-made-secret-0123456789';
    const webhook = await createWebhook(gateway.baseUrl, botId, own);
    expect(webhook.secret).toBe(own);
    expect(gateway.store.hookSecret(webhook.id)).toBe(own);

    const cron = await fetch(
      `${gateway.baseUrl}/v1/bots/${botId}/routines`,
      json('POST', {
        name: 'Hourly',
        kind: 'cron',
        schedule: '0 * * * *',
        prompt: 'p',
        secret: own,
      }),
    );
    expect(cron.status).toBe(400);
    const short = await fetch(
      `${gateway.baseUrl}/v1/bots/${botId}/routines`,
      json('POST', { name: 'W', kind: 'webhook', prompt: 'p', secret: 'short' }),
    );
    expect(short.status).toBe(400);
    const plain = await fetch(
      `${gateway.baseUrl}/v1/bots/${botId}/routines`,
      json('POST', { name: 'Hourly', kind: 'cron', schedule: '0 * * * *', prompt: 'p' }),
    );
    const created = (await plain.json()) as Record<string, unknown>;
    expect(created['secret']).toBeUndefined();
    expect(created['signed']).toBeUndefined();
  });

  it('runs a signed request and refuses an unsigned, wrong, stale, or replayed one', async () => {
    const gateway = await start();
    const botId = await createBot(gateway.baseUrl);
    const webhook = await createWebhook(gateway.baseUrl, botId);
    const url = `${gateway.baseUrl}${webhook.hookPath}`;
    const body = JSON.stringify({ text: 'from Teams' });

    const unsigned = await fetch(url, json('POST', { text: 'from Teams' }));
    expect(unsigned.status).toBe(401);
    expect(await errorCode(unsigned)).toBe('hook_signature_invalid');

    const wrong = await signedPost(url, generateHookSecret(), body);
    expect(wrong.status).toBe(401);
    const stale = await signedPost(url, webhook.secret, body, {
      timestamp: String(now.getTime() / 1000 - 3600),
    });
    expect(stale.status).toBe(401);
    const tampered = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-fauve-timestamp': nowSeconds,
        'x-fauve-delivery-id': 'tamper',
        'x-fauve-signature': signHook(webhook.secret, nowSeconds, 'tamper', body),
      },
      body: JSON.stringify({ text: 'something else' }),
    });
    expect(tampered.status).toBe(401);

    const good = await signedPost(url, webhook.secret, body, { deliveryId: 'once' });
    expect(good.status).toBe(202);
    const replay = await signedPost(url, webhook.secret, body, { deliveryId: 'once' });
    expect(replay.status).toBe(401);

    await vi.waitFor(async () => {
      const messages = await fetch(`${gateway.baseUrl}/v1/bots/${botId}/messages`);
      const transcript = (await messages.json()) as { messages: { content: string }[] };
      expect(transcript.messages.map((message) => message.content)).toContain(
        'Echo: answer the chat\nfrom Teams',
      );
    });
    await vi.waitFor(async () => {
      const listed = await fetch(`${gateway.baseUrl}/v1/bots/${botId}/routines`);
      const view = (await listed.json()) as { routines: { runs: unknown[] }[] };
      expect(view.routines[0]?.runs).toHaveLength(1);
    });
  });

  it('renews the secret: the old one stops at once and the new one is shown once', async () => {
    const gateway = await start();
    const botId = await createBot(gateway.baseUrl);
    const webhook = await createWebhook(gateway.baseUrl, botId);
    const url = `${gateway.baseUrl}${webhook.hookPath}`;
    const rotateUrl = `${gateway.baseUrl}/v1/bots/${botId}/routines/${webhook.id}/secret`;

    const rotated = await fetch(rotateUrl, json('POST', {}));
    expect(rotated.status).toBe(200);
    const issued = parseHookSecretIssued(await rotated.json());
    if (!issued.success) {
      throw new Error('the renewal did not answer the new secret');
    }
    const fresh = issued.data.secret;
    expect(fresh).not.toBe(webhook.secret);
    expect(gateway.store.hookSecret(webhook.id)).toBe(fresh);

    expect((await signedPost(url, webhook.secret, '{}')).status).toBe(401);
    expect((await signedPost(url, fresh, '{}')).status).toBe(202);

    const own = 'sender-rotated-secret-abcdefgh';
    const pasted = await fetch(rotateUrl, json('POST', { secret: own }));
    expect(parseHookSecretIssued(await pasted.json())).toEqual({
      success: true,
      data: { secret: own },
    });
    expect((await signedPost(url, fresh, '{}')).status).toBe(401);
    expect((await signedPost(url, own, '{}')).status).toBe(202);

    const vault = (await (await fetch(`${gateway.baseUrl}/v1/secrets`)).json()) as {
      secrets: { name: string }[];
    };
    expect(vault.secrets.map((entry) => entry.name)).toEqual([hookSecretName(webhook.id)]);
    const listed = await (await fetch(`${gateway.baseUrl}/v1/bots/${botId}/routines`)).text();
    expect(listed).not.toContain(own);

    const cron = await fetch(
      `${gateway.baseUrl}/v1/bots/${botId}/routines`,
      json('POST', { name: 'Hourly', kind: 'cron', schedule: '0 * * * *', prompt: 'p' }),
    );
    const cronId = ((await cron.json()) as { id: string }).id;
    expect(
      (
        await fetch(
          `${gateway.baseUrl}/v1/bots/${botId}/routines/${cronId}/secret`,
          json('POST', {}),
        )
      ).status,
    ).toBe(404);
    const otherBot = await createBot(gateway.baseUrl, 'Bruno');
    expect(
      (
        await fetch(
          `${gateway.baseUrl}/v1/bots/${otherBot}/routines/${webhook.id}/secret`,
          json('POST', {}),
        )
      ).status,
    ).toBe(404);
    expect(gateway.store.hookSecret(webhook.id)).toBe(own);
  });

  it('gives a legacy unsigned webhook its first secret, after which it must be signed', async () => {
    const botId = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';
    const routineId = '11111111-2222-4333-8444-555555555555';
    const gateway = await start((store) => {
      store.createBot({ id: botId, name: 'Nimbus', createdAt: now.toISOString() });
      store.insertRoutine({
        id: routineId,
        botId,
        name: 'Old hook',
        kind: 'webhook',
        schedule: null,
        prompt: 'answer',
        quiet: false,
        createdAt: now.toISOString(),
        nextRunAt: null,
      });
    });
    const url = `${gateway.baseUrl}/v1/hooks/${routineId}`;
    expect(gateway.store.getRoutine(routineId)?.signed).toBe(false);
    expect((await fetch(url, json('POST', {}))).status).toBe(202);

    const rotated = await fetch(
      `${gateway.baseUrl}/v1/bots/${botId}/routines/${routineId}/secret`,
      json('POST', {}),
    );
    const { secret } = (await rotated.json()) as { secret: string };
    expect(gateway.store.getRoutine(routineId)?.signed).toBe(true);
    expect((await fetch(url, json('POST', {}))).status).toBe(401);
    expect((await signedPost(url, secret, '{}')).status).toBe(202);
  });

  it('refuses a signed webhook whose secret went missing instead of running unsigned', async () => {
    const gateway = await start();
    const botId = await createBot(gateway.baseUrl);
    const webhook = await createWebhook(gateway.baseUrl, botId);
    const db = new DatabaseSync(gateway.dbPath);
    db.prepare('DELETE FROM secret_grants WHERE name = ?').run(hookSecretName(webhook.id));
    db.prepare('DELETE FROM secrets WHERE name = ?').run(hookSecretName(webhook.id));
    db.close();
    const url = `${gateway.baseUrl}${webhook.hookPath}`;
    expect((await fetch(url, json('POST', {}))).status).toBe(401);
    expect((await signedPost(url, webhook.secret, '{}')).status).toBe(401);
  });

  it("keeps the vault's routes off a webhook's secret and out of the owner's count", async () => {
    const gateway = await start();
    const botId = await createBot(gateway.baseUrl);
    const webhook = await createWebhook(gateway.baseUrl, botId);
    const name = hookSecretName(webhook.id);
    const put = await fetch(
      `${gateway.baseUrl}/v1/secrets/${name}`,
      json('PUT', { value: 'attacker-chosen-value-123456' }),
    );
    expect(put.status).toBe(409);
    expect(await errorCode(put)).toBe('secret_managed');
    const del = await fetch(`${gateway.baseUrl}/v1/secrets/${name}`, { method: 'DELETE' });
    expect(del.status).toBe(409);
    const lookalike = await fetch(
      `${gateway.baseUrl}/v1/secrets/WEBHOOK_SECRET_ABC`,
      json('PUT', { value: 'x' }),
    );
    expect(lookalike.status).toBe(409);
    expect(gateway.store.hookSecret(webhook.id)).toBe(webhook.secret);

    for (let index = 0; index < 100; index += 1) {
      const saved = gateway.store.saveSecret(`KEY_${index}`, { value: 'v' }, now.toISOString());
      expect(saved.ok).toBe(true);
    }
    expect(gateway.store.saveSecret('ONE_MORE', { value: 'v' }, now.toISOString())).toEqual({
      ok: false,
      reason: 'limit',
    });
  });

  it('deletes the secret with its routine, leaving none behind', async () => {
    const gateway = await start();
    const botId = await createBot(gateway.baseUrl);
    const webhook = await createWebhook(gateway.baseUrl, botId);
    const removed = await fetch(`${gateway.baseUrl}/v1/bots/${botId}/routines/${webhook.id}`, {
      method: 'DELETE',
    });
    expect(removed.status).toBe(204);
    expect(gateway.store.hookSecret(webhook.id)).toBeNull();
    expect(gateway.store.listSecrets()).toEqual([]);
    expect(gateway.store.secretValuesFor(botId).size).toBe(0);
    expect((await fetch(`${gateway.baseUrl}${webhook.hookPath}`, json('POST', {}))).status).toBe(
      404,
    );
  });

  it("deletes every webhook secret of a deleted golem, and keeps the owner's own", async () => {
    const gateway = await start();
    const botId = await createBot(gateway.baseUrl);
    const keeper = await createBot(gateway.baseUrl, 'Keeper');
    const first = await createWebhook(gateway.baseUrl, botId);
    const second = await createWebhook(gateway.baseUrl, botId);
    const kept = await createWebhook(gateway.baseUrl, keeper);
    gateway.store.saveSecret('GITHUB_TOKEN', { value: 'v', botIds: [botId] }, now.toISOString());

    const deleted = await fetch(`${gateway.baseUrl}/v1/bots/${botId}`, { method: 'DELETE' });
    expect(deleted.status).toBe(204);
    expect(gateway.store.hookSecret(first.id)).toBeNull();
    expect(gateway.store.hookSecret(second.id)).toBeNull();
    expect(gateway.store.hookSecret(kept.id)).toBe(kept.secret);
    expect(gateway.store.listSecrets().map((entry) => entry.name)).toEqual([
      'GITHUB_TOKEN',
      hookSecretName(kept.id),
    ]);
  });

  it('sweeps a webhook secret whose routine is gone when the store opens', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-hook-orphan-'));
    const dbPath = path.join(dir, 'fauve.sqlite');
    const store = openBotStore(dbPath);
    store.createBot({
      id: '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6',
      name: 'N',
      createdAt: now.toISOString(),
    });
    store.insertRoutine(
      {
        id: '11111111-2222-4333-8444-555555555555',
        botId: '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6',
        name: 'Hook',
        kind: 'webhook',
        schedule: null,
        prompt: 'p',
        quiet: true,
        createdAt: now.toISOString(),
        nextRunAt: null,
      },
      generateHookSecret(),
    );
    store.close();
    const db = new DatabaseSync(dbPath);
    db.prepare('DELETE FROM routines').run();
    db.close();
    const reopened = openBotStore(dbPath);
    expect(reopened.listSecrets()).toEqual([]);
    reopened.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('never writes a secret to the gateway log, the console, the chat, or a read route', async () => {
    const consoleLines: string[] = [];
    for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        consoleLines.push(args.map(String).join(' '));
      });
    }
    const stdout = vi.spyOn(process.stdout, 'write');
    const stderr = vi.spyOn(process.stderr, 'write');
    const gateway = await start();
    const botId = await createBot(gateway.baseUrl);
    const webhook = await createWebhook(gateway.baseUrl, botId);
    const url = `${gateway.baseUrl}${webhook.hookPath}`;
    const secrets = [webhook.secret];

    expect((await signedPost(url, webhook.secret, '{"text":"hello"}')).status).toBe(202);
    await signedPost(url, generateHookSecret(), '{}');
    await fetch(url, json('POST', {}));
    const rotated = await fetch(
      `${gateway.baseUrl}/v1/bots/${botId}/routines/${webhook.id}/secret`,
      json('POST', {}),
    );
    const { secret: fresh } = (await rotated.json()) as { secret: string };
    secrets.push(fresh);
    await signedPost(url, webhook.secret, '{}');
    await vi.waitFor(async () => {
      const listed = await fetch(`${gateway.baseUrl}/v1/bots/${botId}/routines`);
      const view = (await listed.json()) as { routines: { runs: unknown[] }[] };
      expect(view.routines[0]?.runs).toHaveLength(1);
    });
    const reads = await Promise.all(
      [
        `/v1/bots/${botId}/messages`,
        `/v1/bots/${botId}/routines`,
        '/v1/secrets',
        `/v1/bots/${botId}`,
        '/v1/bots',
      ].map(async (route) => (await fetch(`${gateway.baseUrl}${route}`)).text()),
    );
    await fetch(`${gateway.baseUrl}/v1/bots/${botId}/routines/${webhook.id}`, {
      method: 'DELETE',
    });

    const written = [...stdout.mock.calls, ...stderr.mock.calls].map((call) => String(call[0]));
    expect(gateway.logs.some((line) => line.includes('signature mismatch'))).toBe(true);
    expect(gateway.logs.some((line) => line.includes('secret renewed'))).toBe(true);
    for (const secret of secrets) {
      for (const text of [...gateway.logs, ...consoleLines, ...written, ...reads]) {
        expect(text).not.toContain(secret);
        expect(text).not.toContain(secret.slice(6));
      }
    }
  });
});
