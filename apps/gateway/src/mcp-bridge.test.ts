import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createStdioMcpBridge, emptyMcpBridge } from './mcp-bridge.js';

const fixture = path.join(path.dirname(fileURLToPath(import.meta.url)), '../fixtures/mcp-echo.mjs');

describe('mcp bridge', () => {
  it('lists nothing and refuses a call when no server is configured', async () => {
    const bridge = emptyMcpBridge();
    await expect(bridge.listTools()).resolves.toEqual([]);
    await expect(bridge.callTool('echo', { text: 'hi' })).rejects.toThrow(
      'No MCP server is configured',
    );
  });

  it('lists the echo tool and calls it over stdio', async () => {
    const bridge = createStdioMcpBridge(process.execPath, [fixture], 'echo');
    await expect(bridge.listTools()).resolves.toEqual([
      { server: 'echo', name: 'echo', description: 'Echo text' },
    ]);
    await expect(bridge.callTool('echo', { text: 'ping' })).resolves.toBe('ping');
    await expect(bridge.callTool('missing', {})).rejects.toThrow('MCP tool failed');
  });
});
