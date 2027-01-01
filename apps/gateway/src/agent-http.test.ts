import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { consumeSseBuffer, type ServerEvent } from '@fauve/shared';
import { WarmAgents } from './warm-agents.js';
import { agentCatalog } from './agent-catalog.js';
import type { InstallDeps } from './agent-install.js';
import { samplePng } from './computer.js';
import { EchoModelProvider } from './echo-provider.js';
import type { AgentSignIns, SignInOutcome } from './agent-sign-in.js';
import type { ModelCatalog } from './model-catalog.js';
import { clearProviderUsageCache, defaultUsageDeps, readProviderUsage } from './provider-usage.js';
import { createGatewayServer, type GatewayHttpOptions } from './server.js';
import { openBotStore, type BotStore } from './store.js';

const fixture = fileURLToPath(new URL('../fixtures/fake-acp-agent.mjs', import.meta.url));

let cleanup: (() => Promise<void>) | undefined;
afterEach(async () => {
  await cleanup?.();
  cleanup = undefined;
});

async function start(
  env: NodeJS.ProcessEnv,
  extra: Partial<
    Pick<
      GatewayHttpOptions,
      'signIns' | 'models' | 'macAutomation' | 'appleAppsServer' | 'providerUsage'
    >
  > = {},
  warm?: WarmAgents,
  installDeps: InstallDeps = {},
): Promise<{ baseUrl: string; logs: string[]; store: BotStore }> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-agents-'));
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  const logs: string[] = [];
  const server: Server = createGatewayServer({
    autonomousOn: false,
    store,
    provider: new EchoModelProvider(),
    agents: agentCatalog(env, path.join(dir, 'acp'), warm, undefined, undefined, installDeps),
    log: (line) => logs.push(line),
    corsOrigin: '*',
    ids: () => crypto.randomUUID(),
    clock: () => new Date(),
    rateLimitMax: 100,
    rateLimitWindowMs: 10_000,
    bodyLimitBytes: 64 * 1024,
    ...extra,
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('no port');
  }
  cleanup = async () => {
    await new Promise((resolve) => server.close(resolve));
    store.close();
    await rm(dir, { recursive: true, force: true });
  };
  return { baseUrl: `http://127.0.0.1:${address.port}`, logs, store };
}

async function botWithAgent(baseUrl: string, agent: string): Promise<Response> {
  const created = await fetch(`${baseUrl}/v1/bots`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Coder' }),
  });
  const { id } = (await created.json()) as { id: string };
  return fetch(`${baseUrl}/v1/bots/${id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ agent }),
  });
}

async function chat(
  baseUrl: string,
  botId: string,
  content: string,
  requestId = 'req-1',
): Promise<ServerEvent[]> {
  const response = await fetch(`${baseUrl}/v1/bots/${botId}/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ content, requestId }),
  });
  return consumeSseBuffer(await response.text()).events;
}

const customEnv = (pathEnv: string): NodeJS.ProcessEnv => ({
  PATH: pathEnv,
  FAUVE_ACP_COMMAND: process.execPath,
  FAUVE_ACP_ARGS: JSON.stringify([fixture]),
});

describe('per-bot agents', () => {
  it('lists the catalog without commands', async () => {
    const { baseUrl } = await start(customEnv(''));
    const response = await fetch(`${baseUrl}/v1/agents`);
    expect(response.status).toBe(200);
    const body = (await response.json()) as { agents: { id: string; installed: boolean }[] };
    expect(body.agents.map((agent) => agent.id)).toEqual([
      'claude',
      'opencode',
      'codex',
      'antigravity',
      'vibe',
      'grok',
      'custom',
    ]);
    expect(body.agents.find((agent) => agent.id === 'claude')?.installed).toBe(false);
    expect(body.agents.find((agent) => agent.id === 'codex')?.installed).toBe(false);
    expect(body.agents.find((agent) => agent.id === 'custom')?.installed).toBe(true);
    expect(JSON.stringify(body)).not.toContain(fixture);
  });

  it('signs an agent in to an account on the host, and reads its models again', async () => {
    const go = { id: 'opencode-go', label: 'OpenCode Go', keyUrl: 'https://opencode.ai/go' };
    const keys: string[] = [];
    let signedIn = false;
    const signIns: AgentSignIns = {
      list: async (agent) =>
        agent === 'opencode' ? { kind: 'ok', signIns: [{ ...go, signedIn }] } : { kind: 'unknown' },
      signIn: async (agent, account, key): Promise<SignInOutcome> => {
        if (agent !== 'opencode' || account !== 'opencode-go') {
          return { kind: 'unknown' };
        }
        if (key === 'sk-rejected-1') {
          return { kind: 'failed', message: 'Invalid credential' };
        }
        keys.push(key);
        signedIn = true;
        return { kind: 'ok', signIns: [{ ...go, signedIn }] };
      },
    };
    const refreshes: boolean[] = [];
    const opencode: ModelCatalog = {
      list: async (refresh = false) => {
        refreshes.push(refresh);
        return null;
      },
      known: () => null,
      knownEfforts: () => null,
      failure: () => null,
    };
    const { baseUrl, logs } = await start(customEnv(''), { signIns, models: { opencode } });
    const listed = await fetch(`${baseUrl}/v1/agents/opencode/sign-ins`);
    expect(await listed.json()).toEqual({ signIns: [{ ...go, signedIn: false }] });
    const put = (key: unknown, account = 'opencode-go') =>
      fetch(`${baseUrl}/v1/agents/opencode/sign-ins/${account}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ key }),
      });
    const done = await put('sk-live-12345678');
    expect(done.status).toBe(200);
    expect(await done.json()).toEqual({ signIns: [{ ...go, signedIn: true }] });
    expect(keys).toEqual(['sk-live-12345678']);
    expect(refreshes).toEqual([true]);
    expect((await put('sk live 1234')).status).toBe(400);
    expect((await put('sk-live-12345678', 'anthropic')).status).toBe(404);
    expect((await fetch(`${baseUrl}/v1/agents/rogue/sign-ins`)).status).toBe(404);
    const rejected = await put('sk-rejected-1');
    expect(rejected.status).toBe(502);
    expect(await rejected.json()).toEqual({
      error: { code: 'agent_sign_in_failed', message: 'Invalid credential' },
    });
    expect(logs.join('\n')).not.toContain('sk-');
  });

  it('asks macOS for the Apple apps on a Mac host, and says why it cannot elsewhere', async () => {
    const access = { apps: [{ app: 'Calendar', access: 'granted' as const }] };
    const server = { name: 'apple-apps', command: '/usr/bin/node', args: ['/opt/mcp/index.js'] };
    const mac = await start(customEnv(''), {
      macAutomation: async () => access,
      appleAppsServer: () => ({ ...server, askEachTool: true }),
    });
    const connected = await fetch(`${mac.baseUrl}/v1/apple-apps`, { method: 'POST' });
    expect(connected.status).toBe(200);
    const shared = (await (await fetch(`${mac.baseUrl}/v1/mcp-servers`)).json()) as {
      servers: unknown[];
    };
    expect(shared.servers).toEqual([{ ...server, askEachTool: true }]);
    const before = (await (await fetch(`${mac.baseUrl}/v1/apple-apps`)).json()) as Record<
      string,
      unknown
    >;
    expect(before).toMatchObject({
      connected: true,
      macHost: true,
      hostDevice: true,
      access: null,
      lastCheckedAt: null,
    });
    const asked = await fetch(`${mac.baseUrl}/v1/apple-apps/access`, { method: 'POST' });
    expect(asked.status).toBe(200);
    expect(await asked.json()).toEqual(access);
    const after = (await (await fetch(`${mac.baseUrl}/v1/apple-apps`)).json()) as Record<
      string,
      unknown
    >;
    expect(after).toMatchObject({ connected: true, access });
    expect(typeof after['lastCheckedAt']).toBe('string');
    await cleanup?.();
    const linux = await start(customEnv(''));
    const refused = await fetch(`${linux.baseUrl}/v1/apple-apps/access`, { method: 'POST' });
    expect(refused.status).toBe(409);
    expect((await fetch(`${linux.baseUrl}/v1/apple-apps`, { method: 'POST' })).status).toBe(409);
    expect(((await refused.json()) as { error: { code: string } }).error.code).toBe('not_macos');
    const offline = (await (await fetch(`${linux.baseUrl}/v1/apple-apps`)).json()) as Record<
      string,
      unknown
    >;
    expect(offline).toMatchObject({ connected: false, macHost: false, hostDevice: true });
  });

  it('lists the version of each packaged agent, null when none can be read', async () => {
    const { baseUrl } = await start(customEnv(''));
    const response = await fetch(`${baseUrl}/v1/agents/versions`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      versions: [
        { id: 'claude', version: null, latest: null },
        { id: 'opencode', version: null, latest: null },
        { id: 'codex', version: null, latest: null },
        { id: 'antigravity', version: null, latest: null },
        { id: 'vibe', version: null, latest: null },
        { id: 'grok', version: null, latest: null },
      ],
    });
  });

  it('shows Grok in Providers immediately after installing it, even with cached usage', async () => {
    const bin = await mkdtemp(path.join(tmpdir(), 'fauve-install-'));
    try {
      const env = { PATH: bin, HOME: bin };
      await writeFile(path.join(bin, 'npm'), '#!/bin/sh\n', { mode: 0o755 });
      const { baseUrl } = await start(
        env,
        {
          providerUsage: (fresh) => readProviderUsage(fresh, defaultUsageDeps(env)),
        },
        undefined,
        {
          run: async () => {
            await writeFile(path.join(bin, 'grok'), '#!/bin/sh\n', { mode: 0o755 });
            return { ok: true };
          },
        },
      );
      const usage = baseUrl + '/v1/providers/usage';
      expect(await (await fetch(usage + '?refresh=1')).text()).not.toContain('"grok"');
      expect((await fetch(baseUrl + '/v1/agents/grok/install', { method: 'POST' })).status).toBe(
        200,
      );
      expect(await (await fetch(usage)).text()).toContain('"grok"');
    } finally {
      clearProviderUsageCache();
      await rm(bin, { recursive: true, force: true });
    }
  });

  it('refuses to install an agent with no install method, and names a missing installer', async () => {
    const { baseUrl, logs } = await start(customEnv(''), {}, undefined, {
      brewDirs: [],
      download: () => Promise.reject(new Error('offline')),
    });
    const response = await fetch(`${baseUrl}/v1/agents/custom/install`, { method: 'POST' });
    expect(response.status).toBe(404);
    const failed = await fetch(`${baseUrl}/v1/agents/claude/install`, { method: 'POST' });
    expect(failed.status).toBe(502);
    expect(await failed.json()).toEqual({
      error: {
        code: 'agent_installer_missing',
        message: 'npm is not on the host PATH. Install Node.js on the host, then try again.',
      },
    });
    const vibe = await fetch(`${baseUrl}/v1/agents/vibe/install`, { method: 'POST' });
    expect(vibe.status).toBe(502);
    expect(await vibe.json()).toEqual({
      error: {
        code: 'agent_installer_missing',
        message:
          'uv is not installed on the host and could not be installed (Astral installer: offline).' +
          ' Install uv on the host (brew install uv), then try again.',
      },
    });
    expect(logs).toContain('agent install failed: vibe (no uv)');
  });

  it('stores a catalog id, clears it with null, and rejects an unknown id', async () => {
    const { baseUrl } = await start(customEnv(''));
    const patched = await botWithAgent(baseUrl, 'claude');
    expect(patched.status).toBe(200);
    const bot = (await patched.json()) as { id: string; agent: string | null };
    expect(bot.agent).toBe('claude');
    const rejected = await fetch(`${baseUrl}/v1/bots/${bot.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ agent: 'rogue' }),
    });
    expect(rejected.status).toBe(400);
    const cleared = await fetch(`${baseUrl}/v1/bots/${bot.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ agent: null }),
    });
    expect(((await cleared.json()) as { agent: string | null }).agent).toBeNull();
  });

  it('runs a turn through the bot agent while health keeps the default model', async () => {
    const { baseUrl } = await start(customEnv(''));
    const bot = (await (await botWithAgent(baseUrl, 'custom')).json()) as { id: string };
    const events = await chat(baseUrl, bot.id, 'hello');
    const text = events.map((event) => (event.type === 'chat.delta' ? event.delta : '')).join('');
    expect(text).not.toContain('Echo:');
    expect(text.length).toBeGreaterThan(0);
    expect(events.at(-1)?.type).toBe('chat.done');
    const health = (await (await fetch(`${baseUrl}/health`)).json()) as { model: string };
    expect(health.model).toBe('Echo');
  });

  it('fails the turn with a fixed message when the agent is not installed', async () => {
    const { baseUrl, logs } = await start(customEnv(''));
    const bot = (await (await botWithAgent(baseUrl, 'claude')).json()) as { id: string };
    const events = await chat(baseUrl, bot.id, 'hello');
    expect(events.at(-1)).toEqual({
      type: 'chat.error',
      requestId: 'req-1',
      message: 'Claude Code is not installed on the host',
    });
    expect(logs.some((line) => line.includes('claude') && line.includes(bot.id))).toBe(true);
  });

  it('fails with a fixed message when the stored agent left the catalog', async () => {
    const { baseUrl, logs, store } = await start({ PATH: '' });
    const bot = store.createBot({
      id: crypto.randomUUID(),
      name: 'Coder',
      createdAt: new Date().toISOString(),
    });
    store.updateBot(bot.id, { agent: 'custom' });
    const events = await chat(baseUrl, bot.id, 'hello');
    expect(events.at(-1)).toEqual({
      type: 'chat.error',
      requestId: 'req-1',
      message: "This agent's provider is not available on the host",
    });
    expect(logs.some((line) => line.includes('custom') && line.includes('unknown'))).toBe(true);
  });

  it('drops always-allow agent rules when the agent changes', async () => {
    const { baseUrl, store } = await start(customEnv(''));
    const bot = (await (await botWithAgent(baseUrl, 'claude')).json()) as { id: string };
    const rule = { botId: bot.id, createdAt: new Date().toISOString() };
    store.insertAllowRule({ ...rule, id: crypto.randomUUID(), action: 'agent_tool_read' });
    store.insertAllowRule({ ...rule, id: crypto.randomUUID(), action: 'write_file' });
    store.updateBot(bot.id, { agent: 'claude' });
    expect(store.findAllowRule(bot.id, 'agent_tool_read')).not.toBeNull();
    store.updateBot(bot.id, { agent: 'custom' });
    expect(store.findAllowRule(bot.id, 'agent_tool_read')).toBeNull();
    expect(store.findAllowRule(bot.id, 'write_file')).not.toBeNull();
  });

  it('finishes the current turn before switching provider from the model menu', async () => {
    const { baseUrl, store } = await start(customEnv(''));
    const bot = (await (await botWithAgent(baseUrl, 'custom')).json()) as { id: string };
    const turn = chat(baseUrl, bot.id, 'ASK');
    const pending = () => store.listApprovals({ botId: bot.id, status: 'pending' })[0];
    for (let i = 0; !pending() && i < 100; i++)
      await new Promise((resolve) => setTimeout(resolve, 50));
    const id = pending()!.id;
    const change = fetch(baseUrl + '/v1/bots/' + bot.id, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ agent: 'claude', model: null }),
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(store.getBot(bot.id)?.agent).toBe('custom');
    await fetch(baseUrl + '/v1/approvals/' + id, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ decision: 'approve_once' }),
    });
    expect((await turn).at(-1)?.type).toBe('chat.done');
    expect((await change).status).toBe(200);
    expect(store.getBot(bot.id)?.agent).toBe('claude');
    expect(store.listMessages(bot.id)?.length).toBeGreaterThanOrEqual(2);
  });

  it('stops the old agent turn and expires its pending cards when the agent changes', async () => {
    const { baseUrl, store } = await start(customEnv(''));
    const bot = (await (await botWithAgent(baseUrl, 'custom')).json()) as { id: string };
    const turn = chat(baseUrl, bot.id, 'ASK');
    let pending: { id: string; status: string }[] = [];
    for (let tries = 0; pending.length === 0 && tries < 100; tries++) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      const listed = await fetch(`${baseUrl}/v1/approvals?status=pending&botId=${bot.id}`);
      pending = ((await listed.json()) as { approvals: typeof pending }).approvals;
    }
    expect(pending).toHaveLength(1);
    const id = pending[0]?.id ?? '';
    const patched = await fetch(`${baseUrl}/v1/bots/${bot.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ agent: 'claude' }),
    });
    expect(patched.status).toBe(200);
    const events = await turn;
    expect(events.map((event) => event.type)).toEqual([
      'chat.ack',
      'approval.required',
      'approval.settled',
      'chat.error',
    ]);
    expect(events.at(-1)).toMatchObject({ message: "Stopped: this agent's provider was changed" });
    expect(store.listApprovals({ botId: bot.id, status: 'pending' })).toEqual([]);
    const approval = (await (await fetch(`${baseUrl}/v1/approvals?botId=${bot.id}`)).json()) as {
      approvals: { id: string; status: string }[];
    };
    expect(approval.approvals.find((card) => card.id === id)?.status).toBe('expired');
    const audit = (await (await fetch(`${baseUrl}/v1/approvals/${id}/audit`)).json()) as {
      audit: { kind: string }[];
    };
    expect(audit.audit.map((event) => event.kind)).toEqual(['requested', 'expired']);
    const late = await fetch(`${baseUrl}/v1/approvals/${id}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ decision: 'approve_once' }),
    });
    expect(late.status).toBe(409);
  });

  it("stops a golem's warm agent when its agent changes or the golem is deleted", async () => {
    const warm = new WarmAgents({ max: 3, idleMs: 60_000 });
    try {
      const { baseUrl } = await start(customEnv(''), {}, warm);
      const bot = (await (await botWithAgent(baseUrl, 'custom')).json()) as { id: string };
      await chat(baseUrl, bot.id, 'SHOW one');
      expect(warm.size).toBe(1);
      const patch = (agent: string | null) =>
        fetch(`${baseUrl}/v1/bots/${bot.id}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ agent }),
        });
      expect((await patch(null)).status).toBe(200);
      expect(warm.size).toBe(0);
      expect((await patch('custom')).status).toBe(200);
      await chat(baseUrl, bot.id, 'SHOW two', 'req-2');
      expect(warm.size).toBe(1);
      const deleted = await fetch(`${baseUrl}/v1/bots/${bot.id}`, { method: 'DELETE' });
      expect(deleted.status).toBeLessThan(300);
      expect(warm.size).toBe(0);
    } finally {
      warm.clear();
    }
  });

  it('shows the agent the picture the owner sent with a message (ADR 0107)', async () => {
    const { baseUrl } = await start(customEnv(''));
    const bot = (await (await botWithAgent(baseUrl, 'custom')).json()) as { id: string };
    const response = await fetch(`${baseUrl}/v1/bots/${bot.id}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        content: 'SHOW what is this?',
        requestId: 'req-photo',
        screenshotPng: samplePng.toString('base64'),
      }),
    });
    const events = consumeSseBuffer(await response.text()).events;
    const done = events.at(-1);
    expect(done?.type).toBe('chat.done');
    const shown = JSON.parse(done?.type === 'chat.done' ? done.assistantMessage.content : '{}') as {
      images: { mimeType: string; data: string }[];
    };
    expect(shown.images).toEqual([{ mimeType: 'image/png', data: samplePng.toString('base64') }]);
  });

  it('clears the stored agent session when the agent changes', async () => {
    const { baseUrl, store } = await start(customEnv(''));
    const bot = (await (await botWithAgent(baseUrl, 'custom')).json()) as { id: string };
    await chat(baseUrl, bot.id, 'SHOW one');
    const session = store.getAgentSession(bot.id, 'custom')?.id;
    expect(session).toBeDefined();
    const second = await chat(baseUrl, bot.id, 'SHOW two', 'req-2');
    const done = second.at(-1);
    expect(done?.type === 'chat.done' && JSON.parse(done.assistantMessage.content)).toMatchObject({
      prompt: 'Message sent from: unknown origin\n\nSHOW two',
      sessionId: session,
    });

    const generation = store.agentGeneration(bot.id) ?? -1;
    store.updateBot(bot.id, { agent: 'claude' });
    expect(store.getAgentSession(bot.id, 'custom')).toBeNull();
    store.saveAgentSession(bot.id, 'custom', generation, {
      id: session ?? '',
      seenSeq: 1,
      replySeq: 2,
    });
    store.updateBot(bot.id, { agent: 'custom' });
    expect(store.getAgentSession(bot.id, 'custom')).toBeNull();
  });
});
