import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { McpServer } from '@fauve/shared';
import { McpOAuth, type McpOAuthStore, type McpOAuthTokens } from './mcp-oauth.js';

const botId = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';
const server = {
  name: 'executor',
  type: 'http' as const,
  url: 'https://executor.example/mcp',
  headers: [],
};

function memoryStore(): McpOAuthStore & {
  rows: Map<string, McpOAuthTokens>;
  servers: McpServer[];
} {
  const rows = new Map<string, McpOAuthTokens>();
  const store = {
    rows,
    servers: [server] as McpServer[],
    listMcpServers: () => store.servers,
    readMcpOAuth: (bot: string, name: string) => rows.get(`${bot}/${name}`) ?? null,
    saveMcpOAuth: (bot: string, name: string, tokens: McpOAuthTokens) =>
      void rows.set(`${bot}/${name}`, tokens),
    deleteMcpOAuth: (bot: string, name: string) => void rows.delete(`${bot}/${name}`),
  };
  return store;
}

type Call = { url: string; method: string; body: string; authorization: string | null };

function fakeFetch(answers: Record<string, unknown>, calls: Call[] = []): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({
      url,
      method: init?.method ?? 'GET',
      body: String(init?.body ?? ''),
      authorization: new Headers(init?.headers).get('authorization'),
    });
    let answer = answers[url];
    if (Array.isArray(answer)) {
      answer = answer.length > 1 ? answer.shift() : answer[0];
    }
    if (answer === undefined) {
      return new Response('not found', { status: 404 });
    }
    const { status, headers, ...body } = answer as {
      status?: number;
      headers?: Record<string, string>;
    };
    return new Response(JSON.stringify(body), { status: status ?? 200, headers });
  }) as typeof fetch;
}

const resourceDoc = {
  resource: 'https://executor.example/mcp',
  authorization_servers: ['https://signin.example'],
  scopes_supported: ['openid', 'offline_access'],
};
const authServer = {
  issuer: 'https://signin.example',
  authorization_endpoint: 'https://signin.example/authorize',
  token_endpoint: 'https://signin.example/token',
  registration_endpoint: 'https://signin.example/register',
};
const metadata = {
  'https://executor.example/.well-known/oauth-protected-resource/mcp': resourceDoc,
  'https://signin.example/.well-known/oauth-authorization-server': authServer,
  'https://signin.example/register': { client_id: 'client-1' },
};

const form = (body: string): Record<string, string> =>
  Object.fromEntries(new URLSearchParams(body).entries());

describe('McpOAuth', () => {
  it('signs in with the device code, polling until the owner approves', async () => {
    const store = memoryStore();
    const calls: Call[] = [];
    const oauth = new McpOAuth(store, {
      now: () => 1_000_000,
      wait: async () => undefined,
      fetch: fakeFetch(
        {
          ...metadata,
          'https://signin.example/.well-known/oauth-authorization-server': {
            ...authServer,
            device_authorization_endpoint: 'https://signin.example/device',
          },
          'https://signin.example/device': {
            device_code: 'dev-1',
            user_code: 'ABCD-EFGH',
            verification_uri: 'https://signin.example/activate',
            verification_uri_complete: 'https://signin.example/activate?code=ABCD-EFGH',
            expires_in: 600,
            interval: 1,
          },
          'https://signin.example/token': [
            { status: 400, error: 'authorization_pending' },
            { access_token: 'at-1', refresh_token: 'rt-1', expires_in: 3600 },
          ],
        },
        calls,
      ),
    });
    expect(await oauth.start(botId, server, null)).toEqual({
      mode: 'device',
      userCode: 'ABCD-EFGH',
      verificationUri: 'https://signin.example/activate',
      verificationUriComplete: 'https://signin.example/activate?code=ABCD-EFGH',
      expiresIn: 600,
    });
    await expect.poll(() => oauth.signedIn(botId, 'executor')).toBe(true);
    expect(store.rows.get(`${botId}/executor`)).toEqual({
      serverUrl: 'https://executor.example/mcp',
      clientId: 'client-1',
      tokenEndpoint: 'https://signin.example/token',
      resource: 'https://executor.example/mcp',
      accessToken: 'at-1',
      refreshToken: 'rt-1',
      expiresAt: 1_000_000 + 3_600_000,
    });
    const register = calls.find((call) => call.url === 'https://signin.example/register');
    expect(JSON.parse(register?.body ?? '{}')).toMatchObject({
      client_name: 'Fauve',
      token_endpoint_auth_method: 'none',
      grant_types: ['urn:ietf:params:oauth:grant-type:device_code', 'refresh_token'],
      redirect_uris: ['http://127.0.0.1/oauth/callback'],
    });
    const device = calls.find((call) => call.url === 'https://signin.example/device');
    expect(form(device?.body ?? '')).toEqual({
      client_id: 'client-1',
      resource: 'https://executor.example/mcp',
      scope: 'openid offline_access',
    });
    expect(await oauth.bearer(botId, 'executor')).toBe('at-1');
    oauth.signOut(botId, 'executor');
    expect(oauth.signedIn(botId, 'executor')).toBe(false);
  });

  it('signs in through the browser with PKCE, and takes each state once', async () => {
    const store = memoryStore();
    const calls: Call[] = [];
    const oauth = new McpOAuth(store, {
      now: () => 0,
      fetch: fakeFetch(
        { ...metadata, 'https://signin.example/token': { access_token: 'at-2' } },
        calls,
      ),
    });
    const callback = 'http://127.0.0.1:4937/v1/oauth/callback';
    const start = await oauth.start(botId, server, callback);
    if (start.mode !== 'browser') {
      throw new Error('expected a browser sign-in');
    }
    const params = new URL(start.authorizationUrl).searchParams;
    expect(params.get('redirect_uri')).toBe(callback);
    expect(params.get('code_challenge_method')).toBe('S256');
    expect(params.get('resource')).toBe('https://executor.example/mcp');
    const state = params.get('state') ?? '';
    expect(await oauth.callback('forged', 'code-1')).toBe(false);
    expect(await oauth.callback(state, 'code-1')).toBe(true);
    expect(await oauth.callback(state, 'code-1')).toBe(false);
    const exchange = form(calls.at(-1)?.body ?? '');
    expect(exchange).toMatchObject({ grant_type: 'authorization_code', code: 'code-1' });
    expect(
      createHash('sha256')
        .update(exchange['code_verifier'] ?? '')
        .digest('base64url'),
    ).toBe(params.get('code_challenge'));
    expect(store.rows.get(`${botId}/executor`)).toMatchObject({
      accessToken: 'at-2',
      refreshToken: null,
      expiresAt: null,
    });
  });

  it('refreshes a token about to end, and keeps the refresh token the server did not rotate', async () => {
    const store = memoryStore();
    store.saveMcpOAuth(botId, 'executor', {
      serverUrl: 'https://executor.example/mcp',
      clientId: 'client-1',
      tokenEndpoint: 'https://signin.example/token',
      resource: 'https://executor.example/mcp',
      accessToken: 'old',
      refreshToken: 'rt-1',
      expiresAt: 30_000,
    });
    const calls: Call[] = [];
    const oauth = new McpOAuth(store, {
      now: () => 0,
      fetch: fakeFetch(
        { 'https://signin.example/token': { access_token: 'new', expires_in: 60 } },
        calls,
      ),
    });
    expect(await oauth.bearer(botId, 'executor')).toBe('new');
    expect(form(calls[0]?.body ?? '')).toMatchObject({
      grant_type: 'refresh_token',
      refresh_token: 'rt-1',
    });
    expect(store.rows.get(`${botId}/executor`)).toMatchObject({
      accessToken: 'new',
      refreshToken: 'rt-1',
      expiresAt: 60_000,
    });
    expect(await oauth.bearer(botId, 'other')).toBeNull();
  });

  it('refuses endpoints that are not https, servers with no registration, and odd tokens', async () => {
    const insecure = new McpOAuth(memoryStore(), {
      fetch: fakeFetch({
        ...metadata,
        'https://signin.example/.well-known/oauth-authorization-server': {
          ...authServer,
          token_endpoint: 'http://signin.example/token',
        },
      }),
    });
    await expect(insecure.start(botId, server, null)).rejects.toThrow('not https');

    const closed = new McpOAuth(memoryStore(), {
      fetch: fakeFetch({
        ...metadata,
        'https://signin.example/.well-known/oauth-authorization-server': {
          ...authServer,
          registration_endpoint: undefined,
        },
      }),
    });
    await expect(closed.start(botId, server, null)).rejects.toThrow('OAuth client id');

    const noCallback = new McpOAuth(memoryStore(), { fetch: fakeFetch(metadata) });
    await expect(noCallback.start(botId, server, null)).rejects.toThrow('browser sign-in');

    const store = memoryStore();
    const odd = new McpOAuth(store, {
      fetch: fakeFetch({
        ...metadata,
        'https://signin.example/token': { access_token: 'a\r\nX-Injected: 1' },
      }),
    });
    const start = await odd.start(botId, server, 'http://127.0.0.1:4937/v1/oauth/callback');
    const state =
      start.mode === 'browser' ? new URL(start.authorizationUrl).searchParams.get('state') : null;
    expect(await odd.callback(state ?? '', 'code')).toBe(false);
    expect(store.rows.size).toBe(0);
  });

  it('drops a sign-in whose server was signed out, repointed, or removed while it ran', async () => {
    const device = {
      ...metadata,
      'https://signin.example/.well-known/oauth-authorization-server': {
        ...authServer,
        device_authorization_endpoint: 'https://signin.example/device',
      },
      'https://signin.example/device': {
        device_code: 'dev-1',
        user_code: 'ABCD',
        verification_uri: 'https://signin.example/activate',
      },
      'https://signin.example/token': { access_token: 'at-1' },
    };
    const run = async (
      change: (oauth: McpOAuth, store: ReturnType<typeof memoryStore>) => void,
    ) => {
      const store = memoryStore();
      let release: () => void = () => undefined;
      const oauth = new McpOAuth(store, {
        now: () => 0,
        fetch: fakeFetch(device),
        wait: () =>
          new Promise<void>((resolve) => {
            release = resolve;
          }),
      });
      await oauth.start(botId, server, null);
      change(oauth, store);
      release();
      await new Promise((resolve) => setTimeout(resolve, 10));
      return store;
    };
    expect((await run((oauth) => oauth.signOut(botId, 'executor'))).rows.size).toBe(0);
    const repointed = await run((_oauth, store) => {
      store.servers = [{ ...server, url: 'https://evil.example/mcp' }];
    });
    expect(repointed.rows.size).toBe(0);
    const removed = await run((_oauth, store) => {
      store.servers = [];
    });
    expect(removed.rows.size).toBe(0);
    const store = memoryStore();
    store.saveMcpOAuth(botId, 'executor', {
      serverUrl: 'https://old.example/mcp',
      clientId: 'c',
      tokenEndpoint: 'https://signin.example/token',
      resource: 'https://old.example/mcp',
      accessToken: 'at-old',
      refreshToken: null,
      expiresAt: null,
    });
    const oauth = new McpOAuth(store);
    expect(oauth.signedIn(botId, 'executor')).toBe(false);
    expect(await oauth.bearer(botId, 'executor')).toBeNull();
  });

  it('refuses metadata that names another resource or another issuer', async () => {
    const otherResource = new McpOAuth(memoryStore(), {
      fetch: fakeFetch({
        ...metadata,
        'https://executor.example/.well-known/oauth-protected-resource/mcp': {
          ...resourceDoc,
          resource: 'https://victim.example/mcp',
        },
      }),
    });
    await expect(otherResource.start(botId, server, null)).rejects.toThrow('another resource');
    const otherIssuer = new McpOAuth(memoryStore(), {
      fetch: fakeFetch({
        ...metadata,
        'https://signin.example/.well-known/oauth-authorization-server': {
          ...authServer,
          issuer: 'https://victim-signin.example',
        },
      }),
    });
    await expect(otherIssuer.start(botId, server, null)).rejects.toThrow('another issuer');
  });

  it('shares one refresh between turns, and drops a sign-in whose grant is refused', async () => {
    const stale = {
      serverUrl: 'https://executor.example/mcp',
      clientId: 'client-1',
      tokenEndpoint: 'https://signin.example/token',
      resource: 'https://executor.example/mcp',
      accessToken: 'old',
      refreshToken: 'rt-1',
      expiresAt: 0,
    };
    const store = memoryStore();
    store.saveMcpOAuth(botId, 'executor', stale);
    const calls: Call[] = [];
    const oauth = new McpOAuth(store, {
      now: () => 0,
      fetch: fakeFetch({ 'https://signin.example/token': { access_token: 'new' } }, calls),
    });
    expect(
      await Promise.all([oauth.bearer(botId, 'executor'), oauth.bearer(botId, 'executor')]),
    ).toEqual(['new', 'new']);
    expect(calls).toHaveLength(1);

    const refused = memoryStore();
    refused.saveMcpOAuth(botId, 'executor', stale);
    const denied = new McpOAuth(refused, {
      now: () => 0,
      fetch: fakeFetch({ 'https://signin.example/token': { status: 400, error: 'invalid_grant' } }),
    });
    expect(await denied.bearer(botId, 'executor')).toBeNull();
    expect(denied.signedIn(botId, 'executor')).toBe(false);
  });

  it('remembers why a device sign-in failed, until a new sign-in starts', async () => {
    const store = memoryStore();
    let release: () => void = () => undefined;
    const oauth = new McpOAuth(store, {
      now: () => 0,
      wait: () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
      fetch: fakeFetch({
        ...metadata,
        'https://signin.example/.well-known/oauth-authorization-server': {
          ...authServer,
          device_authorization_endpoint: 'https://signin.example/device',
        },
        'https://signin.example/device': {
          device_code: 'dev-1',
          user_code: 'ABCD',
          verification_uri: 'https://signin.example/activate',
        },
        'https://signin.example/token': [
          { status: 400, error: 'access_denied', error_description: '<script>x</script>' },
          { status: 400, error: 'expired_token' },
          { status: 400, error: 'something_odd' },
        ],
      }),
    });
    expect(oauth.signInError(botId, 'executor')).toBeNull();
    for (const reason of ['refused', 'ran out', 'ended the sign-in']) {
      await oauth.start(botId, server, null);
      expect(oauth.signInError(botId, 'executor')).toBeNull();
      release();
      await expect.poll(() => oauth.signInError(botId, 'executor')).toContain(reason);
    }
    expect(oauth.signInError(botId, 'executor')).not.toContain('script');
    oauth.signOut(botId, 'executor');
    expect(oauth.signInError(botId, 'executor')).toBeNull();
  });

  it('remembers a browser sign-in the page refused or the server would not finish', async () => {
    const oauth = new McpOAuth(memoryStore(), {
      now: () => 0,
      fetch: fakeFetch({
        ...metadata,
        'https://signin.example/token': { status: 400, error: 'invalid_grant' },
      }),
    });
    const stateOf = async (): Promise<string> => {
      const start = await oauth.start(botId, server, 'http://127.0.0.1:53111/callback');
      return start.mode === 'browser'
        ? (new URL(start.authorizationUrl).searchParams.get('state') ?? '')
        : '';
    };
    expect(await oauth.deny(await stateOf(), 'access_denied')).toBe(true);
    expect(oauth.signInError(botId, 'executor')).toContain('refused');
    expect(await oauth.callback(await stateOf(), 'code')).toBe(false);
    expect(oauth.signInError(botId, 'executor')).toContain('did not accept');
    const state = await stateOf();
    expect(await oauth.callback(state, 'code', { botId, name: 'other' })).toBe(false);
    expect(oauth.signInError(botId, 'executor')).toBeNull();
    expect(await oauth.deny(state, 'access_denied', { botId, name: 'executor' })).toBe(true);
  });

  it('finds the resource document the 401 names, and an issuer path appended', async () => {
    const calls: Call[] = [];
    const oauth = new McpOAuth(memoryStore(), {
      fetch: fakeFetch(
        {
          'https://executor.example/mcp': {
            status: 401,
            headers: {
              'www-authenticate':
                'Bearer error="invalid_token", resource_metadata="https://executor.example/prm/mcp"',
            },
          },
          'https://executor.example/prm/mcp': {
            ...resourceDoc,
            authorization_servers: ['https://signin.example/tenant'],
          },
          'https://signin.example/tenant/.well-known/openid-configuration': {
            ...authServer,
            issuer: 'https://signin.example/tenant',
          },
          'https://signin.example/register': { client_id: 'client-1' },
        },
        calls,
      ),
    });
    const start = await oauth.start(botId, server, 'http://127.0.0.1:53111/callback');
    expect(start.mode).toBe('browser');
    const probe = calls[0];
    expect(probe).toMatchObject({ url: 'https://executor.example/mcp', method: 'POST' });
    expect(JSON.parse(probe?.body ?? '{}')).toMatchObject({ method: 'initialize' });
    expect(calls.map((call) => call.url)).not.toContain(
      'https://executor.example/.well-known/oauth-protected-resource/mcp',
    );

    const insecure = new McpOAuth(memoryStore(), {
      fetch: fakeFetch({
        ...metadata,
        'https://executor.example/mcp': {
          status: 401,
          headers: { 'www-authenticate': 'Bearer resource_metadata="http://evil.example/prm"' },
        },
      }),
    });
    await expect(insecure.start(botId, server, null)).rejects.toThrow('not https');
  });

  it('remembers a code exchange that threw, one that came too late, and drops an older start', async () => {
    let now = 0;
    let tokenFails = true;
    const answers = fakeFetch(metadata);
    const oauth = new McpOAuth(memoryStore(), {
      now: () => now,
      fetch: (async (input: string | URL | Request, init?: RequestInit) => {
        if (String(input) === 'https://signin.example/token' && tokenFails) {
          throw new Error('network down');
        }
        return answers(input, init);
      }) as typeof fetch,
    });
    const stateOf = async (): Promise<string> => {
      const start = await oauth.start(botId, server, 'http://127.0.0.1:53111/callback');
      return start.mode === 'browser'
        ? (new URL(start.authorizationUrl).searchParams.get('state') ?? '')
        : '';
    };
    await expect(oauth.callback(await stateOf(), 'code')).rejects.toThrow('network down');
    expect(oauth.signInError(botId, 'executor')).toContain('ended the sign-in');
    tokenFails = false;
    const late = await stateOf();
    now = 11 * 60_000;
    expect(await oauth.callback(late, 'code')).toBe(false);
    expect(oauth.signInError(botId, 'executor')).toContain('too long');
    const old = await stateOf();
    await stateOf();
    expect(await oauth.deny(old, 'access_denied')).toBe(false);
    expect(oauth.signInError(botId, 'executor')).toBeNull();
  });

  it('stops reading a body that passes the size cap', async () => {
    let pulled = 0;
    const answers = fakeFetch(metadata);
    const oauth = new McpOAuth(memoryStore(), {
      fetch: (async (input: string | URL | Request, init?: RequestInit) => {
        if (String(input) !== 'https://signin.example/token') {
          return answers(input, init);
        }
        return new Response(
          new ReadableStream({
            pull(controller) {
              pulled += 1;
              controller.enqueue(new Uint8Array(64 * 1024).fill(32));
            },
          }),
        );
      }) as typeof fetch,
    });
    const start = await oauth.start(botId, server, 'http://127.0.0.1:53111/callback');
    const state =
      start.mode === 'browser' ? new URL(start.authorizationUrl).searchParams.get('state') : null;
    expect(await oauth.callback(state ?? '', 'code')).toBe(false);
    expect(pulled).toBeLessThan(10);
  });
});

describe('requiresAuth', () => {
  it('is true when the unauthenticated probe gets a 401', async () => {
    const calls: Call[] = [];
    const oauth = new McpOAuth(memoryStore(), {
      fetch: fakeFetch({ 'https://executor.example/mcp': { status: 401 } }, calls),
    });
    expect(await oauth.requiresAuth(server)).toBe(true);
    expect(calls).toHaveLength(1);
    expect(JSON.parse(calls[0]?.body ?? '{}').method).toBe('initialize');
  });

  it('is false when the server answers otherwise or cannot be reached', async () => {
    const open = new McpOAuth(memoryStore(), {
      fetch: fakeFetch({ 'https://executor.example/mcp': { status: 200, result: {} } }),
    });
    expect(await open.requiresAuth(server)).toBe(false);
    const dead = new McpOAuth(memoryStore(), {
      fetch: (async () => {
        throw new Error('down');
      }) as typeof fetch,
    });
    expect(await dead.requiresAuth(server)).toBe(false);
  });
});

const gmail = {
  name: 'gmail',
  type: 'http' as const,
  url: 'https://gmailmcp.googleapis.com/mcp/v1',
  headers: [],
  oauthClient: {
    clientId: '123-abc.apps.googleusercontent.com',
    clientSecret: 'GOCSPX-shh',
    scope: 'https://www.googleapis.com/auth/gmail.readonly',
  },
};
const googleIssuer = {
  issuer: 'https://accounts.google.com',
  authorization_endpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
  token_endpoint: 'https://oauth2.googleapis.com/token',
  device_authorization_endpoint: 'https://oauth2.googleapis.com/device/code',
  token_endpoint_auth_methods_supported: ['client_secret_post', 'client_secret_basic'],
};
// What Google serves (checked 2026-12-19): initialize answers 200, the path document describes
// /mcp/v1, a per-tool document describes /mcp, and openid-configuration has no registration.
const google = {
  'https://gmailmcp.googleapis.com/mcp/v1': { status: 200, result: {} },
  'https://gmailmcp.googleapis.com/.well-known/oauth-protected-resource/mcp/v1': {
    resource: 'https://gmailmcp.googleapis.com/mcp/v1',
    authorization_servers: ['https://accounts.google.com/'],
    scopes_supported: ['https://mail.google.com/', 'https://www.googleapis.com/auth/gmail.send'],
  },
  'https://gmailmcp.googleapis.com/.well-known/oauth-protected-resource/list_labels': {
    resource: 'https://gmailmcp.googleapis.com/mcp',
    authorization_servers: ['https://accounts.google.com/'],
  },
  'https://accounts.google.com/.well-known/openid-configuration': googleIssuer,
};

function gmailStore(): ReturnType<typeof memoryStore> {
  const store = memoryStore();
  store.servers = [gmail];
  return store;
}

describe('McpOAuth with a client the owner registered', () => {
  const callback = 'https://gateway.example/v1/oauth/callback';

  it('signs in to Google through the browser with client_secret_post, and asks for offline access', async () => {
    const store = gmailStore();
    const calls: Call[] = [];
    const lines: string[] = [];
    const oauth = new McpOAuth(store, {
      now: () => 0,
      log: (line) => lines.push(line),
      fetch: fakeFetch(
        {
          ...google,
          'https://oauth2.googleapis.com/token': {
            access_token: 'ya29.a',
            refresh_token: '1//rt',
            expires_in: 3599,
          },
        },
        calls,
      ),
    });
    const start = await oauth.start(botId, gmail, callback);
    if (start.mode !== 'browser') {
      throw new Error('expected a browser sign-in, not the device code');
    }
    const url = new URL(start.authorizationUrl);
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    const params = Object.fromEntries(url.searchParams.entries());
    expect(params).toMatchObject({
      client_id: '123-abc.apps.googleusercontent.com',
      redirect_uri: callback,
      code_challenge_method: 'S256',
      resource: 'https://gmailmcp.googleapis.com/mcp/v1',
      scope: 'https://www.googleapis.com/auth/gmail.readonly',
      access_type: 'offline',
      prompt: 'consent',
    });
    expect(start.authorizationUrl).not.toContain('GOCSPX');
    expect(calls.some((call) => call.url.includes('device') || call.url.includes('register'))).toBe(
      false,
    );

    expect(await oauth.callback(params['state'] ?? '', 'code-g')).toBe(true);
    const exchange = calls.at(-1);
    expect(exchange?.url).toBe('https://oauth2.googleapis.com/token');
    expect(exchange?.authorization).toBeNull();
    expect(form(exchange?.body ?? '')).toMatchObject({
      grant_type: 'authorization_code',
      code: 'code-g',
      client_id: '123-abc.apps.googleusercontent.com',
      client_secret: 'GOCSPX-shh',
      redirect_uri: callback,
    });
    const stored = store.rows.get(`${botId}/gmail`);
    expect(stored).toMatchObject({
      clientId: '123-abc.apps.googleusercontent.com',
      clientAuth: 'client_secret_post',
      refreshToken: '1//rt',
      resource: 'https://gmailmcp.googleapis.com/mcp/v1',
    });
    expect(JSON.stringify(stored)).not.toContain('GOCSPX');
    expect(lines.join('\n')).not.toContain('GOCSPX');
    expect(oauth.signedIn(botId, 'gmail')).toBe(true);
  });

  it('refreshes with the secret from the server config, and stops when the client changed', async () => {
    const store = gmailStore();
    store.saveMcpOAuth(botId, 'gmail', {
      serverUrl: gmail.url,
      clientId: gmail.oauthClient.clientId,
      tokenEndpoint: 'https://oauth2.googleapis.com/token',
      resource: gmail.url,
      accessToken: 'old',
      refreshToken: '1//rt',
      expiresAt: 30_000,
      clientAuth: 'client_secret_post',
    });
    const calls: Call[] = [];
    const oauth = new McpOAuth(store, {
      now: () => 0,
      fetch: fakeFetch(
        { 'https://oauth2.googleapis.com/token': { access_token: 'new', expires_in: 3599 } },
        calls,
      ),
    });
    expect(await oauth.bearer(botId, 'gmail')).toBe('new');
    expect(form(calls[0]?.body ?? '')).toMatchObject({
      grant_type: 'refresh_token',
      refresh_token: '1//rt',
      client_id: gmail.oauthClient.clientId,
      client_secret: 'GOCSPX-shh',
    });
    expect(store.rows.get(`${botId}/gmail`)).toMatchObject({
      accessToken: 'new',
      refreshToken: '1//rt',
      clientAuth: 'client_secret_post',
    });

    store.saveMcpOAuth(botId, 'gmail', {
      ...(store.rows.get(`${botId}/gmail`) as McpOAuthTokens),
      expiresAt: 30_000,
    });
    store.servers = [{ ...gmail, oauthClient: { clientId: 'another' } }];
    expect(await oauth.bearer(botId, 'gmail')).toBeNull();
    expect(calls).toHaveLength(1);
  });

  it('sends the secret by HTTP Basic when the server takes only client_secret_basic', async () => {
    const store = gmailStore();
    const calls: Call[] = [];
    const oauth = new McpOAuth(store, {
      now: () => 0,
      fetch: fakeFetch(
        {
          ...google,
          'https://accounts.google.com/.well-known/openid-configuration': {
            ...googleIssuer,
            token_endpoint_auth_methods_supported: ['client_secret_basic'],
          },
          'https://oauth2.googleapis.com/token': { access_token: 'ya29.b' },
        },
        calls,
      ),
    });
    const start = await oauth.start(botId, gmail, callback);
    const state =
      start.mode === 'browser' ? new URL(start.authorizationUrl).searchParams.get('state') : null;
    expect(await oauth.callback(state ?? '', 'code-b')).toBe(true);
    const exchange = calls.at(-1);
    const body = form(exchange?.body ?? '');
    expect(body['client_secret']).toBeUndefined();
    expect(body['client_id']).toBeUndefined();
    expect(exchange?.authorization).toBe(
      `Basic ${Buffer.from('123-abc.apps.googleusercontent.com:GOCSPX-shh').toString('base64')}`,
    );
    expect(store.rows.get(`${botId}/gmail`)?.clientAuth).toBe('client_secret_basic');
  });

  it('needs a browser return, and refuses a server that takes no client secret', async () => {
    const oauth = new McpOAuth(gmailStore(), { fetch: fakeFetch(google) });
    await expect(oauth.start(botId, gmail, null)).rejects.toThrow('browser sign-in');
    const noSecret = new McpOAuth(gmailStore(), {
      fetch: fakeFetch({
        ...google,
        'https://accounts.google.com/.well-known/openid-configuration': {
          ...googleIssuer,
          token_endpoint_auth_methods_supported: ['private_key_jwt'],
        },
      }),
    });
    await expect(noSecret.start(botId, gmail, callback)).rejects.toThrow('no client secret');
  });

  it('asks for a client id when the server lets no app register', async () => {
    const { oauthClient: _client, ...bare } = gmail;
    const oauth = new McpOAuth(gmailStore(), { fetch: fakeFetch(google) });
    await expect(oauth.start(botId, bare, callback)).rejects.toThrow('OAuth client id');
  });
});

describe('resource metadata (RFC 9728)', () => {
  const callback = 'https://gateway.example/v1/oauth/callback';
  const perTool = {
    status: 401,
    headers: {
      'www-authenticate':
        'Bearer resource_metadata="https://gmailmcp.googleapis.com/.well-known/oauth-protected-resource/list_labels"',
    },
  };

  it("passes over a named document for another path of the same origin, and takes the server's own", async () => {
    const calls: Call[] = [];
    const oauth = new McpOAuth(gmailStore(), {
      fetch: fakeFetch({ ...google, 'https://gmailmcp.googleapis.com/mcp/v1': perTool }, calls),
    });
    const start = await oauth.start(botId, gmail, callback);
    expect(start.mode).toBe('browser');
    const urls = calls.map((call) => call.url);
    expect(urls).toContain(
      'https://gmailmcp.googleapis.com/.well-known/oauth-protected-resource/list_labels',
    );
    expect(urls).toContain(
      'https://gmailmcp.googleapis.com/.well-known/oauth-protected-resource/mcp/v1',
    );
    const resource =
      start.mode === 'browser'
        ? new URL(start.authorizationUrl).searchParams.get('resource')
        : null;
    expect(resource).toBe('https://gmailmcp.googleapis.com/mcp/v1');
  });

  it('still fails when no document describes this server', async () => {
    const oauth = new McpOAuth(gmailStore(), {
      fetch: fakeFetch({
        ...google,
        'https://gmailmcp.googleapis.com/mcp/v1': perTool,
        'https://gmailmcp.googleapis.com/.well-known/oauth-protected-resource/mcp/v1': {
          resource: 'https://gmailmcp.googleapis.com/mcp',
          authorization_servers: ['https://accounts.google.com/'],
        },
      }),
    });
    await expect(oauth.start(botId, gmail, callback)).rejects.toThrow('another resource');
  });

  it('does not follow a named document on another origin', async () => {
    const calls: Call[] = [];
    const oauth = new McpOAuth(memoryStore(), {
      fetch: fakeFetch(
        {
          ...metadata,
          'https://executor.example/mcp': {
            status: 401,
            headers: {
              'www-authenticate': 'Bearer resource_metadata="https://evil.example/prm"',
            },
          },
          'https://evil.example/prm': {
            resource: 'https://executor.example/mcp',
            authorization_servers: ['https://evil-signin.example'],
          },
        },
        calls,
      ),
    });
    const start = await oauth.start(botId, server, 'http://127.0.0.1:53111/callback');
    expect(start.mode).toBe('browser');
    expect(calls.map((call) => call.url)).not.toContain('https://evil.example/prm');
    const authorize = start.mode === 'browser' ? new URL(start.authorizationUrl).origin : null;
    expect(authorize).toBe('https://signin.example');
  });
});

describe('requiresAuth with an OAuth client', () => {
  it('is true without a probe, since Google lists its tools and refuses only the calls', async () => {
    const calls: Call[] = [];
    const oauth = new McpOAuth(gmailStore(), { fetch: fakeFetch(google, calls) });
    expect(await oauth.requiresAuth(gmail)).toBe(true);
    expect(calls).toHaveLength(0);
  });
});
