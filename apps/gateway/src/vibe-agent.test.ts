import { spawn, type SpawnOptions } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fallbackAgentIds } from '@fauve/shared';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { acpLogins, combinedLogins } from './acp-login.js';
import { agentCatalog, knownAgents, type AgentCatalog } from './agent-catalog.js';
import type { AgentLogins } from './agent-login.js';
import type { ModelChunk, ModelProvider, ModelTurn } from './echo-provider.js';
import { agentModelCatalogs, catalogIds, modelTarget } from './model-catalog.js';
import { AgentSignedOutError } from './provider-retry.js';
import { collectProviderUsage, defaultUsageDeps } from './provider-usage.js';
import { WarmAgents } from './warm-agents.js';

const fixture = fileURLToPath(new URL('../fixtures/fake-vibe.mjs', import.meta.url));
const scratch = mkdtempSync(path.join(tmpdir(), 'fauve-vibe-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
afterEach(() => {
  vi.unstubAllEnvs();
});

let shims = 0;
function vibeOnPath(signedIn: boolean): {
  dir: string;
  pathEnv: string;
  store: string;
  done: string;
  authLog: string;
} {
  shims += 1;
  const dir = path.join(scratch, `bin-${shims}`);
  mkdirSync(dir);
  const file = path.join(dir, 'vibe-acp');
  const store = path.join(scratch, `store-${shims}`);
  writeFileSync(store, signedIn ? 'in' : 'out');
  const done = path.join(scratch, `done-${shims}`);
  const authLog = path.join(scratch, `auth-${shims}.log`);
  writeFileSync(
    file,
    `#!/bin/sh\nFAKE_VIBE_STORE='${store}' FAKE_VIBE_DONE='${done}' FAKE_VIBE_AUTH_LOG='${authLog}' exec "${process.execPath}" "${fixture}" "$@"\n`,
  );
  chmodSync(file, 0o755);
  vi.stubEnv('FAKE_VIBE_STORE', store);
  vi.stubEnv('FAKE_VIBE_DONE', done);
  vi.stubEnv('FAKE_VIBE_AUTH_LOG', authLog);
  return { dir, pathEnv: [dir, process.env.PATH ?? ''].join(path.delimiter), store, done, authLog };
}

function catalogFor(pathEnv: string): AgentCatalog {
  return agentCatalog({ PATH: pathEnv }, path.join(scratch, 'acp'), new WarmAgents({}));
}

function provider(catalog: AgentCatalog): ModelProvider {
  const resolved = catalog.resolve('vibe');
  if (resolved.kind !== 'ready') {
    throw new Error(`vibe is ${resolved.kind}`);
  }
  return resolved.provider;
}

function turn(content: string, extra: Partial<ModelTurn> = {}): ModelTurn {
  return { botName: 'Mistral', messages: [{ role: 'user', content }], ...extra };
}

type Seen = {
  mode: string;
  model: string;
  thinking: string;
  connectors?: string | null;
  approval?: string | null;
  answer: unknown;
};

async function seen(stream: AsyncIterable<ModelChunk>, answer?: string): Promise<Seen> {
  let text = '';
  for await (const chunk of stream) {
    if (typeof chunk === 'string') {
      text += chunk;
    } else if (chunk.kind === 'permission' && answer !== undefined) {
      chunk.answer(answer as never);
    }
  }
  return JSON.parse(text.slice(text.lastIndexOf('{"mode"'))) as Seen;
}

function loginsFor(dir: string, extra: Partial<Parameters<typeof acpLogins>[0]> = {}) {
  return acpLogins({
    entries: knownAgents,
    resolve: (command) => (command === 'vibe-acp' ? path.join(dir, 'vibe-acp') : null),
    root: path.join(scratch, 'acp'),
    ...extra,
  });
}

describe('Mistral Vibe in the agent catalog', () => {
  it('is offered as Mistral Vibe, installable with uv, and no command sent', () => {
    expect(
      catalogFor('')
        .list()
        .find((agent) => agent.id === 'vibe'),
    ).toEqual({
      id: 'vibe',
      label: 'Mistral Vibe',
      installed: false,
      installHint: 'uv tool install --python 3.14 mistral-vibe',
      installable: true,
      installMethod: 'uv-tool',
    });
    expect(
      catalogFor(vibeOnPath(true).pathEnv)
        .list()
        .find((a) => a.id === 'vibe')?.installed,
    ).toBe(true);
  });

  it('runs vibe-acp in ask mode, isolated with a private VIBE_HOME, no connectors, answering always as once', () => {
    const entry = knownAgents.find((candidate) => candidate.id === 'vibe');
    expect(entry).toMatchObject({
      command: 'vibe-acp',
      args: [],
      isolated: true,
      isolatedHome: 'vibe',
      sessionMode: 'ask',
      onceOnly: true,
      install: { kind: 'uv-tool', package: 'mistral-vibe', python: '3.14' },
      env: { VIBE_ENABLE_CONNECTORS: 'false', VIBE_DEFAULT_APPROVAL_POLICY: 'ask' },
      acpLogin: { methodId: 'browser-auth-delegated', urlHosts: ['mistral.ai'] },
    });
  });

  it('is a model target and a fallback agent of its own', () => {
    expect(catalogIds).toContain('vibe');
    expect(fallbackAgentIds).toContain('vibe');
    expect(modelTarget({ agent: 'vibe' }, provider(catalogFor(vibeOnPath(true).pathEnv)))).toEqual({
      kind: 'agent',
      catalog: 'vibe',
    });
  });

  it('runs a turn in ask mode with the model and thinking level the golem picked', async () => {
    const { pathEnv } = vibeOnPath(true);
    const result = await seen(
      provider(catalogFor(pathEnv)).complete(
        turn('hello', { model: 'mistral-medium-3.5', effort: 'off' }),
      ),
    );
    expect(result).toMatchObject({
      mode: 'ask',
      model: 'mistral-medium-3.5',
      thinking: 'off',
      connectors: 'false',
      approval: 'ask',
    });
  });

  it('runs a vibe-acp that uv put in ~/.local/bin, off the launchd PATH', async () => {
    const { dir } = vibeOnPath(true);
    const home = path.join(scratch, `home-${shims}`);
    mkdirSync(path.join(home, '.local', 'bin'), { recursive: true });
    const shim = path.join(home, '.local', 'bin', 'vibe-acp');
    writeFileSync(shim, readFileSync(path.join(dir, 'vibe-acp')));
    chmodSync(shim, 0o755);
    const launchd = { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', HOME: home };
    const catalog = agentCatalog(launchd, path.join(scratch, 'acp'), new WarmAgents({}));
    expect(catalog.list().find((agent) => agent.id === 'vibe')?.installed).toBe(true);
    const result = await seen(provider(catalog).complete(turn('hello')));
    expect(result).toMatchObject({ mode: 'ask', approval: 'ask' });
  });

  it('asks the gate for a tool and answers always with allow once', async () => {
    const { pathEnv } = vibeOnPath(true);
    const result = await seen(provider(catalogFor(pathEnv)).complete(turn('ASK')), 'allow_always');
    expect(result.answer).toEqual({ outcome: 'selected', optionId: 'allow_once' });
  });

  it('is signed out when session/new says the API key is missing, and never authenticates', async () => {
    const { pathEnv, authLog } = vibeOnPath(false);
    const run = async (): Promise<void> => {
      for await (const _chunk of provider(catalogFor(pathEnv)).complete(turn('hello'))) {
        // nothing
      }
    };
    await expect(run()).rejects.toBeInstanceOf(AgentSignedOutError);
    expect(existsSync(authLog)).toBe(false);
    expect(catalogFor(pathEnv).signInAdvice?.('vibe')).toBe(
      'Sign it in from Providers, or run vibe --setup on the host.',
    );
  });

  it("lists the CLI's own models and each model's thinking levels", async () => {
    const { dir } = vibeOnPath(true);
    const catalogs = agentModelCatalogs(
      knownAgents,
      (command) => (command === 'vibe-acp' ? path.join(dir, 'vibe-acp') : null),
      path.join(scratch, 'acp'),
      () => ({}),
    );
    const list = await catalogs.vibe?.list();
    expect(list?.models.map((model) => model.id)).toEqual([
      'mistral-large-4-0',
      'mistral-medium-3.5',
    ]);
    expect(list?.currentId).toBe('mistral-large-4-0');
    expect(list?.efforts.map((effort) => effort.id)).toEqual(['low', 'medium', 'high']);
    const medium = await catalogs.vibe?.list(true, 'mistral-medium-3.5');
    expect(medium?.efforts.map((effort) => effort.id)).toEqual(['off', 'high']);
  });

  it('says to sign in from Providers when the model list meets a signed-out CLI', async () => {
    const { dir } = vibeOnPath(false);
    const catalogs = agentModelCatalogs(
      knownAgents,
      (command) => (command === 'vibe-acp' ? path.join(dir, 'vibe-acp') : null),
      path.join(scratch, 'acp'),
      () => ({}),
    );
    expect(await catalogs.vibe?.list()).toBeNull();
    expect(catalogs.vibe?.failure()).toContain(
      'Sign it in from Providers, or run vibe --setup on the host.',
    );
    expect(catalogs.vibe?.signedOut?.()).toBe(true);
  });

  it('is no longer signed out once a later read of the list succeeds', async () => {
    const { dir, store } = vibeOnPath(false);
    const catalogs = agentModelCatalogs(
      knownAgents,
      (command) => (command === 'vibe-acp' ? path.join(dir, 'vibe-acp') : null),
      path.join(scratch, 'acp'),
      () => ({}),
    );
    expect(await catalogs.vibe?.list()).toBeNull();
    expect(catalogs.vibe?.signedOut?.()).toBe(true);
    writeFileSync(store, 'in');
    expect(await catalogs.vibe?.list(true)).not.toBeNull();
    expect(catalogs.vibe?.signedOut?.()).toBe(false);
  });
});

describe('Mistral Vibe sign-in over ACP', () => {
  it('reads the signed-in Vibe budget through ACP and exposes only its windows', async () => {
    const { dir, store } = vibeOnPath(false);
    const logins = loginsFor(dir);
    const read = async () =>
      (
        await collectProviderUsage({
          ...defaultUsageDeps({ PATH: dir, HOME: scratch }),
          vibeAccount: logins.vibeAccount,
        })
      ).find((row) => row.id === 'vibe');
    expect(await read()).toMatchObject({ state: 'signed-out', signedIn: false, windows: [] });
    writeFileSync(store, 'in');
    expect(await read()).toEqual({
      id: 'vibe',
      label: 'Mistral Vibe',
      canSignIn: false,
      state: 'ok',
      message: null,
      windows: [
        { id: 'week', usedPercent: 0, resetsAt: null },
        { id: 'month', usedPercent: 28.5, resetsAt: '2027-01-01T00:00:00.000Z' },
      ],
    });
    logins.close();
  });

  it("reads the agent's own status, never its store", async () => {
    const signedOut = vibeOnPath(false);
    expect(await loginsFor(signedOut.dir).status('vibe')).toBe(false);
    const signedIn = vibeOnPath(true);
    expect(await loginsFor(signedIn.dir).status('vibe')).toBe(true);
    expect(loginsFor(signedIn.dir).supports('vibe')).toBe(true);
    expect(loginsFor(signedIn.dir).supports('claude')).toBe(false);
  });

  it('passes the same private VIBE_HOME and XDG_CONFIG_HOME as turns on status and sign-in', async () => {
    const { dir } = vibeOnPath(false);
    const seen: Array<{ vibeHome: string | undefined; xdg: string | undefined }> = [];
    const root = mkdtempSync(path.join(scratch, 'login-env-'));
    const logins = acpLogins({
      entries: knownAgents,
      resolve: (command) => (command === 'vibe-acp' ? path.join(dir, 'vibe-acp') : null),
      root,
      spawnImpl: ((command: string, args: readonly string[], options: SpawnOptions) => {
        seen.push({
          vibeHome: options.env?.['VIBE_HOME'],
          xdg: options.env?.['XDG_CONFIG_HOME'],
        });
        return spawn(command, args, options);
      }) as typeof spawn,
    });
    expect(await logins.status('vibe')).toBe(false);
    const started = await logins.start('vibe');
    expect(started.kind).toBe('started');
    logins.close();
    expect(seen).toEqual([
      { vibeHome: path.join(root, '_vibe'), xdg: path.join(root, '_config') },
      { vibeHome: path.join(root, '_vibe'), xdg: path.join(root, '_config') },
    ]);
  });

  it('hands back the page, needs no code, and waits for the CLI to store the sign-in', async () => {
    const { dir, done, store, authLog } = vibeOnPath(false);
    const signedIn: string[] = [];
    const logins = loginsFor(dir, { onSignedIn: (agent) => signedIn.push(agent) });
    const started = await logins.start('vibe');
    expect(started).toEqual({
      kind: 'started',
      url: 'https://console.mistral.ai/vibe/sign-in?process=attempt-1',
      needsCode: false,
    });
    expect(await logins.finish('vibe', 'some-code')).toEqual({ kind: 'none' });
    const waiting = logins.wait?.('vibe');
    writeFileSync(done, '');
    expect(await waiting).toEqual({ kind: 'signed-in' });
    expect(signedIn).toEqual(['vibe']);
    expect(readFileSync(store, 'utf8')).toBe('in');
    expect(await logins.status('vibe')).toBe(true);
    const calls = readFileSync(authLog, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(calls).toEqual([
      { methodId: 'browser-auth-delegated', _meta: { action: 'start' } },
      {
        methodId: 'browser-auth-delegated',
        _meta: { action: 'complete', attemptId: 'attempt-1' },
      },
    ]);
    expect(await logins.wait?.('vibe')).toEqual({ kind: 'none' });
    logins.close();
  });

  it('asks Vibe for device approval and waits without accepting a loopback callback', async () => {
    const { dir, done } = vibeOnPath(false);
    const fetchImpl = vi.fn<typeof fetch>();
    const logins = combinedLogins([loginsFor(dir, { fetchImpl })]);
    try {
      expect(await logins.start('vibe', 'device')).toEqual({
        kind: 'started',
        url: 'https://auth.mistral.ai/device',
        userCode: 'ABCD-EFGH',
        needsCode: false,
      });
      expect(await logins.finish('vibe', 'http://127.0.0.1:8766/callback?code=c&state=s')).toEqual({
        kind: 'none',
      });
      expect(fetchImpl).not.toHaveBeenCalled();
      writeFileSync(done, '');
      expect(await logins.wait?.('vibe')).toEqual({ kind: 'signed-in' });
    } finally {
      logins.close();
    }
  });

  it('asks for an update when an old CLI ignores the device flow and returns a loopback redirect', async () => {
    const { dir } = vibeOnPath(false);
    vi.stubEnv(
      'FAKE_VIBE_URL',
      'https://auth.mistral.ai/authorize?redirect_uri=http%3A%2F%2F127.0.0.1%3A8766%2Fcallback',
    );
    const logins = loginsFor(dir);
    try {
      expect(await logins.start('vibe', 'device')).toEqual({
        kind: 'failed',
        message: expect.stringContaining('Update Mistral Vibe'),
      });
      expect(await logins.wait?.('vibe')).toEqual({ kind: 'none' });
    } finally {
      logins.close();
    }
  });

  it('forwards a remote loopback callback URL to the host listener and rejects foreign URLs', async () => {
    const { dir, done } = vibeOnPath(false);
    const forwarded: string[] = [];
    const logins = loginsFor(dir, {
      fetchImpl: ((input: string | URL | Request) => {
        forwarded.push(String(input));
        writeFileSync(done, '');
        return Promise.resolve(new Response('ok', { status: 200 }));
      }) as typeof fetch,
    });
    expect((await logins.start('vibe')).kind).toBe('started');
    expect(await logins.finish('vibe', 'https://evil.example/callback?code=c&state=s')).toEqual({
      kind: 'none',
    });
    expect(await logins.finish('vibe', 'http://127.0.0.1:9999/callback?code=c&state=s')).toEqual({
      kind: 'none',
    });
    expect(forwarded).toEqual([]);

    const callbackUrl = 'http://127.0.0.1:8766/callback?code=ory_ac_123&state=s1';
    expect(await logins.finish('vibe', callbackUrl)).toEqual({ kind: 'signed-in' });
    expect(forwarded).toEqual([callbackUrl]);
    logins.close();
  });

  it('keeps the outcome when the owner signed in before pressing Done', async () => {
    const { dir, done } = vibeOnPath(false);
    const logins = loginsFor(dir);
    writeFileSync(done, '');
    await logins.start('vibe');
    await vi.waitFor(async () => expect(await loginsFor(dir).status('vibe')).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(await logins.wait?.('vibe')).toEqual({ kind: 'signed-in' });
    expect(await logins.wait?.('vibe')).toEqual({ kind: 'none' });
    logins.close();
  });

  it('says the sign-in is not finished when the owner has not signed in yet', async () => {
    const { dir } = vibeOnPath(false);
    const logins = loginsFor(dir, { holdMs: 50 });
    await logins.start('vibe');
    const outcome = await logins.wait?.('vibe');
    expect(outcome?.kind).toBe('failed');
    logins.cancel('vibe');
    expect(await logins.wait?.('vibe')).toEqual({ kind: 'none' });
    logins.close();
  });

  it("passes on the CLI's refusal", async () => {
    const { dir, done } = vibeOnPath(false);
    vi.stubEnv('FAKE_VIBE_FAIL', '1');
    const logins = loginsFor(dir);
    await logins.start('vibe');
    writeFileSync(done, '');
    expect(await logins.wait?.('vibe')).toEqual({
      kind: 'failed',
      message: 'Browser sign-in was denied.',
    });
    logins.close();
  });

  it('refuses a sign-in page on a host that is not Mistral', async () => {
    const { dir } = vibeOnPath(false);
    vi.stubEnv('FAKE_VIBE_URL', 'https://mistral.ai.example.com/sign-in');
    const outcome = await loginsFor(dir).start('vibe');
    expect(outcome).toEqual({
      kind: 'failed',
      message: "The agent's sign-in page is not on mistral.ai",
    });
  });

  it('says to update a CLI that offers no delegated sign-in', async () => {
    const { dir } = vibeOnPath(false);
    vi.stubEnv('FAKE_VIBE_NO_DELEGATED', '1');
    expect(await loginsFor(dir).start('vibe')).toEqual({
      kind: 'failed',
      message: 'Mistral Vibe on the host offers no browser sign-in; update it',
    });
  });

  it('knows no agent without an ACP sign-in, nor a missing CLI', async () => {
    const logins = acpLogins({
      entries: knownAgents,
      resolve: () => null,
      root: path.join(scratch, 'acp'),
    });
    expect(logins.supports('vibe')).toBe(false);
    expect(await logins.start('vibe')).toEqual({ kind: 'unknown' });
    expect(await logins.start('claude')).toEqual({ kind: 'unknown' });
    expect(await logins.status('vibe')).toBeNull();
  });

  it('sends each agent to the sign-in that knows it', async () => {
    const { dir } = vibeOnPath(true);
    const claude: AgentLogins = {
      supports: (agent) => agent === 'claude',
      start: () => Promise.resolve({ kind: 'started', url: 'https://claude.ai/x' }),
      finish: () => Promise.resolve({ kind: 'signed-in' }),
      cancel: () => undefined,
      status: () => Promise.resolve(false),
      renew: () => Promise.resolve(true),
      close: () => undefined,
    };
    const both = combinedLogins([claude, loginsFor(dir)]);
    expect(both.supports('claude')).toBe(true);
    expect(both.supports('vibe')).toBe(true);
    expect(both.supports('codex')).toBe(false);
    expect(await both.renew('claude')).toBe(true);
    expect(await both.status('vibe')).toBe(true);
    expect(await both.wait?.('claude')).toEqual({ kind: 'none' });
    expect(await both.start('codex')).toEqual({ kind: 'unknown' });
    both.close();
  });
});
