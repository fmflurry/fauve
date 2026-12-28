import { describe, expect, it } from 'vitest';
import {
  AcpLineReader,
  AcpLineTooLargeError,
  droppedLine,
  maxAcpLineBytes,
  spokenBytes,
  type DroppedLine,
} from './acp-line.js';
import { maxLineBytes } from './acp-connection.js';
import { LastingProviderError } from './provider-retry.js';

function reader(limit: number): {
  push: (chunk: Buffer | string) => void;
  flush: () => void;
  lines: string[];
  dropped: DroppedLine[];
} {
  const lines: string[] = [];
  const dropped: DroppedLine[] = [];
  const read = new AcpLineReader(
    limit,
    (line) => lines.push(line.toString('utf8')),
    (line) => dropped.push(line),
  );
  return {
    push: (chunk) => read.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)),
    flush: () => read.flush(),
    lines,
    dropped,
  };
}

function pieces(bytes: Buffer, sizes: readonly number[]): Buffer[] {
  const out: Buffer[] = [];
  for (let at = 0, index = 0; at < bytes.length; index += 1) {
    const size = sizes[index % sizes.length] ?? 1;
    out.push(bytes.subarray(at, at + size));
    at += size;
  }
  return out;
}

describe('ACP line reader', () => {
  it('reads 32 MB lines, the shared limit of turns and the model list', () => {
    expect(maxAcpLineBytes).toBe(32 * 1024 * 1024);
    expect(maxLineBytes).toBe(maxAcpLineBytes);
  });

  it('joins lines split byte by byte, a cut UTF-8 character included', () => {
    const read = reader(1024);
    for (const piece of pieces(Buffer.from('{"a":"café"}\n{"b":2}\n\n{"c":3}'), [1])) {
      read.push(piece);
    }
    expect(read.lines).toEqual(['{"a":"café"}', '{"b":2}', '']);
    read.flush();
    expect(read.lines.at(-1)).toBe('{"c":3}');
    expect(read.dropped).toEqual([]);
  });

  it('reads a 2 MB image line split across many reads of odd sizes', () => {
    const data = Buffer.alloc(1_500_000, 7).toString('base64');
    const line = JSON.stringify({
      jsonrpc: '2.0',
      method: 'session/update',
      params: { update: { content: { type: 'image', mimeType: 'image/png', data } } },
    });
    expect(Buffer.byteLength(line)).toBeGreaterThan(2_000_000);
    const read = reader(maxAcpLineBytes);
    const chunks = pieces(Buffer.from(`${line}\n{"next":true}\n`), [65_536, 7, 4_093, 1]);
    expect(chunks.length).toBeGreaterThan(100);
    for (const chunk of chunks) {
      read.push(chunk);
    }
    expect(read.lines).toHaveLength(2);
    expect(read.lines[0]).toBe(line);
    expect(read.lines[1]).toBe('{"next":true}');
    expect(read.dropped).toEqual([]);
  });

  it('drops a line over the default limit without keeping it, then reads on', () => {
    const read = reader(maxAcpLineBytes);
    const head = '{"jsonrpc":"2.0","method":"session/update","params":{"pad":"';
    read.push(head);
    const filler = Buffer.alloc(1024 * 1024, 120);
    for (let index = 0; index < 33; index += 1) {
      read.push(filler);
    }
    read.push('"}}\n{"after":1}\n');
    expect(read.lines).toEqual(['{"after":1}']);
    expect(read.dropped).toHaveLength(1);
    const [dropped] = read.dropped;
    expect(dropped?.kind).toBe('notification');
    expect(dropped?.error.bytes).toBe(head.length + 33 * 1024 * 1024 + 3);
    expect(dropped?.error.limit).toBe(maxAcpLineBytes);
    expect(dropped?.error.message).toBe(
      "The agent's output line was too large (33 MB, over the 32 MB limit)",
    );
  });

  it('drops a line that grows past the limit inside one chunk, and one cut at the stream end', () => {
    const read = reader(10);
    read.push('{"id":1}\n0123456789abc\n{"id":2}\n0123456789abcdef');
    read.flush();
    expect(read.lines).toEqual(['{"id":1}', '{"id":2}']);
    expect(read.dropped.map((line) => line.error.bytes)).toEqual([13, 16]);
  });

  it('tells a dropped response or request by the id at its head', () => {
    expect(droppedLine('{"jsonrpc":"2.0","id":7,"result":{"stopReason"', 50, 10)).toMatchObject({
      kind: 'response',
      id: 7,
    });
    expect(droppedLine('{"jsonrpc":"2.0","id":3,"error":{', 50, 10)).toMatchObject({
      kind: 'response',
      id: 3,
    });
    expect(droppedLine('{"jsonrpc":"2.0","id":"q-1","method":"fs/x"', 50, 10)).toMatchObject({
      kind: 'request',
      id: 'q-1',
    });
    expect(droppedLine('{"id":0,"method":"session/request_permission"', 50, 10)).toMatchObject({
      kind: 'request',
      id: 0,
    });
    expect(droppedLine('{"jsonrpc":"2.0","method":"session/update"', 50, 10)).toMatchObject({
      kind: 'notification',
      id: null,
    });
    expect(droppedLine('{"jsonrpc":"2.0","params":{"id":4},"result":1', 50, 10)).toMatchObject({
      kind: 'unknown',
      id: null,
    });
  });

  it('fails a turn for good, with the size and the limit', () => {
    const error = new AcpLineTooLargeError(2_621_440, 1_048_576);
    expect(error).toBeInstanceOf(LastingProviderError);
    expect(error.message).toBe(
      "The agent's output line was too large (2.5 MB, over the 1 MB limit)",
    );
    expect(spokenBytes(512)).toBe('512 bytes');
    expect(spokenBytes(4_096)).toBe('4 KB');
  });
});
