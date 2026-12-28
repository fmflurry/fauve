import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { WarmAgents, warmAgentsOptions } from './warm-agents.js';
import { LiveSessions } from './live-sessions.js';
import { AcpModelProvider } from './acp-provider.js';
import { agentTurnLimits } from './turn-limits.js';
import { AgentReaper } from './agent-reaper.js';
import { resolveOnPath } from './path-lookup.js';
import { managedClaude } from './claude-runtime.js';
import { ClaudeCodeModelProvider } from './claude-provider.js';
import { EchoModelProvider, type ModelProvider } from './echo-provider.js';
import { OllamaModelProvider } from './ollama-provider.js';
import { OpenAiCompatibleModelProvider } from './openai-provider.js';

const defaultModel = 'gpt-4o-mini';
const claudeEfforts = ['low', 'medium', 'high', 'xhigh', 'max'];

export function selectModelProvider(
  env: NodeJS.ProcessEnv,
  fetchImpl: typeof fetch,
  claudeCwd: () => string = () => process.cwd(),
  live = new LiveSessions(),
): ModelProvider {
  const choice = (env.FAUVE_PROVIDER ?? '').trim();
  if (choice === '') {
    const found = resolveOnPath(env.FAUVE_CLAUDE_COMMAND?.trim() || 'claude', env.PATH ?? '');
    return found === null ? new EchoModelProvider() : claudeProvider(env, found, claudeCwd);
  }
  if (choice === 'echo') {
    return new EchoModelProvider();
  }
  if (choice === 'openai') {
    const baseUrl = env.OPENAI_BASE_URL?.trim() ?? '';
    const apiKey = env.OPENAI_API_KEY?.trim() ?? '';
    if (baseUrl === '') {
      throw new Error('OPENAI_BASE_URL is required when FAUVE_PROVIDER=openai');
    }
    if (apiKey === '') {
      throw new Error('OPENAI_API_KEY is required when FAUVE_PROVIDER=openai');
    }
    const model = env.OPENAI_MODEL?.trim() || defaultModel;
    return new OpenAiCompatibleModelProvider({ baseUrl, apiKey, model, fetchImpl });
  }
  if (choice === 'ollama') {
    const baseUrl = httpBase(env.FAUVE_OLLAMA_URL?.trim() || 'http://127.0.0.1:11434');
    const model = env.FAUVE_OLLAMA_MODEL?.trim() || 'llama3.2';
    return new OllamaModelProvider({ baseUrl, model, fetchImpl });
  }
  if (choice === 'claude') {
    return claudeProvider(env, env.FAUVE_CLAUDE_COMMAND?.trim() || 'claude', claudeCwd);
  }
  if (choice === 'acp') {
    const command = env.FAUVE_ACP_COMMAND?.trim() ?? '';
    if (command === '') {
      throw new Error('FAUVE_ACP_COMMAND is required when FAUVE_PROVIDER=acp');
    }
    const limits = agentTurnLimits(env);
    return new AcpModelProvider({
      command,
      args: acpArgs(env.FAUVE_ACP_ARGS),
      root: acpRoot(env),
      idleTimeoutMs: limits.idleMs,
      maxTurnMs: limits.maxMs,
      prewarm: true,
      warm: new WarmAgents(warmAgentsOptions(env)),
      live,
      reaper: new AgentReaper({ capMs: limits.jobMaxMs }),
    });
  }
  throw new Error(`Unknown FAUVE_PROVIDER "${choice}"`);
}

function claudeProvider(
  env: NodeJS.ProcessEnv,
  command: string,
  claudeCwd: () => string,
): ModelProvider {
  const effort = env.FAUVE_CLAUDE_EFFORT?.trim() || undefined;
  if (effort !== undefined && !claudeEfforts.includes(effort)) {
    throw new Error(`FAUVE_CLAUDE_EFFORT must be one of ${claudeEfforts.join(', ')}`);
  }
  return new ClaudeCodeModelProvider({
    get command() {
      if (env.FAUVE_CLAUDE_COMMAND?.trim() || process.platform === 'win32') return command;
      return env.CLAUDE_CODE_EXECUTABLE?.trim() || managedClaude(env) || command;
    },
    model: env.FAUVE_CLAUDE_MODEL?.trim() || 'sonnet',
    effort,
    cwd: claudeCwd(),
  });
}

function httpBase(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('FAUVE_OLLAMA_URL must be an http(s) URL');
  }
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password) {
    throw new Error('FAUVE_OLLAMA_URL must be an http(s) URL');
  }
  return raw.replace(/\/+$/, '');
}

export function defaultAgentBase(
  platform: NodeJS.Platform = process.platform,
  darwinUserDir: () => string | null = readDarwinUserDir,
  uid: number | undefined = process.getuid?.(),
): string {
  if (platform === 'darwin') {
    const dir = darwinUserDir();
    return path.join(dir ?? tmpdir(), 'fauve');
  }
  if (platform === 'win32') {
    return path.join(tmpdir(), 'fauve');
  }
  return path.join('/var/tmp', `fauve-${uid ?? 'user'}`);
}

function readDarwinUserDir(): string | null {
  try {
    const dir = execFileSync('/usr/bin/getconf', ['DARWIN_USER_DIR'], {
      encoding: 'utf8',
      timeout: 5_000,
    }).trim();
    return dir === '' ? null : realpathSync(dir);
  } catch {
    return null;
  }
}

let agentBase: string | null = null;
export function sharedAgentBase(): string {
  agentBase ??= defaultAgentBase();
  return agentBase;
}

export const legacyAcpRoot = (): string => path.join(homedir(), '.fauve', 'acp');

export function acpRoot(env: NodeJS.ProcessEnv, base: () => string = sharedAgentBase): string {
  const raw = env.FAUVE_ACP_ROOT?.trim() ?? '';
  if (raw === '') {
    return path.join(base(), 'acp');
  }
  return raw.startsWith('~/') ? path.join(homedir(), raw.slice(2)) : raw;
}

export function insideHome(dir: string, home = homedir()): boolean {
  const relative = path.relative(path.resolve(home), path.resolve(dir));
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

export function acpArgs(raw: string | undefined): string[] {
  if (raw === undefined || raw.trim() === '') {
    return [];
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = null;
  }
  if (!Array.isArray(parsed) || !parsed.every((arg) => typeof arg === 'string')) {
    throw new Error('FAUVE_ACP_ARGS must be a JSON array of strings');
  }
  return parsed;
}
