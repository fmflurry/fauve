import { spawn } from 'node:child_process';
import type { HostMcpStatus, McpTool } from '@fauve/shared';
import { truncateToolOutput } from './tool-output.js';

export type McpToolRoute = { server: string; tool: string } | { error: string };

export type McpSaveOutcome =
  { ok: true; servers: HostMcpStatus[] } | { ok: false; message: string };

export type McpBridge = {
  listTools(): Promise<McpTool[]>;
  callTool(name: string, args: Record<string, unknown>): Promise<string>;
  resolveTool?(name: string): McpToolRoute;
  legacyServer?(): string | null;
  status?(): Promise<HostMcpStatus[]>;
  save?(input: unknown): Promise<McpSaveOutcome>;
};

const toolName = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;

export function emptyMcpBridge(): McpBridge {
  return {
    async listTools() {
      return [];
    },
    async callTool() {
      throw new Error('No MCP server is configured');
    },
  };
}

export function createStdioMcpBridge(
  command: string,
  args: readonly string[],
  serverName: string,
): McpBridge {
  return {
    async listTools() {
      const result = await session(command, args, 'tools/list', {});
      return readTools(result, serverName);
    },
    async callTool(name, toolArgs) {
      if (!toolName.test(name)) {
        throw new Error('MCP tool failed');
      }
      const result = await session(command, args, 'tools/call', { name, arguments: toolArgs });
      return readToolText(result);
    },
  };
}

type RpcMessage = {
  id?: number;
  result?: unknown;
  error?: { message?: string };
};

async function session(
  command: string,
  args: readonly string[],
  method: string,
  params: unknown,
): Promise<unknown> {
  const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'] });
  if (child.stdout === null || child.stdin === null) {
    child.kill();
    throw new Error('MCP tool failed');
  }
  const output = child.stdout;
  const input = child.stdin;
  let buffer: Buffer = Buffer.alloc(0);
  const messages: RpcMessage[] = [];
  output.on('data', (chunk: Buffer | string) => {
    buffer = Buffer.concat([buffer, Buffer.from(chunk)]) as Buffer;
    const read = readFrames(buffer);
    buffer = read.rest;
    messages.push(...read.messages);
  });
  const failed = new Promise<never>((_resolve, reject) => {
    child.once('error', () => reject(new Error('MCP tool failed')));
  });
  let nextId = 1;
  const ask = async (rpcMethod: string, rpcParams: unknown, notify = false): Promise<unknown> => {
    const id = nextId;
    nextId += 1;
    const payload = notify
      ? { jsonrpc: '2.0', method: rpcMethod }
      : { jsonrpc: '2.0', id, method: rpcMethod, params: rpcParams };
    input.write(frame(payload));
    if (notify) {
      return undefined;
    }
    const started = Date.now();
    while (Date.now() - started < 5_000) {
      const found = messages.find((message) => message.id === id);
      if (found) {
        if (found.error) {
          throw new Error('MCP tool failed');
        }
        return found.result;
      }
      await delay(10);
    }
    throw new Error('MCP tool failed');
  };
  try {
    return await Promise.race([
      (async () => {
        await ask('initialize', {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: { name: 'fauve', version: '0.1.0' },
        });
        await ask('notifications/initialized', {}, true);
        return ask(method, params);
      })(),
      failed,
    ]);
  } finally {
    child.kill();
    input.end();
  }
}

function frame(message: unknown): string {
  const body = JSON.stringify(message);
  return `Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`;
}

function readFrames(buffer: Buffer): { messages: RpcMessage[]; rest: Buffer } {
  const messages: RpcMessage[] = [];
  let rest = buffer;
  for (;;) {
    const headerEnd = rest.indexOf('\r\n\r\n');
    if (headerEnd === -1) {
      break;
    }
    const header = rest.subarray(0, headerEnd).toString('utf8');
    const match = /Content-Length:\s*(\d+)/i.exec(header);
    if (match?.[1] === undefined) {
      break;
    }
    const length = Number(match[1]);
    const start = headerEnd + 4;
    if (rest.length < start + length) {
      break;
    }
    const body = rest.subarray(start, start + length).toString('utf8');
    rest = rest.subarray(start + length);
    try {
      const parsed: unknown = JSON.parse(body);
      if (typeof parsed === 'object' && parsed !== null) {
        messages.push(parsed as RpcMessage);
      }
    } catch {
      throw new Error('MCP tool failed');
    }
  }
  return { messages, rest };
}

export function readTools(result: unknown, serverName: string): McpTool[] {
  if (typeof result !== 'object' || result === null || !('tools' in result)) {
    throw new Error('MCP tool failed');
  }
  const tools = result.tools;
  if (!Array.isArray(tools)) {
    throw new Error('MCP tool failed');
  }
  return tools.flatMap((tool) => {
    if (typeof tool !== 'object' || tool === null || !('name' in tool)) {
      return [];
    }
    const name = tool.name;
    const description = 'description' in tool ? tool.description : '';
    if (typeof name !== 'string' || !toolName.test(name)) {
      return [];
    }
    return [
      {
        server: serverName,
        name,
        description: typeof description === 'string' ? description.slice(0, 300) : '',
      },
    ];
  });
}

export function readToolText(result: unknown): string {
  if (typeof result !== 'object' || result === null) {
    throw new Error('MCP tool failed');
  }
  if ('isError' in result && result.isError === true) {
    throw new Error('MCP tool failed');
  }
  if (!('content' in result) || !Array.isArray(result.content)) {
    throw new Error('MCP tool failed');
  }
  const text = result.content
    .map((item) => {
      if (typeof item !== 'object' || item === null || !('text' in item)) {
        return '';
      }
      return typeof item.text === 'string' ? item.text : '';
    })
    .join('');
  if (text.length === 0) {
    throw new Error('MCP tool failed');
  }
  return truncateToolOutput(text, { maxChars: 2_000, place: 'the MCP server response' }).text;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
