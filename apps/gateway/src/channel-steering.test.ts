import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ChannelRouting, MessageAttachment } from '@fauve/shared';
import { createBotsMcp, type BotsMcp } from './bots-mcp.js';
import {
  channelRunning,
  deliverOwnerMessage,
  namesGolem,
  runBearerTurn,
  stopChannelTurn,
  submitChannelSpeech,
} from './channel-run.js';
import type { NewChannelMessage } from './channel-store.js';
import type { ChatTurnDeps } from './chat-turn.js';
import type { ModelProvider, ModelTurn } from './echo-provider.js';
import { openBotStore, type BotStore } from './store.js';

const at = '2026-12-03T10:00:00.000Z';
const alice = 'aaaaaaaa-0000-4000-8000-000000000001';
const bob = 'aaaaaaaa-0000-4000-8000-000000000002';

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

type Gate = { readonly opened: Promise<void>; open(): void };

function gate(): Gate {
  let open = (): void => undefined;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { opened, open };
}

type Agent = {
  readonly steers: boolean | null;
  readonly holds: Gate[];
  readonly waitForSteer?: () => Promise<void>;
  readonly before?: (
    call: (name: string, args: Record<string, unknown>) => Promise<string>,
  ) => Promise<void>;
};

type Seen = {
  readonly prompts: { botId: string; content: string }[];
  readonly steered: { botId: string; text: string }[];
  live: number;
  maxLive: number;
};

function provider(botsMcp: BotsMcp, agents: Record<string, Agent>, seen: Seen): ModelProvider {
  return {
    id: 'acp',
    async *complete(turn: ModelTurn) {
      const botId = turn.botId ?? '';
      const agent = agents[botId];
      const last = turn.messages.at(-1);
      seen.prompts.push({ botId, content: typeof last?.content === 'string' ? last.content : '' });
      if (botId === alice) {
        seen.live += 1;
        seen.maxLive = Math.max(seen.maxLive, seen.live);
      }
      try {
        if (agent?.steers !== null && agent !== undefined && turn.steering !== undefined) {
          turn.steering.send = async (text) => {
            await agent.waitForSteer?.();
            if (agent.steers === true) {
              seen.steered.push({ botId, text });
            }
            return agent.steers === true;
          };
        }
        const route = turn.botsMcp?.url.split('/').at(-1);
        await agent?.before?.(async (name, args) => {
          const answer = (await botsMcp.answer(
            botId,
            {
              jsonrpc: '2.0',
              id: 1,
              method: 'tools/call',
              params: { name, arguments: args },
            },
            route,
          )) as { result: { content: { text: string }[] } };
          return answer.result.content[0]?.text ?? '';
        });
        const hold = agent?.holds.shift();
        if (hold !== undefined) {
          await Promise.race([
            hold.opened,
            new Promise<void>((_resolve, reject) => {
              turn.signal?.addEventListener('abort', () => reject(new Error('aborted')), {
                once: true,
              });
            }),
          ]);
        }
        yield `answer of ${botId === alice ? 'Alice' : 'Bob'}`;
      } finally {
        if (botId === alice) {
          seen.live -= 1;
        }
      }
    },
  };
}

async function setup(agents: Record<string, Agent>) {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-channel-steering-'));
  dirs.push(dir);
  const store: BotStore = openBotStore(path.join(dir, 'fauve.sqlite'));
  store.createBot({ id: alice, name: 'Alice', createdAt: at });
  store.createBot({ id: bob, name: 'Bob', createdAt: at });
  const botsMcp = createBotsMcp('http://127.0.0.1:0');
  const seen: Seen = { prompts: [], steered: [], live: 0, maxLive: 0 };
  const deps: ChatTurnDeps = {
    store,
    provider: provider(botsMcp, agents, seen),
    ids: () => crypto.randomUUID(),
    clock: () => new Date(at),
    botsMcp,
    steerable: () => {
      throw new Error('a channel turn was offered to the chat steer route');
    },
  };
  const channelId = crypto.randomUUID();
  store.createChannel(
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
  return { store, deps, seen, channelId };
}

function owner(text: string, extra: Partial<NewChannelMessage> = {}): NewChannelMessage {
  return {
    id: crypto.randomUUID(),
    authorKind: 'owner',
    botId: null,
    authorName: 'Owner',
    role: 'owner',
    text,
    status: 'done',
    ...extra,
  };
}

function startRun(store: BotStore, deps: ChatTurnDeps, channelId: string, text: string) {
  const first = owner(text);
  const rowId = crypto.randomUUID();
  const opened = store.openChannelTurn(channelId, first, rowId, at);
  expect(typeof opened).toBe('object');
  return { rowId, done: runBearerTurn(deps, channelId, rowId, first.id) };
}

function post(
  store: BotStore,
  deps: ChatTurnDeps,
  channelId: string,
  text: string,
  files: readonly MessageAttachment[] = [],
  routing?: ChannelRouting,
): string {
  const stored = store.postOwnerMessage(channelId, owner(text), at);
  if (typeof stored === 'string') {
    throw new Error(stored);
  }
  expect(stored.delivery).toBe('queued');
  expect(deliverOwnerMessage(deps, channelId, stored.id, files, routing)).toBe(true);
  return stored.id;
}

async function settle(): Promise<void> {
  for (let index = 0; index < 20; index += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

function message(store: BotStore, channelId: string, id: string) {
  return store.getChannel(channelId)?.messages.find((entry) => entry.id === id);
}

describe('an owner message during a channel turn', () => {
  it('is steered into the bearer turn when its agent takes one, and starts no other turn', async () => {
    const hold = gate();
    const { store, deps, seen, channelId } = await setup({
      [alice]: { steers: true, holds: [hold] },
    });
    const { rowId, done } = startRun(store, deps, channelId, 'Ship it');
    await settle();
    expect(channelRunning(channelId)).toBe(true);
    const id = post(store, deps, channelId, 'Use the v2 notes');
    await settle();
    expect(message(store, channelId, id)).toMatchObject({
      text: 'Use the v2 notes',
      delivery: 'steered',
      deliveredTo: alice,
    });
    expect(seen.steered).toHaveLength(1);
    expect(seen.steered[0]?.text).toContain('Use the v2 notes');
    expect(seen.steered[0]?.text).toContain('This message came in while you were working');
    expect(message(store, channelId, rowId)?.status).toBe('running');
    hold.open();
    await done;
    expect(channelRunning(channelId)).toBe(false);
    expect(seen.prompts.filter((prompt) => prompt.botId === alice)).toHaveLength(1);
    const thread = store.getChannel(channelId)?.messages ?? [];
    expect(thread.map((entry) => entry.role)).toEqual(['owner', 'owner', 'bearer']);
    expect(thread.at(-1)).toMatchObject({ status: 'done', text: 'answer of Alice' });
  });

  it('keeps a spoken correction after an earlier typed message when steering declines', async () => {
    const hold = gate();
    const steering = gate();
    const decline = gate();
    const { store, deps, seen, channelId } = await setup({
      [alice]: {
        steers: false,
        holds: [hold],
        waitForSteer: () => {
          steering.open();
          return decline.opened;
        },
      },
    });
    const { done } = startRun(store, deps, channelId, 'Find trains');
    await settle();
    post(store, deps, channelId, 'For Thursday');
    await steering.opened;
    const reports: string[] = [];
    const accepted = submitChannelSpeech(
      deps,
      channelId,
      owner('Actually Friday', { spoken: true }),
      (_, answer) => reports.push(answer ?? ''),
    );
    decline.open();
    hold.open();
    await done;
    expect(accepted).toBe(true);
    expect(seen.prompts[1]?.content).toMatch(/For Thursday[\s\S]*Actually Friday/);
    expect(reports).toEqual(['answer of Alice']);
    store.close();
  });

  it('is queued when the agent takes no steering, and the queue starts one follow-up turn', async () => {
    const hold = gate();
    const { store, deps, seen, channelId } = await setup({
      [alice]: { steers: null, holds: [hold] },
    });
    const { done } = startRun(store, deps, channelId, 'Ship it');
    await settle();
    const first = post(store, deps, channelId, 'First: check the changelog');
    const second = post(store, deps, channelId, 'Second: then tag the release');
    await settle();
    expect(message(store, channelId, first)?.delivery).toBe('queued');
    expect(message(store, channelId, second)?.delivery).toBe('queued');
    expect(seen.prompts.filter((prompt) => prompt.botId === alice)).toHaveLength(1);
    hold.open();
    await done;
    const turns = seen.prompts.filter((prompt) => prompt.botId === alice);
    expect(turns).toHaveLength(2);
    const followUp = turns[1]?.content ?? '';
    expect(followUp).toContain('The owner wrote 2 messages while your last turn ran');
    expect(followUp.indexOf('First: check the changelog')).toBeLessThan(
      followUp.indexOf('Second: then tag the release'),
    );
    expect(seen.maxLive).toBe(1);
    const thread = store.getChannel(channelId)?.messages ?? [];
    expect(thread.map((entry) => entry.role)).toEqual([
      'owner',
      'bearer',
      'owner',
      'owner',
      'bearer',
    ]);
    expect(thread.every((entry) => entry.status !== 'running')).toBe(true);
    expect(message(store, channelId, first)?.delivery).toBeUndefined();
    expect(message(store, channelId, second)?.delivery).toBeUndefined();
    expect(channelRunning(channelId)).toBe(false);
  });

  it('is queued when the agent refuses the message, and is answered in the next turn', async () => {
    const hold = gate();
    const { store, deps, seen, channelId } = await setup({
      [alice]: { steers: false, holds: [hold] },
    });
    const { done } = startRun(store, deps, channelId, 'Ship it');
    await settle();
    const id = post(store, deps, channelId, 'Wait for QA');
    await settle();
    expect(message(store, channelId, id)?.delivery).toBe('queued');
    hold.open();
    await done;
    const turns = seen.prompts.filter((prompt) => prompt.botId === alice);
    expect(turns).toHaveLength(2);
    expect(turns[1]?.content).toContain(
      "The owner's newest message, which you answer now:\nWait for QA",
    );
  });

  it('keeps the order: a message behind a queued one is queued too, never steered past it', async () => {
    const hold = gate();
    const { store, deps, seen, channelId } = await setup({
      [alice]: { steers: true, holds: [hold] },
    });
    const { done } = startRun(store, deps, channelId, 'Ship it');
    await settle();
    const file: MessageAttachment = {
      id: crypto.randomUUID(),
      token: 'a'.repeat(32),
      name: 'notes.txt',
      kind: 'file',
      size: 3,
    };
    const first = post(store, deps, channelId, 'See the file', [file]);
    const second = post(store, deps, channelId, 'And reply soon');
    await settle();
    expect(message(store, channelId, first)?.delivery).toBe('queued');
    expect(message(store, channelId, second)?.delivery).toBe('queued');
    expect(seen.steered).toHaveLength(0);
    hold.open();
    await done;
    const followUp = seen.prompts.filter((prompt) => prompt.botId === alice)[1]?.content ?? '';
    expect(followUp.indexOf('See the file')).toBeLessThan(followUp.indexOf('And reply soon'));
  });

  it('defers just the requested message, even when a delegation starts after it', async () => {
    const hold = gate();
    let delegated = false;
    const { store, deps, seen, channelId } = await setup({
      [alice]: {
        steers: true,
        holds: [],
        before: async (call) => {
          if (delegated) return;
          delegated = true;
          await hold.opened;
          await call('delegate_channel', { bot: 'Bob', message: 'Check the notes' });
        },
      },
      [bob]: { steers: true, holds: [] },
    });
    const { done } = startRun(store, deps, channelId, 'Start');
    await settle();
    const id = post(store, deps, channelId, 'Next topic', [], 'queue');
    const correction = post(store, deps, channelId, 'One more detail');
    await settle();
    expect(message(store, channelId, id)?.delivery).toBe('queued');
    expect(message(store, channelId, correction)?.delivery).toBe('steered');
    expect(seen.steered).toHaveLength(1);
    hold.open();
    await done;
    expect(seen.prompts.map((prompt) => prompt.botId)).toEqual([alice, bob, alice]);
    expect(seen.prompts[1]?.content).not.toContain('Next topic');
    expect(seen.prompts[2]?.content).toContain('Next topic');
    expect(message(store, channelId, id)?.delivery).toBeUndefined();
  });

  it('keeps a declined target in the next prompt instead of steering the bearer', async () => {
    const hold = gate();
    let delegated = false;
    const { store, deps, seen, channelId } = await setup({
      [alice]: {
        steers: true,
        holds: [],
        before: async (call) => {
          if (delegated) return;
          delegated = true;
          await call('delegate_channel', { bot: 'Bob', message: 'Check the notes' });
        },
      },
      [bob]: { steers: false, holds: [hold] },
    });
    const { done } = startRun(store, deps, channelId, 'Start');
    await settle();
    const id = post(store, deps, channelId, 'Switch to v2', [], { steerTo: bob });
    await settle();
    expect(seen.steered).toEqual([]);
    expect(message(store, channelId, id)?.delivery).toBe('queued');
    hold.open();
    await done;
    expect(seen.prompts.at(-1)?.content).toContain('@Bob Switch to v2');
    expect(message(store, channelId, id)?.text).toBe('Switch to v2');
  });

  it.each(['removed', 'shared'])(
    'stops steering a %s delegate while it finishes',
    async (change) => {
      const hold = gate();
      const { store, deps, seen, channelId } = await setup({
        [alice]: {
          steers: true,
          holds: [],
          before: async (call) => {
            await call('delegate_channel', { bot: 'Bob', message: 'Check the notes' });
          },
        },
        [bob]: { steers: true, holds: [hold] },
      });
      const { done } = startRun(store, deps, channelId, 'Ship it');
      await settle();
      if (change === 'removed') {
        store.editChannel(channelId, { participants: [] }, crypto.randomUUID(), at);
      } else {
        const member = store.createMember({ id: 'mem', name: 'Ana', createdAt: at });
        store.updateMember(member.id, { golemIds: [bob] });
      }
      const automatic = post(store, deps, channelId, '@Bob check this');
      const pending = post(store, deps, channelId, 'Private correction', [], { steerTo: bob });
      await settle();
      expect(message(store, channelId, automatic)?.deliveredTo).toBe(alice);
      expect(message(store, channelId, pending)?.delivery).toBe('queued');
      expect(seen.steered.map((entry) => entry.botId)).toEqual([alice]);
      hold.open();
      await done;
    },
  );

  it('goes to the running delegate it names', async () => {
    const bobHold = gate();
    const { store, deps, seen, channelId } = await setup({
      [alice]: {
        steers: true,
        holds: [],
        before: async (call) => {
          await call('delegate_channel', { bot: 'Bob', message: 'Check the notes' });
        },
      },
      [bob]: { steers: true, holds: [bobHold] },
    });
    const { done } = startRun(store, deps, channelId, 'Ship it');
    await settle();
    const delegateRow = store
      .getChannel(channelId)
      ?.messages.find((entry) => entry.role === 'delegate');
    expect(delegateRow?.status).toBe('running');
    const toBob = post(store, deps, channelId, '@Bob use the v2 notes');
    const toAlice = post(store, deps, channelId, 'And keep it short');
    await settle();
    expect(message(store, channelId, toBob)).toMatchObject({
      delivery: 'steered',
      deliveredTo: bob,
    });
    expect(message(store, channelId, toAlice)).toMatchObject({
      delivery: 'steered',
      deliveredTo: alice,
    });
    const explicit = post(store, deps, channelId, 'Use another file', [], { steerTo: bob });
    const override = post(store, deps, channelId, 'Review Bob’s work', [], { steerTo: alice });
    await settle();
    expect(message(store, channelId, explicit)?.deliveredTo).toBe(bob);
    expect(message(store, channelId, override)?.deliveredTo).toBe(alice);
    expect(seen.steered.map((entry) => entry.botId)).toEqual([bob, alice, bob, alice]);
    bobHold.open();
    await done;
    expect(seen.prompts.filter((prompt) => prompt.botId === alice)).toHaveLength(1);
  });

  it('is never followed by a turn once the owner stopped the run', async () => {
    const hold = gate();
    const { store, deps, seen, channelId } = await setup({
      [alice]: { steers: null, holds: [hold] },
    });
    const { done } = startRun(store, deps, channelId, 'Ship it');
    await settle();
    const id = post(store, deps, channelId, 'Also this');
    await settle();
    expect(stopChannelTurn(channelId)).toBe(true);
    store.stopChannel(channelId, at);
    await done;
    expect(seen.prompts.filter((prompt) => prompt.botId === alice)).toHaveLength(1);
    expect(message(store, channelId, id)?.text).toBe('Also this');
    expect(message(store, channelId, id)?.delivery).toBeUndefined();
    expect(channelRunning(channelId)).toBe(false);
  });

  it('is cleared of a queue the gateway lost when it restarts', async () => {
    const { store, channelId } = await setup({});
    const stored = store.postOwnerMessage(channelId, owner('Lost queue'), at);
    expect(typeof stored).toBe('object');
    store.failInterruptedChannelTurns(at);
    expect(store.getChannel(channelId)?.messages.at(-1)?.delivery).toBeUndefined();
  });
});

describe('naming a golem', () => {
  it('matches @Name or the name as a word, in any case', () => {
    expect(namesGolem('@bob use v2', 'Bob')).toBe(true);
    expect(namesGolem('Bob, use v2', 'Bob')).toBe(true);
    expect(namesGolem('thanks bob.', 'Bob')).toBe(true);
    expect(namesGolem('Bobby will do it', 'Bob')).toBe(false);
    expect(namesGolem('ask Golem (beta) now', 'Golem (beta)')).toBe(true);
    expect(namesGolem('anything', '')).toBe(false);
  });
});
