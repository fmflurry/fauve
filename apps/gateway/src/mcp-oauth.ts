import { createHash, randomBytes } from 'node:crypto';
import type { McpRemoteServer, McpServer, McpSignInStart } from '@fauve/shared';

export type McpOAuthTokens = {
  readonly serverUrl: string;
  readonly clientId: string;
  readonly tokenEndpoint: string;
  readonly resource: string;
  readonly accessToken: string;
  readonly refreshToken: string | null;
  readonly expiresAt: number | null;
  // How the token endpoint authenticates the client. Missing on sign-ins stored before
  // pre-registered clients, which were all public ('none').
  readonly clientAuth?: ClientAuth;
};

// RFC 6749 2.3.1 / RFC 8414 token_endpoint_auth_methods_supported.
export type ClientAuth = 'none' | 'client_secret_post' | 'client_secret_basic';

type Client = {
  readonly id: string;
  readonly secret: string | null;
  readonly auth: ClientAuth;
};

export type McpOAuthStore = {
  listMcpServers(botId: string): McpServer[];
  readMcpOAuth(botId: string, name: string): McpOAuthTokens | null;
  saveMcpOAuth(botId: string, name: string, tokens: McpOAuthTokens): void;
  deleteMcpOAuth(botId: string, name: string): void;
};

type Fetch = typeof fetch;

type AuthServer = {
  readonly tokenEndpoint: string;
  readonly registrationEndpoint: string | null;
  readonly authorizationEndpoint: string | null;
  readonly deviceEndpoint: string | null;
  readonly scope: string | null;
  readonly resource: string;
  readonly issuer: string;
  readonly authMethods: readonly string[] | null;
};

type Pending = {
  readonly botId: string;
  readonly name: string;
  readonly serverUrl: string;
  readonly client: Client;
  readonly verifier: string;
  readonly redirectUri: string;
  readonly server: AuthServer;
  readonly expiresAt: number;
};

const requestTimeoutMs = 10_000;
const probeTimeoutMs = 5_000;
const maxBodyBytes = 100_000;
const pendingTtlMs = 10 * 60_000;
const maxPending = 20;
const refreshMarginMs = 60_000;

const failureReasons: Record<string, string> = {
  access_denied: "The sign-in was refused on the server's page.",
  expired_token: 'The code ran out before the sign-in was finished.',
  invalid_grant: 'The server did not accept the sign-in.',
};
const otherFailure = 'The server ended the sign-in. Try again.';
const tooLong = 'The sign-in took too long. Try again.';

function failureReason(code: string): string {
  return failureReasons[code] ?? otherFailure;
}

type Owner = { readonly botId: string; readonly name: string };

export class McpOAuth {
  private readonly pending = new Map<string, Pending>();
  private readonly polls = new Map<string, AbortController>();
  private readonly refreshing = new Map<string, Promise<string | null>>();
  private readonly failures = new Map<string, string>();
  private readonly fetch: Fetch;
  private readonly now: () => number;
  private readonly log: (line: string) => void;
  private readonly wait: (ms: number, signal: AbortSignal) => Promise<void>;

  constructor(
    private readonly store: McpOAuthStore,
    options: {
      fetch?: Fetch;
      now?: () => number;
      log?: (line: string) => void;
      wait?: (ms: number, signal: AbortSignal) => Promise<void>;
    } = {},
  ) {
    this.fetch = options.fetch ?? fetch;
    this.now = options.now ?? Date.now;
    this.log = options.log ?? (() => undefined);
    this.wait = options.wait ?? sleep;
  }

  signedIn(botId: string, name: string): boolean {
    return this.tokensFor(botId, name) !== null;
  }

  signInError(botId: string, name: string): string | null {
    return this.failures.get(key(botId, name)) ?? null;
  }

  signOut(botId: string, name: string): void {
    this.failures.delete(key(botId, name));
    this.stop(botId, name);
    this.store.deleteMcpOAuth(botId, name);
  }

  private stop(botId: string, name: string): void {
    this.polls.get(key(botId, name))?.abort();
    for (const [state, entry] of this.pending) {
      if (entry.botId === botId && entry.name === name) {
        this.pending.delete(state);
      }
    }
  }

  async start(
    botId: string,
    server: McpRemoteServer,
    callbackUrl: string | null,
  ): Promise<McpSignInStart> {
    this.stop(botId, server.name);
    this.failures.delete(key(botId, server.name));
    const auth = await this.discover(server.url);
    if (server.oauthClient !== undefined) {
      // A client the owner registered: Google issues no device code for it, so the browser.
      if (auth.authorizationEndpoint === null || callbackUrl === null) {
        throw new Error('this server needs a browser sign-in that returns to the gateway');
      }
      const client = configuredClient(server.oauthClient, auth.authMethods);
      return this.startBrowser(botId, server, auth, callbackUrl, client);
    }
    if (auth.registrationEndpoint === null) {
      throw new Error(
        'this server does not let apps register; add its OAuth client id in Agent settings',
      );
    }
    if (auth.deviceEndpoint !== null) {
      return this.startDevice(botId, server, auth, callbackUrl);
    }
    if (auth.authorizationEndpoint === null || callbackUrl === null) {
      throw new Error('this server needs a browser sign-in that returns to the gateway');
    }
    return this.startBrowser(botId, server, auth, callbackUrl);
  }

  async callback(state: string, code: string, owner?: Owner): Promise<boolean> {
    const pending = this.take(state, owner);
    if (pending === null) {
      return false;
    }
    try {
      const tokens = await this.token(
        pending.server.tokenEndpoint,
        {
          grant_type: 'authorization_code',
          code,
          redirect_uri: pending.redirectUri,
          code_verifier: pending.verifier,
          resource: pending.server.resource,
        },
        pending.client,
      );
      if (!tokens.ok) {
        this.log(`mcp oauth: sign-in to ${pending.name} failed: ${tokens.error}`);
        this.fail(pending.botId, pending.name, failureReason(tokens.error));
        return false;
      }
      return this.save(
        pending.botId,
        pending.name,
        pending.serverUrl,
        pending.client,
        pending.server,
        tokens.value,
      );
    } catch (error) {
      this.fail(pending.botId, pending.name, otherFailure);
      throw error;
    }
  }

  async deny(state: string, error: string, owner?: Owner): Promise<boolean> {
    const pending = this.take(state, owner);
    if (pending === null) {
      return false;
    }
    this.log(`mcp oauth: sign-in to ${pending.name} failed: ${error}`);
    this.fail(pending.botId, pending.name, failureReason(error));
    return true;
  }

  private take(state: string, owner: Owner | undefined): Pending | null {
    const pending = this.pending.get(state);
    if (
      pending === undefined ||
      (owner !== undefined && (owner.botId !== pending.botId || owner.name !== pending.name))
    ) {
      return null;
    }
    this.pending.delete(state);
    if (pending.expiresAt < this.now()) {
      this.fail(pending.botId, pending.name, tooLong);
      return null;
    }
    return pending;
  }

  private fail(botId: string, name: string, reason: string): void {
    this.failures.set(key(botId, name), reason);
  }

  async bearer(botId: string, name: string): Promise<string | null> {
    const id = key(botId, name);
    const running = this.refreshing.get(id);
    if (running !== undefined) {
      return running;
    }
    const next = this.freshToken(botId, name).finally(() => this.refreshing.delete(id));
    this.refreshing.set(id, next);
    return next;
  }

  private async freshToken(botId: string, name: string): Promise<string | null> {
    const stored = this.tokensFor(botId, name);
    if (stored === null) {
      return null;
    }
    if (stored.expiresAt === null || stored.expiresAt - refreshMarginMs > this.now()) {
      return stored.accessToken;
    }
    if (stored.refreshToken === null) {
      return stored.accessToken;
    }
    const client = this.storedClient(botId, name, stored);
    if (client === null) {
      this.log(`mcp oauth: ${name} no longer has the client its sign-in used`);
      return null;
    }
    const refreshed = await this.token(
      stored.tokenEndpoint,
      {
        grant_type: 'refresh_token',
        refresh_token: stored.refreshToken,
        resource: stored.resource,
      },
      client,
    ).catch((error: unknown) => ({ ok: false as const, error: String(error) }));
    if (!refreshed.ok) {
      this.log(`mcp oauth: refreshing ${name} failed: ${refreshed.error}`);
      if (refreshed.error === 'invalid_grant') {
        if (this.store.readMcpOAuth(botId, name)?.refreshToken === stored.refreshToken) {
          this.store.deleteMcpOAuth(botId, name);
        }
        return null;
      }
      return stored.accessToken;
    }
    const next = tokensFrom(stored, refreshed.value, this.now());
    this.store.saveMcpOAuth(botId, name, {
      ...next,
      refreshToken: next.refreshToken ?? stored.refreshToken,
    });
    return next.accessToken;
  }

  // The secret is read from the server's config, never copied next to the tokens. Saving the
  // server drops its sign-in, so the config and the stored tokens always go together.
  private storedClient(botId: string, name: string, stored: McpOAuthTokens): Client | null {
    const auth = stored.clientAuth ?? 'none';
    if (auth === 'none') {
      return { id: stored.clientId, secret: null, auth };
    }
    const configured = this.currentServer(botId, name)?.oauthClient;
    if (configured?.clientId !== stored.clientId || configured.clientSecret === undefined) {
      return null;
    }
    return { id: stored.clientId, secret: configured.clientSecret, auth };
  }

  private async startDevice(
    botId: string,
    server: McpRemoteServer,
    auth: AuthServer,
    callbackUrl: string | null,
  ): Promise<McpSignInStart> {
    const clientId = await this.register(auth, {
      grant_types: ['urn:ietf:params:oauth:grant-type:device_code', 'refresh_token'],
      redirect_uris: [callbackUrl ?? 'http://127.0.0.1/oauth/callback'],
    });
    const device = await this.post(auth.deviceEndpoint ?? '', {
      client_id: clientId,
      resource: auth.resource,
      ...(auth.scope === null ? {} : { scope: auth.scope }),
    });
    const deviceCode = text(device, 'device_code');
    const userCode = text(device, 'user_code');
    const verificationUri = text(device, 'verification_uri');
    if (deviceCode === null || userCode === null || verificationUri === null) {
      throw new Error('the server sent no device code');
    }
    const complete = text(device, 'verification_uri_complete');
    const expiresIn = Math.min(number(device, 'expires_in') ?? 600, 1800);
    const interval = Math.min(Math.max(number(device, 'interval') ?? 5, 1), 60);
    const start: McpSignInStart = {
      mode: 'device',
      userCode,
      verificationUri: httpsOnly(verificationUri),
      verificationUriComplete: complete === null ? null : httpsOnly(complete),
      expiresIn,
    };
    this.poll(botId, server, clientId, auth, deviceCode, interval, expiresIn);
    return start;
  }

  private poll(
    botId: string,
    server: McpRemoteServer,
    clientId: string,
    auth: AuthServer,
    deviceCode: string,
    interval: number,
    expiresIn: number,
  ): void {
    const name = server.name;
    const id = key(botId, name);
    this.polls.get(id)?.abort();
    const controller = new AbortController();
    this.polls.set(id, controller);
    const deadline = this.now() + expiresIn * 1000;
    void (async () => {
      let every = interval;
      while (!controller.signal.aborted && this.now() < deadline) {
        await this.wait(every * 1000, controller.signal);
        if (controller.signal.aborted) {
          return;
        }
        const tokens = await this.token(
          auth.tokenEndpoint,
          { grant_type: 'urn:ietf:params:oauth:grant-type:device_code', device_code: deviceCode },
          publicClient(clientId),
        ).catch((error: unknown) => ({ ok: false as const, error: String(error) }));
        if (controller.signal.aborted) {
          return;
        }
        if (tokens.ok) {
          this.save(botId, name, server.url, publicClient(clientId), auth, tokens.value);
          return;
        }
        if (tokens.error === 'slow_down') {
          every += 5;
        } else if (tokens.error !== 'authorization_pending') {
          this.log(`mcp oauth: sign-in to ${name} failed: ${tokens.error}`);
          this.fail(botId, name, failureReason(tokens.error));
          return;
        }
      }
      if (!controller.signal.aborted) {
        this.fail(botId, name, failureReason('expired_token'));
      }
    })()
      .catch((error: unknown) => {
        this.log(`mcp oauth: sign-in to ${name} stopped: ${String(error).slice(0, 200)}`);
        if (!controller.signal.aborted) {
          this.fail(botId, name, otherFailure);
        }
      })
      .finally(() => {
        if (this.polls.get(id) === controller) {
          this.polls.delete(id);
        }
      });
  }

  private async startBrowser(
    botId: string,
    server: McpRemoteServer,
    auth: AuthServer,
    callbackUrl: string,
    configured: Client | null = null,
  ): Promise<McpSignInStart> {
    const client =
      configured ??
      publicClient(
        await this.register(auth, {
          grant_types: ['authorization_code', 'refresh_token'],
          redirect_uris: [callbackUrl],
          response_types: ['code'],
        }),
      );
    const verifier = randomBytes(32).toString('base64url');
    const state = randomBytes(32).toString('base64url');
    for (const [old, entry] of this.pending) {
      if (entry.expiresAt < this.now() || this.pending.size >= maxPending) {
        this.pending.delete(old);
      }
    }
    this.pending.set(state, {
      botId,
      name: server.name,
      serverUrl: server.url,
      client,
      verifier,
      redirectUri: callbackUrl,
      server: auth,
      expiresAt: this.now() + pendingTtlMs,
    });
    const scope = server.oauthClient?.scope ?? auth.scope;
    const url = new URL(auth.authorizationEndpoint ?? '');
    const params: Record<string, string> = {
      response_type: 'code',
      client_id: client.id,
      redirect_uri: callbackUrl,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
      state,
      resource: auth.resource,
      ...(scope === null ? {} : { scope }),
      // Google issues a refresh token only for offline access, and again only on a fresh consent.
      ...(isGoogle(auth.issuer) ? { access_type: 'offline', prompt: 'consent' } : {}),
    };
    for (const [name, value] of Object.entries(params)) {
      url.searchParams.set(name, value);
    }
    return { mode: 'browser', authorizationUrl: httpsOnly(url.toString()) };
  }

  private save(
    botId: string,
    name: string,
    serverUrl: string,
    client: Client,
    auth: AuthServer,
    body: Record<string, unknown>,
  ): boolean {
    if (this.currentUrl(botId, name) !== serverUrl) {
      this.log(`mcp oauth: ${name} changed during its sign-in; the sign-in is dropped`);
      return false;
    }
    this.failures.delete(key(botId, name));
    this.store.saveMcpOAuth(
      botId,
      name,
      tokensFrom(
        {
          serverUrl,
          clientId: client.id,
          tokenEndpoint: auth.tokenEndpoint,
          resource: auth.resource,
          clientAuth: client.auth,
        },
        body,
        this.now(),
      ),
    );
    return true;
  }

  private currentServer(botId: string, name: string): McpRemoteServer | null {
    const server = this.store.listMcpServers(botId).find((entry) => entry.name === name);
    return server === undefined || 'command' in server ? null : server;
  }

  private currentUrl(botId: string, name: string): string | null {
    return this.currentServer(botId, name)?.url ?? null;
  }

  private tokensFor(botId: string, name: string): McpOAuthTokens | null {
    const stored = this.store.readMcpOAuth(botId, name);
    return stored !== null && stored.serverUrl === this.currentUrl(botId, name) ? stored : null;
  }

  private async discover(serverUrl: string): Promise<AuthServer> {
    const server = new URL(serverUrl);
    const path = server.pathname === '/' ? '' : server.pathname.replace(/\/+$/, '');
    // RFC 9728 5.1: the document the server's 401 names, then the path-specific one, then the
    // origin's. A named document on another origin is not followed. RFC 9728 3.3: a document
    // must describe this server, or its token would be for another; one that describes another
    // resource is passed over (Google names a per-tool document for .../mcp while the server is
    // .../mcp/v1), and the sign-in fails when no document describes this server.
    const named = await this.resourceMetadataUrl(serverUrl);
    const candidates = [
      ...(named !== null && new URL(named).origin === server.origin ? [named] : []),
      `${server.origin}/.well-known/oauth-protected-resource${path}`,
      ...(path === '' ? [] : [`${server.origin}/.well-known/oauth-protected-resource`]),
    ];
    let resourceDoc: Record<string, unknown> | null = null;
    let otherResource = false;
    for (const url of new Set(candidates)) {
      const doc = await this.getJson(url);
      if (doc === null) {
        continue;
      }
      const described = text(doc, 'resource');
      if (described !== null && trimSlash(described) !== trimSlash(serverUrl)) {
        otherResource = true;
        continue;
      }
      resourceDoc = doc;
      break;
    }
    if (resourceDoc === null && otherResource) {
      throw new Error('the server describes another resource');
    }
    const issuers = resourceDoc === null ? null : resourceDoc['authorization_servers'];
    const issuer =
      Array.isArray(issuers) && typeof issuers[0] === 'string' ? issuers[0] : server.origin;
    const issuerUrl = new URL(endpoint(issuer, serverUrl));
    const issuerPath = issuerUrl.pathname === '/' ? '' : issuerUrl.pathname.replace(/\/+$/, '');
    const metadata =
      (await this.getJson(
        `${issuerUrl.origin}/.well-known/oauth-authorization-server${issuerPath}`,
      )) ??
      (await this.getJson(`${issuerUrl.origin}/.well-known/openid-configuration${issuerPath}`)) ??
      (issuerPath === ''
        ? null
        : await this.getJson(`${issuerUrl.origin}${issuerPath}/.well-known/openid-configuration`));
    if (metadata === null) {
      throw new Error('the server publishes no OAuth metadata');
    }
    // RFC 8414 3.3: the metadata must be the issuer's own, so one server cannot pass for another.
    if (trimSlash(text(metadata, 'issuer') ?? '') !== trimSlash(issuer)) {
      throw new Error('the authorization server names another issuer');
    }
    const tokenEndpoint = text(metadata, 'token_endpoint');
    if (tokenEndpoint === null) {
      throw new Error('the server publishes no token endpoint');
    }
    const optional = (field: string): string | null => {
      const value = text(metadata, field);
      return value === null ? null : endpoint(value, serverUrl);
    };
    const scopes = resourceDoc === null ? null : resourceDoc['scopes_supported'];
    const resource = resourceDoc === null ? null : text(resourceDoc, 'resource');
    const methods = metadata['token_endpoint_auth_methods_supported'];
    return {
      issuer,
      authMethods:
        Array.isArray(methods) && methods.every((method) => typeof method === 'string')
          ? methods
          : null,
      tokenEndpoint: endpoint(tokenEndpoint, serverUrl),
      registrationEndpoint: optional('registration_endpoint'),
      authorizationEndpoint: optional('authorization_endpoint'),
      deviceEndpoint: optional('device_authorization_endpoint'),
      scope:
        Array.isArray(scopes) && scopes.every((scope) => typeof scope === 'string')
          ? scopes.join(' ') || null
          : null,
      resource: resource ?? serverUrl,
    };
  }

  async requiresAuth(server: McpRemoteServer): Promise<boolean> {
    // A server keyed with an OAuth client needs its sign-in even when it lists its tools without
    // one: Google answers initialize and tools/list, and 401 only on tools/call.
    if (server.oauthClient !== undefined) {
      return true;
    }
    const response = await this.probe(server.url);
    return response?.status === 401;
  }

  private async probe(serverUrl: string): Promise<Response | null> {
    const response = await this.fetch(serverUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-06-18',
          capabilities: {},
          clientInfo: { name: 'Fauve', version: '1' },
        },
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(probeTimeoutMs),
    }).catch(() => null);
    await response?.body?.cancel().catch(() => undefined);
    return response;
  }

  private async resourceMetadataUrl(serverUrl: string): Promise<string | null> {
    const response = await this.probe(serverUrl);
    if (response?.status !== 401) {
      return null;
    }
    const named = /resource_metadata="([^"]{1,2000})"/.exec(
      response.headers.get('www-authenticate') ?? '',
    )?.[1];
    return named === undefined ? null : endpoint(named, serverUrl);
  }

  private async register(auth: AuthServer, extra: Record<string, unknown>): Promise<string> {
    const response = await this.request(auth.registrationEndpoint ?? '', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        client_name: 'Fauve',
        token_endpoint_auth_method: 'none',
        ...extra,
      }),
    });
    const clientId = response.body === null ? null : text(response.body, 'client_id');
    if (!response.ok || clientId === null) {
      throw new Error(`registration refused: ${oauthError(response.body) ?? response.status}`);
    }
    return clientId;
  }

  private async token(
    tokenEndpoint: string,
    form: Record<string, string>,
    client: Client,
  ): Promise<{ ok: true; value: Record<string, unknown> } | { ok: false; error: string }> {
    const headers: Record<string, string> = {
      'content-type': 'application/x-www-form-urlencoded',
      accept: 'application/json',
    };
    const body: Record<string, string> = { ...form };
    if (client.auth === 'client_secret_basic' && client.secret !== null) {
      // RFC 6749 2.3.1: both parts form-encoded before base64.
      const pair = `${formEncode(client.id)}:${formEncode(client.secret)}`;
      headers['authorization'] = `Basic ${Buffer.from(pair).toString('base64')}`;
    } else {
      body['client_id'] = client.id;
      if (client.auth === 'client_secret_post' && client.secret !== null) {
        body['client_secret'] = client.secret;
      }
    }
    const response = await this.request(tokenEndpoint, {
      method: 'POST',
      headers,
      body: new URLSearchParams(body).toString(),
    });
    const token = response.body === null ? null : text(response.body, 'access_token');
    if (
      response.ok &&
      response.body !== null &&
      token !== null &&
      /^[\x21-\x7e]{1,8000}$/.test(token)
    ) {
      return { ok: true, value: response.body };
    }
    return { ok: false, error: oauthError(response.body) ?? `HTTP ${response.status}` };
  }

  private async post(url: string, form: Record<string, string>): Promise<Record<string, unknown>> {
    const response = await this.request(url, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams(form).toString(),
    });
    if (!response.ok || response.body === null) {
      throw new Error(oauthError(response.body) ?? `HTTP ${response.status}`);
    }
    return response.body;
  }

  private async getJson(url: string): Promise<Record<string, unknown> | null> {
    const response = await this.request(url, { headers: { accept: 'application/json' } }).catch(
      () => null,
    );
    return response?.ok === true ? response.body : null;
  }

  private async request(
    url: string,
    init: RequestInit,
  ): Promise<{ ok: boolean; status: number; body: Record<string, unknown> | null }> {
    const response = await this.fetch(url, {
      ...init,
      redirect: 'error',
      signal: AbortSignal.timeout(requestTimeoutMs),
    });
    const raw = await cappedText(response);
    let body: Record<string, unknown> | null = null;
    if (raw !== null) {
      try {
        const parsed: unknown = JSON.parse(raw);
        body =
          typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
            ? (parsed as Record<string, unknown>)
            : null;
      } catch {
        body = null;
      }
    }
    return { ok: response.ok, status: response.status, body };
  }
}

async function cappedText(response: Response): Promise<string | null> {
  const reader = response.body?.getReader();
  if (reader === undefined) {
    return '';
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      return Buffer.concat(chunks).toString('utf8');
    }
    size += value.byteLength;
    if (size > maxBodyBytes) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
}

function publicClient(id: string): Client {
  return { id, secret: null, auth: 'none' };
}

// RFC 8414 2: with no token_endpoint_auth_methods_supported, client_secret_basic is the default.
function configuredClient(
  configured: NonNullable<McpRemoteServer['oauthClient']>,
  methods: readonly string[] | null,
): Client {
  const secret = configured.clientSecret ?? null;
  if (secret === null) {
    return publicClient(configured.clientId);
  }
  const offered = methods ?? ['client_secret_basic'];
  if (offered.includes('client_secret_post')) {
    return { id: configured.clientId, secret, auth: 'client_secret_post' };
  }
  if (offered.includes('client_secret_basic')) {
    return { id: configured.clientId, secret, auth: 'client_secret_basic' };
  }
  throw new Error('the server takes no client secret by post or basic');
}

function formEncode(value: string): string {
  return encodeURIComponent(value).replace(/%20/g, '+');
}

function isGoogle(issuer: string): boolean {
  return trimSlash(issuer) === 'https://accounts.google.com';
}

function key(botId: string, name: string): string {
  return `${botId}\n${name}`;
}

function tokensFrom(
  base: Pick<
    McpOAuthTokens,
    'serverUrl' | 'clientId' | 'tokenEndpoint' | 'resource' | 'clientAuth'
  >,
  body: Record<string, unknown>,
  now: number,
): McpOAuthTokens {
  const expiresIn = number(body, 'expires_in');
  return {
    serverUrl: base.serverUrl,
    clientId: base.clientId,
    tokenEndpoint: base.tokenEndpoint,
    resource: base.resource,
    accessToken: text(body, 'access_token') ?? '',
    refreshToken: text(body, 'refresh_token'),
    expiresAt: expiresIn === null ? null : now + expiresIn * 1000,
    ...(base.clientAuth === undefined || base.clientAuth === 'none'
      ? {}
      : { clientAuth: base.clientAuth }),
  };
}

function endpoint(value: string, serverUrl: string): string {
  const url = new URL(value);
  const server = new URL(serverUrl);
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (
    url.protocol === 'https:' ||
    (url.protocol === 'http:' && loopback && server.hostname === url.hostname)
  ) {
    return url.toString();
  }
  throw new Error('the server names an OAuth endpoint that is not https');
}

function httpsOnly(value: string): string {
  const url = new URL(value);
  if (url.protocol !== 'https:') {
    throw new Error('the server sent a sign-in page that is not https');
  }
  return url.toString();
}

function trimSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

function text(body: Record<string, unknown>, field: string): string | null {
  const value = body[field];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function number(body: Record<string, unknown>, field: string): number | null {
  const value = body[field];
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

function oauthError(body: Record<string, unknown> | null): string | null {
  const code = body === null ? null : text(body, 'error');
  return code !== null && /^[a-z_]{1,64}$/.test(code) ? code : null;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}
