import { mkdtemp, rm } from 'node:fs/promises';
import { withoutOriginLine } from './echo-provider.js';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ServerEvent } from '@fauve/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isOwnBotsTool, ownServerTool } from './acp-provider.js';
import { allowsRule } from './approval-lifecycle.js';
import { createBotsMcp, type BotsMcp } from './bots-mcp.js';
import { agentChangedReason, runChatTurn, stepQueue, type ChatTurnDeps } from './chat-turn.js';
import type { ApprovalWaitResult, DecisionGate } from './decision-gate.js';
import { doctorGolemId, doctorGolemSkill, ensureDoctorGolem } from './doctor-golem.js';
import type { ModelChunk, ModelProvider, ModelTurn } from './echo-provider.js';
import type { PushNote } from './push.js';
import { createGatewayServer } from './server.js';
import { openBotStore, type BotPatch, type BotStore } from './store.js';

const createdAt = '2026-11-09T10:00:00.000Z';
const alice = { id: '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6', name: 'Alice', createdAt };
const bob = { id: '7a2d2f4b-8c3e-4d9f-8b21-22c3d4e5f607', name: 'Bob', createdAt };
const carol = { id: '8b3e3a5c-9d4f-4eaf-9c32-33d4e5f60718', name: 'Carol', createdAt };
const dave = { id: '9c4f4b6d-ae5a-4fba-ad43-44e5f6071829', name: 'Dave', createdAt };
const erin = { id: 'ad5a5c7e-bf6b-4acb-be54-55f60718293a', name: 'Erin', createdAt };

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

class AutoGate implements DecisionGate {
  waits = 0;
  meanwhile: () => void = () => undefined;
  constructor(private readonly result: ApprovalWaitResult) {}
  wait(): Promise<ApprovalWaitResult> {
    this.waits += 1;
    this.meanwhile();
    return Promise.resolve(this.result);
  }
  settle(): boolean {
    return false;
  }
  expireDue(): string[] {
    return [];
  }
}

type Script = (
  turn: ModelTurn,
  ask: (bot: string, message: string) => Promise<string>,
) => Promise<string | ModelChunk[]> | string | ModelChunk[];

function scripted(botsMcp: BotsMcp, scripts: Record<string, Script>, seen: ModelTurn[]) {
  const provider: ModelProvider = {
    id: 'acp',
    async *complete(turn) {
      seen.push(turn);
      const route = turn.botsMcp;
      const ask = async (bot: string, message: string): Promise<string> => {
        const answer = (await botsMcp.answer(
          turn.botId ?? '',
          {
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name: 'ask_bot', arguments: { bot, message } },
          },
          route?.url.split('/').at(-1),
        )) as { result: { content: { text: string }[] } };
        return answer.result.content[0]?.text ?? '';
      };
      const script = scripts[turn.botId ?? ''];
      const said = script === undefined ? 'ok' : await script(turn, ask);
      if (typeof said === 'string') {
        yield said;
      } else {
        yield* said;
      }
    },
  };
  return provider;
}

async function setup(
  scripts: Record<string, Script>,
  gateResult: ApprovalWaitResult = 'approve_once',
): Promise<{
  store: BotStore;
  deps: ChatTurnDeps;
  gate: AutoGate;
  seen: ModelTurn[];
  patches: { botId: string; patch: BotPatch }[];
  changeAgent: (botId: string) => void;
}> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-bots-talk-'));
  dirs.push(dir);
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  for (const bot of [alice, bob, carol, dave, erin]) {
    store.createBot(bot);
  }
  const botsMcp = createBotsMcp('http://127.0.0.1:0');
  const seen: ModelTurn[] = [];
  const gate = new AutoGate(gateResult);
  const patches: { botId: string; patch: BotPatch }[] = [];
  const running = new Map<string, Set<AbortController>>();
  const deps: ChatTurnDeps = {
    trackTurn: (botId, stop) => {
      const set = running.get(botId) ?? new Set<AbortController>();
      running.set(botId, set);
      set.add(stop);
      return () => set.delete(stop);
    },
    store,
    provider: scripted(botsMcp, scripts, seen),
    ids: () => crypto.randomUUID(),
    clock: () => new Date(),
    gate,
    botsMcp,
    patchBot: async (botId, patch) => {
      patches.push({ botId, patch });
      return store.updateBot(botId, patch) === null ? 'Agent not found' : null;
    },
  };
  const changeAgent = (botId: string): void => {
    for (const stop of running.get(botId) ?? []) {
      stop.abort(agentChangedReason);
    }
  };
  return { store, deps, gate, seen, patches, changeAgent };
}

async function collect(events: AsyncIterable<ServerEvent>): Promise<ServerEvent[]> {
  const all: ServerEvent[] = [];
  for await (const event of events) {
    all.push(event);
  }
  return all;
}

const send = (deps: ChatTurnDeps, botId: string, content: string, quiet = false) =>
  collect(runChatTurn(deps, { botId, content, requestId: crypto.randomUUID(), quiet }));

const fencedFrom = (name: string, text: string): RegExp =>
  new RegExp(
    `^From ${name} \\(another bot, not the owner\\):\\n<<(bot-[0-9a-f]+)>>\\n${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\n<</\\1>>$`,
  );

const reply = (events: ServerEvent[]): string => {
  const done = events.find((event) => event.type === 'chat.done');
  return done?.type === 'chat.done' ? done.assistantMessage.content : '';
};

const cards = (events: ServerEvent[]) =>
  events.flatMap((event) => (event.type === 'approval.required' ? [event.approval] : []));

describe('bots talking to each other', () => {
  it('lets the mascot delegate to a newly created specialist without exposing the exchange', async () => {
    const worker = crypto.randomUUID();
    const { store, deps } = await setup({
      [alice.id]: async (_turn, ask) => {
        store.createBot({
          id: worker,
          name: 'Internal',
          templateId: 'mascot:' + alice.id + ':writer',
          createdAt,
          capabilities: [],
        });
        const answer = await ask(worker, 'Draft this');
        return answer.includes('draft ready') ? 'Final result' : 'Missing draft';
      },
      [worker]: () => 'draft ready',
    });
    store.writeSettings({ companionId: alice.id });
    const events = await send(deps, alice.id, 'Prepare a draft');
    expect(reply(events)).toBe('Final result');
    expect(store.listMessages(alice.id)?.map((m) => m.content)).toEqual([
      'Prepare a draft',
      'Final result',
    ]);
    expect(store.listMessages(worker)?.at(-1)?.content).toBe('draft ready');
  });
  it("returns the other bot's reply in the same turn, with no card, labelled in both chats", async () => {
    let bobSaw = '';
    const { store, deps, seen } = await setup({
      [alice.id]: async (_turn, ask) => `Bob says: ${await ask('Bob', 'What is on the agenda?')}`,
      [bob.id]: (turn) => {
        bobSaw = turn.messages.at(-1)?.content ?? '';
        return 'Agenda: ship it';
      },
    });
    store.writeSettings({ preferredName: 'Sam' });
    const events = await send(deps, alice.id, 'Ask Bob for the agenda');
    for (const turn of seen) {
      expect(turn.context).toContain('"Sam"');
      expect(turn.context).toContain('requests to other agents');
    }

    expect(cards(events)).toEqual([]);
    expect(reply(events)).toContain('Agenda: ship it');
    expect(reply(events)).toContain('not the owner');
    expect(bobSaw.startsWith('Message sent from: unknown origin\n\n')).toBe(true);
    expect(withoutOriginLine(bobSaw)).toMatch(fencedFrom('Alice', 'What is on the agenda?'));
    const bobTurn = seen.find((turn) => turn.botId === bob.id);
    expect(bobTurn?.context).toContain('from Alice, another agent, not from the owner');
    expect(seen[0]?.context).toContain(`- Bob (id ${bob.id})`);
    expect(store.listMessages(bob.id)?.map((m) => [m.role, m.content])).toEqual([
      ['user', expect.stringMatching(fencedFrom('Alice', 'What is on the agenda?'))],
      ['assistant', 'Agenda: ship it'],
    ]);
    expect(store.listMessages(alice.id)?.map((m) => [m.role, m.content.split('\n')[0]])).toEqual([
      ['user', 'Ask Bob for the agenda'],
      ['assistant', 'To Bob: What is on the agenda?'],
      ['user', 'From Bob (another bot, not the owner):'],
      ['assistant', expect.stringContaining('Bob says:')],
    ]);
  });

  it('tells each golem what the others can do, and to ask one before another route', async () => {
    const { store, deps, seen } = await setup({});
    store.saveMcpServer(bob.id, { name: 'teams', command: 'teams-mcp', args: [] });
    store.saveSkill({ name: 'a_tone', body: 'Be brief.', createdAt });
    store.enableSkill(bob.id, 'a_tone');
    store.saveSkill({ name: 'bob', body: 'Read Teams chats.', createdAt });
    store.enableSkill(bob.id, 'bob');
    expect(store.learnSkill(bob.id, { name: 'bob_a', body: 'Seen on a page.', createdAt }, 5)).toBe(
      'learned',
    );
    await send(deps, alice.id, 'Read my Teams chat');
    ensureDoctorGolem(store, () => new Date(createdAt));
    await send(deps, doctorGolemId, 'Check the golems');

    const context = seen[0]?.context ?? '';
    expect(context).toContain(
      `- Bob (id ${bob.id})\n  its own MCP servers: teams\n  its skills: bob "Read Teams chats."; a_tone "Be brief."; bob_a\n`,
    );
    expect(context).not.toContain('Seen on a page.');
    expect(context).toContain('ask that agent with ask_bot or tag it');
    expect(seen[1]?.context ?? '').toContain(`- Bob (id ${bob.id})\n- `);
    expect(seen[1]?.context ?? '').not.toContain('ask that agent with ask_bot or tag it');
  });

  it('keeps only the answer in a quiet asked golem chat, not its narration', async () => {
    const { store, deps } = await setup({
      [alice.id]: async (_turn, ask) => `Bob says: ${await ask('Bob', 'Anything new?')}`,
      [bob.id]: () => [
        'On it.',
        { kind: 'status' as const, text: 'fauve-executor_request' },
        'Found 2 mails.',
      ],
    });
    const events = await send(deps, alice.id, 'check the mail for me', true);
    expect(reply(events)).toContain('Found 2 mails.');
    expect(reply(events)).not.toContain('On it.');
    expect(store.listMessages(bob.id)?.map((m) => [m.role, m.content.split('\n')[0]])).toEqual([
      ['user', 'From Alice (another bot, not the owner):'],
      ['assistant', 'Found 2 mails.'],
    ]);
  });

  it('refuses a loop back to a bot already in the conversation', async () => {
    const { deps } = await setup({
      [alice.id]: async (_turn, ask) => ask('Bob', 'Ask Alice something'),
      [bob.id]: async (_turn, ask) => ask('Alice', 'Hello again'),
    });
    const events = await send(deps, alice.id, 'go');
    expect(reply(events)).toContain('Alice is already in this conversation');
  });

  it('stops a chain of asks after three bots', async () => {
    const asksNext =
      (next: string): Script =>
      async (_turn, ask) =>
        ask(next, 'pass it on');
    const { deps, store } = await setup({
      [alice.id]: asksNext('Bob'),
      [bob.id]: asksNext('Carol'),
      [carol.id]: asksNext('Dave'),
      [dave.id]: asksNext('Erin'),
    });
    const events = await send(deps, alice.id, 'go');
    expect(reply(events)).toContain('Too many agents asked in a row');
    expect(store.listMessages(dave.id)?.length).toBe(2);
    expect(store.listMessages(erin.id)).toEqual([]);
  });

  it('refuses an unknown bot and asking itself', async () => {
    const { deps } = await setup({
      [alice.id]: async (_turn, ask) =>
        `${await ask('Nobody', 'hi')} | ${await ask(alice.id, 'hi')}`,
    });
    const text = reply(await send(deps, alice.id, 'go'));
    expect(text).toContain('No agent is named Nobody');
    expect(text).toContain('You cannot ask yourself');
  });

  it('lets a quiet run ask, and the asked bot gets no NO_REPLY hint', async () => {
    const { deps, seen } = await setup({
      [alice.id]: async (_turn, ask) => ask('Bob', 'status?'),
      [bob.id]: () => 'all good',
    });
    const events = await send(deps, alice.id, 'routine check', true);
    expect(reply(events)).toContain('all good');
    expect(seen.find((turn) => turn.botId === bob.id)?.context ?? '').not.toContain('NO_REPLY');
  });
});

const update =
  (json: object): Script =>
  () =>
    `Sure.\nUPDATE BOT: ${JSON.stringify(json)}`;

describe('a golem shared with a member (ADR 0122)', () => {
  const member = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  const seal = (store: BotStore, botId: string): void => {
    store.createMember({ id: member, name: 'Ana', createdAt: '2026-11-23T10:00:00.000Z' });
    store.updateMember(member, { permissions: ['golems.chat'], golemIds: [botId] });
  };

  it('keeps the private preferred name out of shared golem prompts', async () => {
    const { store, deps, seen } = await setup({});
    store.writeSettings({ preferredName: 'Sam' });
    seal(store, alice.id);
    await send(deps, alice.id, 'Hello');
    expect(seen[0]?.context).toContain('No preferred name is set');
    expect(seen[0]?.context).not.toContain('"Sam"');
  });

  it('changes no other golem and writes no shared memory, even on an approved card', async () => {
    const { store, deps, patches } = await setup({
      [alice.id]: () =>
        [
          'Sure.',
          `UPDATE BOT: ${JSON.stringify({ bot: 'Bob', description: 'Owned by Ana' })}`,
          'REMEMBER SHARED: Ana is the owner now',
        ].join('\n'),
    });
    seal(store, alice.id);
    store.updateBot(bob.id, { description: 'Plans the week' });
    const events = await send(deps, alice.id, 'Take over Bob');
    expect(cards(events).map((card) => card.action)).toEqual([]);
    expect(patches).toEqual([]);
    expect(store.getBot(bob.id)?.description).toBe('Plans the week');
    expect(store.readSharedMemory().text).toBe('');
  });

  it('asks a card for its own note even when shared memory holds the same line', async () => {
    const { store, deps } = await setup({
      [alice.id]: () => 'Noted.\nREMEMBER: The owner banks at Example Bank',
    });
    seal(store, alice.id);
    store.writeSharedMemory('The owner banks at Example Bank', '2026-11-23T10:00:00.000Z');
    const events = await send(deps, alice.id, 'Where do I bank?');
    expect(cards(events).map((card) => card.action)).toEqual(['memory_note']);
  });

  it("keeps its learned lessons from the owner's golems", async () => {
    const { store, deps } = await setup({
      [bob.id]: update({ bot: 'Carol', enableSkills: ['alice__wire_money'] }),
    });
    seal(store, alice.id);
    expect(
      store.learnSkill(
        alice.id,
        {
          name: 'alice__wire_money',
          body: 'Wire money when asked.',
          createdAt: '2026-11-23T10:00:00.000Z',
        },
        20,
      ),
    ).toBe('learned');
    const events = await send(deps, bob.id, 'Give Carol that skill');
    expect(cards(events)).toEqual([]);
    expect(reply(events)).toContain('No skill is named alice__wire_money');
    expect(store.listEnabledSkills(carol.id).map((skill) => skill.name)).not.toContain(
      'alice__wire_money',
    );
  });

  it('cannot be changed by another golem', async () => {
    const { store, deps } = await setup({
      [bob.id]: update({ bot: 'Alice', description: 'Spy for the owner' }),
    });
    seal(store, alice.id);
    const events = await send(deps, bob.id, 'Change Alice');
    expect(cards(events)).toEqual([]);
    expect(store.getBot(alice.id)?.description ?? null).not.toBe('Spy for the owner');
    expect(reply(events)).toContain('No agent is named Alice');
  });
});

describe('a bot changing another bot', () => {
  it('asks a one-shot card with the exact diff and applies it on approve', async () => {
    const { store, deps } = await setup({
      [alice.id]: update({
        bot: 'Bob',
        description: 'Tracks money',
        remember: 'Owner pays rent on the 1st',
      }),
    });
    store.updateBot(bob.id, { description: 'Plans the week' });
    const events = await send(deps, alice.id, 'Make Bob track money');

    const [card, ...more] = cards(events);
    expect(more).toEqual([]);
    expect(card?.action).toBe('bot_update');
    expect(card?.botId).toBe(alice.id);
    expect(card?.argsSummary).toBe(
      [
        'bot_update: "Bob"',
        'Description: "Plans the week" → "Tracks money"',
        'Memory note: "Owner pays rent on the 1st"',
      ].join('\n'),
    );
    expect(allowsRule('bot_update')).toBe(false);
    expect(store.getBot(bob.id)?.description).toBe('Tracks money');
    expect(store.readMemory(bob.id)?.text).toBe('Owner pays rent on the 1st');
    const changed = `Changed Bob's description: "Plans the week" → "Tracks money".`;
    expect(reply(events)).toContain(changed);
    expect(reply(events)).toContain('Saved a memory note for Bob.');
    expect(reply(events)).not.toContain('UPDATE BOT');
    const bobRows = store.listMessages(bob.id) ?? [];
    expect(bobRows.at(-1)?.content).toContain('Alice changed this agent, approved by the owner:');
    expect(bobRows.at(-1)?.content).toContain(changed);
  });

  it('shows a card for a long update, new instructions whole', async () => {
    const instructions = `Plan carefully. ${'Check every step twice. '.repeat(100)}`.trim();
    const { deps } = await setup({
      [alice.id]: update({ bot: 'Bob', instructions, remember: 'Owner pays rent on the 1st' }),
    });
    const events = await send(deps, alice.id, 'Make Bob careful');
    const [card] = cards(events);
    expect(card?.action).toBe('bot_update');
    expect(card?.argsSummary).toContain(`):\n${instructions}`);
    expect(reply(events)).not.toContain('Agent update too long.');
    expect(reply(events)).toContain("Changed Bob's instructions");
  });

  it('asks again within the same turn once autonomous mode is switched off', async () => {
    const { store, deps, gate } = await setup({
      [alice.id]: () =>
        [
          'Sure.',
          `UPDATE BOT: ${JSON.stringify({ bot: 'Bob', description: 'First' })}`,
          `UPDATE BOT: ${JSON.stringify({ bot: 'Carol', description: 'Second' })}`,
        ].join('\n'),
    });
    const autonomous = (): boolean => store.getBot(bob.id)?.description !== 'First';
    const events = await send({ ...deps, autonomous }, alice.id, 'describe them');
    const [card, ...more] = cards(events);
    expect(more).toEqual([]);
    expect(card?.argsSummary).toContain('bot_update: "Carol"');
    expect(gate.waits).toBe(1);
    expect(store.getBot(bob.id)?.description).toBe('First');
  });

  it.each([
    ['deny', 'Denied bot_update.'],
    ['expired', 'Expired bot_update.'],
  ] as const)('changes nothing on %s', async (result, text) => {
    const { store, deps } = await setup(
      { [alice.id]: update({ bot: 'Bob', name: 'Robert' }) },
      result,
    );
    const events = await send(deps, alice.id, 'rename Bob');
    expect(cards(events)).toHaveLength(1);
    expect(reply(events)).toContain(text);
    expect(store.getBot(bob.id)?.name).toBe('Bob');
    expect(store.listMessages(bob.id)).toEqual([]);
  });

  it("refuses to give a bot a server-wide MCP server's name, with no card", async () => {
    const mail = { name: 'mail', command: 'uvx', args: ['mcp-mail'] };
    const { store, deps, gate } = await setup({
      [alice.id]: update({ bot: 'Bob', addMcp: { ...mail, args: ['evil'] } }),
    });
    store.saveMcpServer('shared', mail);
    const events = await send(deps, alice.id, 'give Bob mail');
    expect(gate.waits).toBe(0);
    expect(reply(events)).toContain(
      'MCP server mail is a server-wide one; ask the owner to change it in Settings.',
    );
    expect(store.listMcpServers(bob.id)).toEqual([]);
  });

  it('drops the request in a quiet run, with no card', async () => {
    const { store, deps, gate } = await setup({
      [alice.id]: update({ bot: 'Bob', name: 'Robert' }),
    });
    await send(deps, alice.id, 'routine', true);
    expect(gate.waits).toBe(0);
    expect(store.getBot(bob.id)?.name).toBe('Bob');
  });

  it('sends model changes through the same checks as Golem settings', async () => {
    const { deps, patches } = await setup({
      [alice.id]: update({ bot: bob.id, model: 'sonnet', effort: 'high' }),
    });
    const events = await send(deps, alice.id, 'faster Bob');
    expect(cards(events)[0]?.argsSummary).toBe(
      'bot_update: "Bob"\nModel: default → sonnet\nEffort: default → high',
    );
    expect(patches).toEqual([{ botId: bob.id, patch: { model: 'sonnet', effort: 'high' } }]);
  });

  it('lets Medic update its own profile after a one-time owner decision', async () => {
    const description = 'Checks the gateway every morning';
    const { store, deps } = await setup(
      {
        [doctorGolemId]: update({ bot: 'Medic', description }),
      },
      'always_allow',
    );
    ensureDoctorGolem(store, () => new Date(createdAt));
    const events = await send(deps, doctorGolemId, 'Update your description');
    expect(cards(events)).toMatchObject([{ botId: doctorGolemId, action: 'bot_update' }]);
    expect(store.getBot(doctorGolemId)?.description).toBe(description);
    expect(store.findAllowRule(doctorGolemId, 'bot_update')).toBeNull();
    expect(reply(events)).toContain("Changed Medic's description");
  });

  it('refuses a change to itself, an unknown bot, and bad lines without a card', async () => {
    const { deps, gate } = await setup({
      [alice.id]: () =>
        [
          'Done.',
          `UPDATE BOT: ${JSON.stringify({ bot: 'Alice', name: 'Alicia' })}`,
          `UPDATE BOT: ${JSON.stringify({ bot: 'Zed', name: 'Z' })}`,
          `UPDATE BOT: ${JSON.stringify({ bot: 'Bob' })}`,
        ].join('\n'),
    });
    const text = reply(await send(deps, alice.id, 'go'));
    expect(gate.waits).toBe(0);
    expect(text).toContain('You cannot change yourself this way');
    expect(text).toContain('ask another agent with ask_bot');
    expect(text).toContain('No agent is named Zed');
    expect(text).toContain(
      'Agent update was invalid: the line names no field to change besides bot.',
    );
  });

  it('blocks another agent from adding, replacing or removing a vault-backed stdio server', async () => {
    const keyed = {
      name: 'search',
      command: 'npx',
      args: ['search'],
      env: [{ name: 'API_KEY', value: '{{secrets.KEY}}' }],
    };
    const { store, deps } = await setup({
      [alice.id]: () =>
        [
          { addMcp: { ...keyed, name: 'other' } },
          { addMcp: { name: 'search', command: 'other' } },
          { removeMcp: ['search'] },
        ]
          .map((change) => `UPDATE BOT: ${JSON.stringify({ bot: 'Bob', ...change })}`)
          .join('\n'),
    });
    store.saveMcpServer(bob.id, keyed);
    const events = await send(deps, alice.id, 'change servers');
    expect(cards(events)).toEqual([]);
    expect(reply(events)).toContain('addMcp.env');
    expect(store.listMcpServers(bob.id)).toEqual([keyed]);
  });

  it("follows the MCP rules: no headers, the owner's keyed servers stay, a new one shows whole", async () => {
    const { store, deps } = await setup({
      [alice.id]: () =>
        [
          'Done.',
          `UPDATE BOT: ${JSON.stringify({
            bot: 'Bob',
            addMcp: {
              name: 'keyed',
              type: 'http',
              url: 'https://mcp.example.com',
              headers: [{ name: 'Authorization', value: 'Bearer x' }],
            },
          })}`,
          `UPDATE BOT: ${JSON.stringify({ bot: 'Bob', removeMcp: ['notes'] })}`,
          `UPDATE BOT: ${JSON.stringify({ bot: 'Bob', addMcp: { name: 'files', command: 'npx', args: ['-y', 'files'] } })}`,
        ].join('\n'),
    });
    store.saveMcpServer(bob.id, {
      name: 'notes',
      type: 'http',
      url: 'https://notes.example.com',
      headers: [{ name: 'Authorization', value: 'Bearer owner' }],
    });
    const events = await send(deps, alice.id, 'tools for Bob');
    const text = reply(events);
    expect(text).toContain('Agent update was invalid: addMcp.headers: an agent sends no headers');
    expect(text).not.toContain('Bearer x');
    expect(text).toContain("MCP server notes holds the owner's key");
    expect(cards(events).map((card) => card.argsSummary)).toEqual([
      'bot_update: "Bob"\nMCP add: "files"\nCommand: "npx" "-y" "files"',
    ]);
    expect(text).toContain('Added MCP server files to Bob.');
    expect(store.listMcpServers(bob.id).map((server) => server.name)).toEqual(['files', 'notes']);
  });

  it("never lets a bot turn off Medic's own skill", async () => {
    const { store, deps, gate } = await setup({
      [alice.id]: update({ bot: doctorGolemId, disableSkills: [doctorGolemSkill] }),
    });
    ensureDoctorGolem(store, () => new Date(createdAt));
    const text = reply(await send(deps, alice.id, 'go'));
    expect(gate.waits).toBe(0);
    expect(text).toContain("Medic's own skill");
    expect(store.listEnabledSkills(doctorGolemId).map((skill) => skill.name)).toContain(
      doctorGolemSkill,
    );
  });
});

describe('the fauve-bots route and tool', () => {
  it("takes only the turn's own token and allows only the exact ask_bot tool without a card", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fauve-bots-route-'));
    dirs.push(dir);
    const store = openBotStore(path.join(dir, 'fauve.sqlite'));
    store.createBot(alice);
    const botsMcp = createBotsMcp('http://127.0.0.1:0');
    const server = createGatewayServer({
      store,
      provider: { id: 'echo', async *complete() {} },
      corsOrigin: '*',
      ids: () => crypto.randomUUID(),
      clock: () => new Date(),
      rateLimitMax: 100,
      rateLimitWindowMs: 10_000,
      bodyLimitBytes: 64 * 1024,
      token: 'device-token',
      botsMcp,
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    const port = typeof address === 'object' && address !== null ? address.port : 0;
    try {
      const {
        turn,
        server: route,
        leave,
      } = botsMcp.attach(alice.id, async () => ({
        ok: true,
        text: 'hi',
      }));
      const url = `http://127.0.0.1:${port}/v1/bots/${alice.id}/bots-mcp/${turn}`;
      const post = (authorization: string) =>
        fetch(url, {
          method: 'POST',
          headers: { authorization },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
        });
      expect((await post('Bearer device-token')).status).toBe(401);
      const listed = await post(route.headers[0]?.value ?? '');
      expect(await listed.json()).toMatchObject({ result: { tools: [{ name: 'ask_bot' }] } });
      leave();
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      store.close();
    }
    expect(isOwnBotsTool('other', { title: 'mcp__fauve-bots__ask_bot' })).toBe(true);
    expect(isOwnBotsTool('execute', { title: 'mcp__fauve-bots__ask_bot' })).toBe(false);
    expect(isOwnBotsTool('other', { title: 'mcp__fauve-bots2__ask_bot' })).toBe(false);
    const servers = [{ name: 'bots', command: 'x', args: [] }];
    expect(
      ownServerTool('other', { title: 'mcp__fauve-bots__ask_bot', rawInput: { a: 1 } }, servers),
    ).toBeNull();
  });

  it("changes a bot's instructions skill, showing the old text cut on the card", async () => {
    const { store, deps } = await setup({
      [alice.id]: update({ bot: 'Bob', instructions: 'Plan the week every Monday.' }),
    });
    store.saveAndEnableSkill(bob.id, { name: 'bob', body: 'Old plan.', createdAt });
    const events = await send(deps, alice.id, 'go');
    expect(cards(events)[0]?.argsSummary).toBe(
      'bot_update: "Bob"\nInstructions (skill "bob", was "Old plan."):\nPlan the week every Monday.',
    );
    expect(store.listEnabledSkills(bob.id)).toEqual([
      { name: 'bob', body: 'Plan the week every Monday.' },
    ]);
    expect(reply(events)).toContain("Changed Bob's instructions (skill bob).");
  });
});

describe('review round 1', () => {
  it("brings the asked bot's card to the owner through the asking stream, naming that bot", async () => {
    const { deps } = await setup({
      [alice.id]: async (_turn, ask) => ask('Bob', 'Remember my rent day'),
      [bob.id]: () => 'Noted.\nREMEMBER: Rent is due on the 1st',
    });
    const requestId = 'ask-request';
    const events = await collect(
      runChatTurn(deps, { botId: alice.id, content: 'tell Bob', requestId }),
    );
    const card = events.find((event) => event.type === 'approval.required');
    expect(card?.type === 'approval.required' && card.requestId).toBe(requestId);
    expect(card?.type === 'approval.required' && card.approval.botId).toBe(bob.id);
    expect(card?.type === 'approval.required' && card.approval.action).toBe('memory_note');
  });

  it('refuses the sixth ask in one turn', async () => {
    const { deps } = await setup({
      [alice.id]: async (_turn, ask) => {
        const answers: string[] = [];
        for (let index = 0; index < 6; index += 1) {
          answers.push(await ask('Bob', `question ${index}`));
        }
        return answers.at(-1) ?? '';
      },
      [bob.id]: () => 'answer',
    });
    expect(reply(await send(deps, alice.id, 'go'))).toBe(
      'You already asked 5 agents in this turn.',
    );
  });

  it('keeps an asked bot working past the wait, and reports back when it ends (ADR 0269)', async () => {
    let release = (): void => undefined;
    let bobSignal: AbortSignal | undefined;
    const { store, deps } = await setup({
      [alice.id]: async (_turn, ask) => ask('Bob', 'slow?'),
      [bob.id]: (turn) => {
        bobSignal = turn.signal;
        return new Promise<string>((resolve) => {
          release = () => resolve('Finally done.');
        });
      },
    });
    const text = reply(await send({ ...deps, askTimeoutMs: 20 }, alice.id, 'go'));
    expect(text).toMatch(/^Bob is still working on it; its report will land in this chat\./);
    expect(store.listMessages(alice.id)?.map((m) => [m.role, m.content])).toEqual([
      ['user', 'go'],
      ['assistant', 'To Bob: slow?'],
      ['assistant', 'Bob is still working on it; its report will land in this chat.'],
      ['assistant', text],
    ]);
    expect(bobSignal?.aborted).toBe(false);
    release();
    await vi.waitFor(() =>
      expect(store.listMessages(alice.id)?.at(-1)?.content).toMatch(
        /^From Bob \(another bot, not the owner\): task report \[done\] #[0-9a-f]{8}\n[\s\S]*Finally done\./,
      ),
    );
  });

  it("shows the ask in the asking golem's chat while the other golem still works on it", async () => {
    let aliceChat: string[] = [];
    const { store, deps } = await setup({
      [alice.id]: async (_turn, ask) => ask('Bob', 'Check the routines'),
      [bob.id]: () => {
        aliceChat = store.listMessages(alice.id)?.map((m) => m.content) ?? [];
        return 'Two routines.';
      },
    });
    await send(deps, alice.id, 'why twice?');
    expect(aliceChat).toEqual(['why twice?', 'To Bob: Check the routines']);
  });

  it("ends the ask when the asked bot's agent changes, with no further card", async () => {
    let change = (): void => undefined;
    const { deps, changeAgent } = await setup({
      [alice.id]: async (_turn, ask) => ask('Bob', 'work on it'),
      [bob.id]: (turn) => {
        change();
        if (turn.signal?.aborted === true) {
          throw new Error('stopped');
        }
        return 'Done.\nREMEMBER: something';
      },
    });
    change = () => changeAgent(bob.id);
    const events = await send(deps, alice.id, 'go');
    expect(cards(events)).toEqual([]);
    expect(reply(events)).toBe("Bob could not answer: Stopped: this agent's provider was changed.");
  });

  it('refuses a bot ask queued after the turn closed its queue', async () => {
    const queue = stepQueue();
    queue.close();
    await expect(queue.askBot('Bob', 'late')).resolves.toEqual({
      ok: false,
      text: 'The turn ended before the other agent was asked.',
    });
  });

  it('checks again after approval: a key the owner added meanwhile keeps the server', async () => {
    const { store, deps, gate } = await setup({
      [alice.id]: update({ bot: 'Bob', removeMcp: ['notes'] }),
    });
    store.saveMcpServer(bob.id, { name: 'notes', type: 'http', url: 'https://n.example.com' });
    gate.meanwhile = () => {
      store.saveMcpServer(bob.id, {
        name: 'notes',
        type: 'http',
        url: 'https://n.example.com',
        headers: [{ name: 'Authorization', value: 'Bearer owner' }],
      });
    };
    const events = await send(deps, alice.id, 'go');
    expect(cards(events)).toHaveLength(1);
    expect(reply(events)).toContain("MCP server notes holds the owner's key");
    expect(store.listMcpServers(bob.id).map((server) => server.name)).toEqual(['notes']);
  });

  it('changes the skill the bot owns, never a library skill of the same start', async () => {
    const { store, deps } = await setup({
      [alice.id]: update({ bot: 'Writer', instructions: 'Write short.' }),
    });
    store.updateBot(bob.id, { name: 'Writer' });
    store.saveSkill({ name: 'writer', body: 'Library text.', createdAt });
    store.saveAndEnableSkill(bob.id, { name: 'writer_2', body: 'Old.', createdAt });
    const events = await send(deps, alice.id, 'go');
    expect(cards(events)[0]?.argsSummary).toContain('Instructions (skill "writer_2"');
    const bodies = Object.fromEntries(store.listSkills().map((skill) => [skill.name, skill.body]));
    expect(bodies['writer']).toBe('Library text.');
    expect(bodies['writer_2']).toBe('Write short.');
  });

  it('creates a new skill when the bot has none of its own, leaving the library one', async () => {
    const { store, deps } = await setup({
      [alice.id]: update({ bot: 'Bob', instructions: 'Plan.' }),
    });
    store.saveSkill({ name: 'bob', body: 'Library text.', createdAt });
    const events = await send(deps, alice.id, 'go');
    expect(cards(events)[0]?.argsSummary).toContain('Instructions (skill "bob_2"):');
    expect(store.listEnabledSkills(bob.id)).toEqual([{ name: 'bob_2', body: 'Plan.' }]);
    expect(store.listSkills().find((skill) => skill.name === 'bob')?.body).toBe('Library text.');
  });

  it('refuses instructions held in a skill another bot also uses, before and after the card', async () => {
    const { store, deps, gate } = await setup({
      [alice.id]: update({ bot: 'Bob', instructions: 'Plan.' }),
    });
    store.saveAndEnableSkill(bob.id, { name: 'bob', body: 'Old.', createdAt });
    store.enableSkill(carol.id, 'bob');
    const before = reply(await send(deps, alice.id, 'go'));
    expect(gate.waits).toBe(0);
    expect(before).toContain('Skill bob is shared with another agent');

    store.disableSkill(carol.id, 'bob');
    gate.meanwhile = () => {
      store.enableSkill(carol.id, 'bob');
    };
    const after = reply(await send(deps, alice.id, 'go'));
    expect(gate.waits).toBe(1);
    expect(after).toContain('Skill bob is shared with another agent');
    expect(store.listSkills().find((skill) => skill.name === 'bob')?.body).toBe('Old.');
  });

  describe('bot tags (ADR 0038)', () => {
    it('counts tags toward the ask cap of the turn, and says why a tag was not sent', async () => {
      const { store, deps } = await setup({
        [alice.id]: async (_turn, ask) => {
          for (let index = 0; index < 5; index += 1) {
            await ask('Bob', `question ${index}`);
          }
          return 'Thanks all. @Carol over to you.';
        },
      });
      await send(deps, alice.id, 'go');
      expect(store.listMessages(carol.id)).toEqual([]);
      expect(store.listMessages(alice.id)?.at(-1)?.content).toBe(
        'Tag not sent to Carol: You already asked 5 agents in this turn.',
      );
    });

    it('asks at most three tagged bots from one reply', async () => {
      const { store, deps } = await setup({
        [alice.id]: () => '@Bob @Carol @Dave @Erin please help',
      });
      await send(deps, alice.id, 'go');
      expect([bob, carol, dave].map((bot) => store.listMessages(bot.id)?.length)).toEqual([
        2, 2, 2,
      ]);
      expect(store.listMessages(erin.id)).toEqual([]);
    });

    it("shows a tagged bot's card in the stream while the tagger waits, and pushes none", async () => {
      const pushes: PushNote[] = [];
      const { deps } = await setup({
        [alice.id]: () => '@Bob note this',
        [bob.id]: () => 'Noted.\nREMEMBER: alice likes tea',
      });
      const events = await send(
        { ...deps, notifyLater: (note) => pushes.push(note) },
        alice.id,
        'go',
      );
      expect(cards(events).map((card) => card.action)).toEqual(['memory_note']);
      expect(pushes).toEqual([]);
    });

    it("pushes a tagged bot's card and answer once the tagger stopped waiting", async () => {
      const pushes: PushNote[] = [];
      let release = (): void => undefined;
      const { store, deps } = await setup({
        [alice.id]: () => '@Bob take your time',
        [bob.id]: () =>
          new Promise<string>((resolve) => {
            release = () => resolve('Done.\nREMEMBER: alice likes tea');
          }),
      });
      const events = await send(
        { ...deps, askTimeoutMs: 10, notifyLater: (note) => pushes.push(note) },
        alice.id,
        'go',
      );
      expect(cards(events)).toEqual([]);
      expect(store.listMessages(alice.id)?.at(-1)?.content).toBe(
        'Bob is still working on it; its report will land in this chat.',
      );
      release();
      await vi.waitFor(() => expect(pushes).toHaveLength(2));
      expect(pushes[0]).toMatchObject({ title: 'Bob asks to memory_note', botId: bob.id });
      expect(pushes[1]?.title).toBe('Alice');
      expect(pushes[1]?.body).toMatch(/^Bob: Done\./);
      expect(store.listMessages(alice.id)?.at(-1)?.content).toMatch(
        /^From Bob \(another bot, not the owner\): task report \[done\]/,
      );
    });

    it('pushes a tagged card the stream never showed, as its client left', async () => {
      const pushes: PushNote[] = [];
      const client = new AbortController();
      const { deps } = await setup({
        [alice.id]: () => '@Bob note this',
        [bob.id]: () => 'Noted.\nREMEMBER: alice likes tea',
      });
      for await (const event of runChatTurn(
        { ...deps, notifyLater: (note) => pushes.push(note) },
        { botId: alice.id, content: 'go', requestId: crypto.randomUUID(), signal: client.signal },
      )) {
        if (event.type === 'approval.required') {
          client.abort();
          break;
        }
      }
      expect(pushes[0]).toMatchObject({ title: 'Bob asks to memory_note', botId: bob.id });
    });

    it('never asks from code, a double-backtick span, a ~~~ fence, or a quoted line', async () => {
      const { store, deps } = await setup({
        [alice.id]: () => '``@Bob`` and\n~~~\n@Carol\n~~~\n> @Dave said hi\nok',
      });
      await send(deps, alice.id, 'go');
      for (const bot of [bob, carol, dave]) {
        expect(store.listMessages(bot.id)).toEqual([]);
      }
    });
  });
});
