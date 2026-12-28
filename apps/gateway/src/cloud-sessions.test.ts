import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseActivityList } from '@fauve/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ActivityHub } from './activity.js';
import {
  CloudSessions,
  cloudItem,
  githubRepoOf,
  isCloudLauncher,
  parseCloudLaunch,
  prFromGh,
  readCloudSessions,
  type CloudPr,
  type CloudSessionEntry,
} from './cloud-sessions.js';
import { GolemQueue } from './golem-queue.js';
import {
  TmuxSessions,
  hostTmuxProbe,
  mentionsTmux,
  type TmuxProbe,
  type TmuxSessionRow,
} from './tmux-sessions.js';

const esc = String.fromCharCode(27);
const id = 'session_01EXtVQXVt3mzXhH5t3BDduH';

const launcherOutput = [
  '$ claude --cloud "Fix the flaky upload test"',
  `${esc}[32m✓${esc}[0m Created cloud session: Fix the flaky upload test`,
  `  View: https://claude.ai/code/${id}?from=cli`,
  `  Resume with: claude --teleport ${id}`,
  '',
].join('\n');

const tmpDirs: string[] = [];
function tempFile(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'fauve-cloud-'));
  tmpDirs.push(dir);
  return path.join(dir, 'cloud-sessions.json');
}

afterEach(() => {
  vi.useRealTimers();
  for (const dir of tmpDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('the launcher output', () => {
  it('reads the title, the page, and the id, colours and indentation aside', () => {
    expect(parseCloudLaunch(launcherOutput)).toEqual({
      sessionId: id,
      title: 'Fix the flaky upload test',
      url: `https://claude.ai/code/${id}?from=cli`,
    });
  });

  it('waits for the id: nothing is registered before the CLI printed it', () => {
    expect(parseCloudLaunch('$ claude --cloud "x"\nConnecting…')).toBeNull();
    expect(parseCloudLaunch('Created cloud session: Only a title')).toBeNull();
  });

  it('takes the id from the resume line when the page is not printed yet', () => {
    expect(parseCloudLaunch(`Resume with: claude --teleport ${id}`)).toEqual({
      sessionId: id,
      title: null,
      url: `https://claude.ai/code/${id}`,
    });
  });

  it('never keeps a page that is not claude.ai/code of that same session', () => {
    const forged = parseCloudLaunch(
      `View: https://evil.example/code/${id}\nResume with: claude --teleport ${id}`,
    );
    expect(forged?.url).toBe(`https://claude.ai/code/${id}`);
    const other = parseCloudLaunch(
      `View: https://claude.ai/code/session_otherOne123\nResume with: claude --teleport ${id}`,
    );
    expect(other).toMatchObject({ sessionId: 'session_otherOne123' });
    expect(parseCloudLaunch('View: https://claude.ai/code/session_x')).toBeNull();
  });

  it('knows a launcher by its tmux name, and wakes the tracker on cc-cloud calls', () => {
    expect(isCloudLauncher('cc-cloud-1796824642')).toBe(true);
    expect(isCloudLauncher('cc-cloud-build')).toBe(false);
    expect(isCloudLauncher('golem-build')).toBe(false);
    expect(mentionsTmux({ command: './cc-cloud.sh "Fix the test" examples/fauve' })).toBe(true);
    expect(mentionsTmux({ command: 'claude --cloud "Fix it"' })).toBe(true);
    expect(mentionsTmux({ command: 'echo cloudy' })).toBe(false);
  });

  it('reads owner/name from a GitHub remote only', () => {
    expect(githubRepoOf('https://github.com/examples/fauve.git\n')).toBe('examples/fauve');
    expect(githubRepoOf('git@github.com:examples/fauve.git')).toBe('examples/fauve');
    expect(githubRepoOf('https://gitlab.com/a/b.git')).toBeNull();
    for (const remote of [
      'https://x-access-token:abc@github.com/team/api.git',
      'https://github.com/team/api/',
      'ssh://git@github.com/team/api.git',
      'git@work.github.com:team/api.git',
      'github.com:team/api',
    ]) {
      expect(githubRepoOf(remote)).toBe('team/api');
    }
    for (const remote of [
      'https://evilgithub.com/team/api.git',
      'https://example.com/github.com/team/api.git',
      'git@example.com:github.com/team/api.git',
      '/srv/github.com/team/api.git',
    ]) {
      expect(githubRepoOf(remote)).toBeNull();
    }
  });
});

describe('the linked pull request', () => {
  it('keeps the PR whose body names the session, and maps its state', () => {
    const rows = [
      { number: 7, url: 'https://github.com/o/r/pull/7', state: 'OPEN', title: 'x', body: 'no' },
      {
        number: 9,
        url: 'https://github.com/o/r/pull/9',
        state: 'MERGED',
        title: 'fix: flaky upload',
        body: `https://claude.ai/code/${id}`,
      },
    ];
    expect(prFromGh(JSON.stringify(rows), id)).toEqual({
      number: 9,
      url: 'https://github.com/o/r/pull/9',
      state: 'merged',
      title: 'fix: flaky upload',
    });
    expect(prFromGh('not json', id)).toBeNull();
    expect(prFromGh(JSON.stringify([{ ...rows[1], url: 'javascript:alert(1)' }]), id)).toBeNull();
  });
});

describe('a cloud session as a work item', () => {
  const entry: CloudSessionEntry = {
    sessionId: id,
    title: 'Fix the flaky upload test',
    url: `https://claude.ai/code/${id}`,
    repo: 'examples/fauve',
    botId: 'golem-a',
    startedAt: new Date(1_000_000).toISOString(),
    source: 'tmux',
    tmuxKey: '$4@1000',
    tmuxName: 'cc-cloud-1000',
    pr: null,
    prCheckedAt: null,
    finishedAt: null,
  };

  it('has an unknown status, never live, while nothing tells it', () => {
    const item = cloudItem(entry, 1_000_000 + 60_000);
    expect(item).toMatchObject({
      kind: 'cloud',
      state: 'unknown',
      botId: 'golem-a',
      cloud: { status: 'unknown', pr: null, repo: 'examples/fauve' },
    });
    expect(
      parseActivityList({ items: [item], at: new Date().toISOString(), tmux: true }).success,
    ).toBe(true);
  });

  it('shows an open PR without inventing a status, and a merged one as finished', () => {
    const open: CloudPr = {
      number: 9,
      url: 'https://github.com/o/r/pull/9',
      state: 'open',
      title: 't',
    };
    expect(cloudItem({ ...entry, pr: open }, 1_100_000)).toMatchObject({
      state: 'unknown',
      lastLine: 'PR #9 open · t',
      cloud: { status: 'unknown', pr: open },
    });
    const merged = { ...open, state: 'merged' as const };
    expect(
      cloudItem({ ...entry, pr: merged, finishedAt: new Date(1_100_000).toISOString() }, 1_200_000),
    ).toMatchObject({ state: 'ended', cloud: { status: 'finished' } });
  });

  it('leaves the list a day after it started, or ten minutes after it finished', () => {
    expect(cloudItem(entry, 1_000_000 + 24 * 3_600_000)).toBeNull();
    const finished = { ...entry, finishedAt: new Date(2_000_000).toISOString() };
    expect(cloudItem(finished, 2_000_000 + 9 * 60_000)).not.toBeNull();
    expect(cloudItem(finished, 2_000_000 + 10 * 60_000)).toBeNull();
  });
});

function row(sessionId: string, name: string, patch: Partial<TmuxSessionRow> = {}): TmuxSessionRow {
  return {
    id: sessionId,
    name,
    createdAt: 1_700_000_000_000,
    activityAt: 1_700_000_000_000,
    windows: 1,
    attached: false,
    panePids: [4242],
    deadStatus: null,
    dead: false,
    ...patch,
  };
}

function fakeTmux(): TmuxProbe & { sessions: TmuxSessionRow[]; panes: Map<string, string> } {
  const sessions: TmuxSessionRow[] = [];
  const panes = new Map<string, string>();
  return {
    sessions,
    panes,
    available: async () => true,
    list: async () => [...sessions],
    capture: async (sessionId) =>
      sessions.some((one) => one.id === sessionId) ? (panes.get(sessionId) ?? '') : null,
    path: async () => '/data/workspace/golem-w/repo',
  };
}

describe('CloudSessions', () => {
  it('registers a launcher once its pane printed the session, and keeps it after tmux ends', async () => {
    vi.useFakeTimers();
    const now = 1_700_000_010_000;
    const probe = fakeTmux();
    const tmux = new TmuxSessions({ probe, clock: () => now });
    const file = tempFile();
    const cloud = new CloudSessions({
      stateFile: file,
      tmux,
      golemAt: (folder) => (folder.startsWith('/data/workspace/golem-w/') ? 'golem-w' : null),
      repoAt: async () => 'examples/fauve',
      clock: () => now,
      paneEveryMs: 2_000,
    });
    const changed = vi.fn();
    cloud.onChange(changed);
    probe.sessions.push(row('$4', 'cc-cloud-1700000000'));
    probe.panes.set('$4', '$ claude --cloud "Fix"\nConnecting…');
    await tmux.refresh();
    await vi.advanceTimersByTimeAsync(0);
    expect(cloud.list()).toEqual([]);
    probe.panes.set('$4', launcherOutput);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(cloud.list()).toMatchObject([
      {
        sessionId: id,
        title: 'Fix the flaky upload test',
        botId: 'golem-w',
        repo: 'examples/fauve',
        tmuxName: 'cc-cloud-1700000000',
        startedAt: new Date(1_700_000_000_000).toISOString(),
      },
    ]);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    probe.sessions.length = 0;
    await tmux.refresh();
    expect(cloud.items(now + 120_000)).toHaveLength(1);
    expect(readCloudSessions(file)).toMatchObject([{ sessionId: id, botId: 'golem-w' }]);
    const again = new CloudSessions({ stateFile: file, tmux: null });
    expect(again.items(now)).toMatchObject([{ id: `cloud:${id}`, state: 'unknown' }]);
    cloud.close();
    tmux.close();
  });

  it('takes the golem of the turn that started the launcher, even when it is linked later', async () => {
    const now = 1_700_000_010_000;
    const probe = fakeTmux();
    probe.path = async () => '/elsewhere';
    const tmux = new TmuxSessions({ probe, clock: () => now });
    const cloud = new CloudSessions({
      stateFile: null,
      tmux,
      golemAt: () => null,
      clock: () => now,
    });
    const turn = tmux.turn('golem-t');
    await new Promise((resolve) => setTimeout(resolve, 0));
    probe.sessions.push(row('$5', 'cc-cloud-1700000001'));
    probe.panes.set('$5', launcherOutput);
    await tmux.refresh();
    await vi.waitFor(() => expect(cloud.list()).toHaveLength(1));
    turn.end();
    await vi.waitFor(() => expect(cloud.list()[0]?.botId).toBe('golem-t'));
    cloud.close();
    tmux.close();
  });

  it('looks the PR up at most every few minutes, and marks the session finished when it merged', async () => {
    let now = 1_700_000_010_000;
    const file = tempFile();
    writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        sessions: [
          {
            sessionId: id,
            title: 'Fix',
            url: `https://claude.ai/code/${id}`,
            repo: null,
            botId: 'golem-a',
            startedAt: new Date(now - 60_000).toISOString(),
            source: 'tmux',
            tmuxKey: null,
            tmuxName: 'cc-cloud-1',
            pr: null,
            prCheckedAt: null,
            finishedAt: null,
          },
          { sessionId: 'not an id', title: 'x' },
        ],
      }),
    );
    let pr: CloudPr | null = null;
    const lookup = vi.fn(async () => pr);
    const cloud = new CloudSessions({
      stateFile: file,
      tmux: null,
      prLookup: lookup,
      defaultRepo: 'examples/fauve',
      clock: () => now,
      prEveryMs: 120_000,
    });
    const changed = vi.fn();
    cloud.onChange(changed);
    expect(cloud.list()).toHaveLength(1);
    cloud.refreshStatus();
    await vi.waitFor(() => expect(cloud.list()[0]?.prCheckedAt).not.toBeNull());
    expect(lookup).toHaveBeenCalledWith('examples/fauve', id);
    expect(changed).not.toHaveBeenCalled();
    cloud.refreshStatus();
    expect(lookup).toHaveBeenCalledTimes(1);
    now += 120_000;
    pr = { number: 9, url: 'https://github.com/o/r/pull/9', state: 'merged', title: 'fix' };
    cloud.refreshStatus();
    await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(1));
    expect(cloud.items(now)).toMatchObject([
      {
        state: 'ended',
        cloud: { status: 'finished', pr: { number: 9 }, repo: 'examples/fauve' },
      },
    ]);
    now += 600_000;
    cloud.refreshStatus();
    expect(lookup).toHaveBeenCalledTimes(2);
    expect(JSON.parse(readFileSync(file, 'utf8')).sessions[0].finishedAt).not.toBeNull();
    cloud.close();
  });
});

describe('the activity list', () => {
  it('shows the launcher as its cloud session, and does not count it on the badge', async () => {
    const now = 1_700_000_010_000;
    const probe = fakeTmux();
    const tmux = new TmuxSessions({ probe, clock: () => now });
    const cloud = new CloudSessions({
      stateFile: null,
      tmux,
      golemAt: () => 'golem-w',
      clock: () => now,
    });
    const queue = new GolemQueue({ has: () => false, onWorking: () => () => undefined });
    const hub = new ActivityHub({
      jobs: null,
      queue,
      watcher: null,
      tmux,
      cloud,
      busy: () => false,
      golemOf: () => null,
      golemName: () => null,
      clock: () => now,
    });
    probe.sessions.push(
      row('$4', 'cc-cloud-1700000000', { activityAt: 1_700_000_005_000 }),
      row('$6', 'golem-build', { activityAt: 1_700_000_005_000 }),
    );
    probe.panes.set('$4', launcherOutput);
    await tmux.refresh();
    await vi.waitFor(() => expect(cloud.list()).toHaveLength(1));
    const list = await hub.list();
    expect(parseActivityList(list).success).toBe(true);
    expect(list.items.map((item) => item.id)).toEqual(['tmux:$6@1700000000', `cloud:${id}`]);
    expect(hub.counts()).toEqual({ type: 'activity.changed', golems: [], other: 1 });
    hub.close();
    cloud.close();
    tmux.close();
    queue.close();
  });
});

const hasTmux = (() => {
  try {
    execFileSync('tmux', ['-V'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

describe.skipIf(!hasTmux)('a real cc-cloud launcher', () => {
  const socket = `fauve-cloud-test-${process.pid}`;
  afterEach(() => {
    try {
      execFileSync('tmux', ['-L', socket, 'kill-server'], { stdio: 'ignore' });
    } catch {
      // No server was left.
    }
  });

  it('is read from its pane and its folder before the tmux session ends', async () => {
    const workspace = mkdtempSync(path.join(realpathSync(tmpdir()), 'fauve-cloud-ws-'));
    tmpDirs.push(workspace);
    const tmux = new TmuxSessions({ probe: hostTmuxProbe('tmux', socket) });
    const cloud = new CloudSessions({
      stateFile: tempFile(),
      tmux,
      golemAt: (folder) =>
        folder === workspace || folder.startsWith(`${workspace}/`) ? 'golem-r' : null,
      paneEveryMs: 200,
    });
    const lines = launcherOutput.split('\n').slice(1).join('\\n');
    execFileSync('tmux', [
      '-L',
      socket,
      'new-session',
      '-d',
      '-s',
      `cc-cloud-${Math.floor(Date.now() / 1000)}`,
      '-c',
      workspace,
      `sleep 0.3; printf '${lines.replace(/'/g, '')}'; sleep 30`,
    ]);
    await tmux.refresh();
    await vi.waitFor(() => expect(cloud.list()).toHaveLength(1), { timeout: 5_000 });
    expect(cloud.list()[0]).toMatchObject({ sessionId: id, botId: 'golem-r', source: 'tmux' });
    cloud.close();
    tmux.close();
  });
});
