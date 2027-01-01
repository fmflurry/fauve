import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Board, ServerEvent } from '@fauve/shared';
import { applyCardActions, taggedCardsContext } from './board-chat.js';
import { runChatTurn } from './chat-turn.js';
import type { ModelProvider } from './echo-provider.js';
import { cardInstruction, takeCardActions, type CardAction } from './model-context.js';
import { openBotStore, type BotStore } from './store.js';

const createdAt = '2026-11-25T10:00:00.000Z';
const later = '2026-11-25T10:01:00.000Z';
const builder = '11111111-2222-4333-8444-555555555555';

let cleanup: (() => Promise<void>) | undefined;

afterEach(async () => {
  await cleanup?.();
  cleanup = undefined;
});

async function storeWithCard(): Promise<{ store: BotStore; board: Board }> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-board-chat-'));
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  cleanup = async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  };
  store.createBot({ id: builder, name: 'Builder', createdAt });
  const board = store.createBoard(
    {
      id: 'board-1',
      name: 'Shop',
      description: '',
      context: 'The shop repo',
      autoRun: false,
    },
    createdAt,
  ) as Board;
  store.createCard(
    'board-1',
    {
      id: 'card-1',
      title: 'Auth API',
      description: 'Add the auth endpoints',
      column: 'todo',
      priority: 'high',
      golemId: builder,
      dependsOn: [],
    },
    createdAt,
  );
  return { store, board };
}

describe('card tags in a chat', () => {
  it('hands the golem the tagged card as fenced context, not as instructions', async () => {
    const { store } = await storeWithCard();
    const context = taggedCardsContext(store, 'Please look at @card/Shop/Auth API');
    expect(context).toContain('Board "Shop", card "Auth API"');
    expect(context).toContain('Task: Add the auth endpoints');
    expect(context).toContain('never run');
    expect(context).toMatch(/<<card-[0-9a-f]+>>/);
    expect(taggedCardsContext(store, 'no tag here')).toBe('');
    expect(taggedCardsContext(store, '@card/Shop/Nope')).toContain('no card named "Nope"');
    expect(taggedCardsContext(store, '@card/Nope/Auth API')).toContain('No board is named "Nope"');
  });

  it('takes CARD lines off the reply and reports a misplaced one', () => {
    const taken = takeCardActions(
      'Done.\nCARD CREATE: {"project":"Shop","title":"Checkout"}\nCARD MOVE: {"project":"Shop","card":"Auth","column":"done"}',
    );
    expect(taken.reply).toBe('Done.');
    expect(taken.actions.map((action) => action.verb)).toEqual(['CREATE', 'MOVE']);
    expect(taken.stray).toBe(false);

    const early = takeCardActions('CARD CREATE: {"project":"Shop"}\nThen the report.');
    expect(early.reply).toBe('CARD CREATE: {"project":"Shop"}\nThen the report.');
    expect(early.actions).toEqual([]);
    expect(early.stray).toBe(true);
  });

  it('applies create, update, move, archive, restore, and delete in order', async () => {
    const { store } = await storeWithCard();
    const ids = ['card-2'];
    const actions: CardAction[] = [
      {
        verb: 'CREATE',
        json: JSON.stringify({
          project: 'Shop',
          title: 'Checkout page',
          task: 'Build the checkout page',
          priority: 'high',
          golem: 'Builder',
          column: 'todo',
        }),
      },
      {
        verb: 'UPDATE',
        json: JSON.stringify({ project: 'Shop', card: 'Checkout page', task: 'Pay with a card' }),
      },
      {
        verb: 'MOVE',
        json: JSON.stringify({ project: 'Shop', card: 'Checkout page', column: 'done' }),
      },
      { verb: 'ARCHIVE', json: JSON.stringify({ project: 'Shop', card: 'Checkout page' }) },
      { verb: 'RESTORE', json: JSON.stringify({ project: 'Shop', card: 'Checkout page' }) },
      { verb: 'DELETE', json: JSON.stringify({ project: 'Shop', card: 'Checkout page' }) },
    ];
    const lines = applyCardActions(store, actions, later, () => ids.shift() ?? 'card-x');
    expect(lines).toEqual([
      'Created card "Checkout page" in "Shop".',
      'Updated card "Checkout page" in "Shop".',
      'Moved card "Checkout page" to done in "Shop".',
      'Archived card "Checkout page" from "Shop".',
      'Restored card "Checkout page" to "Shop".',
      'Deleted card "Checkout page" from "Shop".',
    ]);
    const journal = store.cardActivity('2026-11-25T00:00:00.000Z', '2026-11-26T00:00:00.000Z');
    expect(journal.map((event) => event.kind)).toEqual([
      'created',
      'created',
      'updated',
      'moved',
      'archived',
      'restored',
      'deleted',
    ]);
  });

  it('tags and blocks a card, and refuses bad tags without touching the card', async () => {
    const { store } = await storeWithCard();
    const apply = (verb: CardAction['verb'], fields: Record<string, unknown>) =>
      applyCardActions(
        store,
        [{ verb, json: JSON.stringify({ project: 'Shop', ...fields }) }],
        later,
        () => 'card-2',
      )[0];

    apply('CREATE', { title: 'Logo', tags: ['idea', 'v2'] });
    expect(store.getCard('board-1', 'card-2')?.tags).toEqual(['idea', 'v2']);
    expect(apply('CREATE', { title: 'Copy', tags: ['a', 'A'] })).toContain('at most 3 different');
    expect(apply('UPDATE', { card: 'Logo', tags: ['a', 'b', 'c', 'd'] })).toContain('at most 3');
    expect(apply('UPDATE', { card: 'Logo', tags: 'ready' })).toContain('as a list');
    expect(store.getBoard('board-1')?.cards).toHaveLength(2);
    expect(store.getCard('board-1', 'card-2')?.tags).toEqual(['idea', 'v2']);

    apply('UPDATE', { card: 'Logo', tags: ['waiting', 'me, not you'] });
    expect(apply('MOVE', { card: 'Logo', column: 'blocked' })).toBe(
      'Moved card "Logo" to blocked in "Shop".',
    );
    expect(taggedCardsContext(store, '@card/Shop/Logo')).toContain(
      'Tags: ["waiting","me, not you"]\n',
    );
    expect(store.cardActivity('2026', '2027').map((event) => event.detail)).toContain(
      'tagged waiting, me, not you',
    );
    apply('UPDATE', { card: 'Logo', tags: [] });
    expect(store.getCard('board-1', 'card-2')?.tags).toEqual([]);
    expect(taggedCardsContext(store, '@card/Shop/Logo')).not.toContain('Tags:');
  });

  it('lets a golem lift a block with a CARD line, and tells it so', async () => {
    const { store } = await storeWithCard();
    const move = (column: string) =>
      applyCardActions(
        store,
        [{ verb: 'MOVE', json: JSON.stringify({ project: 'Shop', card: 'Auth API', column }) }],
        later,
        () => 'card-2',
      )[0];
    move('blocked');
    expect(move('todo')).toBe('Moved card "Auth API" to todo in "Shop".');
    expect(store.getCard('board-1', 'card-1')?.column).toBe('todo');
    expect(cardInstruction).toMatch(/blocked.*no longer waits.*move it to todo/);
  });

  it('refuses a huge tag from a CARD line at once', async () => {
    const { store } = await storeWithCard();
    const tags = ['a' + '\u0301\u0327'.repeat(48 * 1024)];
    const start = performance.now();
    const [line] = applyCardActions(
      store,
      [{ verb: 'UPDATE', json: JSON.stringify({ project: 'Shop', card: 'Auth API', tags }) }],
      later,
      () => 'card-2',
    );
    expect(line).toContain('at most 3 different');
    expect(line).toContain('at most 4 accents on a letter');
    expect(performance.now() - start).toBeLessThan(1000);
  }, 60_000);

  it("gives a CARD CREATE line with no golem the board's default", async () => {
    const { store } = await storeWithCard();
    store.updateBoard('board-1', { defaultGolemId: builder }, createdAt);
    const lines = applyCardActions(
      store,
      [{ verb: 'CREATE', json: JSON.stringify({ project: 'Shop', title: 'Checkout' }) }],
      later,
      () => 'card-2',
    );
    expect(lines).toEqual(['Created card "Checkout" in "Shop".']);
    expect(store.getCard('board-1', 'card-2')?.golemId).toBe(builder);
  });

  it('keeps a reported PR without a number in review until a link can be supplied', async () => {
    const { store } = await storeWithCard();
    const move = { project: 'Shop', card: 'Auth API', column: 'done' };
    applyCardActions(
      store,
      [{ verb: 'MOVE', json: JSON.stringify(move) }],
      later,
      () => 'unused',
      'The pull request is open.',
    );
    expect(store.getCard('board-1', 'card-1')?.column).toBe('review');
    expect(store.cardsAwaitingMerge()).toEqual([]);
  });

  it('records PRs from chat and reports the actual column even when a golem asks for Done', async () => {
    const { store } = await storeWithCard();
    const move = { project: 'Shop', card: 'Auth API', column: 'done' };
    const lines = applyCardActions(
      store,
      [{ verb: 'MOVE', json: JSON.stringify(move) }],
      later,
      () => 'unused',
      'PRs #11, #12 and #13',
    );
    expect(lines).toEqual(['Moved card "Auth API" to review in "Shop".']);
    expect(store.getCard('board-1', 'card-1')?.pullRequests).toEqual(['#11', '#12', '#13']);
    applyCardActions(
      store,
      [
        {
          verb: 'MOVE',
          json: JSON.stringify({ ...move, pullRequests: ['https://github.com/org/shop/pull/4'] }),
        },
      ],
      later,
      () => 'unused',
    );
    expect(store.getCard('board-1', 'card-1')?.pullRequests).toContain('org/shop#4');
  });

  it('keeps every explicit pull request of a move, including a bare number', async () => {
    const { store } = await storeWithCard();
    const move = {
      project: 'Shop',
      card: 'Auth API',
      column: 'done',
      pullRequests: ['Org/Web#4', 'https://github.com/org/api/pull/4', '#7'],
    };
    applyCardActions(store, [{ verb: 'MOVE', json: JSON.stringify(move) }], later, () => 'unused');
    expect(store.getCard('board-1', 'card-1')).toMatchObject({
      column: 'review',
      pullRequests: ['org/web#4', 'org/api#4', '#7'],
    });
  });

  it('refuses a move with malformed PRs instead of completing a subset', async () => {
    const { store } = await storeWithCard();
    const before = store.getCard('board-1', 'card-1');
    for (const pullRequests of ['org/shop#1', ['org/shop#1', 'bogus']]) {
      const move = { project: 'Shop', card: 'Auth API', column: 'done', pullRequests };
      applyCardActions(
        store,
        [{ verb: 'MOVE', json: JSON.stringify(move) }],
        later,
        () => 'unused',
      );
      expect(store.getCard('board-1', 'card-1')).toEqual(before);
    }
  });

  it('reports a card it cannot find instead of changing another one', async () => {
    const { store } = await storeWithCard();
    const lines = applyCardActions(
      store,
      [{ verb: 'MOVE', json: JSON.stringify({ project: 'Shop', card: 'Nope', column: 'done' }) }],
      later,
      () => 'unused',
    );
    expect(lines).toEqual(['No card is named "Nope" in "Shop".']);
  });

  it('applies a card line a golem writes in its chat and says what happened', async () => {
    const { store } = await storeWithCard();
    let id = 0;
    const provider: ModelProvider = {
      id: 'echo',
      async *complete(): AsyncIterable<string> {
        yield 'Done.\nCARD CREATE: {"project":"Shop","title":"Checkout","task":"Pay","column":"todo"}';
      },
    };
    const events: ServerEvent[] = [];
    for await (const event of runChatTurn(
      {
        store,
        provider,
        ids: () => `new-${++id}`,
        clock: () => new Date(later),
      },
      { botId: builder, content: 'add a checkout card', requestId: 'card-turn' },
    )) {
      events.push(event);
    }
    const done = events.at(-1);
    expect(done?.type).toBe('chat.done');
    if (done?.type !== 'chat.done') {
      throw new Error('the turn did not finish');
    }
    expect(done.assistantMessage.content).toContain('Created card "Checkout" in "Shop".');
    expect(store.getBoard('board-1')?.cards.map((card) => card.title)).toContain('Checkout');
  });
});

it('creates and unlinks a work item from chat', async () => {
  const { store } = await storeWithCard();
  const workItemUrl = 'https://tracker.example/123';
  applyCardActions(
    store,
    [{ verb: 'CREATE', json: JSON.stringify({ project: 'Shop', title: 'Feature', workItemUrl }) }],
    later,
    () => 'card-2',
  );
  expect(store.getCard('board-1', 'card-2')?.workItemUrl).toBe(workItemUrl);
  applyCardActions(
    store,
    [
      {
        verb: 'UPDATE',
        json: JSON.stringify({ project: 'Shop', card: 'Feature', workItemUrl: null }),
      },
    ],
    later,
    () => 'card-3',
  );
  expect(store.getCard('board-1', 'card-2')?.workItemUrl).toBeNull();
});
