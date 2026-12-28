import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  activityExpired,
  activityLineMax,
  activityStateOf,
  tmuxFrameMaxBytes,
  tmuxKeyAllowed,
  tmuxSteerable,
  type TmuxInputPart,
} from '@fauve/shared';
import { workerPane, type WorkerPane } from './tmux-worker.js';
import { taskPane, type TaskPane } from './task-pane.js';
import { printable } from './printable.js';

export type TmuxSessionRow = {
  readonly id: string;
  readonly name: string;
  readonly createdAt: number;
  readonly activityAt: number;
  readonly windows: number;
  readonly attached: boolean;
  readonly panePids: readonly number[];
  readonly deadStatus: number | null;
  readonly dead: boolean;
};

export type TmuxProbe = {
  startTask?(name: string, args: readonly string[]): Promise<boolean>;
  available(): Promise<boolean>;
  list(): Promise<readonly TmuxSessionRow[]>;
  capture(sessionId: string, colors: boolean): Promise<string | null>;
  path?(sessionId: string): Promise<string | null>;
  send(sessionId: string, parts: readonly TmuxInputPart[]): Promise<boolean>;
};

const listFormat =
  '#{session_id} #{session_created} #{window_activity} #{session_windows} #{session_attached} #{pane_pid} #{pane_dead} #{pane_dead_status} #{session_name}';

export function parsePaneList(stdout: string): TmuxSessionRow[] {
  const sessions = new Map<
    string,
    {
      id: string;
      name: string;
      createdAt: number;
      activityAt: number;
      windows: number;
      attached: boolean;
      panePids: number[];
      dead: boolean[];
      deadStatus: number | null;
    }
  >();
  for (const line of stdout.split('\n')) {
    const match = /^(\$\d+) (\d+) (\d+) (\d+) (\d+) (\d+) ([01]) (-?\d*) (.+)$/.exec(line);
    if (match === null) {
      continue;
    }
    const [, id = '', created, activity, windows, attached, pid, dead, status, name = ''] = match;
    const known = sessions.get(id);
    const session = known ?? {
      id,
      name: printable(name).slice(0, 200),
      createdAt: Number(created) * 1000,
      activityAt: 0,
      windows: Number(windows),
      attached: Number(attached) > 0,
      panePids: [],
      dead: [],
      deadStatus: null,
    };
    session.activityAt = Math.max(session.activityAt, Number(activity) * 1000);
    session.panePids.push(Number(pid));
    session.dead.push(dead === '1');
    if (dead === '1' && session.deadStatus === null && status !== '') {
      session.deadStatus = Number(status);
    }
    sessions.set(id, session);
  }
  return [...sessions.values()].map(({ dead, ...row }) => ({
    ...row,
    dead: dead.length > 0 && dead.every(Boolean),
  }));
}

export function hostTmuxProbe(command = 'tmux', socket?: string): TmuxProbe {
  const { HOME, PATH, LANG, LC_ALL, USER, SHELL, TMPDIR, TMUX_TMPDIR, TMUX } = process.env;
  const env = { HOME, PATH, LANG, LC_ALL, USER, SHELL, TMPDIR, TMUX_TMPDIR, TMUX };
  const run = (args: readonly string[], input?: string): Promise<{ ok: boolean; out: string }> =>
    new Promise((resolve) => {
      const child = execFile(
        command,
        [...(socket === undefined ? [] : ['-L', socket]), ...args],
        { env, timeout: 3_000, maxBuffer: 4 * 1024 * 1024 },
        (error, stdout) =>
          resolve({ ok: error === null, out: typeof stdout === 'string' ? stdout : '' }),
      );
      if (input !== undefined) {
        child.stdin?.on('error', () => undefined);
        child.stdin?.end(input);
      }
    });
  let available: Promise<boolean> | null = null;
  return {
    available() {
      available ??= run(['-V']).then(({ ok }) => ok);
      return available;
    },
    async startTask(name, args) {
      return (await run(['new-session', '-d', '-x', '120', '-y', '32', '-s', name, ...args])).ok;
    },
    async list() {
      const { ok, out } = await run(['list-panes', '-a', '-F', listFormat]);
      return ok ? parsePaneList(out) : [];
    },
    async capture(sessionId, colors) {
      if (!/^\$\d+$/.test(sessionId)) {
        return null;
      }
      const { ok, out } = await run([
        'capture-pane',
        '-p',
        '-J',
        ...(colors ? ['-e', '-S', '-2000'] : []),
        '-t',
        `${sessionId}:`,
      ]);
      return ok ? out : null;
    },
    async path(sessionId) {
      if (!/^\$\d+$/.test(sessionId)) {
        return null;
      }
      const { ok, out } = await run([
        'display-message',
        '-p',
        '-t',
        `${sessionId}:`,
        '#{pane_current_path}',
      ]);
      const folder = out.trim();
      return ok && folder.startsWith('/') ? folder : null;
    },
    async send(sessionId, parts) {
      if (!/^\$\d+$/.test(sessionId)) {
        return false;
      }
      const target = `${sessionId}:`;
      for (const part of parts) {
        if (!(await run(...tmuxSendArgs(target, part))).ok) {
          return false;
        }
        if (part.type === 'paste') {
          const pasted = await run(['paste-buffer', '-p', '-d', '-b', pasteBuffer, '-t', target]);
          if (!pasted.ok) {
            return false;
          }
        }
      }
      return true;
    },
  };
}

const pasteBuffer = `fauve-steer-${randomUUID().slice(0, 8)}`;

export function tmuxSendArgs(
  target: string,
  part: TmuxInputPart,
): [args: readonly string[], input?: string] {
  switch (part.type) {
    case 'text':
      return [['send-keys', '-t', target, '-H', ...hexBytes(part.text)]];
    case 'paste':
      return [['load-buffer', '-b', pasteBuffer, '-'], part.text.replace(/\r\n?/g, '\n')];
    case 'key':
      if (!tmuxKeyAllowed(part.key)) {
        throw new Error('key not allowed');
      }
      return [['send-keys', '-t', target, part.key]];
  }
}

function hexBytes(text: string): string[] {
  return [...Buffer.from(text, 'utf8')].map((byte) => byte.toString(16).padStart(2, '0'));
}

export function mentionsTmux(input: unknown): boolean {
  return /\btmux\b|\bcc-cloud\b|\bclaude\b[^\n]*\s--cloud\b/.test(inputText(input));
}

export function tmuxNamesIn(input: unknown): string[] {
  const names: string[] = [];
  const pattern =
    /\btmux\b[^\n;&|]*?\bnew(?:-session)?\b[^\n;&|]*?\s-[A-Za-z]*s\s*(?:'([^']+)'|"([^"]+)"|([^\s'";&|]+))/g;
  for (const match of inputText(input).matchAll(pattern)) {
    const name = match[1] ?? match[2] ?? match[3];
    if (name !== undefined && name.length > 0 && name.length <= 200) {
      names.push(name.replace(/[.:]/g, '_'));
    }
  }
  return names;
}

function inputText(input: unknown): string {
  if (typeof input === 'string') {
    return input.slice(0, 20_000);
  }
  try {
    return (JSON.stringify(input) ?? '').replace(/\\"/g, '"').slice(0, 20_000);
  } catch {
    return '';
  }
}

const escape = String.fromCharCode(27);
const bell = String.fromCharCode(7);
const sgrAt = new RegExp(`^${escape}\\[[0-9;:]*m`);
const csiAt = new RegExp(`^${escape}\\[[0-?]*[ -/]*[@-~]`);
const stringAt = new RegExp(`^${escape}[\\]PX^_][\\s\\S]*?(?:${bell}|${escape}\\\\)`);
const sgrSplit = new RegExp(`(${escape}\\[[0-9;:]*m)`);
const sgrAll = new RegExp(`${escape}\\[[0-9;:]*m`, 'g');

export function terminalText(
  raw: string,
  maxBytes: number = tmuxFrameMaxBytes,
): { readonly text: string; readonly truncated: boolean } {
  const kept: string[] = [];
  for (const line of raw.replace(/\r\n/g, '\n').split('\n')) {
    let out = '';
    for (let at = 0; at < line.length;) {
      const char = line[at] ?? '';
      if (char === escape) {
        const sgr = sgrAt.exec(line.slice(at, at + 64));
        if (sgr !== null) {
          out += sgr[0];
          at += sgr[0].length;
          continue;
        }
        const csi = csiAt.exec(line.slice(at, at + 64));
        const osc = stringAt.exec(line.slice(at, at + 4_096));
        at += csi?.[0].length ?? osc?.[0].length ?? 2;
        continue;
      }
      out += char;
      at += 1;
    }
    kept.push(visible(out));
  }
  while (kept.length > 0 && stripSgr(kept.at(-1) ?? '').trim() === '') {
    kept.pop();
  }
  let text = kept.join('\n');
  let truncated = false;
  while (Buffer.byteLength(text, 'utf8') > maxBytes) {
    const cut = text.indexOf('\n', Math.floor(text.length / 8));
    text = cut < 0 ? text.slice(-Math.floor(maxBytes / 4)) : text.slice(cut + 1);
    truncated = true;
  }
  return { text, truncated };
}

function visible(line: string): string {
  return line
    .split(sgrSplit)
    .map((part) =>
      part.startsWith(escape)
        ? part
        : [...part.replace(/[\p{Cf}\p{Co}\p{Cs}]/gu, '')]
            .filter((char) => {
              const code = char.charCodeAt(0);
              return code === 9 || (code > 31 && code !== 127 && (code < 0x80 || code > 0x9f));
            })
            .join(''),
    )
    .join('');
}

function stripSgr(line: string): string {
  return line.replace(sgrAll, '');
}

export function lastLineOf(raw: string): string | null {
  const lines = terminalText(raw).text.split('\n').map(stripSgr);
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = printable(lines[index] ?? '');
    if (line.length > 0) {
      return line.length > activityLineMax ? `${line.slice(0, activityLineMax - 1)}…` : line;
    }
  }
  return null;
}

export type TmuxRecord = {
  readonly turnId?: string;
  readonly worker?: string;
  readonly key: string;
  readonly sessionId: string;
  readonly name: string;
  botId: string | null;
  mappedBy: 'tool-call' | 'turn-diff' | 'none';
  readonly createdAt: number;
  activityAt: number;
  windows: number;
  attached: boolean;
  panePids: readonly number[];
  endedAt: number | null;
  exitCode: number | null;
  lastLine: string | null;
};

export type TmuxSessionsOptions = {
  readonly taskPanes?: boolean;
  readonly turnId?: (botId: string, signal: AbortSignal) => string | undefined;
  readonly probe?: TmuxProbe;
  readonly alive?: (pids: readonly number[]) => Promise<ReadonlySet<number>>;
  readonly clock?: () => number;
  readonly checkDelaysMs?: readonly number[];
  readonly aliveEveryMs?: number;
  readonly watchEveryMs?: number;
  readonly log?: (line: string) => void;
};

export type TmuxTurn = {
  toolInput(input: unknown): void;
  end(): void;
};

type OpenTurn = { readonly botId: string; before: ReadonlySet<string> | null };

const namedKeptMs = 10 * 60_000;

export class TmuxSessions {
  private readonly probe: TmuxProbe;
  private readonly alive: ((pids: readonly number[]) => Promise<ReadonlySet<number>>) | null;
  private readonly clock: () => number;
  private readonly checkDelaysMs: readonly number[];
  private readonly aliveEveryMs: number;
  private readonly watchEveryMs: number;
  private readonly log: (line: string) => void;
  private readonly records = new Map<string, TmuxRecord>();
  private readonly named = new Map<string, { botId: string; at: number }>();
  private readonly turns = new Set<OpenTurn>();
  private readonly listeners = new Set<() => void>();
  private readonly timers = new Set<NodeJS.Timeout>();
  private lastTmuxCaller: string | null = null;
  private refreshing: Promise<void> | null = null;
  private again = false;
  private aliveTimer: NodeJS.Timeout | null = null;
  private watchTimer: NodeJS.Timeout | null = null;
  private watchers = 0;
  private hasTmux: boolean | null = null;
  private closed = false;
  private sending: Promise<void> = Promise.resolve();

  private readonly taskPrefix = 'fauve-' + randomUUID().slice(0, 8) + '-';
  private readonly tasks = new Map<
    string,
    { botId: string; turnId: string; pane: TaskPane; worker?: string }
  >();

  constructor(private readonly options: TmuxSessionsOptions = {}) {
    this.probe = options.probe ?? hostTmuxProbe();
    this.alive = options.alive ?? null;
    this.clock = options.clock ?? Date.now;
    this.checkDelaysMs = options.checkDelaysMs ?? [1_500, 4_000];
    this.aliveEveryMs = options.aliveEveryMs ?? 5_000;
    this.watchEveryMs = options.watchEveryMs ?? 2_000;
    this.log = options.log ?? (() => undefined);
  }

  async available(): Promise<boolean> {
    this.hasTmux ??= await this.probe.available().catch(() => false);
    return this.hasTmux;
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  list(): readonly TmuxRecord[] {
    this.prune();
    return [...this.records.values()].sort((a, b) => b.createdAt - a.createdAt);
  }

  record(key: string): TmuxRecord | null {
    return this.records.get(key) ?? null;
  }

  worker(botId: string, signal: AbortSignal | undefined, label: string): WorkerPane | undefined {
    if (
      !this.options.taskPanes ||
      this.closed ||
      !signal ||
      signal.aborted ||
      !this.probe.startTask
    )
      return;
    const turnId = this.options.turnId?.(botId, signal);
    if (!turnId) return;
    const name = this.taskPrefix + 'coder-' + randomUUID().slice(0, 12);
    const pane = workerPane(
      async (args) => {
        if (!this.tasks.has(name)) return false;
        const ok = await this.probe.startTask!(name, args);
        void this.refresh();
        return ok;
      },
      () => {
        this.tasks.delete(name);
        void this.refresh();
      },
    );
    this.tasks.set(name, { botId, turnId, pane, worker: label });
    return pane;
  }

  task(botId: string, signal?: AbortSignal): TaskPane | undefined {
    if (
      !this.options.taskPanes ||
      this.closed ||
      !signal ||
      signal.aborted ||
      !this.probe.startTask
    )
      return;
    const turnId = this.options.turnId?.(botId, signal);
    if (!turnId) return;
    const name = this.taskPrefix + turnId.slice(0, 12);
    if (this.tasks.has(name)) return;
    const pane = taskPane(
      async (args) => {
        if (!(await this.available()) || !this.tasks.has(name)) return false;
        return this.probe.startTask!(name, args);
      },
      () => void this.refresh(),
    );
    const close = () => {
      if (!this.tasks.delete(name)) return;
      signal.removeEventListener('abort', close);
      pane.close();
      void this.refresh();
    };
    const task = { write: pane.write, close };
    this.tasks.set(name, { botId, turnId, pane: task });
    signal.addEventListener('abort', close, { once: true });
    pane.write('Agent session started');
    return task;
  }

  turn(botId: string): TmuxTurn {
    const open: OpenTurn = { botId, before: null };
    let ended = false;
    let started: Promise<void> = Promise.resolve();
    if (!this.closed) {
      this.turns.add(open);
      started = this.snapshot().then((keys) => {
        open.before = keys;
      });
    }
    return {
      toolInput: (input) => {
        if (ended || this.closed || !mentionsTmux(input)) {
          return;
        }
        this.lastTmuxCaller = botId;
        for (const name of tmuxNamesIn(input)) {
          this.named.set(name, { botId, at: this.clock() });
        }
        for (const delay of this.checkDelaysMs) {
          const timer = setTimeout(() => {
            this.timers.delete(timer);
            void this.refresh();
          }, delay);
          timer.unref();
          this.timers.add(timer);
        }
      },
      end: () => {
        if (ended) {
          return;
        }
        ended = true;
        void started
          .then(() => this.refresh(open))
          .finally(() => {
            this.turns.delete(open);
          });
      },
    };
  }

  watch(): () => void {
    this.watchers += 1;
    if (this.watchTimer === null && !this.closed) {
      this.watchTimer = setInterval(() => void this.refresh(), this.watchEveryMs);
      this.watchTimer.unref();
    }
    let left = false;
    return () => {
      if (left) {
        return;
      }
      left = true;
      this.watchers -= 1;
      if (this.watchers <= 0 && this.watchTimer !== null) {
        clearInterval(this.watchTimer);
        this.watchTimer = null;
      }
    };
  }

  async readLastLines(): Promise<void> {
    const live = [...this.records.values()].filter((record) => record.endedAt === null);
    await Promise.all(
      live.slice(0, 20).map(async (record) => {
        const pane = await this.probe.capture(record.sessionId, false).catch(() => null);
        if (pane !== null) {
          record.lastLine = lastLineOf(pane);
        }
      }),
    );
  }

  async capture(key: string): Promise<{ text: string; truncated: boolean } | null> {
    const record = this.records.get(key);
    if (record === undefined || record.endedAt !== null) {
      return null;
    }
    const pane = await this.probe.capture(record.sessionId, true).catch(() => null);
    if (pane === null) {
      void this.refresh();
      return null;
    }
    const shown = terminalText(pane);
    record.lastLine = lastLineOf(pane);
    return shown;
  }

  async plainPane(key: string): Promise<string | null> {
    const record = this.records.get(key);
    if (record === undefined || record.endedAt !== null) {
      return null;
    }
    return this.probe.capture(record.sessionId, false).catch(() => null);
  }

  async panePath(key: string): Promise<string | null> {
    const record = this.records.get(key);
    if (record === undefined || record.endedAt !== null || this.probe.path === undefined) {
      return null;
    }
    return this.probe.path(record.sessionId).catch(() => null);
  }

  async send(
    key: string,
    parts: readonly TmuxInputPart[],
  ): Promise<'sent' | 'unknown' | 'not-steerable' | 'failed'> {
    const turn = this.sending.then(() => this.sendNow(key, parts));
    this.sending = turn.then(
      () => undefined,
      () => undefined,
    );
    return turn;
  }

  private async sendNow(
    key: string,
    parts: readonly TmuxInputPart[],
  ): Promise<'sent' | 'unknown' | 'not-steerable' | 'failed'> {
    const record = this.records.get(key);
    if (record === undefined) {
      return 'unknown';
    }
    if (record.turnId || !tmuxSteerable(this.stateOf(record))) {
      return 'not-steerable';
    }
    const sent = await this.probe.send(record.sessionId, parts).catch(() => false);
    if (sent) {
      return 'sent';
    }
    await this.refresh();
    return record.endedAt !== null ? 'not-steerable' : 'failed';
  }

  stateOf(record: TmuxRecord, now: number = this.clock()): ReturnType<typeof activityStateOf> {
    return activityStateOf({
      startedAt: record.createdAt,
      lastOutputAt: record.activityAt,
      endedAt: record.endedAt,
      now,
    });
  }

  refresh(turn?: OpenTurn): Promise<void> {
    if (this.closed) {
      return Promise.resolve();
    }
    if (this.refreshing !== null) {
      if (turn === undefined) {
        this.again = true;
        return this.refreshing;
      }
      return this.refreshing.then(() => this.refresh(turn));
    }
    this.refreshing = this.listOnce(turn).finally(() => {
      this.refreshing = null;
      if (this.again) {
        this.again = false;
        void this.refresh();
      }
    });
    return this.refreshing;
  }

  close(): void {
    this.closed = true;
    for (const task of this.tasks.values()) task.pane.close();
    for (const timer of this.timers) {
      clearTimeout(timer);
    }
    this.timers.clear();
    if (this.aliveTimer !== null) {
      clearInterval(this.aliveTimer);
      this.aliveTimer = null;
    }
    if (this.watchTimer !== null) {
      clearInterval(this.watchTimer);
      this.watchTimer = null;
    }
    this.listeners.clear();
  }

  private async snapshot(): Promise<ReadonlySet<string>> {
    if (!(await this.available())) {
      return new Set();
    }
    const rows = await this.probe.list().catch(() => []);
    return new Set(rows.map(keyOf));
  }

  private async listOnce(turn?: OpenTurn): Promise<void> {
    if (!(await this.available())) {
      return;
    }
    let rows: readonly TmuxSessionRow[];
    try {
      rows = await this.probe.list();
    } catch (error) {
      this.log(`tmux: list failed: ${printable(String(error))}`);
      return;
    }
    if (this.closed) {
      return;
    }
    const now = this.clock();
    let changed = false;
    const seen = new Set<string>();
    for (const [name, mark] of [...this.named]) {
      if (now - mark.at > namedKeptMs) {
        this.named.delete(name);
      }
    }
    for (const row of rows) {
      const key = keyOf(row);
      seen.add(key);
      let record = this.records.get(key);
      const task = this.tasks.get(row.name);
      if (!task && row.name.startsWith(this.taskPrefix) && !record) continue;
      if (
        record === undefined ||
        (record.endedAt !== null && !row.dead) ||
        (record.name !== row.name && (task || record.turnId))
      ) {
        record = {
          ...(task ? { turnId: task.turnId, worker: task.worker } : {}),
          key,
          sessionId: row.id,
          name: row.name,
          botId: task?.botId ?? null,
          mappedBy: task ? 'turn-diff' : 'none',
          createdAt: row.createdAt,
          activityAt: row.activityAt,
          windows: row.windows,
          attached: row.attached,
          panePids: row.panePids,
          endedAt: null,
          exitCode: null,
          lastLine: null,
        };
        this.records.set(key, record);
        changed = true;
      } else {
        record.windows = row.windows;
        record.attached = row.attached;
        record.activityAt = row.activityAt;
        record.panePids = row.panePids;
      }
      if (record.botId === null) {
        changed = this.claim(record, turn) || changed;
      }
      if (row.dead && record.endedAt === null) {
        record.endedAt = now;
        record.exitCode = row.deadStatus;
        changed = true;
      }
    }
    for (const record of this.records.values()) {
      if (record.endedAt === null && !seen.has(record.key)) {
        record.endedAt = now;
        changed = true;
        this.log(`tmux: session "${record.name}" ended`);
      }
    }
    changed = this.prune() || changed;
    this.checkAlive();
    if (changed) {
      this.tell();
    }
  }

  private claim(record: TmuxRecord, ending: OpenTurn | undefined): boolean {
    const named = this.named.get(record.name);
    if (named !== undefined) {
      record.botId = named.botId;
      record.mappedBy = 'tool-call';
      this.named.delete(record.name);
      this.log(`tmux: session "${record.name}" is ${named.botId}'s (tool call)`);
      return true;
    }
    const fresh = (turn: OpenTurn): boolean => turn.before !== null && !turn.before.has(record.key);
    let owner: string | null = null;
    if (ending !== undefined && fresh(ending)) {
      owner = ending.botId;
    } else {
      const open = [...this.turns].filter(fresh);
      const bots = new Set(open.map((turn) => turn.botId));
      if (bots.size === 1) {
        owner = open[0]?.botId ?? null;
      } else if (this.lastTmuxCaller !== null && bots.has(this.lastTmuxCaller)) {
        owner = this.lastTmuxCaller;
      }
    }
    if (owner === null) {
      return false;
    }
    record.botId = owner;
    record.mappedBy = 'turn-diff';
    this.log(`tmux: session "${record.name}" is ${owner}'s (appeared during its turn)`);
    return true;
  }

  private prune(): boolean {
    const now = this.clock();
    let changed = false;
    for (const [key, record] of this.records) {
      if (activityExpired(record.endedAt, now)) {
        this.records.delete(key);
        changed = true;
      }
    }
    return changed;
  }

  private checkAlive(): void {
    const live = [...this.records.values()].filter((record) => record.endedAt === null);
    if (live.length === 0 || this.alive === null || this.closed) {
      if (this.aliveTimer !== null) {
        clearInterval(this.aliveTimer);
        this.aliveTimer = null;
      }
      return;
    }
    if (this.aliveTimer !== null) {
      return;
    }
    const alive = this.alive;
    this.aliveTimer = setInterval(() => {
      const watched = [...this.records.values()].filter((record) => record.endedAt === null);
      const pids = watched.flatMap((record) => [...record.panePids]);
      void alive(pids)
        .then((running) => {
          if (watched.some((record) => !record.panePids.some((pid) => running.has(pid)))) {
            void this.refresh();
          }
        })
        .catch(() => undefined);
    }, this.aliveEveryMs);
    this.aliveTimer.unref();
  }

  private tell(): void {
    for (const listener of [...this.listeners]) {
      try {
        listener();
      } catch {
        // A listener's failure never reaches the tracker.
      }
    }
  }
}

function keyOf(row: Pick<TmuxSessionRow, 'id' | 'createdAt'>): string {
  return `${row.id}@${Math.floor(row.createdAt / 1000)}`;
}
