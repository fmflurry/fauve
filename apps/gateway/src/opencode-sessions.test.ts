import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { OpenCodeService } from './opencode-service.js';
import {
  activeSessions,
  golemSession,
  interruptStaleSessions,
  sessionDirectories,
} from './opencode-sessions.js';

const root = '/Users/dev-user/.fauve/acp';
const service: OpenCodeService = {
  id: 'svc_1',
  pid: 1171,
  url: 'http://127.0.0.1:49374',
  password: 'secret',
};

type Call = { readonly url: string; readonly init: RequestInit | undefined };

function fakeFetch(inputs: {
  active: unknown;
  sessions?: unknown;
  session?: (sessionId: string) => string | null;
  onInterrupt?: (sessionId: string) => Response;
  calls?: Call[];
}): typeof fetch {
  return (async (input, init) => {
    const url = String(input);
    inputs.calls?.push({ url, init });
    if (url.endsWith('/api/session/active')) {
      return Response.json(inputs.active);
    }
    if (url.includes('/api/session?limit=')) {
      return Response.json(inputs.sessions ?? { data: [] });
    }
    const interrupt = /\/api\/session\/([^/]+)\/interrupt\?resume=false$/.exec(url);
    if (interrupt) {
      return (
        inputs.onInterrupt?.(decodeURIComponent(interrupt[1])) ??
        Response.json({ interrupted: true })
      );
    }
    const one = /\/api\/session\/([^/]+)$/.exec(url);
    if (one) {
      const directory = inputs.session?.(decodeURIComponent(one[1])) ?? null;
      return directory === null
        ? new Response('not found', { status: 404 })
        : Response.json({ data: { id: decodeURIComponent(one[1]), location: { directory } } });
    }
    return new Response('not found', { status: 404 });
  }) as typeof fetch;
}

function sessions(entries: Record<string, string>): unknown {
  return {
    data: Object.entries(entries).map(([id, directory]) => ({
      id,
      location: { directory },
    })),
  };
}

describe('OpenCode resumed sessions', () => {
  it('interrupts an unheld session, keeps one a running turn holds, and leaves other folders', async () => {
    const calls: Call[] = [];
    const directories = new Map<string, string>();
    const result = await interruptStaleSessions({
      service,
      root,
      keep: (sessionId) => sessionId === 'ses_held',
      directories,
      fetch: fakeFetch({
        active: {
          data: { ses_orphan: { type: 'running' }, ses_held: { type: 'running' } },
        },
        session: (sessionId) =>
          sessionId === 'ses_orphan' ? path.join(root, 'bot-a') : path.join(root, 'bot-b'),
        calls,
      }),
    });

    expect(result).toEqual({ active: 2, interrupted: 1, kept: 1, skipped: 0, failed: 0 });
    expect(directories.get('ses_orphan')).toBe(path.join(root, 'bot-a'));
    expect(directories.get('ses_held')).toBe(path.join(root, 'bot-b'));
    const interrupts = calls.filter((call) => call.url.includes('/interrupt'));
    expect(interrupts.map((call) => call.url)).toEqual([
      `${service.url}/api/session/ses_orphan/interrupt?resume=false`,
    ]);
    expect(interrupts[0]?.init?.method).toBe('POST');
    expect(new Headers(interrupts[0]?.init?.headers).get('authorization')).toBe(
      `Basic ${Buffer.from('opencode:secret').toString('base64')}`,
    );
  });

  it('leaves a session from another folder, or with no folder, untouched', async () => {
    const calls: Call[] = [];
    const result = await interruptStaleSessions({
      service,
      root,
      keep: () => false,
      fetch: fakeFetch({
        active: {
          data: {
            ses_owner: { type: 'running' },
            ses_unknown: { type: 'running' },
            ses_models: { type: 'running' },
          },
        },
        session: (sessionId) =>
          sessionId === 'ses_owner'
            ? '/Users/dev-user/fauve'
            : sessionId === 'ses_models'
              ? path.join(root, '_models')
              : null,
        calls,
      }),
    });

    expect(result).toEqual({ active: 3, interrupted: 0, kept: 0, skipped: 3, failed: 0 });
    expect(calls.some((call) => call.url.includes('/interrupt'))).toBe(false);
  });

  it('keeps interrupting the rest when one call fails', async () => {
    const interrupted: string[] = [];
    const result = await interruptStaleSessions({
      service,
      root,
      keep: () => false,
      fetch: fakeFetch({
        active: {
          data: { ses_a: { type: 'running' }, ses_b: { type: 'running' } },
        },
        session: (sessionId) => path.join(root, `bot-${sessionId.slice(-1)}`),
        onInterrupt: (sessionId) => {
          if (sessionId === 'ses_a') {
            return new Response('no', { status: 500 });
          }
          interrupted.push(sessionId);
          return Response.json({ interrupted: true });
        },
      }),
    });

    expect(result).toEqual({ active: 2, interrupted: 1, kept: 0, skipped: 0, failed: 1 });
    expect(interrupted).toEqual(['ses_b']);
  });

  it('stops after one request when the service resumed nothing', async () => {
    const calls: Call[] = [];
    const result = await interruptStaleSessions({
      service,
      root,
      keep: () => false,
      fetch: fakeFetch({ active: { data: {} }, calls }),
    });

    expect(result).toEqual({ active: 0, interrupted: 0, kept: 0, skipped: 0, failed: 0 });
    expect(calls).toHaveLength(1);
  });

  it('reads the folders of many sessions in one list page and remembers them', async () => {
    const ids = Array.from({ length: 51 }, (_, index) => `ses_${String(index).padStart(3, '0')}`);
    const active = {
      data: Object.fromEntries(ids.map((id) => [id, { type: 'running' }])),
    };
    const page = sessions(
      Object.fromEntries(ids.map((id) => [id, path.join(root, `bot-${id.slice(-3)}`)])),
    );
    const calls: Call[] = [];
    const directories = new Map<string, string>();
    const fetch = fakeFetch({ active, sessions: page, calls });

    const first = await interruptStaleSessions({
      service,
      root,
      keep: (sessionId) => sessionId === 'ses_000',
      directories,
      fetch,
    });
    expect(first).toEqual({ active: 51, interrupted: 50, kept: 1, skipped: 0, failed: 0 });
    expect(calls.filter((call) => call.url.includes('/api/session?limit='))).toHaveLength(1);
    expect(calls.filter((call) => /\/api\/session\/ses_\d+$/.test(call.url))).toHaveLength(0);

    const second = await interruptStaleSessions({
      service,
      root,
      keep: () => true,
      directories,
      fetch,
    });
    expect(second).toEqual({ active: 51, interrupted: 0, kept: 51, skipped: 0, failed: 0 });
    expect(calls.filter((call) => call.url.includes('/api/session?limit='))).toHaveLength(1);
  });

  it('reads the active and folder shapes the service answers', () => {
    expect(
      activeSessions({ data: { ses_a: { type: 'running' }, nope: { type: 'running' } } }),
    ).toEqual(['ses_a']);
    expect(activeSessions({ data: [] })).toEqual([]);
    expect(activeSessions(null)).toEqual([]);
    expect(
      sessionDirectories({
        data: [
          { id: 'ses_a', location: { directory: '/one' } },
          { id: 'ses_b' },
          { id: 'nope', location: { directory: '/two' } },
        ],
      }),
    ).toEqual(new Map([['ses_a', '/one']]));
  });

  it('recognises only the gateway bot folders under its ACP root', () => {
    expect(golemSession(path.join(root, 'bot-a'), root)).toBe(true);
    expect(golemSession(path.join(root, '9f1c'), root)).toBe(true);
    expect(golemSession(root, root)).toBe(false);
    expect(golemSession(path.join(root, '_models'), root)).toBe(false);
    expect(golemSession(path.join(root, 'bot-a', 'nested'), root)).toBe(false);
    expect(golemSession('/Users/dev-user/fauve', root)).toBe(false);
    expect(golemSession('/Users/dev-user/.fauve/acp-evil/bot-a', root)).toBe(false);
    expect(golemSession(null, root)).toBe(false);
  });
});
