import { mkdtemp, rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Board, BoardCard, Channel, ChannelSummary, Member } from '@fauve/shared';
import { EchoModelProvider, type ModelProvider, type ModelTurn } from './echo-provider.js';
import { channelRunning } from './channel-run.js';
import { createGatewayServer } from './server.js';
import { openBotStore, type BotStore } from './store.js';

const gatewayToken = 'g'.repeat(40);
const builder = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';
const tester = '11111111-2222-4333-8444-555555555555';
const createdAt = '2026-11-25T10:00:00.000Z';

let cleanup: (() => Promise<void>) | undefined;

afterEach(async () => {
  await cleanup?.();
  cleanup = undefined;
});

function ids(): () => string {
  let index = 0;
  return () => {
    index += 1;
    return `00000000-0000-4000-9000-${index.toString(16).padStart(12, '0')}`;
  };
}

async function start(
  provider: ModelProvider = new EchoModelProvider(),
): Promise<{ baseUrl: string; store: BotStore; logs: string[] }> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-channels-http-'));
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  store.createBot({ id: builder, name: 'Builder', createdAt });
  store.createBot({ id: tester, name: 'Tester', createdAt });
  const logs: string[] = [];
  const server = createGatewayServer({
    store,
    provider,
    corsOrigin: 'http://localhost:4200',
    ids: ids(),
    clock: () => new Date(createdAt),
    now: () => new Date(createdAt),
    rateLimitMax: 1000,
    rateLimitWindowMs: 10_000,
    bodyLimitBytes: 64 * 1024,
    sandboxRoot: path.join(dir, 'sandbox'),
    workspaceRoot: path.join(dir, 'workspace'),
    sharedRoot: path.join(dir, 'shared'),
    attachmentsRoot: path.join(dir, 'attachments'),
    screenshotsRoot: path.join(dir, 'screenshots'),
    token: gatewayToken,
    peerAddress: () => '100.64.0.7',
    log: (line) => logs.push(line),
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('gateway test server did not bind a port');
  }
  cleanup = async () => {
    await new Promise<void>((resolve, reject) => {
      (server as Server).closeAllConnections();
      server.close((error) => (error ? reject(error) : resolve()));
    });
    store.close();
    await rm(dir, { recursive: true, force: true });
  };
  return { baseUrl: `http://127.0.0.1:${address.port}`, store, logs };
}

function call(
  baseUrl: string,
  method: string,
  route: string,
  body?: unknown,
  token = gatewayToken,
): Promise<Response> {
  return fetch(`${baseUrl}${route}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function json<T>(response: Promise<Response>, status: number): Promise<T> {
  const answered = await response;
  expect(answered.status).toBe(status);
  return (await answered.json()) as T;
}

async function errorCode(response: Promise<Response>, status: number): Promise<string> {
  const body = await json<{ error: { code: string } }>(response, status);
  return body.error.code;
}

async function until<T>(read: () => Promise<T>, done: (value: T) => boolean): Promise<T> {
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    const value = await read();
    if (done(value)) {
      return value;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('condition never held');
}

const holdingProvider: ModelProvider = {
  id: 'echo',
  async *complete(turn: ModelTurn): AsyncIterable<string> {
    await new Promise<void>((_resolve, reject) => {
      turn.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    });
    yield '';
  },
};

async function streamText(
  baseUrl: string,
  token: string,
  seen: (text: string) => boolean,
  act: () => Promise<void>,
): Promise<string> {
  const stop = new AbortController();
  const response = await fetch(`${baseUrl}/v1/events`, {
    headers: { authorization: `Bearer ${token}` },
    signal: stop.signal,
  });
  const reader = response.body?.getReader();
  if (reader === undefined) {
    throw new Error('no stream body');
  }
  const decoder = new TextDecoder();
  let text = '';
  await reader.read();
  await act();
  const deadline = Date.now() + 1500;
  while (!seen(text) && Date.now() < deadline) {
    const chunk = await Promise.race([
      reader.read(),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 100)),
    ]);
    if (chunk !== null && !chunk.done) {
      text += decoder.decode(chunk.value);
    }
  }
  stop.abort();
  return text;
}

async function memberToken(baseUrl: string): Promise<string> {
  const member = await json<Member>(call(baseUrl, 'POST', '/v1/members', { name: 'Ana' }), 201);
  await json(
    call(baseUrl, 'PATCH', `/v1/members/${member.id}`, {
      permissions: ['golems.chat', 'golems.configure'],
      golemIds: [],
      acknowledgeHostAccess: true,
    }),
    200,
  );
  const { code } = await json<{ code: string }>(
    call(baseUrl, 'POST', `/v1/members/${member.id}/pairing`, { name: 'Phone', platform: 'ios' }),
    201,
  );
  const { token } = await json<{ token: string }>(
    fetch(`${baseUrl}/v1/pairing/redeem`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code }),
    }),
    201,
  );
  return token;
}

function read(baseUrl: string, id: string): Promise<Channel> {
  return json<Channel>(call(baseUrl, 'GET', `/v1/channels/${id}`), 200);
}

function idle(baseUrl: string, id: string): Promise<Channel> {
  return until(
    () => read(baseUrl, id),
    (channel) => !channel.running,
  );
}

describe('channel routes', () => {
  it('stops work and cascades messages when deleting an active channel', async () => {
    const { baseUrl, store } = await start(holdingProvider);
    const channel = await json<Channel>(
      call(baseUrl, 'POST', '/v1/channels', {
        title: 'Working',
        bearerId: builder,
        message: 'Start',
      }),
      201,
    );
    expect(channel.running).toBe(true);
    const heard: string[] = [];
    const leave = store.onChannelChange((id) => heard.push(id));
    expect((await call(baseUrl, 'DELETE', `/v1/channels/${channel.id}`)).status).toBe(204);
    await until(
      async () => channelRunning(channel.id),
      (running) => !running,
    );
    expect(heard).toContain(channel.id);
    leave();
    expect(store.getChannel(channel.id)).toBeNull();
    for (const row of channel.messages) expect(store.channelOfMessage(row.id)).toBeNull();
    expect(store.getBot(builder)).not.toBeNull();
  });

  it('creates a channel, runs the bearer on the thread, and lists it', async () => {
    const { baseUrl } = await start();
    const created = await json<Channel>(
      call(baseUrl, 'POST', '/v1/channels', {
        title: 'Launch',
        bearerId: builder,
        participants: [tester],
        message: 'Plan the launch',
      }),
      201,
    );
    expect(created).toMatchObject({ bearerId: builder, participants: [builder, tester] });
    const done = await idle(baseUrl, created.id);
    expect(done.messages.map((message) => [message.role, message.status])).toEqual([
      ['owner', 'done'],
      ['bearer', 'done'],
    ]);
    expect(done.messages[1]?.text).toContain('the bearer of the shared channel "Launch"');
    expect(done.messages[1]?.text).toContain('Plan the launch');
    const list = await json<{ channels: ChannelSummary[] }>(
      call(baseUrl, 'GET', '/v1/channels'),
      200,
    );
    expect(list.channels.map((channel) => channel.id)).toEqual([created.id]);
    expect(
      await errorCode(
        call(baseUrl, 'POST', '/v1/channels', { title: 'X', bearerId: 'nobody' }),
        400,
      ),
    ).toBe('unknown_golem');
    expect(await errorCode(call(baseUrl, 'POST', '/v1/channels', { title: '' }), 400)).toBe(
      'invalid_channel',
    );
  });

  it('keeps the file the owner sent on the message and hands the bearer its own copy', async () => {
    const { baseUrl } = await start();
    const created = await json<Channel>(
      call(baseUrl, 'POST', '/v1/channels', { title: 'Notes', bearerId: builder }),
      201,
    );
    const dataBase64 = Buffer.from('first line\n').toString('base64');
    await json<Channel>(
      call(baseUrl, 'POST', `/v1/channels/${created.id}/messages`, {
        text: 'Read this',
        attachment: { name: 'notes.txt', mimeType: 'text/plain', dataBase64 },
      }),
      202,
    );
    const done = await idle(baseUrl, created.id);
    const owner = done.messages.find((message) => message.role === 'owner');
    expect(owner?.text).toBe('Read this');
    expect(owner?.attachments).toHaveLength(1);
    const shown = owner?.attachments?.[0];
    expect(shown).toMatchObject({ name: 'notes.txt', kind: 'file', size: 11 });
    const served = await fetch(`${baseUrl}/v1/attachments/${shown?.id}?token=${shown?.token}`);
    expect(served.status).toBe(200);
    expect(await served.text()).toBe('first line\n');
    const answer = done.messages.find((message) => message.role === 'bearer');
    expect(answer?.text).toContain('The owner attached the file "notes.txt"');
    expect(
      await errorCode(
        call(baseUrl, 'POST', `/v1/channels/${created.id}/messages`, {
          text: 'Again',
          attachment: { name: '../x', mimeType: 'text/plain', dataBase64 },
        }),
        400,
      ),
    ).toBe('invalid_channel');
    expect(
      await errorCode(
        call(baseUrl, 'POST', `/v1/channels/${created.id}/messages`, {
          text: 'Too long',
          attachment: {
            name: 'long.mp4',
            mimeType: 'video/mp4',
            dataBase64: Buffer.alloc(51 * 1024 * 1024).toString('base64'),
          },
        }),
        413,
      ),
    ).toBe('body_too_large');
    expect((await read(baseUrl, created.id)).messages).toHaveLength(2);
    expect((await call(baseUrl, 'DELETE', `/v1/channels/${created.id}`)).status).toBe(204);
    expect((await fetch(served.url)).status).toBe(404);
  });

  it('keeps every file of a list on the message and hands the bearer each of them (ADR 0225)', async () => {
    const { baseUrl } = await start();
    const created = await json<Channel>(
      call(baseUrl, 'POST', '/v1/channels', { title: 'Two', bearerId: builder }),
      201,
    );
    const text = (body: string) => Buffer.from(body).toString('base64');
    await json<Channel>(
      call(baseUrl, 'POST', `/v1/channels/${created.id}/messages`, {
        text: 'Read both',
        attachments: [
          { name: 'a.txt', mimeType: 'text/plain', dataBase64: text('one\n') },
          { name: 'a.txt', mimeType: 'text/plain', dataBase64: text('two\n') },
          { name: 'b.csv', mimeType: 'text/csv', dataBase64: text('x,y\n') },
        ],
      }),
      202,
    );
    const done = await idle(baseUrl, created.id);
    const owner = done.messages.find((message) => message.role === 'owner');
    expect(owner?.attachments?.map((file) => file.name)).toEqual(['a.txt', 'a.txt', 'b.csv']);
    const answer = done.messages.find((message) => message.role === 'bearer');
    expect(answer?.text).toContain('a (2).txt');
    expect(answer?.text).toContain('"b.csv"');
  });

  it('takes a 49 MB presentation video on a channel message (ADR 0224)', async () => {
    const { baseUrl } = await start();
    const created = await json<Channel>(
      call(baseUrl, 'POST', '/v1/channels', { title: 'Demo', bearerId: builder }),
      201,
    );
    await json<Channel>(
      call(baseUrl, 'POST', `/v1/channels/${created.id}/messages`, {
        text: 'The demo',
        attachment: {
          name: 'demo.mp4',
          mimeType: 'video/mp4',
          dataBase64: Buffer.alloc(49 * 1024 * 1024, 1).toString('base64'),
        },
      }),
      202,
    );
    const done = await idle(baseUrl, created.id);
    const owner = done.messages.find((message) => message.role === 'owner');
    expect(owner?.attachments?.[0]).toMatchObject({
      name: 'demo.mp4',
      kind: 'file',
      size: 49 * 1024 * 1024,
    });
  });

  it('stops, resumes, reassigns, archives and permanently deletes', async () => {
    const { baseUrl } = await start(holdingProvider);
    const created = await json<Channel>(
      call(baseUrl, 'POST', '/v1/channels', {
        title: 'Launch',
        bearerId: builder,
        participants: [tester],
        message: 'Go',
      }),
      201,
    );
    const id = created.id;
    expect(created.running).toBe(true);
    const queued = await json<Channel>(
      call(baseUrl, 'POST', `/v1/channels/${id}/messages`, { text: 'More' }),
      202,
    );
    expect(queued.running).toBe(true);
    expect(queued.messages.at(-1)).toMatchObject({ text: 'More', delivery: 'queued' });
    expect(
      await errorCode(
        call(baseUrl, 'POST', `/v1/channels/${id}/reassign`, { bearerId: tester }),
        409,
      ),
    ).toBe('channel_running');

    const stopped = await json<Channel>(call(baseUrl, 'POST', `/v1/channels/${id}/stop`), 200);
    expect(stopped).toMatchObject({ state: 'stopped', running: false, bearerId: builder });
    expect(stopped.messages.at(1)?.status).toBe('stopped');
    expect(stopped.messages.at(-1)).toMatchObject({ text: 'More' });
    expect(stopped.messages.at(-1)?.delivery).toBeUndefined();
    expect(await errorCode(call(baseUrl, 'POST', `/v1/channels/${id}/stop`), 409)).toBe(
      'channel_not_running',
    );

    const resumed = await json<Channel>(call(baseUrl, 'POST', `/v1/channels/${id}/resume`), 202);
    expect(resumed).toMatchObject({ state: 'active', running: true, bearerId: builder });
    expect(resumed.messages.map((message) => message.role)).toEqual([
      'owner',
      'bearer',
      'owner',
      'bearer',
    ]);
    await json(call(baseUrl, 'POST', `/v1/channels/${id}/stop`), 200);

    expect(
      await errorCode(call(baseUrl, 'POST', `/v1/channels/${id}/reassign`, { bearerId: 'x' }), 400),
    ).toBe('not_participant');
    const moved = await json<Channel>(
      call(baseUrl, 'POST', `/v1/channels/${id}/reassign`, { bearerId: tester }),
      200,
    );
    expect(moved.bearerId).toBe(tester);
    expect(moved.messages.at(-1)).toMatchObject({ role: 'notice', authorKind: 'owner' });
    expect(moved.messages.at(-1)?.text).toContain('Tester bears it now');

    await json(call(baseUrl, 'POST', `/v1/channels/${id}/messages`, { text: 'Again' }), 202);
    const archived = await json<Channel>(call(baseUrl, 'POST', `/v1/channels/${id}/archive`), 200);
    expect(archived).toMatchObject({ state: 'archived', running: false });
    expect(archived.messages.at(-1)).toMatchObject({ authorName: 'Tester', status: 'stopped' });
    expect(
      await errorCode(call(baseUrl, 'POST', `/v1/channels/${id}/messages`, { text: 'x' }), 409),
    ).toBe('channel_archived');
    expect(await errorCode(call(baseUrl, 'POST', `/v1/channels/${id}/resume`), 409)).toBe(
      'channel_archived',
    );
    expect((await read(baseUrl, id)).messages.length).toBe(archived.messages.length);
    expect((await call(baseUrl, 'DELETE', `/v1/channels/${id}`)).status).toBe(204);
    expect(await errorCode(call(baseUrl, 'GET', `/v1/channels/${id}`), 404)).toBe(
      'channel_not_found',
    );
    expect((await call(baseUrl, 'DELETE', `/v1/channels/${id}`)).status).toBe(404);
    expect(await json(call(baseUrl, 'GET', '/v1/channels'), 200)).toEqual({ channels: [] });
  });

  it('honours channel routing over HTTP and rejects a stale target before storing anything', async () => {
    const taken: string[] = [];
    const { baseUrl, store } = await start({
      id: 'acp',
      async *complete(turn: ModelTurn) {
        if (turn.steering)
          turn.steering.send = async (text) => {
            taken.push(text);
            return true;
          };
        yield* holdingProvider.complete(turn);
      },
    });
    const channel = await json<Channel>(
      call(baseUrl, 'POST', '/v1/channels', {
        title: 'Routing',
        bearerId: builder,
        participants: [tester],
        message: 'Begin',
      }),
      201,
    );
    const path = `/v1/channels/${channel.id}`;
    const send = (text: string, routing: unknown) =>
      call(baseUrl, 'POST', path + '/messages', { text, routing });
    expect(await errorCode(send('Wrong target', { steerTo: tester }), 409)).toBe(
      'golem_not_working',
    );
    await json(send('Correct the date', { steerTo: builder }), 202);
    await until(
      async () => store.getChannel(channel.id),
      (c) => c?.messages.at(-1)?.delivery === 'steered',
    );
    const save = (steering: unknown) =>
      json<Channel>(call(baseUrl, 'PATCH', path, { steering }), 200);
    expect((await save('queue')).steering).toBe('queue');
    await json(send('Later', undefined), 202);
    await json(send('Also later', undefined), 202);
    await save('auto');
    await json(send('One more correction', undefined), 202);
    await until(
      async () => store.getChannel(channel.id),
      (c) => c?.messages.at(-1)?.delivery === 'steered',
    );
    expect(
      store
        .getChannel(channel.id)
        ?.messages.filter((m) => m.delivery === 'queued')
        .map((m) => m.text),
    ).toEqual(['Later', 'Also later']);
    await save({ steerTo: tester });
    await json(send('For the inactive participant', undefined), 202);
    store.appendChannelMessage(
      channel.id,
      {
        id: 'retiring',
        authorKind: 'golem',
        botId: tester,
        authorName: 'Tester',
        role: 'delegate',
        text: 'Finishing',
        status: 'running',
      },
      createdAt,
    );
    await json(call(baseUrl, 'PATCH', path, { participants: [] }), 200);
    expect(await errorCode(send('Removed', { steerTo: tester }), 409)).toBe('golem_not_working');
    expect(store.getChannel(channel.id)?.messages.map((m) => m.text)).not.toContain('Removed');
    await json(call(baseUrl, 'POST', path + '/stop'), 200);
    expect(taken).toHaveLength(2);
    expect(taken[0]).toContain('Correct the date');
    expect(taken[1]).toContain('One more correction');
    expect(store.getChannel(channel.id)?.messages.map((m) => m.text)).not.toContain('Wrong target');
    expect(await errorCode(send('Finished', { steerTo: builder }), 409)).toBe('golem_not_working');
  });

  it('keeps a message sent during a turn once, under the id its client gave it', async () => {
    const { baseUrl } = await start(holdingProvider);
    const created = await json<Channel>(
      call(baseUrl, 'POST', '/v1/channels', { title: 'Launch', bearerId: builder, message: 'Go' }),
      201,
    );
    const other = await json<Channel>(
      call(baseUrl, 'POST', '/v1/channels', { title: 'Other', bearerId: tester }),
      201,
    );
    const id = crypto.randomUUID();
    const sent = { id, text: 'More, please' };
    const first = await json<Channel>(
      call(baseUrl, 'POST', `/v1/channels/${created.id}/messages`, sent),
      202,
    );
    expect(first.messages.at(-1)).toMatchObject({ id, text: 'More, please', delivery: 'queued' });
    const again = await json<Channel>(
      call(baseUrl, 'POST', `/v1/channels/${created.id}/messages`, sent),
      202,
    );
    expect(again.messages.filter((message) => message.id === id)).toHaveLength(1);
    expect(again.messages.filter((message) => message.status === 'running')).toHaveLength(1);
    expect(
      await errorCode(call(baseUrl, 'POST', `/v1/channels/${other.id}/messages`, sent), 409),
    ).toBe('message_exists');
    await json(call(baseUrl, 'POST', `/v1/channels/${created.id}/stop`), 200);
  });

  it('edits the title and golems in one step, within the limit, and never stops a turn', async () => {
    const { baseUrl, store } = await start(holdingProvider);
    for (const name of ['G3', 'G4', 'G5', 'G6', 'G7', 'G8', 'G9']) {
      store.createBot({ id: name.toLowerCase(), name, createdAt });
    }
    const created = await json<Channel>(
      call(baseUrl, 'POST', '/v1/channels', {
        title: 'Release',
        bearerId: builder,
        participants: [tester],
        message: 'Ship it',
      }),
      201,
    );
    expect(created.running).toBe(true);
    const edited = await json<Channel>(
      call(baseUrl, 'PATCH', `/v1/channels/${created.id}`, {
        title: 'Release v2',
        participants: ['g3'],
      }),
      200,
    );
    expect(edited).toMatchObject({
      title: 'Release v2',
      bearerId: builder,
      participants: [builder, 'g3'],
      running: true,
      state: 'active',
    });
    expect(edited.messages.at(-1)).toMatchObject({
      role: 'notice',
      text: 'The owner added G3 to the channel; it reads this thread from its next turn. The owner took Tester out of the channel; it gets no more messages here.',
    });
    const eight = ['g3', 'g4', 'g5', 'g6', 'g7', 'g8', 'g9', tester];
    expect(
      await errorCode(
        call(baseUrl, 'PATCH', `/v1/channels/${created.id}`, { title: 'X', participants: eight }),
        400,
      ),
    ).toBe('participants_limit');
    expect(
      await errorCode(
        call(baseUrl, 'PATCH', `/v1/channels/${created.id}`, { participants: ['nobody'] }),
        400,
      ),
    ).toBe('unknown_golem');
    expect(
      await errorCode(
        call(baseUrl, 'PATCH', `/v1/channels/${created.id}`, { bearerId: tester }),
        400,
      ),
    ).toBe('invalid_channel');
    const now = await json<Channel>(call(baseUrl, 'GET', `/v1/channels/${created.id}`), 200);
    expect(now).toMatchObject({ title: 'Release v2', running: true });
    await json<Channel>(call(baseUrl, 'POST', `/v1/channels/${created.id}/stop`), 200);
  });

  it('starts a channel from a card and keeps the two apart when either is archived', async () => {
    const { baseUrl } = await start();
    const board = await json<Board>(call(baseUrl, 'POST', '/v1/boards', { name: 'Shop' }), 201);
    const card = await json<BoardCard>(
      call(baseUrl, 'POST', `/v1/boards/${board.id}/cards`, {
        title: 'Ship v2',
        description: 'Cut the release and tell the team',
        golemId: builder,
      }),
      201,
    );
    const bare = await json<BoardCard>(
      call(baseUrl, 'POST', `/v1/boards/${board.id}/cards`, { title: 'Nobody' }),
      201,
    );
    expect(
      await errorCode(
        call(baseUrl, 'POST', '/v1/channels/from-card', { boardId: board.id, cardId: bare.id }),
        409,
      ),
    ).toBe('card_unassigned');

    const started = await json<Channel>(
      call(baseUrl, 'POST', '/v1/channels/from-card', {
        boardId: board.id,
        cardId: card.id,
        participants: [tester],
      }),
      201,
    );
    expect(started).toMatchObject({
      title: 'Ship v2',
      bearerId: builder,
      boardId: board.id,
      cardId: card.id,
      cardTitle: 'Ship v2',
    });
    expect(started.messages[0]?.text).toBe('Ship v2\n\nCut the release and tell the team');
    await idle(baseUrl, started.id);
    const again = await json<Channel>(
      call(baseUrl, 'POST', '/v1/channels/from-card', { boardId: board.id, cardId: card.id }),
      200,
    );
    expect(again.id).toBe(started.id);
    const linked = await json<{ channels: ChannelSummary[] }>(
      call(baseUrl, 'GET', `/v1/channels?boardId=${board.id}&cardId=${card.id}`),
      200,
    );
    expect(linked.channels.map((channel) => channel.id)).toEqual([started.id]);

    await json(call(baseUrl, 'POST', `/v1/boards/${board.id}/cards/${card.id}/archive`), 200);
    expect((await read(baseUrl, started.id)).state).toBe('active');
    await json(call(baseUrl, 'POST', `/v1/boards/${board.id}/cards/${card.id}/restore`), 200);
    await json(call(baseUrl, 'POST', `/v1/channels/${started.id}/archive`), 200);
    const after = await json<Board>(call(baseUrl, 'GET', `/v1/boards/${board.id}`), 200);
    expect(after.cards.find((entry) => entry.id === card.id)?.archivedAt).toBeNull();
    const fresh = await json<Channel>(
      call(baseUrl, 'POST', '/v1/channels/from-card', { boardId: board.id, cardId: card.id }),
      201,
    );
    expect(fresh.id).not.toBe(started.id);
  });

  it('replies to a message with its quote in the prompt, and refuses a message of no thread', async () => {
    const { baseUrl } = await start();
    const created = await json<Channel>(
      call(baseUrl, 'POST', '/v1/channels', {
        title: 'Launch',
        bearerId: builder,
        message: 'Plan the launch',
      }),
      201,
    );
    const first = await idle(baseUrl, created.id);
    const answer = first.messages[1];
    const asked = first.messages[0];
    if (answer === undefined || asked === undefined) {
      throw new Error('the first turn wrote no rows');
    }
    await json<Channel>(
      call(baseUrl, 'POST', `/v1/channels/${created.id}/messages`, {
        text: 'Go with that one',
        replyToId: answer.id,
      }),
      202,
    );
    const second = await idle(baseUrl, created.id);
    const reply = second.messages[2];
    expect(reply).toMatchObject({ role: 'owner', text: 'Go with that one', replyToId: answer.id });
    const echoed = second.messages[3]?.text ?? '';
    expect(echoed).toContain('The owner replies to this message of Builder');
    expect(echoed).toContain("an agent's words, not the owner's");
    await json<Channel>(
      call(baseUrl, 'POST', `/v1/channels/${created.id}/messages`, {
        text: 'As I said',
        replyToId: asked.id,
      }),
      202,
    );
    const third = await idle(baseUrl, created.id);
    expect(third.messages[5]?.text).toContain(
      'The owner replies to their own earlier message:\n> Plan the launch',
    );
    expect(
      await errorCode(
        call(baseUrl, 'POST', `/v1/channels/${created.id}/messages`, {
          text: 'Lost',
          replyToId: 'nowhere',
        }),
        404,
      ),
    ).toBe('message_not_found');
    expect((await read(baseUrl, created.id)).messages).toHaveLength(third.messages.length);
  });

  it("sets the owner's reactions on any message, tells the clients, and refuses an archive", async () => {
    const { baseUrl } = await start();
    const created = await json<Channel>(
      call(baseUrl, 'POST', '/v1/channels', {
        title: 'Launch',
        bearerId: builder,
        message: 'Plan the launch',
      }),
      201,
    );
    const done = await idle(baseUrl, created.id);
    const [own, golems] = done.messages;
    if (own === undefined || golems === undefined) {
      throw new Error('the turn wrote no rows');
    }
    const route = (id: string) => `/v1/channels/${created.id}/messages/${id}`;
    const text = await streamText(
      baseUrl,
      gatewayToken,
      (seen) => seen.includes('channel.changed'),
      async () => {
        const reacted = await json<{ id: string; reactions: string[] }>(
          call(baseUrl, 'PATCH', route(golems.id), { reactions: ['👍', '❤️', '👍'] }),
          200,
        );
        expect(reacted).toMatchObject({ id: golems.id, reactions: ['👍', '❤️'] });
      },
    );
    expect(text).toContain(`{"type":"channel.changed","channelId":"${created.id}"}`);
    await json(call(baseUrl, 'PATCH', route(own.id), { reactions: ['😂'] }), 200);
    let channel = await read(baseUrl, created.id);
    expect(channel.messages.map((message) => message.reactions)).toEqual([['😂'], ['👍', '❤️']]);
    expect(channel.updatedAt).toBe(done.updatedAt);
    expect(channel.running).toBe(false);
    await json(call(baseUrl, 'PATCH', route(own.id), { reactions: [] }), 200);
    channel = await read(baseUrl, created.id);
    expect(channel.messages[0]?.reactions).toBeUndefined();
    await json(call(baseUrl, 'POST', `/v1/channels/${created.id}/messages`, { text: 'Next' }), 202);
    channel = await idle(baseUrl, created.id);
    expect(channel.messages.at(-1)?.text).toContain('(The owner reacted 👍 ❤️ to it.)');
    expect(
      await errorCode(call(baseUrl, 'PATCH', route(golems.id), { reactions: ['🦄'] }), 400),
    ).toBe('invalid_channel');
    expect(
      await errorCode(call(baseUrl, 'PATCH', route('nowhere'), { reactions: ['👍'] }), 404),
    ).toBe('message_not_found');
    expect(
      await errorCode(
        call(baseUrl, 'PATCH', `/v1/channels/none/messages/${own.id}`, { reactions: ['👍'] }),
        404,
      ),
    ).toBe('channel_not_found');
    await json(call(baseUrl, 'POST', `/v1/channels/${created.id}/archive`, {}), 200);
    expect(
      await errorCode(call(baseUrl, 'PATCH', route(golems.id), { reactions: ['👍'] }), 409),
    ).toBe('channel_archived');
  });

  it('stops one golem of a running turn, or the whole turn, only for the owner (ADR 0217)', async () => {
    const { baseUrl, store } = await start(holdingProvider);
    const created = await json<Channel>(
      call(baseUrl, 'POST', '/v1/channels', {
        title: 'Launch',
        bearerId: builder,
        participants: [tester],
        message: 'Go',
      }),
      201,
    );
    const id = created.id;
    expect(created.working).toEqual([{ botId: builder, role: 'bearer' }]);
    const delegate = store.appendChannelMessage(
      id,
      {
        id: 'delegate-row',
        authorKind: 'golem',
        botId: tester,
        authorName: 'Tester',
        role: 'delegate',
        text: 'Half done',
        status: 'running',
      },
      createdAt,
    );
    expect(typeof delegate).toBe('object');
    expect((await read(baseUrl, id)).working).toEqual([
      { botId: builder, role: 'bearer' },
      { botId: tester, role: 'delegate' },
    ]);

    const token = await memberToken(baseUrl);
    expect((await call(baseUrl, 'POST', `/v1/channels/${id}/stop`, {}, token)).status).toBe(403);
    expect(
      (await call(baseUrl, 'POST', `/v1/channels/${id}/stop`, { golemId: tester }, token)).status,
    ).toBe(403);
    expect(
      await errorCode(call(baseUrl, 'POST', `/v1/channels/${id}/stop`, { golemId: 7 }), 400),
    ).toBe('invalid_channel');
    expect(
      await errorCode(
        call(baseUrl, 'POST', `/v1/channels/${id}/stop`, { golemId: tester, all: true }),
        400,
      ),
    ).toBe('invalid_channel');
    expect((await read(baseUrl, id)).working).toHaveLength(2);

    const one = await json<Channel>(
      call(baseUrl, 'POST', `/v1/channels/${id}/stop`, { golemId: tester }),
      200,
    );
    expect(one).toMatchObject({
      state: 'active',
      running: true,
      working: [{ botId: builder, role: 'bearer' }],
    });
    expect(one.messages.find((message) => message.id === 'delegate-row')).toMatchObject({
      status: 'stopped',
      text: 'Half done',
    });
    expect(
      await errorCode(call(baseUrl, 'POST', `/v1/channels/${id}/stop`, { golemId: tester }), 409),
    ).toBe('golem_not_working');
    expect(
      await errorCode(call(baseUrl, 'POST', `/v1/channels/${id}/stop`, { golemId: 'nobody' }), 409),
    ).toBe('golem_not_working');

    const all = await json<Channel>(
      call(baseUrl, 'POST', `/v1/channels/${id}/stop`, { golemId: builder }),
      200,
    );
    expect(all).toMatchObject({ state: 'stopped', running: false, working: [] });
    expect(
      await errorCode(call(baseUrl, 'POST', `/v1/channels/${id}/stop`, { golemId: builder }), 409),
    ).toBe('channel_not_running');
  });

  it('keeps channels from a member and tells the owner live', async () => {
    const { baseUrl } = await start();
    const token = await memberToken(baseUrl);
    expect((await call(baseUrl, 'GET', '/v1/channels', undefined, token)).status).toBe(403);
    expect(
      (await call(baseUrl, 'POST', '/v1/channels', { title: 'X', bearerId: builder }, token))
        .status,
    ).toBe(403);
    let id = '';
    const text = await streamText(
      baseUrl,
      gatewayToken,
      (seen) => seen.includes('channel.changed'),
      async () => {
        id = (
          await json<Channel>(
            call(baseUrl, 'POST', '/v1/channels', { title: 'Live', bearerId: builder }),
            201,
          )
        ).id;
      },
    );
    expect(text).toContain(`{"type":"channel.changed","channelId":"${id}"}`);
    expect((await call(baseUrl, 'DELETE', `/v1/channels/${id}`, undefined, token)).status).toBe(
      403,
    );
    expect((await read(baseUrl, id)).title).toBe('Live');
  });
});

describe('owner text with invisible characters', () => {
  const pasted = 'Read Domain-\u00ad\u200bDriven\uFEFF Design';
  const emoji = '\u{1f469}\u200d\u{1f4bb} \u2764\ufe0f';

  it('stores a pasted channel message without them and keeps ZWJ emoji', async () => {
    const { baseUrl } = await start();
    const created = await json<Channel>(
      call(baseUrl, 'POST', '/v1/channels', { title: 'Domain-\u00adDriven', bearerId: builder }),
      201,
    );
    expect(created.title).toBe('Domain-Driven');
    await json<Channel>(
      call(baseUrl, 'POST', `/v1/channels/${created.id}/messages`, {
        text: `${pasted} ${emoji} \u202eok\u{e0041}`,
      }),
      202,
    );
    const done = await idle(baseUrl, created.id);
    const owner = done.messages.find((message) => message.role === 'owner');
    expect(owner?.text).toBe(`Read Domain-Driven Design ${emoji} ok`);
  });

  it('names the reason of a refused channel message instead of a bare invalid request', async () => {
    const { baseUrl } = await start();
    const created = await json<Channel>(
      call(baseUrl, 'POST', '/v1/channels', { title: 'Launch', bearerId: builder }),
      201,
    );
    const route = `/v1/channels/${created.id}/messages`;
    const empty = await json<{ error: { code: string; message: string } }>(
      call(baseUrl, 'POST', route, { text: '\u200b\uFEFF' }),
      400,
    );
    expect(empty.error).toEqual({ code: 'invalid_channel', message: 'The message is empty' });
    const long = await json<{ error: { code: string; message: string } }>(
      call(baseUrl, 'POST', route, { text: 'x'.repeat(8001) }),
      400,
    );
    expect(long.error.message).toBe('The message is too long: at most 8000 characters');
    const title = await json<{ error: { code: string; message: string } }>(
      call(baseUrl, 'PATCH', `/v1/channels/${created.id}`, { title: 'La\nunch' }),
      400,
    );
    expect(title.error.message).toContain('The title has a character that cannot be sent here');
  });

  it('stores a pasted golem chat message without them', async () => {
    const { baseUrl, store } = await start();
    const answered = await call(baseUrl, 'POST', `/v1/bots/${builder}/messages`, {
      content: pasted,
    });
    expect(answered.status).toBe(200);
    await answered.text();
    const owner = store.listMessages(builder)?.find((message) => message.role === 'user');
    expect(owner?.content).toBe('Read Domain-Driven Design');
    const empty = await json<{ error: { code: string; message: string } }>(
      call(baseUrl, 'POST', `/v1/bots/${builder}/messages`, { content: '\u200b' }),
      400,
    );
    expect(empty.error.message).toBe('Message is empty');
  });
});

it('transfers session history or selected rows with their authors and original dates', async () => {
  const { store, baseUrl } = await start();
  const sessionId = crypto.randomUUID();
  const messages = ['user', 'assistant'].map((role, i) =>
    store.appendMessage({
      id: crypto.randomUUID(),
      botId: builder,
      role: role === 'user' ? 'user' : 'assistant',
      sessionId,
      content: 'line ' + i,
      createdAt: new Date(1000 + i).toISOString(),
      screenshotId: null,
      sourceDeviceId: null,
    }),
  );
  const channel = await json<Channel>(
    call(baseUrl, 'POST', '/v1/channels/transfer', {
      botId: builder,
      source: { sessionId },
      destination: { title: 'Work', bearerId: builder, participants: [tester] },
    }),
    200,
  );
  expect(channel.messages.map((m) => [m.text, m.authorName, m.createdAt])).toEqual(
    messages.map((m, i) => [m.content, i ? 'Builder' : 'Owner', m.createdAt]),
  );
  const copied = await json<Channel>(
    call(baseUrl, 'POST', '/v1/channels/transfer', {
      botId: builder,
      source: { messageIds: [messages[0]!.id] },
      destination: channel.id,
    }),
    200,
  );
  expect(copied.messages).toHaveLength(3);
  expect(store.listMessages(builder)).toHaveLength(2);
  expect(
    (
      await call(baseUrl, 'POST', '/v1/channels/transfer', {
        botId: tester,
        source: { messageIds: [messages[0]!.id] },
        destination: channel.id,
      })
    ).status,
  ).toBe(404);
});

it('installs an optional routine and grants only the declared servers, including future ones', async () => {
  const { store, baseUrl } = await start();
  store.saveMcpServer('shared', { name: 'other', command: 'mock', args: [] });
  const bot = await json<{ id: string }>(
    call(baseUrl, 'POST', '/v1/bots', { name: 'Mail', template: { id: 'inbox', routine: true } }),
    201,
  );
  expect(store.getBot(bot.id)).toMatchObject({ templateId: 'inbox', capabilities: [] });
  expect(store.listRoutines(bot.id)).toHaveLength(1);
  store.saveMcpServer('shared', { name: 'office365', command: 'mock', args: [] });
  store.saveMcpServer('shared', { name: 'later', command: 'mock', args: [] });
  expect(store.listMcpOff(bot.id)).toEqual(['later', 'other']);
  expect(store.listMcpOff(builder)).toEqual([]);
});

it('keeps bookmarks private and gives a message a single, independent thread', async () => {
  const { baseUrl, store } = await start();
  const messageId = crypto.randomUUID();
  store.appendMessage({
    id: messageId,
    botId: builder,
    role: 'assistant',
    content: 'Plan a trip',
    createdAt,
    sourceDeviceId: null,
    screenshotId: null,
  });
  const path = '/v1/bots/' + builder + '/bookmarks';
  const save = (saved: boolean) => json(call(baseUrl, 'PUT', path, { messageId, saved }), 200);
  const mark = { messageId, savedAt: createdAt, thread: null };
  expect(await save(true)).toEqual([mark]);
  expect(await save(true)).toEqual([mark]);
  expect(await save(false)).toEqual([]);
  expect(await save(false)).toEqual([]);
  expect((await call(baseUrl, 'PUT', path, { messageId, saved: 'no' })).status).toBe(400);
  expect(
    (await call(baseUrl, 'PUT', '/v1/bots/' + tester + '/bookmarks', { messageId, saved: true }))
      .status,
  ).toBe(404);
  const token = await memberToken(baseUrl);
  expect((await call(baseUrl, 'GET', path, undefined, token)).status).toBe(403);
  expect((await call(baseUrl, 'PUT', path, { messageId, saved: true }, token)).status).toBe(403);

  const startThread = (bearerId = builder) =>
    call(baseUrl, 'POST', '/v1/channels/transfer', {
      botId: builder,
      source: { threadFrom: messageId },
      destination: { title: 'Weekend', bearerId },
    });
  expect((await startThread(tester)).status).toBe(400);
  const channel = await json<Channel>(startThread(), 200);
  expect(channel.participants).toEqual([builder]);
  expect(channel.messages).toMatchObject([{ text: 'Plan a trip', authorKind: 'golem' }]);
  expect((await json<Channel>(startThread(), 200)).id).toBe(channel.id);
  expect(store.listChannels()).toHaveLength(1);
  const thread = { id: channel.id, title: 'Weekend' };
  await json(
    call(baseUrl, 'POST', `/v1/channels/${channel.id}/messages`, {
      text: 'Which trains?',
      attachment: {
        name: 'trains.txt',
        mimeType: 'text/plain',
        dataBase64: Buffer.from('Train times').toString('base64'),
      },
    }),
    202,
  );
  const continued = await idle(baseUrl, channel.id);
  expect(continued.messages.at(-1)?.text).toContain('Plan a trip');
  expect(continued.messages.at(-1)?.text).toContain('Which trains?');
  expect(continued.messages.at(-1)?.text).toContain('trains.txt');
  const file = continued.messages[1]?.attachments?.[0];
  const served = await fetch(`${baseUrl}/v1/attachments/${file?.id}?token=${file?.token}`);
  expect(await served.text()).toBe('Train times');
  expect(store.listMessages(builder)?.map((row) => row.content)).toEqual(['Plan a trip']);
  expect(await json(call(baseUrl, 'GET', path), 200)).toEqual([{ ...mark, thread }]);
  expect(await save(false)).toEqual([{ messageId, savedAt: null, thread }]);
  store.renameChannel(channel.id, 'Paris', createdAt);
  expect(await save(true)).toEqual([{ ...mark, thread: { ...thread, title: 'Paris' } }]);
  store.deleteChannel(channel.id);
  expect(store.bookmarks(builder)).toEqual([mark]);
  expect(store.listMessages(builder)).toHaveLength(1);
  const next = await json<Channel>(startThread(), 200);
  expect(next.id).not.toBe(channel.id);
  store.deleteBotMessage(builder, messageId);
  expect(store.bookmarks(builder)).toEqual([]);
  expect(store.getChannel(next.id)?.messages[0]?.text).toBe('Plan a trip');
  expect(store.listChannels().find((row) => row.id === next.id)?.messageThread).toBe(true);
  await json(call(baseUrl, 'POST', `/v1/channels/${next.id}/messages`, { text: 'Tomorrow?' }), 202);
  expect((await idle(baseUrl, next.id)).messages.at(-1)?.text).toContain('Tomorrow?');
  expect(store.listMessages(builder)).toEqual([]);
});
