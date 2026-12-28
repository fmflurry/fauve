import { mkdtemp, rm } from 'node:fs/promises';
import { withoutOriginLine } from './echo-provider.js';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { builtPromptMaxLength, channelMessageMaxLength, messageMaxLength } from '@fauve/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createBotsMcp, type BotsMcp } from './bots-mcp.js';
import { channelPromptMaxLength, runBearerTurn } from './channel-run.js';
import { runChatTurn, type ChatTurnDeps } from './chat-turn.js';
import type { ModelProvider, ModelTurn } from './echo-provider.js';
import { openBotStore, type BotStore } from './store.js';

const at = '2026-12-03T10:00:00.000Z';
const alice = 'aaaaaaaa-0000-4000-8000-000000000001';
const bob = 'aaaaaaaa-0000-4000-8000-000000000002';

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

type Script = (
  turn: ModelTurn,
  delegate: (bot: string, message: string) => Promise<string>,
) => Promise<string> | string;

function scripted(botsMcp: BotsMcp, scripts: Record<string, Script>, seen: ModelTurn[]) {
  const provider: ModelProvider = {
    id: 'acp',
    async *complete(turn) {
      seen.push(turn);
      const route = turn.botsMcp?.url.split('/').at(-1);
      const delegate = async (bot: string, message: string): Promise<string> => {
        const answer = (await botsMcp.answer(
          turn.botId ?? '',
          {
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name: 'delegate_channel', arguments: { bot, message } },
          },
          route,
        )) as { result: { content: { text: string }[] } };
        return answer.result.content[0]?.text ?? '';
      };
      const script = scripts[turn.botId ?? ''];
      yield script === undefined ? 'ok' : await script(turn, delegate);
    },
  };
  return provider;
}

async function setup(scripts: Record<string, Script>) {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-channel-long-'));
  dirs.push(dir);
  const store: BotStore = openBotStore(path.join(dir, 'fauve.sqlite'));
  store.createBot({ id: alice, name: 'Alice', createdAt: at });
  store.createBot({ id: bob, name: 'Bob', createdAt: at });
  const botsMcp = createBotsMcp('http://127.0.0.1:0');
  const seen: ModelTurn[] = [];
  const deps: ChatTurnDeps = {
    store,
    provider: scripted(botsMcp, scripts, seen),
    ids: () => crypto.randomUUID(),
    clock: () => new Date(at),
    botsMcp,
  };
  const created = store.createChannel(
    {
      id: 'c1',
      title: 'Launch',
      bearerId: alice,
      participants: [bob],
      boardId: null,
      cardId: null,
    },
    at,
  );
  expect(typeof created).toBe('object');
  return { store, deps, seen };
}

function fillThread(store: BotStore, count: number, size: number, channelId = 'c1'): void {
  for (let index = 0; index < count; index += 1) {
    const owner = index % 2 === 0;
    const marker = `m${String(index).padStart(2, '0')}:`;
    const added = store.appendChannelMessage(
      channelId,
      {
        id: crypto.randomUUID(),
        authorKind: owner ? 'owner' : 'golem',
        botId: owner ? null : alice,
        authorName: owner ? 'Owner' : 'Alice',
        role: owner ? 'owner' : 'bearer',
        text: `${marker}${'x'.repeat(size - marker.length)}`,
        status: 'done',
      },
      at,
    );
    expect(typeof added).toBe('object');
  }
}

function openTurn(
  store: BotStore,
  text: string,
  channelId = 'c1',
): { rowId: string; ownerId: string } {
  const ownerId = crypto.randomUUID();
  const rowId = crypto.randomUUID();
  const opened = store.openChannelTurn(
    channelId,
    {
      id: ownerId,
      authorKind: 'owner',
      botId: null,
      authorName: 'Owner',
      role: 'owner',
      text,
      status: 'done',
    },
    rowId,
    at,
  );
  expect(typeof opened).toBe('object');
  return { rowId, ownerId };
}

function longAnswer(words: number): string {
  const lines: string[] = [];
  for (let index = 0; index < words; index += 1) {
    lines.push(`w${index}`);
    if (index % 25 === 24) {
      lines.push('\n\n');
    } else if (index % 9 === 8) {
      lines.push('\n');
    } else {
      lines.push(' ');
    }
    if (index === Math.floor(words / 3)) {
      lines.push('\n```ts\n');
      for (let line = 0; line < 600; line += 1) {
        lines.push(`const v${line} = ${line};\n`);
      }
      lines.push('```\n\n');
    }
  }
  return lines.join('').trim();
}

function wordsOf(text: string): string[] {
  return text.split(/\s+/).filter((word) => word.length > 0 && word !== '```' && word !== '```ts');
}

describe('a channel turn over a long thread', () => {
  it('runs the bearer turn on a thread of 60 messages of 500 characters', async () => {
    const { store, deps, seen } = await setup({ [alice]: () => 'Done: the plan is ready.' });
    fillThread(store, 60, 500);
    const { rowId, ownerId } = openTurn(store, 'Sum up the thread.');
    await runBearerTurn(deps, 'c1', rowId, ownerId);

    const channel = store.getChannel('c1');
    const row = channel?.messages.find((message) => message.id === rowId);
    expect(row).toMatchObject({ status: 'done', text: 'Done: the plan is ready.' });
    expect(channel?.messages.some((message) => message.text.includes('too long'))).toBe(false);
    const prompt = seen.find((turn) => turn.botId === alice)?.messages.at(-1)?.content ?? '';
    expect(prompt.length).toBeGreaterThan(messageMaxLength);
    expect(prompt.length).toBeLessThanOrEqual(channelPromptMaxLength);
    expect(channelPromptMaxLength).toBeLessThanOrEqual(builtPromptMaxLength);
    expect(prompt).toContain(`m59:${'x'.repeat(496)}`);
    expect(prompt).toMatch(/\(\d+ older messages? left out\.\)/);
    expect(prompt).not.toContain('m00:');
    expect(prompt).toContain(
      "The owner's newest message, which you answer now:\nSum up the thread.",
    );
  });

  it('runs the bearer turn whatever the size of the messages that fill the thread', async () => {
    const { store, deps } = await setup({ [alice]: () => 'ok' });
    const failed: string[] = [];
    for (let size = 440; size <= 560; size += 1) {
      const channelId = `c${size}`;
      const created = store.createChannel(
        {
          id: channelId,
          title: 'Launch',
          bearerId: alice,
          participants: [bob],
          boardId: null,
          cardId: null,
        },
        at,
      );
      expect(typeof created).toBe('object');
      fillThread(store, 60, size, channelId);
      const { rowId, ownerId } = openTurn(store, 'Go on.', channelId);
      await runBearerTurn(deps, channelId, rowId, ownerId);
      const row = store.getChannel(channelId)?.messages.find((message) => message.id === rowId);
      if (row?.status !== 'done' || row.text !== 'ok') {
        failed.push(`${size}: ${row?.text ?? 'no row'}`);
      }
    }
    expect(failed).toEqual([]);
  }, 60_000);

  it('runs the bearer turn on many queued messages, each a reply to a long golem message', async () => {
    const { store, deps, seen } = await setup({ [alice]: () => 'Answered them all.' });
    fillThread(store, 20, 3_000);
    const golemRows = (store.getChannel('c1')?.messages ?? []).filter(
      (message) => message.authorKind === 'golem',
    );
    const { rowId, ownerId } = openTurn(store, 'First.');
    const queued: string[] = [ownerId];
    for (let index = 0; index < 12; index += 1) {
      const id = crypto.randomUUID();
      const added = store.appendChannelMessage(
        'c1',
        {
          id,
          authorKind: 'owner',
          botId: null,
          authorName: 'Owner',
          role: 'owner',
          text: `Reply ${index}: ${'q'.repeat(2_000)}`,
          status: 'done',
          replyToId: golemRows[index % golemRows.length]?.id,
        },
        at,
      );
      expect(typeof added).toBe('object');
      queued.push(id);
    }
    await runBearerTurn(deps, 'c1', rowId, queued);
    const row = store.getChannel('c1')?.messages.find((message) => message.id === rowId);
    expect(row).toMatchObject({ status: 'done', text: 'Answered them all.' });
    const prompt = seen.find((turn) => turn.botId === alice)?.messages.at(-1)?.content ?? '';
    expect(prompt).toContain('The owner wrote 13 messages while your last turn ran.');
    expect(prompt).toContain('12.\nThe owner replies to this message of Alice');
  });

  it('runs a delegate whose prompt carries a long thread, a long bearer reply, and a long request', async () => {
    let echoed = '';
    const { store, deps, seen } = await setup({
      [alice]: async (_turn, delegate) => {
        echoed = await delegate('Bob', `Check this:\n${'r'.repeat(3_980)}`);
        return 'Bob checked it.';
      },
      [bob]: () => 'All checked.',
    });
    fillThread(store, 40, 500);
    store.appendChannelMessage(
      'c1',
      {
        id: crypto.randomUUID(),
        authorKind: 'golem',
        botId: alice,
        authorName: 'Alice',
        role: 'bearer',
        text: `long reply: ${'y'.repeat(channelMessageMaxLength - 20)}`,
        status: 'done',
      },
      at,
    );
    const { rowId, ownerId } = openTurn(store, `Please delegate. ${'z'.repeat(7_900)}`);
    await runBearerTurn(deps, 'c1', rowId, ownerId);

    const channel = store.getChannel('c1');
    const delegateRow = channel?.messages.find((message) => message.role === 'delegate');
    expect(delegateRow).toMatchObject({ botId: bob, status: 'done', text: 'All checked.' });
    expect(echoed).toContain('Bob answered in the channel.');
    expect(channel?.messages.find((message) => message.id === rowId)).toMatchObject({
      status: 'done',
      text: 'Bob checked it.',
    });
    const sent = seen.find((turn) => turn.botId === bob)?.messages.at(-1)?.content ?? '';
    expect(sent.startsWith('Message sent from: unknown origin\n\n')).toBe(true);
    const prompt = withoutOriginLine(sent);
    expect(prompt.length).toBeGreaterThan(messageMaxLength);
    expect(prompt.length).toBeLessThanOrEqual(channelPromptMaxLength);
    expect(prompt).toContain("Alice's request, between the fence lines.");
  });
});

describe("a golem's answer longer than one channel message", () => {
  it('is split into several rows, in order, and fully stored', async () => {
    const answer = longAnswer(4_000);
    expect(answer.length).toBeGreaterThan(2.5 * channelMessageMaxLength);
    const { store, deps } = await setup({ [alice]: () => answer });
    const { rowId, ownerId } = openTurn(store, 'Write it all.');
    await runBearerTurn(deps, 'c1', rowId, ownerId);

    const channel = store.getChannel('c1');
    const rows = channel?.messages.filter((message) => message.role === 'bearer') ?? [];
    expect(rows.length).toBeGreaterThanOrEqual(3);
    expect(rows[0]?.id).toBe(rowId);
    for (const row of rows) {
      expect(row.text.length).toBeLessThanOrEqual(channelMessageMaxLength);
      expect(row).toMatchObject({ botId: alice, authorName: 'Alice', status: 'done' });
    }
    expect(channel?.running).toBe(false);
    expect(wordsOf(rows.map((row) => row.text).join('\n'))).toEqual(wordsOf(answer));
    for (const row of rows) {
      expect((row.text.match(/^```/gm) ?? []).length % 2).toBe(0);
    }
    const chat = store.listMessages(alice) ?? [];
    expect(chat.at(-1)?.content).toBe(answer);
  });

  it("keeps a bearer's split answer together, below the delegate's", async () => {
    const answer = longAnswer(3_000);
    const { store, deps } = await setup({
      [alice]: async (_turn, delegate) => {
        await delegate('Bob', 'Do your part.');
        return answer;
      },
      [bob]: () => 'Part done.',
    });
    const { rowId, ownerId } = openTurn(store, 'Go.');
    await runBearerTurn(deps, 'c1', rowId, ownerId);

    const messages = store.getChannel('c1')?.messages ?? [];
    expect(messages.map((message) => message.role)).toEqual([
      'owner',
      'delegation',
      'delegate',
      ...messages.filter((message) => message.role === 'bearer').map(() => 'bearer'),
    ]);
    const rows = messages.filter((message) => message.role === 'bearer');
    expect(rows.length).toBeGreaterThanOrEqual(2);
    expect(rows[0]?.id).toBe(rowId);
    expect(wordsOf(rows.map((row) => row.text).join('\n'))).toEqual(wordsOf(answer));
  });

  it("splits a delegate's long answer too", async () => {
    const answer = longAnswer(2_500);
    const { store, deps } = await setup({
      [alice]: async (_turn, delegate) => {
        await delegate('Bob', 'Write the long part.');
        return 'Bob wrote it.';
      },
      [bob]: () => answer,
    });
    const { rowId, ownerId } = openTurn(store, 'Go.');
    await runBearerTurn(deps, 'c1', rowId, ownerId);
    const rows =
      store.getChannel('c1')?.messages.filter((message) => message.role === 'delegate') ?? [];
    expect(rows.length).toBeGreaterThanOrEqual(2);
    expect(rows.every((row) => row.status === 'done' && row.botId === bob)).toBe(true);
    expect(wordsOf(rows.map((row) => row.text).join('\n'))).toEqual(wordsOf(answer));
  });
});

describe('the length check of a turn', () => {
  const run = async (deps: ChatTurnDeps, input: Parameters<typeof runChatTurn>[1]) => {
    const events = [];
    for await (const event of runChatTurn(deps, input)) {
      events.push(event);
    }
    return events;
  };

  it("still refuses an owner's typed message over messageMaxLength", async () => {
    const { deps } = await setup({});
    const events = await run(deps, {
      botId: alice,
      content: 'a'.repeat(messageMaxLength + 1),
      requestId: crypto.randomUUID(),
    });
    expect(events).toEqual([
      expect.objectContaining({ type: 'chat.error', message: 'Message is too long' }),
    ]);
  });

  it('runs a gateway prompt over messageMaxLength, and cuts one past the budget with a mark', async () => {
    const { deps, seen } = await setup({});
    const long = await run(deps, {
      botId: alice,
      content: `start ${'a'.repeat(messageMaxLength * 2)} end`,
      requestId: crypto.randomUUID(),
      routine: true,
    });
    expect(long.some((event) => event.type === 'chat.error')).toBe(false);
    expect(long.some((event) => event.type === 'chat.done')).toBe(true);
    expect(withoutOriginLine(seen.at(-1)?.messages.at(-1)?.content ?? '').length).toBe(
      messageMaxLength * 2 + 10,
    );

    for (const flags of [
      { routine: true as const },
      { reaction: true as const },
      { wake: true as const, quiet: true },
      { askedBy: 'Bob', botChain: [bob] },
    ]) {
      const events = await run(deps, {
        botId: alice,
        content: `start ${'b'.repeat(builtPromptMaxLength * 2)} end`,
        requestId: crypto.randomUUID(),
        ...flags,
      });
      expect(events.some((event) => event.type === 'chat.error')).toBe(false);
      const sent = withoutOriginLine(seen.at(-1)?.messages.at(-1)?.content ?? '');
      expect(sent.length).toBeLessThanOrEqual(builtPromptMaxLength);
      expect(sent.startsWith('start ')).toBe(true);
      expect(sent.endsWith(' end')).toBe(true);
      expect(sent).toMatch(/\[… \d+ characters left out by the gateway to fit this message …\]/);
    }
  });
});
