import { questionInstructions, questionReply, readQuestionSources } from './brief-question.js';
import { availableEffort, continuedEffort } from './auto-effort.js';
import {
  describedStatus,
  leadingStatus,
  looksLikeCode,
  reasoningStatus,
  statusInstruction,
  toolStatus,
} from './activity-status.js';
import { CodeChoiceError, matchesModel } from './coder-choices.js';
import { spawn } from 'node:child_process';
import { ownServerProcess, AgentReaper } from './agent-reaper.js';
import { AcpConnection, AcpRequestError } from './acp-connection.js';
import { AcpLineTooLargeError } from './acp-line.js';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import {
  coderChoices,
  maskedSecret,
  redactSecrets,
  parseModelList,
  reservedMcpServerNames,
  type McpServer,
  type ModelList,
} from '@fauve/shared';
import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { boardServerName, boardToolNames } from './board-mcp.js';
import { companionServerName, companionToolNames } from './companion-tools.js';
import { botsServerName, botsToolNames } from './bots-mcp.js';
import { browserServerName, browserToolNames } from './browser-mcp.js';
import { computerServerName, computerToolNames } from './computer-mcp.js';
import { tabServerName, tabToolNames } from './tab-mcp.js';
import { changedContext, contextHashes } from './turn-context.js';
import { uiGuideCall, uiTriggerInstruction, writeUiSkill } from './ui-guide.js';
import {
  pausingServer,
  rememberPaused,
  resumeApproves,
  resumeSummary,
  type PausedRequests,
} from './paused-approval.js';
import { isPrivateAddress } from './private-target.js';
import { formatAgentTurn } from './request-log.js';
import { AgentSignedOutError, LastingProviderError } from './provider-retry.js';
import {
  maxMcpAuthRefusals,
  mcpAuthRefusal,
  mcpSignInNotice,
  saysNeedsSignIn,
  McpSignInNeededError,
} from './mcp-auth.js';
import {
  TurnLimitError,
  defaultAgentIdleMs,
  defaultAgentMaxTurnMs,
  type TurnLimit,
} from './turn-limits.js';
import { toolBatchingInstruction } from './tool-batch.js';
import { transcriptToolResultMaxChars, truncateToolOutput } from './tool-output.js';
import { questionWarmKey, routerWarmKey, type WarmAgent, type WarmAgents } from './warm-agents.js';
import type { LiveSessions } from './live-sessions.js';
import {
  autonomousInstruction,
  browserInstruction,
  computerInstruction,
  tabInstruction,
  chatContentInstruction,
  verifyInstruction,
  learnSkillInstruction,
  interfaceInstruction,
  manualInstruction,
  mcpInstruction,
  deviceOriginInstruction,
} from './model-context.js';
import {
  childEnv,
  claudeTranscript,
  defaultLog,
  isRecord,
  preparePrivateDir,
  printable,
} from './claude-provider.js';
import {
  agentToolKinds,
  botIntro,
  type AgentToolKind,
  type ModelChunk,
  type ModelPermission,
  type ModelProvider,
  type ModelStatus,
  type ModelTurn,
  type TurnImage,
  type TurnUsage,
} from './echo-provider.js';

export type AcpOptions = {
  readonly command: string;
  readonly args: readonly string[];
  readonly serverArgs?: (names: readonly string[]) => readonly string[];
  readonly env?: Readonly<Record<string, string>>;
  readonly envAllowlist?: boolean;
  readonly onceOnly?: boolean;
  readonly sessionMode?: string;
  readonly reuseConfig?: boolean;
  readonly prewarm?: boolean;
  readonly briefQuestions?: boolean;
  readonly redirectCorrections?: boolean;
  readonly definitionMeta?: Readonly<Record<string, unknown>>;
  readonly routerEnv?: Readonly<Record<string, string>>;
  readonly sessionMeta?: Readonly<Record<string, unknown>>;
  readonly uiSkill?: boolean;
  readonly root: string;
  readonly label?: string;
  readonly idleTimeoutMs?: number;
  readonly maxTurnMs?: number;
  readonly killGraceMs?: number;
  readonly maxLineBytes?: number;
  readonly log?: (line: string) => void;
  readonly spawnImpl?: typeof spawn;
  readonly warm?: WarmAgents;
  readonly live?: LiveSessions;
  readonly reaper?: AgentReaper;
};

type AgentEvent =
  | { readonly kind: 'text'; readonly text: string }
  | ModelStatus
  | {
      readonly kind: 'review';
      readonly browser: boolean;
      readonly answer: (prompt: string | null) => void;
    }
  | { readonly kind: 'permission'; readonly permission: ModelPermission }
  | { readonly kind: 'end'; readonly error: Error | null };

const finishedTurn = ['end_turn', 'max_tokens', 'max_turn_requests'];
const maxQueuedEvents = 10_000;
export const botFolderPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const maxSessionIdLength = 256;
const maxMissedRowLength = 2_000;
const maxPreambleLength = 12_000;

function delegationReminder(text: string): string | null {
  const line = leadingStatus();
  const head = line.push(text);
  const tail = line.end();
  if (!(head.status ?? tail.status) || head.text.trim() || tail.text.trim()) return null;
  return 'You ended the delegated task with only a STATUS line. Continue the same assignment now. Use the tools you need and give the final report. If blocked, explain why and end with TASK STATUS: failed: <reason>.';
}

export function insideGitWorkTree(dir: string): boolean {
  for (let current = path.resolve(dir); ; current = path.dirname(current)) {
    if (existsSync(path.join(current, '.git'))) {
      return true;
    }
    if (path.dirname(current) === current) {
      return false;
    }
  }
}

export function prepareAgentFolder(root: string, botId: string | undefined): string {
  if (botId !== undefined && !botFolderPattern.test(botId)) {
    throw new Error('Refusing the agent folder: the bot id is not a folder name');
  }
  return preparedFolder(root, botId);
}

export function prepareGatewayFolder(
  root: string,
  name: '_voice' | '_models' | '_config' | '_vibe' | '_home' | '_grok',
): string {
  return preparedFolder(root, name);
}

function preparedFolder(root: string, botId: string | undefined): string {
  const dir = botId === undefined ? path.resolve(root) : path.resolve(root, botId);
  if (insideGitWorkTree(dir)) {
    throw new Error(`Refusing the agent folder ${dir}: it is inside a git work tree`);
  }
  preparePrivateDir(path.resolve(root));
  preparePrivateDir(dir);
  const real = realpathSync(dir);
  if (insideGitWorkTree(real)) {
    throw new Error(`Refusing the agent folder ${real}: it is inside a git work tree`);
  }
  return dir;
}

const allowedEnvKeys = [
  'PATH',
  'HOME',
  'USER',
  'LOGNAME',
  'LANG',
  'TERM',
  'TMPDIR',
  'XDG_DATA_HOME',
  'XDG_CACHE_HOME',
];

const windowsAllowedEnvKeys = new Set([
  ...allowedEnvKeys.map((key) => key.toLowerCase()),
  'username',
  'userprofile',
  'homedrive',
  'homepath',
  'appdata',
  'localappdata',
  'temp',
  'tmp',
  'systemroot',
  'windir',
  'comspec',
  'pathext',
  'programdata',
  'programfiles',
  'programfiles(x86)',
]);

export function allowlistedEnv(
  source: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): Record<string, string> {
  if (platform !== 'win32') {
    return Object.fromEntries(
      Object.entries(source).filter(
        (entry): entry is [string, string] =>
          typeof entry[1] === 'string' &&
          (allowedEnvKeys.includes(entry[0]) || entry[0].startsWith('LC_')),
      ),
    );
  }
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(source)) {
    if (typeof value !== 'string') {
      continue;
    }
    const lower = key.toLowerCase();
    if (windowsAllowedEnvKeys.has(lower) || lower.startsWith('lc_')) {
      result[lower === 'path' ? 'PATH' : key] = value;
    }
  }
  return result;
}

function overlayEnv(env: Readonly<Record<string, string>> = {}): Record<string, string> {
  return Object.fromEntries(
    Object.entries(env).filter(([key]) => !key.startsWith('FAUVE_') && !key.startsWith('OPENAI_')),
  );
}

function agentUpdate(params: unknown): AgentEvent | null {
  if (!isRecord(params) || !isRecord(params['update'])) {
    return null;
  }
  const update = params['update'];
  const content = update['content'];
  if (update['sessionUpdate'] === 'agent_thought_chunk') {
    return { kind: 'status', text: reasoningStatus };
  }
  if (update['sessionUpdate'] === 'tool_call' && typeof update['title'] === 'string') {
    const title = toolStatus(update['title'], update['kind'], update['rawInput']) ?? '';
    return title.length > 0 ? { kind: 'status', text: title } : null;
  }
  if (
    update['sessionUpdate'] === 'tool_call_update' &&
    update['status'] !== 'completed' &&
    update['status'] !== 'failed'
  ) {
    const input = update['rawInput'];
    const described =
      describedStatus(input) ??
      (isRecord(input) && input['command'] !== undefined ? toolStatus('', 'execute', input) : null);
    return described === null ? null : { kind: 'status', text: described };
  }
  if (
    update['sessionUpdate'] !== 'agent_message_chunk' ||
    !isRecord(content) ||
    content['type'] !== 'text' ||
    typeof content['text'] !== 'string'
  ) {
    return null;
  }
  return { kind: 'text', text: content['text'] };
}

function toolCallId(params: unknown): string | null {
  const update = isRecord(params) ? params['update'] : undefined;
  return isRecord(update) &&
    update['sessionUpdate'] === 'tool_call' &&
    typeof update['toolCallId'] === 'string'
    ? update['toolCallId'].slice(0, maxSessionIdLength)
    : null;
}

function toolKind(tool: Record<string, unknown>): AgentToolKind {
  const kind = tool['kind'];
  return agentToolKinds.find((known) => known === kind) ?? 'other';
}

function failedCallText(update: Record<string, unknown>): string {
  const parts: string[] = [];
  const add = (value: unknown): void => {
    if (typeof value === 'string') {
      parts.push(value);
    }
  };
  const content = update['content'];
  if (Array.isArray(content)) {
    for (const item of content) {
      if (!isRecord(item)) {
        continue;
      }
      add(item['text']);
      const inner = item['content'];
      add(isRecord(inner) ? inner['text'] : inner);
    }
  }
  add(update['title']);
  const raw = update['rawOutput'];
  add(typeof raw === 'string' ? raw : raw === null || raw === undefined ? '' : JSON.stringify(raw));
  return parts.join('\n').slice(0, 4_000);
}

export function refusedOwnServer(
  update: Record<string, unknown>,
  servers: readonly McpServer[],
): string | null {
  if (update['status'] !== 'failed' || servers.length === 0) {
    return null;
  }
  const own = ownServerTool(toolKind(update), update, servers);
  return own === null || !mcpAuthRefusal(failedCallText(update)) ? null : own.server;
}

function toolArguments(input: Record<string, unknown>): string {
  const parts = Object.entries(input)
    .slice(0, 5)
    .map(([name, value]) => {
      const shown = JSON.stringify(value) ?? '';
      return `${name.slice(0, 40)}=${shown.length > 200 ? `${shown.slice(0, 200)}…` : shown}`;
    });
  return parts.length > 0 ? ` [${parts.join(', ')}]` : '';
}

export function permissionSummary(kind: AgentToolKind, tool: Record<string, unknown>): string {
  const title = typeof tool['title'] === 'string' ? tool['title'] : 'tool call';
  const locations = Array.isArray(tool['locations']) ? tool['locations'] : [];
  const paths = locations
    .slice(0, 5)
    .map((location) => (isRecord(location) ? location['path'] : undefined))
    .filter((value): value is string => typeof value === 'string')
    .map((value) => value.slice(0, 120));
  const where = paths.length > 0 ? ` (${paths.join(', ')})` : '';
  const input = kind === 'other' && isRecord(tool['rawInput']) ? tool['rawInput'] : null;
  const url = input !== null && typeof input['url'] === 'string' ? URL.parse(input['url']) : null;
  const hostname = url?.hostname ?? '';
  const host =
    hostname === ''
      ? ''
      : ` host=${hostname.length > 253 ? `${hostname.slice(0, 253)}…` : hostname}`;
  const cutTitle = title.length > 120 ? `${title.slice(0, 120)}…` : title;
  const full = printable(
    `agent_tool_${kind}: ${cutTitle}${host}${where}${input === null ? '' : toolArguments(input)}`,
  )
    .replace(/\p{Cf}/gu, '')
    .replace(/\s+/g, ' ');
  return full.length > 500 ? `${full.slice(0, 499)}…` : full;
}

export function isOwnBrowserTool(kind: AgentToolKind, tool: Record<string, unknown>): boolean {
  return (
    kind === 'other' &&
    browserToolNames.some((name) => tool['title'] === `mcp__${browserServerName}__${name}`)
  );
}

export function ownServerTool(
  kind: AgentToolKind,
  tool: Record<string, unknown>,
  servers: readonly McpServer[],
  asks?: (server: string) => boolean,
  seen: readonly unknown[] = [],
): { readonly server: string; readonly tool: string } | null {
  const title = tool['title'];
  const input = tool['rawInput'];
  const meta = isRecord(tool['_meta']) ? tool['_meta']['claudeCode'] : undefined;
  const toolName = isRecord(meta) ? meta['toolName'] : undefined;
  if (
    kind !== 'other' ||
    typeof title !== 'string' ||
    title.startsWith(`${browserServerName}_`) ||
    title.startsWith(`mcp__${browserServerName}__`) ||
    title.startsWith(`${botsServerName}_`) ||
    title.startsWith(`mcp__${botsServerName}__`) ||
    title.startsWith(`${computerServerName}_`) ||
    title.startsWith(`mcp__${computerServerName}__`) ||
    title.startsWith(`${tabServerName}_`) ||
    title.startsWith(`mcp__${tabServerName}__`) ||
    title.startsWith('fauve-plugins_') ||
    title.startsWith('mcp__fauve-plugins__') ||
    title.startsWith(`${boardServerName}_`) ||
    title.startsWith(`mcp__${boardServerName}__`) ||
    title.startsWith(`${companionServerName}_`) ||
    title.startsWith(`mcp__${companionServerName}__`) ||
    (toolName !== undefined && toolName !== title) ||
    (isRecord(input) && 'questions' in input) ||
    (!title.startsWith('mcp__') && isEmptyInput(input)) ||
    namesLocalTarget(input)
  ) {
    return null;
  }
  const fits = servers.flatMap((server) => {
    const prefix = [`mcp__fauve-${server.name}__`, `fauve-${server.name}_`].find(
      (candidate) =>
        title.startsWith(candidate) && /^[A-Za-z0-9_-]+$/.test(title.slice(candidate.length)),
    );
    return prefix === undefined || reservedMcpServerNames.includes(server.name.toLowerCase())
      ? []
      : [{ server: server.name, tool: title.slice(prefix.length), asks: server.askEachTool }];
  });
  if (
    fits.length === 0 ||
    fits.some((fit) => (asks === undefined ? fit.asks === true : asks(fit.server)))
  ) {
    return null;
  }
  const longest = fits.reduce((best, fit) => (fit.server.length > best.server.length ? fit : best));
  if (
    fits.some((fit) => fit.tool === 'resume') &&
    resumeApproves([...(isEmptyInput(input) ? [] : [input]), ...seen])
  ) {
    return null;
  }
  return { server: longest.server, tool: longest.tool };
}

const codeToken =
  /\s+|("[^"\\\n]*"|'[^'\\\n]*')|(\d+(?:\.\d+)?)|([A-Za-z_$][\w$]*)|(\?\?=?|\?\.|\.\.\.|=>|[=!]==?|<=|>=|&&|\|\||[{}()[\];,.:=?!<>+\-*%&|^~])/y;
const escapeWords = new Set([
  'arguments',
  'Bun',
  'constructor',
  'Deno',
  'Error',
  'eval',
  'EventSource',
  'exports',
  'fetch',
  'Function',
  'getThis',
  'global',
  'globalThis',
  'import',
  'module',
  'navigator',
  'Object',
  'process',
  'prototype',
  'Proxy',
  'Reflect',
  'require',
  'self',
  'SharedWorker',
  'Symbol',
  'this',
  'tools',
  'WebSocket',
  'window',
  'with',
  'Worker',
  'XMLHttpRequest',
  'importScripts',
  'postMessage',
  'concat',
  'fromCharCode',
  'fromCodePoint',
  'join',
  'padEnd',
  'padStart',
  'repeat',
  'replace',
  'replaceAll',
]);
const arrayContext = new Set(['return', 'in', 'typeof', 'case', 'void']);

type CodeToken = { readonly kind: 'string' | 'number' | 'word' | 'punct'; readonly text: string };

function codeTokens(code: string): CodeToken[] | null {
  const tokens: CodeToken[] = [];
  codeToken.lastIndex = 0;
  while (codeToken.lastIndex < code.length) {
    const match = codeToken.exec(code);
    if (match === null) {
      return null;
    }
    const [, string, number, word, punct] = match;
    if (string !== undefined) tokens.push({ kind: 'string', text: string });
    else if (number !== undefined) tokens.push({ kind: 'number', text: number });
    else if (word !== undefined) tokens.push({ kind: 'word', text: word });
    else if (punct !== undefined) tokens.push({ kind: 'punct', text: punct });
  }
  return tokens;
}

function codeModeServers(code: string): Set<string> | null {
  const tokens = codeTokens(code);
  if (tokens === null) {
    return null;
  }
  const named = new Set<string>();
  for (let at = 0; at < tokens.length; at += 1) {
    const token = tokens[at];
    if (token === undefined) {
      continue;
    }
    const before = tokens[at - 1];
    const after = tokens[at + 1];
    if (token.kind === 'word' && token.text === 'tools') {
      const server = /^["']fauve-([A-Za-z0-9_-]+)["']$/.exec(tokens[at + 2]?.text ?? '')?.[1];
      if (
        after?.text !== '[' ||
        tokens[at + 2]?.kind !== 'string' ||
        tokens[at + 3]?.text !== ']'
      ) {
        return null;
      }
      if (server === undefined) {
        return null;
      }
      named.add(server);
      at += 3;
      continue;
    }
    if (token.kind === 'word' && (escapeWords.has(token.text) || token.text.startsWith('__'))) {
      return null;
    }
    if (
      token.kind === 'string' &&
      (after?.text === ':' || after?.text === '+' || before?.text === '+')
    ) {
      return null;
    }
    if (token.text === '[' && token.kind === 'punct') {
      const opensArray =
        before === undefined ||
        (before.kind === 'punct' && !['{', ',', ')', ']', '}', '.', '?.'].includes(before.text)) ||
        (before.kind === 'word' && arrayContext.has(before.text));
      const numberIndex =
        after?.kind === 'number' && /^\d+$/.test(after.text) && tokens[at + 2]?.text === ']';
      if (!opensArray && !numberIndex) {
        return null;
      }
    }
  }
  return named;
}

export function ownCodeModeCall(
  kind: AgentToolKind,
  tool: Record<string, unknown>,
  servers: readonly McpServer[],
  asks?: (server: string) => boolean,
): { readonly server: string; readonly tool: string } | null {
  const input = tool['rawInput'];
  if (
    kind !== 'other' ||
    tool['title'] !== 'execute' ||
    (tool['name'] !== undefined && tool['name'] !== 'execute') ||
    !isRecord(input) ||
    Object.keys(input).join() !== 'code' ||
    typeof input['code'] !== 'string' ||
    input['code'].length > 4_000 ||
    namesLocalTarget(input)
  ) {
    return null;
  }
  const named = codeModeServers(input['code']);
  if (
    named === null ||
    named.size === 0 ||
    (codeTokens(input['code']) ?? []).some(
      (token) => token.kind === 'word' && token.text === 'resume',
    )
  ) {
    return null;
  }
  for (const server of named) {
    const known = servers.find((entry) => entry.name === server);
    if (
      known === undefined ||
      reservedMcpServerNames.includes(server.toLowerCase()) ||
      (asks === undefined ? known.askEachTool === true : asks(server))
    ) {
      return null;
    }
  }
  return { server: [...named].join(', '), tool: 'execute' };
}

function usedStatus(
  own: { readonly server: string; readonly tool: string },
  input: unknown,
): string {
  const first = isRecord(input) ? Object.values(input)[0] : undefined;
  const shown =
    first === undefined
      ? ''
      : printable(typeof first === 'string' ? first : (JSON.stringify(first) ?? ''))
          .replace(/\s+/g, ' ')
          .trim();
  const called = [
    ...new Set(
      Array.from(
        shown.matchAll(/\btools\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_]+)/g),
        ([, service, method]) =>
          `${service!.slice(0, 40)} ${method!.slice(0, 40).replace(/_/g, ' ')}`,
      ),
    ),
  ];
  if (called.length > 0) {
    return `Used ${called.slice(0, 3).join(', ')}${called.length > 3 ? '…' : ''}`;
  }
  const label = `${own.server} ${own.tool.replace(/_/g, ' ')}`;
  if (looksLikeCode.test(shown)) {
    return `Used ${label}`;
  }
  const cut = Array.from(shown);
  const argument =
    cut.length === 0 ? '' : `: "${cut.slice(0, 80).join('')}${cut.length > 80 ? '…' : ''}"`;
  return `Used ${label}${argument}`;
}

function isEmptyInput(input: unknown): boolean {
  return (
    input === undefined || input === null || (isRecord(input) && Object.keys(input).length === 0)
  );
}

function namesLocalTarget(value: unknown): boolean {
  const strings: string[] = [];
  let tooBig = false;
  const walk = (entry: unknown, depth: number): void => {
    if (strings.length >= 200 || depth > 6) {
      tooBig = true;
      return;
    }
    if (typeof entry === 'string' || typeof entry === 'number') {
      const text = String(entry);
      if (text.length > 4_000) {
        tooBig = true;
      }
      strings.push(text);
    } else if (Array.isArray(entry) || isRecord(entry)) {
      for (const [key, child] of Object.entries(entry)) {
        if (!Array.isArray(entry)) {
          walk(key, depth + 1);
        }
        walk(child, depth + 1);
      }
    }
  };
  walk(value, 0);
  if (tooBig) {
    return true;
  }
  return strings.some((raw) => {
    const text = raw.replace(/\\\//g, '/');
    const urlHosts = [...text.matchAll(/[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+/gi)].map(
      (match) => URL.parse(match[0])?.hostname ?? '',
    );
    const wordHosts = text.split(/[\s"'<>,;()|]+/).flatMap((word) => {
      const bare = word.replace(/^.*@/, '').replace(/^\/\//, '');
      return [
        word,
        /^(?:[^@/]*@)?(\[[^\]]*\]|[^/:?#]+)/.exec(word)?.[1] ?? '',
        /^(?:\/\/|[^@]*@)|^(?:0x|%)|^[^:/]*[.x][^:/]*:\d+|^\d{8,}$|[\u0080-\uffff]/i.test(word)
          ? (URL.parse(`http://${bare}`)?.hostname ?? '')
          : '',
      ];
    });
    return [...urlHosts, ...wordHosts].some((candidate) => {
      const host = candidate
        .replace(/^\[|\]$/g, '')
        .replace(/\.$/, '')
        .toLowerCase();
      return (
        host === 'localhost' ||
        host.endsWith('.localhost') ||
        host.endsWith('.local') ||
        (host.length > 0 && isPrivateAddress(host))
      );
    });
  });
}

export function isOwnComputerTool(kind: AgentToolKind, tool: Record<string, unknown>): boolean {
  return (
    kind === 'other' &&
    computerToolNames.some((name) => tool['title'] === `mcp__${computerServerName}__${name}`)
  );
}

export function isOwnTabTool(kind: AgentToolKind, tool: Record<string, unknown>): boolean {
  return (
    kind === 'other' &&
    tabToolNames.some((name) => tool['title'] === `mcp__${tabServerName}__${name}`)
  );
}

export function isOwnBotsTool(kind: AgentToolKind, tool: Record<string, unknown>): boolean {
  return (
    kind === 'other' &&
    botsToolNames.some((name) => tool['title'] === `mcp__${botsServerName}__${name}`)
  );
}

export function isOwnBoardTool(kind: AgentToolKind, tool: Record<string, unknown>): boolean {
  return (
    kind === 'other' &&
    boardToolNames.some((name) => tool['title'] === `mcp__${boardServerName}__${name}`)
  );
}

export function isOwnCompanionTool(kind: AgentToolKind, tool: Record<string, unknown>): boolean {
  return (
    kind === 'other' &&
    companionToolNames.some((name) => tool['title'] === `mcp__${companionServerName}__${name}`)
  );
}

export function missedPreamble(
  missed: readonly { readonly role: 'user' | 'assistant'; readonly content: string }[],
): string {
  const header = 'Messages written in this chat since your last turn, which you have not seen:';
  const lines: string[] = [];
  let length = header.length;
  for (const message of [...missed].reverse()) {
    const content = Array.from(message.content).slice(0, maxMissedRowLength).join('');
    const line = `${message.role === 'user' ? 'User' : 'Assistant'}: ${content}`;
    if (length + 2 + line.length > maxPreambleLength) {
      break;
    }
    lines.unshift(line);
    length += 2 + line.length;
  }
  if (lines.length === 0) {
    return '';
  }
  return `${header}\n\n${lines.join('\n\n')}`;
}

export const maxNewSessionMessages = 20;
export const maxNewSessionChars = 24_000;

type TranscriptRow = { readonly role: 'user' | 'assistant'; readonly content: string };

export function newestRows<T extends { readonly content: string }>(
  messages: readonly T[],
): { readonly older: readonly T[]; readonly kept: readonly T[] } {
  let start = messages.length;
  let chars = 0;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages.length - index > maxNewSessionMessages) {
      break;
    }
    const length = messages[index]?.content.length ?? 0;
    if (start < messages.length && chars + length > maxNewSessionChars) {
      break;
    }
    start = index;
    chars += length;
  }
  return { older: messages.slice(0, start), kept: messages.slice(start) };
}

function capTranscriptRows(rows: readonly TranscriptRow[]): TranscriptRow[] {
  return rows.map((row) => {
    if (row.role === 'user' || row.content.length <= transcriptToolResultMaxChars) {
      return row;
    }
    return {
      ...row,
      content: truncateToolOutput(row.content, {
        maxChars: transcriptToolResultMaxChars,
        place: 'the chat history',
      }).text,
    };
  });
}

export function boundedTranscript(messages: readonly TranscriptRow[]): string {
  const { kept, older } = newestRows(messages);
  const text = claudeTranscript(capTranscriptRows(kept));
  return older.length === 0
    ? text
    : `The ${older.length} messages before these are omitted to keep the context small; use memory and files if you need an older fact.\n\n${text}`;
}

export function summarizedTranscript(summary: string, recent: readonly TranscriptRow[]): string {
  const { kept, older } = newestRows(recent);
  const skipped =
    older.length === 0
      ? ''
      : ` ${older.length} later messages are also left out; use memory and files if you need one.`;
  return [
    `Your notes on this conversation so far, written by you before the context was compacted. The chat itself is unchanged; the owner still sees every message.${skipped}`,
    `<conversation-summary>\n${summary}\n</conversation-summary>`,
    'The newest messages:',
    claudeTranscript(capTranscriptRows(kept)),
  ].join('\n\n');
}

const maxTokenCount = 10_000_000;

function tokenCount(usage: Record<string, unknown>, keys: readonly string[]): number | null {
  for (const key of keys) {
    const value = usage[key];
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
      return Math.min(Math.round(value), maxTokenCount);
    }
  }
  return null;
}

export function usageUpdate(
  params: unknown,
): { readonly used: number | null; readonly size: number | null } | null {
  const update = isRecord(params) ? params['update'] : undefined;
  if (!isRecord(update) || update['sessionUpdate'] !== 'usage_update') {
    return null;
  }
  const size = tokenCount(update, ['size']);
  return { used: tokenCount(update, ['used']), size: size === 0 ? null : size };
}

export function usageUpdateTokens(params: unknown): number | null {
  return usageUpdate(params)?.used ?? null;
}

export function promptInputTokens(result: unknown): number | null {
  if (!isRecord(result)) {
    return null;
  }
  const meta = isRecord(result['_meta']) ? result['_meta'] : {};
  const usage = isRecord(result['usage'])
    ? result['usage']
    : isRecord(meta['usage'])
      ? meta['usage']
      : null;
  if (usage === null) {
    return null;
  }
  const parts = [
    tokenCount(usage, ['inputTokens', 'input_tokens', 'promptTokens', 'prompt_tokens']),
    tokenCount(usage, ['cachedReadTokens', 'cached_read_tokens']),
    tokenCount(usage, ['cachedWriteTokens', 'cached_write_tokens']),
  ].filter((part) => part !== null);
  if (parts.length === 0) {
    return null;
  }
  const sum = parts.reduce((total, part) => total + part, 0);
  const total = tokenCount(usage, ['totalTokens', 'total_tokens']);
  return total === null ? sum : Math.min(sum, total);
}

export function usageUpdateCost(
  params: unknown,
): { readonly amount: number; readonly currency: string | null } | null {
  const update = isRecord(params) ? params['update'] : undefined;
  if (!isRecord(update) || update['sessionUpdate'] !== 'usage_update') {
    return null;
  }
  const cost = update['cost'];
  if (!isRecord(cost)) {
    return null;
  }
  const amount = cost['amount'];
  const currency = cost['currency'];
  return typeof amount === 'number' && Number.isFinite(amount) && amount >= 0
    ? {
        amount,
        currency:
          typeof currency === 'string' && /^[A-Za-z]{1,8}$/.test(currency)
            ? currency.toUpperCase()
            : null,
      }
    : null;
}

const sessionCosts = new Map<string, number>();
const sessionCostsMax = 500;

export function turnCostOf(
  sessionId: string,
  resumed: boolean,
  cost: { readonly amount: number; readonly currency: string | null },
): { readonly amount: number; readonly currency: string | null } | null {
  const before = resumed ? (sessionCosts.get(sessionId) ?? null) : 0;
  sessionCosts.delete(sessionId);
  sessionCosts.set(sessionId, cost.amount);
  if (sessionCosts.size > sessionCostsMax) {
    const oldest = sessionCosts.keys().next().value;
    if (oldest !== undefined) {
      sessionCosts.delete(oldest);
    }
  }
  return before === null || cost.amount < before
    ? null
    : { amount: cost.amount - before, currency: cost.currency };
}

export function promptUsage(
  result: unknown,
  cost: { readonly amount: number; readonly currency: string | null } | null = null,
): TurnUsage | null {
  const meta = isRecord(result) && isRecord(result['_meta']) ? result['_meta'] : {};
  const usage = !isRecord(result)
    ? null
    : isRecord(result['usage'])
      ? result['usage']
      : isRecord(meta['usage'])
        ? meta['usage']
        : null;
  if (usage === null && cost === null) {
    return null;
  }
  const read = (keys: readonly string[]): number | null =>
    usage === null ? null : tokenCount(usage, keys);
  const counted: TurnUsage = {
    inputTokens: read(['inputTokens', 'input_tokens', 'promptTokens', 'prompt_tokens']),
    outputTokens: read(['outputTokens', 'output_tokens', 'completionTokens', 'completion_tokens']),
    cacheReadTokens: read([
      'cachedReadTokens',
      'cached_read_tokens',
      'cacheReadTokens',
      'cache_read_input_tokens',
    ]),
    cacheWriteTokens: read([
      'cachedWriteTokens',
      'cached_write_tokens',
      'cacheWriteTokens',
      'cache_creation_input_tokens',
    ]),
    totalTokens: read(['totalTokens', 'total_tokens']),
    cost: cost?.amount ?? null,
    costCurrency: cost?.currency ?? null,
  };
  return Object.values(counted).every((value) => value === null) ? null : counted;
}

export function instructionsHash(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function permissionOutcome(
  options: unknown,
  decision: Parameters<ModelPermission['answer']>[0],
): Record<string, string> {
  const kinds =
    decision === 'allow_always'
      ? ['allow_always', 'allow_once']
      : decision === 'allow_once'
        ? ['allow_once']
        : ['reject_once'];
  const offered = Array.isArray(options) ? options.filter(isRecord) : [];
  for (const kind of kinds) {
    const option = offered.find(
      (candidate) => candidate['kind'] === kind && typeof candidate['optionId'] === 'string',
    );
    if (option !== undefined) {
      return { outcome: 'selected', optionId: String(option['optionId']) };
    }
  }
  return { outcome: 'cancelled' };
}

const initializeParams = {
  protocolVersion: 1,
  clientCapabilities: {
    fs: { readTextFile: false, writeTextFile: false },
    terminal: false,
  },
  clientInfo: { name: 'fauve', version: '0.1.0' },
};

export class AcpModelProvider implements ModelProvider {
  readonly id = 'acp' as const;

  constructor(private readonly options: AcpOptions) {}

  get label(): string {
    return this.options.label ?? `ACP (${this.options.command})`;
  }

  warmRoute(key: string): string | undefined {
    return this.options.warm?.route(key);
  }

  private workerKey(cwd: string, env: NodeJS.ProcessEnv): string {
    return createHash('sha256')
      .update(
        JSON.stringify([
          this.options.command,
          this.options.args,
          cwd,
          env,
          this.options.definitionMeta,
        ]),
      )
      .digest('hex');
  }

  private connect(
    cwd: string,
    args: readonly string[],
    env: NodeJS.ProcessEnv,
    pane?: ModelTurn['workerPane'],
  ): AcpConnection {
    return new AcpConnection(
      this.options.spawnImpl ?? spawn,
      this.options.command,
      args,
      { cwd, env },
      this.options.killGraceMs ?? 5000,
      this.options.log ?? defaultLog,
      this.options.maxLineBytes,
      pane,
    );
  }

  private processEnv(cwd: string, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
    return {
      ...(this.options.envAllowlist === true ? allowlistedEnv() : childEnv()),
      ...env,
      PWD: cwd,
    };
  }

  async prepareWorker(botId: string, forQuestion = false): Promise<void> {
    const warm = this.options.warm;
    if (
      (!this.options.prewarm && !this.options.definitionMeta) ||
      !warm?.enabled ||
      this.options.serverArgs
    )
      return;
    const cwd = prepareAgentFolder(this.options.root, botId);
    const env = this.processEnv(cwd, overlayEnv(this.options.env));
    const worker = warm.prepareWorker(
      botId,
      this.workerKey(cwd, env),
      () => this.connect(cwd, this.options.args, env),
      initializeParams,
      this.options.definitionMeta
        ? { cwd, mcpServers: [], _meta: this.options.definitionMeta }
        : undefined,
    );
    if (forQuestion && this.options.briefQuestions) {
      // Classification consumes the router. Prepare an isolated answer session in parallel.
      await Promise.all([worker, this.prepareBlank(warm, botId, questionWarmKey(botId), null)]);
    } else await worker;
  }

  async prepareRouter(botId: string, sessionId: string | null): Promise<void> {
    const warmKey = routerWarmKey(botId);
    const warm = this.options.warm;
    if (!warm?.enabled) return;
    const cached = warm.peek(warmKey);
    if (
      cached &&
      (cached.preparedFor === undefined ? cached.sessionId : cached.preparedFor) !== sessionId
    ) {
      warm.drop(warmKey, true);
    }
    await this.prepareBlank(warm, botId, warmKey, sessionId);
  }

  private async prepareBlank(
    warm: WarmAgents,
    botId: string,
    warmKey: string,
    sessionId: string | null,
  ) {
    await warm.prepareRouter(warmKey, async (signal) => {
      const stream = this.complete({
        trigger: 'router',
        prepareRouter: true,
        botId,
        botName: '',
        warmKey,
        route: randomUUID(),
        signal,
        instructions: '',
        messages: [{ role: 'user', content: '' }],
        agentSession: { id: sessionId, save: () => undefined, clear: () => undefined },
      });
      for await (const chunk of stream) {
        if (typeof chunk !== 'string' && chunk.kind === 'permission') chunk.answer('reject');
      }
    });
  }

  async *complete(turn: ModelTurn): AsyncIterable<ModelChunk> {
    const writeLog = this.options.log ?? defaultLog;
    const credentials = new Map<string, string>();
    for (const server of turn.mcpServers ?? []) {
      if ('command' in server) {
        for (const { name, value } of server.env ?? []) {
          credentials.set(`${server.name}.${name}`, value);
        }
      }
    }
    const masked = (text: string) =>
      credentials.size ? redactSecrets(text, credentials, maskedSecret) : text;
    const log = (line: string) => writeLog(masked(line));
    if (
      turn.companion === 'prepare' &&
      (!this.options.warm?.enabled || (turn.warmKey && this.options.warm.peek(turn.warmKey)))
    )
      return;
    let cwd: string;
    try {
      cwd = turn.companion
        ? prepareGatewayFolder(this.options.root, '_voice')
        : prepareAgentFolder(this.options.root, turn.botId);
    } catch (error) {
      log(`acp: ${error instanceof Error ? error.message : 'agent folder refused'}`);
      throw new Error('ACP agent folder refused', { cause: error });
    }
    // A definition uses a single-use blank session. Never load, mutate or
    // replace an existing task session. Its next prompt receives the missed rows.
    const definition =
      this.options.definitionMeta &&
      turn.trigger === 'owner' &&
      turn.definitionContext !== undefined &&
      !turn.codeDirectory &&
      !turn.companion &&
      !turn.workerPane &&
      !turn.images?.length;
    const question =
      this.options.briefQuestions &&
      turn.trigger === 'owner' &&
      !turn.codeDirectory &&
      !turn.companion &&
      !turn.workerPane &&
      !turn.images?.length
        ? turn.question
        : undefined;
    const original = turn;
    const explicitLow = question && !turn.autoEffort && turn.effort === 'low';
    const blankKey = question && turn.botId ? this.options.warm?.blankKey(turn.botId) : undefined;
    if (blankKey) {
      await this.options.warm?.waitForRouter(blankKey, turn.signal);
      turn.signal?.throwIfAborted();
    }
    if (question || definition) {
      turn = {
        botId: turn.botId,
        botName: turn.botName,
        trigger: turn.trigger,
        messages: turn.messages,
        model: turn.model,
        effort: turn.effort,
        autoEffort: question && !explicitLow ? 'low' : turn.autoEffort,
        usage: turn.usage,
        signal: turn.signal,
        processes: turn.processes,
        context: question?.context ?? turn.definitionContext,
        instructions: [
          `You are ${turn.botName}, an agent in Fauve.`,
          printable(turn.botDescription ?? ''),
          deviceOriginInstruction,
          question ? questionInstructions(question) : '',
        ]
          .filter(Boolean)
          .join('\n'),
      };
    }
    const uiSkill =
      !definition &&
      !turn.quickAsk &&
      !turn.companion &&
      this.options.uiSkill === true &&
      writeUiSkill(cwd);
    const startedAt = performance.now();
    let promptAt: number | null = null;
    let firstWordAt: number | null = null;
    let configChanged = false;
    let confirmedOptions: unknown;
    const router = turn.trigger === 'router';
    const env = {
      ...overlayEnv(this.options.env),
      ...(router || question ? overlayEnv(this.options.routerEnv) : {}),
    };
    let toolsBeforeText = 0;
    const steps = new Set<string>();
    let contextUsed: number | null = null;
    let contextWindow: number | null = null;
    let turnCost: ReturnType<typeof usageUpdateCost> = null;
    const latest = turn.messages.at(-1);
    const stored = latest?.role === 'user' ? (turn.agentSession?.id ?? null) : null;
    const autonomous = turn.autonomous === true;
    const joined = (parts: readonly string[]): string =>
      parts.filter((part) => part.length > 0).join('\n\n');
    const live = this.options.live;
    const held: (() => void)[] = [];
    const hold = (sessionId: string | null): (() => void) | null => {
      if (live === undefined || sessionId === null) {
        return null;
      }
      const release = live.hold(sessionId);
      held.push(release);
      return release;
    };
    const releaseHeld = (): void => {
      for (const release of held.splice(0)) {
        release();
      }
    };

    const spawnArgs = [
      ...this.options.args,
      ...(this.options.serverArgs?.(turnServerNames(turn)) ?? []),
    ];

    const planFor = (init: unknown, quiet: boolean): OpenPlan => {
      const capabilities = isRecord(init) ? init['agentCapabilities'] : undefined;
      const mcpCapabilities = isRecord(capabilities) ? capabilities['mcpCapabilities'] : undefined;
      const ownServers = acpMcpServers(
        turn.mcpServers ?? [],
        mcpCapabilities,
        quiet ? () => undefined : log,
      );
      const takesHttp = isRecord(mcpCapabilities) && mcpCapabilities['http'] === true;
      const builtIn = takesHttp
        ? [
            turn.browserMcp,
            turn.botsMcp,
            turn.computerMcp,
            turn.tabMcp,
            turn.boardMcp,
            turn.companionMcp,
            turn.pluginsMcp,
            uiSkill && !turn.skillCatalogue ? undefined : turn.uiMcp,
          ]
        : [];
      const mcpServers = [
        ...ownServers,
        ...builtIn.flatMap((server) =>
          server === undefined ? [] : [{ ...server, headers: [...server.headers] }],
        ),
      ];
      return {
        canLoad: isRecord(capabilities) && capabilities['loadSession'] === true,
        mcpServers,
        browserText: joined([
          takesHttp && turn.browserMcp !== undefined ? browserInstruction(autonomous) : '',
          takesHttp && turn.computerMcp !== undefined ? computerInstruction(autonomous) : '',
          takesHttp && turn.tabMcp !== undefined ? tabInstruction() : '',
          takesHttp && turn.pluginsMcp ? (turn.pluginInstruction ?? '') : '',
          takesHttp && turn.companionMcp ? (turn.appInstruction ?? '') : '',
        ]),
        uiText: uiSkill
          ? ''
          : takesHttp && turn.uiMcp !== undefined
            ? uiTriggerInstruction
            : interfaceInstruction,
        key: createHash('sha256')
          .update(
            JSON.stringify({
              command: this.options.command,
              args: spawnArgs,
              env,
              router: router || !!question,
              allowlist: this.options.envAllowlist === true,
              meta: this.options.sessionMeta ?? null,
              cwd,
              skillCatalogue: takesHttp && turn.skillCatalogue !== undefined,
              mcpServers,
              appInstruction: takesHttp && turn.companionMcp ? turn.appInstruction : undefined,
              pluginInstruction: takesHttp && turn.pluginsMcp ? turn.pluginInstruction : undefined,
              looksBack: takesHttp && turn.looksBack === true,
            }),
          )
          .digest('hex'),
      };
    };

    // Explicit bot and server settings always win. Only use a call default
    // when the session actually advertises it for the selected model.
    let adaptive = turn.autoEffort;
    const effort = turn.effort ?? (turn.voiceCall ? 'low' : undefined);
    const effortFor = (options: unknown) =>
      router
        ? routerEffort(options)
        : adaptive
          ? availableEffort(
              adaptive,
              sessionEfforts(options).efforts.map((entry) => entry.id),
            )
          : effort;
    const warm = this.options.warm;
    const warmKey = blankKey ?? turn.warmKey ?? turn.botId;
    const candidate =
      warm !== undefined &&
      warmKey !== undefined &&
      (question || turn.agentSession !== undefined || turn.companion !== undefined)
        ? warm.peek(warmKey)
        : null;
    const candidatePlan = candidate === null ? null : planFor(candidate.init, true);
    const warmed =
      candidate !== null &&
      candidatePlan !== null &&
      warmKey !== undefined &&
      (question
        ? candidate.preparedFor !== undefined
        : turn.companion !== undefined ||
          (stored !== null && candidate.sessionId === stored) ||
          (router && candidate.preparedFor === stored)) &&
      (turn.companion !== undefined || turn.model !== undefined || !candidate.modelSet) &&
      (router || adaptive !== undefined || effort !== undefined || !candidate.effortSet) &&
      (question || candidate.route === turn.route) &&
      candidate.key === candidatePlan.key
        ? { agent: warm?.take(warmKey) ?? candidate, plan: candidatePlan }
        : null;
    if (!question && candidate !== null && warmed === null && warmKey !== undefined) {
      warm?.drop(warmKey, true);
    }
    const processEnv = warmed ? {} : this.processEnv(cwd, env);
    const prepared =
      !warmed &&
      (definition || this.options.prewarm) &&
      !this.options.serverArgs &&
      turn.trigger === 'owner' &&
      !turn.workerPane &&
      !turn.codeDirectory &&
      !turn.companion &&
      (turn.agentSession || definition) &&
      turn.botId
        ? warm?.takeWorker(turn.botId, this.workerKey(cwd, processEnv))
        : undefined;
    const connection =
      warmed?.agent.connection ??
      prepared?.connection ??
      this.connect(cwd, spawnArgs, processEnv, turn.workerPane);
    const reaper = this.options.reaper ?? (turn.workerPane ? new AgentReaper() : undefined);
    connection.reaper = reaper ?? null;
    connection.stderrTail = '';
    connection.tooLarge = null;
    const idleTimeoutMs = this.options.idleTimeoutMs ?? defaultAgentIdleMs;
    const maxTurnMs = this.options.maxTurnMs ?? defaultAgentMaxTurnMs;
    const stop = (): void => connection.stop();
    let limitHit: TurnLimitError | null = null;
    const hitLimit = (limit: TurnLimit): void => {
      limitHit ??= new TurnLimitError(limit, limit === 'idle' ? idleTimeoutMs : maxTurnMs);
      stop();
    };
    let running = true;
    let toolAttempted = false;
    let approvalsOpen = 0;
    let permissionDenied = false;
    let idleTimer: NodeJS.Timeout | null = null;
    const awake = (): void => {
      if (!running || approvalsOpen > 0) {
        return;
      }
      if (idleTimer !== null) {
        clearTimeout(idleTimer);
      }
      idleTimer = setTimeout(() => hitLimit('idle'), idleTimeoutMs);
    };
    const asleep = (): void => {
      if (idleTimer !== null) {
        clearTimeout(idleTimer);
        idleTimer = null;
      }
    };
    const ceiling = setTimeout(() => hitLimit('max'), maxTurnMs);
    awake();
    const signal = turn.signal;
    signal?.addEventListener('abort', stop, { once: true });
    if (signal?.aborted === true) {
      stop();
    }

    let prompted: number | null = null;
    const events: AgentEvent[] = [];
    let wake: (() => void) | null = null;
    const push = (event: AgentEvent): void => {
      if (event.kind !== 'end' && events.length >= maxQueuedEvents) {
        connection.overflow ??= 'agent sent too many events';
        stop();
        return;
      }
      events.push(event);
      wake?.();
      wake = null;
    };
    let replaying = false;
    let lastStatus: string | null = null;
    let said = '';
    let tailStart = 0;
    const signInRefused = new Map<string, number>();
    let signInStop: string | null = null;
    const refusedNotice = (): string =>
      mcpSignInNotice([...signInRefused.keys()].filter((name) => !saysNeedsSignIn(said, name)));
    const send = (message: Record<string, unknown>): void => connection.send(message);
    const request = (method: string, params: Record<string, unknown>): Promise<unknown> =>
      connection.request(method, params).then((result) => {
        awake();
        return result;
      });

    const inputs = new Map<string, unknown[]>();
    const paused: PausedRequests = new Map();
    const titles = new Map<string, unknown>();
    let response = '';
    let sourceUrls: string[] = [];
    let retryFull = false;
    let activeSessionId: string | null = null;
    const rememberInput = (params: unknown): void => {
      const update = isRecord(params) ? params['update'] : undefined;
      if (isRecord(update) && typeof update['toolCallId'] === 'string') {
        const call = update['toolCallId'];
        if (update['sessionUpdate'] === 'tool_call' && !titles.has(call)) {
          titles.set(call, update['title']);
        }
        if (update['sessionUpdate'] === 'tool_call_update') {
          const sets = inputs.get(call) ?? [];
          rememberPaused(
            params,
            paused,
            pausingServer(
              titles.get(call) ?? update['title'],
              update['rawInput'] ?? sets.at(-1),
              turn.mcpServers ?? [],
            ),
          );
        }
      }
      if (
        isRecord(update) &&
        (update['sessionUpdate'] === 'tool_call' ||
          update['sessionUpdate'] === 'tool_call_update') &&
        typeof update['toolCallId'] === 'string' &&
        !isEmptyInput(update['rawInput'])
      ) {
        inputs.set(update['toolCallId'], [
          ...(inputs.get(update['toolCallId']) ?? []).slice(-9),
          update['rawInput'],
        ]);
        try {
          turn.toolInput?.(update['rawInput']);
        } catch {
          // The activity's bookkeeping never breaks a turn (ADR 0266).
        }
      }
    };

    connection.handler = {
      notify: (method, params) => {
        awake();
        rememberInput(params);
        const update = method === 'session/update' && !replaying ? agentUpdate(params) : null;
        if (update?.kind === 'text' && promptAt !== null) {
          firstWordAt ??= performance.now();
        }
        const call = method === 'session/update' && !replaying ? toolCallId(params) : null;
        if (call !== null && steps.size < maxQueuedEvents) {
          steps.add(call);
          if (firstWordAt === null) toolsBeforeText = steps.size;
        }
        if (method === 'session/update' && !replaying) {
          const updateSessionId =
            isRecord(params) && typeof params['sessionId'] === 'string'
              ? params['sessionId']
              : null;
          if (
            updateSessionId !== null &&
            updateSessionId === activeSessionId &&
            updateSessionId === connection.promptSessionId
          ) {
            const change = isRecord(params) ? params['update'] : null;
            if (
              isRecord(change) &&
              ((change['sessionUpdate'] === 'config_option_update' &&
                (!Array.isArray(confirmedOptions) ||
                  confirmedOptions.length === 0 ||
                  !isDeepStrictEqual(change['configOptions'], confirmedOptions))) ||
                change['sessionUpdate'] === 'current_mode_update')
            ) {
              configChanged = true;
            }
            const usage = usageUpdate(params);
            contextUsed = usage?.used ?? contextUsed;
            contextWindow = usage?.size ?? contextWindow;
            turnCost = usageUpdateCost(params) ?? turnCost;
          }
        }
        const changed = isRecord(params) && isRecord(params['update']) ? params['update'] : null;
        if (
          !replaying &&
          (changed?.['sessionUpdate'] === 'tool_call' ||
            changed?.['sessionUpdate'] === 'tool_call_update')
        ) {
          toolAttempted = true;
        }
        const changedCall =
          typeof changed?.['toolCallId'] === 'string' ? changed['toolCallId'] : null;
        const titled =
          changed !== null && changed['title'] === undefined && changedCall !== null
            ? { ...changed, title: titles.get(changedCall) ?? undefined }
            : changed;
        const refused =
          method === 'session/update' && !replaying && titled !== null
            ? refusedOwnServer(titled, turn.mcpServers ?? [])
            : null;
        if (refused !== null) {
          const count = (signInRefused.get(refused) ?? 0) + 1;
          signInRefused.set(refused, count);
          log(`acp: ${refused} refused a call for a missing sign-in`);
          if (count === 1) {
            turn.mcpAuthFailed?.(refused);
          }
          lastStatus = `${refused} needs a sign-in`;
          push({ kind: 'status', text: lastStatus });
          if (count >= maxMcpAuthRefusals && signInStop === null) {
            signInStop = refused;
            stop();
          }
        }
        if (question && update?.kind === 'text') {
          response = (response + update.text).slice(0, 4096);
          return;
        }
        if (update !== null && !(update.kind === 'status' && update.text === lastStatus)) {
          lastStatus = update.kind === 'status' ? update.text : null;
          push(update);
        }
      },
      ask: (id, method, params) => {
        if (method !== 'session/request_permission') {
          send({ id, error: { code: -32601, message: 'Method not found' } });
          return;
        }
        toolAttempted = true;
        if (!isRecord(params)) {
          send({ id, error: { code: -32602, message: 'Invalid params' } });
          return;
        }
        if (definition || question || turn.quickAsk) {
          send({ id, result: { outcome: { outcome: 'cancelled' } } });
          return;
        }
        const asked = isRecord(params['toolCall']) ? params['toolCall'] : {};
        const seen =
          typeof asked['toolCallId'] === 'string' ? (inputs.get(asked['toolCallId']) ?? []) : [];
        const tool =
          isEmptyInput(asked['rawInput']) && seen.length > 0
            ? { ...asked, rawInput: seen.at(-1) }
            : asked;
        const kind = toolKind(tool);
        const own =
          ownServerTool(kind, tool, turn.mcpServers ?? [], turn.mcpAsksEachTool, seen) ??
          ownCodeModeCall(kind, tool, turn.mcpServers ?? [], turn.mcpAsksEachTool) ??
          (turn.uiMcp === undefined ? null : uiGuideCall(kind, tool, seen));
        if (own !== null && !seen.some(namesLocalTarget) && signal?.aborted !== true) {
          log(
            `acp: allowed ${String(tool['title'])}, a tool of the bot's own server ${own.server}`,
          );
          send({ id, result: { outcome: permissionOutcome(params['options'], 'allow_once') } });
          lastStatus = usedStatus(own, tool['rawInput']);
          push({ kind: 'status', text: lastStatus });
          return;
        }
        let answered = false;
        lastStatus = null;
        approvalsOpen += 1;
        asleep();
        push({
          kind: 'permission',
          permission: {
            kind: 'permission',
            toolKind: kind,
            summary:
              (kind === 'other'
                ? resumeSummary(tool, turn.mcpServers ?? [], paused, permissionSummary(kind, tool))
                : null) ?? permissionSummary(kind, tool),
            ownTool:
              isOwnBrowserTool(kind, tool) ||
              isOwnBotsTool(kind, tool) ||
              isOwnComputerTool(kind, tool) ||
              isOwnTabTool(kind, tool) ||
              isOwnBoardTool(kind, tool) ||
              isOwnCompanionTool(kind, tool),
            answer: (decision) => {
              if (!answered && connection.handler === handler) {
                answered = true;
                if (decision === 'reject') permissionDenied = true;
                const answer =
                  decision === 'allow_always' && this.options.onceOnly === true
                    ? 'allow_once'
                    : decision;
                send({ id, result: { outcome: permissionOutcome(params['options'], answer) } });
                approvalsOpen -= 1;
                awake();
              }
            },
          },
        });
      },
      dropped: () => awake(),
    };
    const handler = connection.handler;

    const intro = (ui: string): string => turn.instructions ?? botIntro(turn, ui);
    const fixedInstructions = (browserText: string, uiText: string): string =>
      turn.instructions ??
      joined([
        deviceOriginInstruction,
        statusInstruction,
        toolBatchingInstruction,
        learnSkillInstruction,
        chatContentInstruction,
        verifyInstruction,
        uiText,
        turn.mcpServers === undefined ? '' : mcpInstruction(turn.mcpServers, autonomous),
        browserText,
        autonomous ? autonomousInstruction : manualInstruction,
      ]);
    const resumedText = (fixed: string): string =>
      joined([
        fixed,
        turn.contextSections === undefined
          ? (turn.context ?? '')
          : joined([
              changedContext(turn.contextSections, turn.agentSession?.contextHashes),
              turn.turnContext ?? '',
            ]),
        missedPreamble(turn.agentSession?.missed ?? []),
        latest?.role === 'user' ? latest.content : '',
      ]);
    let parkable: WarmAgent | null = null;
    const run = async (): Promise<void> => {
      const ready = prepared ? await prepared.ready : undefined;
      const init =
        warmed?.agent.init ?? ready?.init ?? (await request('initialize', initializeParams));
      const initializedAt = performance.now();
      const plan = warmed?.plan ?? planFor(init, false);
      const initMeta = isRecord(init) ? init['_meta'] : undefined;
      const steers = isRecord(initMeta) ? initMeta['steering'] : undefined;
      const steerable = isRecord(steers) && steers['supported'] === true;
      const { canLoad, mcpServers, browserText } = plan;
      let uiText = plan.uiText;
      const hasServer = (url: string) =>
        mcpServers.some((server) => isRecord(server) && server['url'] === url);
      if (turn.skillCatalogue && turn.uiMcp && hasServer(turn.uiMcp.url)) {
        turn = { ...turn, ...turn.skillCatalogue };
      } else if (turn.greetingContext && !steerable && !stored && uiText === interfaceInstruction) {
        // Vibe without HTTP cannot fetch guides on demand. New work must arrive
        // in a later prompt. Hash only what was sent so that prompt restores
        // both the UI schema and all skipped sections, even on a warm session.
        turn = { ...turn, ...turn.greetingContext };
        uiText = '';
      }
      const sessionMeta = turn.quickAsk
        ? {
            ...this.options.sessionMeta,
            disableBuiltInTools: true,
            claudeCode: { options: { tools: [], persistSession: false, settingSources: [] } },
          }
        : definition
          ? this.options.definitionMeta
          : this.options.sessionMeta;
      const meta = sessionMeta === undefined ? {} : { _meta: sessionMeta };
      let sessionId: string | null = warmed?.agent.sessionId ?? null;
      hold(sessionId);
      let sessionOptions: unknown = warmed?.agent.options ?? null;
      if (!router && sessionId === null && canLoad && stored !== null) {
        replaying = true;
        const loadHold = hold(stored);
        try {
          sessionOptions = await request('session/load', {
            sessionId: stored,
            cwd,
            mcpServers,
            ...meta,
          });
          sessionId = stored;
        } catch (error) {
          loadHold?.();
          if (connection.closed) {
            if (signal?.aborted !== true) {
              turn.agentSession?.clear();
            }
            throw error;
          }
          log(`acp: session load failed, starting a new session: ${printable(String(error))}`);
        } finally {
          replaying = false;
        }
      }
      const fixed = turn.companion
        ? (turn.instructions ?? '')
        : turn.agentSession === undefined
          ? ''
          : fixedInstructions(browserText, uiText);
      const fixedHash = instructionsHash(fixed);
      const resumed = sessionId !== null;
      let text: string;
      if (sessionId === null) {
        const session =
          // A blank Claude definition session has tools disabled. Reuse its
          // process for other work, but open the real session with its own tools.
          (definition ? ready?.session : undefined) ??
          (await request('session/new', {
            cwd: turn.codeDirectory ?? cwd,
            mcpServers,
            ...meta,
          }));
        if (!isRecord(session) || typeof session['sessionId'] !== 'string') {
          throw new Error('ACP agent returned no session id');
        }
        sessionId = session['sessionId'];
        hold(sessionId);
        sessionOptions = session;
        const summary = turn.agentSession?.summary;
        text =
          turn.instructions === undefined
            ? joined([
                intro(uiText),
                browserText,
                turn.context ?? '',
                summary === undefined
                  ? boundedTranscript(turn.messages)
                  : summarizedTranscript(summary.text, summary.recent),
              ])
            : joined([intro(uiText), turn.context ?? '', latest?.content ?? '']);
      } else {
        text = resumedText(
          warmed?.agent.preparedFor === undefined &&
            turn.agentSession?.instructionsHash === fixedHash
            ? ''
            : fixed,
        );
      }
      if (question) {
        text = question.live
          ? joined([questionInstructions(question), question.query])
          : joined([question.context, intro(''), latest?.content ?? '']);
      }
      const sessionAt = performance.now();
      if (turn.companion === 'prepare' || turn.prepareRouter) {
        // Open the transport and session without issuing a prompt or spending tokens.
        if (turn.route) {
          parkable = {
            connection,
            key: plan.key,
            sessionId,
            route: turn.route,
            init,
            options: sessionOptions,
            modelSet: false,
            effortSet: false,
            ...(turn.prepareRouter && !resumed ? { preparedFor: stored } : {}),
          };
        }
        return;
      }
      if (turn.companion) {
        const model = conversationModel(sessionOptions, turn.model);
        if (model) turn.selectedModel?.(model);
        log(`voice companion: model=${model ?? 'default'}`);
        turn = { ...turn, model };
      }
      const configureEffort = async (targetSessionId: string, options: unknown) => {
        const selected = effortFor(options);
        if (selected === undefined || (turn.effort === undefined && options === null))
          return { options, effortId: null };
        const effortId = effortConfigId(options, selected);
        if (effortId === null || (adaptive && effortOption(options)?.current === selected))
          return { options, effortId };
        try {
          const reply = await request('session/set_config_option', {
            sessionId: targetSessionId,
            configId: effortId,
            value: selected,
          });
          return {
            options: isRecord(reply) && Array.isArray(reply['configOptions']) ? reply : options,
            effortId,
          };
        } catch (error) {
          if (!adaptive || !(error instanceof AcpRequestError) || error.code !== -32602)
            throw error;
          log('auto effort: model declined the selected level, keeping the session setting');
          return { options, effortId: null };
        }
      };
      const configureSession = async (
        targetSessionId: string,
        initialOptions: unknown,
      ): Promise<{ readonly options: unknown; readonly effortId: string | null }> => {
        if (this.options.sessionMode !== undefined) {
          await request('session/set_mode', {
            sessionId: targetSessionId,
            modeId: this.options.sessionMode,
          });
        }
        if (
          turn.codeDirectory !== undefined &&
          (turn.model !== undefined || effort !== undefined)
        ) {
          const selected = await configureWorker(
            request,
            targetSessionId,
            initialOptions,
            turn.model,
            effort,
          );
          if (selected.model) turn.selectedModel?.(selected.model);
          return selected;
        }
        const preferred = effortFor(initialOptions);
        if (
          this.options.reuseConfig &&
          !turn.companion &&
          currentMode(initialOptions) === this.options.sessionMode &&
          (turn.model === undefined || modelOption(initialOptions)?.current === turn.model) &&
          (preferred === undefined || effortOption(initialOptions)?.current === preferred)
        ) {
          return {
            options: initialOptions,
            effortId: preferred === undefined ? null : effortConfigId(initialOptions, preferred),
          };
        }
        let nextOptions: unknown = initialOptions;
        if (turn.model !== undefined && usesSetModel(initialOptions)) {
          const selection = await request('session/set_model', {
            sessionId: targetSessionId,
            modelId: turn.model,
          });
          if (router || adaptive) nextOptions = selection;
        } else if (turn.model !== undefined) {
          nextOptions = await request('session/set_config_option', {
            sessionId: targetSessionId,
            configId: 'model',
            value: turn.model,
          });
        }
        return configureEffort(targetSessionId, nextOptions);
      };
      let { options, effortId } = await configureSession(sessionId, sessionOptions);
      if (question && turn.model && modelOption(options)?.current !== turn.model) {
        log('question: model unconfirmed, using the full session');
        retryFull = true;
        return;
      }
      if (explicitLow && sessionEfforts(options).currentEffort !== 'low') {
        log('question: low effort unconfirmed, using the full session');
        retryFull = true;
        return;
      }
      if (explicitLow) log('question: confirmed effort=low');
      const pid = connection.agentPid;
      if ((turn.processes !== undefined || reaper !== undefined) && pid !== undefined) {
        prompted = pid;
        await turn.processes?.prompting(pid).catch(() => undefined);
        await reaper?.prompting(pid).catch(() => undefined);
      }
      let result: unknown;
      let promptImages: readonly TurnImage[] = turn.images ?? [];
      let reviewedSession: string | null = null;
      promptAt = performance.now();
      for (;;) {
        if (adaptive)
          log(
            `auto effort: goal=${adaptive} selected=${sessionEfforts(options).currentEffort ?? 'default'}`,
          );
        activeSessionId = sessionId;
        confirmedOptions = isRecord(options) ? options['configOptions'] : undefined;
        const steerSession = sessionId;
        const corrections: string[] = [];
        if (steerable && turn.steering !== undefined) {
          turn.steering.send = async (steerText) => {
            const reply = await request('_session/steering', {
              sessionId: steerSession,
              prompt: [{ type: 'text', text: steerText }],
              _meta: { steering: { idleBehavior: 'promptRequired' } },
            });
            return isRecord(reply) && reply['outcome'] === 'injected';
          };
        } else if (turn.steering && this.options.redirectCorrections && !question && !definition) {
          // Vibe can cancel one prompt without discarding the ACP session.
          // Wait for that prompt to settle before starting its replacement.
          turn.steering.correct = async (change) => {
            if (!running || limitHit !== null || approvalsOpen || signal?.aborted) return false;
            if (!corrections.length)
              send({ method: 'session/cancel', params: { sessionId: steerSession } });
            corrections.push(change);
            return true;
          };
        }
        try {
          result = await request('session/prompt', {
            sessionId,
            prompt: promptBlocks(text, promptImages, init),
          });
        } finally {
          if (turn.steering !== undefined) {
            turn.steering.send = null;
            delete turn.steering.correct;
          }
        }
        const used = promptUsage(
          result,
          turnCost === null
            ? null
            : turnCostOf(sessionId, resumed || sessionId === reviewedSession, turnCost),
        );
        if (used !== null) {
          try {
            turn.usage?.(used);
          } catch {
            // A failed record must never fail the turn.
          }
        }
        const stopReason = isRecord(result) ? result['stopReason'] : undefined;
        if (
          corrections.length &&
          running &&
          !signal?.aborted &&
          limitHit === null &&
          (stopReason === 'cancelled' || stopReason === 'end_turn')
        ) {
          text = joined([
            'Continue the interrupted task with the following corrections. Check what already happened before retrying anything. Do not repeat completed actions.',
            ...corrections,
          ]);
          promptImages = [];
          turnCost = null;
          continue;
        }
        if (
          stopReason === 'cancelled' &&
          permissionDenied &&
          turn.trigger === 'owner' &&
          turn.codeDirectory === undefined &&
          !signal?.aborted &&
          limitHit === null
        ) {
          push({
            kind: 'text',
            text: (said ? '\n\n' : '') + 'Permission declined. The agent stopped.',
          });
          break;
        }
        if (typeof stopReason !== 'string' || !finishedTurn.includes(stopReason)) {
          throw new Error(`ACP agent stopped: ${String(stopReason)}`);
        }
        if (question) {
          if (stopReason !== 'end_turn' || signal?.aborted) {
            retryFull = true;
            break;
          }
          if (!sourceUrls.length && /^READ\s/.test(response.trim()) && !signal?.aborted) {
            const lookupStart = performance.now();
            const sources = await readQuestionSources(question, response, () =>
              push({ kind: 'status', text: 'Reading sources' }),
            );
            log(
              'question lookup: sources=' +
                (sources?.urls.length ?? 0) +
                ' elapsed=' +
                Math.round(performance.now() - lookupStart) +
                'ms',
            );
            if (sources) {
              sourceUrls = sources.urls;
              text = joined([
                question.context,
                turn.botName,
                original.botDescription ?? '',
                sources.prompt,
              ]);
              reviewedSession = sessionId;
              response = '';
              turnCost = null;
              continue;
            }
          }
          const answer = questionReply(response, sourceUrls, question.live);
          if (answer)
            push({
              kind: 'text',
              text: original.warmKey ? answer + '\nSESSION: {"done":true}' : answer,
            });
          else {
            const reason =
              response.trim() === 'DEFER'
                ? 'deferred'
                : question.live && !sourceUrls.length
                  ? 'no-sources'
                  : 'invalid-reply';
            log('question: fallback=' + reason);
            retryFull = true;
          }
          break;
        }
        const browser = !!(turn.browserMcp && hasServer(turn.browserMcp.url));
        if (
          stopReason === 'end_turn' &&
          running &&
          events.length < maxQueuedEvents &&
          reviewedSession === null &&
          (turn.delegated ? !toolAttempted : turn.reviewReply || (turn.reviewVisual && browser)) &&
          limitHit === null &&
          approvalsOpen === 0 &&
          !permissionDenied &&
          signInRefused.size === 0 &&
          !signal?.aborted
        ) {
          reviewedSession = sessionId;
          const correction = await new Promise<string | null>((answer) => {
            push({ kind: 'review', browser, answer });
          });
          if (
            correction &&
            running &&
            !signal?.aborted &&
            limitHit === null &&
            !(turn.delegated && toolAttempted)
          ) {
            if (!turn.delegated && adaptive === 'low') {
              adaptive = continuedEffort(adaptive, [], true);
              ({ options, effortId } = await configureEffort(sessionId, options));
            }
            text = correction;
            promptImages = [];
            turnCost = null;
            continue;
          }
        }
        break;
      }
      const contextTokens = contextUsed ?? promptInputTokens(result);
      log(
        formatAgentTurn({
          botId: turn.botId,
          resumed,
          warm: warmed !== null,
          prepared: prepared !== undefined,
          startMs: initializedAt - startedAt,
          sessionMs: sessionAt - initializedAt,
          firstWordMs: firstWordAt === null ? null : firstWordAt - promptAt,
          totalMs: performance.now() - startedAt,
          steps: steps.size,
          contextTokens,
          trigger: turn.trigger,
          setupMs: promptAt - sessionAt,
          toolsBeforeText,
        }),
      );
      // A long call can shed old conversation turns without resetting the worker.
      // The next prompt still receives the recent chat and memory excerpts.
      if (turn.companion && (contextTokens ?? 0) >= 30_000) return;
      if ((canLoad || turn.companion) && sessionId.length <= maxSessionIdLength) {
        turn.agentSession?.save(sessionId, {
          inputTokens: contextTokens,
          instructionsHash: fixedHash,
          contextHashes:
            turn.contextSections === undefined ? null : contextHashes(turn.contextSections),
          windowTokens: contextWindow,
        });
        if (
          warm !== undefined &&
          (turn.agentSession !== undefined || turn.companion) &&
          turn.route !== undefined
        ) {
          parkable = {
            connection,
            key: plan.key,
            sessionId,
            route: turn.route,
            init,
            options: turn.companion ? sessionOptions : options,
            modelSet: turn.model !== undefined,
            effortSet: effortId !== null || (warmed?.agent.effortSet ?? false),
          };
        }
      }
    };
    run().then(
      () => {
        releaseHeld();
        push({ kind: 'end', error: null });
      },
      (error: unknown) => {
        releaseHeld();
        push({ kind: 'end', error: error instanceof Error ? error : new Error('ACP failed') });
      },
    );

    let finished = false;
    try {
      for (;;) {
        while (events.length === 0) {
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
        }
        const event = events.shift();
        if (event === undefined) {
          continue;
        }
        if (event.kind === 'text') {
          said += event.text;
          yield event.text;
        } else if (event.kind === 'status' || event.kind === 'compaction') {
          if (event.text !== reasoningStatus) tailStart = said.length;
          yield event;
        } else if (event.kind === 'permission') {
          tailStart = said.length;
          yield event.permission;
        } else if (event.kind === 'review') {
          let correction: string | null = null;
          try {
            // Read the complete stream here, after even the last buffered text chunk.
            correction = turn.delegated
              ? delegationReminder(said)
              : (turn.reviewReply?.(said.slice(tailStart), toolAttempted, event.browser) ??
                (event.browser ? await turn.reviewVisual?.() : null) ??
                null);
            if (correction) yield { kind: 'status', text: reasoningStatus };
          } finally {
            event.answer(correction);
          }
        } else {
          const stoppedByServer = signInStop as string | null;
          const notice = refusedNotice();
          if (event.error === null) {
            if (notice !== '') {
              yield notice;
            }
            if (stoppedByServer !== null) {
              throw new McpSignInNeededError(stoppedByServer);
            }
            finished = true;
            break;
          }
          if (stoppedByServer !== null) {
            if (notice !== '') {
              yield notice;
            }
            throw new McpSignInNeededError(stoppedByServer);
          }
          if (connection.spawnError !== null) {
            throw connection.spawnError;
          }
          if (turn.signal?.aborted === true) {
            throw new Error('ACP turn aborted');
          }
          const tooLarge = connection.tooLarge as AcpLineTooLargeError | null;
          const hit = limitHit as TurnLimitError | null;
          if (hit !== null && !(hit.limit === 'idle' && tooLarge !== null)) {
            throw hit;
          }
          if (tooLarge !== null) {
            throw new AcpLineTooLargeError(tooLarge.bytes, tooLarge.limit);
          }
          if (event.error instanceof CodeChoiceError) throw event.error;
          const detail =
            connection.overflow ??
            (connection.stderrTail.trim().length > 0 ? connection.stderrTail : event.error.message);
          log(`acp: ${printable(masked(detail))}`);
          // The agent's own answer. Its stderr goes to the log above.
          const cause = masked(
            event.error instanceof AcpRequestError ? event.error.answer : event.error.message,
          );
          if (steps.size > 0) {
            throw new LastingProviderError('ACP agent failed', { cause });
          }
          throw event.error instanceof AcpRequestError && event.error.authRequired
            ? new AgentSignedOutError('ACP agent is not signed in')
            : new Error('ACP agent failed', { cause });
        }
      }
    } finally {
      running = false;
      for (const event of events) {
        if (event.kind === 'review') event.answer(null);
      }
      clearTimeout(ceiling);
      asleep();
      signal?.removeEventListener('abort', stop);
      connection.handler = null;
      const processes = turn.processes;
      const watched = prompted as number | null;
      if (watched !== null && connection.alive) {
        await processes?.ended(watched).catch(() => undefined);
        await reaper
          ?.ended(watched, ownServerProcess(turn.mcpServers ?? []))
          .catch(() => undefined);
        if (reaper !== undefined) {
          connection.linger = (stopAgent) => reaper.hold(watched, stopAgent);
        } else if (processes !== undefined) {
          connection.linger = (stopAgent) => processes.hold(watched, stopAgent);
        }
      }
      const keep: WarmAgent | null = parkable;
      if (
        finished &&
        keep !== null &&
        !(configChanged && this.options.reuseConfig) &&
        warm !== undefined &&
        warmKey !== undefined &&
        signal?.aborted !== true &&
        limitHit === null &&
        connection.alive
      ) {
        warm.park(warmKey, keep);
      } else if (connection.child.exitCode === null && connection.child.signalCode === null) {
        if (signal?.aborted !== true && limitHit === null) {
          connection.retire();
        } else {
          stop();
        }
      }
    }
    if (retryFull && !signal?.aborted) {
      yield* this.complete({ ...original, question: undefined });
    }
  }
}

type AcpContentBlock =
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'image'; readonly mimeType: string; readonly data: string };

export const unseenImageNote =
  'The owner sent a picture with this message, but this agent cannot see pictures. Say so if it matters.';

export function promptBlocks(
  text: string,
  images: readonly TurnImage[],
  init: unknown,
): AcpContentBlock[] {
  if (images.length === 0) {
    return [{ type: 'text', text }];
  }
  const capabilities = isRecord(init) ? init['agentCapabilities'] : undefined;
  const prompt = isRecord(capabilities) ? capabilities['promptCapabilities'] : undefined;
  if (!isRecord(prompt) || prompt['image'] !== true) {
    return [{ type: 'text', text: `${text}\n\n${unseenImageNote}` }];
  }
  return [
    { type: 'text', text },
    ...images.map((image): AcpContentBlock => ({
      type: 'image',
      mimeType: image.mimeType,
      data: image.data,
    })),
  ];
}

type OpenPlan = {
  readonly canLoad: boolean;
  readonly mcpServers: unknown[];
  readonly browserText: string;
  readonly uiText: string;
  readonly key: string;
};

type EffortOption = {
  readonly id: string | null;
  readonly options: readonly unknown[];
  readonly current: unknown;
};

function currentMode(result: unknown): unknown {
  const options = isRecord(result) ? result['configOptions'] : undefined;
  const mode = Array.isArray(options)
    ? options.find((entry) => isRecord(entry) && entry['id'] === 'mode')
    : null;
  return isRecord(mode) ? mode['currentValue'] : null;
}

function effortOption(result: unknown): EffortOption | null {
  const configOptions = isRecord(result) ? result['configOptions'] : undefined;
  if (!Array.isArray(configOptions)) {
    return null;
  }
  const option =
    configOptions.find((entry) => isRecord(entry) && entry['id'] === 'effort') ??
    configOptions.find((entry) => isRecord(entry) && entry['category'] === 'thought_level');
  if (!isRecord(option) || !Array.isArray(option['options'])) {
    return null;
  }
  return {
    id: typeof option['id'] === 'string' ? option['id'] : null,
    options: option['options'],
    current: option['currentValue'],
  };
}

function routerEffort(options: unknown): string | undefined {
  const option = effortOption(options);
  if (!option) return undefined;
  return ['off', 'none', 'minimal', 'low'].find((level) =>
    option.options.some((entry) => isRecord(entry) && entry['value'] === level),
  );
}

function effortConfigId(reply: unknown, effort: string): string | null {
  if (reply === null) {
    return 'effort';
  }
  const option = effortOption(reply);
  if (option === null) {
    return null;
  }
  const listed = option.options.some((entry) => isRecord(entry) && entry['value'] === effort);
  if (!listed) {
    return null;
  }
  return option.id ?? 'effort';
}

export function sessionEfforts(result: unknown): {
  readonly efforts: readonly ModelList['efforts'][number][];
  readonly currentEffort: string | null;
} {
  const option = effortOption(result);
  if (option === null) {
    return { efforts: [], currentEffort: null };
  }
  const efforts: ModelList['efforts'][number][] = [];
  for (const entry of option.options) {
    if (!isRecord(entry) || typeof entry['value'] !== 'string' || entry['value'] === 'default') {
      continue;
    }
    const label = typeof entry['name'] === 'string' ? printable(entry['name']).slice(0, 80) : '';
    const parsed = parseModelList({
      provider: 'acp',
      models: [],
      defaultId: null,
      efforts: [{ id: entry['value'], label: label || entry['value'] }],
    });
    const effort = parsed.success ? parsed.data.efforts[0] : undefined;
    if (effort !== undefined && !efforts.some((known) => known.id === effort.id)) {
      efforts.push(effort);
    }
  }
  const current = option.current;
  return {
    efforts,
    currentEffort:
      typeof current === 'string' && efforts.some((effort) => effort.id === current)
        ? current
        : null,
  };
}

export function modelOption(result: unknown): { entries: unknown[]; current: unknown } | null {
  const configOptions = isRecord(result) ? result['configOptions'] : undefined;
  const option = Array.isArray(configOptions)
    ? configOptions.find((entry) => isRecord(entry) && entry['id'] === 'model')
    : undefined;
  if (isRecord(option) && Array.isArray(option['options'])) {
    return {
      entries: option['options'].flatMap((entry: unknown) =>
        isRecord(entry) && Array.isArray(entry['options']) ? entry['options'] : [entry],
      ),
      current: option['currentValue'],
    };
  }
  const models = isRecord(result) ? result['models'] : undefined;
  if (isRecord(models) && Array.isArray(models['availableModels'])) {
    return {
      entries: models['availableModels'].map((entry: unknown) =>
        isRecord(entry)
          ? { value: entry['modelId'], name: entry['name'], description: entry['description'] }
          : entry,
      ),
      current: models['currentModelId'],
    };
  }
  return null;
}

// Only choose a model the running adapter actually offers. A cold call need
// not spawn a second process to fill the model picker before it can speak.
export function conversationModel(session: unknown, preferred?: string): string | undefined {
  const offered =
    modelOption(session)?.entries.flatMap((entry) =>
      isRecord(entry) && typeof entry['value'] === 'string' ? [entry['value']] : [],
    ) ?? [];
  if (preferred && offered.includes(preferred)) return preferred;
  return offered.find((id) =>
    /(?:^|[-./_])(haiku|mini|flash|lite|small|fast|luna)(?:[-./_]|$)/i.test(id),
  );
}

export function usesSetModel(session: unknown): boolean {
  if (!isRecord(session) || !isRecord(session['models'])) {
    return false;
  }
  const configOptions = session['configOptions'];
  return !(
    Array.isArray(configOptions) &&
    configOptions.some((entry) => isRecord(entry) && entry['id'] === 'model')
  );
}

export function turnServerNames(
  turn: Pick<
    ModelTurn,
    | 'mcpServers'
    | 'browserMcp'
    | 'botsMcp'
    | 'computerMcp'
    | 'tabMcp'
    | 'boardMcp'
    | 'companionMcp'
    | 'pluginsMcp'
    | 'uiMcp'
  >,
): string[] {
  const own = (turn.mcpServers ?? [])
    .filter((server) => !reservedMcpServerNames.includes(server.name.toLowerCase()))
    .map((server) => `fauve-${server.name}`);
  const builtIn = [
    turn.browserMcp,
    turn.botsMcp,
    turn.computerMcp,
    turn.tabMcp,
    turn.boardMcp,
    turn.companionMcp,
    turn.pluginsMcp,
    turn.uiMcp,
  ].flatMap((server) => (server === undefined ? [] : [server.name]));
  return [...new Set([...own, ...builtIn])];
}

export function acpMcpServers(
  servers: readonly McpServer[],
  mcpCapabilities: unknown,
  log: (line: string) => void,
): unknown[] {
  return servers.flatMap((server): unknown[] => {
    if (reservedMcpServerNames.includes(server.name.toLowerCase())) {
      return [];
    }
    const name = `fauve-${server.name}`;
    if ('command' in server) {
      return [{ name, command: server.command, args: server.args, env: server.env ?? [] }];
    }
    if (!isRecord(mcpCapabilities) || mcpCapabilities[server.type] !== true) {
      log(`acp: agent has no ${server.type} MCP transport, skipping ${server.name}`);
      return [];
    }
    return [{ type: server.type, name, url: server.url, headers: server.headers }];
  });
}

// A worker is a fresh session. Never carry the coordinator's choices across
// or send the brief before the worker acknowledges its own configuration.
async function configureWorker(
  request: (method: string, params: Record<string, unknown>) => Promise<unknown>,
  sessionId: string,
  initial: unknown,
  requested: string | undefined,
  effort: string | undefined,
) {
  let options = initial;
  let model: string | undefined;
  const legacy = usesSetModel(initial);
  if (requested !== undefined) {
    const entries =
      modelOption(initial)
        ?.entries.filter(isRecord)
        .filter((entry) => entry['value'] !== 'default' || requested === 'default') ?? [];
    const exact = entries.find((entry) => entry['value'] === requested);
    const matches = exact
      ? [exact]
      : entries.filter(
          (entry) =>
            typeof entry['value'] === 'string' &&
            typeof entry['name'] === 'string' &&
            matchesModel(requested, entry['value'], entry['name']),
        );
    const id = matches[0]?.['value'];
    if (
      matches.length !== 1 ||
      typeof id !== 'string' ||
      !coderChoices.shape.model.safeParse(id).success
    )
      throw new CodeChoiceError(
        'ACP model unavailable or ambiguous: ' + requested + '. Check the worker catalogue.',
      );
    model = id;
    if (legacy) {
      // A legacy setter can return an empty acknowledgement. It cannot
      // prove a change of model without a refreshed catalogue.
      if (modelOption(initial)?.current !== model) {
        options = await request('session/set_model', { sessionId, modelId: model });
        if (modelOption(options)?.current !== model)
          throw new CodeChoiceError('This ACP cannot confirm model ' + requested + '.');
      }
    } else {
      options = await request('session/set_config_option', {
        sessionId,
        configId: 'model',
        value: model,
      });
      if (modelOption(options)?.current !== model)
        throw new CodeChoiceError('ACP did not confirm model ' + requested + '.');
    }
  }
  let effortId = null;
  if (effort !== undefined) {
    effortId = effortConfigId(options, effort);
    if (!effortId || effortOption(options)?.id !== effortId)
      throw new CodeChoiceError(
        'ACP effort ' + effort + ' unavailable for ' + (requested ?? 'the default model') + '.',
      );
    options = await request('session/set_config_option', {
      sessionId,
      configId: effortId,
      value: effort,
    });
    const selected = effortOption(options);
    if (selected?.id !== effortId || selected.current !== effort)
      throw new CodeChoiceError('ACP did not confirm effort ' + effort + '.');
    if (model && modelOption(options)?.current !== model)
      throw new CodeChoiceError('ACP changed model after effort selection.');
  }
  return { options, effortId, model };
}
