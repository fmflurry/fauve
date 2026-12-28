import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ServerEvent } from '@fauve/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { runChatTurn, type ChatTurnDeps, type ChatTurnInput } from './chat-turn.js';
import type { ApprovalWaitResult, DecisionGate } from './decision-gate.js';
import type { ModelProvider } from './echo-provider.js';
import { memoryInstruction } from './model-context.js';
import { openBotStore, type BotStore } from './store.js';

const bot = {
  id: '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6',
  name: 'Nimbus',
  createdAt: '2026-11-23T10:00:00.000Z',
};
const clock = (): Date => new Date('2026-11-23T10:01:00.000Z');
const dirs: string[] = [];
const stores: BotStore[] = [];

afterEach(async () => {
  stores.splice(0).forEach((store) => store.close());
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const approving: DecisionGate = {
  wait: () => Promise.resolve<ApprovalWaitResult>('approve_once'),
  settle: () => false,
  expireDue: () => [],
};

async function freshStore(): Promise<BotStore> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-memory-'));
  dirs.push(dir);
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  store.createBot(bot);
  stores.push(store);
  return store;
}

const replying = (reply: string): ModelProvider => ({
  id: 'echo',
  async *complete() {
    yield reply;
  },
});

async function say(
  store: BotStore,
  reply: string,
  input: Partial<ChatTurnInput> = {},
  extra: Partial<ChatTurnDeps> = {},
): Promise<{ content: string | null; cards: string[] }> {
  const deps: ChatTurnDeps = {
    store,
    provider: replying(reply),
    ids: () => crypto.randomUUID(),
    clock,
    gate: approving,
    ...extra,
  };
  const events: ServerEvent[] = [];
  for await (const event of runChatTurn(deps, {
    botId: bot.id,
    content: 'my wife is Sophie',
    requestId: crypto.randomUUID(),
    ...input,
  })) {
    events.push(event);
  }
  const last = events.at(-1);
  return {
    content: last?.type === 'chat.done' ? last.assistantMessage.content : null,
    cards: events.flatMap((event) =>
      event.type === 'approval.required' ? [event.approval.argsSummary] : [],
    ),
  };
}

describe('memory notes', () => {
  it('saves a new fact from a turn the owner started', async () => {
    const store = await freshStore();
    const { content, cards } = await say(
      store,
      "Noted.\nREMEMBER SHARED: The owner's wife is Sophie.",
    );
    expect(cards).toEqual(["memory_note:\n[all agents] The owner's wife is Sophie."]);
    expect(content).toBe('Noted.\n\nSaved memory.');
    expect(store.readSharedMemory().text).toBe("The owner's wife is Sophie.");
  });

  it.each([
    ['before', 'Noted.\nREMEMBER SHARED: The owner likes tea.\nATTACH: {"path":"shot.png"}'],
    ['after', 'Noted.\nATTACH: {"path":"shot.png"}\nREMEMBER SHARED: The owner likes tea.'],
  ])('saves and hides a note that sits %s trailing ATTACH lines', async (_where, reply) => {
    const store = await freshStore();
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-memory-attach-'));
    dirs.push(dir);
    const workspace = path.join(dir, 'workspace');
    await mkdir(path.join(workspace, bot.id), { recursive: true });
    await writeFile(
      path.join(workspace, bot.id, 'shot.png'),
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]),
    );
    const { content, cards } = await say(
      store,
      reply,
      {},
      {
        workspaceRoot: workspace,
        sharedRoot: path.join(dir, 'shared'),
        attachmentsRoot: path.join(dir, 'attachments'),
      },
    );
    expect(cards).toEqual(['memory_note:\n[all agents] The owner likes tea.']);
    expect(content).toBe('Noted.\n\nSaved memory.');
    expect(store.readSharedMemory().text).toBe('The owner likes tea.');
    expect(store.listMessages(bot.id)?.at(-1)?.attachments).toHaveLength(1);
  });

  it.each([
    ['a routine run', { routine: true }],
    ['a turn a routine started down its chain', { fromRoutine: true }],
  ])('saves nothing from %s, and drops the line', async (_label, input) => {
    const store = await freshStore();
    const { content, cards } = await say(
      store,
      'CI failed on master.\nREMEMBER: The version workflow failed on master at 22:00.',
      input,
    );
    expect(content).toBe('CI failed on master.');
    expect(cards).toEqual([]);
    expect(store.readMemory(bot.id)?.text ?? '').toBe('');
  });

  it('skips a fact memory already holds word for word, with no card and no chat line', async () => {
    const store = await freshStore();
    store.writeSharedMemory('Lives in Lyon.', clock().toISOString());
    store.writeMemory(bot.id, 'Camille reads his mail at 8.', clock().toISOString());
    const { content, cards } = await say(
      store,
      ['Noted.', 'REMEMBER SHARED: lives in lyon', 'REMEMBER: camille reads his mail at 8'].join(
        '\n',
      ),
    );
    expect(content).toBe('Noted.');
    expect(cards).toEqual([]);
    expect(store.readMemory(bot.id)?.text).toBe('Camille reads his mail at 8.');
  });

  it.each([
    ["Camille's wife is named Elise.", "REMEMBER SHARED: Camille's wife is named Nora."],
    [
      'Camille is allergic to peanuts and shellfish.',
      'REMEMBER SHARED: Camille is not allergic to peanuts and shellfish.',
    ],
    ['Camille prefers replies in French.', 'REMEMBER SHARED: Camille prefers replies in English.'],
    [
      "Camille's son Max was born on 18 July 2020.",
      "REMEMBER SHARED: Max, Camille's son, was born 18 July 2020.",
    ],
  ])('brings a fact close to a stored one to the card: %s', async (stored, line) => {
    const store = await freshStore();
    store.writeSharedMemory(stored, clock().toISOString());
    const { content, cards } = await say(store, `Noted.\n${line}`);
    expect(cards).toHaveLength(1);
    expect(content).toBe('Noted.\n\nSaved memory.');
  });

  it('saves only the new facts of a reply, and one of two that repeat each other', async () => {
    const store = await freshStore();
    store.writeSharedMemory('Lives in Lyon.', clock().toISOString());
    const { content, cards } = await say(
      store,
      [
        'Noted.',
        'REMEMBER SHARED: lives in lyon',
        'REMEMBER SHARED: Has a cat named Miso.',
        'REMEMBER: Has a cat named Miso',
      ].join('\n'),
    );
    expect(cards).toEqual(['memory_note:\n[all agents] Has a cat named Miso.']);
    expect(content).toBe('Noted.\n\nSaved memory.');
    expect(store.readSharedMemory().text).toBe('Lives in Lyon.\nHas a cat named Miso.');
    expect(store.readMemory(bot.id)?.text ?? '').toBe('');
  });

  it('moves a fact of its own memory to shared memory, so every golem gets it', async () => {
    const store = await freshStore();
    store.writeMemory(bot.id, 'Lives in Lyon.', clock().toISOString());
    const { cards } = await say(store, 'Noted.\nREMEMBER SHARED: Lives in Lyon.');
    expect(cards).toEqual(['memory_note:\n[all agents] Lives in Lyon.']);
    expect(store.readSharedMemory().text).toBe('Lives in Lyon.');
  });

  it('refuses more than three facts in one reply, whole', async () => {
    const store = await freshStore();
    const lines = ['a', 'b', 'c', 'd'].map((name) => `REMEMBER: Fact ${name} is true.`);
    const { content, cards } = await say(store, ['Noted.', ...lines].join('\n'));
    expect(content).toBe('Noted.\n\nToo many memory notes in one reply; none was saved.');
    expect(cards).toEqual([]);
    expect(store.readMemory(bot.id)?.text ?? '').toBe('');
  });

  it('tells golems what does not belong in memory', () => {
    expect(memoryInstruction).toContain('At most 3');
    expect(memoryInstruction).toContain('Most replies save nothing');
    expect(memoryInstruction).toMatch(/never .*results?/i);
  });
});
