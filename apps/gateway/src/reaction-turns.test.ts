import { randomUUID } from 'node:crypto';
import { withoutOriginLine } from './echo-provider.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import type { ChatMessage } from '@fauve/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BotTurns } from './bot-turns.js';
import { runChatTurn, type ChatTurnDeps } from './chat-turn.js';
import type { ModelChunk, ModelProvider, ModelTurn } from './echo-provider.js';
import {
  ReactionTurns,
  reactionTurnContent,
  reactionTurnInstruction,
  runReactionTurn,
} from './reaction-turns.js';
import { createGatewayServer } from './server.js';
import { openBotStore, type BotStore } from './store.js';

const nimbus = { id: '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6', name: 'Nimbus' };
const createdAt = '2026-11-03T21:00:00.000Z';

class ScriptedProvider implements ModelProvider {
  readonly id = 'claude-code' as const;
  readonly heard: string[] = [];
  constructor(private readonly replies: string[]) {}
  async *complete(turn: ModelTurn): AsyncIterable<ModelChunk> {
    this.heard.push(withoutOriginLine(turn.messages.at(-1)?.content ?? ''));
    yield this.replies.shift() ?? 'NO_REPLY';
  }
}

class ManualClock {
  private next = 0;
  readonly due = new Map<number, () => void>();
  readonly set = (fn: () => void): unknown => {
    this.next += 1;
    this.due.set(this.next, fn);
    return this.next;
  };
  readonly clear = (handle: unknown): void => {
    this.due.delete(handle as number);
  };
  fire(): void {
    const all = [...this.due.values()];
    this.due.clear();
    for (const fn of all) {
      fn();
    }
  }
}

let dir: string;
let store: BotStore;
let minute = 0;

function clock(): Date {
  minute += 1;
  return new Date(Date.UTC(2026, 10, 3, 21, minute));
}

function golemSays(content: string): ChatMessage {
  return store.appendMessage({
    id: randomUUID(),
    botId: nimbus.id,
    role: 'assistant',
    content,
    createdAt: clock().toISOString(),
    sourceDeviceId: null,
    screenshotId: null,
  });
}

function deps(provider: ModelProvider, extra: Partial<ChatTurnDeps> = {}): ChatTurnDeps {
  return { store, provider, ids: randomUUID, clock, ...extra };
}

const contents = (): string[] => (store.listMessages(nimbus.id) ?? []).map((row) => row.content);

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'fauve-reaction-turns-'));
  store = openBotStore(path.join(dir, 'fauve.sqlite'));
  store.createBot({ ...nimbus, createdAt });
  minute = 0;
});

afterEach(async () => {
  store.close();
  await rm(dir, { recursive: true, force: true });
});

describe('runReactionTurn', () => {
  it('leaves no message when the golem replies NO_REPLY', async () => {
    const plan = golemSays('Je peux réserver le train de 8 h.');
    store.setReactions(nimbus.id, plan.id, ['😢']);
    const before = contents();
    const provider = new ScriptedProvider(['Rien à ajouter.\n\nNO_REPLY']);
    expect(await runReactionTurn(deps(provider), nimbus.id)).toBe('quiet');
    expect(contents()).toEqual(before);
    expect(provider.heard).toEqual([
      'The owner reacted 😢 to your message: "Je peux réserver le train de 8 h."\n\n' +
        reactionTurnInstruction,
    ]);
    for await (const _event of runChatTurn(deps(provider), {
      botId: nimbus.id,
      content: 'Salut',
      requestId: randomUUID(),
    })) {
      // Drained.
    }
    expect(provider.heard.at(-1)).toBe('Salut');
  });

  it('keeps a real follow-up and drops its own prompt', async () => {
    const plan = golemSays('Je peux réserver le train de 8 h.');
    store.setReactions(nimbus.id, plan.id, ['👍']);
    const pushed: string[] = [];
    const provider = new ScriptedProvider(['Je réserve le train de 8 h.']);
    expect(
      await runReactionTurn(
        deps(provider, { notify: (push) => void pushed.push(push.body) }),
        nimbus.id,
      ),
    ).toBe('kept');
    expect(contents()).toEqual([
      'Je peux réserver le train de 8 h.',
      'Je réserve le train de 8 h.',
    ]);
    expect(pushed).toEqual(['Je réserve le train de 8 h.']);
  });

  it('runs nothing when the owner turn already told the golem', async () => {
    const plan = golemSays('Plan A.');
    store.setReactions(nimbus.id, plan.id, ['😠']);
    const provider = new ScriptedProvider(['Pardon, que dois-je changer ?', 'Désolé.']);
    for await (const _event of runChatTurn(deps(provider), {
      botId: nimbus.id,
      content: 'Non.',
      requestId: randomUUID(),
    })) {
      // Drained.
    }
    expect(provider.heard).toEqual(['The owner reacted 😠 to your message: "Plan A."\n\nNon.']);
    expect(await runReactionTurn(deps(provider), nimbus.id)).toBe('none');
    expect(provider.heard).toHaveLength(1);
  });

  it('tells a removed reaction too', async () => {
    const plan = golemSays('Plan A.');
    store.setReactions(nimbus.id, plan.id, ['👍']);
    const provider = new ScriptedProvider(['NO_REPLY', 'NO_REPLY']);
    await runReactionTurn(deps(provider), nimbus.id);
    store.setReactions(nimbus.id, plan.id, []);
    expect(await runReactionTurn(deps(provider), nimbus.id)).toBe('quiet');
    expect(provider.heard.at(-1)).toBe(
      `The owner removed 👍 from your message: "Plan A."\n\n${reactionTurnInstruction}`,
    );
  });

  it('cuts the oldest lines so the prompt always fits', () => {
    const lines = Array.from({ length: 200 }, (_, index) => `line ${index} ${'x'.repeat(80)}`);
    const content = reactionTurnContent(lines);
    expect(content.length).toBeLessThanOrEqual(8000);
    expect(content.endsWith(reactionTurnInstruction)).toBe(true);
    expect(content).toContain('line 199 ');
    expect(content).not.toContain('line 0 ');
  });
});

describe('ReactionTurns', () => {
  function scheduler(turns: BotTurns, changed = true) {
    const timer = new ManualClock();
    const runs: string[] = [];
    let finish: () => void = () => undefined;
    const reactions = new ReactionTurns({
      turns,
      clock: timer,
      changed: () => changed,
      run: (botId) => {
        runs.push(botId);
        const stop = new AbortController();
        const leave = turns.join(botId, stop, { kind: 'other', label: 'Reading your reaction' });
        return new Promise<void>((resolve) => {
          finish = () => {
            leave();
            resolve();
          };
        });
      },
    });
    return { timer, runs, reactions, finish: () => finish() };
  }

  it('waits for the owner to stop changing a message, and a later change restarts the wait', () => {
    const turns = new BotTurns();
    const { timer, runs, reactions } = scheduler(turns);
    reactions.reacted(nimbus.id, 'm1');
    reactions.reacted(nimbus.id, 'm1');
    expect(timer.due.size).toBe(1);
    expect(runs).toEqual([]);
    timer.fire();
    expect(runs).toEqual([nimbus.id]);
    reactions.close();
  });

  it('cancels the wait when the change is undone', () => {
    const turns = new BotTurns();
    let changed = true;
    const timer = new ManualClock();
    const runs: string[] = [];
    const reactions = new ReactionTurns({
      turns,
      clock: timer,
      changed: () => changed,
      run: async (botId) => {
        runs.push(botId);
      },
    });
    reactions.reacted(nimbus.id, 'm1');
    changed = false;
    reactions.reacted(nimbus.id, 'm1');
    expect(timer.due.size).toBe(0);
    expect(reactions.pending(nimbus.id)).toBe(false);
    timer.fire();
    expect(runs).toEqual([]);
    reactions.close();
  });

  it('never overlaps a turn in progress, and runs once that turn ends', async () => {
    const turns = new BotTurns();
    const { timer, runs, reactions, finish } = scheduler(turns);
    const ownerTurn = new AbortController();
    const leave = turns.join(nimbus.id, ownerTurn, { kind: 'chat', label: 'Salut' });
    reactions.reacted(nimbus.id, 'm1');
    timer.fire();
    expect(runs).toEqual([]);
    expect(ownerTurn.signal.aborted).toBe(false);
    expect(reactions.pending(nimbus.id)).toBe(true);
    leave();
    expect(runs).toEqual([nimbus.id]);
    reactions.reacted(nimbus.id, 'm2');
    timer.fire();
    expect(runs).toEqual([nimbus.id]);
    finish();
    await settle();
    expect(runs).toEqual([nimbus.id, nimbus.id]);
    finish();
    await settle();
    reactions.close();
  });
});

describe('a reaction through the gateway', () => {
  let server: Server | undefined;

  afterEach(async () => {
    vi.useRealTimers();
    const open = server;
    server = undefined;
    if (open !== undefined) {
      await new Promise<void>((resolve) => {
        open.close(() => resolve());
      });
    }
  });

  async function start(provider: ModelProvider, reactionTurnMs: number): Promise<string> {
    server = createGatewayServer({
      store,
      provider,
      corsOrigin: 'http://localhost:4200',
      ids: randomUUID,
      clock,
      rateLimitMax: 100,
      rateLimitWindowMs: 10_000,
      bodyLimitBytes: 64 * 1024,
      attachmentsRoot: path.join(dir, 'attachments'),
      workspaceRoot: path.join(dir, 'workspace'),
      sharedRoot: path.join(dir, 'shared'),
      reactionTurnMs,
    });
    const listening = server;
    await new Promise<void>((resolve) => {
      listening.listen(0, '127.0.0.1', () => resolve());
    });
    const address = listening.address();
    if (address === null || typeof address === 'string') {
      throw new Error('no port');
    }
    return `http://127.0.0.1:${address.port}`;
  }

  const react = (baseUrl: string, id: string, reactions: string[]): Promise<Response> =>
    fetch(`${baseUrl}/v1/bots/${nimbus.id}/messages/${id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ reactions }),
    });

  async function until(check: () => boolean): Promise<void> {
    for (let tries = 0; tries < 200 && !check(); tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }

  it('starts a quiet turn after the wait and keeps a follow-up', async () => {
    const plan = golemSays('Je peux réserver le train de 8 h.');
    const provider = new ScriptedProvider(['Qu’est-ce qui ne va pas ?']);
    const baseUrl = await start(provider, 30);
    expect((await react(baseUrl, plan.id, ['😠'])).status).toBe(200);
    await until(() => contents().length === 2);
    expect(provider.heard).toEqual([
      'The owner reacted 😠 to your message: "Je peux réserver le train de 8 h."\n\n' +
        reactionTurnInstruction,
    ]);
    expect(contents()).toEqual(['Je peux réserver le train de 8 h.', 'Qu’est-ce qui ne va pas ?']);
  });

  it('runs nothing for a reaction set then taken off within the wait', async () => {
    const plan = golemSays('Plan A.');
    const provider = new ScriptedProvider(['Noted.']);
    const baseUrl = await start(provider, 40);
    // The test moves the clock, so slow requests cannot outlast the wait.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    expect((await react(baseUrl, plan.id, ['👍'])).status).toBe(200);
    await vi.advanceTimersByTimeAsync(39);
    expect((await react(baseUrl, plan.id, [])).status).toBe(200);
    await vi.advanceTimersByTimeAsync(120);
    expect(provider.heard).toEqual([]);
    expect(contents()).toEqual(['Plan A.']);
    vi.useRealTimers();
    // Reaction turns of one golem run in order: a wrong turn would be heard before this one.
    expect((await react(baseUrl, plan.id, ['😠'])).status).toBe(200);
    await until(() => provider.heard.length > 0);
    expect(provider.heard).toEqual([
      `The owner reacted 😠 to your message: "Plan A."\n\n${reactionTurnInstruction}`,
    ]);
  });

  it('starts nothing for a reaction on the owner message', async () => {
    const own = store.appendMessage({
      id: randomUUID(),
      botId: nimbus.id,
      role: 'user',
      content: 'Mon message.',
      createdAt: clock().toISOString(),
      sourceDeviceId: null,
      screenshotId: null,
    });
    const provider = new ScriptedProvider(['Should never run.']);
    const baseUrl = await start(provider, 20);
    await react(baseUrl, own.id, ['❤️']);
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(provider.heard).toEqual([]);
  });
});
