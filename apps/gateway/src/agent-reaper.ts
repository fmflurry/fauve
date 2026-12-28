import path from 'node:path';
import type { McpServer } from '@fauve/shared';
import { descendants, hostProbe, newJobs, type ProcessProbe } from './background-jobs.js';
import { printable } from './printable.js';
import { defaultJobMaxMs } from './turn-limits.js';

type ReapedJob = {
  readonly rootPid: number;
  readonly pids: Map<number, string>;
  readonly since: number;
};

type Held = { readonly stopAgent: () => void };

export type AgentReaperOptions = {
  readonly probe?: ProcessProbe;
  readonly capMs?: number;
  readonly pollMs?: number;
  readonly graceMs?: number;
  readonly signal?: (pid: number, signal: NodeJS.Signals) => void;
  readonly log?: (line: string) => void;
};

export const defaultReapPollMs = 5_000;
const defaultGraceMs = 5_000;
const listWaitMs = 1_000;

function sendSignal(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(pid, signal);
  } catch {
    // Already gone, or not ours.
  }
}

export function ownServerProcess(servers: readonly McpServer[]): (args: string) => boolean {
  const needles = servers.flatMap((server) =>
    'command' in server
      ? [[path.basename(server.command), ...server.args].join(' ').trim()].filter(
          (needle) => needle.length > 0,
        )
      : [],
  );
  return (args) => needles.some((needle) => args.includes(needle));
}

export class AgentReaper {
  private readonly probe: ProcessProbe;
  private readonly capMs: number;
  private readonly pollMs: number;
  private readonly graceMs: number;
  private readonly signal: (pid: number, signal: NodeJS.Signals) => void;
  private readonly log: (line: string) => void;
  private readonly baselines = new Map<number, ReadonlySet<number>>();
  private readonly jobs = new Map<number, ReapedJob[]>();
  private readonly held = new Map<number, Held>();
  private poller: NodeJS.Timeout | null = null;
  private polling = false;
  private closed = false;

  constructor(options: AgentReaperOptions = {}) {
    this.probe = options.probe ?? hostProbe();
    this.capMs = options.capMs ?? defaultJobMaxMs;
    this.pollMs = options.pollMs ?? defaultReapPollMs;
    this.graceMs = options.graceMs ?? defaultGraceMs;
    this.signal = options.signal ?? sendSignal;
    this.log = options.log ?? (() => undefined);
  }

  recorded(agentPid: number): readonly number[] {
    return (this.jobs.get(agentPid) ?? []).map((job) => job.rootPid);
  }

  holds(agentPid: number): boolean {
    return this.held.has(agentPid);
  }

  async prompting(agentPid: number): Promise<void> {
    if (this.closed) {
      return;
    }
    try {
      this.baselines.set(agentPid, new Set(descendants(await this.probe.list(), agentPid).keys()));
    } catch {
      this.baselines.set(agentPid, new Set());
    }
  }

  async ended(agentPid: number, ignore: (args: string) => boolean = () => false): Promise<void> {
    const baseline = this.baselines.get(agentPid);
    this.baselines.delete(agentPid);
    if (this.closed || baseline === undefined) {
      return;
    }
    try {
      const under = descendants(await this.probe.list(), agentPid);
      const known = new Set(this.recorded(agentPid));
      const found = newJobs(under, baseline, ignore).filter((job) => !known.has(job.rootPid));
      if (found.length === 0) {
        return;
      }
      const since = Date.now();
      const list = this.jobs.get(agentPid) ?? [];
      for (const job of found) {
        const pids = new Map<number, string>();
        for (const pid of job.pids) {
          pids.set(pid, under.get(pid)?.args ?? '');
        }
        list.push({ rootPid: job.rootPid, pids, since });
      }
      this.jobs.set(agentPid, list);
      this.log(`reaper: agent pid=${agentPid} left ${found.length} job(s) running`);
      this.startPolling();
    } catch (error) {
      this.log(`reaper: agent pid=${agentPid} snapshot failed: ${printable(String(error))}`);
    }
  }

  hold(agentPid: number, stopAgent: () => void): boolean {
    if (this.closed || (this.jobs.get(agentPid) ?? []).length === 0) {
      return false;
    }
    this.held.set(agentPid, { stopAgent });
    this.log(`reaper: agent pid=${agentPid} kept while its jobs run`);
    this.startPolling();
    return true;
  }

  async kill(agentPid: number, stopAgent: () => void): Promise<void> {
    const recorded = this.jobs.get(agentPid) ?? [];
    this.jobs.delete(agentPid);
    this.held.delete(agentPid);
    this.baselines.delete(agentPid);
    let stopped = false;
    const stopOnce = (): void => {
      if (!stopped) {
        stopped = true;
        stopAgent();
      }
    };
    const late = setTimeout(stopOnce, listWaitMs);
    late.unref();
    let targets: number[] = [];
    try {
      const rows = await this.probe.list();
      const now = new Map(rows.map((row) => [row.pid, row.args]));
      const pids = new Set(descendants(rows, agentPid).keys());
      for (const job of recorded) {
        for (const [pid, args] of job.pids) {
          if (now.get(pid) === args) {
            pids.add(pid);
          }
        }
      }
      targets = [...pids];
    } catch (error) {
      this.log(`reaper: agent pid=${agentPid} list failed: ${printable(String(error))}`);
    } finally {
      clearTimeout(late);
      for (const pid of targets) {
        this.signal(pid, 'SIGTERM');
      }
      stopOnce();
    }
    if (targets.length > 0) {
      this.log(`reaper: agent pid=${agentPid} stopped with ${targets.length} process(es) under it`);
      this.forceLater(targets);
    }
  }

  close(): void {
    this.closed = true;
    if (this.poller !== null) {
      clearInterval(this.poller);
      this.poller = null;
    }
    this.baselines.clear();
    this.jobs.clear();
    this.held.clear();
  }

  async poll(): Promise<void> {
    if (this.polling || this.closed) {
      return;
    }
    this.polling = true;
    try {
      const watched = [...this.jobs.values()].flatMap((list) =>
        list.flatMap((job) => [...job.pids.keys()]),
      );
      const { running } = await this.probe.alive(watched);
      if (this.closed) {
        return;
      }
      const overdue: [number, string][] = [];
      const now = Date.now();
      for (const [agentPid, list] of [...this.jobs]) {
        const left: ReapedJob[] = [];
        for (const job of list) {
          for (const pid of [...job.pids.keys()]) {
            if (!running.has(pid)) {
              job.pids.delete(pid);
            }
          }
          if (job.pids.size === 0) {
            continue;
          }
          if (now - job.since >= this.capMs) {
            overdue.push(...job.pids);
            this.log(
              `reaper: agent pid=${agentPid} job pid=${job.rootPid} ran past the cap, stopped`,
            );
            continue;
          }
          left.push(job);
        }
        if (left.length === 0) {
          this.jobs.delete(agentPid);
        } else {
          this.jobs.set(agentPid, left);
        }
      }
      if (overdue.length > 0) {
        await this.end(overdue);
      }
      for (const [agentPid, held] of [...this.held]) {
        if (!this.jobs.has(agentPid)) {
          this.held.delete(agentPid);
          this.log(`reaper: agent pid=${agentPid} has no job left, stopped`);
          held.stopAgent();
        }
      }
      if (this.jobs.size === 0 && this.held.size === 0 && this.poller !== null) {
        clearInterval(this.poller);
        this.poller = null;
      }
    } catch (error) {
      this.log(`reaper: check failed: ${printable(String(error))}`);
    } finally {
      this.polling = false;
    }
  }

  private async end(processes: readonly (readonly [number, string])[]): Promise<void> {
    const now = new Map((await this.probe.list()).map((row) => [row.pid, row.args]));
    const targets = processes.filter(([pid, args]) => now.get(pid) === args).map(([pid]) => pid);
    for (const pid of targets) {
      this.signal(pid, 'SIGTERM');
    }
    this.forceLater(targets);
  }

  private forceLater(pids: readonly number[]): void {
    if (pids.length === 0) {
      return;
    }
    const force = setTimeout(() => {
      void this.probe
        .alive([...pids])
        .then(({ running }) => {
          for (const pid of pids) {
            if (running.has(pid)) {
              this.signal(pid, 'SIGKILL');
            }
          }
        })
        .catch(() => undefined);
    }, this.graceMs);
    force.unref();
  }

  private startPolling(): void {
    if (this.poller !== null || this.closed) {
      return;
    }
    this.poller = setInterval(() => {
      void this.poll();
    }, this.pollMs);
    this.poller.unref();
  }
}
