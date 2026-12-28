import {
  mcpServerMaxCount,
  parseHostMcpSave,
  parseHostMcpServerList,
  type HostMcpHttpServer,
  type HostMcpServer,
} from '@fauve/shared';
import {
  noPrivateNetworks,
  readPrivateNetworks,
  type PrivateNetworks,
} from './private-networks.js';
import { TailnetError, inspectTailnetUrl, isTailnetAddress } from './tailnet-host.js';

const serverName = /^[A-Za-z0-9][A-Za-z0-9_-]{0,23}$/;
const tokenEnvName = /^FAUVE_MCP_TOKEN_[A-Z0-9_]{1,32}$/;
const secretKey = /token|authorization|secret|password|bearer/i;

export type ConfiguredMcpServer = HostMcpServer & {
  readonly source: 'env' | 'settings';
  readonly legacy: boolean;
  readonly tokenEnv: string | null;
};

export type McpSaveResult =
  { ok: true; servers: HostMcpHttpServer[] } | { ok: false; message: string };

const invalidList = 'MCP server list is invalid';
const offTailnet =
  'An HTTP MCP server must be on the tailnet or a network in FAUVE_PRIVATE_NETWORKS';
const clearToken = 'A server off the tailnet takes a token only over https';
const tokenStays = 'A token stays in the gateway environment';
const tokenName = 'A token is named FAUVE_MCP_TOKEN_* on the gateway';
const repeated = 'A server name is repeated';
const taken = 'That name is already set in the gateway environment';
const tooMany = 'Too many MCP servers';

export function readEnvServers(env: NodeJS.ProcessEnv): {
  servers: ConfiguredMcpServer[];
  legacy: string | null;
} {
  const listed = envList(env.FAUVE_MCP_SERVERS, readPrivateNetworks(env));
  const legacy = legacyServer(env, listed);
  const servers = legacy.server === null ? listed : [...listed, legacy.server];
  if (servers.length > mcpServerMaxCount) {
    throw new Error('Too many MCP servers');
  }
  return { servers, legacy: legacy.name };
}

export function configuredServers(
  env: NodeJS.ProcessEnv,
  stored: unknown,
): { servers: ConfiguredMcpServer[]; legacy: string | null } {
  const fromEnv = readEnvServers(env);
  const names = new Set(fromEnv.servers.map((server) => server.name));
  const saved = readStored(stored, readPrivateNetworks(env)).filter(
    (server) => !names.has(server.name),
  );
  const room = Math.max(0, mcpServerMaxCount - fromEnv.servers.length);
  return { servers: [...fromEnv.servers, ...saved.slice(0, room)], legacy: fromEnv.legacy };
}

export function validateSettingsSave(
  input: unknown,
  envServers: readonly ConfiguredMcpServer[],
  networks: PrivateNetworks = noPrivateNetworks,
): McpSaveResult {
  if (hasSecretKey(input)) {
    return { ok: false, message: tokenStays };
  }
  if (hasBadTokenEnv(input)) {
    return { ok: false, message: tokenName };
  }
  const parsed = parseHostMcpSave(input);
  if (!parsed.success) {
    return { ok: false, message: invalidList };
  }
  const names = new Set<string>();
  const envNames = new Set(envServers.map((server) => server.name));
  if (envServers.length + parsed.data.servers.length > mcpServerMaxCount) {
    return { ok: false, message: tooMany };
  }
  for (const server of parsed.data.servers) {
    if (names.has(server.name)) {
      return { ok: false, message: repeated };
    }
    names.add(server.name);
    if (envNames.has(server.name)) {
      return { ok: false, message: taken };
    }
    try {
      if (sendsTokenInClear(server, networks)) {
        return { ok: false, message: clearToken };
      }
    } catch (error) {
      if (error instanceof TailnetError) {
        return { ok: false, message: offTailnet };
      }
      throw error;
    }
  }
  return {
    ok: true,
    servers: parsed.data.servers.map((server) => ({
      name: server.name,
      transport: 'http',
      url: server.url,
      tokenEnv: server.tokenEnv ?? null,
    })),
  };
}

function sendsTokenInClear(
  server: { readonly url: string; readonly tokenEnv?: string | null | undefined },
  networks: PrivateNetworks,
): boolean {
  const inspected = inspectTailnetUrl(server.url, networks);
  return (
    (server.tokenEnv ?? null) !== null &&
    inspected.kind === 'literal' &&
    inspected.pin.protocol === 'http:' &&
    !isTailnetAddress(inspected.pin.address)
  );
}

function envList(raw: string | undefined, networks: PrivateNetworks): ConfiguredMcpServer[] {
  if (raw === undefined || raw.trim() === '') {
    return [];
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('FAUVE_MCP_SERVERS must be a JSON array of servers');
  }
  if (hasSecretKey(parsed)) {
    throw new Error('FAUVE_MCP_SERVERS must not contain a token');
  }
  const result = parseHostMcpServerList(parsed);
  if (!result.success) {
    throw new Error('FAUVE_MCP_SERVERS must be a JSON array of servers');
  }
  const names = new Set<string>();
  return result.data.map((server) => {
    if (names.has(server.name)) {
      throw new Error('FAUVE_MCP_SERVERS repeats a server name');
    }
    names.add(server.name);
    if (server.transport === 'http') {
      let clear: boolean;
      try {
        clear = sendsTokenInClear(server, networks);
      } catch (error) {
        if (error instanceof TailnetError) {
          throw new Error(
            'FAUVE_MCP_SERVERS has a server outside the tailnet and FAUVE_PRIVATE_NETWORKS',
            { cause: error },
          );
        }
        throw error;
      }
      if (clear) {
        throw new Error(
          'FAUVE_MCP_SERVERS has a server off the tailnet that takes a token over http',
        );
      }
    }
    return stamp(server, false);
  });
}

function legacyServer(
  env: NodeJS.ProcessEnv,
  listed: readonly ConfiguredMcpServer[],
): { server: ConfiguredMcpServer | null; name: string | null } {
  const command = (env.FAUVE_MCP_COMMAND ?? '').trim();
  if (command.length === 0) {
    return { server: null, name: null };
  }
  if (hasControl(command)) {
    throw new Error('FAUVE_MCP_COMMAND is invalid');
  }
  const name = (env.FAUVE_MCP_SERVER_NAME ?? '').trim() || 'local';
  if (!serverName.test(name)) {
    throw new Error('FAUVE_MCP_SERVER_NAME is invalid');
  }
  if (listed.some((server) => server.name === name)) {
    throw new Error('FAUVE_MCP_SERVER_NAME is already in FAUVE_MCP_SERVERS');
  }
  return {
    name,
    server: {
      name,
      transport: 'stdio',
      command,
      args: mcpArgs(env.FAUVE_MCP_ARGS),
      source: 'env',
      legacy: true,
      tokenEnv: null,
    },
  };
}

function mcpArgs(raw: string | undefined): string[] {
  if (raw === undefined || raw.trim() === '') {
    return [];
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('FAUVE_MCP_ARGS must be a JSON array of strings');
  }
  if (
    !Array.isArray(parsed) ||
    parsed.some((item) => typeof item !== 'string' || hasControl(item))
  ) {
    throw new Error('FAUVE_MCP_ARGS must be a JSON array of strings');
  }
  return parsed;
}

function readStored(stored: unknown, networks: PrivateNetworks): ConfiguredMcpServer[] {
  const parsed = parseHostMcpSave({ servers: stored });
  if (!parsed.success) {
    return [];
  }
  const kept: ConfiguredMcpServer[] = [];
  for (const server of parsed.data.servers) {
    try {
      inspectTailnetUrl(server.url, networks);
    } catch {
      continue;
    }
    kept.push(stamp({ ...server, tokenEnv: server.tokenEnv ?? null }, false, 'settings'));
  }
  return kept;
}

function stamp(
  server: HostMcpServer,
  legacy: boolean,
  source: 'env' | 'settings' = 'env',
): ConfiguredMcpServer {
  if (server.transport === 'stdio') {
    return { ...server, args: server.args, source, legacy, tokenEnv: null };
  }
  return { ...server, tokenEnv: server.tokenEnv ?? null, source, legacy };
}

function hasControl(value: string): boolean {
  for (const char of value) {
    const code = char.charCodeAt(0);
    if (code <= 31 || code === 127) {
      return true;
    }
  }
  return false;
}

function hasSecretKey(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.some((item) => hasSecretKey(item));
  }
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  return Object.entries(value).some(([key, nested]) => {
    if (key !== 'tokenEnv' && secretKey.test(key)) {
      return true;
    }
    return hasSecretKey(nested);
  });
}

function hasBadTokenEnv(value: unknown): boolean {
  if (typeof value !== 'object' || value === null || !('servers' in value)) {
    return false;
  }
  const servers = value.servers;
  if (!Array.isArray(servers)) {
    return false;
  }
  return servers.some((server) => {
    if (typeof server !== 'object' || server === null || !('tokenEnv' in server)) {
      return false;
    }
    const tokenEnv = server.tokenEnv;
    return (
      tokenEnv !== null &&
      tokenEnv !== undefined &&
      (typeof tokenEnv !== 'string' || !tokenEnvName.test(tokenEnv))
    );
  });
}
