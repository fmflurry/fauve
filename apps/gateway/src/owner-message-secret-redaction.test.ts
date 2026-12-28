import { mkdtemp, rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ModelProvider, ModelTurn } from './echo-provider.js';
import { redactOwnerMessage } from './owner-secrets.js';
import { createGatewayServer } from './server.js';
import { openBotStore, type BotStore } from './store.js';

const at = '2026-12-06T15:30:00.000Z';
const chef = { id: '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6', name: 'Chef des Golems', createdAt: at };
const ledger = { id: '11111111-2222-4333-8444-555555555555', name: 'Ledger', createdAt: at };
const gatewayToken = 'g'.repeat(40);
const email = 'owner@example.fr';
const password = 'Amaz0n-pass!2026';
const amazon = ['www.amazon.fr'];

const dirs: string[] = [];
const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function start(): Promise<{
  baseUrl: string;
  store: BotStore;
  turns: ModelTurn[];
  lines: string[];
}> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-owner-redaction-'));
  dirs.push(dir);
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  store.createBot(chef);
  store.createBot(ledger);
  cleanups.push(async () => store.close());
  const turns: ModelTurn[] = [];
  const lines: string[] = [];
  const provider: ModelProvider = {
    id: 'echo',
    async *complete(turn) {
      turns.push(turn);
      yield 'Noted.';
    },
  };
  const server: Server = createGatewayServer({
    store,
    provider,
    corsOrigin: 'http://localhost:4200',
    ids: () => crypto.randomUUID(),
    clock: () => new Date(at),
    now: () => new Date(at),
    rateLimitMax: 500,
    rateLimitWindowMs: 10_000,
    bodyLimitBytes: 64 * 1024,
    token: gatewayToken,
    peerAddress: () => '100.64.0.7',
    log: (line) => lines.push(line),
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('no port');
  }
  cleanups.push(
    () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  );
  return { baseUrl: `http://127.0.0.1:${address.port}`, store, turns, lines };
}

async function send(baseUrl: string, botId: string, content: string): Promise<string> {
  const response = await fetch(`${baseUrl}/v1/bots/${botId}/messages`, {
    method: 'POST',
    headers: { authorization: `Bearer ${gatewayToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({ content, requestId: crypto.randomUUID() }),
  });
  expect(response.status).toBe(200);
  return response.text();
}

const ownerRows = (store: BotStore, botId: string) =>
  (store.listMessages(botId) ?? []).filter((message) => message.role === 'user');

describe('the gateway takes secret values out of an owner message (ADR 0240)', () => {
  it('stores and forwards the incident message with references only', async () => {
    const { baseUrl, store, turns, lines } = await start();
    store.saveGolemSecret(chef.id, 'AMAZON_EMAIL', email, { hosts: amazon, computers: [] }, at);
    store.saveGolemSecret(
      chef.id,
      'AMAZON_PASSWORD',
      password,
      { hosts: amazon, computers: [] },
      at,
    );

    const stream = await send(baseUrl, chef.id, `Saved ${email} and ${password}`);

    const expected = 'Saved {{secrets.AMAZON_EMAIL}} and {{secrets.AMAZON_PASSWORD}}';
    expect(ownerRows(store, chef.id).map((row) => row.content)).toEqual([expected]);
    expect(stream).not.toContain(password);
    expect(stream).not.toContain(email);
    const prompt = JSON.stringify(turns);
    expect(prompt).toContain(expected);
    expect(prompt).not.toContain(password);
    expect(prompt).not.toContain(email);
    const log = lines.join('\n');
    expect(log).toContain('names=AMAZON_EMAIL,AMAZON_PASSWORD');
    expect(log).not.toContain(password);
    expect(log).not.toContain(email);
  });

  it('redacts a secret shared with every golem, and leaves a message with references alone', async () => {
    const { baseUrl, store } = await start();
    store.saveSecret('AMAZON_PASSWORD', { value: password, allGolems: true }, at);

    await send(baseUrl, chef.id, `my password is ${password}`);
    await send(baseUrl, chef.id, 'Saved {{secrets.AMAZON_PASSWORD}}');

    expect(ownerRows(store, chef.id).map((row) => row.content)).toEqual([
      'my password is {{secrets.AMAZON_PASSWORD}}',
      'Saved {{secrets.AMAZON_PASSWORD}}',
    ]);
  });

  it('never touches the value of a secret granted only to another golem', async () => {
    const { baseUrl, store } = await start();
    store.saveGolemSecret(
      ledger.id,
      'LEDGER_TOKEN',
      'ledger-token-1234',
      { hosts: ['example.com'], computers: [] },
      at,
    );

    await send(baseUrl, chef.id, 'the ledger-token-1234 thing');

    expect(ownerRows(store, chef.id).map((row) => row.content)).toEqual([
      'the ledger-token-1234 thing',
    ]);
  });
});

describe('redactOwnerMessage', () => {
  it('reads the golem’s redactable values and logs nothing when none is found', () => {
    const lines: string[] = [];
    const store = { redactableSecretsFor: () => new Map([['PIN_CODE', '98765']]) };
    expect(redactOwnerMessage(store, chef.id, 'hello', (line) => lines.push(line))).toBe('hello');
    expect(redactOwnerMessage(store, chef.id, 'code 98765', (line) => lines.push(line))).toBe(
      'code {{secrets.PIN_CODE}}',
    );
    expect(lines).toEqual([
      `owner message: secret value replaced by its reference: bot=${chef.id} names=PIN_CODE`,
    ]);
  });
});
