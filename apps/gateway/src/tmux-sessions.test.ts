import { execFileSync } from 'node:child_process';
import type { TmuxInputPart } from '@fauve/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  TmuxSessions,
  hostTmuxProbe,
  lastLineOf,
  mentionsTmux,
  parsePaneList,
  terminalText,
  tmuxNamesIn,
  tmuxSendArgs,
  type TmuxProbe,
  type TmuxSessionRow,
} from './tmux-sessions.js';

const esc = String.fromCharCode(27);

function row(id: string, name: string, patch: Partial<TmuxSessionRow> = {}): TmuxSessionRow {
  return {
    id,
    name,
    createdAt: 1_000_000,
    activityAt: 1_000_000,
    windows: 1,
    attached: false,
    panePids: [Number(id.slice(1)) + 500],
    deadStatus: null,
    dead: false,
    ...patch,
  };
}

function fakeTmux(): TmuxProbe & {
  sessions: TmuxSessionRow[];
  panes: Map<string, string>;
  calls: string[];
  sent: { id: string; parts: TmuxInputPart[] }[];
} {
  const sessions: TmuxSessionRow[] = [];
  const panes = new Map<string, string>();
  const calls: string[] = [];
  const sent: { id: string; parts: TmuxInputPart[] }[] = [];
  return {
    sessions,
    panes,
    calls,
    sent,
    async send(id, parts) {
      calls.push(`send ${id}`);
      if (!sessions.some((session) => session.id === id)) {
        return false;
      }
      sent.push({ id, parts: [...parts] });
      return true;
    },
    available: async () => true,
    async list() {
      calls.push('list');
      return [...sessions];
    },
    async capture(id, colors) {
      calls.push(`capture ${id} ${colors ? 'colors' : 'plain'}`);
      return sessions.some((session) => session.id === id) ? (panes.get(id) ?? '') : null;
    },
  };
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  vi.useRealTimers();
});

describe('tmux tool calls', () => {
  it('sees tmux in a shell call and reads the names it creates', () => {
    expect(mentionsTmux({ command: 'tmux ls' })).toBe(true);
    expect(mentionsTmux({ command: 'ls -la' })).toBe(false);
    expect(
      tmuxNamesIn({ command: "tmux new-session -d -s golem-build 'claude --resume'" }),
    ).toEqual(['golem-build']);
    expect(tmuxNamesIn({ command: 'tmux new -ds "opencode run" opencode' })).toEqual([
      'opencode run',
    ]);
    expect(tmuxNamesIn('cd app && tmux new -d -s web.v2 && tmux new -s api')).toEqual([
      'web_v2',
      'api',
    ]);
    expect(tmuxNamesIn({ command: 'tmux attach -t build' })).toEqual([]);
  });
});

describe('the pane as shown', () => {
  it('keeps colours and drops every other escape', () => {
    const raw = `${esc}[32mok${esc}[0m ${esc}]0;title${esc}\\${esc}[2Jdone${esc}]52;c;Y29weQ==\u0007\u0001\n\n\n`;
    expect(terminalText(raw)).toEqual({ text: `${esc}[32mok${esc}[0m done`, truncated: false });
  });

  it('keeps the end of a pane that is too long', () => {
    const raw = Array.from({ length: 400 }, (_, index) => `line ${index}`).join('\n');
    const shown = terminalText(raw, 1_000);
    expect(shown.truncated).toBe(true);
    expect(Buffer.byteLength(shown.text)).toBeLessThanOrEqual(1_000);
    expect(shown.text.endsWith('line 399')).toBe(true);
  });

  it('gives the last line with words on it, without colours', () => {
    expect(lastLineOf(`a\n${esc}[1mTests 12 passed${esc}[0m\n\n  \n`)).toBe('Tests 12 passed');
    expect(lastLineOf('\n\n')).toBeNull();
  });

  it('reads tmux list-panes, one session for its panes', () => {
    const rows = parsePaneList(
      [
        '$1 1796811714 1796811720 2 0 1005 0  golem build',
        '$1 1796811714 1796811730 2 0 1006 0  golem build',
        '$2 1796811800 1796811800 1 1 1100 1 3 done',
        'garbage',
      ].join('\n'),
    );
    expect(rows).toEqual([
      {
        id: '$1',
        name: 'golem build',
        createdAt: 1796811714000,
        activityAt: 1796811730000,
        windows: 2,
        attached: false,
        panePids: [1005, 1006],
        deadStatus: null,
        dead: false,
      },
      {
        id: '$2',
        name: 'done',
        createdAt: 1796811800000,
        activityAt: 1796811800000,
        windows: 1,
        attached: true,
        panePids: [1100],
        deadStatus: 3,
        dead: true,
      },
    ]);
  });
});

describe('TmuxSessions', () => {
  it('links a session to the golem whose tool call named it, within seconds', async () => {
    vi.useFakeTimers();
    const tmux = fakeTmux();
    const sessions = new TmuxSessions({ probe: tmux, clock: () => 2_000_000 });
    const changed = vi.fn();
    sessions.onChange(changed);
    const turn = sessions.turn('golem-a');
    await vi.advanceTimersByTimeAsync(0);
    tmux.sessions.push(row('$1', 'golem-build'));
    turn.toolInput({ command: 'tmux new-session -d -s golem-build claude' });
    await vi.advanceTimersByTimeAsync(1_500);
    expect(sessions.list()).toMatchObject([
      { name: 'golem-build', botId: 'golem-a', mappedBy: 'tool-call', endedAt: null },
    ]);
    expect(changed).toHaveBeenCalled();
    sessions.close();
  });

  it('links a session that appeared during a turn to that turn, and others to no golem', async () => {
    const tmux = fakeTmux();
    tmux.sessions.push(row('$0', 'owner-shell'));
    const sessions = new TmuxSessions({ probe: tmux, clock: () => 2_000_000 });
    const turn = sessions.turn('golem-a');
    await settle();
    tmux.sessions.push(row('$1', 'work', { createdAt: 1_500_000 }));
    turn.end();
    await vi.waitFor(() => expect(sessions.list()).toHaveLength(2));
    expect(sessions.list().map(({ name, botId, mappedBy }) => ({ name, botId, mappedBy }))).toEqual(
      [
        { name: 'work', botId: 'golem-a', mappedBy: 'turn-diff' },
        { name: 'owner-shell', botId: null, mappedBy: 'none' },
      ],
    );
    sessions.close();
  });

  it('asks tmux nothing while no turn, tool call, or watcher asks', async () => {
    vi.useFakeTimers();
    const tmux = fakeTmux();
    const sessions = new TmuxSessions({ probe: tmux });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(tmux.calls).toEqual([]);
    const leave = sessions.watch();
    await vi.advanceTimersByTimeAsync(4_000);
    expect(tmux.calls).toEqual(['list', 'list']);
    leave();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(tmux.calls).toEqual(['list', 'list']);
    sessions.close();
  });

  it('sees a session end through its pane processes, then keeps it ten minutes', async () => {
    vi.useFakeTimers();
    let now = 2_000_000;
    const tmux = fakeTmux();
    const running = new Set([501]);
    const sessions = new TmuxSessions({
      probe: tmux,
      clock: () => now,
      alive: async () => running,
    });
    tmux.sessions.push(row('$1', 'build'));
    await sessions.refresh();
    expect(tmux.calls).toEqual(['list']);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(tmux.calls).toEqual(['list']);
    running.clear();
    tmux.sessions.length = 0;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(tmux.calls).toEqual(['list', 'list']);
    expect(sessions.list()[0]).toMatchObject({ name: 'build', endedAt: now });
    now += 10 * 60_000;
    expect(sessions.list()).toEqual([]);
    sessions.close();
  });

  it('reads an exit status tmux kept for a dead pane', async () => {
    const tmux = fakeTmux();
    tmux.sessions.push(row('$1', 'tests', { dead: true, deadStatus: 2 }));
    const sessions = new TmuxSessions({ probe: tmux, clock: () => 5 });
    await sessions.refresh();
    expect(sessions.list()[0]).toMatchObject({ endedAt: 5, exitCode: 2 });
    sessions.close();
  });

  it('captures a live pane with colours, and nothing once it ended', async () => {
    const tmux = fakeTmux();
    tmux.sessions.push(row('$4', 'build'));
    tmux.panes.set('$4', `${esc}[31mFAIL${esc}[0m src/a.test.ts\n`);
    const sessions = new TmuxSessions({ probe: tmux });
    await sessions.refresh();
    const key = sessions.list()[0]?.key ?? '';
    expect(await sessions.capture(key)).toEqual({
      text: `${esc}[31mFAIL${esc}[0m src/a.test.ts`,
      truncated: false,
    });
    expect(sessions.record(key)?.lastLine).toBe('FAIL src/a.test.ts');
    tmux.sessions.length = 0;
    expect(await sessions.capture(key)).toBeNull();
    sessions.close();
  });
});

describe('steering a session (ADR 0267)', () => {
  it('types text as hex bytes, so tmux never parses a ; or a key name in it', () => {
    expect(tmuxSendArgs('$3:', { type: 'text', text: 'a;Enter' })).toEqual([
      ['send-keys', '-t', '$3:', '-H', '61', '3b', '45', '6e', '74', '65', '72'],
    ]);
    expect(tmuxSendArgs('$3:', { type: 'text', text: 'é' })[0].slice(-2)).toEqual(['c3', 'a9']);
  });

  it('pastes through stdin, sends named keys, and refuses any other key', () => {
    const [args, input] = tmuxSendArgs('$3:', { type: 'paste', text: 'one\r\ntwo;' });
    expect(args.slice(0, 2)).toEqual(['load-buffer', '-b']);
    expect(args.at(-1)).toBe('-');
    expect(input).toBe('one\ntwo;');
    expect(tmuxSendArgs('$3:', { type: 'key', key: 'BTab' })).toEqual([
      ['send-keys', '-t', '$3:', 'BTab'],
    ]);
    expect(tmuxSendArgs('$3:', { type: 'key', key: 'C-c' })).toEqual([
      ['send-keys', '-t', '$3:', 'C-c'],
    ]);
    expect(() => tmuxSendArgs('$3:', { type: 'key', key: 'kill-server' })).toThrow();
  });

  it('sends only to a known session that runs or is idle', async () => {
    const now = 2_000_000;
    const tmux = fakeTmux();
    tmux.sessions.push(
      row('$1', 'running', { createdAt: now - 30_000, activityAt: now - 2_000 }),
      row('$2', 'idle', { createdAt: now - 300_000, activityAt: now - 120_000 }),
      row('$3', 'starting', { createdAt: now - 5_000, activityAt: now - 5_000 }),
    );
    const sessions = new TmuxSessions({ probe: tmux, clock: () => now });
    await sessions.refresh();
    const key = (name: string): string =>
      sessions.list().find((record) => record.name === name)?.key ?? '';
    const enter: TmuxInputPart[] = [{ type: 'key', key: 'Enter' }];
    expect(await sessions.send(key('running'), enter)).toBe('sent');
    expect(await sessions.send(key('idle'), enter)).toBe('sent');
    expect(await sessions.send(key('starting'), enter)).toBe('not-steerable');
    expect(await sessions.send('$9@1', enter)).toBe('unknown');
    expect(tmux.sent.map((entry) => entry.id)).toEqual(['$1', '$2']);

    tmux.sessions.splice(0, 1);
    expect(await sessions.send(key('running'), enter)).toBe('not-steerable');
    expect(sessions.record(key('running'))?.endedAt).toBe(now);
    expect(await sessions.send(key('running'), enter)).toBe('not-steerable');
    sessions.close();
  });

  it('keeps the order of steers sent at once', async () => {
    const now = 2_000_000;
    const tmux = fakeTmux();
    tmux.sessions.push(row('$1', 'build', { createdAt: now - 30_000, activityAt: now - 1_000 }));
    const sessions = new TmuxSessions({ probe: tmux, clock: () => now });
    await sessions.refresh();
    const key = sessions.list()[0]?.key ?? '';
    await Promise.all(['a', 'b', 'c'].map((text) => sessions.send(key, [{ type: 'text', text }])));
    expect(tmux.sent.map((entry) => entry.parts[0])).toEqual([
      { type: 'text', text: 'a' },
      { type: 'text', text: 'b' },
      { type: 'text', text: 'c' },
    ]);
    sessions.close();
  });
});

const hasTmux = (() => {
  try {
    execFileSync('tmux', ['-V']);
    return true;
  } catch {
    return false;
  }
})();

describe.skipIf(!hasTmux)('the real tmux', () => {
  let socket: string;
  let index = 0;
  beforeEach(() => {
    socket = 'fauve-test-' + process.pid + '-' + ++index;
  });
  afterEach(() => {
    try {
      execFileSync('tmux', ['-L', socket, 'kill-server'], { stdio: 'ignore' });
    } catch {
      // No server was left.
    }
  });

  it('lists a session and captures its coloured pane', async () => {
    const probe = hostTmuxProbe('tmux', socket);
    expect(await probe.list()).toEqual([]);
    execFileSync('tmux', [
      '-L',
      socket,
      'new-session',
      '-d',
      '-s',
      'golem build',
      'printf "\\033[32mgreen\\033[0m\\n"; seq 1 80; sleep 30',
    ]);
    const sessions = await probe.list();
    expect(sessions).toHaveLength(1);
    expect(sessions[0]?.name).toBe('golem build');
    await vi.waitFor(
      async () => {
        expect(await probe.capture(sessions[0]?.id ?? '', true)).toContain(`${esc}[32mgreen`);
      },
      { timeout: 3_000 },
    );
    await vi.waitFor(async () =>
      expect(await probe.capture(sessions[0]!.id, false)).toContain('80'),
    );
    expect(await probe.capture(sessions[0]!.id, false)).not.toContain('green');
    expect(await probe.capture(sessions[0]!.id, true)).toContain('green');
    expect(await probe.capture('not-an-id', true)).toBeNull();
  });

  it('types text, a paste, and keys into a session (ADR 0267)', async () => {
    const probe = hostTmuxProbe('tmux', socket);
    execFileSync('tmux', ['-L', socket, 'new-session', '-d', '-s', 'steer', 'cat']);
    const [session] = await probe.list();
    const id = session?.id ?? '';
    expect(
      await probe.send(id, [
        { type: 'text', text: 'echo a;b' },
        { type: 'key', key: 'Enter' },
        { type: 'paste', text: 'pasted line' },
        { type: 'key', key: 'Enter' },
      ]),
    ).toBe(true);
    await vi.waitFor(
      async () => {
        const pane = (await probe.capture(id, false)) ?? '';
        expect(pane).toContain('echo a;b');
        expect(pane).toContain('pasted line');
      },
      { timeout: 3_000 },
    );
    expect(await probe.send('not-an-id', [{ type: 'key', key: 'Enter' }])).toBe(false);
  });
});
