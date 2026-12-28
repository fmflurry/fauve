import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { channelMessagesMax, channelParticipantsMax } from '@fauve/shared';
import { afterEach, describe, expect, it } from 'vitest';
import type { NewChannelMessage } from './channel-store.js';
import { openBotStore, type BotStore } from './store.js';

const at = '2026-11-27T10:00:00.000Z';
const alice = 'aaaaaaaa-0000-4000-8000-000000000001';
const bob = 'aaaaaaaa-0000-4000-8000-000000000002';
const carol = 'aaaaaaaa-0000-4000-8000-000000000003';

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function open(): Promise<BotStore> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-channel-store-'));
  dirs.push(dir);
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  store.createBot({ id: alice, name: 'Alice', createdAt: at });
  store.createBot({ id: bob, name: 'Bob', createdAt: at });
  store.createBot({ id: carol, name: 'Carol', createdAt: at });
  return store;
}

let next = 0;
function owner(text: string): NewChannelMessage {
  next += 1;
  return {
    id: `m-${next}`,
    authorKind: 'owner',
    botId: null,
    authorName: 'Owner',
    role: 'owner',
    text,
    status: 'done',
  };
}

function notice(): NewChannelMessage {
  return { ...owner('handed over'), role: 'notice' };
}

function create(store: BotStore, participants: string[] = [bob]) {
  const created = store.createChannel(
    { id: 'c1', title: 'Launch', bearerId: alice, participants, boardId: null, cardId: null },
    at,
  );
  if (typeof created === 'string') {
    throw new Error(created);
  }
  return created;
}

describe('channel store', () => {
  it('keeps batched summaries identical to individual reads across channels', async () => {
    const store = await open();
    try {
      create(store, [bob, carol]);
      store.createChannel(
        {
          id: 'c2',
          title: 'Other',
          bearerId: carol,
          participants: [bob],
          boardId: null,
          cardId: null,
        },
        at,
      );
      store.appendChannelMessage('c1', owner('one'), at);
      store.appendChannelMessage('c1', owner('two'), at);
      store.appendChannelMessage('c2', owner('three'), at);
      const summaries = store.listChannels();
      expect(summaries).toHaveLength(2);
      expect(summaries).toEqual(summaries.map(({ id }) => store.getChannelSummary(id)));
    } finally {
      store.close();
    }
  });

  it('creates a channel whose bearer leads its participants', async () => {
    const store = await open();
    const channel = create(store, [bob, alice]);
    expect(channel).toMatchObject({
      messageThread: false,
      title: 'Launch',
      state: 'active',
      bearerId: alice,
      participants: [alice, bob],
      running: false,
      messageCount: 0,
    });
    expect(store.listChannels().map((entry) => entry.id)).toEqual(['c1']);
  });

  it('persists each channel’s steering across restarts and clears a removed target', async () => {
    const store = await open();
    expect(create(store).steering).toBe('auto');
    store.createChannel(
      {
        id: 'c2',
        title: 'Other',
        bearerId: alice,
        participants: [bob],
        boardId: null,
        cardId: null,
      },
      at,
    );
    expect(store.editChannel('c1', { steering: 'queue' }, 'n1', at)).toMatchObject({
      steering: 'queue',
    });
    expect(store.getChannel('c2')?.steering).toBe('auto');
    expect(
      store.editChannel('c2', { steering: { steerTo: carol }, title: 'Invalid' }, 'n2', at),
    ).toBe('not_participant');
    expect(store.getChannel('c2')?.title).toBe('Other');
    store.editChannel('c2', { steering: { steerTo: bob } }, 'n3', at);
    store.close();
    const restarted = openBotStore(path.join(dirs.at(-1)!, 'fauve.sqlite'));
    try {
      expect(restarted.getChannel('c1')).toMatchObject({ steering: 'queue', messages: [] });
      expect(restarted.getChannel('c2')).toMatchObject({
        steering: { steerTo: bob },
        messages: [],
      });
      expect(restarted.editChannel('c2', { participants: [] }, 'n4', at)).toMatchObject({
        steering: 'auto',
      });
      expect(
        restarted.editChannel(
          'c1',
          { participants: [carol], steering: { steerTo: carol } },
          'n5',
          at,
        ),
      ).toMatchObject({ steering: { steerTo: carol } });
      expect(restarted.editChannel('c1', { steering: 'auto' }, 'n6', at)).toMatchObject({
        steering: 'auto',
      });
    } finally {
      restarted.close();
    }
  });

  it('refuses an unknown or shared golem and too many participants, and keeps nothing', async () => {
    const store = await open();
    const base = { title: 'T', boardId: null, cardId: null };
    expect(
      store.createChannel({ ...base, id: 'x', bearerId: 'nobody', participants: [] }, at),
    ).toBe('unknown_golem');
    expect(
      store.createChannel({ ...base, id: 'y', bearerId: alice, participants: ['nobody'] }, at),
    ).toBe('unknown_golem');
    const many = Array.from({ length: channelParticipantsMax }, (_, index) => `g${index}`);
    for (const id of many) {
      store.createBot({ id, name: id, createdAt: at });
    }
    expect(store.createChannel({ ...base, id: 'z', bearerId: alice, participants: many }, at)).toBe(
      'participants_limit',
    );
    const member = store.createMember({ id: 'mem', name: 'Ana', createdAt: at });
    store.updateMember(member.id, { golemIds: [carol] });
    expect(
      store.createChannel({ ...base, id: 'w', bearerId: alice, participants: [carol] }, at),
    ).toBe('sealed_golem');
    expect(store.listChannels()).toEqual([]);
  });

  it('opens one bearer turn at a time and orders the thread', async () => {
    const store = await open();
    create(store);
    const opened = store.openChannelTurn('c1', owner('Ship it'), 'b1', at);
    if (typeof opened === 'string') {
      throw new Error(opened);
    }
    expect(opened.ownerMessage?.seq).toBe(1);
    expect(opened.bearerMessage).toMatchObject({
      seq: 2,
      authorKind: 'golem',
      botId: alice,
      authorName: 'Alice',
      role: 'bearer',
      status: 'running',
    });
    expect(opened.channel.running).toBe(true);
    expect(store.openChannelTurn('c1', owner('Again'), 'b2', at)).toBe('running');
    expect(store.reassignChannel('c1', bob, notice(), at)).toBe('running');
    store.updateChannelMessage('c1', 'b1', { text: 'Shipped', status: 'done' }, at);
    expect(store.getChannel('c1')?.messages.map((message) => message.text)).toEqual([
      'Ship it',
      'Shipped',
    ]);
  });

  it('reassigns only to a participant, in one step with its notice', async () => {
    const store = await open();
    create(store);
    expect(store.reassignChannel('c1', carol, notice(), at)).toBe('not_participant');
    const moved = store.reassignChannel('c1', bob, notice(), at);
    expect(moved).toMatchObject({ bearerId: bob, messageCount: 1 });
    expect(store.getChannel('c1')?.messages[0]?.role).toBe('notice');
  });

  it('stops a turn keeping its words, and a late write keeps the stop', async () => {
    const store = await open();
    create(store);
    store.openChannelTurn('c1', owner('Go'), 'b1', at);
    store.updateChannelMessage('c1', 'b1', { text: 'Half way' }, at);
    expect(store.stopChannel('c1', at)).toMatchObject({ state: 'stopped', running: false });
    store.updateChannelMessage('c1', 'b1', { text: 'Half way, then more', status: 'done' }, at);
    expect(store.getChannel('c1')?.messages[1]).toMatchObject({
      text: 'Half way, then more',
      status: 'stopped',
    });
    const resumed = store.openChannelTurn('c1', null, 'b2', at);
    expect(typeof resumed === 'string' ? resumed : resumed.channel.state).toBe('active');
  });

  it('archives read-only and keeps the thread', async () => {
    const store = await open();
    create(store);
    store.openChannelTurn('c1', owner('Go'), 'b1', at);
    expect(store.archiveChannel('c1', at)).toMatchObject({ state: 'archived', running: false });
    expect(store.openChannelTurn('c1', owner('More'), 'b2', at)).toBe('archived');
    expect(store.reassignChannel('c1', bob, notice(), at)).toBe('archived');
    expect(store.renameChannel('c1', 'New', at)).toBe('archived');
    expect(store.getChannel('c1')?.messages).toHaveLength(2);
  });

  it('refuses a turn once the thread is full', async () => {
    const store = await open();
    create(store);
    for (let index = 0; index < channelMessagesMax - 1; index += 1) {
      store.appendChannelMessage('c1', owner(`n${index}`), at);
    }
    expect(store.openChannelTurn('c1', owner('one more'), 'b1', at)).toBe('full');
  });

  it('loses the bearer when its golem is deleted, until the owner reassigns', async () => {
    const store = await open();
    create(store);
    store.deleteBot(alice);
    expect(store.getChannelSummary('c1')).toMatchObject({ bearerId: null, participants: [bob] });
    expect(store.openChannelTurn('c1', owner('Go'), 'b1', at)).toBe('no_bearer');
    expect(store.reassignChannel('c1', carol, notice(), at)).toBe('not_participant');
    expect(store.reassignChannel('c1', bob, notice(), at)).toMatchObject({ bearerId: bob });
  });

  it('enrolls a replacement when the last participant was deleted and keeps the thread', async () => {
    const store = await open();
    create(store, []);
    store.openChannelTurn('c1', owner('Go'), 'b1', at);
    store.updateChannelMessage('c1', 'b1', { text: 'Ready', status: 'done' }, at);
    store.deleteBot(alice);
    const member = store.createMember({ id: 'mem', name: 'Ana', createdAt: at });
    store.updateMember(member.id, { golemIds: [carol] });

    expect(store.reassignChannel('c1', alice, notice(), at)).toBe('unknown_golem');
    expect(store.reassignChannel('c1', carol, notice(), at)).toBe('sealed_golem');
    expect(store.getChannelSummary('c1')).toMatchObject({ bearerId: null, participants: [] });
    expect(store.reassignChannel('c1', bob, notice(), at)).toMatchObject({
      bearerId: bob,
      participants: [bob],
    });
    expect(store.getChannel('c1')?.messages.map((row) => row.text)).toEqual([
      'Go',
      'Ready',
      'handed over',
    ]);
    expect(store.openChannelTurn('c1', owner('Continue'), 'b2', at)).toMatchObject({
      bearerMessage: { botId: bob },
    });
  });

  it('fails a turn a stopped gateway left running', async () => {
    const store = await open();
    create(store);
    store.openChannelTurn('c1', owner('Go'), 'b1', at);
    expect(store.failInterruptedChannelTurns(at)).toBe(1);
    expect(store.getChannel('c1')?.messages[1]).toMatchObject({
      status: 'failed',
      text: 'The gateway stopped during this turn.',
    });
  });

  it('renames and changes the golems in one step, keeps the bearer, and writes a notice', async () => {
    const store = await open();
    create(store, [bob]);
    const edited = store.editChannel('c1', { title: 'Launch v2', participants: [carol] }, 'n1', at);
    expect(edited).toMatchObject({
      title: 'Launch v2',
      bearerId: alice,
      participants: [alice, carol],
    });
    expect(store.getChannel('c1')?.messages.map((message) => [message.role, message.text])).toEqual(
      [
        [
          'notice',
          'The owner added Carol to the channel; it reads this thread from its next turn. The owner took Bob out of the channel; it gets no more messages here.',
        ],
      ],
    );
    store.editChannel('c1', { title: 'Launch v3' }, 'n2', at);
    expect(store.getChannel('c1')?.messageCount).toBe(1);
  });

  it('refuses past the golem limit, an unknown or newly shared golem, and changes nothing', async () => {
    const store = await open();
    create(store, [bob]);
    const many = Array.from({ length: channelParticipantsMax }, (_, index) => `g${index}`);
    for (const id of many) {
      store.createBot({ id, name: id, createdAt: at });
    }
    expect(store.editChannel('c1', { title: 'Nope', participants: many }, 'n1', at)).toBe(
      'participants_limit',
    );
    expect(store.editChannel('c1', { participants: many.slice(1) }, 'n2', at)).toMatchObject({
      participants: [alice, ...many.slice(1)],
    });
    expect(store.editChannel('c1', { participants: [bob, 'nobody'] }, 'n3', at)).toBe(
      'unknown_golem',
    );
    const member = store.createMember({ id: 'mem', name: 'Ana', createdAt: at });
    store.updateMember(member.id, { golemIds: [carol, 'g1'] });
    expect(store.editChannel('c1', { participants: [carol] }, 'n4', at)).toBe('sealed_golem');
    expect(
      store.editChannel('c1', { title: 'Kept', participants: ['g1'] }, 'n5', at),
    ).toMatchObject({ title: 'Kept', participants: [alice, 'g1'] });
    expect(store.getChannelSummary('c1')?.title).toBe('Kept');
  });

  it('edits nothing of an archived channel or one whose bearer was deleted', async () => {
    const store = await open();
    create(store, [bob]);
    store.deleteBot(alice);
    expect(store.editChannel('c1', { participants: [carol] }, 'n1', at)).toBe('no_bearer');
    expect(store.editChannel('c1', { title: 'Renamed' }, 'n2', at)).toMatchObject({
      title: 'Renamed',
    });
    store.archiveChannel('c1', at);
    expect(store.editChannel('c1', { title: 'Again' }, 'n3', at)).toBe('archived');
    expect(store.editChannel('nope', { title: 'Again' }, 'n4', at)).toBe('not_found');
  });

  it('edits a running channel without stopping its turn', async () => {
    const store = await open();
    create(store, [bob, carol]);
    expect(typeof store.openChannelTurn('c1', owner('Go'), 'row', at)).toBe('object');
    const edited = store.editChannel('c1', { title: 'Live', participants: [carol] }, 'n1', at);
    expect(edited).toMatchObject({ running: true, state: 'active', participants: [alice, carol] });
    expect(store.getChannel('c1')?.messages.find((message) => message.id === 'row')?.status).toBe(
      'running',
    );
  });

  it('takes the edit on a full thread, with no notice', async () => {
    const store = await open();
    create(store, [bob]);
    for (let index = 0; index < channelMessagesMax; index += 1) {
      store.appendChannelMessage('c1', owner(`m${index}`), at);
    }
    expect(store.editChannel('c1', { participants: [] }, 'n1', at)).toMatchObject({
      participants: [alice],
      messageCount: channelMessagesMax,
    });
  });

  it('keeps a reply and the reactions on a message, across a reopen of the database', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-channel-store-'));
    dirs.push(dir);
    const file = path.join(dir, 'fauve.sqlite');
    const store = openBotStore(file);
    store.createBot({ id: alice, name: 'Alice', createdAt: at });
    create(store, []);
    const first = owner('Two options?');
    const opened = store.openChannelTurn('c1', first, 'r1', at);
    expect(typeof opened).toBe('object');
    store.updateChannelMessage('c1', 'r1', { text: 'A or B', status: 'done' }, at);
    expect(store.openChannelTurn('c1', { ...owner('B'), replyToId: 'nowhere' }, 'r2', at)).toBe(
      'message_not_found',
    );
    expect(store.getChannel('c1')?.messages).toHaveLength(2);
    const reply = { ...owner('B'), replyToId: 'r1' };
    expect(typeof store.openChannelTurn('c1', reply, 'r2', at)).toBe('object');
    store.stopChannel('c1', at);
    expect(store.setChannelMessageReactions('c1', 'r1', ['👍', '❤️', '👍'])).toMatchObject({
      reactions: ['👍', '❤️'],
    });
    expect(store.setChannelMessageReactions('c1', first.id, ['😂'])).toMatchObject({
      reactions: ['😂'],
    });
    expect(store.setChannelMessageReactions('c1', 'nowhere', ['😂'])).toBe('message_not_found');
    expect(store.setChannelMessageReactions('gone', 'r1', ['😂'])).toBe('not_found');
    store.close();

    const again = openBotStore(file);
    const messages = again.getChannel('c1')?.messages ?? [];
    expect(messages.find((m) => m.id === reply.id)?.replyToId).toBe('r1');
    expect(messages.find((m) => m.id === 'r1')?.reactions).toEqual(['👍', '❤️']);
    expect(messages.find((m) => m.id === first.id)?.reactions).toEqual(['😂']);
    expect(messages.find((m) => m.id === 'r2')).not.toHaveProperty('replyToId');
    expect(messages.find((m) => m.id === 'r2')).not.toHaveProperty('reactions');
    expect(again.setChannelMessageReactions('c1', 'r1', [])).not.toHaveProperty('reactions');
    again.archiveChannel('c1', at);
    expect(again.setChannelMessageReactions('c1', 'r1', ['👍'])).toBe('archived');
    again.close();
  });

  it('tells listeners after a change commits', async () => {
    const store = await open();
    const heard: string[] = [];
    store.onChannelChange((id) => heard.push(id));
    create(store);
    await Promise.resolve();
    expect(heard).toEqual(['c1']);
  });
});

it('remembers the original save date on disk and rolls back a thread with a missing source', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-channel-store-'));
  dirs.push(dir);
  const file = path.join(dir, 'fauve.sqlite');
  const store = openBotStore(file);
  store.createBot({ id: alice, name: 'Alice', createdAt: at });
  store.appendMessage({
    id: 'm',
    botId: alice,
    role: 'user',
    content: 'Keep',
    createdAt: at,
    screenshotId: null,
    sourceDeviceId: null,
  });
  store.bookmark(alice, 'm', at);
  const channel = {
    id: 'c',
    title: 'Saved',
    bearerId: alice,
    participants: [],
    boardId: null,
    cardId: null,
  };
  expect(store.createChannel({ ...channel, threadFrom: 'missing' }, at)).toBe('message_not_found');
  expect(store.listChannels()).toHaveLength(0);
  store.createChannel({ ...channel, threadFrom: 'm' }, '2026-12-01T10:00:00.000Z');
  store.close();

  const again = openBotStore(file);
  try {
    expect(again.bookmarks(alice)).toEqual([
      { messageId: 'm', savedAt: at, thread: { id: 'c', title: 'Saved' } },
    ]);
    again.bookmark(alice, 'm', null);
    expect(again.listChannels().find((row) => row.id === 'c')?.messageThread).toBe(true);
    expect(again.getChannel('c')?.messageThread).toBe(true);
    again.deleteChannel('c');
    expect(again.bookmarks(alice)).toEqual([]);
  } finally {
    again.close();
  }
});
