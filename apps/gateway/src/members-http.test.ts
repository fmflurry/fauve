import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  doctorGolemId,
  ownerMemberId,
  type ComputerRegistration,
  type Member,
} from '@fauve/shared';
import { createComputerHub, type ComputerHub } from './computers.js';
import { EchoModelProvider, type ModelProvider } from './echo-provider.js';
import { createGatewayServer } from './server.js';
import { openBotStore, type BotStore } from './store.js';

const gatewayToken = 'g'.repeat(40);
const sharedGolem = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';
const ownerGolem = '11111111-2222-4333-8444-555555555555';
const createdAt = '2026-11-23T10:00:00.000Z';

let cleanup: (() => Promise<void>) | undefined;

afterEach(async () => {
  await cleanup?.();
  cleanup = undefined;
});

function ids(): () => string {
  let index = 0;
  return () => {
    index += 1;
    return `00000000-0000-4000-9000-${index.toString(16).padStart(12, '0')}`;
  };
}

async function start(provider: ModelProvider = new EchoModelProvider()): Promise<{
  baseUrl: string;
  store: BotStore;
  logs: string[];
  computers: ComputerHub;
  dir: string;
}> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-members-http-'));
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  store.createBot({ id: sharedGolem, name: 'Nimbus', createdAt });
  store.createBot({ id: ownerGolem, name: 'Ledger', createdAt });
  const logs: string[] = [];
  const computers = createComputerHub();
  const server = createGatewayServer({
    computers,
    store,
    provider,
    corsOrigin: 'http://localhost:4200',
    ids: ids(),
    clock: () => new Date(createdAt),
    now: () => new Date(createdAt),
    rateLimitMax: 500,
    rateLimitWindowMs: 10_000,
    bodyLimitBytes: 64 * 1024,
    sandboxRoot: path.join(dir, 'sandbox'),
    workspaceRoot: path.join(dir, 'workspace'),
    sharedRoot: path.join(dir, 'shared'),
    attachmentsRoot: path.join(dir, 'attachments'),
    screenshotsRoot: path.join(dir, 'screenshots'),
    token: gatewayToken,
    peerAddress: () => '100.64.0.7',
    log: (line) => logs.push(line),
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('gateway test server did not bind a port');
  }
  cleanup = async () => {
    await new Promise<void>((resolve, reject) => {
      (server as Server).closeAllConnections();
      server.close((error) => (error ? reject(error) : resolve()));
    });
    store.close();
    await rm(dir, { recursive: true, force: true });
  };
  return { baseUrl: `http://127.0.0.1:${address.port}`, store, logs, computers, dir };
}

function call(
  baseUrl: string,
  token: string,
  method: string,
  route: string,
  body?: unknown,
): Promise<Response> {
  return fetch(`${baseUrl}${route}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function addMember(baseUrl: string): Promise<{ member: Member; token: string }> {
  const created = await call(baseUrl, gatewayToken, 'POST', '/v1/members', { name: 'Ana' });
  expect(created.status).toBe(201);
  const member = (await created.json()) as Member;
  const pairing = await call(baseUrl, gatewayToken, 'POST', `/v1/members/${member.id}/pairing`, {
    name: 'Ana phone',
    platform: 'ios',
  });
  expect(pairing.status).toBe(201);
  const { code } = (await pairing.json()) as { code: string };
  const redeemed = await fetch(`${baseUrl}/v1/pairing/redeem`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code }),
  });
  expect(redeemed.status).toBe(201);
  const { token } = (await redeemed.json()) as { token: string };
  return { member, token };
}

async function grant(baseUrl: string, memberId: string, patch: Record<string, unknown>) {
  return call(baseUrl, gatewayToken, 'PATCH', `/v1/members/${memberId}`, patch);
}

describe('members over HTTP', () => {
  it('pairs a member device that can do nothing until the owner grants it', async () => {
    const { baseUrl } = await start();
    const { member, token } = await addMember(baseUrl);
    const saved = await call(baseUrl, gatewayToken, 'PATCH', '/v1/settings', {
      preferredName: 'Sam',
    });
    expect(await saved.json()).toMatchObject({ preferredName: 'Sam' });
    expect(await (await call(baseUrl, token, 'GET', '/v1/settings')).json()).not.toHaveProperty(
      'preferredName',
    );
    const me = await call(baseUrl, token, 'GET', '/v1/me');
    expect(await me.json()).toMatchObject({
      member: { id: member.id, name: 'Ana', owner: false },
      hostDevice: false,
      permissions: [],
    });
    expect(await (await call(baseUrl, token, 'GET', '/v1/bots')).json()).toEqual({ bots: [] });
    expect((await call(baseUrl, token, 'GET', `/v1/bots/${sharedGolem}`)).status).toBe(404);
    expect((await call(baseUrl, token, 'GET', '/v1/members')).status).toBe(403);
    expect((await call(baseUrl, token, 'PATCH', '/v1/settings', { name: 'Mine' })).status).toBe(
      403,
    );
    expect((await call(baseUrl, token, 'POST', '/v1/pairing', {})).status).toBe(403);
    expect((await call(baseUrl, token, 'GET', '/v1/shared')).status).toBe(403);
  });

  it("keeps the owner's companion out of a member's sight and hands", async () => {
    const { baseUrl } = await start();
    const { token } = await addMember(baseUrl);
    const body = {
      name: 'Moss',
      appearance: {
        shape: 'round',
        color: '#b08a72',
        moss: '#6f9e3a',
        eyes: '#ff9a3c',
        sprout: 'leaf',
      },
      manner: 'Warm',
    };
    const presets = '/v1/companion/presets';
    expect((await call(baseUrl, token, 'GET', '/v1/companion/results')).status).toBe(403);
    expect((await call(baseUrl, token, 'PUT', '/v1/companion/results/read')).status).toBe(403);
    expect((await call(baseUrl, token, 'PUT', '/v1/companion/results/one/read')).status).toBe(403);
    expect((await call(baseUrl, token, 'GET', presets)).status).toBe(403);
    expect((await call(baseUrl, token, 'POST', presets, { ...body, label: 'Spring' })).status).toBe(
      403,
    );
    expect((await call(baseUrl, token, 'DELETE', presets + '/' + crypto.randomUUID())).status).toBe(
      403,
    );
    expect((await call(baseUrl, token, 'POST', '/v1/companion', body)).status).toBe(403);
    expect((await call(baseUrl, gatewayToken, 'POST', '/v1/companion', body)).status).toBe(200);
    expect(await (await call(baseUrl, token, 'GET', '/v1/settings')).json()).toMatchObject({
      companionId: null,
      companionManner: null,
    });
  });

  it("never lets a member sign the host's Claude Code in, even with every permission", async () => {
    const { baseUrl } = await start();
    const { member, token } = await addMember(baseUrl);
    const granted = await grant(baseUrl, member.id, {
      permissions: ['golems.chat', 'golems.configure', 'agents.manage', 'computers.control'],
      acknowledgeHostAccess: true,
    });
    expect(granted.status).toBe(200);
    expect((await call(baseUrl, token, 'POST', '/v1/agents/claude/login', {})).status).toBe(403);
    expect(
      (await call(baseUrl, token, 'POST', '/v1/agents/claude/login/code', { code: 'abcdefgh' }))
        .status,
    ).toBe(403);
    expect((await call(baseUrl, token, 'DELETE', '/v1/agents/claude/login')).status).toBe(403);
  });

  it('asks the owner to confirm a grant that hands over the host, then shares one golem only', async () => {
    const { baseUrl, logs } = await start();
    const { member, token } = await addMember(baseUrl);
    const unconfirmed = await grant(baseUrl, member.id, {
      permissions: ['golems.chat'],
      golemIds: [sharedGolem],
    });
    expect(unconfirmed.status).toBe(409);
    expect((await call(baseUrl, token, 'GET', `/v1/bots/${sharedGolem}`)).status).toBe(404);
    const confirmed = await grant(baseUrl, member.id, {
      permissions: ['golems.chat'],
      golemIds: [sharedGolem],
      acknowledgeHostAccess: true,
    });
    expect(confirmed.status).toBe(200);
    const listed = (await (await call(baseUrl, token, 'GET', '/v1/bots')).json()) as {
      bots: { id: string }[];
    };
    expect(listed.bots.map((bot) => bot.id)).toEqual([sharedGolem]);
    expect((await call(baseUrl, token, 'GET', `/v1/bots/${sharedGolem}/messages`)).status).toBe(
      200,
    );
    expect((await call(baseUrl, token, 'GET', `/v1/bots/${ownerGolem}/messages`)).status).toBe(404);
    const memoryOf = async (caller: string, golem: string): Promise<unknown> =>
      (await call(baseUrl, caller, 'GET', `/v1/bots/${golem}/memory`)).json();
    expect(await memoryOf(token, sharedGolem)).toMatchObject({ readsSharedMemory: false });
    expect(await memoryOf(gatewayToken, ownerGolem)).toMatchObject({ readsSharedMemory: true });
    expect((await call(baseUrl, token, 'GET', '/v1/shared/memory')).status).toBe(403);
    expect(
      (await call(baseUrl, token, 'PATCH', `/v1/bots/${sharedGolem}`, { name: 'X' })).status,
    ).toBe(403);
    expect(logs.some((line) => line.startsWith(`members: updated ${member.id}`))).toBe(true);
  });

  it('refuses to share Docteur Golem or a golem that does not exist', async () => {
    const { baseUrl, store } = await start();
    store.createBot({ id: doctorGolemId, name: 'Docteur Golem', createdAt });
    const { member } = await addMember(baseUrl);
    expect((await grant(baseUrl, member.id, { golemIds: [doctorGolemId] })).status).toBe(400);
    expect(
      (await grant(baseUrl, member.id, { golemIds: ['22222222-2222-4222-8222-222222222222'] }))
        .status,
    ).toBe(400);
  });

  it('shuts a disabled member out at once and lets it back in when enabled', async () => {
    const { baseUrl } = await start();
    const { member, token } = await addMember(baseUrl);
    expect((await grant(baseUrl, member.id, { disabled: true })).status).toBe(200);
    expect((await call(baseUrl, token, 'GET', '/v1/me')).status).toBe(401);
    expect((await grant(baseUrl, member.id, { disabled: false })).status).toBe(200);
    expect((await call(baseUrl, token, 'GET', '/v1/me')).status).toBe(200);
  });

  it('revokes every device of a deleted member', async () => {
    const { baseUrl, store } = await start();
    const { member, token } = await addMember(baseUrl);
    const removed = await call(baseUrl, gatewayToken, 'DELETE', `/v1/members/${member.id}`);
    expect(removed.status).toBe(204);
    expect((await call(baseUrl, token, 'GET', '/v1/me')).status).toBe(401);
    expect(store.getMember(member.id)).toBeNull();
  });

  it('never changes the owner, and pairs a member device only from the host', async () => {
    const { baseUrl } = await start();
    expect((await grant(baseUrl, ownerMemberId, { permissions: [] })).status).toBe(403);
    expect(
      (await call(baseUrl, gatewayToken, 'DELETE', `/v1/members/${ownerMemberId}`)).status,
    ).toBe(403);
    const { member, token } = await addMember(baseUrl);
    await grant(baseUrl, member.id, {
      permissions: ['golems.chat', 'golems.configure', 'computers.control', 'agents.manage'],
      golemIds: [sharedGolem],
      acknowledgeHostAccess: true,
    });
    const pairing = await call(baseUrl, token, 'POST', `/v1/members/${member.id}/pairing`, {
      name: 'Second',
      platform: 'darwin',
    });
    expect(pairing.status).toBe(403);
  });

  it('streams a member only the changes of its shared golems', async () => {
    const { baseUrl, store } = await start();
    const { member, token } = await addMember(baseUrl);
    await grant(baseUrl, member.id, {
      permissions: ['golems.chat'],
      golemIds: [sharedGolem],
      acknowledgeHostAccess: true,
    });
    const stream = await call(baseUrl, token, 'GET', '/v1/events');
    const reader = stream.body?.getReader();
    if (reader === undefined) {
      throw new Error('missing stream');
    }
    await reader.read();
    store.updateBot(ownerGolem, { name: 'Ledger 2' });
    store.updateBot(sharedGolem, { name: 'Nimbus 2' });
    const decoder = new TextDecoder();
    let text = '';
    while (!text.includes('bot.changed')) {
      const chunk = await reader.read();
      if (chunk.done) {
        break;
      }
      text += decoder.decode(chunk.value);
    }
    await reader.cancel();
    expect(text).toContain(sharedGolem);
    expect(text).not.toContain(ownerGolem);
  });

  it('tells a member only when its shared golems start or stop working', async () => {
    let open = (): void => undefined;
    let gate = Promise.resolve();
    const nextGate = (): void => {
      gate = new Promise<void>((resolve) => {
        open = resolve;
      });
    };
    const provider: ModelProvider = {
      id: 'openai-compatible',
      async *complete() {
        await gate;
        yield 'done';
      },
    };
    const { baseUrl } = await start(provider);
    const { member, token } = await addMember(baseUrl);
    await grant(baseUrl, member.id, {
      permissions: ['golems.chat'],
      golemIds: [sharedGolem],
      acknowledgeHostAccess: true,
    });
    const say = async (golem: string, requestId: string): Promise<Response> =>
      call(baseUrl, gatewayToken, 'POST', `/v1/bots/${golem}/messages`, {
        content: 'go',
        requestId,
      });

    nextGate();
    const ownerTurn = await say(ownerGolem, 'req-owner-1');
    expect(ownerTurn.status).toBe(200);
    const stream = await call(baseUrl, token, 'GET', '/v1/events');
    const reader = stream.body?.getReader();
    if (reader === undefined) {
      throw new Error('missing stream');
    }
    const decoder = new TextDecoder();
    let text = '';
    const readUntil = async (needle: string, times = 1): Promise<void> => {
      while (text.split(needle).length - 1 < times) {
        const chunk = await reader.read();
        if (chunk.done) {
          throw new Error(`the stream ended before ${needle}`);
        }
        text += decoder.decode(chunk.value, { stream: true });
      }
    };
    await readUntil(': open');
    const sharedTurn = await say(sharedGolem, 'req-shared-1');
    expect(sharedTurn.status).toBe(200);
    const sharedStarts = `"botId":"${sharedGolem}","working":true`;
    const sharedStops = `"botId":"${sharedGolem}","working":false`;
    await readUntil(sharedStarts);
    open();
    await Promise.all([ownerTurn.text(), sharedTurn.text()]);
    await readUntil(sharedStops);

    nextGate();
    const ownerAgain = await say(ownerGolem, 'req-owner-2');
    const sharedAgain = await say(sharedGolem, 'req-shared-2');
    await readUntil(sharedStarts, 2);
    open();
    await Promise.all([ownerAgain.text(), sharedAgain.text()]);
    await readUntil(sharedStops, 2);
    await reader.cancel();

    expect(text).not.toContain(ownerGolem);
  });

  it("shows and drives only the member's own computers, never the server's", async () => {
    const { baseUrl, store, computers } = await start();
    const { member, token } = await addMember(baseUrl);
    const memberDevice = store.getMember(member.id)?.devices[0]?.id ?? '';
    const ownComputer = '33333333-3333-4333-8333-333333333333';
    const serverComputer = '44444444-4444-4444-8444-444444444444';
    const registration: ComputerRegistration = {
      name: 'Ana Mac',
      platform: 'darwin',
      supported: true,
      enabled: true,
      permissions: { screenRecording: true, accessibility: true },
      screen: { width: 1280, height: 800 },
    };
    computers.register(ownComputer, memberDevice, false, registration);
    computers.register(serverComputer, '00000000-0000-4000-8000-000000000001', true, {
      ...registration,
      name: 'Mac mini (server)',
    });
    await grant(baseUrl, member.id, { permissions: ['computers.control'] });
    const listed = (await (await call(baseUrl, token, 'GET', '/v1/computers')).json()) as {
      computers: { id: string }[];
    };
    expect(listed.computers.map((computer) => computer.id)).toEqual([ownComputer]);
    expect(
      (await call(baseUrl, token, 'POST', `/v1/computers/${serverComputer}/live`, {})).status,
    ).toBe(403);
    const action = { action: { kind: 'screenshot' } };
    expect(
      (await call(baseUrl, token, 'POST', `/v1/computers/${serverComputer}/actions`, action))
        .status,
    ).toBe(404);
    const owner = (await (await call(baseUrl, gatewayToken, 'GET', '/v1/computers')).json()) as {
      computers: { id: string }[];
    };
    expect(owner.computers).toHaveLength(2);
  });

  it.each([
    'board_coder',
    'agent_tool_coder_execute',
    'plugin_proposal',
    'agenda_invite',
    'agent_browser_reclaim',
    'bot_update',
    'shared_write',
    'skill_save',
    'skill_enable',
  ])('keeps %s approvals owner-only after a golem is shared', async (action) => {
    const { baseUrl, store } = await start();
    const { member, token } = await addMember(baseUrl);
    const id = '55555555-5555-4555-8555-555555555555';
    store.insertApproval({
      id,
      botId: sharedGolem,
      action,
      riskLevel: 'high',
      argsSummary: 'Private project folder',
      status: 'pending',
      createdAt,
      expiresAt: '2099-01-01T00:00:00.000Z',
      decidedAt: null,
    });
    await grant(baseUrl, member.id, {
      permissions: ['golems.chat'],
      golemIds: [sharedGolem],
      acknowledgeHostAccess: true,
    });
    const route = '/v1/approvals/' + id;
    const decide = { decision: 'approve_once' };
    const list = async () => (await call(baseUrl, token, 'GET', '/v1/approvals')).json();
    expect(await list()).toEqual({ approvals: [] });
    expect((await call(baseUrl, token, 'GET', route + '/audit')).status).toBe(404);
    expect((await call(baseUrl, token, 'POST', route, decide)).status).toBe(404);
    expect(store.getApproval(id)?.status).toBe('pending');
    expect((await call(baseUrl, gatewayToken, 'POST', route, decide)).status).toBe(200);
    expect((await call(baseUrl, gatewayToken, 'GET', route + '/audit')).status).toBe(200);
    expect(await list()).toEqual({ approvals: [] });
    expect((await call(baseUrl, token, 'GET', route + '/audit')).status).toBe(404);
  });

  it('hides owner-only approval.changed events and recap entries from shared members, and restricts always_allow', async () => {
    const { baseUrl, store } = await start();
    const { member, token } = await addMember(baseUrl);
    await grant(baseUrl, member.id, {
      permissions: ['golems.chat'],
      golemIds: [sharedGolem],
      acknowledgeHostAccess: true,
    });
    const controller = new AbortController();
    const response = await fetch(`${baseUrl}/v1/events`, {
      headers: { authorization: `Bearer ${token}` },
      signal: controller.signal,
    });
    const reader = response.body?.getReader();
    if (!reader) throw new Error('missing stream');
    const decoder = new TextDecoder();
    const chunks: string[] = [];
    const pump = (async () => {
      try {
        for (;;) {
          const chunk = await reader.read();
          if (chunk.done) break;
          chunks.push(decoder.decode(chunk.value, { stream: true }));
        }
      } catch {
        // Aborted
      }
    })();
    try {
      const secretId = '44444444-5555-4555-8555-555555555551';
      const coderId = '44444444-5555-4555-8555-555555555552';
      const sharedId = '44444444-5555-4555-8555-555555555553';
      store.insertApproval({
        id: secretId,
        botId: sharedGolem,
        action: 'bot_delete',
        riskLevel: 'high',
        argsSummary: 'Delete shared golem',
        status: 'pending',
        createdAt,
        expiresAt: '2099-01-01T00:00:00.000Z',
        decidedAt: null,
      });
      store.insertApproval({
        id: coderId,
        botId: sharedGolem,
        action: 'agent_tool_coder_execute_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        riskLevel: 'high',
        argsSummary: 'Run private coder command',
        status: 'pending',
        createdAt,
        expiresAt: '2099-01-01T00:00:00.000Z',
        decidedAt: null,
      });
      store.insertApproval({
        id: sharedId,
        botId: sharedGolem,
        action: 'write_file',
        riskLevel: 'low',
        argsSummary: 'notes.txt',
        status: 'pending',
        createdAt,
        expiresAt: '2099-01-01T00:00:00.000Z',
        decidedAt: null,
      });
      await expect.poll(() => chunks.join('')).toContain(sharedId);
      expect(chunks.join('')).not.toContain(secretId);
      expect(chunks.join('')).not.toContain(coderId);

      // Recap hides owner-only approvals on shared golems.
      const recapRes = await call(
        baseUrl,
        token,
        'GET',
        '/v1/recap?since=2020-01-01T00:00:00.000Z',
      );
      expect(recapRes.status).toBe(200);
      const recapBody = JSON.stringify(await recapRes.json());
      expect(recapBody).toContain(sharedId);
      expect(recapBody).not.toContain(secretId);
      expect(recapBody).not.toContain(coderId);

      // Chat-only member cannot create persistent always_allow rules.
      const alwaysDenied = await call(baseUrl, token, 'POST', `/v1/approvals/${sharedId}`, {
        decision: 'always_allow',
      });
      expect(alwaysDenied.status).toBe(403);
      expect(store.getApproval(sharedId)?.status).toBe('pending');
      const onceAllowed = await call(baseUrl, token, 'POST', `/v1/approvals/${sharedId}`, {
        decision: 'approve_once',
      });
      expect(onceAllowed.status).toBe(200);
      await expect.poll(() => chunks.join('')).toContain('"status":"approved"');
    } finally {
      controller.abort();
      await pump;
    }
  });

  it("hides another golem's approvals and screenshots from a member", async () => {
    const { baseUrl, store, dir } = await start();
    const { member, token } = await addMember(baseUrl);
    await grant(baseUrl, member.id, {
      permissions: ['golems.chat'],
      golemIds: [sharedGolem],
      acknowledgeHostAccess: true,
    });
    const approval = (id: string, botId: string) => ({
      id,
      botId,
      action: 'write_file' as const,
      riskLevel: 'low' as const,
      argsSummary: 'notes.txt',
      status: 'pending' as const,
      createdAt,
      expiresAt: '2099-01-01T00:00:00.000Z',
      decidedAt: null,
    });
    const ownerCard = '55555555-5555-4555-8555-555555555555';
    const sharedCard = '66666666-6666-4666-8666-666666666666';
    store.insertApproval(approval(ownerCard, ownerGolem));
    store.insertApproval(approval(sharedCard, sharedGolem));
    const listed = (await (await call(baseUrl, token, 'GET', '/v1/approvals')).json()) as {
      approvals: { id: string }[];
    };
    expect(listed.approvals.map((item) => item.id)).toEqual([sharedCard]);
    const decide = { decision: 'approve_once' };
    expect((await call(baseUrl, token, 'POST', `/v1/approvals/${ownerCard}`, decide)).status).toBe(
      404,
    );
    expect((await call(baseUrl, token, 'GET', `/v1/approvals/${ownerCard}/audit`)).status).toBe(
      404,
    );
    expect(store.getApproval(ownerCard)?.status).toBe('pending');

    const picture = (id: string, botId: string, screenshotId: string) =>
      store.appendMessage({
        id,
        botId,
        role: 'assistant',
        content: 'Here.',
        createdAt,
        sourceDeviceId: null,
        screenshotId,
      });
    const ownerShot = '77777777-7777-4777-8777-777777777777';
    const sharedShot = '88888888-8888-4888-8888-888888888888';
    picture('99999999-9999-4999-8999-999999999991', ownerGolem, ownerShot);
    picture('99999999-9999-4999-8999-999999999992', sharedGolem, sharedShot);
    await mkdir(path.join(dir, 'screenshots'), { recursive: true });
    for (const shot of [ownerShot, sharedShot]) {
      await writeFile(path.join(dir, 'screenshots', `${shot}.png`), 'png');
    }
    expect((await call(baseUrl, token, 'GET', `/v1/screenshots/${ownerShot}`)).status).toBe(404);
    expect((await call(baseUrl, token, 'GET', `/v1/screenshots/${sharedShot}`)).status).toBe(200);
    expect((await call(baseUrl, gatewayToken, 'GET', `/v1/screenshots/${ownerShot}`)).status).toBe(
      200,
    );
  });

  it("lets a member turn on only the golem's own lessons, never the owner's library", async () => {
    const { baseUrl, store } = await start();
    const { member, token } = await addMember(baseUrl);
    await grant(baseUrl, member.id, {
      permissions: ['golems.chat', 'golems.configure'],
      golemIds: [sharedGolem],
      acknowledgeHostAccess: true,
    });
    store.saveSkill({ name: 'bank-login', body: 'The owner bank password hint.', createdAt });
    expect(
      (await call(baseUrl, token, 'PUT', `/v1/bots/${sharedGolem}/skills/bank-login`)).status,
    ).toBe(404);
    const enabled = (await (
      await call(baseUrl, token, 'GET', `/v1/bots/${sharedGolem}/skills`)
    ).json()) as { skills: { name: string }[] };
    expect(enabled.skills.map((skill) => skill.name)).not.toContain('bank-login');
    expect(
      (await call(baseUrl, gatewayToken, 'PUT', `/v1/bots/${sharedGolem}/skills/bank-login`))
        .status,
    ).toBe(204);
  });

  it("keeps a deleted member's token out even on a trusted loopback", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-members-loopback-'));
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    const server = createGatewayServer({
      store,
      provider: new EchoModelProvider(),
      corsOrigin: 'http://localhost:4200',
      ids: ids(),
      clock: () => new Date(createdAt),
      rateLimitMax: 100,
      rateLimitWindowMs: 10_000,
      bodyLimitBytes: 64 * 1024,
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    if (address === null || typeof address === 'string') {
      throw new Error('no port');
    }
    cleanup = async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      store.close();
      await rm(dir, { recursive: true, force: true });
    };
    const baseUrl = `http://127.0.0.1:${address.port}`;
    const member = (await (
      await fetch(`${baseUrl}/v1/members`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Ana' }),
      })
    ).json()) as Member;
    const { code } = (await (
      await fetch(`${baseUrl}/v1/members/${member.id}/pairing`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Ana phone', platform: 'ios' }),
      })
    ).json()) as { code: string };
    const { token } = (await (
      await fetch(`${baseUrl}/v1/pairing/redeem`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code }),
      })
    ).json()) as { token: string };
    expect((await call(baseUrl, token, 'GET', '/v1/members')).status).toBe(403);
    await fetch(`${baseUrl}/v1/members/${member.id}`, { method: 'DELETE' });
    expect((await call(baseUrl, token, 'GET', '/v1/members')).status).toBe(401);
    expect((await call(baseUrl, 'host-loopback', 'GET', '/v1/members')).status).toBe(200);
  });
});

it('reserves goals and budgets for the owner and validates edits', async () => {
  const { baseUrl } = await start();
  const url = '/v1/bots/' + sharedGolem + '/autonomy';
  const { token, member } = await addMember(baseUrl);
  await grant(baseUrl, member.id, {
    permissions: ['golems.chat', 'golems.configure'],
    golemIds: [sharedGolem],
    acknowledgeHostAccess: true,
  });
  const edit = {
    kind: 'golem',
    policy: { dailyTokens: 5000, nightlyReview: true, deferredSkills: [] },
  };
  expect((await call(baseUrl, token, 'GET', url)).status).toBe(403);
  expect((await call(baseUrl, token, 'PATCH', url, edit)).status).toBe(403);
  expect(
    (
      await call(baseUrl, gatewayToken, 'PATCH', url, {
        ...edit,
        policy: { ...edit.policy, dailyTokens: -1 },
      })
    ).status,
  ).toBe(400);
  expect((await call(baseUrl, gatewayToken, 'PATCH', url, edit)).status).toBe(200);
  expect(await (await call(baseUrl, gatewayToken, 'GET', url)).json()).toMatchObject({
    policy: edit.policy,
  });
});
