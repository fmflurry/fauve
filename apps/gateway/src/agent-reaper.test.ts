import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { AcpModelProvider } from './acp-provider.js';
import { AgentReaper, ownServerProcess } from './agent-reaper.js';
import {
  hostProbe,
  type ProcessEnd,
  type ProcessProbe,
  type ProcessRow,
} from './background-jobs.js';
import { agentTurnLimits, defaultAgentMaxTurnMs, defaultJobMaxMs } from './turn-limits.js';

class FakeHost implements ProcessProbe {
  rows: ProcessRow[] = [];

  add(pid: number, ppid: number, args: string): void {
    this.rows.push({ pid, ppid, args });
  }

  exit(pid: number): void {
    this.rows = this.rows.filter((row) => row.pid !== pid);
  }

  orphan(pid: number): void {
    this.rows = this.rows.map((row) => (row.pid === pid ? { ...row, ppid: 1 } : row));
  }

  async list(): Promise<readonly ProcessRow[]> {
    return [...this.rows];
  }

  async alive(pids: readonly number[]) {
    const live = new Set(this.rows.map((row) => row.pid));
    return {
      running: new Set(pids.filter((pid) => live.has(pid))),
      ended: new Map<number, ProcessEnd>(),
    };
  }

  async outputFile(): Promise<string | null> {
    return null;
  }

  tail(): string | null {
    return null;
  }
}

function setup(capMs = 60_000) {
  const host = new FakeHost();
  const signals: [number, NodeJS.Signals][] = [];
  const reaper = new AgentReaper({
    probe: host,
    capMs,
    pollMs: 60_000,
    graceMs: 60_000,
    signal: (pid, signal) => signals.push([pid, signal]),
  });
  host.add(100, 1, 'node claude-agent-acp');
  host.add(101, 100, 'node mcp-server-memory');
  return { host, reaper, signals };
}

async function buildTurn({ host, reaper }: ReturnType<typeof setup>): Promise<void> {
  await reaper.prompting(100);
  host.add(200, 100, "/bin/bash -c eval 'pnpm build'");
  host.add(201, 200, 'node vite build');
  await reaper.ended(100, ownServerProcess([]));
}

afterEach(() => {
  vi.useRealTimers();
});

describe('agent reaper', () => {
  it('records only the shells a turn started, not what ran before or its MCP servers', async () => {
    const setupped = setup();
    const { host, reaper } = setupped;
    await reaper.prompting(100);
    host.add(300, 100, 'sh -c npx -y gh-mcp');
    await reaper.ended(
      100,
      ownServerProcess([{ name: 'gh', command: '/usr/bin/npx', args: ['-y', 'gh-mcp'] }]),
    );
    expect(reaper.recorded(100)).toEqual([]);
    expect(reaper.hold(100, vi.fn())).toBe(false);
    await buildTurn(setupped);
    expect(reaper.recorded(100)).toEqual([200]);
    reaper.close();
  });

  it('keeps an agent a turn let go until its jobs end, then stops only the agent', async () => {
    const setupped = setup();
    const { host, reaper, signals } = setupped;
    await buildTurn(setupped);
    const stopAgent = vi.fn();
    expect(reaper.hold(100, stopAgent)).toBe(true);
    host.exit(200);
    await reaper.poll();
    expect(stopAgent).not.toHaveBeenCalled();
    expect(reaper.holds(100)).toBe(true);
    host.exit(201);
    await reaper.poll();
    expect(stopAgent).toHaveBeenCalledTimes(1);
    expect(reaper.holds(100)).toBe(false);
    expect(signals).toEqual([]);
    reaper.close();
  });

  it('ends a job past the cap, then lets its agent go', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const setupped = setup(1_000);
    const { reaper, signals } = setupped;
    await buildTurn(setupped);
    const stopAgent = vi.fn();
    reaper.hold(100, stopAgent);
    vi.setSystemTime(Date.now() + 999);
    await reaper.poll();
    expect(signals).toEqual([]);
    vi.setSystemTime(Date.now() + 1);
    await reaper.poll();
    expect(signals).toEqual([
      [200, 'SIGTERM'],
      [201, 'SIGTERM'],
    ]);
    expect(stopAgent).toHaveBeenCalledTimes(1);
    expect(reaper.recorded(100)).toEqual([]);
    reaper.close();
  });

  it('caps a job that escaped its agent, and never signals a pid given to another process', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const setupped = setup(1_000);
    const { host, reaper, signals } = setupped;
    await buildTurn(setupped);
    host.exit(100);
    host.orphan(200);
    host.exit(201);
    host.add(201, 1, 'postgres');
    vi.setSystemTime(Date.now() + 1_000);
    await reaper.poll();
    expect(signals).toEqual([[200, 'SIGTERM']]);
    reaper.close();
  });

  it("stops the agent with everything under it and the jobs it left, on the owner's stop", async () => {
    const setupped = setup();
    const { host, reaper, signals } = setupped;
    await buildTurn(setupped);
    host.exit(200);
    host.orphan(201);
    const stopAgent = vi.fn();
    reaper.hold(100, stopAgent);
    await reaper.kill(100, stopAgent);
    expect(stopAgent).toHaveBeenCalledTimes(1);
    expect(signals.map(([pid]) => pid).sort()).toEqual([101, 201]);
    expect(signals.every(([, signal]) => signal === 'SIGTERM')).toBe(true);
    expect(reaper.holds(100)).toBe(false);
    expect(reaper.recorded(100)).toEqual([]);
    reaper.close();
  });

  it('stops the agent even when the process list cannot be read', async () => {
    const host = new FakeHost();
    host.list = () => Promise.reject(new Error('ps failed'));
    const reaper = new AgentReaper({ probe: host, signal: () => undefined });
    const stopAgent = vi.fn();
    await reaper.kill(100, stopAgent);
    expect(stopAgent).toHaveBeenCalledTimes(1);
    reaper.close();
  });

  it('stops nothing when closed, and records nothing after', async () => {
    const setupped = setup();
    const { host, reaper, signals } = setupped;
    await buildTurn(setupped);
    const stopAgent = vi.fn();
    reaper.hold(100, stopAgent);
    reaper.close();
    host.exit(200);
    host.exit(201);
    await reaper.poll();
    expect(stopAgent).not.toHaveBeenCalled();
    expect(signals).toEqual([]);
    await buildTurn(setupped);
    expect(reaper.recorded(100)).toEqual([]);
    expect(reaper.hold(100, stopAgent)).toBe(false);
  });

  it('reads the job cap from the environment, 2 h like a turn by default', () => {
    expect(defaultJobMaxMs).toBe(defaultAgentMaxTurnMs);
    expect(agentTurnLimits({}).jobMaxMs).toBe(defaultJobMaxMs);
    expect(agentTurnLimits({ FAUVE_JOB_MAX_MS: '60000' }).jobMaxMs).toBe(60_000);
    expect(() => agentTurnLimits({ FAUVE_JOB_MAX_MS: 'later' })).toThrow('FAUVE_JOB_MAX_MS');
  });
});

const fixture = fileURLToPath(new URL('../fixtures/fake-acp-agent.mjs', import.meta.url));
const scratch = mkdtempSync(path.join(tmpdir(), 'fauve-reaper-acp-'));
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

function provider(
  reaper: AgentReaper | undefined,
  env: Record<string, string> = {},
): AcpModelProvider {
  return new AcpModelProvider({
    command: process.execPath,
    args: [fixture],
    root: path.join(scratch, 'acp'),
    env,
    killGraceMs: 1_000,
    log: () => undefined,
    ...(reaper === undefined ? {} : { reaper }),
  });
}

async function turn(
  agent: AcpModelProvider,
  prompt: string,
  stop?: AbortController,
  workerPane?: import('./tmux-worker.js').WorkerPane,
): Promise<{ text: string; agentPid: number; jobPid: number }> {
  let text = '';
  const pids = (): { agentPid: number; jobPid: number } => ({
    agentPid: Number(/pid=(\d+)/.exec(text)?.[1]),
    jobPid: Number(/job=(\d+)/.exec(text)?.[1]),
  });
  try {
    for await (const chunk of agent.complete({
      botName: 'Builder',
      workerPane,
      botId: 'bot-builder',
      messages: [{ role: 'user', content: prompt }],
      ...(stop === undefined ? {} : { signal: stop.signal }),
    })) {
      if (typeof chunk === 'string') {
        text += chunk;
        if (stop !== undefined && /job=\d+/.test(text)) {
          stop.abort();
        }
      }
    }
  } catch (error) {
    if (stop?.signal.aborted !== true) {
      throw error;
    }
  }
  return { text, ...pids() };
}

describe.skipIf(process.platform === 'win32')('agent reaper: a real ACP agent', () => {
  const killed: number[] = [];
  afterAll(() => {
    for (const pid of killed) {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // Already over.
      }
    }
  });

  it.for([true, false])(
    'tracks the ACP child inside tmux, including detached jobs (stop=%s)',
    async (cancel, context) => {
      const { hostTmuxProbe, TmuxSessions } = await import('./tmux-sessions.js');
      const probe = hostTmuxProbe('tmux', 'fauve-reaper-' + crypto.randomUUID());
      if (!(await probe.available())) return context.skip();
      const tmux = new TmuxSessions({ taskPanes: true, probe, turnId: () => crypto.randomUUID() });
      const stop = new AbortController();
      const pane = tmux.worker('bot-builder', stop.signal, 'Claude')!;
      const reaper = new AgentReaper({ probe: hostProbe(), pollMs: 50, graceMs: 500 });
      try {
        const agent = provider(reaper, { FAKE_ACP_KEEP_JOBS: '1' });
        const { agentPid, jobPid } = await turn(
          agent,
          cancel ? 'DETACHED=30000 HANG' : 'DETACHED=1500',
          cancel ? stop : undefined,
          pane,
        );
        pane.release();
        expect(jobPid).toBeGreaterThan(0);
        killed.push(agentPid, jobPid);
        expect(pane.agentPid()).toBe(agentPid);
        if (!cancel) expect(reaper.holds(agentPid)).toBe(true);
        await until(() => !alive(agentPid));
        await until(() => !alive(jobPid));
      } finally {
        tmux.close();
        reaper.close();
      }
    },
    20000,
  );

  it('used to lose the detached job at turn end without the reaper', async () => {
    const { agentPid, jobPid } = await turn(provider(undefined), 'DETACHED=30000');
    killed.push(agentPid, jobPid);
    await until(() => !alive(agentPid));
    await until(() => !alive(jobPid));
  }, 20_000);

  it('keeps the detached job alive after the turn ends, then lets the agent go once it ended', async () => {
    const reaper = new AgentReaper({ probe: hostProbe(), pollMs: 50 });
    const { agentPid, jobPid } = await turn(provider(reaper), 'DETACHED=1500');
    killed.push(agentPid, jobPid);
    expect(reaper.recorded(agentPid)).toEqual([jobPid]);
    expect(reaper.holds(agentPid)).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(alive(jobPid)).toBe(true);
    expect(alive(agentPid)).toBe(true);
    await until(() => !alive(jobPid));
    await until(() => !alive(agentPid));
    reaper.close();
  }, 20_000);

  it('ends a detached job that runs past the cap, and its agent with it', async () => {
    const reaper = new AgentReaper({ probe: hostProbe(), pollMs: 50, capMs: 300, graceMs: 500 });
    const { agentPid, jobPid } = await turn(provider(reaper), 'DETACHED=30000');
    killed.push(agentPid, jobPid);
    expect(alive(jobPid)).toBe(true);
    await until(() => !alive(jobPid));
    await until(() => !alive(agentPid));
    reaper.close();
  }, 20_000);

  it("kills the detached job on the owner's stop, even one the agent would leave running", async () => {
    const reaper = new AgentReaper({ probe: hostProbe(), pollMs: 50, graceMs: 500 });
    const stop = new AbortController();
    const agent = provider(reaper, { FAKE_ACP_KEEP_JOBS: '1' });
    const { agentPid, jobPid } = await turn(agent, 'DETACHED=30000 HANG', stop);
    killed.push(agentPid, jobPid);
    expect(jobPid).toBeGreaterThan(0);
    await until(() => !alive(agentPid));
    await until(() => !alive(jobPid));
    reaper.close();
  }, 20_000);
});
