import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ServerEvent } from '@fauve/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { reasoningStatus } from './activity-status.js';
import type { AgentCatalog } from './agent-catalog.js';
import { runChatTurn, type ChatTurnDeps, type ChatTurnInput } from './chat-turn.js';
import type { ModelChunk, ModelProvider, ModelTurn } from './echo-provider.js';
import { AgentSignedOutError } from './provider-retry.js';
import { openBotStore, type BotStore } from './store.js';

const bot = {
  id: '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6',
  name: 'Nimbus',
  createdAt: '2026-11-03T21:00:00.000Z',
};

class ScriptedAgent implements ModelProvider {
  readonly id = 'acp' as const;
  readonly turns: ModelTurn[] = [];
  constructor(
    readonly label: string,
    private readonly script: readonly (ModelChunk | Error)[],
  ) {}
  async *complete(turn: ModelTurn): AsyncIterable<ModelChunk> {
    this.turns.push(turn);
    for (const step of this.script) {
      if (step instanceof Error) {
        throw step;
      }
      yield step;
    }
  }
}

function catalog(agents: Readonly<Record<string, ScriptedAgent | 'missing'>>): AgentCatalog {
  const label = (id: string): string =>
    (
      ({
        claude: 'Claude Code',
        opencode: 'OpenCode',
        codex: 'Codex',
        antigravity: 'Antigravity',
        vibe: 'Mistral Vibe',
      }) as Record<string, string>
    )[id] ?? id;
  return {
    list: () =>
      Object.entries(agents).map(([id, agent]) => ({
        id,
        label: label(id),
        installed: agent !== 'missing',
        installHint: '',
      })),
    has: (id) => id in agents,
    resolve: (id) => {
      const agent = agents[id];
      if (agent === undefined) {
        return { kind: 'unknown' };
      }
      return agent === 'missing'
        ? { kind: 'missing', label: label(id) }
        : { kind: 'ready', provider: agent };
    },
    signInAdvice: (id) =>
      id === 'antigravity' ? 'Sign in from Providers, or run agy acp --login on the host.' : null,
  };
}

let dir: string;
let store: BotStore;
let next = 0;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'fauve-fallback-'));
  store = openBotStore(path.join(dir, 'fauve.sqlite'));
  store.createBot(bot);
  store.updateBot(bot.id, { agent: 'claude', model: 'opus' });
});

afterEach(async () => {
  store.close();
  await rm(dir, { recursive: true, force: true });
});

async function turn(
  agents: AgentCatalog,
  extra: Partial<ChatTurnDeps> = {},
  assignment: Pick<ChatTurnInput, 'askedBy' | 'delegation'> = {},
): Promise<{ events: ServerEvent[]; log: string[] }> {
  const log: string[] = [];
  const events: ServerEvent[] = [];
  for await (const event of runChatTurn(
    {
      store,
      provider: new ScriptedAgent('Gateway', ['unused']),
      agents,
      ids: () => `00000000-0000-4000-8000-${(next++).toString(16).padStart(12, '0')}`,
      clock: () => new Date('2026-11-23T10:00:00.000Z'),
      providerRetryDelayMs: 0,
      log: (line) => log.push(line),
      ...extra,
    },
    { botId: bot.id, content: 'hello', requestId: 'req-1', ...assignment },
  )) {
    events.push(event);
  }
  return { events, log };
}

const replies = (): string[] =>
  (store.listMessages(bot.id) ?? [])
    .filter((message) => message.role === 'assistant')
    .map((message) => message.content);

describe('provider fallback in a chat turn', () => {
  it('moves a turn whose agent failed before it wrote to another agent, and says who answered', async () => {
    const claude = new ScriptedAgent('Claude Code', [new Error('usage limit reached')]);
    const opencode = new ScriptedAgent('OpenCode', ['Here is the answer.']);
    const { events, log } = await turn(catalog({ claude, opencode }), { providerFallbacks: null });
    expect(events.at(-1)?.type).toBe('chat.done');
    expect(claude.turns).toHaveLength(2);
    expect(opencode.turns).toHaveLength(1);
    expect(replies()).toEqual(['Here is the answer.\n\nClaude Code failed, so OpenCode answered.']);
    expect(
      log.some((line) =>
        line.includes('Claude Code failed (usage limit reached), moving to OpenCode'),
      ),
    ).toBe(true);
    expect(opencode.turns[0]?.agentSession).toBeUndefined();
    expect(opencode.turns[0]?.model).toBeUndefined();
    expect(opencode.turns[0]?.messages.at(-1)?.content).toBe(
      'Message sent from: unknown origin\n\nhello',
    );
  });

  it('does not count the fallback notice as a delegated result after two progress lines', async () => {
    const claude = new ScriptedAgent('Claude Code', [new Error('usage limit reached')]);
    const opencode = new ScriptedAgent('OpenCode', [
      'STATUS: Checking sources',
      { kind: 'status', text: reasoningStatus },
      'STATUS: Checking sources',
    ]);
    const { events } = await turn(
      catalog({ claude, opencode }),
      { providerFallbacks: null },
      { askedBy: 'Coordinator', delegation: { id: crypto.randomUUID() } },
    );
    expect(opencode.turns).toHaveLength(1);
    expect(events.at(-1)).toMatchObject({
      type: 'chat.error',
      message: expect.stringContaining('without a result'),
    });
    expect(replies()).toEqual([expect.stringContaining('without a result')]);
  });

  it("runs the server's default model when the fallback is the default agent", async () => {
    store.updateBot(bot.id, { agent: 'claude' });
    const claude = new ScriptedAgent('Claude Code', [new Error('down')]);
    const opencode = new ScriptedAgent('OpenCode', ['ok']);
    await turn(catalog({ claude, opencode }), {
      providerFallbacks: null,
      defaultAgent: 'opencode',
      defaultModel: 'opencode-go/kimi',
    });
    expect(opencode.turns[0]?.model).toBe('opencode-go/kimi');
  });

  it('keeps the failure when the golem turned fallback off, whatever the server says', async () => {
    store.updateBot(bot.id, { providerFallback: false });
    const claude = new ScriptedAgent('Claude Code', [new Error('down')]);
    const opencode = new ScriptedAgent('OpenCode', ['never']);
    const { events } = await turn(catalog({ claude, opencode }), { providerFallbacks: null });
    expect(events.at(-1)).toMatchObject({
      type: 'chat.error',
      message: 'The model provider failed',
    });
    expect(opencode.turns).toHaveLength(0);
  });

  it('moves a golem that turned fallback on while the server has it off', async () => {
    store.updateBot(bot.id, { providerFallback: true });
    const claude = new ScriptedAgent('Claude Code', [new Error('down')]);
    const opencode = new ScriptedAgent('OpenCode', ['ok']);
    const { events } = await turn(catalog({ claude, opencode }), { providerFallbacks: [] });
    expect(events.at(-1)?.type).toBe('chat.done');
    expect(opencode.turns).toHaveLength(1);
  });

  it('keeps the failure when the server has fallback off and the golem follows it', async () => {
    const claude = new ScriptedAgent('Claude Code', [new Error('down')]);
    const opencode = new ScriptedAgent('OpenCode', ['never']);
    const { events } = await turn(catalog({ claude, opencode }), { providerFallbacks: [] });
    expect(events.at(-1)?.type).toBe('chat.error');
    expect(opencode.turns).toHaveLength(0);
  });

  it('answers with another agent when the golem agent is not installed', async () => {
    const opencode = new ScriptedAgent('OpenCode', ['ok']);
    const { events } = await turn(catalog({ claude: 'missing', opencode }), {
      providerFallbacks: null,
    });
    expect(events.at(-1)?.type).toBe('chat.done');
    expect(replies()).toEqual([
      'ok\n\nClaude Code is not installed on the host, so OpenCode answered.',
    ]);
  });

  it('keeps what the agent that failed wrote, then lets another agent answer', async () => {
    const claude = new ScriptedAgent('Claude Code', [
      "You've hit your org's monthly spend limit.",
      new Error('down'),
    ]);
    const opencode = new ScriptedAgent('OpenCode', ['Here is the answer.']);
    const { events } = await turn(catalog({ claude, opencode }), { providerFallbacks: null });
    expect(events.at(-1)?.type).toBe('chat.done');
    expect(opencode.turns).toHaveLength(1);
    expect(events).toContainEqual({
      type: 'chat.message',
      requestId: 'req-1',
      message: expect.objectContaining({
        role: 'assistant',
        content: "You've hit your org's monthly spend limit.",
      }),
    });
    expect(replies()).toEqual([
      "You've hit your org's monthly spend limit.",
      'Here is the answer.\n\nClaude Code failed, so OpenCode answered.',
    ]);
  });

  it('never moves a turn whose agent already went to work', async () => {
    const claude = new ScriptedAgent('Claude Code', [
      { kind: 'status', text: 'Reading notes.md' },
      new Error('dropped'),
    ]);
    const opencode = new ScriptedAgent('OpenCode', ['never']);
    const { events } = await turn(catalog({ claude, opencode }), { providerFallbacks: null });
    expect(events.at(-1)?.type).toBe('chat.error');
    expect(claude.turns).toHaveLength(1);
    expect(opencode.turns).toHaveLength(0);
  });

  it("moves a golem on the gateway provider with the server's list, as any owner golem", async () => {
    store.updateBot(bot.id, { agent: null, model: null });
    const failing = new ScriptedAgent('Gateway', [new Error('down')]);
    const opencode = new ScriptedAgent('OpenCode', ['ok']);
    const followsServer = await turn(catalog({ opencode }), {
      provider: failing,
      providerFallbacks: null,
    });
    expect(followsServer.events.at(-1)?.type).toBe('chat.done');
    expect(opencode.turns).toHaveLength(1);

    const off = await turn(catalog({ opencode }), { provider: failing, providerFallbacks: [] });
    expect(off.events.at(-1)?.type).toBe('chat.error');
    expect(opencode.turns).toHaveLength(1);
  });

  it('runs each entry of the list in order, on its own model and effort', async () => {
    const claude = new ScriptedAgent('Claude Code', [new Error('down')]);
    const codex = new ScriptedAgent('Codex', [new Error('down too')]);
    const opencode = new ScriptedAgent('OpenCode', ['ok']);
    const { events, log } = await turn(catalog({ claude, opencode, codex }), {
      providerFallbacks: [
        { agent: 'codex', model: 'gpt-5.5', effort: 'high' },
        { agent: 'opencode', model: 'opencode-go/kimi', effort: 'max' },
      ],
    });
    expect(events.at(-1)?.type).toBe('chat.done');
    expect(codex.turns[0]).toMatchObject({ model: 'gpt-5.5', effort: 'high' });
    expect(opencode.turns[0]).toMatchObject({ model: 'opencode-go/kimi', effort: 'max' });
    expect(replies()).toEqual([
      'ok\n\nClaude Code failed, so OpenCode (opencode-go/kimi) answered.',
    ]);
    expect(log.some((line) => line.includes('Codex (gpt-5.5) failed (down too), moving to'))).toBe(
      true,
    );
  });

  it("uses the golem's own list over the server's", async () => {
    store.updateBot(bot.id, { providerFallbacks: [{ agent: 'codex', model: null, effort: null }] });
    const claude = new ScriptedAgent('Claude Code', [new Error('down')]);
    const codex = new ScriptedAgent('Codex', ['from codex']);
    const opencode = new ScriptedAgent('OpenCode', ['never']);
    await turn(catalog({ claude, opencode, codex }), {
      providerFallbacks: [{ agent: 'opencode', model: null, effort: null }],
    });
    expect(codex.turns).toHaveLength(1);
    expect(opencode.turns).toHaveLength(0);
  });

  it('moves a signed-out agent on at once, skips its other entries, and says to sign it in', async () => {
    const claude = new ScriptedAgent('Claude Code', [
      new AgentSignedOutError('ACP agent is not signed in'),
    ]);
    const opencode = new ScriptedAgent('OpenCode', ['ok']);
    const { events } = await turn(catalog({ claude, opencode }), {
      providerFallbacks: [
        { agent: 'claude', model: 'sonnet', effort: null },
        { agent: 'opencode', model: null, effort: null },
      ],
    });
    expect(events.at(-1)?.type).toBe('chat.done');
    expect(claude.turns).toHaveLength(1);
    expect(replies()).toEqual([
      'ok\n\nClaude Code is not signed in on the host, so OpenCode answered.',
    ]);

    const alone = await turn(catalog({ claude }), {
      providerFallbacks: [],
      signsIn: (agent) => agent === 'claude',
    });
    expect(alone.events.at(-1)).toMatchObject({
      type: 'chat.error',
      message: 'Claude Code is not signed in on the host. Sign it in from Providers.',
      agent: 'claude',
    });
    const nowhere = await turn(catalog({ claude }), { providerFallbacks: [] });
    expect(nowhere.events.at(-1)).toMatchObject({
      type: 'chat.error',
      message: 'Claude Code is not signed in on the host.',
    });
    expect(nowhere.events.at(-1)).not.toHaveProperty('agent');
  });

  it('tells the owner to sign Antigravity in on the host, and moves on to the next agent', async () => {
    store.updateBot(bot.id, { agent: 'antigravity', model: null });
    const antigravity = new ScriptedAgent('Antigravity', [
      new AgentSignedOutError('ACP agent is not signed in'),
    ]);
    const alone = await turn(catalog({ antigravity }), { providerFallbacks: [] });
    expect(alone.events.at(-1)).toMatchObject({
      type: 'chat.error',
      message:
        'Antigravity is not signed in on the host. Sign in from Providers, or run agy acp --login on the host.',
    });
    expect(antigravity.turns).toHaveLength(1);
    const opencode = new ScriptedAgent('OpenCode', ['ok']);
    await turn(catalog({ antigravity, opencode }), {
      providerFallbacks: [{ agent: 'opencode', model: null, effort: null }],
    });
    expect(replies().at(-1)).toBe(
      'ok\n\nAntigravity is not signed in on the host, so OpenCode answered.',
    );
  });

  it('tells the owner to sign Mistral Vibe in from Providers, and moves on to the next agent', async () => {
    store.updateBot(bot.id, { agent: 'vibe', model: null });
    const vibe = new ScriptedAgent('Mistral Vibe', [
      new AgentSignedOutError('ACP error: Missing API key for mistral provider.'),
    ]);
    const alone = await turn(catalog({ vibe }), {
      providerFallbacks: [],
      signsIn: (agent) => agent === 'vibe',
    });
    expect(alone.events.at(-1)).toMatchObject({
      type: 'chat.error',
      message: 'Mistral Vibe is not signed in on the host. Sign it in from Providers.',
      agent: 'vibe',
    });
    const opencode = new ScriptedAgent('OpenCode', ['ok']);
    await turn(catalog({ vibe, opencode }), {
      providerFallbacks: [{ agent: 'opencode', model: null, effort: null }],
      signsIn: (agent) => agent === 'vibe',
    });
    expect(replies().at(-1)).toBe(
      'ok\n\nMistral Vibe is not signed in on the host, so OpenCode answered.',
    );
  });

  it('says why an installed agent cannot run', async () => {
    store.updateBot(bot.id, { agent: 'antigravity', model: null });
    const reason =
      'Antigravity on the host is too old for agy acp --process-per-session. Update Antigravity from Settings.';
    const agents: AgentCatalog = {
      ...catalog({}),
      has: (id) => id === 'antigravity',
      resolve: () => ({ kind: 'missing', label: 'Antigravity', reason }),
    };
    const { events } = await turn(agents, { providerFallbacks: [] });
    expect(events.at(-1)).toMatchObject({ type: 'chat.error', message: reason });
  });

  it("counts a signed-out claude -p as Claude Code, so Claude Code's entries are skipped", async () => {
    store.updateBot(bot.id, { agent: null, model: null });
    const gateway = new ScriptedAgent('Claude · sonnet', [
      new AgentSignedOutError('Claude Code is not signed in'),
    ]);
    const gatewayProvider = Object.assign(gateway, {
      id: 'claude-code',
    }) as unknown as ModelProvider;
    const claude = new ScriptedAgent('Claude Code', ['never']);
    const opencode = new ScriptedAgent('OpenCode', ['ok']);
    const { events } = await turn(catalog({ claude, opencode }), {
      provider: gatewayProvider,
      providerFallbacks: [
        { agent: 'claude', model: null, effort: null },
        { agent: 'opencode', model: null, effort: null },
      ],
    });
    expect(events.at(-1)?.type).toBe('chat.done');
    expect(claude.turns).toHaveLength(0);
    expect(opencode.turns).toHaveLength(1);
  });

  it('skips an entry that is the same agent on the same model, but tries another model of it', async () => {
    const claude = new ScriptedAgent('Claude Code', [new Error('opus is over its limit')]);
    await turn(catalog({ claude }), {
      providerFallbacks: [
        { agent: 'claude', model: 'opus', effort: null },
        { agent: 'claude', model: 'sonnet', effort: 'low' },
      ],
    });
    expect(claude.turns.map((run) => run.model)).toEqual(['opus', 'opus', 'sonnet']);
  });

  it('moves a golem shared with a member only when the golem itself opted in', async () => {
    store.createMember({ id: 'member-1', name: 'Ana', createdAt: '2026-11-23T09:00:00.000Z' });
    store.updateMember('member-1', { permissions: ['golems.chat'], golemIds: [bot.id] });
    expect(store.golemShared(bot.id)).toBe(true);
    const claude = new ScriptedAgent('Claude Code', [new Error('down')]);
    const opencode = new ScriptedAgent('OpenCode', ['ok']);
    const followsServer = await turn(catalog({ claude, opencode }), { providerFallbacks: null });
    expect(followsServer.events.at(-1)?.type).toBe('chat.error');
    expect(opencode.turns).toHaveLength(0);

    store.updateBot(bot.id, { providerFallback: true });
    const optedIn = await turn(catalog({ claude, opencode }), { providerFallbacks: [] });
    expect(optedIn.events.at(-1)?.type).toBe('chat.done');
  });

  it('resolves the fallback agents only once the golem agent failed', async () => {
    const opencode = new ScriptedAgent('OpenCode', ['never']);
    const agents = catalog({ claude: new ScriptedAgent('Claude Code', ['fine']), opencode });
    let resolved = 0;
    const counting: AgentCatalog = {
      ...agents,
      resolve: (id) => {
        resolved += id === 'claude' ? 0 : 1;
        return agents.resolve(id);
      },
    };
    await turn(counting, { providerFallbacks: null });
    expect(resolved).toBe(0);
  });

  it('still says the agent is missing when no other agent is installed', async () => {
    const { events } = await turn(catalog({ claude: 'missing', opencode: 'missing' }), {
      providerFallbacks: null,
    });
    expect(events.at(-1)).toMatchObject({
      type: 'chat.error',
      message: 'Claude Code is not installed on the host',
    });
  });
});
