import http from 'node:http';
import { describe, expect, it, vi } from 'vitest';
import { createGracefulShutdown, type CloseableServer } from './shutdown.js';

describe('createGracefulShutdown', () => {
  it('closes listening servers, terminates open connections, runs onClose, and exits once', async () => {
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(': keep-alive\n\n');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    const port = typeof address === 'object' && address !== null ? address.port : 0;

    // Hold an open SSE connection to prove closeAllConnections unblocks server.close().
    const sse = await new Promise<http.ClientRequest>((resolve, reject) => {
      const req = http.get(`http://127.0.0.1:${port}/stream`, () => resolve(req));
      req.on('error', reject);
    });
    sse.on('error', () => undefined);

    const events: string[] = [];
    const exit = vi.fn();
    const shutdown = createGracefulShutdown({
      servers: () => [server, null, undefined],
      onClose: async () => {
        events.push('onClose:start');
        await new Promise((resolve) => setTimeout(resolve, 10));
        events.push('onClose:done');
      },
      timeoutMs: 2_000,
      exit,
      log: (line) => events.push(`log:${line}`),
    });

    const first = shutdown('SIGTERM');
    const second = shutdown('SIGINT');
    expect(second).toBe(first);
    await first;

    expect(server.listening).toBe(false);
    expect(events).toEqual(['log:shutting down (SIGTERM)', 'onClose:start', 'onClose:done']);
    expect(exit).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(0);
  });

  it('still calls exit if onClose throws', async () => {
    const exit = vi.fn();
    const logs: string[] = [];
    const idle: CloseableServer = {
      listening: false,
      close: vi.fn(),
    };
    const shutdown = createGracefulShutdown({
      servers: () => [idle],
      onClose: () => {
        throw new Error('cleanup boom');
      },
      exit,
      log: (line) => logs.push(line),
    });

    await shutdown('update');
    expect(idle.close).not.toHaveBeenCalled();
    expect(logs).toContain('shutdown cleanup failed: cleanup boom');
    expect(exit).toHaveBeenCalledOnce();
    expect(exit).toHaveBeenCalledWith(0);
  });

  it('forces exit after timeoutMs when cleanup hangs', async () => {
    vi.useFakeTimers();
    try {
      const exit = vi.fn();
      const logs: string[] = [];
      const hanging: CloseableServer = {
        listening: true,
        close: () => undefined,
      };
      const shutdown = createGracefulShutdown({
        servers: () => [hanging],
        timeoutMs: 500,
        exit,
        log: (line) => logs.push(line),
      });

      void shutdown('SIGTERM');
      await vi.advanceTimersByTimeAsync(500);
      expect(exit).toHaveBeenCalledTimes(1);
      expect(exit).toHaveBeenCalledWith(0);
      expect(logs.some((line) => line.includes('timed out'))).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
