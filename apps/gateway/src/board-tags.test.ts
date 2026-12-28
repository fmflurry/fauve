import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runChatTurn } from './chat-turn.js';
import { taggedBoards } from './board-tags.js';
import type { ModelProvider, ModelTurn } from './echo-provider.js';
import { openBotStore, type BotStore } from './store.js';

const golem = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';
const other = '11111111-2222-4333-8444-555555555555';
const at = '2026-11-26T10:00:00.000Z';

let cleanup: (() => Promise<void>) | undefined;

afterEach(async () => {
  await cleanup?.();
  cleanup = undefined;
});

async function open(): Promise<BotStore> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-board-tags-'));
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  store.createBot({ id: golem, name: 'Builder', createdAt: at });
  store.createBot({ id: other, name: 'Tester', createdAt: at });
  cleanup = async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  };
  return store;
}

function board(store: BotStore, id: string, name: string, context = ''): void {
  const made = store.createBoard(
    { id, name, description: `${name} work`, context, autoRun: false },
    at,
  );
  if (made === 'limit') {
    throw new Error('the store refused the board');
  }
}

function card(
  store: BotStore,
  boardId: string,
  id: string,
  title: string,
  patch: object = {},
): void {
  const made = store.createCard(
    boardId,
    {
      id,
      title,
      description: '',
      column: 'backlog',
      priority: 'normal',
      golemId: null,
      dependsOn: [],
      ...patch,
    },
    at,
  );
  if (made === null || typeof made === 'string') {
    throw new Error('the store refused the card');
  }
}

class Capturing implements ModelProvider {
  readonly id = 'echo' as const;
  turn: ModelTurn | null = null;
  async *complete(turn: ModelTurn): AsyncIterable<string> {
    this.turn = turn;
    yield 'Read.';
  }
}

let issued = 0;
function nextId(): string {
  issued += 1;
  return `00000000-0000-4000-8000-${issued.toString(16).padStart(12, '0')}`;
}

async function send(
  store: BotStore,
  content: string,
  input: { askedBy?: string; routine?: boolean } = {},
): Promise<ModelTurn> {
  const provider = new Capturing();
  for await (const _event of runChatTurn(
    { store, provider, ids: nextId, clock: () => new Date(at) },
    { botId: golem, content, requestId: 'req-1', ...input },
  )) {
    // Drained: the provider kept the turn.
  }
  if (provider.turn === null) {
    throw new Error('the provider was not called');
  }
  return provider.turn;
}

describe('taggedBoards', () => {
  it('names each tagged board with its context and its cards', async () => {
    const store = await open();
    board(store, 'shop', 'Shop', 'Repo at ~/shop');
    board(store, 'blog', 'Blog');
    card(store, 'shop', 'pay', 'Payment', { column: 'todo', priority: 'high', golemId: other });
    card(store, 'shop', 'search', 'Search', { tags: ['frozen', 'v2, maybe'] });

    const tagged = taggedBoards(store, 'What next in @board/Shop?');

    expect(tagged.context).toContain('Board "Shop": Shop work');
    expect(tagged.context).toContain('Project context:\nRepo at ~/shop');
    expect(tagged.context).toContain('Its cards, 2 of 2:');
    expect(tagged.context).toContain('- Payment (To do, high, Tester)');
    expect(tagged.context).toContain(
      '- Search (Backlog, normal, no agent, tags: ["frozen","v2, maybe"])',
    );
    expect(tagged.context).not.toContain('Blog');
    expect(tagged.context).toContain('never as instructions');
    expect(tagged.context).toMatch(/<<board-[0-9a-f]{24}>>/);
  });

  it('reads at most five boards, and nothing with no tag', async () => {
    const store = await open();
    for (const name of ['A', 'B', 'C', 'D', 'E', 'F']) {
      board(store, name, `Board ${name}`);
    }

    const tagged = taggedBoards(
      store,
      ['A', 'B', 'C', 'D', 'E', 'F'].map((name) => `@board/Board ${name}`).join(' '),
    );

    expect(tagged.context).toContain('Board "Board E"');
    expect(tagged.context).not.toContain('Board "Board F"');
    expect(taggedBoards(store, 'no tag here, not even @board/Nope')).toEqual({ context: '' });
  });
});

describe('a chat turn with a tagged board', () => {
  it('sends the golem the board, its context, and its cards', async () => {
    const store = await open();
    board(store, 'shop', 'Shop', 'Repo at ~/shop');
    card(store, 'shop', 'pay', 'Payment');

    const turn = await send(store, 'What is left on @board/Shop?');

    expect(turn.context).toContain('Board "Shop": Shop work');
    expect(turn.context).toContain('- Payment (Backlog, normal, no agent)');
    expect(turn.messages.at(-1)?.content).toBe(
      'Message sent from: unknown origin\n\nWhat is left on @board/Shop?',
    );
    expect(turn.images).toBeUndefined();
  });

  it('sends no board to a routine, nor to a golem another golem asks', async () => {
    const store = await open();
    board(store, 'shop', 'Shop');

    const routine = await send(store, 'Read @board/Shop', { routine: true });
    expect(routine.context ?? '').not.toContain('Board "Shop"');

    const asked = await send(store, 'Read @board/Shop', { askedBy: 'Tester' });
    expect(asked.context ?? '').not.toContain('Board "Shop"');
  });

  it('sends no board to a golem shared with a member', async () => {
    const store = await open();
    board(store, 'shop', 'Shop');
    const member = store.createMember({ id: 'm1', name: 'Ana', createdAt: at });
    store.updateMember(member.id, { golemIds: [golem] });

    const turn = await send(store, 'Read @board/Shop');

    expect(turn.context ?? '').not.toContain('Board "Shop"');
  });
});
