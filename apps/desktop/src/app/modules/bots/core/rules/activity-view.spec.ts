import type { ActivityItem } from '@fauve/shared';
import { describe, expect, it } from 'vitest';
import {
  activeCount,
  activityWorking,
  atEnd,
  badgeLabel,
  blankPane,
  clockTime,
  cloudPage,
  kindWords,
  stateWords,
  teleportCommand,
  counterText,
  golemFilters,
  readHiddenGolems,
  shownItems,
  toggleHidden,
  writeHiddenGolems,
  dialogClosed,
  dialogStep,
  elapsed,
  groupItems,
  isLiveItem,
  itemTiming,
  liveCount,
  nextIndex,
  visibleItems,
  type ActivityDialogState,
} from '@/modules/bots/core/rules/activity-view';

const at = Date.parse('2026-12-09T10:00:00.000Z');

function item(patch: Partial<ActivityItem>): ActivityItem {
  return {
    id: 'tmux:$1@1',
    kind: 'tmux',
    botId: 'a',
    label: 'build',
    state: 'running',
    startedAt: new Date(at - 65_000).toISOString(),
    endedAt: null,
    lastOutputAt: null,
    exitCode: null,
    lastLine: null,
    ...patch,
  };
}

describe('the badge count (ADR 0266)', () => {
  const counts = {
    type: 'activity.changed' as const,
    golems: [
      { botId: 'a', running: 2 },
      { botId: 'b', running: 1 },
    ],
    other: 3,
  };

  it('counts a chat’s golems, or everything for the Activity entry', () => {
    expect(liveCount(counts, ['a'])).toBe(2);
    expect(liveCount(counts, ['a', 'b'])).toBe(3);
    expect(liveCount(counts, ['c'])).toBe(0);
    expect(liveCount(counts, null)).toBe(6);
    expect(liveCount(null, null)).toBe(0);
  });

  it('names the work for a screen reader', () => {
    expect(badgeLabel(1, 'Builder')).toBe('Builder: 1 background task running. Open activity');
    expect(badgeLabel(3, null)).toBe('3 background tasks running. Open activity');
  });
});

describe('the dialog statechart', () => {
  it('goes closed -> list -> detail (live) <-> detail (paused) -> closed', () => {
    let state: ActivityDialogState = dialogClosed;
    state = dialogStep(state, { type: 'select', itemId: 'x' });
    expect(state).toEqual(dialogClosed);
    state = dialogStep(state, { type: 'open' });
    expect(state).toEqual({ open: true, view: 'list', focus: null });
    state = dialogStep(state, { type: 'select', itemId: 'x' });
    expect(state).toEqual({ open: true, view: 'detail', itemId: 'x', follow: true });
    state = dialogStep(state, { type: 'scrolledUp' });
    expect(state).toEqual({ open: true, view: 'detail', itemId: 'x', follow: false });
    expect(dialogStep(state, { type: 'atBottom' })).toMatchObject({ follow: true });
    state = dialogStep(state, { type: 'jumpLive' });
    expect(state).toMatchObject({ follow: true });
    expect(dialogStep(state, { type: 'back' })).toEqual({ open: true, view: 'list', focus: 'x' });
    expect(dialogStep(state, { type: 'close' })).toEqual(dialogClosed);
  });

  it('leaves the detail of an item that left the list', () => {
    const detail: ActivityDialogState = { open: true, view: 'detail', itemId: 'x', follow: true };
    expect(dialogStep(detail, { type: 'gone', ids: new Set(['x']) })).toBe(detail);
    expect(dialogStep(detail, { type: 'gone', ids: new Set() })).toEqual({
      open: true,
      view: 'list',
      focus: null,
    });
  });
});

describe('the rows', () => {
  it('says how long it ran, or its exit code once ended', () => {
    expect(elapsed(4_000)).toBe('4 s');
    expect(elapsed(3 * 60_000)).toBe('3 min');
    expect(elapsed(65 * 60_000)).toBe('1 h 05 min');
    expect(elapsed(50 * 3_600_000)).toBe('2 d 2 h');
    expect(itemTiming(item({}), at)).toBe('1 min');
    expect(
      itemTiming(
        item({ state: 'ended', endedAt: new Date(at - 120_000).toISOString(), exitCode: 0 }),
        at,
      ),
    ).toBe('exit 0 · ran 0 s · 2 min ago');
    expect(itemTiming(item({ state: 'waiting' }), at)).toBe('for 1 min');
  });

  it('says when a cloud session started, and that its status is unknown (ADR 0270)', () => {
    const started = new Date(2026, 11, 9, 14, 5).getTime();
    const cloud = item({
      kind: 'cloud',
      state: 'unknown',
      startedAt: new Date(started).toISOString(),
    });
    expect(itemTiming(cloud, started + 3 * 3_600_000)).toBe('Started 14:05');
    expect(clockTime(started, new Date(2026, 11, 10, 9, 0).getTime())).toBe('9 Dec 14:05');
    expect(kindWords.cloud).toBe('Claude Code cloud');
    expect(teleportCommand('session_01Ab')).toBe('claude --teleport session_01Ab');
    expect(cloudPage('session_01Ab')).toBe('https://claude.ai/code/session_01Ab');
    expect(stateWords.unknown).toBe('Status unknown');
    expect(isLiveItem(cloud)).toBe(false);
  });

  it('keeps a scope’s golems, and drops what ended ten minutes ago', () => {
    const items = [
      item({ id: '1' }),
      item({ id: '2', botId: 'b' }),
      item({ id: '3', botId: null }),
      item({ id: '4', state: 'ended', endedAt: new Date(at - 11 * 60_000).toISOString() }),
    ];
    expect(visibleItems(items, ['a'], at).map((entry) => entry.id)).toEqual(['1']);
    expect(visibleItems(items, null, at).map((entry) => entry.id)).toEqual(['1', '2', '3']);
  });

  it('groups by golem with Other last', () => {
    const groups = groupItems(
      [item({ id: '1', botId: null }), item({ id: '2', botId: 'b' }), item({ id: '3' })],
      (id) => id.toUpperCase(),
    );
    expect(groups.map((group) => [group.title, group.items.map((entry) => entry.id)])).toEqual([
      ['B', ['2']],
      ['A', ['3']],
      ['Other', ['1']],
    ]);
  });

  it('moves with the arrow keys, wrapping', () => {
    expect(nextIndex(-1, 3, 'ArrowDown')).toBe(0);
    expect(nextIndex(-1, 3, 'ArrowUp')).toBe(2);
    expect(nextIndex(2, 3, 'ArrowDown')).toBe(0);
    expect(nextIndex(0, 3, 'ArrowUp')).toBe(2);
    expect(nextIndex(1, 3, 'End')).toBe(2);
    expect(nextIndex(1, 3, 'Home')).toBe(0);
    expect(nextIndex(0, 0, 'ArrowDown')).toBe(-1);
  });

  it('knows a scroller at its end', () => {
    expect(atEnd(980, 200, 1200)).toBe(true);
    expect(atEnd(500, 200, 1200)).toBe(false);
  });
});

describe('active work only (ADR 0267)', () => {
  const none = { type: 'activity.changed' as const, golems: [], other: 0 };

  it('shows no counter and keeps the wave still when nothing runs, even with idle sessions', () => {
    expect(liveCount(none, null)).toBe(0);
    expect(counterText(liveCount(none, null))).toBeNull();
    expect(activityWorking(none)).toBe(false);
    expect(activityWorking(null)).toBe(false);
  });

  it('counts and animates while some work runs', () => {
    const counts = { ...none, golems: [{ botId: 'a', running: 1 }], other: 1 };
    expect(counterText(liveCount(counts, null))).toBe('2');
    expect(counterText(12)).toBe('9+');
    expect(activityWorking(counts)).toBe(true);
    expect(activityWorking({ ...none, other: 1 })).toBe(true);
  });

  it('counts only running items in a list', () => {
    expect(
      activeCount([
        item({ id: '1', state: 'running' }),
        item({ id: '2', state: 'idle' }),
        item({ id: '3', state: 'idle' }),
        item({ id: '4', state: 'detected' }),
        item({ id: '5', state: 'ended', endedAt: new Date(at).toISOString() }),
        item({ id: '6', kind: 'pr', state: 'waiting' }),
      ]),
    ).toBe(1);
  });
});

describe('the golem filter (ADR 0267)', () => {
  const items = [
    item({ id: '1', botId: 'a', state: 'running' }),
    item({ id: '2', botId: 'b', state: 'idle' }),
    item({ id: '3', botId: null, state: 'running' }),
    item({ id: '4', botId: 'a', state: 'idle' }),
  ];
  const names = (botId: string): string => (botId === 'a' ? 'Nimbus' : 'Atlas');

  it('lists each golem with work, then Other, with how much of it runs', () => {
    expect(golemFilters(items, names)).toEqual([
      { key: 'a', title: 'Nimbus', total: 2, active: 1 },
      { key: 'b', title: 'Atlas', total: 1, active: 0 },
      { key: '', title: 'Other', total: 1, active: 1 },
    ]);
    expect(golemFilters([], names)).toEqual([]);
  });

  it('hides the work of hidden golems, Other included', () => {
    expect(shownItems(items, new Set()).map((entry) => entry.id)).toEqual(['1', '2', '3', '4']);
    expect(shownItems(items, new Set(['a'])).map((entry) => entry.id)).toEqual(['2', '3']);
    expect(shownItems(items, new Set(['', 'b'])).map((entry) => entry.id)).toEqual(['1', '4']);
  });

  it('toggles a golem and keeps the choice as stored text', () => {
    const hidden = toggleHidden(toggleHidden(new Set(), 'b'), '');
    expect([...hidden].sort()).toEqual(['', 'b']);
    expect([...toggleHidden(hidden, 'b')]).toEqual(['']);
    const stored = writeHiddenGolems(hidden);
    expect(stored).toBe('["","b"]');
    expect([...readHiddenGolems(stored)].sort()).toEqual(['', 'b']);
  });

  it('reads anything broken as nothing hidden', () => {
    for (const raw of [null, '', 'nope', '{"a":1}', '42']) {
      expect(readHiddenGolems(raw).size).toBe(0);
    }
    expect([...readHiddenGolems('["a", 3, null]')]).toEqual(['a']);
  });
});

describe('blankPane', () => {
  it('tells a live pane that printed nothing from one that still loads', () => {
    expect(blankPane(null)).toBe(false);
    expect(blankPane('')).toBe(true);
    expect(blankPane(' \n\n  \n')).toBe(true);
  });

  it('leaves a pane that printed anything alone', () => {
    expect(blankPane('   > prompt')).toBe(false);
    expect(blankPane('\u001b[1mREADY\u001b[0m')).toBe(false);
  });
});
