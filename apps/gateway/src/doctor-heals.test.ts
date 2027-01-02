import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileTextMaxLength, type ServerEvent } from '@fauve/shared';
import { afterEach, describe, expect, it } from 'vitest';
import type { BrowserDriver } from './browser-driver.js';
import { CodeSessions } from './coder.js';
import { runChatTurn, type ChatTurnDeps, type ChatTurnInput } from './chat-turn.js';
import type { ApprovalWaitResult, DecisionGate } from './decision-gate.js';
import { doctorGolemId, doctorGolemSkill, ensureDoctorGolem } from './doctor-golem.js';
import { botsInstruction, healthInstruction } from './model-context.js';
import type { ModelProvider, ModelTurn } from './echo-provider.js';
import { openBotStore, type BotStore } from './store.js';

const createdAt = '2026-11-09T10:00:00.000Z';
const mail = { id: '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6', name: 'Mail Watch', createdAt };
const chief = { id: '7a2d2f4b-8c3e-4d9f-8b21-22c3d4e5f607', name: 'Chief', createdAt };
const clock = (): Date => new Date('2026-11-09T10:01:00.000Z');

const dirs: string[] = [];
const stores: BotStore[] = [];
afterEach(async () => {
  stores.splice(0).forEach((store) => store.close());
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

class AutoGate implements DecisionGate {
  readonly cards: string[] = [];
  constructor(private readonly result: ApprovalWaitResult = 'approve_once') {}
  wait(): Promise<ApprovalWaitResult> {
    return Promise.resolve(this.result);
  }
  settle(): boolean {
    return false;
  }
  expireDue(): string[] {
    return [];
  }
}

async function setup(
  decision?: ApprovalWaitResult,
  extras: Partial<ChatTurnDeps> = {},
): Promise<{
  store: BotStore;
  gate: AutoGate;
  workspace: string;
  forgotten: string[];
  logs: string[];
  say: (
    botId: string,
    reply: string | (() => string),
    input?: Partial<ChatTurnInput>,
    onCard?: () => void,
  ) => Promise<{ content: string; turn: ModelTurn | undefined }>;
}> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-heal-'));
  dirs.push(dir);
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  stores.push(store);
  ensureDoctorGolem(store, clock);
  store.createBot(mail);
  store.createBot(chief);
  const workspace = path.join(dir, 'workspace');
  const gate = new AutoGate(decision);
  const forgotten: string[] = [];
  const logs: string[] = [];
  const browser = {
    status: (botId: string) => ({ botId, phase: 'running', profilePath: '', lastUrl: null }),
    forget: async (botId: string) => {
      forgotten.push(botId);
    },
  } as unknown as BrowserDriver;
  const say = async (
    botId: string,
    reply: string | (() => string),
    input?: Partial<ChatTurnInput>,
    onCard?: () => void,
  ) => {
    const turns: ModelTurn[] = [];
    const provider: ModelProvider = {
      id: 'openai-compatible',
      async *complete(turn) {
        turns.push(turn);
        yield typeof reply === 'string' ? reply : reply();
      },
    };
    const deps: ChatTurnDeps = {
      store,
      provider,
      ids: () => crypto.randomUUID(),
      clock,
      gate,
      workspaceRoot: workspace,
      admin: {
        store,
        root: dir,
        now: clock,
        newId: () => crypto.randomUUID(),
        settings: () => ({
          name: null,
          scheduler: true,
          orchestration: false,
          approvalTimeoutMs: 60000,
          browserBackend: 'auto',
        }),
        orchestrates: () => false,
      },
      deleteChannel: (id) => store.deleteChannel(id) !== null,
      deleteBot: async (target) => {
        store.deleteBot(target);
        return null;
      },
      browser,
      log: (line) => logs.push(line),
      ...extras,
    };
    const events: ServerEvent[] = [];
    for await (const event of runChatTurn(deps, {
      botId,
      content: 'check Mail Watch',
      requestId: crypto.randomUUID(),
      ...input,
    })) {
      events.push(event);
      if (event.type === 'approval.required') {
        gate.cards.push(event.approval.argsSummary);
        onCard?.();
      }
    }
    const done = events.find((event) => event.type === 'chat.done');
    return {
      content: done?.type === 'chat.done' ? done.assistantMessage.content : '',
      turn: turns[0],
    };
  };
  return { store, gate, workspace, forgotten, logs, say };
}

const update = (fields: Record<string, unknown>): string =>
  `On it.\nUPDATE BOT: ${JSON.stringify({ bot: 'Mail Watch', ...fields })}`;

describe('Medic self-edits', () => {
  const instructions = 'Report scheduler failures first.';
  const edit = update({ bot: doctorGolemId, instructions });

  it('updates its own instructions in a private chat, preserving the built-in skill', async () => {
    const { store, gate, say } = await setup('approve_once', { autonomous: () => true });
    const before = store.listEnabledSkills(doctorGolemId);
    const { content, turn } = await say(doctorGolemId, edit, { content: instructions });
    expect(turn?.context).toContain('edit yourself');
    expect(turn?.context).not.toContain('You cannot change yourself');
    expect(gate.cards).toHaveLength(1);
    expect(gate.cards[0]).toContain(instructions);
    expect(content).toContain("Changed Medic's instructions");
    expect(store.listEnabledSkills(doctorGolemId)).toEqual(
      expect.arrayContaining([...before, { name: 'medic', body: instructions }]),
    );
    expect(store.listMessages(doctorGolemId)?.filter((m) => m.role === 'assistant')).toHaveLength(
      1,
    );
  });

  it('can schedule and remove its own routine even as the only agent, after a rename', async () => {
    const { store, say } = await setup();
    store.deleteBot(mail.id);
    store.deleteBot(chief.id);
    store.updateBot(doctorGolemId, { name: 'Doc' });
    const addRoutine = { schedule: '0 8 * * *', prompt: 'Check gateway health' };
    const added = await say(doctorGolemId, update({ bot: 'Doc', addRoutine }));
    expect(added.turn?.context).toContain('UPDATE BOT:');
    expect(added.turn?.context).not.toContain('never on yourself');
    expect(added.content).toContain('Added a routine');
    const [routine] = store.listRoutines(doctorGolemId) ?? [];
    if (!routine) throw new Error('Medic did not save its routine');
    expect(routine).toMatchObject(addRoutine);
    const removed = await say(
      doctorGolemId,
      update({ bot: doctorGolemId, removeRoutines: [routine.id] }),
    );
    expect(removed.turn?.context).toContain(routine.id);
    expect(removed.content).toContain('Removed routine');
    expect(store.listRoutines(doctorGolemId)).toEqual([]);
  });

  it.each(['deny', 'expired'] as const)('leaves instructions alone on %s', async (decision) => {
    const { store, gate, say } = await setup(decision, { autonomous: () => true });
    const before = store.listEnabledSkills(doctorGolemId);
    await say(doctorGolemId, edit);
    expect(gate.cards).toHaveLength(1);
    expect(store.listEnabledSkills(doctorGolemId)).toEqual(before);
  });

  it('refuses indirect changes and disabling its built-in skill', async () => {
    const { store, gate, say } = await setup();
    const before = store.listEnabledSkills(doctorGolemId);
    for (const input of [
      { askedBy: chief.name },
      { channel: {} },
      { cardRun: true },
      { routine: true },
      { fromRoutine: true },
      { reaction: true },
      { wake: true },
    ] as const) {
      const { turn } = await say(doctorGolemId, edit, input);
      expect(turn?.context ?? '').not.toContain('edit yourself');
    }
    const refused = await say(
      doctorGolemId,
      update({ bot: 'Medic', disableSkills: [doctorGolemSkill] }),
    );
    expect(refused.content).toContain("Medic's own skill stays on");
    expect(gate.cards).toEqual([]);
    expect(store.listEnabledSkills(doctorGolemId)).toEqual(before);
  });

  it('rejects a stale self-edit if the owner changes the instructions while deciding', async () => {
    const { store, say } = await setup();
    const ownerSkill = { name: 'medic', body: 'Keep my changes.' };
    await say(doctorGolemId, edit, {}, () => {
      store.saveAndEnableSkill(doctorGolemId, { ...ownerSkill, createdAt });
    });
    expect(store.listEnabledSkills(doctorGolemId)).toContainEqual(ownerSkill);
  });
});

describe('Medic administration safeguards', () => {
  const change = 'Checking.\nADMIN: {"action":"gateway.update","data":{"scheduler":false}}';
  it('keeps administration out of peer, channel, card, routine and delegated turns', async () => {
    const { store, say, gate } = await setup();
    expect((await say(chief.id, change)).turn?.context).not.toContain('ADMIN:');
    for (const input of [
      { askedBy: chief.name },
      { routine: true },
      { channel: {} },
      { cardRun: true },
      { quiet: true },
    ] as const) {
      const { turn } = await say(doctorGolemId, change, input);
      expect(turn?.context ?? '').not.toContain('ADMIN:');
    }
    await say(doctorGolemId, change + '\nJust an example.');
    await say(doctorGolemId, change.replace('scheduler', 'autonomous'));
    await say(doctorGolemId, change.replace('gateway.update', 'unknown'));
    expect(gate.cards).toEqual([]);
    expect(store.readSettings().scheduler).toBeUndefined();
  });

  it('leaves permanent channel deletion to DELETE CHANNEL and rejects stale or unseen targets', async () => {
    const { store, say, gate } = await setup();
    const id = crypto.randomUUID();
    const create = () =>
      store.createChannel(
        { id, title: 'Private', participants: [], bearerId: mail.id, boardId: null, cardId: null },
        createdAt,
      );
    const archive = 'ADMIN: ' + JSON.stringify({ action: 'channel.archive', id });
    await say(doctorGolemId, () => {
      create();
      return archive;
    });
    await say(doctorGolemId, archive.replace('channel.archive', 'channel.delete'));
    await say(doctorGolemId, () => {
      store.editChannel(id, { title: 'Renamed' }, crypto.randomUUID(), createdAt);
      return archive;
    });
    expect(gate.cards).toEqual([]);
    expect(store.getChannel(id)).toMatchObject({ title: 'Renamed', state: 'active' });
  });

  it('rechecks the selected golem after approval before adding it to a board', async () => {
    const { store, say, gate } = await setup();
    const action = { action: 'board.create', data: { name: 'Launch', golemIds: [mail.id] } };
    const { content } = await say(doctorGolemId, 'ADMIN: ' + JSON.stringify(action), {}, () => {
      store.updateBot(mail.id, { name: 'Different role' });
    });
    expect(gate.cards[0]).toContain(mail.name);
    expect(content).toContain('target changed');
    expect(store.listBoards()).toHaveLength(0);
  });

  it('keeps a board when work starts during approval and refuses another deletion while running', async () => {
    const { store, say, gate } = await setup();
    const id = crypto.randomUUID();
    const card = crypto.randomUUID();
    store.createBoard(
      { id, name: 'Launch', description: '', context: '', autoRun: false },
      createdAt,
    );
    store.createCard(
      id,
      {
        id: card,
        title: 'Check',
        description: '',
        column: 'todo',
        priority: 'normal',
        golemId: mail.id,
        dependsOn: [],
      },
      createdAt,
    );
    const remove = 'ADMIN: ' + JSON.stringify({ action: 'board.delete', id });
    const { content } = await say(doctorGolemId, remove, {}, () => {
      store.startCardRun(id, card, createdAt);
    });
    expect(content).toContain('target changed');
    expect((await say(doctorGolemId, remove)).content).toContain('Stop running cards');
    expect(gate.cards).toHaveLength(1);
    expect(store.getCard(id, card)?.column).toBe('running');
  });

  it('administers golem membership, bearer, boards and settings through approved actions', async () => {
    const { store, say, gate } = await setup();
    const act = (...actions: unknown[]) =>
      say(
        doctorGolemId,
        'Checking.\n' + actions.map((action) => 'ADMIN: ' + JSON.stringify(action)).join('\n'),
      );
    await act(
      { action: 'channel.create', data: { title: 'Updates', bearerId: chief.id } },
      { action: 'board.create', data: { name: 'Project' } },
      { action: 'gateway.update', data: { scheduler: false } },
    );
    const id = store.listChannels()[0]?.id;
    const board = store.listBoards()[0]?.id;
    const coderDefaults = { target: 'unknown', binding: 'a'.repeat(64) };
    await act(
      { action: 'board.create', data: { name: 'Unverified', coderDefaults } },
      { action: 'board.update', id: board, data: { coderDefaults } },
    );
    expect(store.listBoards()).toHaveLength(1);
    expect(store.getBoard(board!)?.coderDefaults).toBeNull();
    expect(store.readSettings().scheduler).toBe(false);
    await act({ action: 'channel.update', id, data: { participants: [mail.id] } });
    await act(
      { action: 'channel.reassign', id, data: { bearerId: mail.id } },
      { action: 'board.update', id: board, data: { name: 'New project', golemIds: [chief.id] } },
    );
    expect(store.getChannelSummary(id ?? '')).toMatchObject({
      bearerId: mail.id,
      participants: [chief.id, mail.id],
    });
    expect(store.getBoard(board ?? '')).toMatchObject({
      name: 'New project',
      manualGolemIds: [chief.id],
    });
    const { content } = await act(
      { action: 'channel.archive', id },
      { action: 'board.delete', id: board },
    );
    expect(store.getChannelSummary(id ?? '')?.state).toBe('archived');
    expect(content).toContain('Deleted board');
    expect(store.listBoards()).toEqual([]);
    expect(gate.cards).toHaveLength(8);
  });
});

describe('Medic deletion safeguards', () => {
  const remove = 'Checking.\nDELETE BOT: {"bot":"Mail Watch"}';

  it('only accepts a deletion in a private owner turn of Medic', async () => {
    const { store, gate, say } = await setup();
    const other = await say(chief.id, remove);
    expect(other.turn?.context).not.toContain('DELETE BOT:');
    for (const input of [
      { askedBy: chief.name },
      { routine: true },
      { channel: {} },
      { cardRun: true },
    ] as const) {
      const { turn } = await say(doctorGolemId, remove, input);
      expect(turn?.context ?? '').not.toContain('DELETE BOT:');
    }
    expect(gate.cards).toEqual([]);
    expect(store.getBot(mail.id)).not.toBeNull();
  });

  it('keeps channels safe outside private owner requests and rejects unknown or misplaced targets', async () => {
    const { store, gate, say } = await setup();
    const id = crypto.randomUUID();
    store.createChannel(
      { id, title: 'Private', participants: [], bearerId: mail.id, boardId: null, cardId: null },
      createdAt,
    );
    const line = 'DELETE CHANNEL: ' + id;
    await say(chief.id, line);
    for (const input of [
      { askedBy: chief.name },
      { routine: true },
      { channel: {} },
      { cardRun: true },
      { quiet: true },
    ] as const) {
      const { turn } = await say(doctorGolemId, line, input);
      expect(turn?.context ?? '').not.toContain('DELETE CHANNEL:');
    }
    await say(doctorGolemId, line + '\nExample only.');
    await say(doctorGolemId, 'DELETE CHANNEL: Private');
    expect(gate.cards).toEqual([]);
    expect(store.getChannel(id)).not.toBeNull();
  });

  it('refuses self, shared or unknown targets, malformed and misplaced lines', async () => {
    const { store, gate, say } = await setup();
    const memberId = crypto.randomUUID();
    store.createMember({ id: memberId, name: 'Ana', createdAt });
    store.updateMember(memberId, { golemIds: [chief.id] });
    await say(
      doctorGolemId,
      [
        'DELETE BOT: {"bot":"Medic"}',
        'DELETE BOT: {"bot":"Chief"}',
        'DELETE BOT: {"bot":"Missing"}',
        'DELETE BOT: {"bot":"Mail Watch","force":true}',
        'DELETE BOT: {bad}',
      ].join('\n'),
    );
    await say(doctorGolemId, remove + '\nExample only.');
    expect(gate.cards).toEqual([]);
    expect(store.listBots()).toHaveLength(3);
  });

  it('keeps a golem renamed while its approval is pending', async () => {
    const { store, gate, say } = await setup();
    const { content } = await say(doctorGolemId, remove, {}, () => {
      store.updateBot(mail.id, { name: 'New name' });
    });
    expect(gate.cards).toHaveLength(1);
    expect(content).toContain('Cannot delete Mail Watch');
    expect(store.getBot(mail.id)?.name).toBe('New name');
  });

  it('keeps the golem when the card expires', async () => {
    const { store, say } = await setup('expired');
    const { content } = await say(doctorGolemId, remove);
    expect(content).toContain('Expired bot_delete for Mail Watch.');
    expect(store.getBot(mail.id)).not.toBeNull();
  });
});

describe('Medic tends any bot (ADR 0039)', () => {
  it("sees each bot's routines, MCP servers, workspace files, and browser", async () => {
    const { store, workspace, say } = await setup();
    store.insertRoutine({
      id: 'b1c2d3e4-0000-4000-8000-000000000001',
      botId: mail.id,
      name: 'Mail Watch',
      kind: 'cron',
      schedule: '*/30 * * * *',
      prompt: 'check mail',
      quiet: true,
      createdAt,
      nextRunAt: '2026-11-09T10:30:00.000Z',
    });
    store.saveMcpServer(mail.id, { name: 'gmail', command: 'npx', args: ['gmail-mcp'] });
    await mkdir(path.join(workspace, mail.id), { recursive: true });
    await writeFile(path.join(workspace, mail.id, 'notes.md'), 'hi');
    const { turn } = await say(doctorGolemId, 'Looks fine.');
    const context = turn?.context ?? '';
    expect(context).toContain('Agent health');
    expect(context).toContain('b1c2d3e4-0000-4000-8000-000000000001');
    expect(context).toContain('"*/30 * * * *"');
    expect(context).toContain('gmail');
    expect(context).toContain('notes.md');
    expect(context).toContain('browser running');
    const other = await say(chief.id, 'hello');
    expect(other.turn?.context ?? '').not.toContain('Agent health');
  });

  it('leaves a golem shared with a member out of its health view (ADR 0122)', async () => {
    const { store, say } = await setup();
    store.saveMcpServer(mail.id, { name: 'gmail', command: 'npx', args: ['gmail-mcp'] });
    const memberId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    store.createMember({ id: memberId, name: 'Ana', createdAt });
    store.updateMember(memberId, { golemIds: [mail.id] });
    const { turn } = await say(doctorGolemId, 'Looks fine.');
    const context = turn?.context ?? '';
    expect(context).toContain('Agent health');
    expect(context).not.toContain('gmail');
    expect(context).not.toContain(mail.id);
  });

  it('adds and removes a routine of another bot behind a card', async () => {
    const { store, gate, say } = await setup();
    const added = await say(
      doctorGolemId,
      update({ addRoutine: { schedule: '*/30 * * * *', prompt: 'check mail since the last run' } }),
    );
    expect(gate.cards[0]).toContain('Routine add: "*/30 * * * *" (cron, UTC), quiet');
    expect(added.content).toContain('Added a routine on "*/30 * * * *" to Mail Watch.');
    const routines = store.listRoutines(mail.id) ?? [];
    expect(routines).toHaveLength(1);
    expect(routines[0]).toMatchObject({ quiet: true, prompt: 'check mail since the last run' });
    expect(routines[0]?.nextRunAt).toBe('2026-11-09T10:30:00.000Z');
    const removed = await say(doctorGolemId, update({ removeRoutines: [routines[0]?.id] }));
    expect(removed.content).toContain('Removed routine');
    expect(store.listRoutines(mail.id)).toEqual([]);
  });

  it("writes and deletes a file in another bot's workspace, and closes its browser", async () => {
    const { workspace, forgotten, say } = await setup();
    const wrote = await say(
      doctorGolemId,
      update({ writeFile: { path: 'config/rules.md', content: 'Only urgent mail.' } }),
    );
    expect(wrote.content).toContain('Wrote config/rules.md in Mail Watch');
    expect(await readFile(path.join(workspace, mail.id, 'config/rules.md'), 'utf8')).toBe(
      'Only urgent mail.',
    );
    const deleted = await say(
      doctorGolemId,
      update({ deleteFiles: ['config/rules.md'], closeBrowser: true }),
    );
    expect(deleted.content).toContain('Deleted config/rules.md from Mail Watch');
    expect(deleted.content).toContain("Closed Mail Watch's browser.");
    expect(forgotten).toEqual([mail.id]);
  });

  it('refuses health changes from other bots, and bad schedules, ids, and paths, with no card', async () => {
    const { gate, say } = await setup();
    const fromChief = await say(chief.id, update({ closeBrowser: true }));
    expect(fromChief.content).toContain('Only Medic');
    const badCron = await say(
      doctorGolemId,
      update({ addRoutine: { schedule: 'often', prompt: 'x' } }),
    );
    expect(badCron.content).toContain('invalid schedule');
    const unknown = await say(
      doctorGolemId,
      update({ removeRoutines: ['b1c2d3e4-0000-4000-8000-000000000009'] }),
    );
    expect(unknown.content).toContain('has no routine');
    const escape = await say(
      doctorGolemId,
      update({ writeFile: { path: '../other/x.md', content: 'x' } }),
    );
    expect(escape.content).toContain(
      "Agent update was invalid: writeFile.path: outside Mail Watch's workspace.",
    );
    const missing = await say(doctorGolemId, update({ deleteFiles: ['nope.md'] }));
    expect(missing.content).toContain('has no file nope.md');
    expect(gate.cards).toEqual([]);
  });
});

const lastSent = (turn: ModelTurn | undefined): string => turn?.messages.at(-1)?.content ?? '';

describe('a refused UPDATE BOT line says why, and the golem hears it (ADR 0261)', () => {
  it('names the field and the limit of an over-long file, never its content, with no card', async () => {
    const { gate, logs, say } = await setup();
    const content = `SECRET-${'x'.repeat(fileTextMaxLength - 6)}`;
    const refused = await say(
      doctorGolemId,
      update({ writeFile: { path: 'config/rules.md', content } }),
    );
    const reason = `writeFile.content: ${String(fileTextMaxLength + 1)} characters, at most ${String(fileTextMaxLength)}`;
    expect(refused.content).toContain(`Agent update was invalid: ${reason}.`);
    expect(refused.content).not.toContain('SECRET');
    expect(logs.some((line) => line.includes(reason))).toBe(true);
    expect(logs.join('\n')).not.toContain('SECRET');
    expect(gate.cards).toEqual([]);
  });

  it('writes a file at the new limit, the 463 characters of 2026-12-08 included', async () => {
    const { gate, workspace, say } = await setup();
    const short = await say(
      doctorGolemId,
      update({ writeFile: { path: 'notes.md', content: 'n'.repeat(463) } }),
    );
    expect(short.content).toContain('Wrote notes.md in Mail Watch');
    const whole = 'y'.repeat(fileTextMaxLength);
    const written = await say(
      doctorGolemId,
      update({ writeFile: { path: 'config/rules.md', content: whole } }),
    );
    expect(written.content).toContain(
      `Wrote config/rules.md in Mail Watch's workspace (${String(fileTextMaxLength)} bytes).`,
    );
    expect(gate.cards.at(-1)).toContain(JSON.stringify(whole));
    expect(await readFile(path.join(workspace, mail.id, 'config/rules.md'), 'utf8')).toBe(whole);
  });

  it('feeds the reason back to the golem that sent the line, on its next turn, once', async () => {
    const { say } = await setup();
    await say(
      doctorGolemId,
      update({ writeFile: { path: 'a.md', content: 'z'.repeat(fileTextMaxLength + 37) } }),
    );
    const next = await say(doctorGolemId, 'Let me fix that.');
    const note = lastSent(next.turn);
    expect(note).toContain('Fauve did not apply UPDATE BOT lines of your last reply');
    expect(note).toContain(
      `Agent update was invalid: writeFile.content: ${String(fileTextMaxLength + 37)} characters, at most ${String(fileTextMaxLength)}.`,
    );
    expect(note).toContain('fix the line');
    expect(note).not.toContain('zzzz');
    expect(note.endsWith('check Mail Watch')).toBe(true);
    expect(lastSent((await say(chief.id, 'Hello.')).turn)).not.toContain('Fauve did not apply');
    expect(lastSent((await say(doctorGolemId, 'Hello.')).turn)).not.toContain(
      'Fauve did not apply',
    );
  });

  it('feeds back a refusal after the parse too, and a line that applied hears nothing', async () => {
    const { say } = await setup();
    await say(doctorGolemId, update({ deleteFiles: ['nope.md'] }));
    expect(lastSent((await say(doctorGolemId, 'ok')).turn)).toContain(
      'Mail Watch has no file nope.md.',
    );
    await say(doctorGolemId, update({ writeFile: { path: 'ok.md', content: 'fine' } }));
    expect(lastSent((await say(doctorGolemId, 'ok')).turn)).not.toContain('Fauve did not apply');
  });

  it('says why a line that is not JSON, or one line too many, changed nothing', async () => {
    const { gate, say } = await setup();
    const broken = await say(doctorGolemId, 'On it.\nUPDATE BOT: {"bot": "Mail Watch", secret}');
    expect(broken.content).toContain(
      'Agent update was invalid: the line is not valid JSON; write one JSON object after UPDATE BOT: on one line.',
    );
    expect(broken.content).not.toContain('secret');
    const many = await say(
      doctorGolemId,
      [
        'On it.',
        ...Array.from({ length: 6 }, () => update({ closeBrowser: true }).split('\n')[1]),
      ].join('\n'),
    );
    expect(many.content).toContain(
      'Agent update was invalid: 6 UPDATE BOT lines, at most 5 in one reply.',
    );
    expect(lastSent((await say(doctorGolemId, 'ok')).turn)).toContain('6 UPDATE BOT lines');
    expect(gate.cards).toEqual([]);
  });

  it('tells every golem to wait for Changed and to fix and resend a refused line', () => {
    for (const autonomous of [false, true]) {
      const text = botsInstruction(autonomous);
      expect(text).toContain('Never claim a change before you see "Changed" for it.');
      expect(text).toContain('read it, fix the line, and send it again');
      expect(healthInstruction(autonomous)).toContain(
        `(at most ${String(fileTextMaxLength)} characters; it replaces the file)`,
      );
    }
  });
});

it('administers plugin definitions, activation and grants with separate stale-safe decisions', async () => {
  const { store, say, gate } = await setup();
  const line = (action: string, data?: unknown) =>
    'ADMIN: ' +
    JSON.stringify({
      action: 'plugin.' + action,
      id: action === 'install' ? undefined : 'agenda',
      data,
    });
  await say(doctorGolemId, line('install', 'agenda'));
  const current = () => store.userPlugins.read('agenda')!;
  expect(current().grants).toEqual([]);
  await say(doctorGolemId, line('update', { name: 'Planning' }));
  expect(current().manifest.name).toBe('Planning');
  await say(doctorGolemId, line('grant', { botId: chief.id, allow: true }));
  expect(current().grants).toEqual([chief.id]);
  await say(doctorGolemId, line('enable', false));
  expect(current().enabled).toBe(false);
  await say(doctorGolemId, line('delete'), {}, () => {
    store.userPlugins.change({
      type: 'enable',
      pluginId: 'agenda',
      revision: current().revision,
      enabled: true,
    });
  });
  expect(current().enabled).toBe(true);
  await say(doctorGolemId, line('delete'));
  expect(current()).toBeNull();
  expect(gate.cards).toHaveLength(6);
});
it('does not install a denied or invalid plugin', async () => {
  const { gate, store, say } = await setup('deny');
  await say(doctorGolemId, 'ADMIN: {"action":"plugin.install","data":"agenda"}');
  await say(doctorGolemId, 'ADMIN: {"action":"plugin.install","data":{"script":"foo"}}');
  expect(gate.cards).toHaveLength(1);
  expect(store.userPlugins.list()).toEqual([]);
});

describe('board Coder settings in chat', () => {
  async function project(decision?: ApprovalWaitResult) {
    const root = await mkdtemp(path.join(tmpdir(), 'board-coder-'));
    dirs.push(root);
    await mkdir(path.join(root, 'private/mini/.git'), { recursive: true });
    const targets = ['mini', 'work'].map((id) => ({
      id,
      project: 'Kuro',
      machine: id,
      location: 'gateway' as const,
      directory: path.join(root, 'private', id),
      agent: 'codex',
      model: 'default-model',
      adapter: { command: process.execPath, args: ['secret-argument'] },
    }));
    const codeSessions = new CodeSessions(targets, '', tmpdir());
    const state = await setup(decision, { codeSessions, autonomous: () => true });
    const { store } = state;
    store.writeSettings({ companionId: chief.id });
    store.updateBot(mail.id, { capabilities: ['board'] });
    const id = crypto.randomUUID();
    store.createBoard(
      { id, name: 'Kuro', description: '', context: '', autoRun: false },
      createdAt,
    );
    const change = (coderDefaults: unknown, fields = {}) =>
      'ADMIN: ' +
      JSON.stringify({ action: 'board.update', id, data: { coderDefaults, ...fields } });
    return { ...state, id, targets, change, saved: () => store.getBoard(id)?.coderDefaults };
  }

  it('pins, edits, switches and clears defaults with a one-time decision, without sending paths to the model', async () => {
    const { say, change, gate, saved } = await project('always_allow');
    const first = await say(
      chief.id,
      change({ target: 'mini', model: 'custom', effort: 'high', tmux: true, useHarness: false }),
    );
    expect(first.turn?.context).toContain('coderDefaults');
    expect(first.turn?.context).not.toContain('/private/mini');
    expect(first.turn?.context).not.toContain('secret-argument');
    expect(first.content).not.toContain('ADMIN:');
    expect(gate.cards[0]).toContain('Kuro');
    expect(gate.cards[0]).toContain('codex');
    expect(saved()).toMatchObject({
      target: 'mini',
      binding: expect.stringMatching(/^[a-f0-9]{64}$/),
      model: 'custom',
      effort: 'high',
      tmux: true,
      useHarness: false,
    });
    const second = await say(mail.id, change({ effort: 'low', model: null }));
    expect(second.turn?.context).toContain('"effort":"high"');
    expect(second.turn?.context).not.toContain(saved()!.binding);
    expect(saved()).toEqual({
      target: 'mini',
      binding: expect.any(String),
      effort: 'low',
      tmux: true,
      useHarness: false,
    });
    expect(gate.cards.join()).not.toContain('merges pull requests');
    const third = await say(chief.id, change({ ship: true }));
    expect(third.turn?.context).toContain('only when the owner asks');
    expect(gate.cards.at(-1)).toContain('ships and merges pull requests');
    expect(saved()).toMatchObject({ target: 'mini', ship: true, effort: 'low' });
    await say(doctorGolemId, change({ target: 'work' }));
    expect(saved()).toEqual({ target: 'work', binding: expect.any(String) });
    await say(chief.id, change(null));
    expect(saved()).toBeNull();
    expect(gate.cards).toHaveLength(5);
  });

  it('creates a configured board from an owner phone and stops if the phone is revoked', async () => {
    const { say, store, change, gate, saved } = await project();
    const sourceDeviceId = crypto.randomUUID();
    store.insertDevice(
      {
        id: sourceDeviceId,
        name: 'Phone',
        platform: 'ios',
        role: 'node',
        createdAt,
        revokedAt: null,
        lastSeenAt: null,
      },
      'a'.repeat(64),
    );
    const create =
      'ADMIN: ' +
      JSON.stringify({
        action: 'board.create',
        data: { name: 'Mobile', coderDefaults: { target: 'work', effort: 'high' } },
      });
    await say(mail.id, create, { sourceDeviceId });
    expect(gate.cards).toHaveLength(0);
    await say(chief.id, create, {
      sourceDeviceId,
      content: 'Create Mobile with work as Coder destination',
    });
    expect(store.listBoards().find((b) => b.name === 'Mobile')?.coderDefaults).toMatchObject({
      target: 'work',
      effort: 'high',
    });
    await say(chief.id, change({ target: 'mini' }), { sourceDeviceId }, () => {
      store.revokeDevice(sourceDeviceId, createdAt);
    });
    expect(saved()).toBeNull();
    expect(gate.cards).toHaveLength(2);
  });

  it('does not silently rebind an edited shortcut during a partial change', async () => {
    const { say, change, targets, saved, gate } = await project();
    await say(chief.id, change({ target: 'mini', effort: 'low' }));
    const original = saved();
    targets[0]!.directory = '/replacement';
    await say(chief.id, change({ effort: 'high' }));
    expect(saved()).toEqual(original);
    expect(gate.cards).toHaveLength(1);
    await say(chief.id, change({ target: 'mini', effort: 'high' }));
    expect(gate.cards[1]).toContain('/replacement');
    expect(saved()?.binding).not.toEqual(original?.binding);
  });

  it('rejects forged destinations, broader powers and indirect requests', async () => {
    const { say, change, gate, saved } = await project();
    for (const patch of [
      { target: 'unknown' },
      { target: 'mini', binding: 'a'.repeat(64) },
      { target: 'mini', directory: '/tmp' },
      { effort: 'high' },
      {},
    ])
      await say(chief.id, change(patch));
    const valid = change({ target: 'mini' });
    await say(chief.id, change({ target: 'mini' }, { autoRun: true }));
    await say(chief.id, 'ADMIN: {"action":"gateway.update","data":{"scheduler":false}}');
    for (const input of [
      { routine: true },
      { askedBy: chief.name },
      { cardRun: true },
      { quiet: true },
      { channel: {} },
      { sourceDeviceId: crypto.randomUUID() },
    ]) {
      const { turn } = await say(mail.id, valid, input);
      expect(turn?.context ?? '').not.toContain('ADMIN: {"action":"board.update"');
    }
    expect(gate.cards).toHaveLength(0);
    expect(saved()).toBeNull();
  });

  it('respects denial and checks the board, destination and capability again after approval', async () => {
    const denied = await project('deny');
    await denied.say(chief.id, denied.change({ target: 'mini' }));
    expect(denied.gate.cards).toHaveLength(1);
    expect(denied.saved()).toBeNull();
    const { say, change, store, gate, targets, id, saved } = await project();
    const valid = change({ target: 'mini' });
    await say(chief.id, valid, {}, () => {
      store.updateBoard(id, { name: 'Renamed' }, createdAt);
    });
    await say(chief.id, valid, {}, () => {
      targets[0]!.directory = '/changed';
    });
    await say(mail.id, valid, {}, () => {
      store.updateBot(mail.id, { capabilities: [] });
    });
    expect(gate.cards).toHaveLength(3);
    expect(saved()).toBeNull();
  });
});
