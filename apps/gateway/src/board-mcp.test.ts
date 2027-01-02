import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBoardMcp, boardCardsPerCallMax } from './board-mcp.js';
import { runRoutine } from './routines.js';
import { snapshotFromGh } from './pr-watch.js';
import { openBotStore, type BotStore } from './store.js';

const builder = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';
const tester = '11111111-2222-4333-8444-555555555555';
const boardId = '22222222-3333-4444-8555-666666666666';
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

type Checks = Parameters<typeof createBoardMcp>[5];
async function start(
  checks?: Checks,
): Promise<{ store: BotStore; mcp: ReturnType<typeof createBoardMcp> }> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-board-mcp-'));
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  store.createBot({ id: builder, name: 'Builder', createdAt, capabilities: ['board'] });
  store.createBot({ id: tester, name: 'Tester', createdAt });
  store.createBoard(
    { id: boardId, name: 'Shop', description: '', context: '', autoRun: false },
    createdAt,
  );
  cleanup = async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  };
  const mcp = createBoardMcp(
    store,
    'http://127.0.0.1:1',
    ids(),
    () => new Date(createdAt),
    undefined,
    checks,
  );
  return { store, mcp };
}

type RpcAnswer = {
  result?: {
    content: { text: string }[];
    isError?: boolean;
    tools?: { name: string; description?: string }[];
  };
};

async function rpc(
  mcp: ReturnType<typeof createBoardMcp>,
  method: string,
  params?: unknown,
): Promise<RpcAnswer> {
  const attached = mcp.attach(builder);
  try {
    return (await mcp.answer(
      builder,
      { jsonrpc: '2.0', id: 1, method, params },
      attached.turn,
    )) as RpcAnswer;
  } finally {
    attached.leave();
  }
}

async function withCard(title = 'CIAM 9/18', checks?: Checks) {
  const { store, mcp } = await start(checks);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const reply = await rpc(mcp, 'tools/call', { name, arguments: { boardId, ...args } });
    return reply.result;
  };
  await call('add_cards', { cards: [{ title, description: 'Check the tenant', golem: 'Tester' }] });
  const cardId = store.getBoard(boardId)!.cards[0]!.id;
  return { store, mcp, call, cardId };
}

describe('board card tools', () => {
  it('refuses an oversized task without silently clipping it or dropping its neighbours', async () => {
    const { call, store } = await withCard();
    const result = await call('add_cards', {
      cards: [{ title: 'Long', description: 'x'.repeat(4325) }, { title: 'Valid' }],
    });
    expect(result?.content?.[0]?.text).toContain('Shorten the task for "Long" to 4000 characters');
    expect(store.getBoard(boardId)?.cards.map((entry) => entry.title)).toEqual([
      'CIAM 9/18',
      'Valid',
    ]);
  });

  it('finds active cards by column and title and reads the task without file tokens', async () => {
    const { call, cardId, store } = await withCard();
    await call('add_cards', {
      cards: [{ title: 'Other' }, { title: 'CIAM test', column: 'todo' }],
    });
    const token = 'a'.repeat(32);
    store.attachToCard(
      boardId,
      cardId,
      { id: tester, token, name: 'notes.txt', mime: 'text/plain', size: 12 },
      createdAt,
    );
    const list = await call('list_cards', { column: 'backlog', query: 'ciam' });
    expect(JSON.parse(list!.content[0]!.text)).toMatchObject({
      total: 1,
      cards: [{ id: cardId, title: 'CIAM 9/18', column: 'backlog' }],
    });
    const read = await call('get_card', { cardId });
    expect(read?.content[0]?.text).not.toContain(token);
    expect(JSON.parse(read!.content[0]!.text)).toMatchObject({
      description: 'Check the tenant',
      golemId: tester,
      attachments: [{ name: 'notes.txt' }],
    });
  });

  it('adds, sets, reads and clears tags, and finds cards by tag', async () => {
    const { call, cardId, store } = await withCard();
    await call('add_cards', {
      cards: [
        { title: 'Logo', tags: ['Idea', 'v2'] },
        { title: 'Refused', tags: ['ready', 'READY'] },
      ],
    });
    expect(store.getBoard(boardId)?.cards.map((card) => [card.title, card.tags])).toEqual([
      ['CIAM 9/18', []],
      ['Logo', ['Idea', 'v2']],
    ]);

    expect((await call('tag_card', { cardId, tags: ['waiting'] }))?.isError).toBe(false);
    expect(store.getCard(boardId, cardId)?.tags).toEqual(['waiting']);
    const read = await call('get_card', { cardId });
    expect(JSON.parse(read!.content[0]!.text)).toMatchObject({ tags: ['waiting'] });
    const found = JSON.parse((await call('list_cards', { tag: 'IDEA' }))!.content[0]!.text);
    expect(found).toMatchObject({ total: 1, cards: [{ title: 'Logo', tags: ['Idea', 'v2'] }] });

    for (const tags of [['a', 'b', 'c', 'd'], ['x'.repeat(25)], ['a', 'A'], 'ready', undefined]) {
      expect((await call('tag_card', { cardId, tags }))?.isError).toBe(true);
    }
    const piled = await call('tag_card', { cardId, tags: ['q' + '\u0323'.repeat(5)] });
    expect(piled?.content[0]?.text).toContain('at most 4 accents on a letter');
    expect(store.getCard(boardId, cardId)?.tags).toEqual(['waiting']);
    await call('tag_card', { cardId, tags: [] });
    expect(store.getCard(boardId, cardId)?.tags).toEqual([]);
    for (const tag of [3, '', '   ', 'x'.repeat(25)]) {
      expect(await call('list_cards', { tag })).toMatchObject({
        isError: true,
        content: [{ text: 'Invalid tag.' }],
      });
    }
  });

  it('blocks a card and lists the blocked ones', async () => {
    const { call, cardId } = await withCard();
    expect((await call('move_card', { cardId, column: 'blocked' }))?.isError).toBe(false);
    const list = JSON.parse((await call('list_cards', { column: 'blocked' }))!.content[0]!.text);
    expect(list.cards).toMatchObject([{ id: cardId, column: 'blocked' }]);
  });

  it('lets a golem lift a block that no longer applies, and tells it so', async () => {
    const { call, cardId, mcp, store } = await withCard();
    await call('move_card', { cardId, column: 'blocked', reason: 'Needs **access**' });
    expect(store.getCard(boardId, cardId)?.reason).toBe('Needs **access**');
    expect((await call('move_card', { cardId, column: 'todo' }))?.isError).toBe(false);
    expect(store.getCard(boardId, cardId)?.column).toBe('todo');
    expect(store.getCard(boardId, cardId)?.reason).toBeFalsy();

    const tools = (await rpc(mcp, 'tools/list')).result?.tools ?? [];
    const move = tools.find((tool) => tool.name === 'move_card')?.description ?? '';
    expect(move).toMatch(/no longer waits.*move it to todo/);
    expect(move).not.toMatch(/only when the owner asks/);
  });

  it('can read a long report in full across the MCP output limit', async () => {
    const { call, cardId, store } = await withCard();
    store.updateCard(boardId, cardId, { description: 'a'.repeat(4000) }, createdAt);
    store.startCardRun(boardId, cardId, createdAt);
    const report = 'b'.repeat(6000);
    store.finishCardRun(
      cardId,
      { column: 'review', result: report, error: null, assistantMessageId: null },
      createdAt,
    );
    let offset: number | null = 0;
    let full = '';
    while (offset !== null) {
      const page = JSON.parse((await call('get_card', { cardId, offset }))!.content[0]!.text);
      full += page.jsonPart;
      if (page.nextOffset !== null) expect(page.nextOffset).toBeGreaterThan(offset);
      offset = page.nextOffset;
    }
    expect(JSON.parse(full).lastRun.result).toBe(report);
  });

  it('keeps an explicit link after its mention leaves the title', async () => {
    const { call, cardId, store } = await withCard('Review PR #42');
    await call('link_pr', { cardId, pr: 'PR #42' });
    store.updateCard(boardId, cardId, { title: 'Reviewed' }, createdAt);
    expect(store.getCard(boardId, cardId)?.pullRequests).toEqual(['#42']);
  });

  it('blocks reads and writes if the golem becomes shared', async () => {
    const { call, cardId, store } = await withCard();
    store.createMember({ id: tester, name: 'Member', createdAt });
    store.updateMember(tester, { golemIds: [builder] });
    expect((await call('get_card', { cardId }))?.isError).toBe(true);
    expect((await call('move_card', { cardId, column: 'review' }))?.isError).toBe(true);
  });

  it('pages a full column without losing ids', async () => {
    const { call } = await withCard();
    await call('add_cards', {
      cards: Array.from({ length: 20 }, (_, i) => ({ title: 'Task ' + i })),
    });
    const first = JSON.parse((await call('list_cards'))!.content[0]!.text);
    expect(first.nextOffset).toBe(first.cards.length);
    const last = JSON.parse(
      (await call('list_cards', { offset: first.nextOffset }))!.content[0]!.text,
    );
    expect(last.nextOffset).toBeNull();
    expect(new Set([...first.cards, ...last.cards].map((c) => c.id)).size).toBe(21);
  });

  it('moves a failed card to the front of review, preserves the report and links exactly once', async () => {
    const { store, call, cardId } = await withCard('Review', {
      sourceFor: () => ({ get: async () => null }),
    });
    await call('add_cards', { cards: [{ title: 'Other' }] });
    const other = store.getBoard(boardId)!.cards.find((c) => c.id !== cardId)!;
    store.moveCard(boardId, other.id, 'review', 0, createdAt);
    store.startCardRun(boardId, cardId, createdAt);
    store.finishCardRun(
      cardId,
      { column: 'failed', result: 'See PR #500', error: 'Interrupted', assistantMessageId: null },
      createdAt,
    );
    const moved = await call('move_card', { cardId, column: 'review' });
    expect(moved?.isError).toBe(false);
    expect(store.getCard(boardId, other.id)?.position).toBe(1);
    for (const pr of [
      'https://github.com/Team/Example/pull/586',
      'https://github.com/team/example/pull/586',
    ]) {
      expect((await call('link_pr', { cardId, pr }))?.isError).toBe(false);
    }
    const read = await call('get_card', { cardId });
    expect(JSON.parse(read!.content[0]!.text)).toMatchObject({
      column: 'review',
      position: 0,
      pullRequests: ['#500', 'team/example#586'],
      lastRun: { result: 'See PR #500', error: 'Interrupted' },
    });
    expect(
      store
        .cardActivity('2026', '2027', boardId)
        .filter((e) => e.detail?.includes('team/example#586')),
    ).toHaveLength(1);
    const held = await call('move_card', { cardId, column: 'done' });
    expect(held?.content[0]?.text).toContain('review');
    expect(store.getCard(boardId, cardId)?.column).toBe('review');
  });

  it.each([true, false])(
    'checks new PRs on done according to requirePrMerge=%s',
    async (requirePrMerge) => {
      const { store, call, cardId } = await withCard();
      store.updateBoard(boardId, { requirePrMerge }, createdAt);
      await call('move_card', { cardId, column: 'done' });
      expect(store.getCard(boardId, cardId)?.column).toBe('done');
      expect((await call('link_pr', { cardId, pr: '#603' }))?.isError).toBe(false);
      expect(store.getCard(boardId, cardId)).toMatchObject({
        column: requirePrMerge ? 'review' : 'done',
        pullRequests: ['#603'],
      });
    },
  );

  it('checks linked PRs without moving, then verifies them again for Done without a default repo', async () => {
    const onMerged = vi.fn();
    const get = vi.fn(async (number: number) => snapshotFromGh({ number, state: 'MERGED' }));
    const sourceFor = vi.fn(() => ({ get }));
    const { call, cardId, store } = await withCard('Ship', { sourceFor, onMerged });
    await call('link_pr', { cardId, pr: 'https://github.com/team/api/pull/42' });
    await call('link_pr', { cardId, pr: 'https://github.com/team/web/pull/42' });
    const check = await call('check_card_prs', { cardId });
    expect(JSON.parse(check!.content[0]!.text)).toMatchObject({
      pulls: [
        { link: 'team/api#42', state: 'merged' },
        { link: 'team/web#42', state: 'merged' },
      ],
    });
    expect(store.getCard(boardId, cardId)?.column).toBe('backlog');
    expect(sourceFor.mock.calls).toEqual([['team/api'], ['team/web']]);
    get.mockResolvedValueOnce(snapshotFromGh({ number: 42, state: 'CLOSED' }));
    const move = async () =>
      JSON.parse(
        (await call('move_card', { cardId, column: 'done', force: true, verified: true }))!
          .content[0]!.text,
      );
    expect(await move()).toMatchObject({
      column: 'review',
      pulls: [{ state: 'closed' }, { state: 'merged' }],
    });
    expect(onMerged).not.toHaveBeenCalled();
    expect(await move()).toMatchObject({ column: 'done' });
    expect(onMerged).toHaveBeenCalledOnce();
    expect(get).toHaveBeenCalledTimes(6);
  });

  it('uses the configured repo for bare numbers and refuses unavailable or stale evidence', async () => {
    const get = vi.fn(async (number: number) => snapshotFromGh({ number, state: 'MERGED' }));
    const sourceFor = vi.fn(() => ({ get }));
    const { call, cardId, store } = await withCard('PR #73', { repo: 'Team/Web', sourceFor });
    get.mockRejectedValueOnce(new Error('private detail'));
    const move = async () => (await call('move_card', { cardId, column: 'done' }))!;
    const held = await move();
    expect(JSON.parse(held.content[0]!.text)).toMatchObject({
      column: 'review',
      pulls: [{ link: 'team/web#73', state: 'unavailable' }],
    });
    expect(held.content[0]!.text).not.toContain('private detail');
    get.mockImplementationOnce(async (number) => {
      store.updateCard(boardId, cardId, { linkPr: 'team/web#74' }, createdAt);
      return snapshotFromGh({ number, state: 'MERGED' });
    });
    await move();
    expect(store.getCard(boardId, cardId)?.column).toBe('review');
  });

  it('keeps shipping evidence tied to the latest run', async () => {
    const get = vi.fn(async (number: number) =>
      snapshotFromGh({ number, state: 'MERGED', mergedAt: '2026-10-01T10:00:00Z' }),
    );
    const { call, cardId, store } = await withCard('Ship', { sourceFor: () => ({ get }) });
    store.startCardRun(boardId, cardId, createdAt);
    store.shipCardRun(cardId);
    store.finishCardRun(
      cardId,
      {
        column: 'done',
        result: 'https://github.com/team/api/pull/13',
        error: null,
        assistantMessageId: null,
      },
      createdAt,
    );
    const held = await call('move_card', { cardId, column: 'done' });
    expect(JSON.parse(held!.content[0]!.text)).toMatchObject({ waitingFor: 'run_merge' });
    expect(get).toHaveBeenCalledWith(13);
    expect(store.getCard(boardId, cardId)?.column).toBe('review');
  });

  it('lets a scheduled board agent finish a merged card in its own turn', async () => {
    const { store, mcp, cardId } = await withCard('https://github.com/team/api/pull/42', {
      sourceFor: () => ({ get: async (number) => snapshotFromGh({ number, state: 'MERGED' }) }),
    });
    const routine = store.insertRoutine({
      id: tester,
      botId: builder,
      name: 'Watch',
      kind: 'cron',
      schedule: '0 * * * *',
      prompt: 'Finish merged work',
      quiet: true,
      createdAt,
      nextRunAt: createdAt,
    });
    await runRoutine(
      {
        store,
        clock: () => new Date(createdAt),
        ids: () => crypto.randomUUID(),
        boardMcp: mcp,
        provider: {
          id: 'acp',
          async *complete(turn) {
            const route = turn.boardMcp!.url.split('/').at(-1)!;
            await mcp.answer(
              builder,
              {
                jsonrpc: '2.0',
                id: 1,
                method: 'tools/call',
                params: { name: 'move_card', arguments: { boardId, cardId, column: 'done' } },
              },
              route,
            );
            yield 'NO_REPLY';
          },
        },
      },
      routine,
    );
    expect(store.getCard(boardId, cardId)?.column).toBe('done');
  });

  it('does not guess a repo or accept agent-supplied proof', async () => {
    const sourceFor = vi.fn();
    const { call, cardId } = await withCard('PR #12', { sourceFor });
    const reply = await call('move_card', {
      cardId,
      column: 'done',
      force: true,
      mergeCheck: { force: true },
      verified: true,
    });
    expect(JSON.parse(reply!.content[0]!.text)).toMatchObject({
      column: 'review',
      pulls: [{ link: '#12', state: 'unknown_repo' }],
    });
    expect(sourceFor).not.toHaveBeenCalled();
  });

  it('rechecks the board grant after a lookup', async () => {
    const { call, cardId, store } = await withCard('https://github.com/team/web/pull/42', {
      sourceFor: () => ({
        get: async (number) => {
          store.updateBot(builder, { capabilities: [] });
          return snapshotFromGh({ number, state: 'MERGED' });
        },
      }),
    });
    expect((await call('move_card', { cardId, column: 'done' }))?.isError).toBe(true);
    expect(store.getCard(boardId, cardId)?.column).toBe('review');
  });

  it('keeps coding work without evidence in review', async () => {
    const { store, call, cardId } = await withCard('Open a PR');
    await call('move_card', { cardId, column: 'done', verified: true });
    expect(store.getCard(boardId, cardId)?.column).toBe('review');
  });

  it('rejects invalid input and wrong boards without changing the card', async () => {
    const { store, call, cardId } = await withCard();
    const before = store.getCard(boardId, cardId);
    for (const pr of [
      '#0',
      'https://github.com/a/b/issues/3',
      'https://github.com/a/b/pull/3x',
      'PR #1 and #2',
      'other #586',
      null,
    ]) {
      expect((await call('link_pr', { cardId, pr }))?.isError).toBe(true);
    }
    for (const position of [-1, 0.5, 201, null]) {
      expect((await call('move_card', { cardId, column: 'todo', position }))?.isError).toBe(true);
    }
    expect((await call('move_card', { cardId, column: 'running' }))?.isError).toBe(true);
    expect((await call('list_cards', { column: 'missing' }))?.isError).toBe(true);
    for (const name of ['get_card', 'link_pr', 'move_card']) {
      expect(
        (await call(name, { boardId: 'other', cardId, pr: '#586', column: 'done' }))?.isError,
      ).toBe(true);
    }
    expect(store.getCard(boardId, cardId)).toEqual(before);
  });

  it.each(['running', 'archived'])('refuses writes to a %s card', async (state) => {
    const { store, call, cardId } = await withCard();
    if (state === 'running') store.startCardRun(boardId, cardId, createdAt);
    else store.archiveCard(boardId, cardId, createdAt);
    expect((await call('move_card', { cardId, column: 'review' }))?.isError).toBe(true);
    expect((await call('link_pr', { cardId, pr: '#586' }))?.isError).toBe(true);
    expect((await call('tag_card', { cardId, tags: ['ready'] }))?.isError).toBe(true);
    expect(store.getCard(boardId, cardId)?.pullRequests).toEqual([]);
    expect(store.getCard(boardId, cardId)?.tags).toEqual([]);
  });

  it('keeps a temporary sketch grant limited and rejects calls after the turn ends', async () => {
    const { store, mcp, cardId } = await withCard();
    const attached = mcp.attach(builder);
    const request = {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'get_card', arguments: { boardId, cardId } },
    };
    const read = () => mcp.answer(builder, request, attached.turn);
    await expect(read()).resolves.toMatchObject({ result: { isError: false } });
    store.updateBot(builder, { capabilities: [] });
    const sketch = mcp.attach(builder);
    const listed = await rpc(mcp, 'tools/list');
    expect(listed.result?.tools?.map((t) => t.name)).toEqual(['list_boards', 'add_cards']);
    await expect(read()).resolves.toMatchObject({ result: { isError: true } });
    store.updateBot(builder, { capabilities: ['board'] });
    await expect(mcp.answer(builder, request, sketch.turn)).resolves.toMatchObject({
      result: { isError: true },
    });
    await expect(mcp.answer(builder, request)).resolves.toMatchObject({
      result: { isError: true },
    });
    sketch.leave();
    attached.leave();
    await expect(read()).resolves.toMatchObject({ result: { isError: true } });
  });
});

describe('fauve-board', () => {
  it('lists its tools and the boards', async () => {
    const { mcp } = await start();
    const tools = await rpc(mcp, 'tools/list');
    expect(tools.result?.tools?.map((tool) => tool.name)).toEqual([
      'list_boards',
      'add_cards',
      'list_cards',
      'get_card',
      'check_card_prs',
      'move_card',
      'tag_card',
      'link_pr',
      'link_work_item',
    ]);

    const listed = await rpc(mcp, 'tools/call', { name: 'list_boards', arguments: {} });
    expect(listed.result?.content[0]?.text).toContain(`Shop (id ${boardId})`);
  });

  it('adds the cards a golem asks for, with their golem and priority', async () => {
    const { store, mcp } = await start();
    const answer = await rpc(mcp, 'tools/call', {
      name: 'add_cards',
      arguments: {
        boardId,
        cards: [
          {
            title: 'Ask the supplier',
            description: 'Ring the supplier about the missing rails',
            priority: 'high',
            column: 'todo',
            golem: 'Tester',
          },
          { title: 'Write the minutes' },
        ],
      },
    });
    expect(answer.result?.isError).toBe(false);
    expect(answer.result?.content[0]?.text).toContain('2 cards added');
    const cards = store.getBoard(boardId)?.cards ?? [];
    expect(cards.map((card) => [card.title, card.column, card.golemId, card.priority])).toEqual([
      ['Ask the supplier', 'todo', tester, 'high'],
      ['Write the minutes', 'backlog', null, 'normal'],
    ]);
  });

  it("gives a card that names no golem, or one it cannot find, the board's default", async () => {
    const { store, mcp } = await start();
    store.updateBoard(boardId, { defaultGolemId: builder }, createdAt);
    const answer = await rpc(mcp, 'tools/call', {
      name: 'add_cards',
      arguments: {
        boardId,
        cards: [
          { title: 'Plain' },
          { title: 'Picked', golem: 'Tester' },
          { title: 'Unknown', golem: 'Nobody' },
        ],
      },
    });
    expect(answer.result?.isError).toBe(false);
    const cards = store.getBoard(boardId)?.cards ?? [];
    expect(cards.map((card) => [card.title, card.golemId])).toEqual([
      ['Plain', builder],
      ['Picked', tester],
      ['Unknown', builder],
    ]);
    const text = answer.result?.content[0]?.text ?? '';
    expect(text).toContain(
      `Note: "Unknown": no agent is named "Nobody", so it went to the board's default agent`,
    );
    expect(text).not.toContain('"Picked":');
  });

  it("says a card naming a golem shared with a member went to the board's default", async () => {
    const { store, mcp } = await start();
    store.updateBoard(boardId, { defaultGolemId: builder }, createdAt);
    store.createMember({ id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', name: 'Ana', createdAt });
    store.updateMember('aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', { golemIds: [tester] });
    const answer = await rpc(mcp, 'tools/call', {
      name: 'add_cards',
      arguments: { boardId, cards: [{ title: 'Sealed', golem: 'Tester' }] },
    });
    expect(answer.result?.isError).toBe(false);
    expect(store.getBoard(boardId)?.cards.map((card) => card.golemId)).toEqual([builder]);
    expect(answer.result?.content[0]?.text).toContain(
      `Note: "Sealed": Tester is shared with a member, so it went to the board's default agent`,
    );
  });

  it('refuses a board that does not exist and a call past the cap', async () => {
    const { store, mcp } = await start();
    const missing = await rpc(mcp, 'tools/call', {
      name: 'add_cards',
      arguments: { boardId: 'nope', cards: [{ title: 'X' }] },
    });
    expect(missing.result?.isError).toBe(true);

    const tooMany = await rpc(mcp, 'tools/call', {
      name: 'add_cards',
      arguments: {
        boardId,
        cards: Array.from({ length: boardCardsPerCallMax + 1 }, (_, index) => ({
          title: `Card ${index}`,
        })),
      },
    });
    expect(tooMany.result?.isError).toBe(true);
    expect(store.getBoard(boardId)?.cards).toEqual([]);
  });

  it('names a card the store refuses and adds the rest', async () => {
    const { store, mcp } = await start();
    store.createCard(
      boardId,
      {
        id: '33333333-4444-4555-8666-777777777777',
        title: 'Existing',
        description: '',
        column: 'todo',
        priority: 'normal',
        golemId: null,
        dependsOn: [],
      },
      createdAt,
    );
    const answer = await rpc(mcp, 'tools/call', {
      name: 'add_cards',
      arguments: { boardId, cards: [{ title: '' }, { title: 'Real' }] },
    });
    expect(answer.result?.content[0]?.text).toContain('1 card added');
    expect(answer.result?.content[0]?.text).toContain('one card had no title');
    expect(
      store
        .getBoard(boardId)
        ?.cards.map((card) => card.title)
        .sort(),
    ).toEqual(['Existing', 'Real']);
  });
});

it('links work items on new and existing cards without touching PRs', async () => {
  const { call, cardId, store } = await withCard();
  const workItemUrl = 'https://tracker.example/42';
  await call('add_cards', { cards: [{ title: 'Feature', workItemUrl }] });
  expect(store.getBoard(boardId)?.cards.find((c) => c.title === 'Feature')?.workItemUrl).toBe(
    workItemUrl,
  );
  expect((await call('link_work_item', { cardId, workItemUrl }))?.isError).toBe(false);
  expect((await call('link_work_item', { cardId, workItemUrl: 'file:///tmp' }))?.isError).toBe(
    true,
  );
  expect(store.getCard(boardId, cardId)).toMatchObject({ workItemUrl, pullRequests: [] });
  expect(
    (await call('add_cards', { cards: [{ title: 'Bad', workItemUrl: 'file:///tmp' }] }))?.isError,
  ).toBe(true);
});
