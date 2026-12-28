import { spawn } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { AcpConnection } from './acp-connection.js';
import { AcpLineTooLargeError } from './acp-line.js';

const agent = `
process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'fs/read_text_file', params: { pad: 'x'.repeat(4096) } }) + '\\n');
process.stdin.once('data', (answer) => {
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', method: 'echo', params: JSON.parse(String(answer)) }) + '\\n');
});
`;

describe('ACP connection', () => {
  it('refuses a request over the limit, so the agent is not left waiting, and runs on', async () => {
    const logged: string[] = [];
    const connection = new AcpConnection(
      spawn,
      process.execPath,
      ['-e', agent],
      { cwd: process.cwd(), env: process.env },
      100,
      (line) => logged.push(line),
      1024,
    );
    const dropped: AcpLineTooLargeError[] = [];
    const echoed = await new Promise<unknown>((resolve) => {
      connection.handler = {
        notify: (_method, params) => resolve(params),
        ask: () => undefined,
        dropped: (error) => dropped.push(error),
      };
    });
    connection.stop();
    expect(echoed).toEqual({
      jsonrpc: '2.0',
      id: 9,
      error: {
        code: -32603,
        message: "The agent's output line was too large (4 KB, over the 1 KB limit)",
      },
    });
    expect(dropped).toHaveLength(1);
    expect(connection.tooLarge).toBe(dropped[0]);
    expect(connection.overflow).toBeNull();
    expect(logged).toEqual([
      'acp: dropped an agent output line of 4 KB (request 9), over the 1 KB limit',
    ]);
  });
});
