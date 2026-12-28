import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseProviderUsageList } from '@fauve/shared';
import { afterAll, describe, expect, it, vi } from 'vitest';
import {
  antigravityUsageGroups,
  clearProviderUsageCache,
  claudeUsageWindows,
  codexUsageWindows,
  collectProviderUsage,
  openCodeCredentialFrom,
  openCodeUsageWindows,
  readProviderUsage,
  windowFromSeconds,
  type CommandRunner,
  type ProviderUsageDeps,
} from './provider-usage.js';

const scratch = mkdtempSync(path.join(tmpdir(), 'fauve-usage-'));
const bin = path.join(scratch, 'bin');
mkdirSync(bin);
writeFileSync(path.join(bin, 'opencode'), '#!/bin/sh\n');
chmodSync(path.join(bin, 'opencode'), 0o755);
writeFileSync(path.join(bin, 'security'), '#!/bin/sh\n');
chmodSync(path.join(bin, 'security'), 0o755);
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const claudeBody = {
  five_hour: { utilization: 4, resets_at: '2026-11-13T16:30:00.251180+00:00' },
  seven_day: { utilization: 97, resets_at: '2026-11-14T10:00:00.251204+00:00' },
  extra_usage: { is_enabled: false, utilization: null },
  limits: [
    { kind: 'session', percent: 4, resets_at: '2026-11-13T16:29:59.510230+00:00' },
    { kind: 'weekly_all', percent: 97, resets_at: '2026-11-14T09:59:59.510250+00:00' },
    { kind: 'weekly_scoped', percent: 23, resets_at: '2026-11-14T09:59:59.510406+00:00' },
  ],
};

function deps(overrides: Partial<ProviderUsageDeps> = {}): ProviderUsageDeps {
  const home = overrides.home ?? scratch;
  return {
    home,
    platform: 'darwin',
    env: { PATH: bin, USER: 'owner' },
    fetch: (() => Promise.reject(new Error('network')) as Promise<Response>) as typeof fetch,
    command: (() => Promise.reject(new Error('no command'))) as CommandRunner,
    timeoutMs: 1_000,
    ...overrides,
  };
}

describe('provider usage readers', () => {
  it('reads the current Claude limits, skipping model-scoped weekly copies', () => {
    expect(claudeUsageWindows(claudeBody)).toEqual([
      { id: '5h', usedPercent: 4, resetsAt: '2026-11-13T16:29:59.510Z' },
      { id: 'week', usedPercent: 97, resetsAt: '2026-11-14T09:59:59.510Z' },
    ]);
  });

  it('falls back to the older Claude fields, and adds a month only when extra usage is on', () => {
    expect(
      claudeUsageWindows({
        five_hour: { utilization: 12.345, resets_at: null },
        seven_day: null,
        extra_usage: { is_enabled: true, utilization: 40 },
      }),
    ).toEqual([
      { id: '5h', usedPercent: 12.3, resetsAt: null },
      { id: 'month', usedPercent: 40, resetsAt: null },
    ]);
    expect(claudeUsageWindows({ extra_usage: { is_enabled: true, utilization: null } })).toEqual(
      [],
    );
  });

  it('reads Codex windows from both the wrapped and the flat answer', () => {
    const window = (used: number, seconds: number, reset: number) => ({
      used_percent: used,
      limit_window_seconds: seconds,
      reset_at: reset,
    });
    const limits = {
      primary_window: window(12, 18_000, 1_763_000_000),
      secondary_window: window(64, 604_800, 1_763_500_000),
    };
    const expected = [
      { id: '5h', usedPercent: 12, resetsAt: '2025-11-13T02:13:20.000Z' },
      { id: 'week', usedPercent: 64, resetsAt: '2025-11-18T21:06:40.000Z' },
    ];
    expect(codexUsageWindows({ rate_limits: { rate_limit: limits } })).toEqual(expected);
    expect(codexUsageWindows({ rate_limit: limits })).toEqual(expected);
  });

  it('drops a Codex window with a duration that is none of the three', () => {
    expect(
      codexUsageWindows({
        rate_limit: {
          primary_window: {
            used_percent: 10,
            limit_window_seconds: 86_400,
            reset_at: 1_763_000_000,
          },
        },
      }),
    ).toEqual([]);
    expect(windowFromSeconds(18_000)).toBe('5h');
    expect(windowFromSeconds(604_800)).toBe('week');
    expect(windowFromSeconds(2_592_000)).toBe('month');
    expect(windowFromSeconds(86_400)).toBeNull();
  });

  it('reads the OpenCode Go meters from the Go usage answer', () => {
    expect(
      openCodeUsageWindows({
        usage: {
          rolling: { status: 'ok', percent: 21, resetsAt: '2025-11-13T02:13:20.000Z' },
          weekly: { status: 'rate-limited', percent: 63, resetsAt: '2025-11-18T21:06:40.000Z' },
          monthly: { status: 'ok', percent: 5, resetsAt: '2025-12-17T19:33:20.000Z' },
        },
      }),
    ).toEqual([
      { id: '5h', usedPercent: 21, resetsAt: '2025-11-13T02:13:20.000Z' },
      { id: 'week', usedPercent: 63, resetsAt: '2025-11-18T21:06:40.000Z' },
      { id: 'month', usedPercent: 5, resetsAt: '2025-12-17T19:33:20.000Z' },
    ]);
    expect(openCodeUsageWindows({ usage: { weekly: { percent: 63 } } })).toEqual([
      { id: 'week', usedPercent: 63, resetsAt: null },
    ]);
    expect(openCodeUsageWindows({ usage: {} })).toEqual([]);
    expect(openCodeUsageWindows({ data: null })).toEqual([]);
  });

  it('reads the active credential, a Console access token, or nothing at all', () => {
    const key = (active: boolean, secret: string) =>
      JSON.stringify([
        {
          integrationID: 'opencode-go',
          active: !active,
          value: { type: 'key', key: `old-${secret}` },
        },
        { integrationID: 'opencode-go', active, value: { type: 'key', key: secret } },
      ]);
    expect(openCodeCredentialFrom(key(true, 'go-secret'))).toEqual({
      token: 'go-secret',
      orgId: null,
    });
    expect(
      openCodeCredentialFrom(
        JSON.stringify([
          {
            integrationID: 'opencode',
            active: true,
            value: {
              type: 'oauth',
              access: 'console-token',
              refresh: 'never-read',
              metadata: { orgID: 'org_1' },
            },
          },
        ]),
      ),
    ).toEqual({ token: 'console-token', orgId: 'org_1' });
    expect(openCodeCredentialFrom('Integration not found: opencode-go')).toBeNull();
    expect(openCodeCredentialFrom('[]')).toBeNull();
    expect(openCodeCredentialFrom(JSON.stringify([{ value: { type: 'external' } }]))).toBeNull();
  });

  it('collects every provider from the host, with no token in the answer', async () => {
    mkdirSync(path.join(scratch, '.codex'));
    writeFileSync(
      path.join(scratch, '.codex', 'auth.json'),
      JSON.stringify({ tokens: { access_token: 'codex-secret', account_id: 'acct-1' } }),
    );
    const fetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes('api.anthropic.com')) {
        return Response.json(claudeBody);
      }
      if (url.includes('opencode.ai')) {
        return Response.json({
          usage: {
            rolling: { status: 'ok', percent: 21, resetsAt: '2025-11-13T02:13:20.000Z' },
            weekly: { status: 'ok', percent: 63, resetsAt: '2025-11-18T21:06:40.000Z' },
            monthly: { status: 'ok', percent: 5, resetsAt: '2025-12-17T19:33:20.000Z' },
          },
        });
      }
      return Response.json({
        rate_limits: {
          rate_limit: {
            primary_window: { used_percent: 18, limit_window_seconds: 18_000, reset_at: null },
            secondary_window: null,
          },
        },
      });
    }) as unknown as typeof fetch;
    const command = vi.fn(async (_file: string, args: readonly string[]) => {
      if (args[0] === 'find-generic-password') {
        return JSON.stringify({ claudeAiOauth: { accessToken: 'claude-secret' } });
      }
      if (args[0] === 'service') {
        return 'http://127.0.0.1:49374\n';
      }
      return JSON.stringify([
        {
          id: 'cred_old',
          integrationID: 'opencode-go',
          label: 'API key',
          active: false,
          value: { type: 'key', key: 'old-go-secret' },
        },
        {
          id: 'cred_new',
          integrationID: 'opencode-go',
          label: 'OpenCode Go',
          active: true,
          value: { type: 'key', key: 'go-secret' },
        },
      ]);
    }) as unknown as CommandRunner;

    const providers = await collectProviderUsage(deps({ fetch, command }));

    expect(providers).toEqual([
      {
        id: 'claude',
        label: 'Claude Code',
        state: 'ok',
        windows: [
          { id: '5h', usedPercent: 4, resetsAt: '2026-11-13T16:29:59.510Z' },
          { id: 'week', usedPercent: 97, resetsAt: '2026-11-14T09:59:59.510Z' },
        ],
        message: null,
        canSignIn: false,
      },
      {
        id: 'opencode',
        label: 'OpenCode',
        state: 'ok',
        windows: [
          { id: '5h', usedPercent: 21, resetsAt: '2025-11-13T02:13:20.000Z' },
          { id: 'week', usedPercent: 63, resetsAt: '2025-11-18T21:06:40.000Z' },
          { id: 'month', usedPercent: 5, resetsAt: '2025-12-17T19:33:20.000Z' },
        ],
        message: null,
        canSignIn: false,
      },
      {
        id: 'codex',
        label: 'Codex',
        state: 'ok',
        windows: [{ id: '5h', usedPercent: 18, resetsAt: null }],
        message: null,
        canSignIn: false,
      },
    ]);
    expect(JSON.stringify(providers)).not.toContain('secret');
  });

  it('serves one read for a minute, and reads again once the cache is cleared', async () => {
    clearProviderUsageCache();
    const fetchMock = vi.fn(async () => Response.json({ extra_usage: { is_enabled: false } }));
    const command = vi.fn(async (_file: string, args: readonly string[]) => {
      if (args[0] === 'find-generic-password') {
        return JSON.stringify({ claudeAiOauth: { accessToken: 'claude-secret' } });
      }
      if (args[0] === 'service') {
        return 'http://127.0.0.1:49374\n';
      }
      return JSON.stringify([
        { integrationID: 'opencode-go', active: true, value: { type: 'key', key: 'go-secret' } },
      ]);
    }) as unknown as CommandRunner;
    const local = deps({ fetch: fetchMock as unknown as typeof fetch, command });

    await readProviderUsage(false, local);
    const reads = fetchMock.mock.calls.length;
    expect(reads).toBeGreaterThan(0);
    await readProviderUsage(false, local);
    expect(fetchMock.mock.calls.length).toBe(reads);
    await readProviderUsage(true, local);
    expect(fetchMock.mock.calls.length).toBe(reads * 2);
    clearProviderUsageCache();
  });

  it('never answers a read after a sign-in with a read that started before it', async () => {
    clearProviderUsageCache();
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const before = vi.fn(async (_file: string, args: readonly string[]) => {
      if (args[0] === 'find-generic-password') {
        await held;
      }
      throw new Error('no entry');
    }) as unknown as CommandRunner;
    const after = vi.fn(async (_file: string, args: readonly string[]) => {
      if (args[0] === 'find-generic-password') {
        return JSON.stringify({ claudeAiOauth: { accessToken: 'claude-secret' } });
      }
      throw new Error('no entry');
    }) as unknown as CommandRunner;
    const usage = (async () => Response.json(claudeBody)) as unknown as typeof fetch;
    const claudeState = (providers: readonly { id: string; state: string }[]): string | undefined =>
      providers.find((provider) => provider.id === 'claude')?.state;

    const stale = readProviderUsage(false, deps({ fetch: usage, command: before }));
    clearProviderUsageCache();
    const fresh = readProviderUsage(true, deps({ fetch: usage, command: after }));
    release();
    expect(claudeState(await stale)).toBe('signed-out');
    expect(claudeState(await fresh)).toBe('ok');
    expect(claudeState(await readProviderUsage(false, deps({ command: before })))).toBe('ok');
    clearProviderUsageCache();
  });

  it('lets refreshes sent together share one read', async () => {
    clearProviderUsageCache();
    const command = vi.fn(async () => {
      throw new Error('no entry');
    }) as unknown as CommandRunner;
    const local = deps({ command });
    await Promise.all([readProviderUsage(true, local), readProviderUsage(true, local)]);
    const keychainReads = (command as unknown as ReturnType<typeof vi.fn>).mock.calls.filter(
      (call) => (call[1] as readonly string[])[0] === 'find-generic-password',
    );
    expect(keychainReads).toHaveLength(1);
    clearProviderUsageCache();
  });

  it('refuses an oversized provider answer even when it declares no length', async () => {
    const huge = JSON.stringify({ pad: 'x'.repeat(300 * 1024) });
    const fetchMock = vi.fn(async () => new Response(huge));
    const command = vi.fn(async (_file: string, args: readonly string[]) => {
      if (args[0] === 'find-generic-password') {
        return JSON.stringify({ claudeAiOauth: { accessToken: 'claude-secret' } });
      }
      if (args[0] === 'service') {
        return 'http://127.0.0.1:49374\n';
      }
      return JSON.stringify([
        { integrationID: 'opencode-go', active: true, value: { type: 'key', key: 'go-secret' } },
      ]);
    }) as unknown as CommandRunner;
    const providers = await collectProviderUsage(
      deps({ fetch: fetchMock as unknown as typeof fetch, command }),
    );
    expect(providers[0]).toMatchObject({
      id: 'claude',
      state: 'unavailable',
      message: 'Usage could not be read',
    });
  });

  it('reports a signed-out or unreadable provider instead of dropping it', async () => {
    mkdirSync(path.join(scratch, 'empty'));
    const notFound = (account: readonly string[]) =>
      new Error(
        `Command failed: opencode auth export ${account}\nIntegration not found: ${account}\n`,
      );
    const command = vi.fn(async (_file: string, args: readonly string[]) => {
      if (args[0] === 'service') {
        return 'http://127.0.0.1:49374\n';
      }
      if (args[0] === 'auth') {
        throw notFound(args.slice(2));
      }
      return '';
    }) as unknown as CommandRunner;
    const providers = await collectProviderUsage(
      deps({ home: path.join(scratch, 'empty'), command }),
    );
    expect(providers.map((provider) => [provider.id, provider.state, provider.windows])).toEqual([
      ['claude', 'signed-out', []],
      ['opencode', 'signed-out', []],
      ['codex', 'signed-out', []],
    ]);
    expect(providers.find((provider) => provider.id === 'opencode')?.message).toBe(
      'Sign in to OpenCode Go on the host',
    );
    expect(providers.every((provider) => provider.message !== null)).toBe(true);
  });

  it('answers a refused key as signed out and any other status as unreadable', async () => {
    const credential = JSON.stringify([
      { integrationID: 'opencode-go', active: true, value: { type: 'key', key: 'go-secret' } },
    ]);
    const command = vi.fn(async (_file: string, args: readonly string[]) => {
      if (args[0] === 'service') {
        return 'http://127.0.0.1:49374\n';
      }
      if (args[0] === 'auth') {
        return credential;
      }
      return '';
    }) as unknown as CommandRunner;
    const status = async (code: number) => {
      const fetch = vi.fn(
        async () => new Response('', { status: code }),
      ) as unknown as typeof fetch;
      const providers = await collectProviderUsage(deps({ fetch, command }));
      return providers.find((provider) => provider.id === 'opencode');
    };

    expect(await status(401)).toMatchObject({
      state: 'signed-out',
      windows: [],
      message: 'OpenCode refused the host credential; sign in again',
    });
    expect(await status(502)).toMatchObject({
      state: 'unavailable',
      windows: [],
      message: 'OpenCode answered 502',
    });
  });

  it('reads OpenCode with the active Go key alone, and sends no other credential', async () => {
    const seen: Array<{ url: string; headers: Record<string, string>; redirect?: string }> = [];
    const fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      seen.push({
        url: String(input),
        headers: { ...(init?.headers as Record<string, string> | undefined) },
        redirect: init?.redirect,
      });
      return Response.json({
        usage: { rolling: { status: 'ok', percent: 7, resetsAt: '2025-11-13T02:13:20.000Z' } },
      });
    }) as unknown as typeof fetch;
    const command = vi.fn(async (_file: string, args: readonly string[]) => {
      if (args[0] === 'service') {
        return 'http://127.0.0.1:49374\n';
      }
      if (args[0] === 'auth') {
        return JSON.stringify([
          {
            integrationID: 'opencode-go',
            active: false,
            value: { type: 'key', key: 'old-go-secret' },
          },
          {
            integrationID: 'opencode-go',
            active: true,
            value: { type: 'key', key: 'go-secret' },
          },
        ]);
      }
      return '';
    }) as unknown as CommandRunner;

    const providers = await collectProviderUsage(deps({ fetch, command }));
    const openCode = providers.find((provider) => provider.id === 'opencode');
    expect(openCode).toMatchObject({
      state: 'ok',
      windows: [{ id: '5h', usedPercent: 7, resetsAt: '2025-11-13T02:13:20.000Z' }],
    });
    expect(
      command.mock.calls.filter((call) => call[0].endsWith('opencode')).map((call) => call[1]),
    ).toEqual([
      ['service', 'status'],
      ['auth', 'export', 'opencode-go'],
    ]);
    const request = seen.find((entry) => entry.url.includes('opencode.ai'));
    expect(request?.url).toBe('https://opencode.ai/zen/go/v1/usage');
    expect(request?.headers.authorization).toBe('Bearer go-secret');
    expect(request?.redirect).toBe('error');
    expect(JSON.stringify(providers)).not.toContain('go-secret');
  });

  it('runs the credential read on a private server only while the owner service is down', async () => {
    const command = vi.fn(async (_file: string, args: readonly string[]) => {
      if (args[0] === 'service') {
        throw new Error('no service');
      }
      if (args[0] === 'auth') {
        return JSON.stringify([
          { integrationID: 'opencode-go', active: true, value: { type: 'key', key: 'go-secret' } },
        ]);
      }
      return '';
    }) as unknown as CommandRunner;
    const fetch = vi.fn(async () =>
      Response.json({ usage: { rolling: { percent: 4 } } }),
    ) as unknown as typeof fetch;

    await collectProviderUsage(deps({ fetch, command }));
    expect(
      command.mock.calls
        .filter((call) => call[0].endsWith('opencode') && call[1][0] === 'auth')
        .map((call) => call[1]),
    ).toEqual([['auth', 'export', 'opencode-go', '--standalone']]);
  });

  it('says the OpenCode credentials could not be read when the CLI itself fails', async () => {
    const command = vi.fn(async (_file: string, args: readonly string[]) => {
      if (args[0] === 'service') {
        return 'http://127.0.0.1:49374\n';
      }
      if (args[0] === 'auth') {
        throw new Error('spawn opencode ENOENT');
      }
      return '';
    }) as unknown as CommandRunner;

    const providers = await collectProviderUsage(deps({ command }));
    expect(providers.find((provider) => provider.id === 'opencode')).toMatchObject({
      state: 'unavailable',
      windows: [],
      message: 'Usage could not be read',
    });
  });

  it('lists only installed Vibe and preserves login when no plan budget is reported', async () => {
    expect((await collectProviderUsage(deps())).map((provider) => provider.id)).toEqual([
      'claude',
      'opencode',
      'codex',
    ]);
    const vibeBin = path.join(scratch, 'vibe-bin');
    mkdirSync(vibeBin, { recursive: true });
    writeFileSync(path.join(vibeBin, 'vibe-acp'), '#!/bin/sh\n');
    chmodSync(path.join(vibeBin, 'vibe-acp'), 0o755);
    const command = vi.fn(() =>
      Promise.reject(new Error('no command')),
    ) as unknown as CommandRunner;
    const providers = await collectProviderUsage(
      deps({ env: { PATH: [bin, vibeBin].join(path.delimiter) }, command }),
    );
    expect(providers.at(-1)).toEqual({
      id: 'vibe',
      label: 'Mistral Vibe',
      state: 'signed-out',
      windows: [],
      message: 'Not signed in on the host',
      canSignIn: false,
    });
    expect(
      (command as unknown as ReturnType<typeof vi.fn>).mock.calls.some((call) =>
        String(call[0]).includes('vibe'),
      ),
    ).toBe(false);
    const noPlan = await collectProviderUsage(
      deps({
        env: { PATH: vibeBin },
        vibeAccount: async () => ({ signedIn: true, budget: null }),
      }),
    );
    expect(noPlan.at(-1)).toMatchObject({ state: 'unavailable', signedIn: true, windows: [] });
  });

  it('reads agy quotas in the isolated account, retaining independent model groups', async () => {
    const dir = mkdtempSync(path.join(scratch, 'agy-'));
    const binary = path.join(dir, 'agy');
    writeFileSync(binary, '#!/bin/sh\n', { mode: 0o755 });
    const env = { PATH: dir, FAUVE_ACP_ROOT: path.join(dir, 'acp'), FAUVE_TOKEN: 'private' };
    const groups = [
      {
        name: 'Gemini Models',
        buckets: [
          { window: 'weekly', remaining_fraction: 1, reset_time: '0001-01-01T00:00:00Z' },
          { window: '5h', remaining_fraction: 0.653, reset_time: '2027-01-01T00:00:00Z' },
        ],
      },
      {
        name: 'Claude',
        buckets: [
          { id: '3p-5h', remainingFraction: 0, resetTime: null },
          { window: 'weekly', disabled: true, remaining_fraction: 0.5 },
        ],
      },
    ];
    let version = '1.5.21';
    const command = vi.fn(async (_file: string, args: readonly string[]) =>
      args[0] === '--version'
        ? version
        : JSON.stringify({
            status: 'SUCCESS',
            command: { name: 'usage', data: { groups } },
            response: 'private',
          }),
    );
    const read = () => collectProviderUsage(deps({ env, command }));
    expect((await read()).at(-1)).toMatchObject({ id: 'antigravity', windows: [] });
    expect(command).toHaveBeenCalledTimes(1);
    version = '1.5.22';
    const providers = await read();
    const expected = [
      {
        label: 'Gemini Models',
        windows: [
          { id: '5h', usedPercent: 34.7, resetsAt: '2027-01-01T00:00:00.000Z' },
          { id: 'week', usedPercent: 0, resetsAt: null },
        ],
      },
      { label: 'Claude', windows: [{ id: '5h', usedPercent: 100, resetsAt: null }] },
    ];
    expect(providers.at(-1)).toMatchObject({ state: 'ok', groups: expected });
    expect(antigravityUsageGroups({ groups })).toEqual(expected);
    expect(parseProviderUsageList({ providers })).toEqual({ success: true, data: { providers } });
    expect(JSON.stringify(providers)).not.toContain('private');
    expect(command).toHaveBeenLastCalledWith(
      binary,
      ['usage', '--json'],
      expect.objectContaining({
        HOME: path.join(dir, 'acp', '_home'),
        XDG_CONFIG_HOME: path.join(dir, 'acp', '_config'),
        NO_BROWSER: 'true',
        AGY_CLI_DISABLE_AUTO_UPDATE: 'true',
      }),
      path.join(dir, 'acp', '_models'),
    );
  });

  it('does not infer an allowance from missing values, errors or unrelated agy commands', () => {
    const groups = [
      {
        name: 'Gemini',
        buckets: [
          { window: '5h' },
          { window: 'weekly', remaining_fraction: -1 },
          { window: '5h', remaining_fraction: 1.5 },
          { window: 'other', remaining_fraction: 0.1 },
        ],
      },
    ];
    expect(antigravityUsageGroups({ groups })).toEqual([]);
    const data = {
      groups: [{ name: 'Claude', buckets: [{ window: '5h', remaining_fraction: 0 }] }],
    };
    expect(antigravityUsageGroups({ status: 'ERROR', command: { name: 'usage', data } })).toEqual(
      [],
    );
    expect(
      antigravityUsageGroups({ status: 'SUCCESS', command: { name: 'models', data } }),
    ).toEqual([]);
  });

  it('answers a 403 from the Go API with no subscription rather than a sign-in prompt', async () => {
    const fetch = vi.fn(async (input: string | URL | Request) =>
      String(input).includes('opencode.ai')
        ? new Response('', { status: 403 })
        : new Response('', { status: 401 }),
    ) as unknown as typeof fetch;
    const command = vi.fn(async (_file: string, args: readonly string[]) => {
      if (args[0] === 'service') {
        return 'http://127.0.0.1:49374\n';
      }
      if (args[0] === 'auth') {
        return JSON.stringify([
          { integrationID: 'opencode-go', active: true, value: { type: 'key', key: 'go-secret' } },
        ]);
      }
      return '';
    }) as unknown as CommandRunner;

    const providers = await collectProviderUsage(deps({ fetch, command }));
    expect(providers.find((provider) => provider.id === 'opencode')).toMatchObject({
      state: 'unavailable',
      windows: [],
      message: 'No OpenCode Go subscription',
    });
  });
});

describe('the Claude Code sign-in the usage reader uses', () => {
  const hour = 3600 * 1000;
  const credential = (token: string, accessIn: number, loginIn: number) =>
    JSON.stringify({
      claudeAiOauth: {
        accessToken: token,
        expiresAt: Date.now() + accessIn,
        refreshTokenExpiresAt: Date.now() + loginIn,
      },
    });
  const homeWith = (name: string, file: string | null): string => {
    const home = path.join(scratch, name);
    mkdirSync(path.join(home, '.claude'), { recursive: true });
    if (file !== null) {
      writeFileSync(path.join(home, '.claude', '.credentials.json'), file);
    }
    return home;
  };
  const bearers: string[] = [];
  const usage = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
    bearers.push((init?.headers as Record<string, string>).authorization ?? '');
    return Response.json(claudeBody);
  }) as unknown as typeof fetch;
  const claudeOf = async (local: Partial<ProviderUsageDeps>) => {
    bearers.length = 0;
    const providers = await collectProviderUsage(deps({ fetch: usage, ...local }));
    return providers.find((provider) => provider.id === 'claude');
  };

  it('distinguishes a successful account check without limits from an outage', async () => {
    const home = homeWith('claude-no-quota', credential('file-secret', hour, 24 * hour));
    const withoutLimits = await claudeOf({ home, fetch: async () => Response.json({}) });
    expect(withoutLimits).toMatchObject({ state: 'unavailable', signedIn: true, windows: [] });
    const outage = await claudeOf({ home, fetch: async () => new Response('', { status: 503 }) });
    expect(outage?.state).toBe('unavailable');
    expect(outage?.signedIn).not.toBe(true);
  });

  it("reads the keychain sign-in named after the gateway's user, as Claude Code does", async () => {
    const command = vi.fn(async (_file: string, args: readonly string[]) => {
      if (args[0] === 'find-generic-password') {
        return credential('keychain-secret', hour, 24 * hour);
      }
      throw new Error('no command');
    }) as unknown as CommandRunner;
    const home = homeWith('claude-keychain', credential('file-secret', hour, 24 * hour));

    expect(await claudeOf({ home, command })).toMatchObject({ state: 'ok' });
    expect(bearers).toEqual(['Bearer keychain-secret']);
    const keychainRead = (command as unknown as ReturnType<typeof vi.fn>).mock.calls.find(
      (call) => (call[1] as readonly string[])[0] === 'find-generic-password',
    );
    expect(keychainRead?.[1]).toEqual([
      'find-generic-password',
      '-a',
      'owner',
      '-s',
      'Claude Code-credentials',
      '-w',
    ]);
  });

  it('reads the plaintext file when the gateway has no user, as Claude Code does', async () => {
    const command = vi.fn(async () => credential('keychain-secret', hour, 24 * hour));
    const home = homeWith('claude-no-user', credential('file-secret', hour, 24 * hour));

    expect(
      await claudeOf({
        home,
        command: command as unknown as CommandRunner,
        env: { PATH: bin },
      }),
    ).toMatchObject({ state: 'ok' });
    expect(bearers).toEqual(['Bearer file-secret']);
    expect(command).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.arrayContaining(['find-generic-password']),
      expect.anything(),
    );
  });

  it('says a sign-in whose login ran out is expired, and never sends its token', async () => {
    const home = homeWith('claude-login-expired', credential('file-secret', -hour, -hour));

    expect(await claudeOf({ home })).toMatchObject({
      state: 'signed-out',
      windows: [],
      message: 'Claude Code sign-in expired',
    });
    expect(bearers).toEqual([]);
  });

  it('waits for Claude Code to renew a token that ran out, instead of offering a sign-in', async () => {
    const home = homeWith('claude-token-expired', credential('file-secret', -hour, 24 * hour));

    expect(await claudeOf({ home })).toMatchObject({
      state: 'unavailable',
      windows: [],
      message: 'Shows again once Claude Code renews its token on its next turn',
    });
    expect(bearers).toEqual([]);
  });

  it('has Claude Code renew a token that ran out, then reads the renewed one', async () => {
    const home = homeWith('claude-token-renewed', credential('old-secret', -hour, 24 * hour));
    const renewClaude = vi.fn(async () => {
      writeFileSync(
        path.join(home, '.claude', '.credentials.json'),
        credential('renewed-secret', 8 * hour, 24 * hour),
      );
    });

    expect(await claudeOf({ home, env: { PATH: bin }, renewClaude })).toMatchObject({
      state: 'ok',
    });
    expect(renewClaude).toHaveBeenCalledTimes(1);
    expect(bearers).toEqual(['Bearer renewed-secret']);
  });

  it.each([
    ['fails', async () => Promise.reject(new Error('offline'))],
    ['leaves the token as it was', async () => false],
  ])('never sends a token Claude Code could not renew, when renewal %s', async (_, renew) => {
    const home = homeWith('claude-token-not-renewed', credential('old-secret', -hour, 24 * hour));
    const renewClaude = vi.fn(renew);

    expect(await claudeOf({ home, env: { PATH: bin }, renewClaude })).toMatchObject({
      state: 'unavailable',
      message: 'Shows again once Claude Code renews its token on its next turn',
    });
    expect(renewClaude).toHaveBeenCalledTimes(1);
    expect(bearers).toEqual([]);
  });

  it('asks for no renewal while the token is still good, nor once the login ran out', async () => {
    const renewClaude = vi.fn(async () => undefined);
    const fresh = homeWith('claude-token-good', credential('good-secret', hour, 24 * hour));
    const gone = homeWith('claude-login-gone', credential('old-secret', -hour, -hour));

    expect(await claudeOf({ home: fresh, env: { PATH: bin }, renewClaude })).toMatchObject({
      state: 'ok',
    });
    expect(await claudeOf({ home: gone, env: { PATH: bin }, renewClaude })).toMatchObject({
      state: 'signed-out',
    });
    expect(renewClaude).not.toHaveBeenCalled();
  });
});
