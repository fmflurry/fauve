import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { IncomingMessage, Server } from 'node:http';
import { fileURLToPath } from 'node:url';
import { parseLiveInput } from '@fauve/shared';
import { WebSocket, WebSocketServer } from 'ws';
import { planHostInput, type HostInputStep } from './host-computer.js';
import { createRateLimiter } from './rate-limit.js';

const binary = fileURLToPath(new URL('../dist/live-desktop', import.meta.url));
const launch = (jpeg: boolean) => spawn(binary, jpeg ? ['--jpeg'] : []);
type Grant = { expires: number; valid: () => boolean; begin?: () => () => void };

export class LiveDesktop {
  private readonly tickets = new Map<string, Grant>();
  private readonly sockets = new WebSocketServer({
    noServer: true,
    maxPayload: 4096,
    perMessageDeflate: false,
  });
  private active = false;

  constructor(
    readonly computerId: () => string | undefined,
    private readonly start = launch,
  ) {}

  hasWork(): boolean {
    return this.sockets.clients.size > 0;
  }

  issue(valid: () => boolean, begin?: () => () => void): string {
    const now = Date.now();
    for (const [id, grant] of this.tickets) {
      if (grant.expires <= now) this.tickets.delete(id);
    }
    const ticket = randomUUID();
    this.tickets.set(ticket, { expires: now + 10_000, valid, begin });
    return ticket;
  }

  attach(server: Server, allowed: (req: IncomingMessage) => boolean): void {
    const attempts = createRateLimiter(20, 10_000);
    server.on('upgrade', (req, socket, head) => {
      if (req.url !== '/v1/computers/live' || !allowed(req) || !attempts.allow()) {
        socket.destroy();
        return;
      }
      this.sockets.handleUpgrade(req, socket, head, (ws) => this.connect(ws));
    });
  }

  close(): void {
    this.tickets.clear();
    for (const ws of this.sockets.clients) ws.terminate();
    this.sockets.close();
  }

  private connect(ws: WebSocket): void {
    ws.on('error', () => ws.terminate());
    const timeout = setTimeout(() => ws.terminate(), 5000);
    ws.once('close', () => clearTimeout(timeout));
    ws.once('message', (raw, binary) => {
      clearTimeout(timeout);
      const hello = parse(raw.toString());
      if (
        !hello ||
        typeof hello !== 'object' ||
        !('ticket' in hello) ||
        typeof hello.ticket !== 'string' ||
        !('jpeg' in hello) ||
        typeof hello.jpeg !== 'boolean'
      ) {
        ws.close(1008, 'Expected a live ticket.');
        return;
      }
      const grant = this.tickets.get(hello.ticket);
      if (
        binary ||
        !grant ||
        !this.tickets.delete(hello.ticket) ||
        grant.expires <= Date.now() ||
        !grant.valid()
      ) {
        ws.close(1008, 'Live session expired.');
        return;
      }
      if (this.active) {
        ws.close(1008, 'Another live session is open.');
        return;
      }
      this.active = true;
      const end = grant.begin?.();
      const child = this.start(hello.jpeg);
      const limit = createRateLimiter(180, 1000);
      let alive = true;
      let dragging = false;
      const pulse = setInterval(() => {
        if (!alive || !grant.valid()) return ws.terminate();
        alive = false;
        ws.ping();
      }, 5000);
      ws.on('pong', () => {
        alive = true;
      });
      ws.once('close', () => {
        clearInterval(pulse);
        this.active = false;
        end?.();
        child.stdin.end();
        if (child.exitCode !== null || child.signalCode !== null) return;
        const kill = setTimeout(() => child.kill('SIGKILL'), 1000);
        kill.unref();
        child.once('close', () => clearTimeout(kill));
      });
      ws.on('message', (raw, binary) => {
        if (ws.readyState !== WebSocket.OPEN) return;
        const input = parseLiveInput(parse(raw.toString()));
        if (binary || !input.success || !limit.allow() || child.stdin.writableLength > 65536) {
          ws.close(1008, 'Invalid or excessive input.');
          return;
        }
        const action = input.data;
        // A standalone click cannot interrupt a held primary button.
        if (dragging && action.kind === 'click') return;
        let steps: (HostInputStep | { e: 'pixels'; dx: number; dy: number })[];
        if (action.kind === 'pointer') {
          if ((action.phase === 'down') === dragging) return;
          dragging = action.phase !== 'up';
          const type = { down: 1, drag: 6, up: 2 }[action.phase];
          steps = [
            { e: 'mouse', type, x: action.x, y: action.y, button: 0, clicks: action.clicks },
          ];
        } else if (action.kind === 'pixels') {
          steps = [
            ...planHostInput({ kind: 'move', x: action.x, y: action.y }, null),
            { e: 'pixels', dx: -action.dx, dy: -action.dy },
          ];
        } else {
          steps = planHostInput(action, null);
        }
        child.stdin.write(JSON.stringify(steps) + '\n');
      });
      video(child, ws);
    });
  }
}

function parse(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function video(child: ChildProcessWithoutNullStreams, ws: WebSocket): void {
  child.stderr.resume();
  child.on('error', () => ws.close(1011, 'Live desktop helper unavailable.'));
  child.stdin.on('error', () => ws.close(1011, 'Remote input stopped.'));
  child.on('close', (code) => {
    const reason =
      code === 4
        ? 'Allow Screen Recording on the server.'
        : code === 5
          ? 'Allow Accessibility on the server.'
          : 'Live capture stopped.';
    ws.close(1011, reason);
  });
  let buffer: Buffer = Buffer.alloc(0);
  child.stdout.on('data', (data: Buffer) => {
    buffer = buffer.length ? Buffer.concat([buffer, data]) : data;
    while (buffer.length >= 4) {
      const size = buffer.readUInt32BE();
      if (size < 2 || size > 8_000_000) {
        ws.terminate();
        return;
      }
      if (buffer.length < size + 4) return;
      const packet = buffer.subarray(4, size + 4);
      buffer = buffer.subarray(size + 4);
      if (ws.readyState !== WebSocket.OPEN) continue;
      // JPEGs are independent. H.264 delta frames must stay in order.
      if (packet[0] === 3 && ws.bufferedAmount > 512_000) continue;
      if (ws.bufferedAmount > 2_000_000) {
        ws.close(1013, 'Connection too slow for live video.');
        return;
      }
      ws.send(packet);
    }
  });
}
