import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fallbackAgentIds } from '@fauve/shared';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { agentCatalog, knownAgents, type AgentCatalog } from './agent-catalog.js';
import { antigravityInstallerUrl } from './agent-install.js';
import type { ModelChunk, ModelProvider, ModelTurn } from './echo-provider.js';
import { agentModelCatalogs, catalogIds, modelTarget } from './model-catalog.js';
import { AgentSignedOutError } from './provider-retry.js';
import { WarmAgents } from './warm-agents.js';

const fixture = fileURLToPath(new URL('../fixtures/fake-antigravity.mjs', import.meta.url));
const scratch = mkdtempSync(path.join(tmpdir(), 'fauve-agy-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
afterEach(() => {
  vi.unstubAllEnvs();
});

let shims = 0;
function agyOnPath(
  signedIn: boolean,
  extraEnv: Record<string, string> = {},
): {
  dir: string;
  pathEnv: string;
  store: string;
  acpLog: string;
} {
  shims += 1;
  const dir = path.join(scratch, `bin-${shims}`);
  mkdirSync(dir);
  const file = path.join(dir, 'agy');
  const store = path.join(scratch, `store-${shims}`);
  writeFileSync(store, signedIn ? 'in' : 'out');
  const acpLog = path.join(scratch, `acp-${shims}.log`);
  const baked = Object.entries({ FAKE_AGY_STORE: store, FAKE_AGY_ACP_LOG: acpLog, ...extraEnv })
    .map(([key, value]) => `${key}='${value}'`)
    .join(' ');
  writeFileSync(file, `#!/bin/sh\n${baked} exec "${process.execPath}" "${fixture}" "$@"\n`);
  chmodSync(file, 0o755);
  vi.stubEnv('FAKE_AGY_STORE', store);
  vi.stubEnv('FAKE_AGY_ACP_LOG', acpLog);
  for (const [key, value] of Object.entries(extraEnv)) {
    vi.stubEnv(key, value);
  }
  return { dir, pathEnv: [dir, process.env.PATH ?? ''].join(path.delimiter), store, acpLog };
}

function catalogFor(pathEnv: string): AgentCatalog {
  return agentCatalog({ PATH: pathEnv }, path.join(scratch, 'acp'), new WarmAgents({}));
}

function provider(catalog: AgentCatalog): ModelProvider {
  const resolved = catalog.resolve('antigravity');
  if (resolved.kind !== 'ready') {
    throw new Error(`antigravity is ${resolved.kind}`);
  }
  return resolved.provider;
}

function turn(content: string, extra: Partial<ModelTurn> = {}): ModelTurn {
  return { botName: 'Antigravity', messages: [{ role: 'user', content }], ...extra };
}

type Seen = {
  args: string[];
  noBrowser: string | null;
  model: string;
  thoughtLevel: string;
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
  return JSON.parse(text.slice(text.lastIndexOf('{"args"'))) as Seen;
}

describe('Antigravity CLI over ACP', () => {
  it('registers antigravity with agy acp --process-per-session and script install, without gemini', () => {
    const ids = knownAgents.map((entry) => entry.id);
    expect(ids).toContain('antigravity');
    expect(ids).not.toContain('gemini');
    expect(ids).not.toContain('gemini-api');

    const entry = knownAgents.find((candidate) => candidate.id === 'antigravity');
    expect(entry).toMatchObject({
      id: 'antigravity',
      label: 'Antigravity',
      command: 'agy',
      args: ['acp', '--process-per-session'],
      env: { NO_BROWSER: 'true' },
      isolated: true,
      isolatedHome: 'agy',
      onceOnly: true,
      install: {
        kind: 'script',
        url: antigravityInstallerUrl,
        hint: 'curl -fsSL https://antigravity.google/cli/install.sh | bash',
        updateArgs: ['update'],
      },
      hostSignIn: 'Sign in from Providers, or run agy acp --login on the host.',
    });
    expect(entry?.install?.kind === 'script' ? entry.install.args : null).toBeUndefined();

    expect(catalogIds).toContain('antigravity');
    expect(catalogIds).not.toContain('gemini');
    expect(catalogIds).not.toContain('gemini-api');
    expect(fallbackAgentIds).toContain('antigravity');
    expect(fallbackAgentIds).not.toContain('gemini');
    expect(fallbackAgentIds).not.toContain('gemini-api');
    expect(
      modelTarget({ agent: 'antigravity' }, provider(catalogFor(agyOnPath(true).pathEnv))),
    ).toEqual({
      kind: 'agent',
      catalog: 'antigravity',
    });
  });

  it('runs agy acp --process-per-session with NO_BROWSER, applies model and thought_level, and asks onceOnly', async () => {
    const { pathEnv } = agyOnPath(true);
    const catalog = catalogFor(pathEnv);

    const basic = await seen(
      provider(catalog).complete(turn('hello', { model: 'gemini-3-flash', effort: 'high' })),
    );
    expect(basic).toMatchObject({
      args: ['acp', '--process-per-session'],
      noBrowser: 'true',
      model: 'gemini-3-flash',
      thoughtLevel: 'high',
    });

    const gated = await seen(provider(catalog).complete(turn('ASK')), 'allow_always');
    expect(gated.answer).toEqual({ outcome: 'selected', optionId: 'allow_once' });
  });

  it('fails as signed out on both -32000 and -32603 auth errors without starting login', async () => {
    const out32000 = agyOnPath(false);
    const run32000 = async (): Promise<void> => {
      for await (const _chunk of provider(catalogFor(out32000.pathEnv)).complete(turn('hello'))) {
        // nothing
      }
    };
    await expect(run32000()).rejects.toBeInstanceOf(AgentSignedOutError);
    expect(existsSync(out32000.acpLog)).toBe(true);
    expect(catalogFor(out32000.pathEnv).signInAdvice?.('antigravity')).toBe(
      'Sign in from Providers, or run agy acp --login on the host.',
    );

    const out32603 = agyOnPath(false, { FAKE_AGY_ERR_CODE: '-32603' });
    const run32603 = async (): Promise<void> => {
      for await (const _chunk of provider(catalogFor(out32603.pathEnv)).complete(turn('hello'))) {
        // nothing
      }
    };
    await expect(run32603()).rejects.toBeInstanceOf(AgentSignedOutError);
  });

  it('discovers models and thought_level efforts, and reports signedOut on -32000 or -32603', async () => {
    const signed = agyOnPath(true);
    const signedCatalogs = agentModelCatalogs(
      knownAgents,
      (command) => (command === 'agy' ? path.join(signed.dir, 'agy') : null),
      path.join(scratch, 'acp'),
      () => ({}),
    );
    const list = await signedCatalogs.antigravity?.list();
    expect(list?.models.map((model) => model.id)).toEqual(['gemini-3-pro', 'gemini-3-flash']);
    expect(list?.currentId).toBe('gemini-3-pro');
    expect(list?.efforts.map((effort) => effort.id)).toEqual(['low', 'medium', 'high', 'xhigh']);

    const signedOut = agyOnPath(false, { FAKE_AGY_ERR_CODE: '-32603' });
    const outCatalogs = agentModelCatalogs(
      knownAgents,
      (command) => (command === 'agy' ? path.join(signedOut.dir, 'agy') : null),
      path.join(scratch, 'acp'),
      () => ({}),
    );
    expect(await outCatalogs.antigravity?.list()).toBeNull();
    expect(outCatalogs.antigravity?.signedOut?.()).toBe(true);
    expect(outCatalogs.antigravity?.failure()).toContain(
      'Sign in from Providers, or run agy acp --login on the host.',
    );
  });
});
