import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { agentCatalog, knownAgents, privateConfigEnv, resolveOnPath } from './agent-catalog.js';
import { agentLogins, type AgentLogins } from './agent-login.js';
import { requestedChoices } from './coder-choices.js';
import { agentModelCatalogs } from './model-catalog.js';
import { collectProviderUsage, defaultUsageDeps } from './provider-usage.js';

const fixture = fileURLToPath(new URL('../fixtures/fake-grok.mjs', import.meta.url));

describe('Grok over ACP', () => {
  let root: string;
  let logins: AgentLogins;
  function setup(env: Record<string, string> = {}) {
    root = mkdtempSync(path.join(tmpdir(), 'fauve-grok-'));
    writeFileSync(
      path.join(root, 'grok'),
      `#!/bin/sh\nexec "${process.execPath}" "${fixture}" "$@"\n`,
      { mode: 0o755 },
    );
    const resolve = (command: string) => resolveOnPath(command, root);
    const entries = knownAgents
      .filter((entry) => entry.id === 'grok')
      .map((entry) => ({ ...entry, env: { ...entry.env, ...env } }));
    const onSignedIn = vi.fn();
    logins = agentLogins({ entries, resolve, root, onSignedIn, urlTimeoutMs: 1_000 });
    const models = agentModelCatalogs(entries, resolve, root, privateConfigEnv);
    return { onSignedIn, models, catalog: agentCatalog({ PATH: root }, root) };
  }
  afterEach(() => {
    logins.close();
    rmSync(root, { recursive: true, force: true });
  });

  it('uses the same private account for device login, model discovery and chat', async () => {
    const { onSignedIn, models, catalog } = setup();
    const usage = await collectProviderUsage(defaultUsageDeps({ PATH: root, HOME: root }));
    expect(usage.find((entry) => entry.id === 'grok')).toMatchObject({ state: 'signed-out' });
    expect(await logins.status('grok')).toBe(false);
    expect(await models.grok?.list()).toBeNull();
    expect(models.grok?.signedOut?.()).toBe(true);
    expect(await logins.start('grok')).toEqual({
      kind: 'started',
      url: 'https://accounts.x.ai/oauth2/device?user_code=ABCD-EFGH',
      needsCode: false,
      userCode: 'ABCD-EFGH',
    });
    expect(await logins.wait?.('grok')).toEqual({ kind: 'signed-in' });
    expect(onSignedIn).toHaveBeenCalledExactlyOnceWith('grok');
    expect(await logins.status('grok')).toBe(true);
    expect(await models.grok?.list(true)).toMatchObject({
      models: [{ id: 'grok-4.6', label: 'Grok 4.6' }],
      currentEffort: 'high',
    });
    const resolved = catalog.resolve('grok');
    if (resolved.kind !== 'ready') throw new Error('Grok missing');
    let reply = '';
    for await (const chunk of resolved.provider.complete({
      botName: 'Coder',
      botId: 'one',
      messages: [{ role: 'user', content: 'hello' }],
    })) {
      if (typeof chunk === 'string') reply += chunk;
    }
    expect(reply).toBe('Ready');
  });

  it('does not trust a successful exit if ACP still needs authentication', async () => {
    const { onSignedIn } = setup({ TEST_LOGIN: 'signed-out' });
    expect((await logins.start('grok')).kind).toBe('started');
    expect(await logins.wait?.('grok')).toMatchObject({ kind: 'failed' });
    expect(onSignedIn).not.toHaveBeenCalled();
  });

  async function declineWrite(run: 'owner' | 'worker' | 'card' | 'routine') {
    const { catalog } = setup();
    const resolved = catalog.resolve('grok');
    if (resolved.kind !== 'ready') throw new Error('Grok missing');
    writeFileSync(path.join(root, '_grok', '.grok', 'signed-in'), 'ok');
    let reply = '';
    for await (const chunk of resolved.provider.complete({
      ...(run === 'worker' ? { codeDirectory: root } : { trigger: run }),
      botName: 'Coder',
      botId: 'one',
      messages: [{ role: 'user', content: 'ASK_WRITE' }],
    })) {
      if (typeof chunk === 'string') reply += chunk;
      else if (chunk.kind === 'permission') chunk.answer('reject');
    }
    return reply;
  }

  it('explains a cancelled turn after the owner declines a write in chat', async () => {
    await expect(declineWrite('owner')).resolves.toContain('Permission declined');
  });

  it.each(['worker', 'card', 'routine'] as const)(
    'does not report a cancelled %s as completed after a denied write',
    async (run) => {
      await expect(declineWrite(run)).rejects.toThrow('ACP agent failed');
    },
  );

  it('never sends a code to stdin and drops cancelled attempts', async () => {
    const { onSignedIn } = setup({ TEST_LOGIN: 'pending' });
    expect((await logins.start('grok')).kind).toBe('started');
    expect(await logins.finish('grok', 'ABCD-EFGH')).toEqual({ kind: 'none' });
    logins.cancel('grok');
    expect(await logins.wait?.('grok')).toEqual({ kind: 'none' });
    expect(onSignedIn).not.toHaveBeenCalled();
  });

  it.each([
    'https://accounts.x.ai.example.org/?user_code=ABCD-EFGH',
    'https://accounts.x.ai/?user_code=bad%20code',
  ])('rejects invalid login output without echoing the URL or code (%s)', async (url) => {
    setup({ TEST_URL: url, TEST_LOGIN: 'signed-out' });
    const outcome = await logins.start('grok');
    expect(outcome.kind).toBe('failed');
    expect(JSON.stringify(outcome)).not.toContain('ABCD-EFGH');
    expect(JSON.stringify(outcome)).not.toContain(url);
  });
});

it('selects Grok from a Coder directive', () => {
  expect(requestedChoices('Lance une session avec Grok')).toEqual({ agent: 'grok' });
});
