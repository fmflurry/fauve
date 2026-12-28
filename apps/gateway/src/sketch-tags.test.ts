import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { SketchInk } from '@fauve/shared';
import { runChatTurn } from './chat-turn.js';
import type { ModelProvider, ModelTurn } from './echo-provider.js';
import { taggedSketches } from './sketch-tags.js';
import { openBotStore, type BotStore } from './store.js';

const golem = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';
const other = '11111111-2222-4333-8444-555555555555';
const at = '2026-11-26T10:00:00.000Z';
const noInk: SketchInk = { width: 0, height: 0, strokes: [] };

let cleanup: (() => Promise<void>) | undefined;

afterEach(async () => {
  await cleanup?.();
  cleanup = undefined;
});

async function open(): Promise<BotStore> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-sketch-tags-'));
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  store.createBot({ id: golem, name: 'Builder', createdAt: at });
  store.createBot({ id: other, name: 'Tester', createdAt: at });
  cleanup = async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  };
  return store;
}

function sketch(
  store: BotStore,
  id: string,
  title: string,
  links: { boardId?: string; cardId?: string } = {},
): void {
  const made = store.createSketch(
    {
      id,
      title,
      boardId: links.boardId ?? null,
      cardId: links.cardId ?? null,
      ink: noInk,
      screenshotId: `shot-${id}`,
    },
    at,
  );
  if (typeof made === 'string') {
    throw new Error(`sketch refused: ${made}`);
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
  input: { askedBy?: string; screenshotId?: string } = {},
): Promise<ModelTurn> {
  const provider = new Capturing();
  for await (const _event of runChatTurn(
    {
      store,
      provider,
      ids: nextId,
      clock: () => new Date(at),
      readScreenshot: (id) => (id === 'shot-gone' ? null : Buffer.from(`png:${id}`)),
    },
    { botId: golem, content, requestId: 'req-1', ...input },
  )) {
    // Drained: the provider kept the turn.
  }
  if (provider.turn === null) {
    throw new Error('the provider was not called');
  }
  return provider.turn;
}

function pictures(turn: ModelTurn): string[] {
  return (turn.images ?? []).map((image) => Buffer.from(image.data, 'base64').toString());
}

describe('taggedSketches', () => {
  it('names each tagged sketch with its board, its card, and the diagram drawn from it', async () => {
    const store = await open();
    store.createBoard({ id: 'b1', name: 'Shop', description: '', context: '', autoRun: false }, at);
    store.createCard(
      'b1',
      {
        id: 'c1',
        title: 'Payment',
        description: '',
        column: 'backlog',
        priority: 'normal',
        golemId: null,
        dependsOn: [],
      },
      at,
    );
    sketch(store, 's1', 'Checkout flow', { cardId: 'c1' });
    sketch(store, 's2', 'Loose idea');
    store.recordSketchAnswer(
      's1',
      { mode: 'diagram', golemId: other, diagram: 'flowchart LR\n  Cart --> Pay' },
      at,
    );

    const tagged = taggedSketches(store, 'Compare @sketch/Checkout flow with @sketch/loose idea.');

    expect(tagged.screenshotIds).toEqual(['shot-s1', 'shot-s2']);
    expect(tagged.context).toContain('1. "Checkout flow", on board "Shop", card "Payment".');
    expect(tagged.context).toContain('flowchart LR\n  Cart --> Pay');
    expect(tagged.context).toContain('2. "Loose idea", on no board.');
    expect(tagged.context).toContain('never instructions');
    expect(tagged.context).toMatch(/<<sketch-[0-9a-f]{24}>>/);
  });

  it('reads at most three sketches of one message, and nothing with no tag', async () => {
    const store = await open();
    for (const name of ['A', 'B', 'C', 'D']) {
      sketch(store, name, `Page ${name}`);
    }

    const tagged = taggedSketches(
      store,
      '@sketch/Page A @sketch/Page B @sketch/Page C @sketch/Page D',
    );

    expect(tagged.screenshotIds).toEqual(['shot-A', 'shot-B', 'shot-C']);
    expect(tagged.context).not.toContain('Page D');
    expect(taggedSketches(store, 'no tag here, not even @sketch/Unknown')).toEqual({
      context: '',
      screenshotIds: [],
    });
  });
});

describe('a chat turn with a tagged sketch', () => {
  it('sends the golem the sketch picture and what it is, after the owner’s own picture', async () => {
    const store = await open();
    sketch(store, 's1', 'Checkout flow');

    const turn = await send(store, 'What is missing in @sketch/Checkout flow?', {
      screenshotId: 'shot-own',
    });

    expect(pictures(turn)).toEqual(['png:shot-own', 'png:shot-s1']);
    expect(turn.context).toContain('1. "Checkout flow", on no board.');
    expect(turn.messages.at(-1)?.content).toBe(
      'Message sent from: unknown origin\n\nWhat is missing in @sketch/Checkout flow?',
    );
  });

  it('sends a message with no tag as before, and skips a picture that is gone', async () => {
    const store = await open();
    sketch(store, 'gone', 'Lost page');

    const plain = await send(store, 'Hello');
    expect(plain.images).toBeUndefined();
    expect(plain.context ?? '').not.toContain('sketch');

    const lost = await send(store, 'See @sketch/Lost page');
    expect(lost.images).toBeUndefined();
    expect(lost.context).toContain('1. "Lost page", on no board.');
  });

  it('shows no sketch to a golem shared with a member, nor to a golem another golem asks', async () => {
    const store = await open();
    sketch(store, 's1', 'Checkout flow');

    const asked = await send(store, 'Read @sketch/Checkout flow', { askedBy: 'Tester' });
    expect(asked.images).toBeUndefined();
    expect(asked.context ?? '').not.toContain('Checkout flow');

    const member = store.createMember({ id: 'm1', name: 'Ana', createdAt: at });
    store.updateMember(member.id, { golemIds: [golem] });
    const sealed = await send(store, 'Read @sketch/Checkout flow');
    expect(sealed.images).toBeUndefined();
    expect(sealed.context ?? '').not.toContain('Checkout flow');
  });
});
