import { Agent, createServer, request, type IncomingMessage } from 'node:http';
import { connect, isIP, type AddressInfo, type Socket } from 'node:net';
import { isPrivateAddress, resolveAll, type Resolve } from './private-target.js';

export type PrivateProxy = { readonly url: string; close(): Promise<void> };

const idleMs = 30_000;

const connectAttemptMs = 5_000;

type Options = {
  readonly isPrivate?: (address: string) => boolean;
  readonly resolve?: Resolve;
};

export async function startPrivateProxy(options: Options = {}): Promise<PrivateProxy> {
  const isPrivate = options.isPrivate ?? ((address: string) => isPrivateAddress(address));
  const resolve = options.resolve ?? resolveAll;
  const candidates = async (hostname: string): Promise<readonly string[] | null> => {
    const host = hostname.replace(/^\[|\]$/g, '');
    if (isIP(host) !== 0) {
      return isPrivate(host) ? null : [host];
    }
    let addresses: readonly string[];
    try {
      addresses = await resolve(host);
    } catch {
      return null;
    }
    if (addresses.length === 0 || addresses.some((address) => isPrivate(address))) {
      return null;
    }
    return addresses;
  };

  const server = createServer((req, res) => {
    void (async () => {
      let target: URL;
      try {
        target = new URL(req.url ?? '');
      } catch {
        res.writeHead(400).end();
        return;
      }
      const addresses = target.protocol === 'http:' ? await candidates(target.hostname) : null;
      if (addresses === null) {
        res.writeHead(403).end();
        return;
      }
      if (res.destroyed) {
        return;
      }
      const port = target.port === '' ? 80 : Number(target.port);
      let upstreamSocket: Socket;
      try {
        upstreamSocket = await connectFirst(port, addresses);
      } catch {
        if (!res.headersSent) {
          res.writeHead(502);
        }
        res.end();
        return;
      }
      if (res.destroyed) {
        upstreamSocket.destroy();
        return;
      }
      const upstream = request(
        {
          host: target.hostname,
          port,
          method: req.method,
          path: `${target.pathname}${target.search}`,
          headers: withoutHopHeaders(req),
          agent: agentOn(upstreamSocket),
        },
        (reply) => {
          res.writeHead(reply.statusCode ?? 502, reply.headers);
          reply.on('error', () => res.destroy());
          reply.pipe(res);
        },
      );
      upstream.setTimeout(idleMs, () => upstream.destroy());
      upstream.on('error', () => {
        if (!res.headersSent) {
          res.writeHead(502);
        }
        res.end();
      });
      res.on('close', () => upstream.destroy());
      req.on('error', () => upstream.destroy());
      req.pipe(upstream);
    })().catch(() => res.destroy());
  });

  server.on('connect', (req: IncomingMessage, socket, head: Buffer) => {
    socket.on('error', () => socket.destroy());
    void (async () => {
      const match = /^(\[[^\]]+\]|[^:]+):(\d+)$/.exec(req.url ?? '');
      const port = Number(match?.[2]);
      const addresses =
        match === null || port < 1 || port > 65535 ? null : await candidates(match[1] ?? '');
      if (addresses === null) {
        socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
        return;
      }
      if (socket.destroyed) {
        return;
      }
      let upstream: Socket;
      try {
        upstream = await connectFirst(port, addresses);
      } catch {
        if (!socket.destroyed) {
          socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');
        }
        return;
      }
      if (socket.destroyed) {
        upstream.destroy();
        return;
      }
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      upstream.write(head);
      upstream.pipe(socket);
      socket.pipe(upstream);
      upstream.setTimeout(idleMs, () => upstream.destroy());
      upstream.on('error', () => socket.destroy());
      upstream.on('close', () => socket.destroy());
      socket.on('close', () => upstream.destroy());
    })().catch(() => socket.destroy());
  });

  await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise((resolveClose) => {
        server.closeAllConnections();
        server.close(() => resolveClose());
      }),
  };
}

function connectFirst(port: number, addresses: readonly string[]): Promise<Socket> {
  if (addresses.length === 0) {
    return Promise.reject(new Error('no address'));
  }
  return new Promise((resolve, reject) => {
    let pending = addresses.length;
    let opened = false;
    const sockets: Socket[] = [];
    const fail = (error: Error): void => {
      pending -= 1;
      if (!opened && pending === 0) {
        reject(error);
      }
    };
    for (const address of addresses) {
      const socket = connect(port, address);
      sockets.push(socket);
      socket.once('error', (error: Error) => {
        socket.setTimeout(0);
        fail(error);
      });
      socket.setTimeout(connectAttemptMs, () => {
        socket.destroy(new Error('timed out'));
      });
      socket.once('connect', () => {
        if (opened) {
          socket.destroy();
          return;
        }
        opened = true;
        socket.setTimeout(0);
        socket.removeAllListeners('error');
        socket.on('error', () => {
          socket.destroy();
        });
        for (const other of sockets) {
          if (other !== socket) {
            other.setTimeout(0);
            other.destroy();
          }
        }
        resolve(socket);
      });
    }
  });
}

function agentOn(socket: Socket): Agent {
  const agent = new Agent();
  agent.createConnection = () => socket;
  return agent;
}

const hopHeaders = new Set(['proxy-connection', 'proxy-authorization', 'connection', 'keep-alive']);

function withoutHopHeaders(req: IncomingMessage): Record<string, string | string[]> {
  const headers: Record<string, string | string[]> = {};
  for (const [name, value] of Object.entries(req.headers)) {
    if (value !== undefined && !hopHeaders.has(name)) {
      headers[name] = value;
    }
  }
  return headers;
}
