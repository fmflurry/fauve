import type { ChannelMessage } from '@fauve/shared';
import { describe, expect, it } from 'vitest';
import {
  channelActivity,
  channelWork,
  channelRoleLabel,
  channelSignIns,
  channelStateLabel,
  participantIds,
} from '@/modules/bots/core/rules/channel-view';

const at = '2026-11-27T10:00:00.000Z';

it('requires a current signed-out provider and an exact error for older channel replies', () => {
  const provider = {
    id: 'claude',
    label: 'Claude Code',
    state: 'signed-out' as const,
    canSignIn: true,
    windows: [],
    message: null,
  };
  const text = 'Claude Code is not signed in on the host. Sign it in from Providers.';
  const rows = [
    message(1, { text, status: 'failed' }),
    message(2, { text, status: 'done' }),
    message(3, { text, status: 'failed', authorKind: 'owner', role: 'owner' }),
    message(4, { text: 'Quoted: ' + text, status: 'failed' }),
  ];
  expect([...channelSignIns(rows, [provider]).keys()]).toEqual(['m1']);
  expect(channelSignIns(rows, [{ ...provider, state: 'ok' }]).size).toBe(0);
  expect(channelSignIns(rows, [{ ...provider, canSignIn: false }]).size).toBe(0);
});

function message(seq: number, patch: Partial<ChannelMessage>): ChannelMessage {
  return {
    id: `m${seq}`,
    channelId: 'c1',
    seq,
    authorKind: 'golem',
    botId: 'g1',
    authorName: 'Builder',
    role: 'bearer',
    text: 'hello',
    status: 'done',
    createdAt: at,
    updatedAt: at,
    ...patch,
  };
}

describe('channel view', () => {
  it('keeps the channel clock as a delegate reports a real tool and the bearer resumes', () => {
    const bearer = message(1, { status: 'running', text: 'A partial reply' });
    const helper = message(2, {
      status: 'running',
      role: 'delegate',
      authorName: 'Scout',
      botId: 'other',
      createdAt: '2026-11-27T10:00:07.000Z',
      progress: { turnId: 'm2', startedAt: at, text: 'Recherche sur le web' },
    });
    const work = (thread: ChannelMessage[]) => channelWork(channelActivity(thread, [], []).rows);
    const start = work([bearer]);
    expect(start?.step.prop).toBeNull();
    expect(start?.step.text).not.toContain('partial');
    const search = work([bearer, helper]);
    expect(search).toMatchObject({
      id: start?.id,
      channelId: 'c1',
      startedAt: Date.parse(at),
      step: { text: 'Scout · Recherche sur le web', prop: 'search' },
    });
    expect(
      work([
        { ...bearer, progress: { turnId: 'm1', startedAt: at, text: 'Reading files' } },
        { ...helper, status: 'done' },
      ])?.step.prop,
    ).toBe('read');
    const continued = message(3, {
      status: 'running',
      createdAt: '2026-11-27T10:01:25.000Z',
      progress: { turnId: bearer.id, startedAt: at, text: 'Writing the reply' },
    });
    expect(work([continued])).toMatchObject({
      id: bearer.id,
      startedAt: Date.parse(at),
      step: { prop: 'write' },
    });
    expect(work([{ ...bearer, status: 'stopped' }])).toBeNull();
  });

  it('marks workers before their first reply and keeps activity outside the strip visible', () => {
    const thread = [
      message(1, { status: 'running' }),
      message(2, { status: 'running', botId: 'former' }),
      message(3, { status: 'running', botId: null }),
      message(4, { botId: 'done' }),
    ];
    const { working, rows } = channelActivity(
      thread,
      [{ botId: 'new', role: 'delegate' }],
      ['g1', 'new', 'done'],
    );
    expect(working).toEqual(new Set(['new', 'g1', 'former']));
    expect(rows.map((row) => row.inParticipants)).toEqual([true, false, false]);
  });

  it('reads a running turn before the stored state, and archived before all', () => {
    expect(channelStateLabel({ state: 'active', running: false })).toBe('Active');
    expect(channelStateLabel({ state: 'active', running: true })).toBe('Running');
    expect(channelStateLabel({ state: 'stopped', running: false })).toBe('Stopped');
    expect(channelStateLabel({ state: 'archived', running: true })).toBe('Archived');
  });

  it('names the golem a delegation hands to from the delegate row after it', () => {
    const thread = [
      message(1, { role: 'delegation', text: 'To Writer: draft it' }),
      message(2, { role: 'delegate', botId: 'g2', authorName: 'Writer' }),
    ];
    expect(channelRoleLabel(thread[0], thread)).toBe('Delegated to Writer');
    expect(channelRoleLabel(thread[1], thread)).toBe('Delegate');
    expect(channelRoleLabel(message(3, { role: 'delegation' }), [])).toBe('Delegation');
    expect(channelRoleLabel(message(4, {}), [])).toBe('Bearer');
  });

  it('lists the bearer first', () => {
    expect(participantIds({ bearerId: 'b', participants: ['a', 'b', 'c'] })).toEqual([
      'b',
      'a',
      'c',
    ]);
    expect(participantIds({ bearerId: null, participants: ['a'] })).toEqual(['a']);
  });
});
