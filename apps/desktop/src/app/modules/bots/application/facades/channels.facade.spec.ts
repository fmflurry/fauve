import type { TransferChannelRequest } from '@fauve/shared';
import { TestBed } from '@angular/core/testing';
import type {
  Channel,
  ChannelMessage,
  ChannelSummary,
  CreateChannelRequest,
  MessageReaction,
  OwnerFile,
  StartCardChannelRequest,
  UpdateChannelRequest,
} from '@fauve/shared';
import { channelParticipantsMax } from '@fauve/shared';
import { Observable, Subject, of, throwError } from 'rxjs';
import { describe, expect, it } from 'vitest';
import { ChannelsFacade } from '@/modules/bots/application/facades/channels.facade';
import { ChannelChanges } from '@/modules/bots/application/services/channel-changes';
import { ChannelsUseCase } from '@/modules/bots/application/use-cases/channels.use-case';
import { ChannelsPort, type ChannelFilter } from '@/modules/bots/core/ports/channels.port';
import { GatewayRequestError } from '@/modules/bots/core/models/gateway-request-error';

const at = '2026-11-27T10:00:00.000Z';

function summary(id: string, patch: Partial<ChannelSummary> = {}): ChannelSummary {
  return {
    id,
    title: `Channel ${id}`,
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
    ...patch,
  };
}

function full(id: string, patch: Partial<Channel> = {}): Channel {
  return { ...summary(id), messages: [], ...patch };
}

class FakePort extends ChannelsPort {
  listed: ChannelSummary[] = [summary('a')];
  failure: Error | null = null;
  readonly calls: unknown[][] = [];

  private answer<T>(value: T): Observable<T> {
    return this.failure === null ? of(value) : throwError(() => this.failure);
  }

  list(filter?: ChannelFilter): Observable<ChannelSummary[]> {
    this.calls.push(filter === undefined ? ['list'] : ['list', filter]);
    return this.answer(this.listed);
  }
  opened: Partial<Channel> = {};
  get(id: string): Observable<Channel> {
    this.calls.push(['get', id]);
    return this.answer(full(id, this.opened));
  }
  transfer(request: TransferChannelRequest): Observable<Channel> {
    this.calls.push(['transfer', request]);
    return this.answer(full('new'));
  }
  create(request: CreateChannelRequest): Observable<Channel> {
    this.calls.push(['create', request]);
    return this.answer(full('new', { title: request.title }));
  }
  startFromCard(request: StartCardChannelRequest): Observable<Channel> {
    this.calls.push(['from-card', request]);
    return this.answer(full('card', { boardId: request.boardId, cardId: request.cardId }));
  }
  update(id: string, patch: UpdateChannelRequest): Observable<Channel> {
    this.calls.push(['update', id, patch]);
    const bearerId = this.opened.bearerId ?? 'g1';
    return this.answer(
      full(id, {
        ...this.opened,
        ...(patch.title === undefined ? {} : { title: patch.title }),
        ...(patch.participants === undefined
          ? {}
          : { participants: [bearerId, ...patch.participants] }),
      }),
    );
  }
  readonly postedIds: string[] = [];
  held: Subject<Channel> | null = null;
  post(
    id: string,
    text: string,
    _files?: readonly OwnerFile[],
    replyToId?: string,
    messageId?: string,
  ): Observable<Channel> {
    this.calls.push(replyToId === undefined ? ['post', id, text] : ['post', id, text, replyToId]);
    this.postedIds.push(messageId ?? '');
    if (this.held !== null) {
      return this.held.asObservable();
    }
    const stored = row(messageId ?? 'x', {
      authorKind: 'owner',
      role: 'owner',
      text,
      channelId: id,
    });
    return this.answer(
      full(id, {
        ...this.opened,
        running: true,
        messages: [...(this.opened.messages ?? []), stored],
      }),
    );
  }
  react(
    id: string,
    messageId: string,
    reactions: readonly MessageReaction[],
  ): Observable<ChannelMessage> {
    this.calls.push(['react', id, messageId, reactions]);
    const found = (this.opened.messages ?? []).find((entry) => entry.id === messageId);
    if (found === undefined) {
      return throwError(() => new GatewayRequestError('message_not_found', 'Not in the thread'));
    }
    return this.answer({ ...found, reactions: [...reactions] });
  }
  stop(id: string, golemId?: string): Observable<Channel> {
    this.calls.push(golemId === undefined ? ['stop', id] : ['stop', id, golemId]);
    return this.answer(
      golemId === undefined || golemId === 'g1'
        ? full(id, { state: 'stopped' })
        : full(id, { running: true, working: [{ botId: 'g1', role: 'bearer' }] }),
    );
  }
  resume(id: string): Observable<Channel> {
    this.calls.push(['resume', id]);
    return this.answer(full(id, { running: true }));
  }
  reassign(id: string, bearerId: string): Observable<Channel> {
    this.calls.push(['reassign', id, bearerId]);
    return this.answer(full(id, { bearerId }));
  }
  remove(id: string): Observable<void> {
    this.calls.push(['remove', id]);
    return this.answer(undefined);
  }
  archive(id: string): Observable<Channel> {
    this.calls.push(['archive', id]);
    return this.answer(full(id, { state: 'archived' }));
  }
}

function setup(): { facade: ChannelsFacade; port: FakePort; changes: ChannelChanges } {
  const port = new FakePort();
  TestBed.configureTestingModule({
    providers: [
      ChannelsFacade,
      ChannelsUseCase,
      ChannelChanges,
      { provide: ChannelsPort, useValue: port },
    ],
  });
  return {
    facade: TestBed.inject(ChannelsFacade),
    port,
    changes: TestBed.inject(ChannelChanges),
  };
}

function row(id: string, patch: Partial<ChannelMessage> = {}): ChannelMessage {
  return {
    id,
    channelId: 'a',
    seq: 1,
    authorKind: 'golem',
    botId: 'g1',
    authorName: 'Builder',
    role: 'bearer',
    text: `Words of ${id}`,
    status: 'done',
    createdAt: at,
    updatedAt: at,
    ...patch,
  };
}

const count = (port: FakePort, kind: string): number =>
  port.calls.filter((call) => call[0] === kind).length;

describe('ChannelsFacade', () => {
  it('reads the list and the open channel, and closes it with null', () => {
    const { facade, port } = setup();
    facade.load();
    facade.open('a');

    expect(facade.channels()).toEqual(port.listed);
    expect(facade.channel()?.id).toBe('a');

    facade.open(null);
    expect(facade.channel()).toBeNull();
  });

  it('keeps the open thread when deleting a different channel or when deletion fails', () => {
    const { facade, port } = setup();
    facade.open('a');
    facade.remove('b');
    expect(facade.removed()).toBe('b');
    expect(facade.channel()?.id).toBe('a');
    port.failure = new GatewayRequestError('unavailable', 'Gateway unavailable');
    facade.remove('a');
    expect(facade.busy()).toBe(false);
    expect(facade.error()).toBe('Gateway unavailable');
    expect(facade.channel()?.id).toBe('a');
    port.failure = new GatewayRequestError('channel_not_found', 'Channel not found');
    facade.remove('a');
    expect(facade.error()).toBeNull();
    expect(facade.channel()).toBeNull();
    expect(facade.removed()).toBe('a');
  });

  it('reads again the list, and the open channel only when the change names it or none', () => {
    const { facade, port, changes } = setup();
    facade.load();
    facade.open('a');

    changes.tell('b');
    expect([count(port, 'list'), count(port, 'get')]).toEqual([2, 1]);

    changes.tell('a');
    expect([count(port, 'list'), count(port, 'get')]).toEqual([3, 2]);

    changes.tell(null);
    expect([count(port, 'list'), count(port, 'get')]).toEqual([4, 3]);
  });

  it('reads nothing on a change before a page asks', () => {
    const { port, changes } = setup();
    changes.tell(null);
    expect(port.calls).toEqual([]);
  });

  it('acts on the open channel and shows the channel the answer gives', () => {
    const { facade, port } = setup();
    facade.load();
    facade.open('a');
    let sent = 0;

    facade.post('Hello', () => (sent += 1));
    expect(sent).toBe(1);
    expect(facade.channel()?.running).toBe(true);
    facade.stop();
    expect(facade.channel()?.state).toBe('stopped');
    facade.resume();
    facade.reassign('g2');
    expect(facade.channel()?.bearerId).toBe('g2');
    facade.archive();
    expect(facade.channel()?.state).toBe('archived');

    expect(port.calls.filter((call) => call[0] !== 'list' && call[0] !== 'get')).toEqual([
      ['post', 'a', 'Hello'],
      ['stop', 'a'],
      ['resume', 'a'],
      ['reassign', 'a', 'g2'],
      ['archive', 'a'],
    ]);
    expect(count(port, 'list')).toBe(6);
  });

  it('stops one golem the owner confirmed, and says which stop failed (ADR 0217)', () => {
    const { facade, port } = setup();
    facade.open('a');
    facade.stop('g2');
    expect(facade.channel()).toMatchObject({
      state: 'active',
      running: true,
      working: [{ botId: 'g1', role: 'bearer' }],
    });
    facade.stop('g1');
    expect(facade.channel()?.state).toBe('stopped');
    expect(port.calls.filter((call) => call[0] === 'stop')).toEqual([
      ['stop', 'a', 'g2'],
      ['stop', 'a', 'g1'],
    ]);

    port.failure = new Error('');
    facade.stop('g2');
    expect(facade.error()).toBe('The agent did not stop');
    facade.stop();
    expect(facade.error()).toBe('The channel did not stop');
  });

  describe('replies and reactions (ADR 0209)', () => {
    it('sends the next message as a reply, then drops the reply; a refusal keeps it', () => {
      const { facade, port } = setup();
      port.opened = { messages: [row('m1'), row('m2', { authorKind: 'owner', role: 'owner' })] };
      facade.open('a');
      const target = facade.channel()?.messages[0];
      if (target === undefined) {
        throw new Error('no thread');
      }
      facade.replyTo(target);
      expect(facade.replyingTo()?.id).toBe('m1');

      port.failure = new Error('refused');
      facade.post('Not now', () => undefined);
      expect(facade.replyingTo()).toBeNull();
      expect(facade.thread().at(-1)).toMatchObject({ replyToId: 'm1', outbox: 'failed' });
      port.failure = null;
      facade.replyTo(target);

      let sent = 0;
      facade.post('Yes, that one', () => (sent += 1));
      expect(port.calls.filter((call) => call[0] === 'post').at(-1)).toEqual([
        'post',
        'a',
        'Yes, that one',
        'm1',
      ]);
      expect(sent).toBe(1);
      expect(facade.replyingTo()).toBeNull();
      facade.post('And another', () => undefined);
      expect(port.calls.at(-1)).toEqual(['post', 'a', 'And another']);
    });

    it("quotes only the open channel's message, and drops the reply with the channel", () => {
      const { facade, port } = setup();
      port.opened = { messages: [row('m1')] };
      facade.open('a');
      facade.replyTo(row('m9', { channelId: 'b' }));
      expect(facade.replyingTo()).toBeNull();
      facade.replyTo(row('m1'));
      expect(facade.replyingTo()?.id).toBe('m1');
      facade.replyTo(null);
      expect(facade.replyingTo()).toBeNull();
      facade.replyTo(row('m1'));
      facade.open('b');
      facade.open('a');
      expect(facade.replyingTo()).toBeNull();
    });

    it('toggles a reaction from the newest copy and shows the answer at once', () => {
      const { facade, port } = setup();
      port.opened = { messages: [row('m1', { reactions: ['❤️'] }), row('m2')] };
      facade.open('a');
      facade.react(row('m1'), '👍');
      expect(port.calls.at(-1)).toEqual(['react', 'a', 'm1', ['❤️', '👍']]);
      expect(facade.channel()?.messages[0]?.reactions).toEqual(['❤️', '👍']);
      expect(facade.channel()?.messages[1]?.reactions).toBeUndefined();

      facade.react(row('m1'), '❤️');
      expect(port.calls.at(-1)).toEqual(['react', 'a', 'm1', ['👍']]);
      expect(facade.channel()?.messages[0]?.reactions).toEqual(['👍']);
    });

    it("says why a reaction failed, and reacts on no archived or other channel's message", () => {
      const { facade, port } = setup();
      port.opened = { messages: [row('m1')] };
      facade.open('a');
      facade.react(row('gone'), '👍');
      expect(facade.error()).toBe('Not in the thread');
      facade.react(row('m1', { channelId: 'b' }), '👍');
      expect(count(port, 'react')).toBe(1);
      port.opened = { state: 'archived', messages: [row('m1')] };
      facade.open('b');
      facade.open('a');
      facade.react(row('m1'), '👍');
      expect(count(port, 'react')).toBe(1);
    });
  });

  it('names what an older gateway refused in a pasted message, and keeps the text', () => {
    const { facade, port } = setup();
    facade.open('a');
    port.failure = new GatewayRequestError('invalid_channel', 'The channel request is invalid');

    facade.post('Read Domain-Driven Design', () => undefined);

    expect(facade.error()).toContain('most likely an invisible character pasted from a document');
    expect(facade.thread().map((entry) => [entry.text, entry.outbox])).toEqual([
      ['Read Domain-Driven Design', 'failed'],
    ]);
  });

  it("says the gateway's refusal and keeps the message in the thread, for Retry or Remove", () => {
    const { facade, port } = setup();
    facade.open('a');
    port.failure = new GatewayRequestError('channel_full', 'The channel is full');
    let sent = 0;

    facade.post('Hello', () => (sent += 1));

    expect(sent).toBe(1);
    expect(facade.error()).toBe(
      'The message was not sent: The channel is full. It stays in the thread: Retry sends it again.',
    );
    expect(facade.busy()).toBe(false);
    expect(facade.thread().map((entry) => [entry.text, entry.outbox])).toEqual([
      ['Hello', 'failed'],
    ]);
    facade.dismissError();
    expect(facade.error()).toBeNull();

    port.failure = null;
    const id = port.postedIds[0];
    facade.retry(id ?? '');
    expect(port.postedIds).toEqual([id, id]);
    expect(facade.thread().map((entry) => [entry.id, entry.outbox])).toEqual([[id, undefined]]);

    port.failure = new Error('down');
    facade.post('Again', () => undefined);
    const failed = facade.thread().at(-1)?.id ?? '';
    facade.discard(failed);
    expect(facade.thread().map((entry) => entry.text)).toEqual(['Hello']);
  });

  describe('messages sent during a turn (ADR 0216)', () => {
    it('shows each message at once, keeps it through live reads, and never shows it twice', () => {
      const { facade, port, changes } = setup();
      port.opened = { running: true, messages: [row('m1')] };
      facade.open('a');
      port.held = new Subject<Channel>();
      let sent = 0;

      facade.post('First', () => (sent += 1));
      facade.post('Second', () => (sent += 1));
      expect(sent).toBe(2);
      expect(facade.thread().map((entry) => [entry.text, entry.outbox ?? null])).toEqual([
        ['Words of m1', null],
        ['First', 'sending'],
        ['Second', 'sending'],
      ]);

      changes.tell('a');
      expect(facade.thread().map((entry) => entry.text)).toEqual([
        'Words of m1',
        'First',
        'Second',
      ]);

      const [first, second] = port.postedIds;
      port.opened = {
        running: true,
        messages: [
          row('m1'),
          row(first ?? '', {
            authorKind: 'owner',
            role: 'owner',
            text: 'First',
            delivery: 'steered',
            deliveredTo: 'g1',
          }),
        ],
      };
      changes.tell('a');
      expect(
        facade.thread().map((entry) => [entry.text, entry.outbox ?? entry.delivery ?? null]),
      ).toEqual([
        ['Words of m1', null],
        ['First', 'steered'],
        ['Second', 'sending'],
      ]);

      port.held.next(
        full('a', {
          running: true,
          messages: [
            ...(port.opened.messages ?? []),
            row(second ?? '', {
              authorKind: 'owner',
              role: 'owner',
              text: 'Second',
              delivery: 'queued',
            }),
          ],
        }),
      );
      expect(
        facade.thread().map((entry) => [entry.text, entry.outbox ?? entry.delivery ?? null]),
      ).toEqual([
        ['Words of m1', null],
        ['First', 'steered'],
        ['Second', 'queued'],
      ]);
      expect(new Set(port.postedIds).size).toBe(2);
    });

    it('keeps a completed answer when the post acknowledgement arrives after live updates', () => {
      const { facade, port, changes } = setup();
      facade.open('a');
      port.held = new Subject();
      facade.post('Hello', () => undefined);
      const words = row(port.postedIds[0]!, { role: 'owner', authorKind: 'owner', botId: null });
      port.opened = { messages: [words, row('answer')] };
      changes.tell('a');
      port.held.next(
        full('a', {
          running: true,
          messages: [words, row('answer', { status: 'running', text: '' })],
        }),
      );
      expect(facade.channel()?.running).toBe(false);
      expect(facade.thread().at(-1)?.text).toBe('Words of answer');
    });

    it('sends nothing to an archived channel or one with no bearer', () => {
      const { facade, port } = setup();
      port.opened = { state: 'archived' };
      facade.open('a');
      facade.post('Hello', () => undefined);
      port.opened = { bearerId: null };
      facade.open('b');
      facade.post('Hello', () => undefined);
      expect(count(port, 'post')).toBe(0);
      expect(facade.thread()).toEqual([]);
    });
  });

  it('creates a channel and reads the list again', () => {
    const { facade, port } = setup();
    const created: string[] = [];

    facade.create(
      { title: 'Launch', bearerId: 'g1', participants: ['g2'] },
      (channel) => created.push(channel.title),
      () => undefined,
    );

    expect(created).toEqual(['Launch']);
    expect(count(port, 'list')).toBe(1);
  });

  it("follows a card's channel that is not archived, and starts one from the card", () => {
    const { facade, port, changes } = setup();
    port.listed = [summary('old', { state: 'archived' }), summary('live')];

    facade.watchCard('shop', 'pay');
    expect(port.calls).toEqual([['list', { boardId: 'shop', cardId: 'pay' }]]);
    expect(facade.cardChannel()?.id).toBe('live');

    port.listed = [summary('old', { state: 'archived' })];
    changes.tell('live');
    expect(facade.cardChannel()).toBeNull();

    const started: string[] = [];
    facade.startFromCard(
      'shop',
      'pay',
      (channel) => started.push(channel.id),
      () => undefined,
    );
    expect(started).toEqual(['card']);
    expect(facade.cardChannel()?.id).toBe('card');

    facade.watchCard(null, null);
    expect(facade.cardChannel()).toBeNull();
  });

  it('keeps the list and the open channel when a read fails, and starts empty on the next page', () => {
    const { facade, port, changes } = setup();
    facade.load();
    facade.open('a');
    expect(facade.store.get('OPEN_CHANNEL')().status).toBe('Success');

    port.failure = new Error('Gateway unavailable');
    changes.tell('a');

    expect(facade.channels()).toHaveLength(1);
    expect(facade.channel()?.id).toBe('a');
    expect(facade.error()).toBe('Gateway unavailable');

    const next = TestBed.runInInjectionContext(() => new ChannelsFacade());
    expect(next.channels()).toEqual([]);
    expect(next.channel()).toBeNull();
    expect(next.cardChannel()).toBeNull();
  });

  describe('edit', () => {
    it('renames and adds or takes out golems in one request, keeping the bearer', () => {
      const { facade, port } = setup();
      facade.load();
      facade.open('a');
      facade.startEdit();
      expect(facade.editDraft()).toMatchObject({
        channelId: 'a',
        title: 'Channel a',
        others: ['g2'],
        steering: 'auto',
      });

      facade.editTitle('Launch');
      facade.toggleEditGolem('g1');
      facade.toggleEditGolem('g2');
      facade.toggleEditGolem('g3');
      expect(facade.editDraft()?.others).toEqual(['g3']);
      expect(facade.editCount()).toBe(2);
      facade.saveEdit();

      expect(port.calls.filter((call) => call[0] === 'update')).toEqual([
        ['update', 'a', { title: 'Launch', participants: ['g3'] }],
      ]);
      expect(facade.editDraft()).toBeNull();
      expect(facade.channel()).toMatchObject({ title: 'Launch', participants: ['g1', 'g3'] });
      expect(count(port, 'list')).toBe(2);
    });

    it('stops at the limit, the bearer counted', () => {
      const { facade } = setup();
      facade.open('a');
      facade.startEdit();
      for (let index = 0; index < channelParticipantsMax + 2; index += 1) {
        facade.toggleEditGolem(`n${index}`);
      }
      expect(facade.editCount()).toBe(channelParticipantsMax);
      expect(facade.editDraft()?.others).not.toContain(`n${channelParticipantsMax}`);
    });

    it("keeps the dialog open with the gateway's refusal, apart from the page's error", () => {
      const { facade, port } = setup();
      facade.open('a');
      facade.startEdit();
      facade.toggleEditGolem('shared');
      port.failure = new GatewayRequestError('sealed_golem', 'An agent shared with a member');

      facade.saveEdit();

      expect(facade.editDraft()?.others).toEqual(['g2', 'shared']);
      expect(facade.editError()).toBe('An agent shared with a member');
      expect(facade.error()).toBeNull();
      expect(facade.busy()).toBe(false);
      facade.cancelEdit();
      expect([facade.editDraft(), facade.editError()]).toEqual([null, null]);
    });

    it('closes with no request when nothing changed, and refuses an empty name', () => {
      const { facade, port } = setup();
      facade.open('a');
      facade.startEdit();
      facade.saveEdit();
      expect(facade.editDraft()).toBeNull();

      facade.startEdit();
      facade.editTitle('   ');
      facade.saveEdit();
      expect(facade.editError()).toBe('Give the channel a name.');
      expect(facade.editDraft()).not.toBeNull();
      expect(count(port, 'update')).toBe(0);
    });

    it('names a golem taken out while it answers, and never stops the turn', () => {
      const { facade, port } = setup();
      port.opened = {
        running: true,
        messages: [
          {
            id: 'm1',
            channelId: 'a',
            seq: 1,
            authorKind: 'golem',
            botId: 'g2',
            authorName: 'G2',
            role: 'delegate',
            text: '',
            status: 'running',
            createdAt: at,
            updatedAt: at,
          },
        ],
      };
      facade.open('a');
      facade.startEdit();
      facade.toggleEditGolem('g2');
      expect(facade.editLeaving()).toEqual(['g2']);
      facade.saveEdit();
      expect(port.calls.filter((call) => call[0] !== 'get')).toEqual([
        ['update', 'a', { participants: [] }],
      ]);
      expect(count(port, 'stop')).toBe(0);
    });

    it('edits a project channel the same way', () => {
      const { facade, port } = setup();
      port.opened = { boardId: 'shop', project: true };
      facade.open('a');
      facade.startEdit();
      facade.editTitle('Shop crew');
      facade.saveEdit();
      expect(facade.channel()).toMatchObject({
        title: 'Shop crew',
        boardId: 'shop',
        project: true,
      });
    });

    it('opens no edit on an archived channel or one with no bearer, and drops it on another channel', () => {
      const { facade, port } = setup();
      port.opened = { state: 'archived' };
      facade.open('a');
      facade.startEdit();
      expect(facade.editDraft()).toBeNull();

      port.opened = { bearerId: null };
      facade.open('b');
      facade.startEdit();
      expect(facade.editDraft()).toBeNull();

      port.opened = {};
      facade.open('c');
      facade.startEdit();
      facade.open('d');
      expect(facade.editDraft()).toBeNull();
    });
  });
});

describe('channel voice calls', () => {
  it('pins the destination, leaves the draft reply alone and reads only its bearer once', async () => {
    const { facade, port, changes } = setup();
    const old = row('old');
    port.opened = { messages: [old] };
    facade.open('a');
    facade.replyTo(old);
    const call = facade.voiceCall()!;
    const controller = new AbortController();
    const replies: string[] = [];
    call.listen(
      controller.signal,
      (text) => replies.push(text),
      () => controller.abort(),
    );
    await call.send('Hello');
    expect(facade.replyingTo()).toEqual(old);
    expect(port.calls).toContainEqual(['post', 'a', 'Hello']);
    facade.open('b');
    const words = row(port.postedIds[0]!, { role: 'owner', authorKind: 'owner', botId: null });
    const answer = row('answer');
    port.opened = {
      running: true,
      messages: [old, words, { ...answer, status: 'running' }, row('other', { role: 'delegate' })],
    };
    changes.tell('a');
    expect(replies).toEqual([]);
    port.opened = { messages: [old, words, answer, row('later')] };
    changes.tell('a');
    changes.tell(null);
    expect(replies).toEqual([answer.text]);
    port.opened = { bearerId: 'g2' };
    changes.tell('a');
    expect(controller.signal.aborted).toBe(true);
  });
  it.each(['queued', 'steered'] as const)(
    'reads the right bearer answer for %s speech',
    async (delivery) => {
      const { facade, port, changes } = setup();
      facade.open('a');
      const call = facade.voiceCall()!;
      const controller = new AbortController();
      const replies: string[] = [];
      call.listen(
        controller.signal,
        (text) => replies.push(text),
        () => controller.abort(),
      );
      port.held = new Subject();
      const sent = call.send('Hello');
      const words = row(port.postedIds[0]!, { role: 'owner', authorKind: 'owner', botId: null });
      const old = row('prior');
      port.opened = {
        running: true,
        messages: [
          { ...old, status: 'running' },
          { ...words, delivery: 'queued' },
        ],
      };
      port.held.next(full('a', port.opened));
      await sent;
      port.opened = { running: true, messages: [{ ...words, delivery: 'queued' }, old] };
      changes.tell('a');
      expect(replies).toEqual([]);
      port.opened = {
        messages:
          delivery === 'steered'
            ? [old, { ...words, delivery }, row('later')]
            : [words, old, row('answer')],
      };
      changes.tell('a');
      expect(replies).toEqual([delivery === 'steered' ? old.text : 'Words of answer']);
      controller.abort();
    },
  );

  it('does not resume playback after interrupting an unacknowledged message', async () => {
    const { facade, port, changes } = setup();
    facade.open('a');
    const call = facade.voiceCall()!;
    const controller = new AbortController();
    const replies: string[] = [];
    call.listen(
      controller.signal,
      (text) => replies.push(text),
      () => controller.abort(),
    );
    port.held = new Subject();
    const sent = call.send('Hello');
    call.interrupt();
    const words = row(port.postedIds[0]!, { role: 'owner', authorKind: 'owner', botId: null });
    port.opened = { messages: [words, row('answer')] };
    port.held.next(full('a', port.opened));
    await sent;
    changes.tell('a');
    expect(replies).toEqual([]);
    expect(call.waiting()).toBe(false);
    controller.abort();
  });

  it('posts a late transcription but reads only the newer answer', async () => {
    const { facade, port, changes } = setup();
    facade.open('a');
    const call = facade.voiceCall()!;
    const controller = new AbortController();
    const replies: string[] = [];
    call.listen(
      controller.signal,
      (text) => replies.push(text),
      () => controller.abort(),
    );
    await call.send('First', false);
    expect(call.waiting()).toBe(false);
    port.held = new Subject();
    const sent = call.send('Second');
    const words = port.postedIds.map((id) =>
      row(id, { role: 'owner', authorKind: 'owner', botId: null }),
    );
    const first = [words[0]!, row('first')];
    port.opened = { messages: first };
    changes.tell('a');
    port.opened = { messages: [...first, words[1]!, row('second')] };
    port.held.next(full('a', port.opened));
    await sent;
    expect(port.postedIds).toHaveLength(2);
    expect(replies).toEqual(['Words of second']);
    controller.abort();
  });

  it('ends a call when the channel disappears and cannot start in a read-only thread', () => {
    const { facade, port, changes } = setup();
    facade.open('a');
    const call = facade.voiceCall()!;
    const controller = new AbortController();
    call.listen(
      controller.signal,
      () => {},
      () => controller.abort(),
    );
    port.failure = new GatewayRequestError('channel_not_found', 'Deleted');
    changes.tell('a');
    expect(controller.signal.aborted).toBe(true);
    port.failure = null;
    port.opened = { bearerId: null };
    facade.open('b');
    expect(facade.voiceCall()).toBeNull();
    port.opened = { state: 'archived' };
    facade.open('c');
    expect(facade.voiceCall()).toBeNull();
  });
});
