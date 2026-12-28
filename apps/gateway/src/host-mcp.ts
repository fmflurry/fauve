import type { HostMcpHttpServer, HostMcpStatus, McpTool } from '@fauve/shared';
import {
  configuredServers,
  readEnvServers,
  validateSettingsSave,
  type ConfiguredMcpServer,
} from './host-mcp-config.js';
import {
  createStdioMcpBridge,
  readToolText,
  readTools,
  type McpBridge,
  type McpToolRoute,
} from './mcp-bridge.js';
import { McpFailure, httpMcpCall, type HostLookup, type HttpExchange } from './mcp-http.js';
import { readPrivateNetworks, type PrivateNetworks } from './private-networks.js';
import { TailnetError, inspectTailnetUrl } from './tailnet-host.js';

const cacheForMs = 10_000;
const qualifiedTool = /^([A-Za-z0-9][A-Za-z0-9_-]{0,23})\.([A-Za-z][A-Za-z0-9_-]{0,63})$/;
const bareTool = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;

export type HostMcpOptions = {
  readonly readEnv: () => NodeJS.ProcessEnv;
  readonly readStored: () => unknown;
  readonly writeStored: (servers: readonly HostMcpHttpServer[]) => void;
  readonly lookup?: HostLookup;
  readonly exchange?: HttpExchange;
  readonly now?: () => number;
};

type Cache = {
  signature: string;
  at: number;
  tools: McpTool[];
  status: HostMcpStatus[];
};

export function createHostMcpBridge(options: HostMcpOptions): McpBridge {
  readEnvServers(options.readEnv());
  let cache: Cache | null = null;

  const snapshot = (): { servers: ConfiguredMcpServer[]; legacy: string | null } =>
    configuredServers(options.readEnv(), options.readStored());

  const refresh = async (force: boolean): Promise<Cache> => {
    const current = snapshot();
    const env = options.readEnv();
    const signature = sign(current.servers, env);
    const now = options.now?.() ?? Date.now();
    if (!force && cache !== null && cache.signature === signature && now - cache.at < cacheForMs) {
      return cache;
    }
    const networks = readPrivateNetworks(env);
    const probed = await Promise.all(
      current.servers.map((server) => probe(server, env, options, networks)),
    );
    const next: Cache = {
      signature,
      at: now,
      tools: probed.flatMap((item) => item.tools),
      status: current.servers.map((server, index) =>
        view(
          server,
          probed[index]?.state ?? 'down',
          probed[index]?.detail ?? 'Unreachable',
          networks,
        ),
      ),
    };
    cache = next;
    return next;
  };

  const resolveTool = (name: string): McpToolRoute => {
    const current = snapshot();
    const qualified = qualifiedTool.exec(name);
    if (qualified?.[1] !== undefined && qualified[2] !== undefined) {
      return current.servers.some((server) => server.name === qualified[1])
        ? { server: qualified[1], tool: qualified[2] }
        : { error: 'That MCP server is not configured' };
    }
    if (!bareTool.test(name)) {
      return { error: 'Name the MCP tool as server.tool' };
    }
    const only = current.servers[0];
    if (current.servers.length === 1 && only !== undefined) {
      return { server: only.name, tool: name };
    }
    if (current.servers.length === 0) {
      return { error: 'No MCP server is configured' };
    }
    const matches = [
      ...new Set(
        (cache?.tools ?? []).filter((tool) => tool.name === name).map((tool) => tool.server),
      ),
    ];
    const found = matches[0];
    if (matches.length === 1 && found !== undefined) {
      return { server: found, tool: name };
    }
    return { error: 'Name the MCP tool as server.tool' };
  };

  return {
    resolveTool,
    legacyServer: () => snapshot().legacy,
    async listTools() {
      return (await refresh(false)).tools;
    },
    async status() {
      return (await refresh(false)).status;
    },
    async callTool(name, args) {
      const route = resolveTool(name);
      if ('error' in route) {
        throw new Error(route.error);
      }
      const server = snapshot().servers.find((item) => item.name === route.server);
      if (server === undefined) {
        throw new Error('That MCP server is not configured');
      }
      try {
        return await callServer(server, route.tool, args, options.readEnv(), options);
      } catch (error) {
        if (error instanceof Error && error.message === 'No MCP server is configured') {
          throw error;
        }
        throw new Error('MCP tool failed', { cause: error });
      }
    },
    async save(input) {
      const env = options.readEnv();
      const validated = validateSettingsSave(
        input,
        readEnvServers(env).servers,
        readPrivateNetworks(env),
      );
      if (!validated.ok) {
        return validated;
      }
      options.writeStored(validated.servers);
      cache = null;
      return { ok: true, servers: (await refresh(true)).status };
    },
  };
}

async function probe(
  server: ConfiguredMcpServer,
  env: NodeJS.ProcessEnv,
  options: HostMcpOptions,
  networks: PrivateNetworks,
): Promise<{ tools: McpTool[]; state: 'up' | 'down'; detail: string }> {
  try {
    return { tools: await listServer(server, env, options), state: 'up', detail: '' };
  } catch (error) {
    return { tools: [], state: 'down', detail: detailOf(error, networks) };
  }
}

async function listServer(
  server: ConfiguredMcpServer,
  env: NodeJS.ProcessEnv,
  options: HostMcpOptions,
): Promise<McpTool[]> {
  if (server.transport === 'stdio') {
    return createStdioMcpBridge(server.command, server.args, server.name).listTools();
  }
  const result = await httpMcpCall(server, 'tools/list', {}, httpDeps(env, options));
  return readTools(result, server.name);
}

async function callServer(
  server: ConfiguredMcpServer,
  tool: string,
  args: Record<string, unknown>,
  env: NodeJS.ProcessEnv,
  options: HostMcpOptions,
): Promise<string> {
  if (server.transport === 'stdio') {
    return createStdioMcpBridge(server.command, server.args, server.name).callTool(tool, args);
  }
  const result = await httpMcpCall(
    server,
    'tools/call',
    { name: tool, arguments: args },
    httpDeps(env, options),
  );
  return readToolText(result);
}

function httpDeps(env: NodeJS.ProcessEnv, options: HostMcpOptions) {
  return {
    env,
    ...(options.lookup === undefined ? {} : { lookup: options.lookup }),
    ...(options.exchange === undefined ? {} : { exchange: options.exchange }),
  };
}

function detailOf(error: unknown, networks: PrivateNetworks): string {
  if (
    error instanceof TailnetError ||
    (error instanceof McpFailure && error.reason === 'off_tailnet')
  ) {
    return networks.entries.length > 0
      ? 'Off the tailnet and the listed private networks'
      : 'Off the tailnet';
  }
  if (error instanceof McpFailure && error.reason === 'token_missing') {
    return 'Token is not set';
  }
  if (error instanceof McpFailure && error.reason === 'token_clear_text') {
    return 'Token needs https off the tailnet';
  }
  if (error instanceof McpFailure && error.reason === 'token_unusable') {
    return 'Token is not usable';
  }
  return 'Unreachable';
}

function view(
  server: ConfiguredMcpServer,
  state: 'up' | 'down',
  detail: string,
  networks: PrivateNetworks,
): HostMcpStatus {
  return {
    name: server.name,
    transport: server.transport,
    target: targetOf(server, networks),
    state,
    detail,
    source: server.source,
    tokenEnv: server.transport === 'http' ? server.tokenEnv : null,
  };
}

function targetOf(server: ConfiguredMcpServer, networks: PrivateNetworks): string {
  if (server.transport === 'stdio') {
    return server.command.slice(0, 300);
  }
  try {
    const inspected = inspectTailnetUrl(server.url, networks);
    const protocol = inspected.kind === 'literal' ? inspected.pin.protocol : inspected.protocol;
    const host = inspected.kind === 'literal' ? inspected.pin.hostname : inspected.host;
    const port = inspected.kind === 'literal' ? inspected.pin.port : inspected.port;
    const path = inspected.kind === 'literal' ? inspected.pin.path : inspected.path;
    const suffix =
      (protocol === 'https:' && port === 443) || (protocol === 'http:' && port === 80)
        ? ''
        : `:${port}`;
    const shown = host.includes(':') ? `[${host}]` : host;
    return `${protocol}//${shown}${suffix}${path}`.slice(0, 300);
  } catch {
    return '';
  }
}

function sign(servers: readonly ConfiguredMcpServer[], env: NodeJS.ProcessEnv): string {
  return JSON.stringify(
    servers.map((server) => {
      if (server.transport === 'stdio') {
        return [server.name, server.command, server.args];
      }
      const set =
        server.tokenEnv !== null &&
        (env[server.tokenEnv]?.length ?? 0) > 0 &&
        /^[\x21-\x7E]+$/.test(env[server.tokenEnv] ?? '');
      return [server.name, server.url, server.tokenEnv, set];
    }),
  );
}
