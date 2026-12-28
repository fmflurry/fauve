import { request } from 'node:http';
import { parseArgs, usage, type Command } from './args.js';

export const exitDone = 0;
export const exitFailed = 1;
export const exitRefused = 2;
export const exitUnreachable = 3;
export const exitInterrupted = 130;

export type Io = {
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
  readonly readFile: (file: string) => string;
  readonly onInterrupt: (handler: () => void) => () => void;
  readonly now: () => number;
  readonly version: string;
  readonly pollMs?: number;
  readonly home?: string;
};

type Reply = { readonly status: number; readonly body: unknown };

class Unreachable extends Error {}

type RunView = {
  readonly runId: string;
  readonly golem: { readonly id: string; readonly name: string };
  readonly status: 'running' | 'done' | 'failed';
  readonly report: string | null;
  readonly error: string | null;
  readonly tail?: string;
};

function call(
  base: string,
  method: 'GET' | 'POST',
  route: string,
  token: string,
  body?: unknown,
): Promise<Reply> {
  const target = new URL(route, `${base}/`);
  const payload = body === undefined ? undefined : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: target.hostname,
        port: target.port,
        path: target.pathname,
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
          ...(payload === undefined
            ? {}
            : {
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(payload).toString(),
              }),
        },
        timeout: 15_000,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let parsed: unknown;
          try {
            parsed = text.length === 0 ? null : (JSON.parse(text) as unknown);
          } catch {
            parsed = null;
          }
          resolve({ status: res.statusCode ?? 0, body: parsed });
        });
        res.on('error', (error) => reject(new Unreachable(error.message)));
      },
    );
    req.on('timeout', () => req.destroy(new Error('the gateway did not answer in 15 s')));
    req.on('error', (error) => reject(new Unreachable(error.message)));
    if (payload !== undefined) {
      req.write(payload);
    }
    req.end();
  });
}

function errorOf(body: unknown): { code: string; message: string | null } {
  const error = (body as { error?: { code?: unknown; message?: unknown } } | null)?.error;
  return {
    code: typeof error?.code === 'string' ? error.code : 'unknown_error',
    message: typeof error?.message === 'string' ? error.message : null,
  };
}

function refusalLine(reply: Reply): string {
  const { code, message } = errorOf(reply.body);
  if (code === 'unauthorized') {
    return 'The gateway refused the token (401). Check the token file, or restart the gateway once to write it.';
  }
  return `The gateway refused (${reply.status} ${code})${message === null ? '' : `: ${message}`}`;
}

export async function main(
  argv: readonly string[],
  env: NodeJS.ProcessEnv,
  io: Io,
): Promise<number> {
  const parsed = parseArgs(argv, env, io.home);
  if (!parsed.ok) {
    io.stderr(`fauve: ${parsed.error}\n\n${usage}\n`);
    return exitRefused;
  }
  const command = parsed.command;
  if (command.kind === 'help') {
    io.stdout(`${usage}\n`);
    return exitDone;
  }
  if (command.kind === 'version') {
    io.stdout(`${io.version}\n`);
    return exitDone;
  }
  let token: string;
  try {
    token = io.readFile(command.tokenFile).trim();
  } catch {
    return fail(
      io,
      command,
      exitRefused,
      'no_token',
      `No token file at ${command.tokenFile}. The gateway writes it (mode 0600) when it starts.`,
    );
  }
  if (token.length === 0) {
    return fail(
      io,
      command,
      exitRefused,
      'no_token',
      `The token file ${command.tokenFile} is empty.`,
    );
  }
  try {
    switch (command.kind) {
      case 'golems':
        return await listGolems(io, command, token);
      case 'run':
        return await startRun(io, command, token);
      case 'follow':
        return await follow(io, command, token, command.runId, command.timeoutSeconds);
      case 'watch':
        return await watch(io, command, token);
      case 'watches':
        return await listWatches(io, command, token);
    }
  } catch (error) {
    if (error instanceof Unreachable) {
      return fail(
        io,
        command,
        exitUnreachable,
        'gateway_unreachable',
        `The gateway's local API at ${command.url} did not answer (${error.message}). Is the gateway running?`,
      );
    }
    throw error;
  }
}

type WithCommon = Extract<Command, { url: string }>;

function fail(io: Io, command: WithCommon, code: number, error: string, message: string): number {
  if (command.json) {
    io.stdout(`${JSON.stringify({ error: { code: error, message }, exitCode: code })}\n`);
  } else {
    io.stderr(`fauve: ${message}\n`);
  }
  return code;
}

function refused(io: Io, command: WithCommon, reply: Reply): number {
  const code = reply.status >= 500 ? exitUnreachable : exitRefused;
  if (command.json) {
    io.stdout(
      `${JSON.stringify({ status: reply.status, ...(reply.body as object), exitCode: code })}\n`,
    );
  } else {
    io.stderr(`fauve: ${refusalLine(reply)}\n`);
  }
  return code;
}

async function listGolems(
  io: Io,
  command: Extract<Command, { kind: 'golems' }>,
  token: string,
): Promise<number> {
  const reply = await call(command.url, 'GET', '/v1/golems', token);
  if (reply.status !== 200 || !Array.isArray(reply.body)) {
    return refused(io, command, reply);
  }
  const golems = (reply.body as { id: string; name: string }[]).map(({ id, name }) => ({
    id,
    name,
  }));
  if (command.json) {
    io.stdout(`${JSON.stringify({ golems })}\n`);
  } else {
    io.stdout(golems.map((golem) => `${golem.name}\t${golem.id}\n`).join(''));
  }
  return exitDone;
}

async function watch(
  io: Io,
  command: Extract<Command, { kind: 'watch' }>,
  token: string,
): Promise<number> {
  const reply = await call(command.url, 'POST', '/v1/watch', token, {
    branch: command.branch,
    pr: command.pr,
    golem: command.golem,
    session: command.session,
    note: command.note,
  });
  const id = (reply.body as { id?: unknown } | null)?.id;
  if (reply.status !== 201 || typeof id !== 'string') {
    return refused(io, command, reply);
  }
  if (command.json) {
    io.stdout(`${JSON.stringify(reply.body)}\n`);
  } else {
    const what = command.branch ?? `PR #${command.pr ?? ''}`;
    io.stdout(
      `Watching ${what} (${id}). Its agents hear when it opens, turns green, fails, or merges.\n`,
    );
  }
  return exitDone;
}

async function listWatches(
  io: Io,
  command: Extract<Command, { kind: 'watches' }>,
  token: string,
): Promise<number> {
  const reply = await call(command.url, 'GET', '/v1/watch', token);
  const body = reply.body as { watches?: unknown; pending?: unknown } | null;
  if (reply.status !== 200 || !Array.isArray(body?.watches)) {
    return refused(io, command, reply);
  }
  const watches = body.watches as {
    id: string;
    branch: string | null;
    pr: number | null;
    golem: string | null;
  }[];
  if (command.json) {
    io.stdout(`${JSON.stringify(body)}\n`);
  } else {
    io.stdout(
      watches
        .map(
          (one) =>
            `${one.branch ?? `#${one.pr ?? ''}`}\t${one.golem ?? '(dev agent)'}\t${one.id}\n`,
        )
        .join(''),
    );
  }
  return exitDone;
}

async function startRun(
  io: Io,
  command: Extract<Command, { kind: 'run' }>,
  token: string,
): Promise<number> {
  const reply = await call(command.url, 'POST', '/v1/run', token, {
    golem: command.golem,
    task: command.task,
  });
  const runId = (reply.body as { runId?: unknown } | null)?.runId;
  if (reply.status !== 202 || typeof runId !== 'string') {
    return refused(io, command, reply);
  }
  if (command.wait) {
    if (!command.json) {
      io.stderr(`fauve: run ${runId} started on ${command.golem}; waiting for its report.\n`);
    }
    return follow(io, command, token, runId, command.timeoutSeconds);
  }
  const followLine = `fauve follow ${runId}`;
  if (command.json) {
    io.stdout(
      `${JSON.stringify({ runId, golem: command.golem, status: 'running', follow: followLine })}\n`,
    );
  } else {
    io.stdout(`Started run ${runId} on ${command.golem}.\nFollow it: ${followLine}\n`);
  }
  return exitDone;
}

async function follow(
  io: Io,
  command: WithCommon,
  token: string,
  runId: string,
  timeoutSeconds: number,
): Promise<number> {
  const deadline = io.now() + timeoutSeconds * 1000;
  const pollMs = io.pollMs ?? 2000;
  let interrupted = false;
  let wake: (() => void) | null = null;
  const stopListening = io.onInterrupt(() => {
    interrupted = true;
    wake?.();
  });
  const pause = (ms: number): Promise<void> =>
    new Promise((resolve) => {
      const timer = setTimeout(done, ms);
      function done(): void {
        clearTimeout(timer);
        wake = null;
        resolve();
      }
      wake = done;
    });
  try {
    for (;;) {
      if (interrupted) {
        return stoppedFollowing(io, command, runId);
      }
      const reply = await call(command.url, 'GET', `/v1/run/${encodeURIComponent(runId)}`, token);
      if (reply.status !== 200) {
        return refused(io, command, reply);
      }
      const run = reply.body as RunView;
      if (run.status === 'done' || run.status === 'failed') {
        return finished(io, command, run);
      }
      if (io.now() >= deadline) {
        return fail(
          io,
          command,
          exitUnreachable,
          'wait_timed_out',
          `Run ${runId} is still running after ${timeoutSeconds} s; it goes on. Follow it again: fauve follow ${runId}`,
        );
      }
      await pause(Math.max(0, Math.min(pollMs, deadline - io.now())));
    }
  } finally {
    stopListening();
  }
}

function stoppedFollowing(io: Io, command: WithCommon, runId: string): number {
  return fail(
    io,
    command,
    exitInterrupted,
    'stopped_following',
    `Stopped following run ${runId}. The run was not stopped: it goes on in the gateway. Follow it again: fauve follow ${runId}`,
  );
}

function finished(io: Io, command: WithCommon, run: RunView): number {
  const code = run.status === 'done' ? exitDone : exitFailed;
  if (command.json) {
    io.stdout(`${JSON.stringify({ ...run, exitCode: code })}\n`);
    return code;
  }
  if (run.status === 'done') {
    io.stdout(`${run.report ?? ''}\n`);
  } else {
    if (run.report !== null && run.report.length > 0) {
      io.stdout(`${run.report}\n`);
    }
    io.stderr(
      `fauve: run ${run.runId} on ${run.golem.name} failed: ${run.error ?? 'no reason given'}\n`,
    );
  }
  return code;
}
