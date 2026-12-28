import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  activityLineMax,
  cloudActivityState,
  cloudPrStates,
  cloudSessionIdPattern,
  cloudSessionStatus,
  cloudUnknownShownMs,
  activityEndedKeptMs,
  type ActivityItem,
  type CloudPrState,
} from '@fauve/shared';
import { printable } from './printable.js';
import type { TmuxRecord, TmuxSessions } from './tmux-sessions.js';

export type CloudLaunch = {
  readonly sessionId: string;
  readonly title: string | null;
  readonly url: string;
};

const launcherName = /^cc-cloud-\d+$/;

export function isCloudLauncher(name: string): boolean {
  return launcherName.test(name);
}

const escape = String.fromCharCode(27);
const ansi = new RegExp(
  `${escape}\\[[0-?]*[ -/]*[@-~]|${escape}\\][^\\u0007]*(?:\\u0007|${escape}\\\\)`,
  'g',
);

export function parseCloudLaunch(pane: string): CloudLaunch | null {
  let title: string | null = null;
  let viewed: string | null = null;
  let sessionId: string | null = null;
  for (const raw of pane.replace(ansi, '').split(/\r?\n/)) {
    const line = raw.trim();
    const created = /Created cloud session:\s*(.+)$/.exec(line);
    if (created?.[1] !== undefined) {
      const words = printable(created[1]).trim();
      title = words.length === 0 ? null : cut(words, 200);
      continue;
    }
    const view = /\bView:\s*(https:\/\/\S+)/.exec(line);
    if (view?.[1] !== undefined) {
      viewed = view[1];
      sessionId ??= idIn(view[1]);
      continue;
    }
    const resume = /Resume with:.*--teleport\s+(session_[A-Za-z0-9_-]+)/.exec(line);
    if (resume?.[1] !== undefined && cloudSessionIdPattern.test(resume[1])) {
      sessionId ??= resume[1];
    }
  }
  if (sessionId === null) {
    return null;
  }
  return { sessionId, title, url: viewUrl(viewed, sessionId) };
}

function idIn(url: string): string | null {
  const match = /\/(session_[A-Za-z0-9_-]+)/.exec(url);
  return match?.[1] !== undefined && cloudSessionIdPattern.test(match[1]) ? match[1] : null;
}

function viewUrl(printed: string | null, sessionId: string): string {
  if (printed !== null) {
    try {
      const url = new URL(printed);
      if (
        url.protocol === 'https:' &&
        url.hostname === 'claude.ai' &&
        url.pathname === `/code/${sessionId}` &&
        url.href.length <= 500
      ) {
        return url.href;
      }
    } catch {
      // Not a URL: the page is built from the id.
    }
  }
  return `https://claude.ai/code/${sessionId}`;
}

export function githubRepoOf(remote: string): string | null {
  const match =
    /^(?:[a-z+]+:\/\/)?(?:[^/@]+@)?(?:[\w-]+\.)*github\.com[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(
      remote.trim(),
    );
  return match === null ? null : `${match[1]}/${match[2]}`;
}

export type CloudPr = {
  readonly number: number;
  readonly url: string;
  readonly state: CloudPrState;
  readonly title: string;
};

export type CloudSessionEntry = {
  readonly sessionId: string;
  title: string;
  readonly url: string;
  repo: string | null;
  botId: string | null;
  readonly startedAt: string;
  readonly source: 'tmux';
  readonly tmuxKey: string | null;
  readonly tmuxName: string | null;
  pr: CloudPr | null;
  prCheckedAt: string | null;
  finishedAt: string | null;
};

type CloudState = { readonly version: 1; sessions: CloudSessionEntry[] };

const keptMax = 200;
const keptMs = 30 * 24 * 60 * 60_000;

export function readCloudSessions(file: string): CloudSessionEntry[] {
  let raw: string;
  try {
    raw = readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  try {
    const parsed = JSON.parse(raw) as Partial<CloudState>;
    if (parsed.version !== 1 || !Array.isArray(parsed.sessions)) {
      return [];
    }
    return parsed.sessions.filter(validEntry);
  } catch {
    return [];
  }
}

export function writeCloudSessions(file: string, sessions: readonly CloudSessionEntry[]): void {
  mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  const state: CloudState = { version: 1, sessions: [...sessions] };
  try {
    writeFileSync(temporary, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
    renameSync(temporary, file);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
}

function validEntry(value: unknown): value is CloudSessionEntry {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const entry = value as Record<string, unknown>;
  return (
    typeof entry.sessionId === 'string' &&
    cloudSessionIdPattern.test(entry.sessionId) &&
    typeof entry.title === 'string' &&
    typeof entry.url === 'string' &&
    entry.url.startsWith('https://claude.ai/code/') &&
    typeof entry.startedAt === 'string' &&
    !Number.isNaN(Date.parse(entry.startedAt)) &&
    (entry.botId === null || typeof entry.botId === 'string') &&
    (entry.repo === null || typeof entry.repo === 'string') &&
    entry.source === 'tmux' &&
    (entry.pr === null || validPr(entry.pr))
  );
}

function validPr(value: unknown): value is CloudPr {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const pr = value as Record<string, unknown>;
  return (
    typeof pr.number === 'number' &&
    typeof pr.url === 'string' &&
    pr.url.startsWith('https://') &&
    typeof pr.title === 'string' &&
    (cloudPrStates as readonly unknown[]).includes(pr.state)
  );
}

export type CloudPrLookup = (repo: string, sessionId: string) => Promise<CloudPr | null>;

export function ghCloudPrLookup(command = 'gh'): CloudPrLookup {
  return (repo, sessionId) =>
    new Promise((resolve) => {
      if (
        !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo) ||
        !cloudSessionIdPattern.test(sessionId)
      ) {
        resolve(null);
        return;
      }
      execFile(
        command,
        [
          'pr',
          'list',
          '--repo',
          repo,
          '--state',
          'all',
          '--search',
          `${sessionId} in:body`,
          '--json',
          'number,url,state,title,body',
          '--limit',
          '5',
        ],
        { timeout: 15_000, maxBuffer: 2 * 1024 * 1024 },
        (error, stdout) => {
          if (error !== null) {
            resolve(null);
            return;
          }
          resolve(prFromGh(typeof stdout === 'string' ? stdout : '', sessionId));
        },
      );
    });
}

export function prFromGh(stdout: string, sessionId: string): CloudPr | null {
  let rows: unknown;
  try {
    rows = JSON.parse(stdout);
  } catch {
    return null;
  }
  if (!Array.isArray(rows)) {
    return null;
  }
  for (const row of rows as Record<string, unknown>[]) {
    const state = typeof row.state === 'string' ? row.state.toLowerCase() : '';
    if (
      typeof row.number === 'number' &&
      typeof row.url === 'string' &&
      row.url.startsWith('https://') &&
      typeof row.body === 'string' &&
      row.body.includes(sessionId) &&
      (cloudPrStates as readonly string[]).includes(state)
    ) {
      return {
        number: row.number,
        url: cut(row.url, 500),
        state: state as CloudPrState,
        title: cut(printable(typeof row.title === 'string' ? row.title : ''), 300),
      };
    }
  }
  return null;
}

export type CloudSessionsOptions = {
  readonly stateFile: string | null;
  readonly tmux: TmuxSessions | null;
  readonly golemAt?: (folder: string) => string | null;
  readonly repoAt?: (folder: string) => Promise<string | null>;
  readonly defaultRepo?: string | null;
  readonly prLookup?: CloudPrLookup | null;
  readonly clock?: () => number;
  readonly paneEveryMs?: number;
  readonly prEveryMs?: number;
  readonly log?: (line: string) => void;
};

export class CloudSessions {
  private readonly sessions: CloudSessionEntry[];
  private readonly listeners = new Set<() => void>();
  private readonly leave: (() => void)[] = [];
  private readonly clock: () => number;
  private readonly log: (line: string) => void;
  private paneTimer: NodeJS.Timeout | null = null;
  private scanning = false;
  private readonly lookingUp = new Set<string>();
  private closed = false;

  constructor(private readonly options: CloudSessionsOptions) {
    this.clock = options.clock ?? Date.now;
    this.log = options.log ?? (() => undefined);
    this.sessions = options.stateFile === null ? [] : readCloudSessions(options.stateFile);
    if (options.tmux !== null) {
      this.leave.push(options.tmux.onChange(() => void this.scan()));
    }
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  list(): readonly CloudSessionEntry[] {
    return [...this.sessions].sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
  }

  tmuxKeys(): ReadonlySet<string> {
    return new Set(
      this.sessions.flatMap((entry) => (entry.tmuxKey === null ? [] : [entry.tmuxKey])),
    );
  }

  items(now: number = this.clock()): ActivityItem[] {
    return this.list().flatMap((entry) => {
      const item = cloudItem(entry, now);
      return item === null ? [] : [item];
    });
  }

  async scan(): Promise<void> {
    const tmux = this.options.tmux;
    if (tmux === null || this.closed || this.scanning) {
      return;
    }
    this.scanning = true;
    let waiting = false;
    let changed = false;
    try {
      const known = this.tmuxKeys();
      for (const record of tmux.list()) {
        if (!isCloudLauncher(record.name)) {
          continue;
        }
        if (known.has(record.key)) {
          changed = this.adopt(record) || changed;
          continue;
        }
        if (record.endedAt !== null) {
          continue;
        }
        const pane = await tmux.plainPane(record.key);
        const launch = pane === null ? null : parseCloudLaunch(pane);
        if (launch === null) {
          waiting = true;
          continue;
        }
        changed = (await this.registerFromTmux(record, launch)) || changed;
      }
    } finally {
      this.scanning = false;
    }
    if (changed) {
      this.save();
      this.tell();
    }
    this.schedulePane(waiting);
  }

  refreshStatus(): void {
    const lookup = this.options.prLookup ?? null;
    if (lookup === null || this.closed) {
      return;
    }
    const now = this.clock();
    const every = this.options.prEveryMs ?? 2 * 60_000;
    for (const entry of this.sessions) {
      const repo = entry.repo ?? this.options.defaultRepo ?? null;
      if (
        repo === null ||
        entry.finishedAt !== null ||
        now - Date.parse(entry.startedAt) > cloudUnknownShownMs ||
        this.lookingUp.has(entry.sessionId) ||
        (entry.prCheckedAt !== null && now - Date.parse(entry.prCheckedAt) < every)
      ) {
        continue;
      }
      this.lookingUp.add(entry.sessionId);
      void lookup(repo, entry.sessionId)
        .catch(() => null)
        .then((pr) => {
          if (this.closed) {
            return;
          }
          const at = this.clock();
          entry.prCheckedAt = new Date(at).toISOString();
          const before = JSON.stringify([entry.pr, entry.finishedAt]);
          if (pr !== null) {
            entry.pr = pr;
            entry.repo ??= repo;
            if (cloudSessionStatus(pr) === 'finished') {
              entry.finishedAt = new Date(at).toISOString();
            }
          }
          this.save();
          if (JSON.stringify([entry.pr, entry.finishedAt]) !== before) {
            this.tell();
          }
        })
        .finally(() => this.lookingUp.delete(entry.sessionId));
    }
  }

  close(): void {
    this.closed = true;
    for (const leave of this.leave) {
      leave();
    }
    this.leave.length = 0;
    this.listeners.clear();
    if (this.paneTimer !== null) {
      clearTimeout(this.paneTimer);
      this.paneTimer = null;
    }
  }

  private async registerFromTmux(record: TmuxRecord, launch: CloudLaunch): Promise<boolean> {
    if (this.sessions.some((entry) => entry.sessionId === launch.sessionId)) {
      return false;
    }
    const tmux = this.options.tmux;
    const folder = tmux === null ? null : await tmux.panePath(record.key);
    const botId =
      record.botId ?? (folder === null ? null : (this.options.golemAt?.(folder) ?? null));
    const repo =
      folder === null ? null : await (this.options.repoAt?.(folder) ?? Promise.resolve(null));
    this.sessions.push({
      sessionId: launch.sessionId,
      title: launch.title ?? 'Cloud session',
      url: launch.url,
      repo,
      botId,
      startedAt: new Date(record.createdAt).toISOString(),
      source: 'tmux',
      tmuxKey: record.key,
      tmuxName: record.name,
      pr: null,
      prCheckedAt: null,
      finishedAt: null,
    });
    this.log(
      `cloud: session ${launch.sessionId} from ${record.name} is ${botId ?? 'no golem'}'s${repo === null ? '' : ` (${repo})`}`,
    );
    this.trim();
    return true;
  }

  private adopt(record: TmuxRecord): boolean {
    if (record.botId === null) {
      return false;
    }
    const entry = this.sessions.find((one) => one.tmuxKey === record.key);
    if (entry === undefined || entry.botId !== null) {
      return false;
    }
    entry.botId = record.botId;
    return true;
  }

  private schedulePane(waiting: boolean): void {
    if (this.paneTimer !== null || !waiting || this.closed) {
      return;
    }
    this.paneTimer = setTimeout(() => {
      this.paneTimer = null;
      void this.scan();
    }, this.options.paneEveryMs ?? 2_000);
    this.paneTimer.unref();
  }

  private trim(): void {
    const now = this.clock();
    const kept = this.list()
      .filter((entry) => now - Date.parse(entry.startedAt) < keptMs)
      .slice(0, keptMax);
    this.sessions.splice(0, this.sessions.length, ...kept);
  }

  private save(): void {
    const file = this.options.stateFile;
    if (file === null) {
      return;
    }
    try {
      writeCloudSessions(file, this.sessions);
    } catch (error) {
      this.log(`cloud: could not save the sessions: ${printable(String(error))}`);
    }
  }

  private tell(): void {
    for (const listener of [...this.listeners]) {
      try {
        listener();
      } catch {
        // A listener's failure never reaches the registry.
      }
    }
  }
}

export function cloudItem(entry: CloudSessionEntry, now: number): ActivityItem | null {
  const started = Date.parse(entry.startedAt);
  const status = entry.finishedAt !== null ? 'finished' : cloudSessionStatus(entry.pr);
  const finished = entry.finishedAt === null ? null : Date.parse(entry.finishedAt);
  if (
    finished !== null ? now - finished >= activityEndedKeptMs : now - started >= cloudUnknownShownMs
  ) {
    return null;
  }
  return {
    id: `cloud:${entry.sessionId}`,
    kind: 'cloud',
    botId: entry.botId,
    label: cut(entry.title, 300) || 'Cloud session',
    state: cloudActivityState(status),
    startedAt: entry.startedAt,
    endedAt: entry.finishedAt,
    lastOutputAt: null,
    exitCode: null,
    lastLine:
      entry.pr === null
        ? entry.repo
        : cut(`PR #${entry.pr.number} ${entry.pr.state} · ${entry.pr.title}`, activityLineMax),
    cloud: { sessionId: entry.sessionId, repo: entry.repo, status, pr: entry.pr },
  };
}

function cut(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
