import { mkdtemp, rm } from 'node:fs/promises';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { AcpModelProvider } from './acp-provider.js';
import type { AcpConnection } from './acp-connection.js';
import {
  BackgroundJobs,
  cleanTail,
  descendants,
  endsOnPromise,
  hostProbe,
  newJobs,
  shownCommand,
  tailOf,
  wakePrompt,
  type BackgroundJobsOptions,
  type ProcessEnd,
  type ProcessProbe,
  type ProcessRow,
  type Wake,
} from './background-jobs.js';
import { ownServerProcess, quietReply, runChatTurn } from './chat-turn.js';
import type { ModelChunk, ModelProvider, ModelTurn } from './echo-provider.js';
import type { PushNote } from './push.js';
import { openBotStore, type BotStore } from './store.js';
import { agentTurnLimits, defaultJobWatchMs } from './turn-limits.js';
import { WarmAgents, type WarmAgent } from './warm-agents.js';
import { runWake, wakeLabel } from './wake-turn.js';

const botId = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';

class FakeHost implements ProcessProbe {
  rows: ProcessRow[] = [];
  readonly ends = new Map<number, ProcessEnd>();
  readonly files = new Map<number, string>();
  readonly tails = new Map<string, string>();
  aliveCalls = 0;

  add(pid: number, ppid: number, args: string): void {
    this.rows.push({ pid, ppid, args });
  }

  exit(pid: number, code: number | null = null): void {
    this.rows = this.rows.filter((row) => row.pid !== pid);
    if (code !== null) {
      this.ends.set(pid, { code, signal: null });
    }
  }

  async list(): Promise<readonly ProcessRow[]> {
    return [...this.rows];
  }

  async alive(pids: readonly number[]) {
    this.aliveCalls += 1;
    const live = new Set(this.rows.map((row) => row.pid));
    return {
      running: new Set(pids.filter((pid) => live.has(pid))),
      ended: new Map([...this.ends].filter(([pid]) => pids.includes(pid))),
    };
  }

  async outputFile(pid: number): Promise<string | null> {
    return this.files.get(pid) ?? null;
  }

  tail(file: string): string | null {
    return this.tails.get(file) ?? null;
  }
}

class Golem {
  busy = false;
  readonly wakes: Wake[] = [];
  private readonly listeners = new Set<(id: string) => void>();

  hooks() {
    return {
      busy: () => this.busy,
      onIdle: (listener: (id: string) => void) => {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
      },
      wake: async (_id: string, wake: Wake) => {
        this.wakes.push(wake);
      },
    };
  }

  idle(): void {
    this.busy = false;
    for (const listener of this.listeners) {
      listener(botId);
    }
  }
}

const claudeShell = (command: string) =>
  `/bin/bash -c -l source /Users/sample/.claude/shell-snapshots/snapshot-bash.sh && eval '${command.replace(/'/g, "'\\''")}' \\< /dev/null && pwd -P >| /tmp/claude-1-cwd`;

function setup(options: BackgroundJobsOptions = {}) {
  const host = new FakeHost();
  const golem = new Golem();
  const jobs = new BackgroundJobs(golem.hooks(), { probe: host, pollMs: 60_000, ...options });
  host.add(100, 1, 'node claude-agent-acp');
  host.add(101, 100, 'node mcp-server-memory');
  return { host, golem, jobs };
}

async function testsTurn(
  { host, jobs }: ReturnType<typeof setup>,
  reply = "Tests started. I'll resume when they finish.",
  kind: 'chat' | 'routine' | 'wake' = 'chat',
): Promise<void> {
  const watch = jobs.turn(botId, kind, { ignore: ownServerProcess([]) });
  await watch.prompting(100);
  host.add(200, 100, claudeShell('pnpm test'));
  host.add(201, 200, 'node node_modules/.bin/vitest run');
  host.files.set(200, '/tmp/claude/tasks/b1.output');
  host.tails.set('/tmp/claude/tasks/b1.output', '✓ 812 tests\n✗ 2 failed');
  await watch.ended(100);
  watch.finish(reply);
}

const dirs: string[] = [];
afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('background jobs: tracking', () => {
  it('records the processes a turn leaves running under its agent, with their command line', async () => {
    const setupped = setup();
    const { host, jobs } = setupped;
    const watch = jobs.turn(botId, 'chat', {
      ignore: ownServerProcess([{ name: 'gh', command: '/usr/bin/npx', args: ['-y', 'gh-mcp'] }]),
    });
    await watch.prompting(100);
    host.add(200, 100, claudeShell("pnpm --filter @fauve/gateway test -- 'chat'"));
    host.add(201, 200, 'node vitest run');
    host.add(300, 100, 'npx -y gh-mcp');
    host.add(400, 1, 'sleep 100');
    host.add(401, 101, 'node child-of-old-server');
    host.files.set(200, '/tmp/out.log');
    await watch.ended(100);
    watch.finish('Started the tests in the background.');
    const tracked = jobs.tracked(botId);
    expect(tracked).toHaveLength(1);
    expect(tracked[0]).toMatchObject({
      agentPid: 100,
      rootPid: 200,
      command: "pnpm --filter @fauve/gateway test -- 'chat'",
      outputFile: '/tmp/out.log',
      done: false,
    });
    expect([...(tracked[0]?.pids ?? [])].sort()).toEqual([200, 201]);
    expect(jobs.runningCounts()).toEqual(new Map([[botId, 1]]));
    expect(jobs.waiting(botId)).toBe(false);
    jobs.close();
  });

  it('tracks nothing when the turn left nothing running, and nothing from a turn that failed early', async () => {
    const { jobs } = setup();
    const watch = jobs.turn(botId, 'chat');
    await watch.prompting(100);
    await watch.ended(100);
    watch.finish('Done, all green.');
    expect(jobs.tracked(botId)).toEqual([]);
    expect(jobs.runningCounts()).toEqual(new Map());
    expect(jobs.waiting(botId)).toBe(false);
    const early = jobs.turn(botId, 'chat');
    await early.ended(100);
    early.finish(null);
    expect(jobs.tracked(botId)).toEqual([]);
    jobs.close();
  });

  it('finds descendants and new job roots from a process table', () => {
    const rows: ProcessRow[] = [
      { pid: 10, ppid: 1, args: 'agent' },
      { pid: 11, ppid: 10, args: 'old' },
      { pid: 12, ppid: 10, args: 'sh -c make' },
      { pid: 13, ppid: 12, args: 'make' },
      { pid: 14, ppid: 13, args: 'sh -c cc' },
      { pid: 15, ppid: 1, args: 'elsewhere' },
      { pid: 16, ppid: 10, args: 'node claude-cli' },
      { pid: 17, ppid: 16, args: '/bin/zsh -c pnpm build' },
      { pid: 18, ppid: 10, args: 'npx -y some-mcp' },
      { pid: 19, ppid: 18, args: 'sh -c some-mcp' },
    ];
    const under = descendants(rows, 10);
    expect([...under.keys()].sort()).toEqual([11, 12, 13, 14, 16, 17, 18, 19]);
    const found = newJobs(under, new Set([11]), (args) => args.includes('npx -y some-mcp'));
    expect(found.map((job) => [job.rootPid, [...job.pids].sort()])).toEqual([
      [12, [12, 13, 14]],
      [17, [17]],
    ]);
  });
});

describe('background jobs: resume after exit', () => {
  it('wakes the golem once every job exited, with the exit codes and the end of the output', async () => {
    const setupped = setup();
    const { host, golem, jobs } = setupped;
    await testsTurn(setupped);
    host.exit(201);
    await jobs.poll();
    expect(golem.wakes).toEqual([]);
    host.exit(200, 1);
    await jobs.poll();
    expect(golem.wakes).toHaveLength(1);
    const wake = golem.wakes[0] as Wake;
    expect(wake).toMatchObject({
      reason: 'jobs-ended',
      routine: null,
      lastWords: "Tests started. I'll resume when they finish.",
      jobs: [
        {
          command: 'pnpm test',
          exitCode: 1,
          signal: null,
          finished: true,
          outputTail: '✓ 812 tests\n✗ 2 failed',
        },
      ],
    });
    const prompt = wakePrompt(wake);
    expect(prompt).toContain('`pnpm test`: exit code 1');
    expect(prompt).toContain('✗ 2 failed');
    expect(prompt).toContain('not a message from the owner');
    expect(prompt).toContain(quietReply);
    expect(jobs.tracked(botId)).toEqual([]);
    const calls = host.aliveCalls;
    await jobs.poll();
    expect(host.aliveCalls).toBe(calls + 1);
    expect(golem.wakes).toHaveLength(1);
    jobs.close();
  });

  it('says so when the gateway could not see an exit code', () => {
    const prompt = wakePrompt({
      reason: 'jobs-ended',
      routine: 'Ship PRs',
      lastWords: '',
      jobs: [
        { command: 'pnpm build', exitCode: null, signal: null, finished: true, outputTail: null },
        { command: 'pnpm lint', exitCode: null, signal: 9, finished: true, outputTail: null },
      ],
    });
    expect(prompt).toContain('`pnpm build`: ended, exit code not seen by the gateway');
    expect(prompt).toContain('`pnpm lint`: ended by signal 9');
    expect(prompt).toContain('routine "Ship PRs"');
  });

  it('resumes a routine run as that routine', async () => {
    const setupped = setup();
    const watch = setupped.jobs.turn(botId, 'routine', { routine: 'Ship PRs' });
    await watch.prompting(100);
    setupped.host.add(200, 100, 'sh -c pnpm test');
    await watch.ended(100);
    watch.finish('Running the tests; je reprends quand ils sont finis.');
    setupped.host.exit(200, 0);
    await setupped.jobs.poll();
    expect(setupped.golem.wakes[0]).toMatchObject({ routine: 'Ship PRs', jobs: [{ exitCode: 0 }] });
    setupped.jobs.close();
  });
});

describe('background jobs: no overlap with a running turn', () => {
  it('waits for the turn that runs, then resumes after it', async () => {
    const setupped = setup();
    const { host, golem, jobs } = setupped;
    await testsTurn(setupped);
    golem.busy = true;
    host.exit(201);
    host.exit(200, 0);
    await jobs.poll();
    expect(golem.wakes).toEqual([]);
    expect(jobs.waiting(botId)).toBe(true);
    golem.idle();
    expect(golem.wakes).toHaveLength(1);
    expect(jobs.waiting(botId)).toBe(false);
    jobs.close();
  });

  it("folds a resume that had not run into the owner's next message instead", async () => {
    const setupped = setup();
    const { host, golem, jobs } = setupped;
    await testsTurn(setupped);
    golem.busy = true;
    host.exit(201);
    host.exit(200, 2);
    await jobs.poll();
    const note = jobs.ownerTurn(botId);
    expect(note).toContain('`pnpm test`: exit code 2');
    expect(note).toContain('message below');
    golem.idle();
    expect(golem.wakes).toEqual([]);
    expect(jobs.ownerTurn(botId)).toBe('');
    jobs.close();
  });

  it('never starts a second resume while one runs', async () => {
    const host = new FakeHost();
    host.add(100, 1, 'agent');
    let finish: () => void = () => undefined;
    const started: Wake[] = [];
    const jobs = new BackgroundJobs(
      {
        busy: () => false,
        onIdle: () => () => undefined,
        wake: (_id, wake) => {
          started.push(wake);
          return new Promise<void>((resolve) => {
            finish = resolve;
          });
        },
      },
      { probe: host, pollMs: 60_000 },
    );
    for (const pid of [200, 300]) {
      const watch = jobs.turn(botId, 'chat');
      await watch.prompting(100);
      host.add(pid, 100, `sh -c job${pid}`);
      await watch.ended(100);
      watch.finish('Started.');
      host.exit(pid, 0);
      await jobs.poll();
    }
    expect(started).toHaveLength(1);
    finish();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(started).toHaveLength(2);
    jobs.close();
  });
});

describe('background jobs: safety net', () => {
  it('runs one resume turn about 2 minutes after a promise with nothing running, only once', async () => {
    vi.useFakeTimers();
    const { golem, jobs } = setup();
    const watch = jobs.turn(botId, 'chat');
    await watch.prompting(100);
    await watch.ended(100);
    watch.finish("C'est lancé, je reviens dès que les tests sont finis.");
    expect(jobs.waiting(botId)).toBe(true);
    await vi.advanceTimersByTimeAsync(119_000);
    expect(golem.wakes).toEqual([]);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(golem.wakes).toHaveLength(1);
    expect(golem.wakes[0]).toMatchObject({ reason: 'promise', jobs: [] });
    expect(wakePrompt(golem.wakes[0] as Wake)).toContain('nothing it started is still running');
    const again = jobs.turn(botId, 'wake');
    await again.prompting(100);
    await again.ended(100);
    again.finish("I'll check back when the build finishes.");
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(golem.wakes).toHaveLength(1);
    jobs.close();
  });

  it('is dropped when the owner writes first, and never armed by a reply with no promise', async () => {
    vi.useFakeTimers();
    const { golem, jobs } = setup();
    const quiet = jobs.turn(botId, 'chat');
    quiet.finish('All done, merged.');
    expect(jobs.waiting(botId)).toBe(false);
    const promised = jobs.turn(botId, 'chat');
    promised.finish("I'll resume once the CI passes.");
    expect(jobs.waiting(botId)).toBe(true);
    expect(jobs.ownerTurn(botId)).toBe('');
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(golem.wakes).toEqual([]);
    jobs.close();
  });

  it('reads promises at the end of a reply, in French and English', () => {
    for (const reply of [
      "I'll resume when the tests finish.",
      'I will get back to you once the build is done.',
      'Once the tests pass I will merge.',
      'Je reprends quand les tests sont terminés.',
      'Je reviens vers toi dès que la CI est verte.',
      "J'y reviens.",
    ]) {
      expect(endsOnPromise(reply), reply).toBe(true);
    }
    for (const reply of [
      'All tests pass. Merged.',
      'Tests: 812 passed.',
      "I'll resume when the tests finish.\n\n" + 'Here is the full report. '.repeat(40),
    ]) {
      expect(endsOnPromise(reply), reply.slice(0, 40)).toBe(false);
    }
  });
});

describe('background jobs: limits', () => {
  it('caps resume turns in a row; the owner writing starts the count again', async () => {
    const setupped = setup({ maxWakes: 2 });
    const { host, golem, jobs } = setupped;
    const round = async (pid: number) => {
      const watch = jobs.turn(botId, golem.wakes.length === 0 ? 'chat' : 'wake');
      await watch.prompting(100);
      host.add(pid, 100, `sh -c pnpm test ${pid}`);
      await watch.ended(100);
      watch.finish('Rerunning the tests.');
      host.exit(pid, 1);
      await jobs.poll();
    };
    await round(200);
    await round(201);
    await round(202);
    expect(golem.wakes).toHaveLength(2);
    expect(jobs.waiting(botId)).toBe(false);
    expect(jobs.ownerTurn(botId)).toBe('');
    await round(203);
    expect(golem.wakes).toHaveLength(3);
    jobs.close();
  });

  it('tells the golem once when its jobs outlive the watch, and never stops them', async () => {
    const setupped = setup({ watchMaxMs: 0 });
    const { host, golem, jobs } = setupped;
    await testsTurn(setupped);
    const stop = vi.fn();
    expect(jobs.turn(botId, 'chat').hold(100, stop)).toBe(true);
    await jobs.poll();
    expect(golem.wakes).toHaveLength(1);
    expect(golem.wakes[0]).toMatchObject({ reason: 'watch-limit', jobs: [{ finished: false }] });
    expect(wakePrompt(golem.wakes[0] as Wake)).toContain('still running');
    expect(stop).not.toHaveBeenCalled();
    host.exit(201);
    host.exit(200, 0);
    await jobs.poll();
    expect(golem.wakes).toHaveLength(1);
    expect(stop).toHaveBeenCalledTimes(1);
    jobs.close();
  });

  it('keeps an idle agent alive until its jobs end, then stops only the agent', async () => {
    const setupped = setup();
    const { host, jobs } = setupped;
    await testsTurn(setupped);
    const stop = vi.fn();
    const watch = jobs.turn(botId, 'chat');
    expect(watch.hold(999, vi.fn())).toBe(false);
    expect(watch.hold(100, stop)).toBe(true);
    host.exit(201);
    await jobs.poll();
    expect(stop).not.toHaveBeenCalled();
    host.exit(200, 0);
    await jobs.poll();
    expect(stop).toHaveBeenCalledTimes(1);
    jobs.close();
  });

  it('starts with nothing after a restart and stops nothing when closed', async () => {
    const setupped = setup();
    const { host, golem, jobs } = setupped;
    await testsTurn(setupped);
    const stop = vi.fn();
    jobs.turn(botId, 'chat').hold(100, stop);
    jobs.close();
    host.exit(200, 0);
    host.exit(201);
    await jobs.poll();
    expect(golem.wakes).toEqual([]);
    expect(stop).not.toHaveBeenCalled();
    expect(jobs.tracked(botId)).toEqual([]);
    const late = jobs.turn(botId, 'chat');
    await late.prompting(100);
    host.add(500, 100, 'sh -c x');
    await late.ended(100);
    late.finish("I'll resume when the tests finish.");
    expect(jobs.tracked(botId)).toEqual([]);
    expect(jobs.turn(botId, 'chat').hold(100, stop)).toBe(false);
    const fresh = setup();
    expect(fresh.jobs.tracked(botId)).toEqual([]);
    expect(fresh.jobs.waiting(botId)).toBe(false);
    fresh.jobs.close();
  });

  it('reads the watch limit from the environment', () => {
    expect(agentTurnLimits({}).jobWatchMs).toBe(defaultJobWatchMs);
    expect(agentTurnLimits({ FAUVE_JOB_WATCH_MAX_MS: '60000' }).jobWatchMs).toBe(60_000);
    expect(() => agentTurnLimits({ FAUVE_JOB_WATCH_MAX_MS: 'soon' })).toThrow(
      'FAUVE_JOB_WATCH_MAX_MS',
    );
  });
});

describe('background jobs: text', () => {
  it("shows a Claude Code shell's own command, cut short", () => {
    expect(shownCommand(claudeShell("echo 'hi' && pnpm test"))).toBe("echo 'hi' && pnpm test");
    expect(shownCommand("bash -c -l eval 'it'\\''s' x")).toBe("it's");
    expect(shownCommand('pnpm build')).toBe('pnpm build');
    expect(shownCommand(`x ${'a'.repeat(400)}`)).toHaveLength(301);
  });

  it('keeps the last printable lines of an output, colours and fences out', () => {
    expect(cleanTail('\u001b[32m✓ ok\u001b[0m\n```\nprogress 10%\rprogress 100%\n\n')).toBe(
      "✓ ok\n'''\nprogress 100%",
    );
    expect(cleanTail('\n\n')).toBeNull();
    const many = Array.from({ length: 40 }, (_, index) => `line ${index}`).join('\n');
    expect(cleanTail(many)?.split('\n')).toHaveLength(15);
  });

  it('reads the end of a regular file only', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-jobs-'));
    dirs.push(dir);
    const file = path.join(dir, 'out.log');
    writeFileSync(file, `${'x'.repeat(10_000)}\nfirst\nlast\n`);
    expect(tailOf(file, 20)).toBe('first\nlast');
    writeFileSync(file, '');
    expect(tailOf(file, 20)).toBeNull();
    expect(tailOf(dir, 20)).toBeNull();
    expect(tailOf(path.join(dir, 'missing'), 20)).toBeNull();
  });
});

describe('background jobs: agents kept warm or let go', () => {
  type FakeConnection = {
    alive: boolean;
    startedAt: number;
    handler: null;
    stop: ReturnType<typeof vi.fn>;
    retire: ReturnType<typeof vi.fn>;
    onClose: () => () => void;
  };
  const connection = (): FakeConnection => ({
    alive: true,
    startedAt: performance.now(),
    handler: null,
    stop: vi.fn(),
    retire: vi.fn(),
    onClose: () => () => undefined,
  });
  const warmAgent = (conn: FakeConnection): WarmAgent => ({
    connection: conn as unknown as AcpConnection,
    key: 'k',
    sessionId: 's',
    route: 'r',
    init: {},
    options: {},
    modelSet: false,
    effortSet: false,
  });

  it('retires an agent dropped for idleness or room, and stops one the owner cleared', () => {
    vi.useFakeTimers();
    const warm = new WarmAgents({ max: 1, idleMs: 1_000 });
    const first = connection();
    warm.park('a', warmAgent(first));
    const second = connection();
    warm.park('b', warmAgent(second));
    expect(first.retire).toHaveBeenCalledTimes(1);
    expect(first.stop).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1_000);
    expect(second.retire).toHaveBeenCalledTimes(1);
    const third = connection();
    warm.park('c', warmAgent(third));
    warm.clear('c');
    expect(third.stop).toHaveBeenCalledTimes(1);
    expect(third.retire).not.toHaveBeenCalled();
  });
});

const fixture = fileURLToPath(new URL('../fixtures/fake-acp-agent.mjs', import.meta.url));
const scratch = mkdtempSync(path.join(tmpdir(), 'fauve-jobs-acp-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function until(check: () => boolean, ms = 10_000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) {
      throw new Error('timed out');
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

describe.skipIf(process.platform === 'win32')('background jobs: a real ACP agent', () => {
  it('watches the job the agent left running, keeps the agent until it ends, then wakes the golem', async () => {
    const golem = new Golem();
    const jobs = new BackgroundJobs(golem.hooks(), { probe: hostProbe(), pollMs: 50 });
    const provider = new AcpModelProvider({
      command: process.execPath,
      args: [fixture],
      root: path.join(scratch, 'acp'),
      log: () => undefined,
    });
    const watch = jobs.turn(botId, 'chat');
    let text = '';
    for await (const chunk of provider.complete({
      botName: 'Shipper',
      botId,
      messages: [{ role: 'user', content: 'BACKGROUND=700' }],
      processes: watch,
    })) {
      if (typeof chunk === 'string') {
        text += chunk;
      }
    }
    watch.finish(text);
    const agentPid = Number(/pid=(\d+)/.exec(text)?.[1]);
    const jobPid = Number(/job=(\d+)/.exec(text)?.[1]);
    const tracked = jobs.tracked(botId);
    expect(tracked).toHaveLength(1);
    expect(tracked[0]?.rootPid).toBe(jobPid);
    expect(tracked[0]?.agentPid).toBe(agentPid);
    expect(tracked[0]?.command).toContain('sleep 0.7');
    expect(alive(agentPid)).toBe(true);
    expect(jobs.waiting(botId)).toBe(false);
    await until(() => golem.wakes.length === 1);
    const wake = golem.wakes[0] as Wake;
    expect(wake.reason).toBe('jobs-ended');
    expect(wake.jobs[0]?.finished).toBe(true);
    expect([null, 3]).toContain(wake.jobs[0]?.exitCode);
    expect(wake.jobs[0]?.outputTail).toBe('tests started\ntests done');
    expect(wake.lastWords).toContain("I'll resume when the tests finish.");
    await until(() => !alive(agentPid));
    jobs.close();
  }, 20_000);
});

describe('the resume turn', () => {
  async function store(): Promise<BotStore> {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-wake-'));
    dirs.push(dir);
    const opened = openBotStore(path.join(dir, 'fauve.sqlite'));
    opened.createBot({ id: botId, name: 'Shipper', createdAt: '2026-12-03T10:00:00.000Z' });
    return opened;
  }

  class Scripted implements ModelProvider {
    readonly id = 'echo' as const;
    readonly turns: ModelTurn[] = [];
    constructor(private readonly reply: string) {}
    async *complete(turn: ModelTurn): AsyncIterable<ModelChunk> {
      this.turns.push(turn);
      yield this.reply;
    }
  }

  const ids = () => {
    let index = 0;
    return () => {
      index += 1;
      return `00000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}`;
    };
  };

  const wake: Wake = {
    reason: 'jobs-ended',
    routine: null,
    lastWords: "I'll resume when the tests finish.",
    jobs: [
      { command: 'pnpm test', exitCode: 0, signal: null, finished: true, outputTail: 'all green' },
    ],
  };

  it('runs quietly: its prompt and a NO_REPLY answer leave no row', async () => {
    const opened = await store();
    const provider = new Scripted(`Checked.${quietReply}`);
    const joined: string[] = [];
    const pushed: PushNote[] = [];
    await runWake(
      {
        store: opened,
        provider,
        ids: ids(),
        clock: () => new Date('2026-12-03T10:05:00.000Z'),
        notify: (note) => pushed.push(note),
        trackTurn: (_id, _stop, info) => {
          joined.push(`${info?.kind}:${info?.label}`);
          return () => undefined;
        },
      },
      botId,
      wake,
    );
    expect(joined).toEqual([`resume:${wakeLabel}`]);
    expect(provider.turns[0]?.messages.at(-1)?.content).toContain('`pnpm test`: exit code 0');
    expect(provider.turns[0]?.context).toContain(quietReply);
    expect(opened.listMessages(botId)).toEqual([]);
    expect(pushed).toEqual([]);
  });

  it('keeps a reply that says something, pushes it, and drops the gateway note', async () => {
    const opened = await store();
    const pushed: PushNote[] = [];
    await runWake(
      {
        store: opened,
        provider: new Scripted('Tests passed, PR #310 merged.'),
        ids: ids(),
        clock: () => new Date('2026-12-03T10:05:00.000Z'),
        notify: (note) => pushed.push(note),
      },
      botId,
      wake,
    );
    const rows = opened.listMessages(botId) ?? [];
    expect(rows.map((row) => [row.role, row.content])).toEqual([
      ['assistant', 'Tests passed, PR #310 merged.'],
    ]);
    expect(pushed).toHaveLength(1);
    expect(pushed[0]).toMatchObject({ title: 'Shipper', body: 'Tests passed, PR #310 merged.' });
  });

  it("folds a waiting resume into the owner's turn and reports the agent's process to the watch", async () => {
    const opened = await store();
    const host = new FakeHost();
    host.add(100, 1, 'agent');
    const golem = new Golem();
    const jobs = new BackgroundJobs(golem.hooks(), { probe: host, pollMs: 60_000 });
    const seen: ModelTurn[] = [];
    const provider: ModelProvider = {
      id: 'echo',
      async *complete(turn: ModelTurn): AsyncIterable<ModelChunk> {
        seen.push(turn);
        await turn.processes?.prompting(100);
        host.add(200 + seen.length, 100, `sh -c pnpm test ${seen.length}`);
        await turn.processes?.ended(100);
        yield "Started. I'll resume when the tests finish.";
      },
    };
    const deps = {
      store: opened,
      provider,
      ids: ids(),
      clock: () => new Date('2026-12-03T10:05:00.000Z'),
      jobs,
    };
    for await (const _event of runChatTurn(deps, {
      botId,
      content: 'run the tests',
      requestId: 'r1',
    })) {
      // drained
    }
    expect(jobs.tracked(botId).map((job) => job.command)).toEqual(['sh -c pnpm test 1']);
    golem.busy = true;
    host.exit(201, 0);
    await jobs.poll();
    expect(jobs.waiting(botId)).toBe(true);
    for await (const _event of runChatTurn(deps, { botId, content: 'and?', requestId: 'r2' })) {
      // drained
    }
    expect(seen[1]?.context).toContain('`sh -c pnpm test 1`: exit code 0');
    expect(jobs.waiting(botId)).toBe(false);
    for await (const _event of runChatTurn(deps, {
      botId,
      content: 'ask',
      requestId: 'r3',
      askedBy: 'Other',
      botChain: ['x'],
    })) {
      // drained
    }
    expect(seen[2]?.processes).toBeUndefined();
    golem.idle();
    expect(golem.wakes).toEqual([]);
    jobs.close();
  });
});
