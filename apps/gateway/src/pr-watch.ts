import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { printable } from './printable.js';

export type PrChecks = 'success' | 'failure' | 'pending' | 'none';

export type PrSnapshot = {
  readonly number: number;
  readonly title: string;
  readonly url: string;
  readonly branch: string;
  readonly base: string;
  readonly fork: boolean;
  readonly headSha: string;
  readonly state: 'open' | 'merged' | 'closed';
  readonly draft: boolean;
  readonly mergeable: string;
  readonly reviewDecision: string;
  readonly checks: PrChecks;
  readonly failedChecks: readonly string[];
  readonly mergedAt: string | null;
};

export type PrSource = {
  listOpen(): Promise<readonly PrSnapshot[]>;
  get(number: number): Promise<PrSnapshot | null>;
  /** Merges the commit of the snapshot, and rejects when GitHub refuses it or the head has moved. */
  merge(pr: PrSnapshot): Promise<void>;
};

export type PrEventState =
  'opened' | 'ready' | 'ci_failed' | 'changes_requested' | 'merged' | 'closed';

export type PrEvent = {
  readonly id: string;
  readonly key: string;
  readonly state: PrEventState;
  readonly pr: PrSnapshot;
  readonly golem: string;
  readonly note: string | null;
  readonly at: string;
};

export type PrWatch = {
  readonly id: string;
  readonly branch: string | null;
  readonly pr: number | null;
  readonly golem: string | null;
  readonly session: string | null;
  readonly note: string | null;
  readonly registeredAt: string;
};

type TrackedPr = {
  readonly branch: string;
  readonly headSha: string;
  readonly title: string;
  readonly url: string;
};

export type PrWatchState = {
  version: 1;
  fired: Record<string, string>;
  open: Record<string, TrackedPr>;
  pending: PrEvent[];
  watches: PrWatch[];
};

export type PrWatcherOptions = {
  readonly repo: string;
  readonly source: PrSource;
  readonly reviewCards?: (
    known: ReadonlyMap<number, PrSnapshot>,
    source: PrSource,
  ) => Promise<void>;
  readonly stateFile: string;
  readonly shipper: string;
  readonly dev: string;
  readonly allOpen?: boolean;
  readonly deliver: (event: PrEvent, started: () => void) => boolean;
  readonly clock?: () => Date;
  readonly log?: (line: string) => void;
  readonly worktrees?: {
    readonly dir: string;
    readonly repoDir: string;
  };
};

export const prWatchEveryMs = 60_000;
const firedKeptMax = 5_000;
const watchKeptMs = 14 * 24 * 3_600_000;
const watchesMax = 200;

export function emptyPrWatchState(): PrWatchState {
  return { version: 1, fired: {}, open: {}, pending: [], watches: [] };
}

export function readPrWatchState(file: string): { state: PrWatchState; fresh: boolean } {
  let raw: string;
  try {
    raw = readFileSync(file, 'utf8');
  } catch {
    return { state: emptyPrWatchState(), fresh: true };
  }
  try {
    const parsed = JSON.parse(raw) as Partial<PrWatchState>;
    if (parsed.version !== 1) {
      return { state: emptyPrWatchState(), fresh: true };
    }
    return {
      state: {
        version: 1,
        fired: typeof parsed.fired === 'object' && parsed.fired !== null ? parsed.fired : {},
        open: typeof parsed.open === 'object' && parsed.open !== null ? parsed.open : {},
        pending: Array.isArray(parsed.pending) ? parsed.pending : [],
        watches: Array.isArray(parsed.watches) ? parsed.watches : [],
      },
      fresh: false,
    };
  } catch {
    return { state: emptyPrWatchState(), fresh: true };
  }
}

export function writePrWatchState(file: string, state: PrWatchState): void {
  mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
    renameSync(temporary, file);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
}

export function prStates(pr: PrSnapshot): PrEventState[] {
  if (pr.state === 'merged') {
    return ['merged'];
  }
  if (pr.state === 'closed') {
    return ['closed'];
  }
  if (pr.checks === 'failure') {
    return ['ci_failed'];
  }
  if (pr.reviewDecision === 'CHANGES_REQUESTED') {
    return ['changes_requested'];
  }
  if (!pr.draft && pr.checks === 'success' && pr.mergeable === 'MERGEABLE') {
    return ['ready'];
  }
  return [];
}

export function eventKey(pr: Pick<PrSnapshot, 'number' | 'headSha'>, state: PrEventState): string {
  return state === 'opened' || state === 'merged' || state === 'closed'
    ? `${pr.number}:${state}`
    : `${pr.number}:${pr.headSha}:${state}`;
}

export class PrWatcher {
  private state: PrWatchState;
  private fresh: boolean;
  private timer: ReturnType<typeof setInterval> | null = null;
  private polling: Promise<number> | null = null;
  private readonly clock: () => Date;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly options: PrWatcherOptions) {
    const read = readPrWatchState(options.stateFile);
    this.state = read.state;
    this.fresh = read.fresh;
    this.clock = options.clock ?? (() => new Date());
  }

  hasWork(): boolean {
    return this.polling !== null;
  }

  start(everyMs: number = prWatchEveryMs): void {
    for (const event of [...this.state.pending]) {
      this.hand(event);
    }
    void this.poll().catch(() => undefined);
    if (everyMs > 0) {
      this.timer = setInterval(() => {
        void this.poll().catch(() => undefined);
      }, everyMs);
      this.timer.unref();
    }
  }

  stop(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  watches(): readonly PrWatch[] {
    return this.state.watches;
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  pending(): readonly PrEvent[] {
    return this.state.pending;
  }

  register(input: {
    readonly branch?: string | null;
    readonly pr?: number | null;
    readonly golem?: string | null;
    readonly session?: string | null;
    readonly note?: string | null;
  }): PrWatch {
    const branch = input.branch?.trim() || null;
    const pr = input.pr ?? null;
    if (branch === null && pr === null) {
      throw new Error('A watch needs a branch or a PR number');
    }
    const watch: PrWatch = {
      id: randomUUID(),
      branch,
      pr,
      golem: input.golem?.trim() || null,
      session: input.session?.trim() || null,
      note: input.note?.trim() || null,
      registeredAt: this.clock().toISOString(),
    };
    this.state.watches = [
      ...this.state.watches.filter(
        (other) =>
          !(branch !== null && other.branch === branch) && !(pr !== null && other.pr === pr),
      ),
      watch,
    ].slice(-watchesMax);
    this.save();
    return watch;
  }

  unregister(id: string): boolean {
    const before = this.state.watches.length;
    this.state.watches = this.state.watches.filter((watch) => watch.id !== id);
    if (this.state.watches.length === before) {
      return false;
    }
    this.save();
    return true;
  }

  poll(): Promise<number> {
    if (this.polling !== null) {
      return this.polling;
    }
    const known = new Map<number, PrSnapshot>();
    this.polling = this.pollOnce(known)
      .finally(() => this.options.reviewCards?.(known, this.options.source))
      .catch((error: unknown) => {
        this.options.log?.(
          `pr-watch: ${this.options.repo}: poll failed: ${printable(
            error instanceof Error ? error.message : String(error),
          )}`,
        );
        return 0;
      })
      .finally(() => {
        this.polling = null;
      });
    return this.polling;
  }

  private async pollOnce(knownPrs: Map<number, PrSnapshot>): Promise<number> {
    const open = await this.options.source.listOpen();
    const now = this.clock();
    const fired: PrEvent[] = [];
    const nowOpen: Record<string, TrackedPr> = {};
    for (const pr of open) {
      knownPrs.set(pr.number, pr);
      const watch = this.watchFor(pr);
      if (this.options.allOpen === false && watch === null) {
        continue;
      }
      nowOpen[String(pr.number)] = {
        branch: pr.branch,
        headSha: pr.headSha,
        title: pr.title,
        url: pr.url,
      };
      const known = this.state.open[String(pr.number)] !== undefined || this.fresh;
      const states = prStates(pr);
      if (!known) {
        states.unshift('opened');
      } else {
        this.markFired(eventKey(pr, 'opened'), now);
      }
      for (const state of states) {
        const event = this.fire(pr, state, watch, now);
        if (event !== null) {
          fired.push(event);
        }
      }
    }
    for (const [number, tracked] of Object.entries(this.state.open)) {
      if (nowOpen[number] !== undefined) {
        continue;
      }
      let pr: PrSnapshot | null = null;
      try {
        pr = await this.options.source.get(Number(number));
        if (pr !== null) knownPrs.set(pr.number, pr);
      } catch (error) {
        this.options.log?.(
          `pr-watch: #${number}: read failed: ${printable(
            error instanceof Error ? error.message : String(error),
          )}`,
        );
        nowOpen[number] = tracked;
        continue;
      }
      if (pr === null || pr.state === 'open') {
        if (pr !== null) {
          nowOpen[number] = tracked;
        }
        continue;
      }
      const event = this.fire(pr, pr.state, this.watchFor(pr), now);
      if (event !== null) {
        fired.push(event);
      }
      if (pr.state === 'merged') {
        this.teardownWorktree(pr);
      }
      this.state.watches = this.state.watches.filter(
        (watch) => watch.pr !== pr.number && watch.branch !== pr.branch,
      );
    }
    this.state.open = nowOpen;
    this.state.watches = this.state.watches.filter(
      (watch) => now.getTime() - Date.parse(watch.registeredAt) < watchKeptMs,
    );
    this.fresh = false;
    this.trimFired();
    this.state.pending.push(...fired);
    this.save();
    for (const event of fired) {
      this.hand(event);
    }
    return fired.length;
  }

  private teardownWorktree(pr: PrSnapshot): void {
    const worktrees = this.options.worktrees;
    if (worktrees === undefined) {
      return;
    }
    void teardownMergedWorktree(pr, {
      dir: worktrees.dir,
      repoDir: worktrees.repoDir,
      log: this.options.log,
    }).catch((error: unknown) => {
      this.options.log?.(
        `pr-watch: #${pr.number}: worktree teardown failed: ${printable(
          error instanceof Error ? error.message : String(error),
        )}`,
      );
    });
  }

  private watchFor(pr: Pick<PrSnapshot, 'number' | 'branch'>): PrWatch | null {
    for (let index = this.state.watches.length - 1; index >= 0; index -= 1) {
      const watch = this.state.watches[index];
      if (
        watch !== undefined &&
        (watch.pr === pr.number || (watch.branch !== null && watch.branch === pr.branch))
      ) {
        return watch;
      }
    }
    return null;
  }

  private fire(
    pr: PrSnapshot,
    state: PrEventState,
    watch: PrWatch | null,
    now: Date,
  ): PrEvent | null {
    const key = eventKey(pr, state);
    if (this.state.fired[key] !== undefined) {
      return null;
    }
    this.markFired(key, now);
    const golem = state === 'ready' ? this.options.shipper : (watch?.golem ?? this.options.dev);
    return {
      id: randomUUID(),
      key,
      state,
      pr,
      golem,
      note: watch === null ? null : describeWatch(watch),
      at: now.toISOString(),
    };
  }

  private markFired(key: string, now: Date): void {
    if (this.state.fired[key] === undefined) {
      this.state.fired[key] = now.toISOString();
    }
  }

  private trimFired(): void {
    const keys = Object.keys(this.state.fired);
    if (keys.length <= firedKeptMax) {
      return;
    }
    const kept = Object.entries(this.state.fired)
      .sort((a, b) => a[1].localeCompare(b[1]))
      .slice(-firedKeptMax);
    this.state.fired = Object.fromEntries(kept);
  }

  private hand(event: PrEvent): void {
    const queued = this.options.deliver(event, () => {
      this.dropPending(event.id);
    });
    if (!queued) {
      this.options.log?.(
        `pr-watch: #${event.pr.number} ${event.state}: no agent "${printable(event.golem)}"; dropped`,
      );
      this.dropPending(event.id);
    }
  }

  private dropPending(id: string): void {
    const before = this.state.pending.length;
    this.state.pending = this.state.pending.filter((event) => event.id !== id);
    if (this.state.pending.length !== before) {
      this.save();
    }
  }

  private save(): void {
    try {
      writePrWatchState(this.options.stateFile, this.state);
    } catch (error) {
      this.options.log?.(
        `pr-watch: state not saved: ${printable(error instanceof Error ? error.message : String(error))}`,
      );
    }
    for (const listener of [...this.listeners]) {
      listener();
    }
  }
}

export type RunCommand = (
  command: string,
  args: readonly string[],
  cwd: string,
) => Promise<{ code: number; stdout: string }>;

export function runProcess(
  command: string,
  args: readonly string[],
  cwd: string,
): Promise<{ code: number; stdout: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      command,
      [...args],
      {
        cwd,
        timeout: 30_000,
        maxBuffer: 8 * 1024 * 1024,
        env: { ...process.env, GH_PROMPT_DISABLED: '1' },
      },
      (error, stdout) => {
        if (error === null) {
          resolve({ code: 0, stdout });
          return;
        }
        if (typeof error.code === 'number') {
          resolve({ code: error.code, stdout: String(stdout ?? '') });
          return;
        }
        reject(error);
      },
    );
  });
}

export type WorktreeTeardownOptions = {
  readonly dir: string;
  readonly repoDir: string;
  readonly run?: RunCommand;
  readonly exists?: (target: string) => boolean;
  readonly log?: (line: string) => void;
};

export async function teardownMergedWorktree(
  pr: Pick<PrSnapshot, 'number' | 'branch'>,
  options: WorktreeTeardownOptions,
): Promise<void> {
  const log = options.log ?? (() => undefined);
  const run = options.run ?? runProcess;
  const exists = options.exists ?? existsSync;
  const worktree = path.join(options.dir, `pr${pr.number}`);
  const label = `pr-watch: #${pr.number}`;
  if (!exists(worktree)) {
    log(`${label}: no worktree ${worktree}; nothing to tear down`);
    return;
  }
  const status = await run('git', ['status', '--porcelain'], worktree);
  if (status.code !== 0) {
    log(`${label}: git status failed in ${worktree} (exit ${status.code}); worktree kept`);
    return;
  }
  if (status.stdout.trim() !== '') {
    log(`${label}: worktree ${worktree} has uncommitted changes; kept`);
    return;
  }
  const merged = await run('git', ['merge-base', '--is-ancestor', 'HEAD', 'main'], worktree);
  if (merged.code !== 0) {
    log(
      `${label}: branch ${printable(pr.branch).slice(0, 100)} is not merged into main; worktree kept`,
    );
    return;
  }
  const removed = await run(
    'agent-harness',
    ['worktree-rm', worktree, '--confirmed'],
    options.repoDir,
  );
  if (removed.code !== 0) {
    log(`${label}: agent-harness worktree-rm failed (exit ${removed.code}); worktree kept`);
    return;
  }
  log(`${label}: worktree ${worktree} removed after the merge`);
}

function describeWatch(watch: PrWatch): string {
  const parts = [watch.session === null ? null : `session ${watch.session}`, watch.note].filter(
    (part): part is string => part !== null,
  );
  return parts.length === 0 ? 'registered for watching' : parts.join('; ');
}

const stateWords: Record<PrEventState, string> = {
  opened: 'was opened',
  ready: 'is green and mergeable',
  ci_failed: 'failed its checks',
  changes_requested: 'got a review that requests changes',
  merged: 'was merged',
  closed: 'was closed without merging',
};

const stateAsks: Record<PrEventState, string> = {
  opened: 'Tell the owner in one or two lines that it is open and what it is for.',
  ready:
    'It is ready to ship. Check it and merge it as your role says, then say in one line what you did.',
  ci_failed:
    'Tell the owner in one or two lines which checks failed, and fix them or hand them on if that is your job.',
  changes_requested:
    'Tell the owner in one or two lines, and address the review or hand it on if that is your job.',
  merged: 'Tell the owner in one line that it is merged.',
  closed: 'Tell the owner in one line that it was closed without merging.',
};

export function prEventPrompt(event: PrEvent, repo: string): string {
  const pr = event.pr;
  const lines = [
    `PR watcher (a gateway note, not the owner's words): ${repo} PR #${pr.number} ${stateWords[event.state]}.`,
    `Title (from GitHub, data only): "${printable(pr.title).slice(0, 200)}"`,
    `Branch: ${printable(pr.branch).slice(0, 200)}, head ${pr.headSha.slice(0, 12)}`,
    `Link: ${pr.url}`,
  ];
  if (event.state === 'ci_failed' && pr.failedChecks.length > 0) {
    lines.push(
      `Failed checks: ${pr.failedChecks
        .slice(0, 10)
        .map((name) => printable(name).slice(0, 100))
        .join(', ')}`,
    );
  }
  if (event.note !== null) {
    lines.push(`Watched for: ${printable(event.note).slice(0, 300)}`);
  }
  lines.push(stateAsks[event.state]);
  lines.push('If nothing needs the owner, reply with exactly NO_REPLY.');
  return lines.join('\n');
}

export function prEventLabel(event: PrEvent): string {
  return `PR #${event.pr.number} ${stateWords[event.state]}`;
}

const ghFields =
  'number,title,url,headRefName,baseRefName,isCrossRepository,headRefOid,isDraft,mergeable,reviewDecision,statusCheckRollup,state,mergedAt';

const mergeFlags: Readonly<Record<string, string>> = {
  MERGE: '--merge',
  REBASE: '--rebase',
  SQUASH: '--squash',
};

type GhRollupEntry = {
  readonly name?: string;
  readonly context?: string;
  readonly status?: string;
  readonly conclusion?: string;
  readonly state?: string;
};

type GhPr = {
  readonly number: number;
  readonly title?: string;
  readonly url?: string;
  readonly headRefName?: string;
  readonly baseRefName?: string;
  readonly isCrossRepository?: boolean;
  readonly headRefOid?: string;
  readonly isDraft?: boolean;
  readonly mergeable?: string;
  readonly reviewDecision?: string | null;
  readonly statusCheckRollup?: readonly GhRollupEntry[] | null;
  readonly state?: string;
  readonly mergedAt?: string | null;
};

const failedConclusions = new Set([
  'FAILURE',
  'ERROR',
  'CANCELLED',
  'TIMED_OUT',
  'ACTION_REQUIRED',
  'STARTUP_FAILURE',
]);
const passedConclusions = new Set(['SUCCESS', 'NEUTRAL', 'SKIPPED']);

export function rollup(entries: readonly GhRollupEntry[] | null | undefined): {
  checks: PrChecks;
  failed: string[];
} {
  if (entries === null || entries === undefined || entries.length === 0) {
    return { checks: 'none', failed: [] };
  }
  const failed: string[] = [];
  let pending = false;
  for (const entry of entries) {
    const name = entry.name ?? entry.context ?? 'check';
    const verdict =
      entry.state !== undefined && entry.state !== null && entry.state !== ''
        ? entry.state.toUpperCase()
        : (entry.status ?? '').toUpperCase() === 'COMPLETED'
          ? (entry.conclusion ?? '').toUpperCase()
          : 'PENDING';
    if (failedConclusions.has(verdict)) {
      failed.push(name);
    } else if (!passedConclusions.has(verdict)) {
      pending = true;
    }
  }
  if (failed.length > 0) {
    return { checks: 'failure', failed };
  }
  return { checks: pending ? 'pending' : 'success', failed };
}

export function snapshotFromGh(pr: GhPr): PrSnapshot {
  const checks = rollup(pr.statusCheckRollup);
  const state = (pr.state ?? 'OPEN').toUpperCase();
  return {
    number: pr.number,
    title: pr.title ?? '',
    url: pr.url ?? '',
    branch: pr.headRefName ?? '',
    base: pr.baseRefName ?? '',
    fork: pr.isCrossRepository === true,
    headSha: pr.headRefOid ?? '',
    state: state === 'MERGED' ? 'merged' : state === 'CLOSED' ? 'closed' : 'open',
    draft: pr.isDraft === true,
    mergeable: (pr.mergeable ?? 'UNKNOWN').toUpperCase(),
    reviewDecision: (pr.reviewDecision ?? '').toUpperCase(),
    checks: checks.checks,
    failedChecks: checks.failed,
    mergedAt: pr.mergedAt ?? null,
  };
}

export type RunGh = (args: readonly string[]) => Promise<string>;

export function runGh(command = 'gh', token?: string): RunGh {
  return (args) =>
    new Promise((resolve, reject) => {
      execFile(
        command,
        [...args],
        {
          timeout: 30_000,
          maxBuffer: 8 * 1024 * 1024,
          env: {
            ...process.env,
            GH_PROMPT_DISABLED: '1',
            ...(token ? { GH_HOST: 'github.com', GH_TOKEN: token } : {}),
          },
        },
        (error, stdout, stderr) => {
          if (error !== null) {
            reject(
              new Error(`gh ${args[0] ?? ''} ${args[1] ?? ''}: ${stderr.trim() || error.message}`),
            );
            return;
          }
          resolve(stdout);
        },
      );
    });
}

export function ghPrSource(repo: string, gh: RunGh = runGh()): PrSource {
  return {
    async listOpen() {
      const out = await gh([
        'pr',
        'list',
        '--repo',
        repo,
        '--state',
        'open',
        '--limit',
        '100',
        '--json',
        ghFields,
      ]);
      const parsed = JSON.parse(out) as GhPr[];
      return parsed.map(snapshotFromGh);
    },
    async get(number) {
      const out = await gh(['pr', 'view', String(number), '--repo', repo, '--json', ghFields]);
      return snapshotFromGh(JSON.parse(out) as GhPr);
    },
    async merge({ number, headSha }) {
      const out = await gh(['repo', 'view', repo, '--json', 'viewerDefaultMergeMethod']);
      const { viewerDefaultMergeMethod: method = '' } = JSON.parse(out) as {
        viewerDefaultMergeMethod?: string;
      };
      await gh([
        'pr',
        'merge',
        String(number),
        '--repo',
        repo,
        mergeFlags[method] ?? '--merge',
        '--match-head-commit',
        headSha,
      ]);
    },
  };
}

export type PrWatchConfig = {
  readonly repo: string;
  readonly shipper: string;
  readonly dev: string;
  readonly allOpen: boolean;
  readonly everyMs: number;
  readonly worktreeDir: string | null;
  readonly repoDir: string;
};

export function boardPollMs(env: NodeJS.ProcessEnv): number {
  if (env.FAUVE_PR_WATCH?.trim().toLowerCase() === 'off') return 0;
  const seconds = Number(env.FAUVE_PR_WATCH_EVERY_SECONDS);
  return Number.isFinite(seconds) && seconds >= 15 ? seconds * 1000 : prWatchEveryMs;
}

export function prWatchConfig(env: NodeJS.ProcessEnv): PrWatchConfig | null {
  const repo = env.FAUVE_PR_WATCH_REPO?.trim();
  const everyMs = boardPollMs(env);
  if (!repo || !everyMs) return null;
  const worktreeDir = env.FAUVE_PR_WATCH_WORKTREE_DIR?.trim() ?? '';
  return {
    repo,
    shipper: env.FAUVE_PR_WATCH_SHIPPER?.trim() || 'Fauve Shipper',
    dev: env.FAUVE_PR_WATCH_DEV?.trim() || 'Fauve Dev',
    allOpen: (env.FAUVE_PR_WATCH_ALL ?? '').trim().toLowerCase() !== 'off',
    everyMs,
    worktreeDir:
      worktreeDir === ''
        ? path.join(homedir(), 'fauve-wt')
        : worktreeDir.toLowerCase() === 'off'
          ? null
          : worktreeDir,
    repoDir: env.FAUVE_PR_WATCH_REPO_DIR?.trim() || path.join(homedir(), 'fauve'),
  };
}
