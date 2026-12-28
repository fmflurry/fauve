import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { resolveOnPath } from './path-lookup.js';
import { probeOpencodePermission } from './opencode-probe.js';

const fixture = fileURLToPath(new URL('../fixtures/fake-acp-agent.mjs', import.meta.url));
const fake = (prompt: string) =>
  probeOpencodePermission({
    command: process.execPath,
    args: [fixture],
    prompt,
    timeoutMs: 10_000,
  });

describe('OpenCode permission probe', () => {
  it('passes when the agent asks first, and denies the request', async () => {
    expect(await fake('ASK')).toEqual({
      ok: true,
      detail: 'asked before the tool, and the denied tool did not run',
    });
  });

  it('passes when the call is marked in progress before the agent asks', async () => {
    expect(await fake('ASK RUNNING={"command":"touch"}')).toMatchObject({ ok: true });
  });

  it('fails when a tool runs with no permission request', async () => {
    expect((await fake('RUN_UNASKED')).ok).toBe(false);
  });

  it('fails when the agent never asks', async () => {
    expect(await fake('hello')).toMatchObject({ ok: false, detail: expect.stringContaining('no') });
  });

  const opencode = resolveOnPath('opencode', process.env['PATH'] ?? '');
  it.skipIf(process.env['FAUVE_OPENCODE_AGENT'] !== '1' || opencode === null)(
    'live: the installed opencode asks before running a tool',
    async () => {
      const result = await probeOpencodePermission({ command: opencode ?? 'opencode' });
      expect(result, result.detail).toMatchObject({ ok: true });
    },
    180_000,
  );
});
