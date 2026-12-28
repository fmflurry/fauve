import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { taskPane, type TaskPane } from './task-pane.js';
import { CodeChoiceError } from './coder-choices.js';

// Both ends use pipes. A PTY would echo prompts, rewrite newlines and allow
// terminal keystrokes to become protocol messages. Keep the agent environment
// and arguments off the tmux command line and out of its shared environment.
const relay = `
const server = require('node:net').createServer(socket => {
  server.close();
  socket.on('error', () => process.exit(1)).on('close', () => process.exit());
  process.stdin.pipe(socket).pipe(process.stdout);
});
server.listen(process.argv[1], () => process.send('ready'));
process.on('disconnect',()=>process.exit());
`;
const runner = `
const net = require('node:net');
const { spawn } = require('node:child_process');
const readline = require('node:readline');
const control = net.connect(process.argv[1]);
control.on('error', () => control.destroy());
const lines = readline.createInterface({input:control});
lines.once('line', line => {
  const {command,args,cwd,env,path} = JSON.parse(line);

  const channel = net.connect(path);
  channel.on('error', () => channel.destroy());
  channel.once('connect', () => {
    if (control.destroyed) return channel.destroy();
    // The ACP agent talks over pipes. Exposing a nested terminal can
    // stall Claude Code during session/new, before any prompt is sent.
    delete env.TMUX;
    delete env.TMUX_PANE;
    const child = spawn(command,args,{cwd,env,stdio:['pipe','pipe','ignore'],detached:true});
    child.stdin.on('error', () => {});
    child.once('spawn', () => {
      lines.once('line', ack => {
        if (ack !== 'ready') return stop();
        lines.on('line', status => console.log(status));
        channel.pipe(child.stdin);
        child.stdout.pipe(channel);
      });
      control.write(String(child.pid)+'\\n');
    });
    child.on('error', () => { channel.destroy(); control.destroy(); });
    child.on('exit', () => control.destroy());
    let stopping=false;
    const stop = () => {
      if (stopping || !child.pid) return;
      stopping=true;
      const signal = sig => {try { process.kill(-child.pid,sig); } catch {}};
      signal('SIGTERM');
      setTimeout(() => signal('SIGKILL'), 3000).unref();
      channel.destroy();
      control.destroy();
    };
    channel.on('close',stop);
    control.on('close',stop);
    process.on('SIGHUP',stop);
    process.on('SIGTERM',stop);
    process.on('SIGINT',stop);

    console.log('ACP worker started');
  });
});
`;

export type WorkerPane = {
  start(
    command: string,
    args: readonly string[],
    options: { cwd: string; env: NodeJS.ProcessEnv },
  ): ChildProcessWithoutNullStreams;
  agentPid(): number | undefined;
  release(): void;
  write(text: string): void;
  close(): void;
};

export function workerPane(
  launch: (args: readonly string[]) => Promise<boolean>,
  ended: () => void,
): WorkerPane {
  let pane: TaskPane | undefined;
  let closed = false;
  let pid: number | undefined;
  let child: ChildProcessWithoutNullStreams | undefined;
  const close = () => {
    if (closed) return;
    closed = true;
    pane?.close();
    child?.kill();
    ended();
  };
  return {
    close,
    agentPid: () => pid,
    // Once started, AcpConnection owns the relay until its reaper releases it.
    release: () => {
      if (!child) close();
    },
    write: (text) => pane?.write(text),
    start(command, args, { cwd, env }) {
      if (closed || child) throw missingTmux();
      const dir = mkdtempSync('/tmp/fauve-worker-');
      const path = dir + '/acp';
      const proc = spawn(process.execPath, ['-e', relay, path], {
        cwd,
        env: {},
        stdio: ['pipe', 'pipe', 'pipe', 'ipc'],
      }) as ChildProcessWithoutNullStreams;
      child = proc;
      proc.once('close', () => {
        close();
        rmSync(dir, { recursive: true, force: true });
      });
      proc.once('message', () => {
        if (closed) return;
        pane = taskPane(launch, () => {}, {
          runner,
          setup: JSON.stringify({ command, args, cwd, env, path }),
          started: (value) => {
            pid = value;
          },
          stopped: close,
        });
      });
      return proc;
    },
  };
}

export const missingTmux = () =>
  new CodeChoiceError('A local tmux worker is unavailable. Check tmux on the gateway.');
