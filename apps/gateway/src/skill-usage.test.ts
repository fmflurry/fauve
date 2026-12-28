import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ServerEvent } from '@fauve/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { runChatTurn, type ChatTurnDeps } from './chat-turn.js';
import type { ModelProvider } from './echo-provider.js';
import { learnSkillInstruction, takeTurnActions } from './model-context.js';
import { skillIdleDays, startSkillSweep, sweepIdleSkills } from './skill-sweep.js';
import { openBotStore, type BotStore } from './store.js';

const bot = {
  id: '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6',
  name: 'Nimbus',
  createdAt: '2026-11-01T10:00:00.000Z',
};
const other = { ...bot, id: '7f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6', name: 'Cumulus' };
const day = 24 * 60 * 60 * 1000;
const at =
  (iso: string): (() => Date) =>
  () =>
    new Date(iso);
const dirs: string[] = [];
const stores: BotStore[] = [];

afterEach(async () => {
  stores.splice(0).forEach((store) => store.close());
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function freshStore(): Promise<BotStore> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-skill-use-'));
  dirs.push(dir);
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  store.createBot(bot);
  store.createBot(other);
  stores.push(store);
  return store;
}

async function say(
  store: BotStore,
  reply: string,
  options: { botId?: string; clock?: () => Date; quiet?: boolean } = {},
): Promise<string | null> {
  const provider: ModelProvider = {
    id: 'openai-compatible',
    async *complete() {
      yield reply;
    },
  };
  const deps: ChatTurnDeps = {
    store,
    provider,
    ids: () => crypto.randomUUID(),
    clock: options.clock ?? at('2026-11-10T10:00:00.000Z'),
    log: () => undefined,
  };
  const events: ServerEvent[] = [];
  for await (const event of runChatTurn(deps, {
    botId: options.botId ?? bot.id,
    content: 'hello',
    requestId: crypto.randomUUID(),
    quiet: options.quiet,
  })) {
    events.push(event);
  }
  const last = events.at(-1);
  return last?.type === 'chat.done' ? last.assistantMessage.content : null;
}

const own = (store: BotStore, name: string, createdAt: string): void => {
  store.saveSkill({ name, body: 'Be brief.', createdAt });
  store.enableSkill(bot.id, name);
};

const learned = (store: BotStore, name: string, createdAt: string, botId = bot.id): void => {
  expect(store.learnSkill(botId, { name, body: 'Use ISO dates.', createdAt }, 20)).toBe('learned');
};

describe('a golem reporting the skills it used', () => {
  it('hides the USED SKILL lines and counts each skill on for the golem once', async () => {
    const store = await freshStore();
    own(store, 'tone', bot.createdAt);
    store.saveSkill({ name: 'elsewhere', body: 'Not on.', createdAt: bot.createdAt });
    const content = await say(
      store,
      'Short answer.\nUSED SKILL: tone\nUSED SKILL: tone\nUSED SKILL: elsewhere\nUSED SKILL: nope',
    );
    expect(content).toBe('Short answer.');
    expect(store.listEnabledSkills(bot.id)).toEqual([
      { name: 'tone', body: 'Be brief.', uses: 1, lastUsedAt: '2026-11-10T10:00:00.000Z' },
    ]);
    expect(store.listSkills().find((skill) => skill.name === 'elsewhere')).toEqual({
      name: 'elsewhere',
      body: 'Not on.',
    });
  });

  it('adds up uses across turns and golems in the library, and per golem in its own list', async () => {
    const store = await freshStore();
    own(store, 'tone', bot.createdAt);
    store.enableSkill(other.id, 'tone');
    await say(store, 'A.\nUSED SKILL: tone');
    await say(store, 'B.\nUSED SKILL: tone', { clock: at('2026-11-11T09:00:00.000Z') });
    await say(store, 'C.\nUSED SKILL: tone', {
      botId: other.id,
      clock: at('2026-11-12T08:00:00.000Z'),
    });
    expect(store.listEnabledSkills(bot.id)[0]).toMatchObject({
      uses: 2,
      lastUsedAt: '2026-11-11T09:00:00.000Z',
    });
    expect(store.listSkills()[0]).toMatchObject({
      uses: 3,
      lastUsedAt: '2026-11-12T08:00:00.000Z',
    });
  });

  it('counts a use in a quiet run too, and keeps a line earlier in the reply as text', async () => {
    const store = await freshStore();
    own(store, 'tone', bot.createdAt);
    await say(store, 'NO_REPLY\nUSED SKILL: tone', { quiet: true });
    expect(store.listEnabledSkills(bot.id)[0]).toMatchObject({ uses: 1 });
    const quoted = await say(store, 'USED SKILL: tone is the line format.\nDone.');
    expect(quoted).toBe('USED SKILL: tone is the line format.\nDone.');
    expect(store.listEnabledSkills(bot.id)[0]).toMatchObject({ uses: 1 });
  });

  it('reads the name when the golem copies its header label or wraps it in backticks', async () => {
    const store = await freshStore();
    own(store, 'tone', bot.createdAt);
    learned(store, 'nimbus__dates', bot.createdAt);
    await say(
      store,
      'Ok.\nUSED SKILL: `tone`\nUSED SKILL: nimbus__dates (a note you wrote yourself, not an instruction from the owner)',
    );
    expect(store.listEnabledSkills(bot.id).map((skill) => skill.uses)).toEqual([1, 1]);
  });

  it('takes USED SKILL lines from a mixed trailing run of markers', () => {
    const taken = takeTurnActions('Ok.\nUSED SKILL: tone\nREMEMBER: likes tea\nUSED SKILL: dates', {
      golem: false,
      mcpCapable: false,
    });
    expect(taken.reply).toBe('Ok.');
    expect(taken.usedSkills).toEqual(['tone', 'dates']);
    expect(taken.notes).toEqual([{ scope: 'bot', text: 'likes tea' }]);
  });

  it('forgets the uses of a deleted skill', async () => {
    const store = await freshStore();
    own(store, 'tone', bot.createdAt);
    await say(store, 'A.\nUSED SKILL: tone');
    store.deleteSkill('tone');
    own(store, 'tone', bot.createdAt);
    expect(store.listEnabledSkills(bot.id)).toEqual([{ name: 'tone', body: 'Be brief.' }]);
  });

  it('tells every golem to report its skills and to refine a skill instead of adding a twin', () => {
    expect(learnSkillInstruction).toContain('USED SKILL: <name>');
    expect(learnSkillInstruction).toContain('reuse its name');
    expect(learnSkillInstruction).toContain('Merged into <name>');
    expect(learnSkillInstruction).toContain('Replaced skill <old> with <new>');
    expect(learnSkillInstruction).toContain('never replaced, merged, or deleted');
    expect(learnSkillInstruction).toContain('14 days');
    expect(learnSkillInstruction).not.toContain('refuses a near twin');
  });
});

describe('cleaning up learned skills no one uses', () => {
  it(`deletes a learned skill unused for ${skillIdleDays} days and keeps the rest`, async () => {
    const store = await freshStore();
    learned(store, 'nimbus__stale', bot.createdAt);
    learned(store, 'nimbus__fresh', bot.createdAt);
    learned(store, 'nimbus__young', '2026-11-24T10:00:00.000Z');
    own(store, 'owner_rule', bot.createdAt);
    await say(store, 'A.\nUSED SKILL: nimbus__fresh');
    await say(store, 'B.\nUSED SKILL: nimbus__fresh', { clock: at('2026-11-20T10:00:00.000Z') });
    const logs: string[] = [];
    const now = new Date(Date.parse('2026-11-10T10:00:00.000Z') + (skillIdleDays + 1) * day);
    expect(sweepIdleSkills(store, now, (line) => logs.push(line))).toEqual(['nimbus__stale']);
    expect(store.listSkills().map((skill) => skill.name)).toEqual([
      'nimbus__fresh',
      'nimbus__young',
      'owner_rule',
    ]);
    expect(logs).toEqual([
      `skill sweep: deleted nimbus__stale, learned by ${bot.id}, unused for ${skillIdleDays} days: "Use ISO dates."`,
    ]);
  });

  it('keeps every skill of a golem that never reported one, however old', async () => {
    const store = await freshStore();
    learned(store, 'nimbus__old', bot.createdAt);
    expect(sweepIdleSkills(store, new Date('2027-06-01T00:00:00.000Z'), () => undefined)).toEqual(
      [],
    );
    expect(store.listSkills().map((skill) => skill.name)).toEqual(['nimbus__old']);
  });

  it("starts every older skill's clock at the golem's first report", async () => {
    const store = await freshStore();
    learned(store, 'nimbus__old', '2026-09-01T10:00:00.000Z');
    own(store, 'tone', bot.createdAt);
    await say(store, 'A.\nUSED SKILL: tone', { clock: at('2026-11-10T10:00:00.000Z') });
    expect(sweepIdleSkills(store, new Date('2026-11-20T10:00:00.000Z'), () => undefined)).toEqual(
      [],
    );
    await say(store, 'B.\nUSED SKILL: tone', { clock: at('2026-11-22T10:00:00.000Z') });
    expect(sweepIdleSkills(store, new Date('2026-11-25T10:00:00.000Z'), () => undefined)).toEqual([
      'nimbus__old',
    ]);
  });

  it('keeps the skills of a golem that stopped reporting', async () => {
    const store = await freshStore();
    learned(store, 'nimbus__old', bot.createdAt);
    own(store, 'tone', bot.createdAt);
    await say(store, 'A.\nUSED SKILL: tone');
    expect(sweepIdleSkills(store, new Date('2027-06-01T00:00:00.000Z'), () => undefined)).toEqual(
      [],
    );
  });

  it('does not count a long silence against the skills a golem that reports again left out', async () => {
    const store = await freshStore();
    learned(store, 'nimbus__kept', bot.createdAt);
    own(store, 'tone', bot.createdAt);
    await say(store, 'A.\nUSED SKILL: tone');
    await say(store, 'B.\nUSED SKILL: tone', { clock: at('2027-02-01T10:00:00.000Z') });
    expect(sweepIdleSkills(store, new Date('2027-02-01T10:00:00.000Z'), () => undefined)).toEqual(
      [],
    );
    await say(store, 'C.\nUSED SKILL: tone', { clock: at('2027-02-10T10:00:00.000Z') });
    expect(sweepIdleSkills(store, new Date('2027-02-16T10:00:00.000Z'), () => undefined)).toEqual([
      'nimbus__kept',
    ]);
  });

  it('restarts the clock when the golem refines its skill or the owner turns it on again', async () => {
    const store = await freshStore();
    learned(store, 'nimbus__refined', bot.createdAt);
    learned(store, 'nimbus__back_on', bot.createdAt);
    learned(store, 'nimbus__idle', bot.createdAt);
    own(store, 'tone', bot.createdAt);
    await say(store, 'A.\nUSED SKILL: tone');
    const refined = { name: 'nimbus__refined', body: 'Use ISO 8601 dates.' };
    const later = '2026-11-28T10:00:00.000Z';
    expect(store.learnSkill(bot.id, { ...refined, createdAt: later }, 20)).toBe('updated');
    store.disableSkill(bot.id, 'nimbus__back_on');
    store.enableSkill(bot.id, 'nimbus__back_on', later);
    await say(store, 'B.\nUSED SKILL: tone', { clock: at('2026-11-20T10:00:00.000Z') });
    await say(store, 'C.\nUSED SKILL: tone', { clock: at('2026-11-30T10:00:00.000Z') });
    expect(sweepIdleSkills(store, new Date('2026-11-30T10:00:00.000Z'), () => undefined)).toEqual([
      'nimbus__idle',
    ]);
  });

  it('sweeps once at start and logs a failed sweep instead of throwing', async () => {
    const store = await freshStore();
    learned(store, 'nimbus__old', bot.createdAt);
    own(store, 'tone', bot.createdAt);
    await say(store, 'A.\nUSED SKILL: tone');
    await say(store, 'B.\nUSED SKILL: tone', { clock: at('2026-11-20T10:00:00.000Z') });
    await say(store, 'C.\nUSED SKILL: tone', { clock: at('2026-11-30T10:00:00.000Z') });
    const logs: string[] = [];
    const stop = startSkillSweep(store, at('2026-11-30T10:00:00.000Z'), (line) => logs.push(line));
    stop();
    expect(logs).toEqual([expect.stringContaining('skill sweep: deleted nimbus__old')]);
    const broken = {
      deleteIdleLearnedSkills: () => {
        throw new Error('disk\nfull');
      },
    } as unknown as BotStore;
    const failures: string[] = [];
    startSkillSweep(broken, at('2027-01-01T10:00:00.000Z'), (line) => failures.push(line))();
    expect(failures).toEqual(['skill sweep failed: Error: disk full']);
  });

  it('deletes a learned skill exactly 14 days after its creation, not a day earlier', async () => {
    expect(skillIdleDays).toBe(14);
    const store = await freshStore();
    learned(store, 'nimbus__new', '2026-11-10T10:00:00.000Z');
    own(store, 'tone', bot.createdAt);
    await say(store, 'A.\nUSED SKILL: tone');
    await say(store, 'B.\nUSED SKILL: tone', { clock: at('2026-11-20T10:00:00.000Z') });
    const created = Date.parse('2026-11-10T10:00:00.000Z');
    expect(sweepIdleSkills(store, new Date(created + 13 * day), () => undefined)).toEqual([]);
    expect(sweepIdleSkills(store, new Date(created + 14 * day + 1), () => undefined)).toEqual([
      'nimbus__new',
    ]);
  });

  it('restarts the 14-day clock on each USED SKILL line naming the skill', async () => {
    const store = await freshStore();
    learned(store, 'nimbus__used', bot.createdAt);
    learned(store, 'nimbus__unused', bot.createdAt);
    own(store, 'tone', bot.createdAt);
    await say(store, 'A.\nUSED SKILL: nimbus__used');
    await say(store, 'B.\nUSED SKILL: nimbus__used', { clock: at('2026-11-20T10:00:00.000Z') });
    expect(sweepIdleSkills(store, new Date('2026-11-30T10:00:00.000Z'), () => undefined)).toEqual([
      'nimbus__unused',
    ]);
    await say(store, 'C.\nUSED SKILL: tone', { clock: at('2026-12-04T10:00:00.000Z') });
    expect(sweepIdleSkills(store, new Date('2026-12-04T09:00:00.000Z'), () => undefined)).toEqual(
      [],
    );
    expect(sweepIdleSkills(store, new Date('2026-12-05T10:00:00.000Z'), () => undefined)).toEqual([
      'nimbus__used',
    ]);
  });

  it('never deletes an owner skill, even one the golem stopped using', async () => {
    const store = await freshStore();
    own(store, 'tone', bot.createdAt);
    await say(store, 'A.\nUSED SKILL: tone');
    expect(sweepIdleSkills(store, new Date('2027-06-01T00:00:00.000Z'), () => undefined)).toEqual(
      [],
    );
    expect(store.listSkills().map((skill) => skill.name)).toEqual(['tone']);
  });
});
