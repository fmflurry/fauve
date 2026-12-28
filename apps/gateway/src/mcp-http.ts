import { lookup as dnsLookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import {
  noPrivateNetworks,
  readPrivateNetworks,
  type PrivateNetworks,
} from './private-networks.js';
import {
  TailnetError,
  inspectTailnetUrl,
  isAllowedTarget,
  isTailnetAddress,
  pinMagicDns,
  type TailnetPin,
} from './tailnet-host.js';

const bodyCap = 1_000_000;
const protocolVersion = '2025-03-26';

export class McpFailure extends Error {
  constructor(
    readonly reason:
      | 'unreachable'
      | 'off_tailnet'
      | 'token_missing'
      | 'token_unusable'
      | 'token_clear_text'
      | 'failed',
  ) {
    super('MCP tool failed');
    this.name = 'McpFailure';
  }
}

export type HttpExchangeResult = {
  readonly status: number;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  readonly body: string;
};

export type HttpExchange = (
  pin: TailnetPin,
  init: { readonly headers: Readonly<Record<string, string>>; readonly body: string },
) => Promise<HttpExchangeResult>;

export type HostLookup = (hostname: string) => Promise<readonly { address: string }[]>;

export async function lookupHost(hostname: string): Promise<{ address: string }[]> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const records = await Promise.race([
      dnsLookup(hostname, { all: true, verbatim: true }),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new McpFailure('unreachable')), 5_000);
      }),
    ]);
    return records.map((record) => ({ address: record.address }));
  } catch (error) {
    if (error instanceof McpFailure) {
      throw error;
    }
    throw new McpFailure('unreachable');
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

export async function exchangePinned(
  pin: TailnetPin,
  init: { readonly headers: Readonly<Record<string, string>>; readonly body: string },
  timeoutMs = 5_000,
  networks: PrivateNetworks = noPrivateNetworks,
): Promise<HttpExchangeResult> {
  if (!isAllowedTarget(pin.address, networks)) {
    throw new TailnetError();
  }
  const transport = pin.protocol === 'https:' ? https : http;
  const host = pin.hostname.includes(':') ? `[${pin.hostname}]` : pin.hostname;
  return new Promise((resolve, reject) => {
    const req = transport.request(
      {
        host: pin.address,
        family: pin.family,
        port: pin.port,
        method: 'POST',
        path: pin.path,
        timeout: timeoutMs,
        ...(pin.protocol === 'https:' && isIP(pin.hostname) === 0
          ? { servername: pin.hostname }
          : {}),
        headers: {
          ...init.headers,
          host: `${host}:${pin.port}`,
          'content-length': Buffer.byteLength(init.body),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > bodyCap) {
            req.destroy();
            reject(new McpFailure('failed'));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
        res.on('error', () => reject(new McpFailure('unreachable')));
      },
    );
    req.setTimeout(timeoutMs, () => {
      req.destroy();
      reject(new McpFailure('unreachable'));
    });
    req.on('error', () => reject(new McpFailure('unreachable')));
    req.end(init.body);
  });
}

export async function httpMcpCall(
  server: { url: string; tokenEnv: string | null },
  method: string,
  params: unknown,
  deps: {
    env: NodeJS.ProcessEnv;
    lookup?: HostLookup;
    exchange?: HttpExchange;
    timeoutMs?: number;
  },
): Promise<unknown> {
  const networks = readPrivateNetworks(deps.env);
  let inspected: ReturnType<typeof inspectTailnetUrl>;
  try {
    inspected = inspectTailnetUrl(server.url, networks);
  } catch (error) {
    if (error instanceof TailnetError) {
      throw new McpFailure('off_tailnet');
    }
    throw error;
  }
  const token = readToken(deps.env, server.tokenEnv);
  let pin: TailnetPin;
  try {
    pin =
      inspected.kind === 'literal'
        ? inspected.pin
        : pinMagicDns(inspected, await (deps.lookup ?? lookupHost)(inspected.host), networks);
  } catch (error) {
    if (error instanceof TailnetError) {
      throw new McpFailure('off_tailnet');
    }
    if (error instanceof McpFailure) {
      throw error;
    }
    throw new McpFailure('unreachable');
  }
  if (!isAllowedTarget(pin.address, networks)) {
    throw new McpFailure('off_tailnet');
  }
  if (token !== null && pin.protocol === 'http:' && !isTailnetAddress(pin.address)) {
    throw new McpFailure('token_clear_text');
  }
  const exchange =
    deps.exchange ?? ((target, init) => exchangePinned(target, init, deps.timeoutMs, networks));
  return rpcSession(pin, token, method, params, exchange);
}

async function rpcSession(
  pin: TailnetPin,
  token: string | null,
  method: string,
  params: unknown,
  exchange: HttpExchange,
): Promise<unknown> {
  const headers = rpcHeaders(token, null);
  const opened = await post(pin, headers, rpc('initialize', 1, initializeParams), exchange);
  readResult(opened, 1);
  const session = headerValue(opened.headers, 'mcp-session-id');
  const next = rpcHeaders(token, session);
  try {
    await post(pin, next, rpc('notifications/initialized', null), exchange);
  } catch (error) {
    if (!(error instanceof McpFailure) || error.reason !== 'failed') {
      throw error;
    }
  }
  const result = await post(pin, next, rpc(method, 2, params), exchange);
  return readResult(result, 2);
}

async function post(
  pin: TailnetPin,
  headers: Readonly<Record<string, string>>,
  body: string,
  exchange: HttpExchange,
): Promise<HttpExchangeResult> {
  let result: HttpExchangeResult;
  try {
    result = await exchange(pin, { headers, body });
  } catch (error) {
    if (error instanceof McpFailure || error instanceof TailnetError) {
      throw error instanceof TailnetError ? new McpFailure('off_tailnet') : error;
    }
    throw new McpFailure('unreachable');
  }
  if (result.status < 200 || result.status >= 300) {
    throw new McpFailure('failed');
  }
  return result;
}

function readToken(env: NodeJS.ProcessEnv, tokenEnv: string | null): string | null {
  if (tokenEnv === null) {
    return null;
  }
  const value = env[tokenEnv];
  if (value === undefined || value.length === 0) {
    throw new McpFailure('token_missing');
  }
  if (!/^[\x21-\x7E]+$/.test(value)) {
    throw new McpFailure('token_unusable');
  }
  return value;
}

function rpcHeaders(token: string | null, session: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    accept: 'application/json, text/event-stream',
    'content-type': 'application/json',
    'mcp-protocol-version': protocolVersion,
  };
  if (session !== null && session.length > 0) {
    if (!/^[\x21-\x7E]{1,200}$/.test(session)) {
      throw new McpFailure('failed');
    }
    headers['mcp-session-id'] = session;
  }
  if (token !== null) {
    headers.authorization = `Bearer ${token}`;
  }
  return headers;
}

const initializeParams = {
  protocolVersion,
  capabilities: {},
  clientInfo: { name: 'fauve', version: '0.1.0' },
};

function rpc(method: string, id: number | null, params?: unknown): string {
  const message = id === null ? { jsonrpc: '2.0', method } : { jsonrpc: '2.0', id, method, params };
  return JSON.stringify(message);
}

function readResult(result: HttpExchangeResult, id: number): unknown {
  const type = headerValue(result.headers, 'content-type');
  const messages = type.includes('text/event-stream')
    ? sseMessages(result.body)
    : [parseJson(result.body)];
  const found = messages.find((message) => isRecord(message) && message['id'] === id);
  if (!isRecord(found) || 'error' in found || !('result' in found)) {
    throw new McpFailure('failed');
  }
  return found['result'];
}

function sseMessages(body: string): unknown[] {
  const messages: unknown[] = [];
  for (const block of body.split(/\r?\n\r?\n/)) {
    const data = block
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice('data:'.length).trimStart())
      .join('\n');
    if (data.length === 0 || data === '[DONE]') {
      continue;
    }
    messages.push(parseJson(data));
  }
  return messages;
}

function parseJson(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    throw new McpFailure('failed');
  }
}

function headerValue(
  headers: Readonly<Record<string, string | string[] | undefined>>,
  name: string,
): string {
  const value = headers[name] ?? headers[name.toLowerCase()];
  if (Array.isArray(value)) {
    return value[0] ?? '';
  }
  return value ?? '';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
