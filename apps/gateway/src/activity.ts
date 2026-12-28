import {
  activityActive,
  activityItemsMax,
  activityLineMax,
  activityLive,
  activityStateOf,
  type ActivityChanged,
  type ActivityItem,
  type ActivityList,
  type ActivityState,
  type TmuxInputPart,
} from '@fauve/shared';
import type { BackgroundJobs, TrackedJob } from './background-jobs.js';
import type { CloudSessions } from './cloud-sessions.js';
import type { GolemQueue, QueuedView } from './golem-queue.js';
import { prEventLabel, type PrWatcher } from './pr-watch.js';
import { printable } from './printable.js';
import type { TmuxRecord, TmuxSessions } from './tmux-sessions.js';

export type ActivitySources = {
  readonly turns?: import('./bot-turns.js').BotTurns;
  readonly provider?: (botId: string) => string;
  readonly jobs: BackgroundJobs | null;
  readonly queue: GolemQueue;
  readonly watcher: PrWatcher | null;
  readonly tmux: TmuxSessions | null;
  readonly cloud?: CloudSessions | null;
  readonly busy: (botId: string) => boolean;
  readonly golemOf: (ref: string) => string | null;
  readonly golemName: (botId: string) => string | null;
  readonly prGolem?: string | null;
  readonly clock?: () => number;
  readonly settleMs?: number;
  readonly tickMs?: number;
};

const queueWords: Record<QueuedView['kind'], string> = {
  routine: 'Routine',
  watch: 'PR watcher',
  handoff: 'Handoff',
};

export class ActivityHub {
  private readonly clock: () => number;
  private readonly listeners = new Set<(counts: ActivityChanged) => void>();
  private readonly leave: (() => void)[] = [];
  private timer: NodeJS.Timeout | null = null;
  private ticker: NodeJS.Timeout | null = null;
  private closed = false;
  private told = '';

  constructor(private readonly sources: ActivitySources) {
    this.clock = sources.clock ?? Date.now;
    const changed = (): void => this.changed();
    if (sources.jobs !== null) {
      this.leave.push(sources.jobs.onChange(changed));
    }
    this.leave.push(sources.queue.onChange(changed));
    if (sources.watcher !== null) {
      this.leave.push(sources.watcher.onChange(changed));
    }
    if (sources.tmux !== null) {
      this.leave.push(sources.tmux.onChange(changed));
    }
    if (sources.cloud) {
      this.leave.push(sources.cloud.onChange(changed));
    }
    if (sources.turns) this.leave.push(sources.turns.onTurns(changed));
    this.told = this.fingerprint();
  }

  async list(): Promise<ActivityList> {
    const tmux = this.sources.tmux;
    const hasTmux = tmux !== null && (await tmux.available());
    if (tmux !== null && hasTmux) {
      await tmux.refresh();
      await tmux.readLastLines();
    }
    this.sources.cloud?.refreshStatus();
    const now = this.clock();
    return { items: this.items(now), at: new Date(now).toISOString(), tmux: hasTmux };
  }

  items(now: number = this.clock()): ActivityItem[] {
    const items = [
      ...this.agentItems(),
      ...this.tmuxItems(now),
      ...(this.sources.cloud?.items(now) ?? []),
      ...this.jobItems(now),
      ...this.queueItems(),
      ...this.prItems(),
    ];
    const rank = (state: ActivityState): number =>
      activityLive(state) ? 0 : state === 'waiting' || state === 'unknown' ? 1 : 2;
    return items
      .sort(
        (a, b) =>
          rank(a.state) - rank(b.state) ||
          Date.parse(b.endedAt ?? b.startedAt) - Date.parse(a.endedAt ?? a.startedAt),
      )
      .slice(0, activityItemsMax);
  }

  counts(now: number = this.clock()): ActivityChanged {
    const golems = new Map<string, number>();
    let other = 0;
    const add = (botId: string | null): void => {
      if (botId === null) {
        other += 1;
      } else {
        golems.set(botId, (golems.get(botId) ?? 0) + 1);
      }
    };
    for (const item of this.agentItems()) add(item.botId);
    const launchers = this.sources.cloud?.tmuxKeys() ?? new Set<string>();
    for (const record of this.sources.tmux?.list() ?? []) {
      if (!record.turnId && !launchers.has(record.key) && activityActive(tmuxState(record, now))) {
        add(record.botId);
      }
    }
    for (const item of this.sources.cloud?.items() ?? []) {
      if (activityActive(item.state)) {
        add(item.botId);
      }
    }
    for (const { botId, job } of this.sources.jobs?.activity() ?? []) {
      if (activityActive(this.jobState(job, now))) {
        add(botId);
      }
    }
    for (const entry of this.sources.queue.snapshot()) {
      if (entry.running !== null) {
        add(entry.botId);
      }
    }
    return {
      type: 'activity.changed',
      golems: [...golems].map(([botId, running]) => ({ botId, running })),
      other,
    };
  }

  onChange(listener: (counts: ActivityChanged) => void): () => void {
    this.listeners.add(listener);
    this.tick();
    return () => {
      this.listeners.delete(listener);
      this.tick();
    };
  }

  async send(
    id: string,
    parts: readonly TmuxInputPart[],
  ): Promise<'sent' | 'unknown' | 'not-steerable' | 'failed'> {
    const tmux = this.sources.tmux;
    if (tmux === null || !id.startsWith('tmux:')) {
      return 'unknown';
    }
    const sent = await tmux.send(id.slice('tmux:'.length), parts);
    if (sent === 'sent') {
      this.changed();
    }
    return sent;
  }

  capture(key: string): Promise<{ readonly text: string; readonly truncated: boolean } | null> {
    return this.sources.tmux?.capture(key) ?? Promise.resolve(null);
  }

  watch(): () => void {
    return this.sources.tmux?.watch() ?? (() => undefined);
  }

  close(): void {
    for (const leave of this.leave) {
      leave();
    }
    this.leave.length = 0;
    this.closed = true;
    this.listeners.clear();
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.tick();
  }

  private tick(): void {
    const wanted = this.listeners.size > 0 && !this.closed;
    if (!wanted) {
      if (this.ticker !== null) {
        clearInterval(this.ticker);
        this.ticker = null;
      }
      return;
    }
    if (this.ticker !== null) {
      return;
    }
    this.ticker = setInterval(() => {
      const tmux = this.sources.tmux;
      const liveTmux = (tmux?.list() ?? []).some((record) => record.endedAt === null);
      const liveJob = (this.sources.jobs?.activity() ?? []).some(({ job }) => !job.done);
      if (tmux !== null && liveTmux) {
        void tmux.refresh().then(() => this.changed());
      } else if (liveJob) {
        this.changed();
      }
    }, this.sources.tickMs ?? 5_000);
    this.ticker.unref();
  }

  private jobState(job: TrackedJob, now: number): ActivityState {
    return activityStateOf({
      startedAt: job.startedAt,
      lastOutputAt: this.sources.jobs?.outputChangedAt(job) ?? null,
      endedAt: job.done ? (job.endedAt ?? now) : null,
      now,
    });
  }

  private changed(): void {
    if (this.timer !== null) {
      return;
    }
    this.timer = setTimeout(() => {
      this.timer = null;
      const print = this.fingerprint();
      if (print === this.told) {
        return;
      }
      this.told = print;
      const counts = this.counts();
      for (const listener of [...this.listeners]) {
        try {
          listener(counts);
        } catch {
          // A listener's failure never reaches the trackers.
        }
      }
    }, this.sources.settleMs ?? 250);
    this.timer.unref();
  }

  private fingerprint(): string {
    const now = this.clock();
    const parts: string[] = this.agentItems().map((item) => item.id);
    for (const record of this.sources.tmux?.list() ?? []) {
      parts.push(`t${record.key}:${record.botId ?? ''}:${liveness(tmuxState(record, now))}`);
    }
    for (const item of this.sources.cloud?.items() ?? []) {
      parts.push(`c${item.id}:${item.botId ?? ''}:${item.state}:${item.cloud?.pr?.state ?? ''}`);
    }
    for (const { botId, job } of this.sources.jobs?.activity() ?? []) {
      parts.push(`j${botId}:${job.rootPid}:${liveness(this.jobState(job, now))}`);
    }
    for (const entry of this.sources.queue.snapshot()) {
      parts.push(
        `q${entry.botId}:${entry.running?.since ?? ''}:${entry.waiting.map((run) => run.since).join(',')}`,
      );
    }
    for (const watch of this.sources.watcher?.watches() ?? []) {
      parts.push(`w${watch.id}`);
    }
    for (const event of this.sources.watcher?.pending() ?? []) {
      parts.push(`e${event.id}`);
    }
    return parts.join('|');
  }

  private agentItems(): ActivityItem[] {
    const turns = this.sources.turns;
    if (!turns) return [];
    const panes = new Map(
      (this.sources.tmux?.list() ?? [])
        .filter((record) => record.turnId && record.endedAt === null)
        .sort((a, b) => Number(!!a.worker) - Number(!!b.worker))
        .map((record) => [record.turnId, record]),
    );
    return [...turns.working()].flatMap((botId) =>
      turns.list(botId).map((turn): ActivityItem => {
        const pane = panes.get(turn.id);
        return {
          ...(pane
            ? tmuxItem(pane, this.clock())
            : { kind: 'agent' as const, id: 'agent:' + turn.id }),
          botId,
          label: (
            (pane?.worker ?? this.sources.provider?.(botId) ?? 'Agent') +
            ' · ' +
            turn.label
          ).slice(0, 300),
          state: 'running',
          startedAt: turn.startedAt,
          endedAt: null,
          lastOutputAt: null,
          exitCode: null,
          lastLine: pane?.lastLine ?? turn.status?.slice(0, activityLineMax) ?? null,
        };
      }),
    );
  }

  private tmuxItems(now: number): ActivityItem[] {
    const launchers = this.sources.cloud?.tmuxKeys() ?? new Set<string>();
    return (this.sources.tmux?.list() ?? [])
      .filter((record) => !record.turnId && !launchers.has(record.key))
      .map((record) => tmuxItem(record, now));
  }

  private jobItems(now: number): ActivityItem[] {
    const jobs = this.sources.jobs;
    if (jobs === null) {
      return [];
    }
    return jobs.activity().map(({ botId, job }) => {
      const output = jobs.output(job);
      return jobItem(botId, job, output.tail, output.changedAt, now);
    });
  }

  private queueItems(): ActivityItem[] {
    const items: ActivityItem[] = [];
    for (const entry of this.sources.queue.snapshot()) {
      const name = this.sources.golemName(entry.botId) ?? 'the agent';
      if (entry.running !== null) {
        items.push({
          id: `queued:${entry.botId}:${entry.running.since}`,
          kind: 'queued',
          botId: entry.botId,
          label: cut(`${queueWords[entry.running.kind]}: ${entry.running.label}`, 300),
          state: 'running',
          startedAt: iso(entry.running.since),
          endedAt: null,
          lastOutputAt: null,
          exitCode: null,
          lastLine: null,
          queued: { run: entry.running.kind, position: 0, reason: 'Runs now' },
        });
      }
      const ahead = entry.running !== null || this.sources.busy(entry.botId) ? 1 : 0;
      entry.waiting.forEach((run, index) => {
        const position = ahead + index;
        items.push({
          id: `queued:${entry.botId}:${run.since}:${index}`,
          kind: 'queued',
          botId: entry.botId,
          label: cut(`${queueWords[run.kind]}: ${run.label}`, 300),
          state: 'waiting',
          startedAt: iso(run.since),
          endedAt: null,
          lastOutputAt: null,
          exitCode: null,
          lastLine: null,
          queued: {
            run: run.kind,
            position,
            reason: cut(
              index === 0
                ? `Waits for ${name} to finish its current turn`
                : `Waits behind ${position} run${position === 1 ? '' : 's'} of ${name}`,
              300,
            ),
          },
        });
      });
    }
    return items;
  }

  private prItems(): ActivityItem[] {
    const watcher = this.sources.watcher;
    if (watcher === null) {
      return [];
    }
    const golem = (ref: string | null): string | null => {
      const wanted = ref ?? this.sources.prGolem ?? null;
      return wanted === null ? null : this.sources.golemOf(wanted);
    };
    const watches: ActivityItem[] = watcher.watches().map((watch) => ({
      id: `pr:${watch.id}`,
      kind: 'pr',
      botId: golem(watch.golem),
      label: cut(
        watch.pr !== null ? `PR #${watch.pr}` : `Branch ${printable(watch.branch ?? '')}`,
        300,
      ),
      state: 'waiting',
      startedAt: watch.registeredAt,
      endedAt: null,
      lastOutputAt: null,
      exitCode: null,
      lastLine: null,
      pr: {
        number: watch.pr,
        branch: watch.branch === null ? null : cut(printable(watch.branch), 300),
        url: null,
        reason:
          watch.pr === null
            ? 'Waits for a pull request on this branch'
            : 'Watches its checks, reviews, and merge',
        note: watch.note === null ? null : cut(printable(watch.note), 500),
      },
    }));
    const events: ActivityItem[] = watcher.pending().map((event) => ({
      id: `pr:event:${event.id}`,
      kind: 'pr',
      botId: golem(event.golem),
      label: cut(prEventLabel(event), 300),
      state: 'waiting',
      startedAt: event.at,
      endedAt: null,
      lastOutputAt: null,
      exitCode: null,
      lastLine: cut(printable(event.pr.title), activityLineMax),
      pr: {
        number: event.pr.number,
        branch: cut(printable(event.pr.branch), 300),
        url: /^https:\/\//.test(event.pr.url) ? cut(event.pr.url, 500) : null,
        reason: 'Waits for its agent to be free',
        note: event.note === null ? null : cut(printable(event.note), 500),
      },
    }));
    return [...watches, ...events];
  }
}

function liveness(state: ActivityState): number {
  return activityActive(state) ? 2 : activityLive(state) ? 1 : 0;
}

function tmuxState(record: TmuxRecord, now: number): ActivityState {
  return activityStateOf({
    startedAt: record.createdAt,
    lastOutputAt: record.activityAt,
    endedAt: record.endedAt,
    now,
  });
}

export function tmuxItem(record: TmuxRecord, now: number): ActivityItem {
  return {
    id: `tmux:${record.key}`,
    kind: 'tmux',
    botId: record.botId,
    label: cut(record.name, 300) || 'tmux',
    state: tmuxState(record, now),
    startedAt: iso(record.createdAt),
    endedAt: record.endedAt === null ? null : iso(record.endedAt),
    lastOutputAt: record.activityAt > record.createdAt ? iso(record.activityAt) : null,
    exitCode: record.exitCode,
    lastLine: record.lastLine,
    tmux: {
      ...(record.turnId ? { turnId: record.turnId } : {}),
      name: cut(record.name, 200),
      windows: record.windows,
      attached: record.attached,
      mappedBy: record.mappedBy,
    },
  };
}

export function jobItem(
  botId: string,
  job: TrackedJob,
  tail: string | null,
  changedAt: number | null,
  now: number,
): ActivityItem {
  const lines = (tail ?? '').split('\n').filter((line) => line.trim().length > 0);
  return {
    id: `job:${botId}:${job.rootPid}:${job.startedAt}`,
    kind: 'job',
    botId,
    label: cut(job.command, 300) || 'Background job',
    state: activityStateOf({
      startedAt: job.startedAt,
      lastOutputAt: changedAt,
      endedAt: job.done ? (job.endedAt ?? now) : null,
      now,
    }),
    startedAt: iso(job.startedAt),
    endedAt: job.done ? iso(job.endedAt ?? now) : null,
    lastOutputAt: changedAt === null ? null : iso(changedAt),
    exitCode: job.end?.code ?? null,
    lastLine: lines.length === 0 ? null : cut(lines.at(-1) ?? '', activityLineMax),
    job: {
      command: cut(job.command, 400),
      pid: job.rootPid,
      outputTail: tail === null ? null : tail.slice(-2_000),
      signal: job.end?.signal ?? null,
    },
  };
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

function cut(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
