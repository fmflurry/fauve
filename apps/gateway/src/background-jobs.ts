import { execFile } from 'node:child_process';
import {
  closeSync,
  fstatSync,
  openSync,
  readSync,
  readlinkSync,
  readFileSync,
  statSync,
} from 'node:fs';
import { isAbsolute } from 'node:path';
import { printable } from './printable.js';
import { defaultJobWatchMs } from './turn-limits.js';

export type ProcessRow = { readonly pid: number; readonly ppid: number; readonly args: string };

export type ProcessEnd = { readonly code: number | null; readonly signal: number | null };

export type ProcessProbe = {
  list(): Promise<readonly ProcessRow[]>;
  alive(pids: readonly number[]): Promise<{
    readonly running: ReadonlySet<number>;
    readonly ended: ReadonlyMap<number, ProcessEnd>;
  }>;
  outputFile(pid: number): Promise<string | null>;
  tail(file: string, bytes: number): string | null;
};

export type TrackedJob = {
  readonly agentPid: number;
  readonly rootPid: number;
  readonly command: string;
  readonly pids: ReadonlySet<number>;
  readonly outputFile: string | null;
  readonly startedAt: number;
  endedAt: number | null;
  end: ProcessEnd | null;
  done: boolean;
};

export type ActivityJob = {
  readonly botId: string;
  readonly job: TrackedJob;
};

const endedJobKeptMs = 10 * 60_000;

export type JobReport = {
  readonly command: string;
  readonly exitCode: number | null;
  readonly signal: number | null;
  readonly finished: boolean;
  readonly outputTail: string | null;
};

export type WakeReason = 'jobs-ended' | 'promise' | 'watch-limit';

export type Wake = {
  readonly reason: WakeReason;
  readonly jobs: readonly JobReport[];
  readonly lastWords: string;
  readonly routine: string | null;
};

export type TurnKind = 'chat' | 'routine' | 'wake';

export type AgentProcesses = {
  prompting(pid: number): Promise<void>;
  ended(pid: number): Promise<void>;
  hold(pid: number, stop: () => void): boolean;
};

export type TurnWatch = AgentProcesses & {
  finish(reply: string | null): void;
};

export type BackgroundJobsOptions = {
  readonly probe?: ProcessProbe;
  readonly pollMs?: number;
  readonly safetyNetMs?: number;
  readonly maxWakes?: number;
  readonly watchMaxMs?: number;
  readonly log?: (line: string) => void;
};

export type BackgroundJobsHooks = {
  readonly busy: (botId: string) => boolean;
  readonly onIdle: (listener: (botId: string) => void) => () => void;
  readonly wake: (botId: string, wake: Wake) => Promise<void>;
};

export const defaultJobPollMs = 5_000;
export const defaultSafetyNetMs = 2 * 60_000;
export const defaultMaxWakes = 3;
const maxCommandLength = 300;
const maxJobsPerWake = 8;
const tailBytes = 4_000;
const tailLines = 15;
const tailMaxLength = 1_500;
const lastWordsLength = 400;

const promiseWords = [
  /\bje (?:te |vous )?(?:reviens|reprends|relance|repasse|reviendrai|reprendrai|continue(?:rai)?)\b/iu,
  /\bj['’]y reviens\b/iu,
  /\b(?:dès|des|quand|lorsque|une fois)(?: que)? (?:les |le |la |l['’])?(?:tests?|build|ci|checks?|jobs?|compilation|install(?:ation)?|lint|déploiement|pipeline)\b/iu,
  /\b(?:i['’]ll|i will|i['’]m going to|will) (?:resume|get back|report back|check back|come back|continue|follow up|pick (?:this|it) (?:back )?up)\b/iu,
  /\b(?:when|once|as soon as|after) (?:the )?(?:tests?|build|ci|checks?|jobs?|compil(?:e|ation)|install|lint|deploy(?:ment)?|pipeline)s? (?:finish|finishes|complete|completes|are done|is done|pass|passes|end|ends|land|lands)\b/iu,
];

export function endsOnPromise(reply: string): boolean {
  const end = reply.trim().slice(-lastWordsLength);
  return promiseWords.some((pattern) => pattern.test(end));
}

const shells = new Set(['sh', 'bash', 'zsh', 'dash', 'fish', 'ksh']);

export function shownCommand(args: string): string {
  const evaluated = /\beval '((?:[^']|'\\'')*)'/u.exec(args);
  const text = evaluated?.[1]?.replace(/'\\''/g, "'") ?? args;
  const line = printable(text);
  return line.length > maxCommandLength ? `${line.slice(0, maxCommandLength)}…` : line;
}

function isShell(args: string): boolean {
  const first = args.trim().split(/\s+/)[0] ?? '';
  const name = first.split('/').pop()?.replace(/^-/, '') ?? '';
  return shells.has(name);
}

export function descendants(rows: readonly ProcessRow[], root: number): Map<number, ProcessRow> {
  const children = new Map<number, ProcessRow[]>();
  for (const row of rows) {
    const list = children.get(row.ppid) ?? [];
    list.push(row);
    children.set(row.ppid, list);
  }
  const found = new Map<number, ProcessRow>();
  const pending = [root];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    for (const child of children.get(next) ?? []) {
      if (child.pid !== root && !found.has(child.pid)) {
        found.set(child.pid, child);
        pending.push(child.pid);
      }
    }
  }
  return found;
}

export function newJobs(
  under: ReadonlyMap<number, ProcessRow>,
  before: ReadonlySet<number>,
  ignore: (args: string) => boolean = () => false,
): { readonly rootPid: number; readonly args: string; readonly pids: Set<number> }[] {
  const fresh = new Map([...under].filter(([pid]) => !before.has(pid)));
  const isRoot = (row: ProcessRow): boolean => {
    if (!isShell(row.args) || ignore(row.args)) {
      return false;
    }
    for (let parent = under.get(row.ppid); parent !== undefined; parent = under.get(parent.ppid)) {
      if (ignore(parent.args) || (fresh.has(parent.pid) && isShell(parent.args))) {
        return false;
      }
    }
    return true;
  };
  const jobs: { rootPid: number; args: string; pids: Set<number> }[] = [];
  for (const row of fresh.values()) {
    if (!isRoot(row)) {
      continue;
    }
    const pids = new Set([row.pid]);
    const pending = [row.pid];
    for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
      for (const child of fresh.values()) {
        if (child.ppid === next && !pids.has(child.pid)) {
          pids.add(child.pid);
          pending.push(child.pid);
        }
      }
    }
    jobs.push({ rootPid: row.pid, args: row.args, pids });
  }
  return jobs;
}

export function hostProbe(): ProcessProbe {
  const run = (command: string, args: readonly string[]): Promise<string> =>
    new Promise((resolve) => {
      execFile(
        command,
        [...args],
        { timeout: 5_000, maxBuffer: 16 * 1024 * 1024 },
        (_error, stdout) => resolve(typeof stdout === 'string' ? stdout : ''),
      );
    });
  return {
    async list() {
      const rows: ProcessRow[] = [];
      for (const line of (await run('ps', ['-A', '-o', 'pid=,ppid=,stat=,args='])).split('\n')) {
        const match = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line);
        if (match !== null && !match[3]?.startsWith('Z')) {
          rows.push({ pid: Number(match[1]), ppid: Number(match[2]), args: match[4] ?? '' });
        }
      }
      return rows;
    },
    async alive(pids) {
      const running = new Set<number>();
      const ended = new Map<number, ProcessEnd>();
      if (pids.length === 0) {
        return { running, ended };
      }
      for (const line of (await run('ps', ['-o', 'pid=,stat=', '-p', pids.join(',')])).split(
        '\n',
      )) {
        const match = /^\s*(\d+)\s+(\S+)/.exec(line);
        if (match === null) {
          continue;
        }
        const pid = Number(match[1]);
        if (match[2]?.startsWith('Z')) {
          const end = zombieEnd(pid);
          if (end !== null) {
            ended.set(pid, end);
          }
        } else {
          running.add(pid);
        }
      }
      return { running, ended };
    },
    async outputFile(pid) {
      const file = process.platform === 'linux' ? procOutput(pid) : await lsofOutput(pid);
      return file !== null && isAbsolute(file) ? file : null;
    },
    tail: tailOf,
  };
}

function procOutput(pid: number): string | null {
  try {
    return readlinkSync(`/proc/${pid}/fd/1`);
  } catch {
    return null;
  }
}

function lsofOutput(pid: number): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      'lsof',
      ['-a', '-p', String(pid), '-d', '1', '-Fn'],
      { timeout: 5_000 },
      (_error, stdout) => {
        const line = (typeof stdout === 'string' ? stdout : '')
          .split('\n')
          .find((entry) => entry.startsWith('n'));
        resolve(line === undefined ? null : line.slice(1));
      },
    );
  });
}

function zombieEnd(pid: number): ProcessEnd | null {
  if (process.platform !== 'linux') {
    return null;
  }
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    const status = Number(fields[52 - 3]);
    if (!Number.isInteger(status)) {
      return null;
    }
    const signal = status & 0x7f;
    return signal === 0 ? { code: (status >> 8) & 0xff, signal: null } : { code: null, signal };
  } catch {
    return null;
  }
}

export function tailOf(file: string, bytes: number): string | null {
  let fd: number | null = null;
  try {
    fd = openSync(file, 'r');
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size === 0) {
      return null;
    }
    const length = Math.min(bytes, stat.size);
    const buffer = Buffer.alloc(length);
    readSync(fd, buffer, 0, length, stat.size - length);
    const text = buffer.toString('utf8');
    const newline = text.indexOf('\n');
    return cleanTail(length < stat.size && newline >= 0 ? text.slice(newline + 1) : text);
  } catch {
    return null;
  } finally {
    if (fd !== null) {
      closeSync(fd);
    }
  }
}

export function cleanTail(text: string): string | null {
  const escape = String.fromCharCode(27);
  const lines = text
    .split(escape)
    .map((part, index) => (index === 0 ? part : part.replace(/^\[[0-9;?]*[ -/]*[@-~]/, '')))
    .join('')
    .split(/\r?\n/)
    .map((line) => printable(line.split('\r').pop() ?? line).replace(/```/g, "'''"))
    .filter((line) => line.length > 0);
  const kept = lines.slice(-tailLines).join('\n');
  const cut = kept.length > tailMaxLength ? kept.slice(-tailMaxLength) : kept;
  return cut.length === 0 ? null : cut;
}

type GolemJobs = {
  jobs: TrackedJob[];
  routine: string | null;
  lastWords: string;
  since: number;
  overdue: boolean;
};

type Hold = { readonly pids: ReadonlySet<number>; readonly stop: () => void };

export class BackgroundJobs {
  private readonly probe: ProcessProbe;
  private readonly pollMs: number;
  private readonly safetyNetMs: number;
  private readonly maxWakes: number;
  private readonly watchMaxMs: number;
  private readonly log: (line: string) => void;
  private readonly golems = new Map<string, GolemJobs>();
  private readonly pending = new Map<string, Wake>();
  private readonly nets = new Map<string, { timer: NodeJS.Timeout; wake: Wake }>();
  private readonly wakes = new Map<string, number>();
  private readonly running = new Set<string>();
  private readonly holds = new Map<number, Hold>();
  private poller: NodeJS.Timeout | null = null;
  private recent: ActivityJob[] = [];
  private readonly listeners = new Set<() => void>();
  private polling = false;
  private closed = false;
  private readonly leaveIdle: () => void;

  constructor(
    private readonly hooks: BackgroundJobsHooks,
    options: BackgroundJobsOptions = {},
  ) {
    this.probe = options.probe ?? hostProbe();
    this.pollMs = options.pollMs ?? defaultJobPollMs;
    this.safetyNetMs = options.safetyNetMs ?? defaultSafetyNetMs;
    this.maxWakes = options.maxWakes ?? defaultMaxWakes;
    this.watchMaxMs = options.watchMaxMs ?? defaultJobWatchMs;
    this.log = options.log ?? (() => undefined);
    this.leaveIdle = hooks.onIdle((botId) => this.idle(botId));
  }

  tracked(botId: string): readonly TrackedJob[] {
    return this.golems.get(botId)?.jobs ?? [];
  }

  hasWork(): boolean {
    return (
      this.running.size > 0 ||
      this.holds.size > 0 ||
      this.pending.size > 0 ||
      this.nets.size > 0 ||
      this.runningCounts().size > 0
    );
  }

  runningCounts(): Map<string, number> {
    const counts = new Map<string, number>();
    for (const [botId, golem] of this.golems) {
      const running = golem.jobs.filter((job) => !job.done).length;
      if (running > 0) {
        counts.set(botId, running);
      }
    }
    return counts;
  }

  activity(): readonly ActivityJob[] {
    const now = Date.now();
    this.recent = this.recent.filter(
      ({ job }) => job.endedAt !== null && now - job.endedAt < endedJobKeptMs,
    );
    const running = [...this.golems].flatMap(([botId, golem]) =>
      golem.jobs.filter((job) => !job.done).map((job) => ({ botId, job })),
    );
    return [...running, ...this.recent];
  }

  output(job: TrackedJob): { readonly tail: string | null; readonly changedAt: number | null } {
    if (job.outputFile === null) {
      return { tail: null, changedAt: null };
    }
    let changedAt: number | null;
    try {
      changedAt = statSync(job.outputFile).mtimeMs;
    } catch {
      changedAt = null;
    }
    return { tail: this.probe.tail(job.outputFile, tailBytes), changedAt };
  }

  outputChangedAt(job: TrackedJob): number | null {
    if (job.outputFile === null) {
      return null;
    }
    try {
      return statSync(job.outputFile).mtimeMs;
    } catch {
      return null;
    }
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  waiting(botId: string): boolean {
    return this.pending.has(botId) || this.nets.has(botId);
  }

  ownerTurn(botId: string): string {
    this.wakes.delete(botId);
    const net = this.nets.get(botId);
    if (net !== undefined) {
      clearTimeout(net.timer);
      this.nets.delete(botId);
    }
    const wake = this.pending.get(botId) ?? null;
    this.pending.delete(botId);
    if (wake === null) {
      return '';
    }
    this.log(`jobs: bot=${botId} resume folded into the owner's message`);
    return foldedNote(wake);
  }

  turn(
    botId: string,
    kind: TurnKind,
    options: { readonly routine?: string | null; readonly ignore?: (args: string) => boolean } = {},
  ): TurnWatch {
    const before = new Map<number, Set<number>>();
    const found: TrackedJob[] = [];
    const seen = new Set<number>();
    let finished = false;
    return {
      prompting: async (pid) => {
        if (this.closed) {
          return;
        }
        try {
          before.set(pid, new Set(descendants(await this.probe.list(), pid).keys()));
        } catch {
          before.set(pid, new Set());
        }
      },
      ended: async (pid) => {
        const baseline = before.get(pid);
        if (this.closed || baseline === undefined) {
          return;
        }
        try {
          const under = descendants(await this.probe.list(), pid);
          for (const job of newJobs(under, baseline, options.ignore)) {
            if (seen.has(job.rootPid)) {
              continue;
            }
            seen.add(job.rootPid);
            found.push({
              agentPid: pid,
              rootPid: job.rootPid,
              command: shownCommand(job.args),
              pids: job.pids,
              outputFile: await this.outputOf(job.rootPid, job.pids, under),
              startedAt: Date.now(),
              endedAt: null,
              end: null,
              done: false,
            });
          }
        } catch (error) {
          this.log(`jobs: bot=${botId} snapshot failed: ${printable(String(error))}`);
        }
      },
      hold: (pid, stop) => this.hold(pid, stop),
      finish: (reply) => {
        if (this.closed || finished) {
          return;
        }
        finished = true;
        const words = (reply ?? '').trim().slice(-lastWordsLength);
        if (found.length > 0) {
          this.track(botId, found, kind === 'routine' ? (options.routine ?? null) : null, words);
          return;
        }
        if (
          kind !== 'wake' &&
          reply !== null &&
          !this.golems.has(botId) &&
          !this.pending.has(botId) &&
          endsOnPromise(reply)
        ) {
          this.arm(botId, {
            reason: 'promise',
            jobs: [],
            lastWords: words,
            routine: kind === 'routine' ? (options.routine ?? null) : null,
          });
        }
      },
    };
  }

  close(): void {
    this.closed = true;
    this.leaveIdle();
    if (this.poller !== null) {
      clearInterval(this.poller);
      this.poller = null;
    }
    for (const net of this.nets.values()) {
      clearTimeout(net.timer);
    }
    this.nets.clear();
    this.pending.clear();
    this.golems.clear();
    this.holds.clear();
    this.listeners.clear();
  }

  private async outputOf(
    rootPid: number,
    pids: ReadonlySet<number>,
    under: ReadonlyMap<number, ProcessRow>,
  ): Promise<string | null> {
    const order = [rootPid, ...[...pids].filter((pid) => pid !== rootPid)];
    for (const pid of order.slice(0, 3)) {
      if (!under.has(pid)) {
        continue;
      }
      const file = await this.probe.outputFile(pid);
      if (file !== null && !file.startsWith('/dev/')) {
        return file;
      }
    }
    return null;
  }

  private track(botId: string, jobs: TrackedJob[], routine: string | null, words: string): void {
    const golem = this.golems.get(botId);
    if (golem === undefined || golem.overdue) {
      this.golems.set(botId, {
        jobs: [...(golem?.jobs.filter((job) => !job.done) ?? []), ...jobs],
        routine,
        lastWords: words,
        since: Date.now(),
        overdue: false,
      });
    } else {
      golem.jobs.push(...jobs);
      golem.lastWords = words;
      golem.routine ??= routine;
    }
    const net = this.nets.get(botId);
    if (net !== undefined) {
      clearTimeout(net.timer);
      this.nets.delete(botId);
    }
    this.log(
      `jobs: bot=${botId} watching ${jobs.length} job(s): ${jobs.map((job) => job.command).join(' | ')}`,
    );
    this.startPolling();
    this.tell();
  }

  private tell(): void {
    for (const listener of [...this.listeners]) {
      try {
        listener();
      } catch {
        // A listener's failure never reaches the watch.
      }
    }
  }

  private hold(pid: number, stop: () => void): boolean {
    if (this.closed) {
      return false;
    }
    const own = [...this.golems.values()].flatMap((golem) =>
      golem.jobs.filter((job) => !job.done && job.agentPid === pid),
    );
    if (own.length === 0) {
      return false;
    }
    this.holds.set(pid, { pids: new Set(own.flatMap((job) => [...job.pids])), stop });
    this.log(`jobs: agent pid=${pid} kept until its ${own.length} job(s) end`);
    this.startPolling();
    return true;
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

  async poll(): Promise<void> {
    if (this.polling || this.closed) {
      return;
    }
    this.polling = true;
    try {
      const watched = new Set<number>();
      for (const golem of this.golems.values()) {
        for (const job of golem.jobs) {
          if (!job.done) {
            for (const pid of job.pids) {
              watched.add(pid);
            }
          }
        }
      }
      for (const hold of this.holds.values()) {
        for (const pid of hold.pids) {
          watched.add(pid);
        }
      }
      const { running, ended } = await this.probe.alive([...watched]);
      if (this.closed) {
        return;
      }
      let changed = false;
      for (const [botId, golem] of this.golems) {
        for (const job of golem.jobs) {
          if (job.done) {
            continue;
          }
          const rootEnd = ended.get(job.rootPid);
          if (rootEnd !== undefined) {
            job.end = rootEnd;
          }
          if (![...job.pids].some((pid) => running.has(pid))) {
            job.done = true;
            job.endedAt = Date.now();
            this.recent.push({ botId, job });
            changed = true;
          }
        }
      }
      for (const [agentPid, hold] of [...this.holds]) {
        if (![...hold.pids].some((pid) => running.has(pid))) {
          this.holds.delete(agentPid);
          this.log(`jobs: agent pid=${agentPid} has no job left, stopped`);
          hold.stop();
        }
      }
      for (const [botId, golem] of [...this.golems]) {
        const left = golem.jobs.filter((job) => !job.done);
        if (left.length === 0) {
          this.golems.delete(botId);
          if (!golem.overdue) {
            this.queue(botId, {
              reason: 'jobs-ended',
              jobs: golem.jobs.map((job) => this.report(job)),
              lastWords: golem.lastWords,
              routine: golem.routine,
            });
          }
        } else if (!golem.overdue && Date.now() - golem.since >= this.watchMaxMs) {
          golem.overdue = true;
          this.queue(botId, {
            reason: 'watch-limit',
            jobs: golem.jobs.map((job) => this.report(job)),
            lastWords: golem.lastWords,
            routine: golem.routine,
          });
        }
      }
      for (const [botId, golem] of [...this.golems]) {
        if (golem.overdue && golem.jobs.every((job) => job.done)) {
          this.golems.delete(botId);
        }
      }
      if (changed) {
        this.tell();
      }
      if (this.golems.size === 0 && this.holds.size === 0 && this.poller !== null) {
        clearInterval(this.poller);
        this.poller = null;
      }
    } catch (error) {
      this.log(`jobs: check failed: ${printable(String(error))}`);
    } finally {
      this.polling = false;
    }
  }

  private report(job: TrackedJob): JobReport {
    return {
      command: job.command,
      exitCode: job.end?.code ?? null,
      signal: job.end?.signal ?? null,
      finished: job.done,
      outputTail: job.outputFile === null ? null : this.probe.tail(job.outputFile, tailBytes),
    };
  }

  private arm(botId: string, wake: Wake): void {
    const timer = setTimeout(() => {
      this.nets.delete(botId);
      if (!this.golems.has(botId)) {
        this.queue(botId, wake);
      }
    }, this.safetyNetMs);
    timer.unref();
    this.nets.set(botId, { timer, wake });
    this.log(
      `jobs: bot=${botId} promised to come back with nothing running; one check in ${Math.round(this.safetyNetMs / 1000)} s`,
    );
  }

  private queue(botId: string, wake: Wake): void {
    if (this.closed) {
      return;
    }
    const count = this.wakes.get(botId) ?? 0;
    if (count >= this.maxWakes) {
      this.log(
        `jobs: bot=${botId} resume skipped: ${count} resume turns in a row, waiting for the owner`,
      );
      return;
    }
    this.pending.set(botId, wake);
    this.idle(botId);
  }

  private idle(botId: string): void {
    const wake = this.pending.get(botId);
    if (wake === undefined || this.closed || this.running.has(botId) || this.hooks.busy(botId)) {
      return;
    }
    this.pending.delete(botId);
    this.running.add(botId);
    this.wakes.set(botId, (this.wakes.get(botId) ?? 0) + 1);
    this.log(`jobs: bot=${botId} resume turn (${wake.reason})`);
    void this.hooks
      .wake(botId, wake)
      .catch((error: unknown) => {
        this.log(`jobs: bot=${botId} resume failed: ${printable(String(error))}`);
      })
      .finally(() => {
        this.running.delete(botId);
        this.idle(botId);
      });
  }
}

function jobLines(jobs: readonly JobReport[]): string {
  const shown = jobs.slice(0, maxJobsPerWake);
  const lines = shown.map((job) => {
    const status = !job.finished
      ? 'still running'
      : job.exitCode !== null
        ? `exit code ${job.exitCode}`
        : job.signal !== null
          ? `ended by signal ${job.signal}`
          : 'ended, exit code not seen by the gateway (check its output)';
    const tail =
      job.outputTail === null
        ? ''
        : `\n  Last output:\n  \`\`\`\n${job.outputTail
            .split('\n')
            .map((line) => `  ${line}`)
            .join('\n')}\n  \`\`\``;
    return `- \`${job.command.replace(/`/g, "'")}\`: ${status}${tail}`;
  });
  const more = jobs.length - shown.length;
  return [...lines, ...(more > 0 ? [`- and ${more} more`] : [])].join('\n');
}

export function wakePrompt(wake: Wake): string {
  const head =
    wake.reason === 'jobs-ended'
      ? 'Gateway note, not a message from the owner: the background work your last turn left running has ended.'
      : wake.reason === 'watch-limit'
        ? 'Gateway note, not a message from the owner: the background work your last turn left running is still running after a long time. The gateway stops watching it now and never stopped it.'
        : 'Gateway note, not a message from the owner: your last turn said you would come back, and nothing it started is still running.';
  const said =
    wake.lastWords.length === 0
      ? ''
      : `Your last turn ended with:\n> ${printable(wake.lastWords).slice(-lastWordsLength)}`;
  const routine =
    wake.routine === null ? '' : `It was a run of your routine "${printable(wake.routine)}".`;
  return [
    head,
    wake.jobs.length === 0 ? '' : jobLines(wake.jobs),
    routine,
    said,
    'Carry on with what you said you would do once it finished. Do not start the same work again unless it failed. If nothing needs the owner, reply with exactly NO_REPLY.',
  ]
    .filter((part) => part.length > 0)
    .join('\n\n');
}

function foldedNote(wake: Wake): string {
  const head =
    wake.reason === 'promise'
      ? 'Gateway note: your previous turn said you would come back; nothing it started is still running.'
      : 'Gateway note: the background work your previous turn left running has ended:';
  return [
    head,
    wake.jobs.length === 0 ? '' : jobLines(wake.jobs),
    'Take it into account when you answer the message below.',
  ]
    .filter((part) => part.length > 0)
    .join('\n');
}
