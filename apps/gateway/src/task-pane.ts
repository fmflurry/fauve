import { createInterface } from 'node:readline';
import { mkdtemp, rmdir } from 'node:fs/promises';
import { createServer, type Socket } from 'node:net';
import { printable } from './printable.js';

export type TaskPane = { write(text: string): void; close(): void };

// EOF also ends the pane if the gateway crashes. No transcript is written to disk.
const reader =
  "require('node:net').connect(process.argv[1]).on('error',()=>process.exit(1)).pipe(process.stdout)";

export function taskPane(
  launch: (args: readonly string[]) => Promise<boolean>,
  ready: () => void,
  worker?: { runner: string; setup: string; started(pid: number): void; stopped(): void },
): TaskPane {
  let closed = false;
  let socket: Socket | undefined;
  let last = '';
  const pending: string[] = [];
  let folder: string | undefined;
  const server = createServer((client) => {
    client.on('error', () => client.destroy());
    if (closed || socket) {
      client.destroy();
      return;
    }
    socket = client;
    clearTimeout(timeout);
    server.close();
    cleanup();
    if (worker) {
      client.once('close', close);
      // Only the trusted pane runner writes to this socket. The ACP child
      // uses a separate channel and cannot supply its own process identity.
      const hello = createInterface({ input: client });
      hello.once('line', (line) => {
        hello.close();
        const pid = Number(line);
        if (!Number.isSafeInteger(pid) || pid <= 1 || pid > 2147483647) return close();
        worker.started(pid);
        client.write('ready\n' + pending.join(''));
        pending.length = 0;
        ready();
      });
      client.write(worker.setup + '\n');
      return;
    }
    client.write(pending.join(''));
    pending.length = 0;
    ready();
  });
  const close = () => {
    if (closed) return;
    closed = true;
    worker?.stopped();
    clearTimeout(timeout);
    if (server.listening) server.close();
    socket?.destroy();
  };
  const timeout = setTimeout(close, 5000);
  timeout.unref();
  const cleanup = () => {
    if (folder) void rmdir(folder).catch(() => undefined);
  };
  server.on('error', () => {
    close();
    cleanup();
  });
  server.on('close', () => {
    if (!socket) cleanup();
  });

  async function start() {
    // macOS limits socket paths to 104 bytes, including the temporary directory.
    folder = await mkdtemp('/tmp/fauve-');
    if (closed) return cleanup();
    const path = folder + '/activity';
    server.listen(path, () => {
      if (closed) return close();
      void launch([process.execPath, '-e', worker?.runner ?? reader, path])
        .then((ok) => {
          if (!ok) close();
        })
        .catch(close);
    });
  }
  void start().catch(close);
  return {
    write(text) {
      const shown = printable(text).slice(0, 300);
      if (closed || !shown || shown === last) return;
      last = shown;
      const line = new Date().toISOString().slice(11, 19) + ' UTC  ' + shown + '\n';
      if (!socket) {
        pending.push(line);
        if (pending.length > 50) pending.shift();
      } else if (!socket.destroyed && !socket.writableNeedDrain) {
        socket.write(line);
      }
    },
    close,
  };
}
