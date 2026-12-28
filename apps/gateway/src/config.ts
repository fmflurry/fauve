import { approvalTimeoutMaxMs, approvalTimeoutMinMs } from '@fauve/shared';
import path from 'node:path';

const builtWebRoot = path.resolve(import.meta.dirname, '../../desktop/dist/desktop/browser');

export type ListenConfig = {
  readonly host: string;
  readonly port: number;
  readonly dbPath: string;
  readonly corsOrigin: string;
  readonly rateLimitMax: number;
  readonly rateLimitWindowMs: number;
  readonly bodyLimitBytes: number;
  readonly approvalTimeoutMs: number;
  readonly sandboxRoot: string;
  readonly workspaceRoot: string;
  readonly sharedRoot: string;
  readonly attachmentsRoot: string;
  readonly profilesRoot: string;
  readonly voiceRoot: string;
  readonly browserDriver: 'playwright' | 'fake';
  readonly browserWindow: 'minimized' | 'headless';
  readonly hostComputer: boolean;
  readonly mcpCommand: string | undefined;
  readonly mcpArgs: readonly string[];
  readonly mcpServerName: string;
  readonly token: string | undefined;
  readonly trustLoopback: boolean;
  readonly webRoot: string;
  readonly hostnames: readonly string[];
};

function text(env: NodeJS.ProcessEnv, key: string, fallback: string): string {
  const value = env[key];
  if (value === undefined || value.trim() === '') {
    return fallback;
  }
  return value.trim();
}

function timeout(raw: string): number {
  const range = `from ${approvalTimeoutMinMs} to ${approvalTimeoutMaxMs} milliseconds`;
  if (!/^[0-9]+$/.test(raw)) {
    throw new Error(`FAUVE_APPROVAL_TIMEOUT_MS must be ${range}`);
  }
  const parsed = Number(raw);
  if (parsed < approvalTimeoutMinMs || parsed > approvalTimeoutMaxMs) {
    throw new Error(`FAUVE_APPROVAL_TIMEOUT_MS must be ${range}`);
  }
  return parsed;
}

function rateLimit(raw: string): number {
  if (!/^[0-9]+$/.test(raw)) {
    throw new Error('FAUVE_RATE_LIMIT_MAX must be an integer from 1 to 10000');
  }
  const parsed = Number(raw);
  if (parsed < 1 || parsed > 10_000) {
    throw new Error('FAUVE_RATE_LIMIT_MAX must be an integer from 1 to 10000');
  }
  return parsed;
}

function port(raw: string): number {
  if (!/^[0-9]+$/.test(raw)) {
    throw new Error('FAUVE_PORT must be an integer from 1 to 65535');
  }
  const parsed = Number(raw);
  if (parsed < 1 || parsed > 65535) {
    throw new Error('FAUVE_PORT must be an integer from 1 to 65535');
  }
  return parsed;
}

function trustLoopback(raw: string): boolean {
  const value = raw.toLowerCase();
  if (value === 'true') {
    return true;
  }
  if (value === 'false') {
    return false;
  }
  throw new Error('FAUVE_TRUST_LOOPBACK must be true or false');
}

function browserDriver(raw: string): 'playwright' | 'fake' {
  if (raw === 'playwright' || raw === 'fake') {
    return raw;
  }
  throw new Error('FAUVE_BROWSER_DRIVER must be playwright or fake');
}

function browserWindow(raw: string): 'minimized' | 'headless' {
  if (raw === 'minimized' || raw === 'headless') {
    return raw;
  }
  throw new Error('FAUVE_BROWSER_WINDOW must be minimized or headless');
}

function onOff(key: string, raw: string): boolean {
  if (raw === 'on' || raw === 'off') {
    return raw === 'on';
  }
  throw new Error(`${key} must be on or off`);
}

function mcpArgs(raw: string): string[] {
  if (raw.length === 0) {
    return [];
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('FAUVE_MCP_ARGS must be a JSON array of strings');
  }
  if (!Array.isArray(parsed) || parsed.some((item) => typeof item !== 'string')) {
    throw new Error('FAUVE_MCP_ARGS must be a JSON array of strings');
  }
  return parsed;
}

const hostnamesMax = 8;
const hostnamePattern =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;

function hostnames(raw: string): string[] {
  if (raw.length === 0) {
    return [];
  }
  const names = raw.split(',').map((name) => name.trim().toLowerCase());
  if (names.length > hostnamesMax || names.some((name) => !hostnamePattern.test(name))) {
    throw new Error('FAUVE_HOSTNAMES must be a comma-separated list of host names');
  }
  return names;
}

export function readListenConfig(env: NodeJS.ProcessEnv): ListenConfig {
  const dataDir = text(env, 'FAUVE_DATA_DIR', 'data');
  const token = text(env, 'FAUVE_GATEWAY_TOKEN', '');
  const mcpCommand = text(env, 'FAUVE_MCP_COMMAND', '');
  return {
    host: text(env, 'FAUVE_HOST', '127.0.0.1'),
    port: port(text(env, 'FAUVE_PORT', '4937')),
    dbPath: path.join(dataDir, 'fauve.sqlite'),
    corsOrigin: text(env, 'FAUVE_CORS_ORIGIN', '*'),
    rateLimitMax: rateLimit(text(env, 'FAUVE_RATE_LIMIT_MAX', '180')),
    rateLimitWindowMs: 10_000,
    bodyLimitBytes: 64 * 1024,
    approvalTimeoutMs: timeout(text(env, 'FAUVE_APPROVAL_TIMEOUT_MS', '60000')),
    sandboxRoot: path.join(dataDir, 'sandbox'),
    workspaceRoot: path.join(dataDir, 'workspace'),
    sharedRoot: path.join(dataDir, 'shared'),
    attachmentsRoot: path.join(dataDir, 'attachments'),
    profilesRoot: path.join(dataDir, 'profiles'),
    voiceRoot: path.join(dataDir, 'voice'),
    browserDriver: browserDriver(text(env, 'FAUVE_BROWSER_DRIVER', 'playwright')),
    browserWindow: browserWindow(text(env, 'FAUVE_BROWSER_WINDOW', 'minimized')),
    hostComputer: onOff('FAUVE_HOST_COMPUTER', text(env, 'FAUVE_HOST_COMPUTER', 'on')),
    mcpCommand: mcpCommand.length === 0 ? undefined : mcpCommand,
    mcpArgs: mcpArgs(text(env, 'FAUVE_MCP_ARGS', '')),
    mcpServerName: text(env, 'FAUVE_MCP_SERVER_NAME', 'local'),
    token: token.length === 0 ? undefined : token,
    trustLoopback: trustLoopback(text(env, 'FAUVE_TRUST_LOOPBACK', 'true')),
    webRoot: text(env, 'FAUVE_WEB_ROOT', builtWebRoot),
    hostnames: hostnames(text(env, 'FAUVE_HOSTNAMES', '')),
  };
}
