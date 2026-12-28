import { reservedMcpServerNames, type McpServer } from '@fauve/shared';
import { isRecord, printable } from './claude-provider.js';

const pausedStatuses = new Set(['approval-required', 'input-required']);
const maxRemembered = 20;
const maxResultText = 64_000;

export type PausedRequests = Map<string, string | null>;

const key = (server: string, requestId: string): string => `${server}\u0000${requestId}`;

function cleanLine(text: string, max: number): string {
  const line = printable(text)
    .replace(/\p{Cf}/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

function requestIdOf(value: unknown): string | null {
  return typeof value === 'string' && /^[A-Za-z0-9_.:-]{4,120}$/.test(value) ? value : null;
}

function findPaused(value: unknown, depth: number, found: Map<string, string>): void {
  if (depth > 1 || found.size >= maxRemembered) {
    return;
  }
  if (Array.isArray(value)) {
    if (depth === 0) {
      value.slice(0, 20).forEach((entry) => findPaused(entry, depth + 1, found));
    }
    return;
  }
  if (!isRecord(value)) {
    return;
  }
  const requestId = requestIdOf(value['requestId']);
  const elicitation = value['elicitation'];
  const message = isRecord(elicitation) ? elicitation['message'] : undefined;
  if (
    requestId !== null &&
    typeof value['status'] === 'string' &&
    pausedStatuses.has(value['status']) &&
    typeof message === 'string'
  ) {
    found.set(requestId, cleanLine(message, 200));
  }
}

function parsedText(text: string): unknown {
  if (
    text.length > maxResultText ||
    !(text.includes('approval-required') || text.includes('input-required'))
  ) {
    return undefined;
  }
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export function pausingServer(
  title: unknown,
  input: unknown,
  servers: readonly McpServer[],
): string | null {
  if (typeof title !== 'string') {
    return null;
  }
  const own = servers.filter(
    (server) => !reservedMcpServerNames.includes(server.name.toLowerCase()),
  );
  if (title === 'execute') {
    const code = isRecord(input) ? input['code'] : undefined;
    const named = new Set(
      typeof code === 'string'
        ? [...code.matchAll(/tools\[(["'])fauve-([A-Za-z0-9_-]+)\1\]/g)].map((match) => match[2])
        : [],
    );
    const [only] = named;
    return named.size === 1 && own.some((server) => server.name === only) ? only! : null;
  }
  const fits = own.filter(
    (server) =>
      title.startsWith(`mcp__fauve-${server.name}__`) || title.startsWith(`fauve-${server.name}_`),
  );
  return fits.length === 1 ? fits[0]!.name : null;
}

export function rememberPaused(
  params: unknown,
  known: PausedRequests,
  server: string | null,
): void {
  const update = isRecord(params) ? params['update'] : undefined;
  if (server === null || !isRecord(update) || update['sessionUpdate'] !== 'tool_call_update') {
    return;
  }
  const results: unknown[] = [];
  const content = Array.isArray(update['content']) ? update['content'] : [];
  for (const item of content.slice(0, 10)) {
    const block = isRecord(item) ? item['content'] : undefined;
    if (isRecord(block) && block['type'] === 'text' && typeof block['text'] === 'string') {
      results.push(parsedText(block['text']));
    }
  }
  const raw = update['rawOutput'];
  results.push(typeof raw === 'string' ? parsedText(raw) : raw);
  const found = new Map<string, string>();
  results.forEach((result) => findPaused(result, 0, found));
  for (const [requestId, message] of found) {
    const at = key(server, requestId);
    if (!known.has(at)) {
      known.set(at, message);
    } else if (known.get(at) !== message) {
      known.set(at, null);
    }
  }
  for (const oldest of known.keys()) {
    if (known.size <= maxRemembered) {
      break;
    }
    known.delete(oldest);
  }
}

function onlyDeclines(input: unknown): boolean {
  if (!isRecord(input) || Object.keys(input).sort().join() !== 'requestId,response') {
    return false;
  }
  const response = input['response'];
  return (
    isRecord(response) &&
    Object.keys(response).join() === 'action' &&
    (response['action'] === 'decline' || response['action'] === 'cancel')
  );
}

export function resumeApproves(inputs: readonly unknown[]): boolean {
  return inputs.length === 0 || !inputs.every(onlyDeclines);
}

function codeRequestId(code: string): string | null {
  const ids = [
    ...code.matchAll(
      /\.\s*resume\s*\(\s*\{[^{}]*?\brequestId\s*:\s*(["'])([A-Za-z0-9_.:-]{4,120})\1/g,
    ),
  ].map((match) => match[2]!);
  return new Set(ids).size === 1 ? ids[0]! : null;
}

const cardPrefix = 'agent_tool_other: ';
const cardMax = 500;

export function resumeSummary(
  tool: Record<string, unknown>,
  servers: readonly McpServer[],
  known: PausedRequests,
  summary: string,
): string | null {
  const title = tool['title'];
  const input = tool['rawInput'];
  if (typeof title !== 'string') {
    return null;
  }
  let server = servers.find(
    (entry) =>
      title === `mcp__fauve-${entry.name}__resume` || title === `fauve-${entry.name}_resume`,
  )?.name;
  let requestId = isRecord(input) ? requestIdOf(input['requestId']) : null;
  const code = isRecord(input) ? input['code'] : undefined;
  if (server === undefined && title === 'execute' && typeof code === 'string') {
    const resumes = code.match(/\bresume\b/g)?.length ?? 0;
    server = resumes > 0 ? (pausingServer(title, input, servers) ?? undefined) : undefined;
    requestId = resumes === 1 ? codeRequestId(code) : null;
  }
  if (server === undefined) {
    return null;
  }
  const message = requestId === null ? undefined : known.get(key(server, requestId));
  const shownId =
    requestId === null
      ? 'no request id'
      : `request ${requestId.length > 24 ? `${requestId.slice(0, 23)}…` : requestId}`;
  const call = cleanLine(summary.replace(/^agent_tool_other:\s*/, ''), cardMax);
  const room = cardMax - cardPrefix.length - ' · '.length - call.length;
  const plain = `${server} resume of a paused request (${shownId})`;
  if (plain.length > room) {
    return null;
  }
  let lead = plain;
  if (typeof message === 'string') {
    const frame = `${server} resume, the server's question: "" (${shownId})`;
    const fits = room - frame.length;
    if (fits >= 20) {
      const question = message.length > fits ? `${message.slice(0, fits - 1)}…` : message;
      lead = `${server} resume, the server's question: ${JSON.stringify(question)} (${shownId})`;
      if (lead.length > room) {
        lead = plain;
      }
    }
  }
  return `${cardPrefix}${lead} · ${call}`;
}
