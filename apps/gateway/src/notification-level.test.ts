import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { NotificationLevel, ServerEvent } from '@fauve/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { runCard } from './board-run.js';
import { runBearerTurn } from './channel-run.js';
import { runReactionTurn } from './reaction-turns.js';
import { runChatTurn, type ChatTurnDeps } from './chat-turn.js';
import type { ModelProvider, ModelTurn } from './echo-provider.js';
import { notifyInstruction, takeTurnActions } from './model-context.js';
import { createNoticeLog } from './notice-log.js';
import { createPushNotifier, type PushNote, type PushSend } from './push.js';
import { runRoutine } from './routines.js';
import { openBotStore, type BotStore } from './store.js';

const bot = {
  id: '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6',
  name: 'Nimbus',
  createdAt: '2026-11-01T10:00:00.000Z',
};
const phoneId = '00000000-0000-4000-8000-0000000000aa';
const dirs: string[] = [];
const stores: BotStore[] = [];

afterEach(async () => {
  stores.splice(0).forEach((store) => store.close());
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function freshStore(level?: NotificationLevel, guidance: string | null = null) {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-notify-'));
  dirs.push(dir);
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  stores.push(store);
  store.createBot(bot);
  if (level !== undefined) {
    store.updateBot(bot.id, { notificationLevel: level, notificationGuidance: guidance });
  }
  return store;
}

function replying(reply: string, heard: string[] = []): ModelProvider {
  return {
    id: 'openai-compatible',
    async *complete(turn: ModelTurn) {
      heard.push(turn.context ?? '');
      yield reply;
    },
  };
}

function deps(store: BotStore, provider: ModelProvider, extra: Partial<ChatTurnDeps> = {}) {
  return {
    store,
    provider,
    ids: () => crypto.randomUUID(),
    clock: () => new Date('2026-11-19T10:00:00.000Z'),
    log: () => undefined,
    ...extra,
  } satisfies ChatTurnDeps;
}

async function turn(chatDeps: ChatTurnDeps): Promise<ServerEvent[]> {
  const events: ServerEvent[] = [];
  for await (const event of runChatTurn(chatDeps, {
    botId: bot.id,
    content: 'Check my inbox',
    requestId: crypto.randomUUID(),
  })) {
    events.push(event);
  }
  return events;
}

function finished(events: readonly ServerEvent[]) {
  const last = events.at(-1);
  if (last?.type !== 'chat.done') {
    throw new Error(`the turn ended with ${last?.type ?? 'nothing'}`);
  }
  return last;
}

describe("a golem's notification level", () => {
  it('starts at full with no guidance, and keeps what the owner sets', async () => {
    const store = await freshStore();
    expect(store.getBot(bot.id)).toMatchObject({
      notificationLevel: 'full',
      notificationGuidance: null,
    });
    store.updateBot(bot.id, { notificationLevel: 'sparse', notificationGuidance: 'Only failures' });
    expect(store.getBot(bot.id)).toMatchObject({
      notificationLevel: 'sparse',
      notificationGuidance: 'Only failures',
    });
    store.updateBot(bot.id, { notificationGuidance: null });
    expect(store.getBot(bot.id)?.notificationGuidance).toBeNull();
    expect(store.getBot(bot.id)?.notificationLevel).toBe('sparse');
  });

  it("tells only a sparse golem how to notify, with the owner's guidance on one line", async () => {
    const heard: string[] = [];
    const sparse = await freshStore('sparse', 'Only when\na payment fails');
    await turn(deps(sparse, replying('Done.', heard)));
    expect(heard[0]).toContain('NOTIFY:');
    expect(heard[0]).toContain(
      `The owner's guidance on when to notify them: "Only when a payment fails".`,
    );

    const full = await freshStore('full');
    await turn(deps(full, replying('Done.', heard)));
    expect(heard[1]).not.toContain('NOTIFY:');
  });

  it('hides the NOTIFY line and gives its verdict on chat.done, weighed by the level', async () => {
    const asks = 'A payment failed.\nNOTIFY: the owner must retry it';
    const sparse = await freshStore('sparse');
    const kept = finished(await turn(deps(sparse, replying(asks))));
    expect(kept.assistantMessage.content).toBe('A payment failed.');
    expect(kept.notify).toBe(true);
    expect(finished(await turn(deps(sparse, replying('Nothing new.')))).notify).toBe(false);

    const full = await freshStore('full');
    expect(finished(await turn(deps(full, replying('Nothing new.')))).notify).toBe(true);

    const none = await freshStore('none');
    const silent = finished(await turn(deps(none, replying(asks))));
    expect(silent.assistantMessage.content).toBe('A payment failed.');
    expect(silent.notify).toBe(false);
  });

  it("tells the push whether the golem asked, for an unattended turn's reply", async () => {
    const store = await freshStore('sparse');
    const notes: PushNote[] = [];
    const notify = (note: PushNote): void => {
      notes.push(note);
    };
    await turn(deps(store, replying('Late.\nNOTIFY: done'), { unattended: true, notify }));
    await turn(deps(store, replying('Still working.'), { unattended: true, notify }));
    expect(notes.map((note) => note.event)).toEqual([
      { kind: 'reply', asked: true },
      { kind: 'reply', asked: false },
    ]);
  });

  it('holds back a sparse golem that notifies again for the same reason soon after', async () => {
    const store = await freshStore('sparse');
    const routine = store.insertRoutine({
      id: crypto.randomUUID(),
      botId: bot.id,
      name: 'Half-hourly',
      kind: 'cron',
      schedule: '*/30 * * * *',
      prompt: 'Check CI',
      quiet: false,
      createdAt: '2026-11-22T21:00:00.000Z',
      nextRunAt: '2026-11-22T22:00:00.000Z',
    });
    const notes: PushNote[] = [];
    const extra = { notify: (note: PushNote) => notes.push(note), noticeLog: createNoticeLog() };
    await runRoutine(
      deps(store, replying('CI is red.\nNOTIFY: the version workflow failed on master'), extra),
      routine,
    );
    await runRoutine(
      deps(
        store,
        replying('CI is still red.\nNOTIFY: The version workflow failed on master.'),
        extra,
      ),
      routine,
    );
    await runRoutine(
      deps(
        store,
        replying('A mail from the bank.\nNOTIFY: the bank waits for your reply today'),
        extra,
      ),
      routine,
    );
    expect(notes.map((note) => note.event)).toEqual([
      { kind: 'reply', asked: true },
      { kind: 'reply', asked: false },
      { kind: 'reply', asked: true },
    ]);
  });

  it('never holds back a notice from a turn the owner started', async () => {
    const store = await freshStore('sparse');
    const noticeLog = createNoticeLog();
    const asks = 'Pay it.\nNOTIFY: approve the wire transfer to the bank';
    expect(finished(await turn(deps(store, replying(asks), { noticeLog }))).notify).toBe(true);
    expect(finished(await turn(deps(store, replying(asks), { noticeLog }))).notify).toBe(true);
  });

  it("never lets an asked turn's NOTIFY hold back the owner's next notice", async () => {
    const store = await freshStore('sparse');
    const noticeLog = createNoticeLog();
    for await (const _event of runChatTurn(
      deps(store, replying('Done.\nNOTIFY: approve the wire transfer to the bank'), { noticeLog }),
      { botId: bot.id, content: 'From Alice', requestId: crypto.randomUUID(), askedBy: 'Alice' },
    )) {
      // drained
    }
    const owner = finished(
      await turn(
        deps(store, replying('Pay it.\nNOTIFY: approve the wire transfer to the bank'), {
          noticeLog,
        }),
      ),
    );
    expect(owner.notify).toBe(true);
  });

  it('pushes a kept routine run only when its sparse golem asked', async () => {
    const store = await freshStore('sparse');
    const routine = store.insertRoutine({
      id: crypto.randomUUID(),
      botId: bot.id,
      name: 'Hourly',
      kind: 'cron',
      schedule: '0 * * * *',
      prompt: 'Check the inbox',
      quiet: false,
      createdAt: '2026-11-19T09:00:00.000Z',
      nextRunAt: '2026-11-19T10:00:00.000Z',
    });
    const notes: PushNote[] = [];
    const notify = (note: PushNote): void => {
      notes.push(note);
    };
    await runRoutine(deps(store, replying('Nothing new.'), { notify }), routine);
    await runRoutine(
      deps(store, replying('A mail from the bank.\nNOTIFY: it needs a reply'), { notify }),
      routine,
    );
    expect(notes.map((note) => [note.body, note.event])).toEqual([
      ['Nothing new.', { kind: 'reply', asked: false }],
      ['A mail from the bank.', { kind: 'reply', asked: true }],
    ]);
  });
});

describe('the push notifier and the notification level', () => {
  async function subscribed(level: NotificationLevel) {
    const store = await freshStore(level);
    store.insertDevice(
      {
        id: phoneId,
        name: 'Phone',
        platform: 'ios',
        role: 'phone',
        createdAt: '2026-11-11T09:00:00.000Z',
        revokedAt: null,
        lastSeenAt: null,
      },
      `hash-${phoneId}`,
    );
    store.savePushSubscription({
      endpoint: 'https://web.push.apple.com/QGuQyavXutnMH8mm',
      deviceId: phoneId,
      p256dh: 'BOrw_p256dh-key',
      auth: 'auth_key-1',
      createdAt: '2026-11-11T10:00:00.000Z',
    });
    const sent: string[] = [];
    const send: PushSend = (_subscription, payload) => {
      sent.push((JSON.parse(payload) as { body: string }).body);
      return Promise.resolve();
    };
    return {
      store,
      notify: createPushNotifier(store, { subject: 'mailto:o@example.com', send }),
      sent,
    };
  }

  it.each([
    ['full', 'Report.', true],
    ['sparse', 'Report.', false],
    ['sparse', 'Report.\nNOTIFY: approve the order', true],
    ['none', 'Report.\nNOTIFY: approve the order', false],
  ] as const)(
    'filters channel, card and reaction pushes at %s for %s',
    async (level, answer, expected) => {
      const { store, notify, sent } = await subscribed(level);
      const chat = deps(store, replying(answer), { notify, noticeLog: createNoticeLog() });
      const at = chat.clock().toISOString();
      const channelId = chat.ids();
      const ownerId = chat.ids();
      const rowId = chat.ids();
      store.createChannel(
        {
          id: channelId,
          title: 'Orders',
          bearerId: bot.id,
          participants: [],
          boardId: null,
          cardId: null,
        },
        at,
      );
      store.openChannelTurn(
        channelId,
        {
          id: ownerId,
          authorKind: 'owner',
          botId: null,
          authorName: 'Owner',
          role: 'owner',
          text: 'Check the order',
          status: 'done',
        },
        rowId,
        at,
      );
      await runBearerTurn(chat, channelId, rowId, ownerId);
      expect.soft(sent.splice(0)).toEqual(expected ? ['Report.'] : []);

      const boardId = chat.ids();
      const id = chat.ids();
      store.createBoard(
        { id: boardId, name: 'Shop', description: '', context: '', autoRun: false },
        at,
      );
      store.createCard(
        boardId,
        {
          id,
          title: 'Check order',
          description: '',
          column: 'todo',
          priority: 'normal',
          dependsOn: [],
          golemId: bot.id,
        },
        at,
      );
      store.startCardRun(boardId, id, at);
      await runCard(chat, store.getBoard(boardId)!, store.getCard(boardId, id)!, null);
      expect.soft(sent.splice(0)).toEqual(expected ? ['Report.'] : []);

      const message = store.listMessages(bot.id)!.at(-1)!;
      store.setReactions(bot.id, message.id, ['👍']);
      expect(await runReactionTurn(chat, bot.id)).toBe('kept');
      expect(sent).toEqual(expected ? ['Report.'] : []);
    },
  );

  const reply = (body: string, asked: boolean): PushNote => ({
    title: 'Nimbus',
    body,
    botId: bot.id,
    event: { kind: 'reply', asked },
  });
  const card: PushNote = {
    title: 'Nimbus asks to write_file',
    body: 'Open Fauve to approve or deny.',
    botId: bot.id,
    event: { kind: 'attention' },
  };

  it('sends every note at full', async () => {
    const { notify, sent } = await subscribed('full');
    notify(reply('plain', false));
    notify(card);
    expect(sent).toEqual(['plain', 'Open Fauve to approve or deny.']);
  });

  it("sends a sparse golem's reply only when it asked, and every card", async () => {
    const { notify, sent } = await subscribed('sparse');
    notify(reply('plain', false));
    notify(reply('asked', true));
    notify(card);
    expect(sent).toEqual(['asked', 'Open Fauve to approve or deny.']);
  });

  it('sends nothing at none, not even a card', async () => {
    const { notify, sent } = await subscribed('none');
    notify(reply('asked', true));
    notify(card);
    expect(sent).toEqual([]);
  });
});

describe('the NOTIFY line', () => {
  it('is taken with the other closing lines, and only from the closing run', () => {
    const taken = takeTurnActions('Report.\nNOTIFY: urgent\nUSED SKILL: inbox', {
      golem: false,
      mcpCapable: false,
    });
    expect(taken).toMatchObject({ reply: 'Report.', notify: true, usedSkills: ['inbox'] });
    const quoted = takeTurnActions('NOTIFY: quoted early\nThen the report.', {
      golem: false,
      mcpCapable: false,
    });
    expect(quoted).toMatchObject({
      reply: 'NOTIFY: quoted early\nThen the report.',
      notify: false,
    });
  });

  it('names no guidance when the owner gave none', () => {
    expect(notifyInstruction(null)).not.toContain('guidance');
    expect(notifyInstruction('   ')).not.toContain('guidance');
  });

  it('keeps a sparse golem silent by default, with the owner guidance first and ruling', () => {
    const heard = notifyInstruction('Only when my immediate attention is needed');
    expect(
      heard.startsWith(
        `The owner's guidance on when to notify them: "Only when my immediate attention is needed". It outranks everything below.`,
      ),
    ).toBe(true);
    expect(heard).toContain('stay silent by default');
    expect(heard).toContain('an alert or a failure that needs nothing from them');
    expect(heard).toContain('something you or a routine already reported');
    expect(heard).not.toContain('something that went wrong');
    expect(heard).toContain(
      'NOTIFY: <what the owner must do, with no time of day or run count; keep any amount, id, or deadline that tells it apart>',
    );
  });
});
