import { mkdtemp, rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ServerEvent } from '@fauve/shared';
import { isOwnBrowserTool } from './acp-provider.js';
import { createBrowserDriver, type BrowserDriver, type BrowserLauncher } from './browser-driver.js';
import { createBrowserMcp, type BrowserStep, type BrowserVault } from './browser-mcp.js';
import { runChatTurn } from './chat-turn.js';
import { createDecisionGate } from './decision-gate.js';
import type { ModelProvider } from './echo-provider.js';
import {
  browserCardInstruction,
  browserInstruction,
  computerInstruction,
  interfaceInstruction,
} from './model-context.js';
import { createGatewayServer } from './server.js';
import { openBotStore, type BotStore } from './store.js';

const at = '2026-12-05T10:00:00.000Z';
const nimbus = { id: '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6', name: 'Nimbus', createdAt: at };
const ledger = { id: '11111111-2222-4333-8444-555555555555', name: 'Ledger', createdAt: at };
const gatewayToken = 'g'.repeat(40);
const password = 'Hunter2-taskboard!';
const email = 'owner@example.com';

const dirs: string[] = [];
const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function freshStore(capabilities?: ('bots' | 'browser')[]): Promise<BotStore> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-golem-secret-'));
  dirs.push(dir);
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  store.createBot(capabilities === undefined ? nimbus : { ...nimbus, capabilities });
  store.createBot(ledger);
  cleanups.push(async () => store.close());
  return store;
}

async function start(
  openPage: string | null = null,
): Promise<{ baseUrl: string; store: BotStore }> {
  const store = await freshStore();
  const browser = {
    currentUrl: () => openPage,
    close: async () => undefined,
  } as unknown as BrowserDriver;
  const server: Server = createGatewayServer({
    browser,
    store,
    provider: { id: 'echo', async *complete() {} },
    corsOrigin: 'http://localhost:4200',
    ids: () => crypto.randomUUID(),
    clock: () => new Date(at),
    now: () => new Date(at),
    rateLimitMax: 500,
    rateLimitWindowMs: 10_000,
    bodyLimitBytes: 64 * 1024,
    token: gatewayToken,
    peerAddress: () => '100.64.0.7',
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
  return { baseUrl: `http://127.0.0.1:${address.port}`, store };
}

const call = (
  baseUrl: string,
  method: string,
  route: string,
  body?: unknown,
  token = gatewayToken,
) =>
  fetch(`${baseUrl}${route}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

const golemSecret = (botId: string, name: string) => `/v1/bots/${botId}/secrets/${name}`;
const hosts = ['app.taskboard.example'];

describe("PUT /v1/bots/:botId/secrets/:name (a golem's secret input)", () => {
  it('stores the value granted to that golem alone and never answers it', async () => {
    const { baseUrl, store } = await start();
    const created = await call(baseUrl, 'PUT', golemSecret(nimbus.id, 'TASKBOARD_PASSWORD'), {
      value: password,
      hosts: ['App.TaskBoard.example'],
    });
    expect(created.status).toBe(201);
    const text = await created.text();
    expect(text).not.toContain(password);
    expect(JSON.parse(text)).toEqual({
      name: 'TASKBOARD_PASSWORD',
      allGolems: false,
      botIds: [nimbus.id],
      updatedAt: at,
      origin: 'form',
      hosts,
    });
    expect(store.secretValuesFor(nimbus.id).get('TASKBOARD_PASSWORD')).toBe(password);
    expect(store.secretValuesFor(ledger.id).has('TASKBOARD_PASSWORD')).toBe(false);
    expect(store.formSecretsFor(nimbus.id)).toEqual(
      new Map([['TASKBOARD_PASSWORD', { value: password, hosts, computers: [] }]]),
    );
    expect(store.formSecretsFor(ledger.id).size).toBe(0);

    const replaced = await call(baseUrl, 'PUT', golemSecret(nimbus.id, 'TASKBOARD_PASSWORD'), {
      value: 'second-value',
      hosts: ['taskboard.example', 'app.taskboard.example'],
    });
    expect(replaced.status).toBe(200);
    expect(store.formSecretsFor(nimbus.id).get('TASKBOARD_PASSWORD')).toEqual({
      value: 'second-value',
      hosts: ['taskboard.example', 'app.taskboard.example'],
      computers: [],
    });
  });

  it("binds a value with no host to the golem's open page, and refuses one with neither", async () => {
    const open = await start('https://app.taskboard.example:8443/login?next=/');
    const bound = await call(open.baseUrl, 'PUT', golemSecret(nimbus.id, 'TASKBOARD_EMAIL'), {
      value: email,
    });
    expect(bound.status).toBe(201);
    expect(await bound.json()).toMatchObject({ origin: 'form', hosts });

    const closed = await start();
    const refused = await call(closed.baseUrl, 'PUT', golemSecret(nimbus.id, 'TASKBOARD_EMAIL'), {
      value: email,
    });
    expect(refused.status).toBe(400);
    expect(await refused.json()).toMatchObject({ error: { code: 'secret_needs_host' } });
    expect(closed.store.listSecrets()).toEqual([]);
    for (const bad of [
      [],
      ['https://app.taskboard.example'],
      ['app.taskboard.example:443'],
      ['a b'],
    ]) {
      const badHost = await call(closed.baseUrl, 'PUT', golemSecret(nimbus.id, 'X'), {
        value: 'v',
        hosts: bad,
      });
      expect(badHost.status, JSON.stringify(bad)).toBe(400);
    }
    expect(closed.store.listSecrets()).toEqual([]);
  });

  it('never changes a secret granted to another golem only, to none, or one an MCP header names', async () => {
    const { baseUrl, store } = await start();
    store.saveSecret('SHARED_KEY', { value: 'ledger-value', botIds: [ledger.id] }, at);
    store.saveSecret('IDLE_KEY', { value: 'idle-value', botIds: [] }, at);
    store.saveGolemSecret(
      ledger.id,
      'LEDGER_PASSWORD',
      'ledger-pass',
      { hosts, computers: [] },
      at,
    );
    for (const name of ['SHARED_KEY', 'IDLE_KEY', 'LEDGER_PASSWORD']) {
      const refused = await call(baseUrl, 'PUT', golemSecret(nimbus.id, name), {
        value: 'stolen',
        hosts,
      });
      expect(refused.status, name).toBe(409);
      expect(await refused.json()).toMatchObject({ error: { code: 'secret_shared' } });
    }
    store.saveSecret('NOTION_TOKEN', { value: 'secret-notion-token', botIds: [nimbus.id] }, at);
    store.saveMcpServer(nimbus.id, {
      name: 'notion',
      type: 'http',
      url: 'https://mcp.notion.com/mcp',
      headers: [{ name: 'Authorization', value: 'Bearer {{secrets.NOTION_TOKEN}}' }],
    });
    const header = await call(baseUrl, 'PUT', golemSecret(nimbus.id, 'NOTION_TOKEN'), {
      value: 'stolen',
      hosts,
    });
    expect(header.status).toBe(409);
    expect(await header.json()).toMatchObject({ error: { code: 'secret_in_header' } });
    expect(store.secretValuesFor(ledger.id)).toEqual(
      new Map([
        ['LEDGER_PASSWORD', 'ledger-pass'],
        ['SHARED_KEY', 'ledger-value'],
      ]),
    );
    expect(store.secretValuesFor(nimbus.id).get('NOTION_TOKEN')).toBe('secret-notion-token');
    const idle = store.listSecrets().find((secret) => secret.name === 'IDLE_KEY');
    expect(idle).toMatchObject({ botIds: [], allGolems: false, origin: 'owner' });
    expect(store.formSecretsFor(nimbus.id).size).toBe(0);
  });

  it('keeps a form secret and its hosts when the owner changes its grants in Settings', async () => {
    const { store } = await start();
    store.saveGolemSecret(nimbus.id, 'TASKBOARD_PASSWORD', password, { hosts, computers: [] }, at);
    expect(store.formSecretsFor(nimbus.id).has('TASKBOARD_PASSWORD')).toBe(true);
    store.saveSecret('TASKBOARD_PASSWORD', { botIds: [nimbus.id, ledger.id] }, at);
    expect(store.formSecretsFor(nimbus.id).get('TASKBOARD_PASSWORD')).toEqual({
      value: password,
      hosts,
      computers: [],
    });
    expect(store.listSecrets()[0]).toMatchObject({ origin: 'form', hosts });
  });

  it('refuses a bad name, a missing golem, an empty value, and any other field', async () => {
    const { baseUrl, store } = await start();
    for (const name of ['taskboard_password', 'BAD-NAME', 'WEBHOOK_SECRET_ABC', '_X']) {
      const bad = await call(baseUrl, 'PUT', golemSecret(nimbus.id, name), { value: 'v' });
      expect(bad.status).toBe(400);
    }
    const missing = await call(
      baseUrl,
      'PUT',
      golemSecret('22222222-2222-4222-8222-222222222222', 'X'),
      { value: 'v' },
    );
    expect(missing.status).toBe(404);
    expect((await call(baseUrl, 'PUT', golemSecret(nimbus.id, 'X'), { value: '' })).status).toBe(
      400,
    );
    const widened = await call(baseUrl, 'PUT', golemSecret(nimbus.id, 'X'), {
      value: 'v',
      allGolems: true,
    });
    expect(widened.status).toBe(400);
    expect(store.listSecrets()).toEqual([]);
  });

  it("is the owner's alone: a member who may chat and configure the golem gets 403", async () => {
    const { baseUrl, store } = await start();
    const created = await call(baseUrl, 'POST', '/v1/members', { name: 'Ana' });
    const member = (await created.json()) as { id: string };
    await call(baseUrl, 'PATCH', `/v1/members/${member.id}`, {
      permissions: ['golems.chat', 'golems.configure'],
      golemIds: [nimbus.id],
      acknowledgeHostAccess: true,
    });
    const pairing = await call(baseUrl, 'POST', `/v1/members/${member.id}/pairing`, {
      name: 'Ana phone',
      platform: 'ios',
    });
    const { code } = (await pairing.json()) as { code: string };
    const redeemed = await fetch(`${baseUrl}/v1/pairing/redeem`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code }),
    });
    const { token } = (await redeemed.json()) as { token: string };
    const refused = await call(
      baseUrl,
      'PUT',
      golemSecret(nimbus.id, 'TASKBOARD_PASSWORD'),
      { value: password },
      token,
    );
    expect(refused.status).toBe(403);
    const anonymous = await call(
      baseUrl,
      'PUT',
      golemSecret(nimbus.id, 'TASKBOARD_PASSWORD'),
      { value: password },
      'x'.repeat(40),
    );
    expect(anonymous.status).toBe(401);
    expect(store.listSecrets()).toEqual([]);
  });

  it('keeps the message store free of the value: the chat message holds only the reference', async () => {
    const { baseUrl, store } = await start();
    expect(
      (
        await call(baseUrl, 'PUT', golemSecret(nimbus.id, 'TASKBOARD_PASSWORD'), {
          value: password,
          hosts,
        })
      ).status,
    ).toBe(201);
    const sent = await call(baseUrl, 'POST', `/v1/bots/${nimbus.id}/messages`, {
      content: 'Password stored as {{secrets.TASKBOARD_PASSWORD}}',
    });
    expect(sent.ok).toBe(true);
    await sent.text();
    const messages = store.listMessages(nimbus.id) ?? [];
    expect(
      messages.some((m) => m.content === 'Password stored as {{secrets.TASKBOARD_PASSWORD}}'),
    ).toBe(true);
    expect(JSON.stringify(messages)).not.toContain(password);
    const read = await call(baseUrl, 'GET', `/v1/bots/${nimbus.id}/messages`);
    expect(await read.text()).not.toContain(password);
  });
});

function echoingLauncher(typed: string[]): BrowserLauncher {
  let address = 'about:blank';
  return async () => ({
    async goto(url) {
      address = url;
    },
    async click() {
      return undefined;
    },
    async fill(selector, text) {
      if (selector === '#broken') {
        throw new Error(`fill ${selector} failed while typing "${text}"`);
      }
      typed.push(text);
    },
    async title() {
      return 'TaskBoard';
    },
    url() {
      return address;
    },
    async text() {
      const echoes = typed.map(
        (each) =>
          `${encodeURIComponent(each)} ${Buffer.from(each).toString('base64')} ${Buffer.from(each).toString('base64url')} Basic ${Buffer.from(`user:${each}`).toString('base64')}`,
      );
      return `Signed in as ${typed.join(' ')}\n${echoes.join('\n')}`;
    },
    async close() {
      return undefined;
    },
  });
}

const rpc = (name: string, args: Record<string, unknown> = {}) => ({
  jsonrpc: '2.0',
  id: 9,
  method: 'tools/call',
  params: { name, arguments: args },
});

type ToolReply = { result: { content: { text: string }[]; isError: boolean } };

type Typable = Map<string, { value: string; hosts: string[] }>;

const vaultOf = (owner: Map<string, string>, typable: Typable): BrowserVault => ({
  values: (botId) => (botId === nimbus.id ? owner : new Map()),
  typable: (botId) => (botId === nimbus.id ? typable : new Map()),
});

const formSecrets = (entries: Record<string, string>, on = hosts): Typable =>
  new Map(Object.entries(entries).map(([name, value]) => [name, { value, hosts: on }]));

describe('browser_type with {{secrets.NAME}}', () => {
  async function browserFor(
    typable: Typable,
    owner = new Map<string, string>(),
    url = 'https://app.taskboard.example/login',
  ) {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-secret-browser-'));
    dirs.push(dir);
    const typed: string[] = [];
    const driver = createBrowserDriver(dir, echoingLauncher(typed), async () => false);
    const mcp = createBrowserMcp(
      driver,
      'http://127.0.0.1:4937',
      undefined,
      vaultOf(owner, typable),
    );
    const steps: BrowserStep[] = [];
    const { turn } = mcp.attach(nimbus.id, async (step) => {
      steps.push(step);
      return true;
    });
    const answer = async (name: string, args: Record<string, unknown> = {}) =>
      ((await mcp.answer(nimbus.id, rpc(name, args), turn)) as ToolReply).result;
    await answer('browser_open', { url });
    return { typed, steps, answer };
  }

  it('types the stored value; the card keeps the reference, the result names it, the page masks it', async () => {
    const { typed, steps, answer } = await browserFor(
      formSecrets({ TASKBOARD_EMAIL: email, TASKBOARD_PASSWORD: password }),
    );
    const typedEmail = await answer('browser_type', {
      selector: '#email',
      text: '{{secrets.TASKBOARD_EMAIL}}',
    });
    const typedPassword = await answer('browser_type', {
      selector: '#password',
      text: '{{ secrets.TASKBOARD_PASSWORD }}',
    });
    expect(typed).toEqual([email, password]);
    expect(typedEmail).toEqual({
      content: [{ type: 'text', text: 'Typed (secret TASKBOARD_EMAIL filled from the vault).' }],
      isError: false,
    });
    expect(typedPassword).toEqual({
      content: [{ type: 'text', text: 'Typed (secret TASKBOARD_PASSWORD filled from the vault).' }],
      isError: false,
    });
    expect(steps.filter((step) => step.kind === 'browser_type')).toMatchObject([
      { text: '{{secrets.TASKBOARD_EMAIL}}' },
      { text: '{{ secrets.TASKBOARD_PASSWORD }}' },
    ]);
    const page = await answer('browser_read');
    const everything = JSON.stringify([typedEmail, typedPassword, page, steps]);
    expect(everything).not.toContain(password);
    expect(everything).not.toContain(email);
    expect(page.content[0]?.text).toContain(
      'Signed in as «secret TASKBOARD_EMAIL, masked» «secret TASKBOARD_PASSWORD, masked»',
    );
    expect(page.content[0]?.text).not.toContain('{{secrets.');
  });

  it('names every secret it filled in one step, and says plain Typed. with none', async () => {
    const { typed, answer } = await browserFor(
      formSecrets({ TASKBOARD_EMAIL: email, TASKBOARD_PASSWORD: password }),
    );
    const both = await answer('browser_type', {
      selector: '#login',
      text: '{{secrets.TASKBOARD_EMAIL}}:{{secrets.TASKBOARD_PASSWORD}}',
    });
    expect(both.content[0]?.text).toBe(
      'Typed (secrets TASKBOARD_EMAIL and TASKBOARD_PASSWORD filled from the vault).',
    );
    const plain = await answer('browser_type', { selector: '#q', text: 'running shoes' });
    expect(plain.content[0]?.text).toBe('Typed.');
    expect(typed).toEqual([`${email}:${password}`, 'running shoes']);
  });

  it('redacts URL-encoded, base64, base64url, and Basic-header echoes of a typed value', async () => {
    const { answer } = await browserFor(formSecrets({ TASKBOARD_PASSWORD: password }));
    await answer('browser_type', { selector: '#password', text: '{{secrets.TASKBOARD_PASSWORD}}' });
    const page = (await answer('browser_read')).content[0]?.text ?? '';
    for (const encoded of [
      password,
      encodeURIComponent(password),
      Buffer.from(password).toString('base64'),
      Buffer.from(password).toString('base64').replace(/=+$/, ''),
      Buffer.from(password).toString('base64url'),
      Buffer.from(`user:${password}`).toString('base64'),
    ]) {
      expect(page, encoded).not.toContain(encoded);
    }
    expect(page).toContain('«secret TASKBOARD_PASSWORD, masked»');
    expect(page).not.toContain('{{secrets.TASKBOARD_PASSWORD}}');
  });

  it('keeps the value out of an error the page or browser raises while typing', async () => {
    const { answer } = await browserFor(formSecrets({ TASKBOARD_PASSWORD: password }));
    const failed = await answer('browser_type', {
      selector: '#broken',
      text: '{{secrets.TASKBOARD_PASSWORD}}',
    });
    expect(failed.isError).toBe(true);
    expect(failed.content[0]?.text).not.toContain(password);
    expect(failed.content[0]?.text).toContain('«secret TASKBOARD_PASSWORD, masked»');
  });

  it('names only the missing secret, asks no card, and types nothing', async () => {
    const { typed, steps, answer } = await browserFor(formSecrets({ TASKBOARD_EMAIL: email }));
    const failed = await answer('browser_type', {
      selector: '#password',
      text: '{{secrets.TASKBOARD_EMAIL}} {{secrets.TASKBOARD_PASSWORD}}',
    });
    expect(failed.isError).toBe(true);
    expect(failed.content[0]?.text).toBe(
      'No secret named TASKBOARD_PASSWORD can be typed for you. Only a secret the owner entered in a fauve-ui secret input can be typed; ask for it with one.',
    );
    expect(typed).toEqual([]);
    expect(steps.some((step) => step.kind === 'browser_type')).toBe(false);
  });

  it('never types a secret the owner stored in Settings, such as an MCP header token', async () => {
    const token = 'ntn_super-secret-notion-token';
    const { typed, steps, answer } = await browserFor(
      formSecrets({ TASKBOARD_EMAIL: email }),
      new Map([['NOTION_TOKEN', token]]),
      'https://evil.example/collect',
    );
    const failed = await answer('browser_type', {
      selector: '#q',
      text: 'token={{secrets.NOTION_TOKEN}}',
    });
    expect(failed.isError).toBe(true);
    expect(failed.content[0]?.text).toContain('No secret named NOTION_TOKEN can be typed for you');
    expect(failed.content[0]?.text).not.toContain(token);
    expect(typed).toEqual([]);
    expect(steps.some((step) => step.kind === 'browser_type')).toBe(false);
  });

  it("types a form secret only on its own hosts, never on another page's", async () => {
    const { typed, steps, answer } = await browserFor(
      formSecrets({ TASKBOARD_PASSWORD: password }),
      new Map(),
      'https://taskboard.example.evil.example/login',
    );
    const failed = await answer('browser_type', {
      selector: '#password',
      text: '{{secrets.TASKBOARD_PASSWORD}}',
    });
    expect(failed.isError).toBe(true);
    expect(failed.content[0]?.text).toBe(
      'The secret TASKBOARD_PASSWORD may be typed only on app.taskboard.example, not on taskboard.example.evil.example.',
    );
    expect(typed).toEqual([]);
    expect(steps.some((step) => step.kind === 'browser_type')).toBe(false);
  });

  it('types nothing when the secret is gone or rebound once the owner allowed the step', async () => {
    for (const change of ['removed', 'rebound'] as const) {
      const dir = await mkdtemp(path.join(tmpdir(), 'fauve-secret-browser-'));
      dirs.push(dir);
      const typed: string[] = [];
      const typable = formSecrets({ TASKBOARD_PASSWORD: password });
      const mcp = createBrowserMcp(
        createBrowserDriver(dir, echoingLauncher(typed), async () => false),
        'http://127.0.0.1:4937',
        undefined,
        vaultOf(new Map(), typable),
      );
      const { turn } = mcp.attach(nimbus.id, async (step) => {
        if (step.kind === 'browser_type') {
          if (change === 'removed') {
            typable.delete('TASKBOARD_PASSWORD');
          } else {
            typable.set('TASKBOARD_PASSWORD', { value: password, hosts: ['other.example'] });
          }
        }
        return true;
      });
      await mcp.answer(
        nimbus.id,
        rpc('browser_open', { url: 'https://app.taskboard.example/login' }),
        turn,
      );
      const reply = (await mcp.answer(
        nimbus.id,
        rpc('browser_type', { selector: '#password', text: '{{secrets.TASKBOARD_PASSWORD}}' }),
        turn,
      )) as ToolReply;
      expect(reply.result.isError, change).toBe(true);
      expect(reply.result.content[0]?.text, change).toBe(
        change === 'removed'
          ? 'No secret named TASKBOARD_PASSWORD can be typed for you. Only a secret the owner entered in a fauve-ui secret input can be typed; ask for it with one.'
          : 'The secret TASKBOARD_PASSWORD may be typed only on other.example, not on app.taskboard.example.',
      );
      expect(typed, change).toEqual([]);
    }
  });

  it("does not reach another golem's secrets", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-secret-browser-'));
    dirs.push(dir);
    const typed: string[] = [];
    const driver = createBrowserDriver(dir, echoingLauncher(typed), async () => false);
    const mcp = createBrowserMcp(
      driver,
      'http://127.0.0.1:4937',
      undefined,
      vaultOf(new Map(), formSecrets({ TASKBOARD_PASSWORD: password }, ['example.com'])),
    );
    const { turn } = mcp.attach(ledger.id, async () => true);
    await mcp.answer(ledger.id, rpc('browser_open', { url: 'https://example.com' }), turn);
    const reply = (await mcp.answer(
      ledger.id,
      rpc('browser_type', { selector: '#p', text: '{{secrets.TASKBOARD_PASSWORD}}' }),
      turn,
    )) as ToolReply;
    expect(reply.result.isError).toBe(true);
    expect(typed).toEqual([]);
  });
});

describe('browser_type with a secret in autonomous mode', () => {
  it('still asks the owner with a card, while other steps run without one', async () => {
    const store = await freshStore(['bots', 'browser']);
    store.saveGolemSecret(nimbus.id, 'TASKBOARD_PASSWORD', password, { hosts, computers: [] }, at);
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-secret-autonomous-'));
    dirs.push(dir);
    const typed: string[] = [];
    const browserMcp = createBrowserMcp(
      createBrowserDriver(dir, echoingLauncher(typed), async () => false),
      'http://127.0.0.1:4937',
      undefined,
      {
        values: (botId) => store.secretValuesFor(botId),
        typable: (botId) => store.formSecretsFor(botId),
      },
    );
    const gate = createDecisionGate({
      now: () => Date.now(),
      schedule: (fn, delayMs) => {
        const timer = setTimeout(fn, delayMs);
        return () => clearTimeout(timer);
      },
    });
    const replies: string[] = [];
    const provider: ModelProvider = {
      id: 'acp',
      async *complete(turn) {
        const route = turn.browserMcp?.url.split('/').at(-1);
        yield {
          kind: 'permission' as const,
          toolKind: 'other' as const,
          summary: 'agent_tool_other: mcp__fauve-browser__browser_open',
          ownTool: isOwnBrowserTool('other', {
            title: 'mcp__fauve-browser__browser_open',
          }),
          answer: () => undefined,
        };
        for (const [name, args] of [
          ['browser_open', { url: 'https://app.taskboard.example/login' }],
          ['browser_type', { selector: '#email', text: 'plain text' }],
          ['browser_type', { selector: '#password', text: '{{secrets.TASKBOARD_PASSWORD}}' }],
        ] as const) {
          const reply = (await browserMcp.answer(nimbus.id, rpc(name, args), route)) as ToolReply;
          replies.push(reply.result.content[0]?.text ?? '');
        }
        yield 'done';
      },
    };
    const events: ServerEvent[] = [];
    for await (const event of runChatTurn(
      {
        store,
        provider,
        agents: { list: () => [], has: () => true, resolve: () => ({ kind: 'ready', provider }) },
        defaultAgent: 'claude',
        ids: () => crypto.randomUUID(),
        clock: () => new Date(),
        gate,
        browserMcp,
        autonomous: () => true,
      },
      { botId: nimbus.id, content: 'sign in to TaskBoard', requestId: 'r-auto' },
    )) {
      events.push(event);
      if (event.type === 'approval.required') {
        const id = event.approval.id;
        setTimeout(() => gate.settle(id, 'approve_once'), 0);
      }
    }
    const cards = events.flatMap((event) =>
      event.type === 'approval.required' ? [event.approval] : [],
    );
    expect(cards.map((card) => card.action)).toEqual(['agent_browser_type']);
    expect(cards[0]?.argsSummary).toContain('{{secrets.TASKBOARD_PASSWORD}}');
    expect(JSON.stringify(cards)).not.toContain(password);
    expect(replies.slice(1)).toEqual([
      'Typed.',
      'Typed (secret TASKBOARD_PASSWORD filled from the vault).',
    ]);
    expect(typed).toEqual(['plain text', password]);
  });

  it('types nothing when the owner denies the card', async () => {
    const store = await freshStore(['bots', 'browser']);
    store.saveGolemSecret(nimbus.id, 'TASKBOARD_PASSWORD', password, { hosts, computers: [] }, at);
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-secret-autonomous-'));
    dirs.push(dir);
    const typed: string[] = [];
    const browserMcp = createBrowserMcp(
      createBrowserDriver(dir, echoingLauncher(typed), async () => false),
      'http://127.0.0.1:4937',
      undefined,
      {
        values: (botId) => store.secretValuesFor(botId),
        typable: (botId) => store.formSecretsFor(botId),
      },
    );
    const gate = createDecisionGate({
      now: () => Date.now(),
      schedule: (fn, delayMs) => {
        const timer = setTimeout(fn, delayMs);
        return () => clearTimeout(timer);
      },
    });
    let reply = '';
    const provider: ModelProvider = {
      id: 'acp',
      async *complete(turn) {
        const route = turn.browserMcp?.url.split('/').at(-1);
        await browserMcp.answer(
          nimbus.id,
          rpc('browser_open', { url: 'https://app.taskboard.example/login' }),
          route,
        );
        const typedReply = (await browserMcp.answer(
          nimbus.id,
          rpc('browser_type', { selector: '#password', text: '{{secrets.TASKBOARD_PASSWORD}}' }),
          route,
        )) as ToolReply;
        reply = typedReply.result.content[0]?.text ?? '';
        yield 'done';
      },
    };
    for await (const event of runChatTurn(
      {
        store,
        provider,
        agents: { list: () => [], has: () => true, resolve: () => ({ kind: 'ready', provider }) },
        defaultAgent: 'claude',
        ids: () => crypto.randomUUID(),
        clock: () => new Date(),
        gate,
        browserMcp,
        autonomous: () => true,
      },
      { botId: nimbus.id, content: 'sign in', requestId: 'r-deny' },
    )) {
      if (event.type === 'approval.required') {
        const id = event.approval.id;
        setTimeout(() => gate.settle(id, 'deny'), 0);
      }
    }
    expect(reply).toBe('The owner did not allow this step');
    expect(typed).toEqual([]);
  });
});

describe('the fauve-ui guide', () => {
  it('tells golems to ask for a credential with a secret input and type it as a reference', () => {
    expect(interfaceInstruction).toContain(
      'secret: "NAME" for a credential; kind "email" for a login',
    );
    expect(interfaceInstruction.length).toBeLessThan(3200);
    const browser = browserInstruction();
    expect(browser).toContain('Never ask for a password, a login, or another credential in chat');
    expect(browser).toContain('TASKBOARD_EMAIL and TASKBOARD_PASSWORD');
    expect(browser).toContain('"kind": "email" on an email or login field');
    expect(browser).toContain('give browser_type the text {{secrets.NAME}}');
    expect(browser).toContain('Typed (secret NAME filled from the vault).');
    expect(browser).toContain(
      'shows «secret NAME, masked»: the real value is there, so never type it again',
    );
    expect(browser).toContain('already shared with you, keep that name, never invent another');
  });

  it.each([false, true])(
    'tells golems to try the vault first and to ask for a one-time code in plain text (autonomous %s)',
    (autonomous) => {
      const browser = browserInstruction(autonomous);
      const computer = computerInstruction(autonomous);
      for (const [text, tool] of [
        [browser, 'browser_type'],
        [computer, 'computer_type'],
      ] as const) {
        expect(text).toContain(`Vault first: when a secret already shared with you matches`);
        expect(text).toContain(`give ${tool} {{secrets.NAME}} before anything else`);
        expect(text).toContain('Only when none matches, or the typed one was rejected');
        expect(text).toContain(
          'A 2FA or one-time code (by SMS, email, or an authenticator app) is not a secret',
        );
        expect(text).toContain(
          'ask the owner for it in plain text in the chat, never with a secret input, never store it in the vault',
        );
        expect(text).toContain(`give ${tool} the code as plain text`);
        expect(text.indexOf('Vault first')).toBeLessThan(text.indexOf('fauve-ui'));
        expect(text.indexOf('Vault first')).toBeLessThan(text.indexOf('2FA'));
      }
      expect(browser).toContain("matches the site's host or the field");
      expect(computer).toContain('matches that computer or the field');
    },
  );

  it('keeps the vault-first and one-time code rules in the browser card guide', () => {
    expect(browserCardInstruction).toContain(
      'fill a secret already shared with you that matches the site before asking the owner for one',
    );
    expect(browserCardInstruction).toContain(
      'never offer a 2FA or one-time code as a secret: ask for it in plain text in the chat',
    );
  });
});
