import { describe, expect, it } from 'vitest';
import {
  channelActions,
  channelParticipantsMax,
  parseChannel,
  parseChannelMessage,
  parseCreateChannelRequest,
  parsePostChannelMessageRequest,
  parseReassignChannelRequest,
  parseStartCardChannelRequest,
  parseStopChannelRequest,
  parseUpdateChannelMessageRequest,
  parseUpdateChannelRequest,
} from './channels.js';
import { parseBotStreamEvent } from './events.js';

const at = '2026-11-27T10:00:00.000Z';

describe('channel requests', () => {
  it('takes a title and a bearer, cleans a hidden character, and refuses an unknown key', () => {
    expect(parseCreateChannelRequest({ title: 'Launch', bearerId: 'a' }).success).toBe(true);
    expect(parseCreateChannelRequest({ title: ' ', bearerId: 'a' }).success).toBe(false);
    expect(parseCreateChannelRequest({ title: 'La\u202eunch', bearerId: 'a' }).data?.title).toBe(
      'Launch',
    );
    expect(parseCreateChannelRequest({ title: 'La\nunch', bearerId: 'a' }).success).toBe(false);
    expect(parseCreateChannelRequest({ title: '\u200b', bearerId: 'a' }).success).toBe(false);
    expect(parseCreateChannelRequest({ title: 'L', bearerId: 'a', owner: 'x' }).success).toBe(
      false,
    );
  });

  it('bounds the participants and refuses a repeated one', () => {
    const many = Array.from({ length: channelParticipantsMax + 1 }, (_, index) => `g${index}`);
    expect(
      parseCreateChannelRequest({ title: 'T', bearerId: 'a', participants: many }).success,
    ).toBe(false);
    expect(
      parseCreateChannelRequest({ title: 'T', bearerId: 'a', participants: ['b', 'b'] }).success,
    ).toBe(false);
    expect(parseUpdateChannelRequest({}).success).toBe(false);
    expect(parseUpdateChannelRequest({ participants: ['b'] }).success).toBe(true);
  });

  it('accepts a steering preference by itself and rejects ambiguous choices', () => {
    for (const steering of ['auto', 'queue', { steerTo: 'b' }]) {
      expect(parseUpdateChannelRequest({ steering }).success).toBe(true);
    }
    for (const steering of ['other', { steerTo: '' }, { steerTo: 'b', queue: true }]) {
      expect(parseUpdateChannelRequest({ steering }).success).toBe(false);
    }
  });

  it('takes a message, a reassignment, and a card start', () => {
    expect(parsePostChannelMessageRequest({ text: 'Go' }).success).toBe(true);
    expect(parsePostChannelMessageRequest({ text: 'Go', signedOutAgent: 'claude' }).success).toBe(
      false,
    );
    for (const routing of ['queue', { steerTo: 'builder' }]) {
      expect(parsePostChannelMessageRequest({ text: 'Go', routing }).success).toBe(true);
    }
    for (const routing of ['other', { steerTo: '' }, { steerTo: 'builder', queue: true }]) {
      expect(parsePostChannelMessageRequest({ text: 'Go', routing }).success).toBe(false);
    }
    expect(parsePostChannelMessageRequest({ text: '' }).success).toBe(false);
    const png = { name: 'image.png', mimeType: 'image/png', dataBase64: 'iVBORw0=' };
    expect(
      parsePostChannelMessageRequest({ text: 'Go', attachments: [png, { ...png, name: 'b.png' }] })
        .success,
    ).toBe(true);
    expect(
      parsePostChannelMessageRequest({ text: 'Go', attachment: png, attachments: [png] }).success,
    ).toBe(false);
    expect(parsePostChannelMessageRequest({ text: 'x'.repeat(8001) }).success).toBe(false);
    expect(parseReassignChannelRequest({ bearerId: 'b' }).success).toBe(true);
    expect(parseStartCardChannelRequest({ boardId: 'b', cardId: 'c' }).success).toBe(true);
    expect(parseStartCardChannelRequest({ boardId: 'b' }).success).toBe(false);
  });

  it('takes a reply to a message and a list of reactions (ADR 0209)', () => {
    expect(parsePostChannelMessageRequest({ text: 'Yes', replyToId: 'm1' }).success).toBe(true);
    expect(parsePostChannelMessageRequest({ text: 'Yes', replyToId: '' }).success).toBe(false);
    expect(parsePostChannelMessageRequest({ id: crypto.randomUUID(), text: 'Yes' }).success).toBe(
      true,
    );
    expect(parsePostChannelMessageRequest({ id: 'm1', text: 'Yes' }).success).toBe(false);
    expect(parseUpdateChannelMessageRequest({ reactions: ['👍', '❤️'] }).success).toBe(true);
    expect(parseUpdateChannelMessageRequest({ reactions: [] }).success).toBe(true);
    expect(parseUpdateChannelMessageRequest({ reactions: ['🦄'] }).success).toBe(false);
    expect(parseUpdateChannelMessageRequest({}).success).toBe(false);
  });

  it('reads a message with its reply and reactions, and one from an older gateway without', () => {
    const message = {
      id: 'm2',
      channelId: 'c1',
      seq: 2,
      authorKind: 'owner',
      botId: null,
      authorName: 'Owner',
      role: 'owner',
      text: 'Agreed',
      status: 'done',
      createdAt: at,
      updatedAt: at,
    };
    expect(parseChannelMessage(message).success).toBe(true);
    const replied = parseChannelMessage({ ...message, replyToId: 'm1', reactions: ['👍'] });
    expect(replied.success && replied.data.replyToId).toBe('m1');
    expect(replied.success && replied.data.reactions).toEqual(['👍']);
    expect(parseChannelMessage({ ...message, reactions: ['nope'] }).success).toBe(false);
    const steered = parseChannelMessage({ ...message, delivery: 'steered', deliveredTo: 'b1' });
    expect(steered.success && steered.data.delivery).toBe('steered');
    expect(parseChannelMessage({ ...message, delivery: 'lost' }).success).toBe(false);
  });

  it('reads a channel with its thread', () => {
    const parsed = parseChannel({
      id: 'c1',
      title: 'Launch',
      state: 'active',
      bearerId: 'a',
      participants: ['a', 'b'],
      boardId: null,
      cardId: null,
      cardTitle: null,
      running: false,
      messageCount: 1,
      createdAt: at,
      updatedAt: at,
      messages: [
        {
          id: 'm1',
          channelId: 'c1',
          seq: 1,
          authorKind: 'owner',
          botId: null,
          authorName: 'You',
          role: 'owner',
          text: 'Go',
          status: 'done',
          createdAt: at,
          updatedAt: at,
        },
      ],
    });
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.working).toEqual([]);
  });

  it('reads the golems working, and a Stop for one golem or the whole turn (ADR 0217)', () => {
    const summary = {
      id: 'c1',
      title: 'Launch',
      state: 'active',
      bearerId: 'a',
      participants: ['a', 'b'],
      boardId: null,
      cardId: null,
      cardTitle: null,
      running: true,
      messageCount: 3,
      createdAt: at,
      updatedAt: at,
      messages: [],
    };
    const working = [
      { botId: 'a', role: 'bearer' },
      { botId: 'b', role: 'delegate' },
    ];
    const parsed = parseChannel({ ...summary, working });
    expect(parsed.success && parsed.data.working).toEqual(working);
    expect(parseChannel({ ...summary, working: [{ botId: 'b', role: 'owner' }] }).success).toBe(
      false,
    );

    expect(parseStopChannelRequest({}).data).toEqual({});
    expect(parseStopChannelRequest({ golemId: 'b' }).data).toEqual({ golemId: 'b' });
    expect(parseStopChannelRequest({ golemId: '' }).success).toBe(false);
    expect(parseStopChannelRequest({ golemId: 'b', all: true }).success).toBe(false);
  });
});

describe('channel actions', () => {
  it('offers Stop only while a turn runs and nothing but reading once archived', () => {
    expect(channelActions({ state: 'active', running: true, bearerId: 'a' })).toEqual({
      post: true,
      stop: true,
      resume: false,
      reassign: false,
      archive: true,
      edit: true,
    });
    expect(channelActions({ state: 'stopped', running: false, bearerId: 'a' })).toEqual({
      post: true,
      stop: false,
      resume: true,
      reassign: true,
      archive: true,
      edit: true,
    });
    expect(channelActions({ state: 'active', running: false, bearerId: null }).resume).toBe(false);
    expect(channelActions({ state: 'active', running: false, bearerId: null }).edit).toBe(false);
    expect(
      Object.values(channelActions({ state: 'archived', running: false, bearerId: 'a' })),
    ).toEqual([false, false, false, false, false, false]);
  });
});

describe('channel edit request', () => {
  it('takes a title, the golems, or both, and refuses an empty or oversized edit', () => {
    expect(parseUpdateChannelRequest({ title: 'Launch' }).success).toBe(true);
    expect(parseUpdateChannelRequest({ participants: ['b', 'c'] }).success).toBe(true);
    expect(parseUpdateChannelRequest({ title: 'Launch', participants: [] }).success).toBe(true);
    expect(parseUpdateChannelRequest({}).success).toBe(false);
    expect(parseUpdateChannelRequest({ title: '   ' }).success).toBe(false);
    expect(parseUpdateChannelRequest({ participants: ['b', 'b'] }).success).toBe(false);
    const nine = Array.from({ length: channelParticipantsMax + 1 }, (_, index) => `g${index}`);
    expect(parseUpdateChannelRequest({ participants: nine }).success).toBe(false);
    expect(parseUpdateChannelRequest({ bearerId: 'b' }).success).toBe(false);
  });
});

describe('channel events', () => {
  it('parses channel.changed', () => {
    expect(parseBotStreamEvent({ type: 'channel.changed', channelId: 'c1' }).success).toBe(true);
    expect(parseBotStreamEvent({ type: 'channel.changed' }).success).toBe(false);
  });
});
