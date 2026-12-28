import { channelParticipantsMax, type Channel, type ChannelMessage } from '@fauve/shared';
import { describe, expect, it } from 'vitest';
import {
  channelEditDraft,
  channelEditPatch,
  draftCount,
  draftTitleError,
  editChoiceIds,
  golemChoice,
  leavingWhileAnswering,
  toggleDraftGolem,
} from '@/modules/bots/core/rules/channel-edit';

const at = '2026-12-02T10:00:00.000Z';

function channel(patch: Partial<Channel> = {}): Channel {
  return {
    id: 'c1',
    title: 'Launch',
    state: 'active',
    bearerId: 'g1',
    participants: ['g1', 'g2'],
    boardId: null,
    cardId: null,
    project: false,
    cardTitle: null,
    running: false,
    working: [],
    messageCount: 0,
    createdAt: at,
    updatedAt: at,
    messages: [],
    ...patch,
  };
}

function row(botId: string, status: ChannelMessage['status']): ChannelMessage {
  return {
    id: `m-${botId}`,
    channelId: 'c1',
    seq: 1,
    authorKind: 'golem',
    botId,
    authorName: botId,
    role: 'delegate',
    text: '',
    status,
    createdAt: at,
    updatedAt: at,
  };
}

describe('channel edit rules', () => {
  it('starts from the channel, the bearer apart, and saves nothing unchanged', () => {
    const draft = channelEditDraft(channel());
    expect(draft).toMatchObject({
      channelId: 'c1',
      title: 'Launch',
      others: ['g2'],
      steering: 'auto',
    });
    expect(draftCount(draft)).toBe(2);
    expect(channelEditPatch(channel(), draft)).toBeNull();
  });

  it('patches just the steering preference and resets it when its target leaves', () => {
    const open = channel({ steering: { steerTo: 'g2' } });
    const draft = channelEditDraft(open);
    expect(channelEditPatch(open, { ...draft, steering: { steerTo: 'g2' } })).toBeNull();
    expect(channelEditPatch(open, { ...draft, steering: 'queue' })).toEqual({ steering: 'queue' });
    expect(channelEditPatch(open, toggleDraftGolem(draft, 'g1', 'g2'))).toEqual({
      steering: 'auto',
      participants: [],
    });
  });

  it('keeps changes from a second device when editing a different setting', () => {
    const draft = channelEditDraft(channel());
    const live = channel({ steering: 'queue', participants: ['g1', 'g3'], title: 'Updated' });
    expect(channelEditPatch(live, { ...draft, title: 'Renamed' })).toEqual({ title: 'Renamed' });
    expect(channelEditPatch(live, { ...draft, steering: { steerTo: 'g1' } })).toEqual({
      steering: { steerTo: 'g1' },
    });
  });

  it('never takes the bearer out', () => {
    const draft = channelEditDraft(channel());
    expect(golemChoice(draft, 'g1', 'g1')).toEqual({
      checked: true,
      disabled: true,
      lock: 'bearer',
    });
    expect(toggleDraftGolem(draft, 'g1', 'g1')).toBe(draft);
  });

  it('adds and takes out golems, and sends only what changed', () => {
    let draft = channelEditDraft(channel());
    draft = toggleDraftGolem(draft, 'g1', 'g2');
    draft = toggleDraftGolem(draft, 'g1', 'g3');
    expect(draft.others).toEqual(['g3']);
    expect(channelEditPatch(channel(), draft)).toEqual({ participants: ['g3'] });
    expect(channelEditPatch(channel(), { ...draft, title: '  Launch v2 ' })).toEqual({
      title: 'Launch v2',
      participants: ['g3'],
    });
    const swapped = channel({ participants: ['g1', 'g2', 'g3'] });
    expect(
      channelEditPatch(swapped, { ...channelEditDraft(swapped), others: ['g3', 'g2'] }),
    ).toBeNull();
  });

  it('stops adding at the channel limit, the bearer counted', () => {
    const others = Array.from({ length: channelParticipantsMax - 1 }, (_, index) => `o${index}`);
    const draft = { ...channelEditDraft(channel()), others };
    expect(draftCount(draft)).toBe(channelParticipantsMax);
    expect(golemChoice(draft, 'g1', 'new')).toEqual({
      checked: false,
      disabled: true,
      lock: 'limit',
    });
    expect(toggleDraftGolem(draft, 'g1', 'new')).toBe(draft);
    const freed = toggleDraftGolem(draft, 'g1', 'o0');
    expect(golemChoice(freed, 'g1', 'new').disabled).toBe(false);
  });

  it('refuses an empty or too long name', () => {
    const draft = channelEditDraft(channel());
    expect(draftTitleError({ ...draft, title: '   ' })).toBe('Give the channel a name.');
    expect(draftTitleError({ ...draft, title: 'x'.repeat(121) })).toMatch(/at most 120/);
    expect(channelEditPatch(channel(), { ...draft, title: '' })).toBeNull();
  });

  it('keeps the bearer the channel has now, after a reassign during the edit', () => {
    const draft = { ...channelEditDraft(channel()), others: ['g2', 'g3'] };
    const reassigned = channel({ bearerId: 'g2', participants: ['g2', 'g1', 'g3'] });
    expect(channelEditPatch(reassigned, draft)).toEqual({ participants: ['g3'] });
  });

  it('names the golems taken out while they answer, whose turn then finishes', () => {
    const live = channel({
      participants: ['g1', 'g2', 'g3'],
      running: true,
      messages: [row('g1', 'running'), row('g2', 'running'), row('g3', 'done')],
    });
    const draft = { ...channelEditDraft(live), others: [] };
    expect(leavingWhileAnswering(live, draft)).toEqual(['g2']);
    expect(leavingWhileAnswering(live, { ...draft, others: ['g2'] })).toEqual([]);
  });

  it('offers every golem, bearer first, and a deleted participant to take out', () => {
    const withGhost = channel({ participants: ['g1', 'gone'] });
    expect(editChoiceIds(['g2', 'g1', 'g3'], withGhost)).toEqual(['g1', 'g2', 'g3', 'gone']);
  });
});
