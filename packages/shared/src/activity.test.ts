import { describe, expect, it } from 'vitest';
import {
  activityEndedKeptMs,
  activityExpired,
  activityIdleMs,
  activityActive,
  activityLive,
  activityStateOf,
  cloudActivityState,
  cloudSessionStatus,
  parseActivityList,
  parseTmuxFrame,
  parseTmuxInput,
  tmuxAttachCommand,
  tmuxKeyAllowed,
  tmuxPasteMax,
  tmuxSteerable,
  tmuxTextMax,
  type ActivityItem,
} from './activity.js';
import { parseBotStreamEvent } from './events.js';

const item: ActivityItem = {
  id: 'tmux:$1',
  kind: 'tmux',
  botId: 'b1',
  label: 'build',
  state: 'running',
  startedAt: '2026-12-09T10:00:00.000Z',
  endedAt: null,
  lastOutputAt: '2026-12-09T10:00:30.000Z',
  exitCode: null,
  lastLine: 'compiling…',
  tmux: { name: 'build', windows: 1, attached: false, mappedBy: 'tool-call' },
};

describe('activity state', () => {
  const start = 1_000_000;

  it('is detected until the first output, then idle once it waited too long', () => {
    expect(
      activityStateOf({ startedAt: start, lastOutputAt: null, endedAt: null, now: start }),
    ).toBe('detected');
    expect(
      activityStateOf({
        startedAt: start,
        lastOutputAt: null,
        endedAt: null,
        now: start + activityIdleMs,
      }),
    ).toBe('idle');
  });

  it('runs while output came within a minute, and is idle after', () => {
    const last = start + 5_000;
    expect(
      activityStateOf({ startedAt: start, lastOutputAt: last, endedAt: null, now: last + 1 }),
    ).toBe('running');
    expect(
      activityStateOf({
        startedAt: start,
        lastOutputAt: last,
        endedAt: null,
        now: last + activityIdleMs,
      }),
    ).toBe('idle');
  });

  it('ends whatever the output said, and expires ten minutes after', () => {
    expect(
      activityStateOf({
        startedAt: start,
        lastOutputAt: start + 1,
        endedAt: start + 2,
        now: start + 3,
      }),
    ).toBe('ended');
    expect(activityExpired(start, start + activityEndedKeptMs - 1)).toBe(false);
    expect(activityExpired(start, start + activityEndedKeptMs)).toBe(true);
    expect(activityExpired(null, start + activityEndedKeptMs * 2)).toBe(false);
  });

  it('counts only live work', () => {
    expect(['detected', 'running', 'idle'].every((state) => activityLive(state as never))).toBe(
      true,
    );
    expect(activityLive('waiting')).toBe(false);
    expect(activityLive('ended')).toBe(false);
  });
});

describe('activity list', () => {
  it('parses a list and refuses an unknown kind', () => {
    expect(parseActivityList({ items: [item], at: item.startedAt, tmux: true }).success).toBe(true);
    expect(
      parseActivityList({ items: [{ ...item, kind: 'docker' }], at: item.startedAt, tmux: true })
        .success,
    ).toBe(false);
  });

  it('parses the live counts on the stream', () => {
    expect(
      parseBotStreamEvent({
        type: 'activity.changed',
        golems: [{ botId: 'b1', running: 2 }],
        other: 1,
      }),
    ).toEqual({
      success: true,
      data: { type: 'activity.changed', golems: [{ botId: 'b1', running: 2 }], other: 1 },
    });
    expect(
      parseBotStreamEvent({
        type: 'activity.changed',
        golems: [{ botId: 'b1', running: 0 }],
        other: 0,
      }).success,
    ).toBe(false);
  });

  it('parses a frame and an end', () => {
    expect(parseTmuxFrame({ type: 'frame', text: 'a', at: 'x', truncated: false }).success).toBe(
      true,
    );
    expect(parseTmuxFrame({ type: 'ended', at: 'x' }).success).toBe(true);
    expect(parseTmuxFrame({ type: 'keys', text: 'rm -rf /' }).success).toBe(false);
  });
});

describe('tmux attach command', () => {
  it('quotes a name only when a shell would split it', () => {
    expect(tmuxAttachCommand('golem-build')).toBe('tmux attach -t golem-build');
    expect(tmuxAttachCommand("it's mine")).toBe(`tmux attach -t 'it'\\''s mine'`);
    expect(tmuxAttachCommand('a;b')).toBe(`tmux attach -t 'a;b'`);
  });
});

describe('cloud sessions (ADR 0270)', () => {
  const sessionId = 'session_01EXtVQXVt3mzXhH5t3BDduH';
  const cloud: ActivityItem = {
    id: `cloud:${sessionId}`,
    kind: 'cloud',
    botId: 'b1',
    label: 'Fix the flaky upload test',
    state: 'unknown',
    startedAt: '2026-12-09T10:00:00.000Z',
    endedAt: null,
    lastOutputAt: null,
    exitCode: null,
    lastLine: 'examples/fauve',
    cloud: {
      sessionId,
      repo: 'examples/fauve',
      status: 'unknown',
      pr: null,
    },
  };

  it('maps the PR to a status, and nothing else to anything but unknown', () => {
    expect(cloudSessionStatus(null)).toBe('unknown');
    expect(cloudSessionStatus({ state: 'open' })).toBe('unknown');
    expect(cloudSessionStatus({ state: 'merged' })).toBe('finished');
    expect(cloudSessionStatus({ state: 'closed' })).toBe('finished');
  });

  it('shows each status as an activity state, and never counts an unknown one', () => {
    expect(cloudActivityState('finished')).toBe('ended');
    expect(cloudActivityState('unknown')).toBe('unknown');
    expect(activityLive('unknown')).toBe(false);
    expect(activityActive('unknown')).toBe(false);
  });

  it('parses a cloud item, and refuses a forged id', () => {
    const list = (items: unknown[]) =>
      parseActivityList({ items, at: '2026-12-09T10:01:00.000Z', tmux: true }).success;
    expect(list([cloud])).toBe(true);
    expect(list([{ ...cloud, cloud: { ...cloud.cloud, sessionId: 'session_$(rm)' } }])).toBe(false);
  });
});

describe('active work and steering (ADR 0267)', () => {
  it('counts only running work as active', () => {
    expect(activityActive('running')).toBe(true);
    for (const state of ['detected', 'idle', 'waiting', 'ended'] as const) {
      expect(activityActive(state)).toBe(false);
    }
  });

  it('lets a running or idle session be steered, never an ended or starting one', () => {
    expect(tmuxSteerable('running')).toBe(true);
    expect(tmuxSteerable('idle')).toBe(true);
    expect(tmuxSteerable('ended')).toBe(false);
    expect(tmuxSteerable('detected')).toBe(false);
    expect(tmuxSteerable('waiting')).toBe(false);
  });

  it('takes named keys and Ctrl letters only', () => {
    for (const key of [
      'Enter',
      'Escape',
      'BTab',
      'Up',
      'Down',
      'Left',
      'Right',
      'C-c',
      'M-Enter',
    ]) {
      expect(tmuxKeyAllowed(key)).toBe(true);
    }
    for (const key of ['', 'C-C', 'C-cc', 'kill-server', 'Enter;', ';', 'F1', 'C-\\']) {
      expect(tmuxKeyAllowed(key)).toBe(false);
    }
  });

  it('parses typed text, pastes, and keys, in order', () => {
    const parsed = parseTmuxInput({
      input: [
        { type: 'text', text: 'ls -la; echo é' },
        { type: 'key', key: 'Enter' },
        { type: 'paste', text: 'line one\n\tline two\r\n' },
        { type: 'key', key: 'C-c' },
      ],
    });
    expect(parsed.success).toBe(true);
    expect(parsed.success ? parsed.data.input.map((part) => part.type) : []).toEqual([
      'text',
      'key',
      'paste',
      'key',
    ]);
  });

  it('refuses control characters, unknown keys, empty or oversized input', () => {
    const bad: unknown[] = [
      {},
      { input: [] },
      { input: 'ls' },
      { input: [{ type: 'text', text: '' }] },
      { input: [{ type: 'text', text: 'a\u001b[2J' }] },
      { input: [{ type: 'text', text: 'a\nb' }] },
      { input: [{ type: 'paste', text: 'ok\u0003' }] },
      { input: [{ type: 'key', key: 'kill-session' }] },
      { input: [{ type: 'raw', text: 'x' }] },
      { input: [{ type: 'text', text: 'x'.repeat(tmuxTextMax + 1) }] },
      { input: [{ type: 'paste', text: 'x'.repeat(tmuxPasteMax + 1) }] },
      { input: Array.from({ length: 65 }, () => ({ type: 'key', key: 'Up' })) },
      { input: [{ type: 'key', key: 'Up' }], session: '$1' },
    ];
    for (const input of bad) {
      expect(parseTmuxInput(input).success).toBe(false);
    }
  });
});
