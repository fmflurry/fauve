import { knownAgents } from './agent-catalog.js';
import { BotTurns } from './bot-turns.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ActivityHub, jobItem, tmuxItem } from './activity.js';
import type { TrackedJob } from './background-jobs.js';
import { GolemQueue, type QueueTurns } from './golem-queue.js';
import { PrWatcher } from './pr-watch.js';
import {
  hostTmuxProbe,
  TmuxSessions,
  type TmuxRecord,
  type TmuxSessionRow,
} from './tmux-sessions.js';

const now = Date.parse('2026-12-09T10:00:00.000Z');

function turnsOf(busy: Set<string>): QueueTurns {
  return { has: (botId) => busy.has(botId), onWorking: () => () => undefined };
}

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  vi.useRealTimers();
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

describe('activity items', () => {
  it('shows a tmux session through its life', () => {
    const record: TmuxRecord = {
      key: '$1@1',
      sessionId: '$1',
      name: 'golem-build',
      botId: 'a',
      mappedBy: 'tool-call',
      createdAt: now - 5_000,
      activityAt: now - 5_000,
      windows: 1,
      attached: false,
      panePids: [10],
      endedAt: null,
      exitCode: null,
      lastLine: null,
    };
    expect(tmuxItem(record, now)).toMatchObject({
      id: 'tmux:$1@1',
      kind: 'tmux',
      state: 'detected',
      lastOutputAt: null,
    });
    expect(tmuxItem({ ...record, activityAt: now - 1_000 }, now).state).toBe('running');
    expect(tmuxItem({ ...record, activityAt: now - 1_000 }, now + 61_000).state).toBe('idle');
    expect(tmuxItem({ ...record, endedAt: now, exitCode: 1 }, now)).toMatchObject({
      state: 'ended',
      exitCode: 1,
      endedAt: new Date(now).toISOString(),
    });
  });

  it('shows a job with its command, pid, exit code, and last line', () => {
    const job: TrackedJob = {
      agentPid: 1,
      rootPid: 4242,
      command: 'pnpm test',
      pids: new Set([4242]),
      outputFile: '/tmp/out.log',
      startedAt: now - 10_000,
      endedAt: now,
      end: { code: 1, signal: null },
      done: true,
    };
    expect(jobItem('a', job, 'RUN\nTests 3 failed\n', now - 2_000, now)).toMatchObject({
      kind: 'job',
      botId: 'a',
      label: 'pnpm test',
      state: 'ended',
      exitCode: 1,
      lastLine: 'Tests 3 failed',
      job: { command: 'pnpm test', pid: 4242, signal: null },
    });
    expect(
      jobItem('a', { ...job, done: false, end: null, endedAt: null }, null, null, now),
    ).toMatchObject({ state: 'detected', exitCode: null, lastLine: null });
  });
});

describe('ActivityHub', () => {
  it('keeps concurrent panes on the same golem separate through cancellation', async (context) => {
    const probe = hostTmuxProbe('tmux', `fauve-parallel-${process.pid}`);
    if (!(await probe.available())) return context.skip();
    const turns = new BotTurns();
    const tmux = new TmuxSessions({
      probe,
      taskPanes: true,
      turnId: (id, signal) => turns.idFor(id, signal),
    });
    const queue = new GolemQueue(turns);
    const hub = new ActivityHub({
      turns,
      tmux,
      queue,
      jobs: null,
      watcher: null,
      busy: () => true,
      golemOf: () => null,
      golemName: () => null,
    });
    cleanups.push(() => {
      hub.close();
      queue.close();
      tmux.close();
    });
    function launch(label: string) {
      const stop = new AbortController();
      turns.join('a', stop, { kind: 'ask', label });
      tmux.task('a', stop.signal)?.write(label + ' running');
      return turns.idFor('a', stop.signal)!;
    }
    const first = launch('First');
    const second = launch('Second');
    await vi.waitFor(
      async () => {
        const { items } = await hub.list();
        expect(items).toHaveLength(2);
        expect(items.find((i) => i.tmux?.turnId === first)?.lastLine).toContain('First running');
        expect(items.find((i) => i.tmux?.turnId === second)?.lastLine).toContain('Second running');
      },
      { timeout: 3000 },
    );
    expect(hub.counts().golems).toEqual([{ botId: 'a', running: 2 }]);
    turns.stop('a', first);
    await vi.waitFor(async () => expect(await probe.list()).toHaveLength(1));
    expect((await hub.list()).items).toMatchObject([{ tmux: { turnId: second } }]);
    turns.stop('a', second);
    await vi.waitFor(async () => expect(await probe.list()).toHaveLength(0));
  });

  it('lists queued runs with why they wait, and PR watches, and counts only live work', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-activity-'));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));
    const busy = new Set(['a']);
    const queue = new GolemQueue(turnsOf(busy));
    let release: () => void = () => undefined;
    queue.enqueue('b', {
      kind: 'routine',
      label: 'Nightly tests',
      run: () => new Promise<void>((resolve) => (release = resolve)),
    });
    queue.enqueue('a', { kind: 'watch', label: 'PR #12 is green', run: async () => undefined });
    queue.enqueue('a', { kind: 'handoff', label: 'Ask Shipper', run: async () => undefined });
    const watcher = new PrWatcher({
      repo: 'o/r',
      source: { listOpen: async () => [], get: async () => null, merge: async () => undefined },
      stateFile: path.join(dir, 'pr.json'),
      shipper: 'Shipper',
      dev: 'Dev',
      deliver: () => true,
    });
    watcher.register({ pr: 12, golem: 'Dev', note: 'Merge when green' });
    const hub = new ActivityHub({
      jobs: null,
      queue,
      watcher,
      tmux: null,
      busy: (botId) => busy.has(botId),
      golemOf: (ref) => (ref === 'Dev' ? 'a' : null),
      golemName: (botId) => (botId === 'a' ? 'Dev' : 'Ops'),
    });
    const list = await hub.list();
    expect(list.tmux).toBe(false);
    const shown = list.items.map(({ kind, botId, label, state, queued, pr }) => ({
      kind,
      botId,
      label,
      state,
      why: queued?.reason ?? pr?.reason,
    }));
    expect(shown[0]).toEqual({
      kind: 'queued',
      botId: 'b',
      label: 'Routine: Nightly tests',
      state: 'running',
      why: 'Runs now',
    });
    expect(shown.slice(1)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: 'PR watcher: PR #12 is green', state: 'waiting' }),
        expect.objectContaining({ label: 'Handoff: Ask Shipper', state: 'waiting' }),
        {
          kind: 'pr',
          botId: 'a',
          label: 'PR #12',
          state: 'waiting',
          why: 'Watches its checks, reviews, and merge',
        },
      ]),
    );
    expect(shown).toHaveLength(4);
    const waiting = list.items.filter((item) => item.kind === 'queued' && item.botId === 'a');
    expect(waiting.map((item) => item.queued?.reason).sort()).toEqual([
      'Waits behind 2 runs of Dev',
      'Waits for Dev to finish its current turn',
    ]);
    expect(hub.counts()).toEqual({
      type: 'activity.changed',
      golems: [{ botId: 'b', running: 1 }],
      other: 0,
    });
    release();
    hub.close();
    queue.close();
  });

  it('tells a change once, after the changes that came together settled', async () => {
    vi.useFakeTimers();
    const queue = new GolemQueue(turnsOf(new Set(['a'])));
    const hub = new ActivityHub({
      jobs: null,
      queue,
      watcher: null,
      tmux: null,
      busy: () => true,
      golemOf: () => null,
      golemName: () => null,
      settleMs: 100,
    });
    const heard = vi.fn();
    hub.onChange(heard);
    queue.enqueue('a', { kind: 'routine', label: 'one', run: async () => undefined });
    queue.enqueue('a', { kind: 'routine', label: 'two', run: async () => undefined });
    await vi.advanceTimersByTimeAsync(100);
    expect(heard).toHaveBeenCalledTimes(1);
    queue.forget('nobody');
    await vi.advanceTimersByTimeAsync(100);
    expect(heard).toHaveBeenCalledTimes(1);
    hub.close();
    queue.close();
  });

  it('counts only running work: idle, starting, and ended sessions show no badge (ADR 0267)', async () => {
    let clock = now;
    const rows: TmuxSessionRow[] = [];
    const tmux = new TmuxSessions({
      probe: {
        available: async () => true,
        list: async () => [...rows],
        capture: async () => '',
        send: async () => true,
      },
      clock: () => clock,
    });
    const session = (id: string, patch: Partial<TmuxSessionRow>): TmuxSessionRow => ({
      id,
      name: `s${id}`,
      createdAt: now - 600_000,
      activityAt: now - 300_000,
      windows: 1,
      attached: false,
      panePids: [],
      deadStatus: null,
      dead: false,
      ...patch,
    });
    rows.push(session('$1', {}), session('$2', {}), session('$3', {}), session('$4', {}));
    const queue = new GolemQueue(turnsOf(new Set()));
    const hub = new ActivityHub({
      jobs: null,
      queue,
      watcher: null,
      tmux,
      busy: () => false,
      golemOf: () => null,
      golemName: () => null,
      clock: () => clock,
      settleMs: 10,
      tickMs: 1_000,
    });
    await tmux.refresh();
    expect(hub.counts()).toEqual({ type: 'activity.changed', golems: [], other: 0 });

    rows[0] = session('$1', { activityAt: now - 1_000 });
    rows.push(session('$5', { createdAt: now - 2_000, activityAt: now - 2_000 }));
    await tmux.refresh();
    expect(hub.counts()).toEqual({ type: 'activity.changed', golems: [], other: 1 });
    expect(hub.items().map((item) => item.state)).toEqual(
      expect.arrayContaining(['running', 'detected', 'idle', 'idle', 'idle']),
    );

    clock = now + 61_000;
    expect(hub.counts().other).toBe(0);
    hub.close();
    tmux.close();
    queue.close();
  });

  it('tells the owner when work goes idle, with no event but time (ADR 0267)', async () => {
    vi.useFakeTimers();
    let clock = now;
    const rows: TmuxSessionRow[] = [
      {
        id: '$1',
        name: 'build',
        createdAt: now - 60_000,
        activityAt: now - 1_000,
        windows: 1,
        attached: false,
        panePids: [],
        deadStatus: null,
        dead: false,
      },
    ];
    let lists = 0;
    const tmux = new TmuxSessions({
      probe: {
        available: async () => true,
        list: async () => {
          lists += 1;
          return [...rows];
        },
        capture: async () => '',
        send: async () => true,
      },
      clock: () => clock,
    });
    await tmux.refresh();
    const queue = new GolemQueue(turnsOf(new Set()));
    const hub = new ActivityHub({
      jobs: null,
      queue,
      watcher: null,
      tmux,
      busy: () => false,
      golemOf: () => null,
      golemName: () => null,
      clock: () => clock,
      settleMs: 10,
      tickMs: 1_000,
    });
    expect(hub.counts().other).toBe(1);
    const before = lists;
    await vi.advanceTimersByTimeAsync(3_000);
    expect(lists).toBe(before);

    const heard = vi.fn();
    const leave = hub.onChange(heard);
    clock = now + 61_000;
    await vi.advanceTimersByTimeAsync(1_100);
    expect(heard).toHaveBeenLastCalledWith({ type: 'activity.changed', golems: [], other: 0 });

    rows[0] = { ...rows[0]!, activityAt: clock };
    await vi.advanceTimersByTimeAsync(1_100);
    expect(heard).toHaveBeenLastCalledWith({ type: 'activity.changed', golems: [], other: 1 });

    leave();
    const after = lists;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(lists).toBe(after);
    hub.close();
    tmux.close();
    queue.close();
  });
});

it.each(knownAgents.map((agent) => agent.id))(
  'shows %s activity without a tmux pane',
  async (provider) => {
    const turns = new BotTurns();
    const hub = new ActivityHub({
      turns,
      provider: () => provider,
      jobs: null,
      queue: new GolemQueue(turns),
      watcher: null,
      tmux: null,
      busy: () => true,
      golemOf: () => null,
      golemName: () => null,
    });
    const leave = turns.join('a', new AbortController(), {
      kind: 'chat',
      label: 'run',
      status: 'Reading files',
    });
    expect((await hub.list()).items).toMatchObject([
      { kind: 'agent', botId: 'a', label: provider + ' · run', lastLine: 'Reading files' },
    ]);
    leave();
    expect((await hub.list()).items).toEqual([]);
    hub.close();
  },
);
