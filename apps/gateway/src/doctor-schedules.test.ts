import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chefGolemId, type ServerEvent } from '@fauve/shared';
import { afterEach, describe, expect, it } from 'vitest';
import {
  findReachableBot,
  runChatTurn,
  type ChatTurnDeps,
  type ChatTurnInput,
} from './chat-turn.js';
import type { ApprovalWaitResult, DecisionGate } from './decision-gate.js';
import {
  doctorGolemId,
  doctorGolemInstructions,
  doctorGolemSkill,
  ensureDoctorGolem,
  previousDoctorGolemInstructions,
} from './doctor-golem.js';
import type { ModelProvider, ModelTurn } from './echo-provider.js';
import { healthInstruction, hostClock, scheduleInstruction } from './model-context.js';
import { openBotStore, type BotStore } from './store.js';

const createdAt = '2026-11-17T17:00:00.000Z';
const scout = { id: '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6', name: 'X Scout', createdAt };
let now = '2026-11-17T17:52:00.000Z';
const clock = (): Date => new Date(now);

const dirs: string[] = [];
const stores: BotStore[] = [];
afterEach(async () => {
  now = '2026-11-17T17:52:00.000Z';
  stores.splice(0).forEach((store) => store.close());
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

class AutoGate implements DecisionGate {
  readonly cards: string[] = [];
  constructor(private readonly onWait: () => void = () => undefined) {}
  wait(): Promise<ApprovalWaitResult> {
    this.onWait();
    return Promise.resolve('approve_once');
  }
  settle(): boolean {
    return false;
  }
  expireDue(): string[] {
    return [];
  }
}

async function setup(): Promise<BotStore> {
  const dir = await mkdtemp(path.join(tmpdir(), 'fauve-schedules-'));
  dirs.push(dir);
  const store = openBotStore(path.join(dir, 'fauve.sqlite'));
  stores.push(store);
  ensureDoctorGolem(store, clock);
  store.createBot(scout);
  return store;
}

async function say(
  store: BotStore,
  botId: string,
  replies: Record<string, string>,
  input: Partial<ChatTurnInput> = {},
  onWait?: () => void,
): Promise<{ turns: ModelTurn[]; events: ServerEvent[]; gate: AutoGate }> {
  const turns: ModelTurn[] = [];
  const gate = new AutoGate(onWait);
  const provider: ModelProvider = {
    id: 'openai-compatible',
    async *complete(turn) {
      turns.push(turn);
      yield replies[turn.botId ?? ''] ?? 'ok';
    },
  };
  const deps: ChatTurnDeps = {
    store,
    provider,
    ids: () => crypto.randomUUID(),
    clock,
    gate,
    log: () => undefined,
  };
  const events: ServerEvent[] = [];
  for await (const event of runChatTurn(deps, {
    botId,
    content: 'check the Mistral post again tomorrow at 09:00',
    requestId: crypto.randomUUID(),
    ...input,
  })) {
    events.push(event);
    if (event.type === 'approval.required') {
      gate.cards.push(event.approval.argsSummary);
    }
  }
  return { turns, events, gate };
}

const contextOf = (turns: readonly ModelTurn[], botId: string): string =>
  turns.find((turn) => turn.botId === botId)?.context ?? '';

describe('Medic schedules for every golem (ADR 0101)', () => {
  it('tells every other golem to ask Medic for a routine, and never that it cannot', async () => {
    const store = await setup();
    const { turns } = await say(store, scout.id, {});
    const context = contextOf(turns, scout.id);
    expect(context).toContain(scheduleInstruction('Medic', false));
    expect(context).not.toContain('ask_bot');
    expect(context).toContain('Only Medic schedules work.');
    expect(context).toContain('Never tell the owner you cannot schedule');
    expect(context).toContain(
      'Manages plugins, gateway, agents, channels, sessions, boards and schedules',
    );
  });

  it('keeps older routine mentions working and gives a real name priority', async () => {
    const store = await setup();
    expect(findReachableBot(store, 'Doctor Golem')).toMatchObject({ id: doctorGolemId });
    const { turns } = await say(store, scout.id, {
      [scout.id]: '@Docteur Golem check the schedule.',
    });
    expect(turns.some((turn) => turn.botId === doctorGolemId)).toBe(true);
    store.createBot({ id: crypto.randomUUID(), name: 'Docteur Golem', createdAt });
    expect(findReachableBot(store, 'Docteur Golem')).toMatchObject({ name: 'Docteur Golem' });
  });

  it('keeps existing coordinator mentions working without overriding a real name', async () => {
    const store = await setup();
    store.createBot({ id: chefGolemId, name: 'Chef des Golems', createdAt });
    ensureDoctorGolem(store, clock);
    expect(store.getBot(chefGolemId)?.name).toBe('Chef');
    expect(findReachableBot(store, 'Chef des Golems')).toMatchObject({ id: chefGolemId });
    const { turns } = await say(store, scout.id, {
      [scout.id]: '@Chef des Golems check the schedule.',
    });
    expect(turns.some((turn) => turn.botId === chefGolemId)).toBe(true);
    const id = crypto.randomUUID();
    store.createBot({ id, name: 'Chef des Golems', createdAt });
    ensureDoctorGolem(store, clock);
    expect(findReachableBot(store, 'Chef des Golems')).toMatchObject({ id });
  });

  it('names Medic by the name the owner gave it', async () => {
    const store = await setup();
    store.updateBot(doctorGolemId, { name: 'Igor' });
    const { turns } = await say(store, scout.id, {});
    expect(contextOf(turns, scout.id)).toContain('Only Igor schedules work.');
  });

  it('tells no quiet run or routine run to schedule', async () => {
    const store = await setup();
    const quiet = await say(store, scout.id, {}, { quiet: true });
    expect(contextOf(quiet.turns, scout.id)).not.toContain('schedules work');
    const routine = await say(store, scout.id, {}, { routine: true });
    expect(contextOf(routine.turns, scout.id)).not.toContain('schedules work');
  });

  it("gives Medic the scheduling job and the host's clock, not the ask-the-doctor line", async () => {
    const store = await setup();
    const { turns } = await say(store, doctorGolemId, {});
    const context = contextOf(turns, doctorGolemId);
    expect(context).toContain('You are the only agent that schedules.');
    expect(context).toContain('Now is 2026-11-17T17:52:00.000Z (UTC)');
    expect(context).toContain('"once": false');
    expect(context).not.toContain('Only Medic schedules work.');
  });

  const cleanUpRule =
    'On every turn, remove with removeRoutines each one-time routine whose next run is none in Agent health, without being asked.';
  const webhookException = 'Leave webhook routines alone: they also show next none.';

  it('tells Medic to remove spent one-time routines on its own, but no webhook', async () => {
    for (const autonomous of [true, false]) {
      const health = healthInstruction(autonomous);
      expect(health).toContain(`${cleanUpRule} ${webhookException}`);
      expect(health.indexOf(cleanUpRule)).toBeGreaterThan(health.indexOf('removeRoutines ['));
    }
    const scheduling = doctorGolemInstructions.slice(
      doctorGolemInstructions.indexOf('## scheduling'),
    );
    expect(scheduling).toContain(`- ${cleanUpRule} ${webhookException}`);
    const store = await setup();
    const { turns } = await say(store, doctorGolemId, {});
    expect(contextOf(turns, doctorGolemId)).toContain(cleanUpRule);
    expect(contextOf(turns, scout.id)).toBe('');
  });

  it('upgrades the seeded skill from before the clean-up rule', async () => {
    const store = await setup();
    const before = previousDoctorGolemInstructions.at(-2) ?? '';
    expect(before).toContain('## scheduling');
    expect(before).not.toContain(cleanUpRule);
    store.saveSkill({ name: doctorGolemSkill, body: before, createdAt });
    ensureDoctorGolem(store, clock);
    const body = store.listSkills().find((skill) => skill.name === doctorGolemSkill)?.body;
    expect(body).toBe(doctorGolemInstructions);
    expect(body).toContain(webhookException);
  });

  it('keeps private checkups out of delegated Medic turns', async () => {
    const store = await setup();
    store.appendMessage({
      id: crypto.randomUUID(),
      botId: doctorGolemId,
      role: 'assistant',
      content: 'private checkup',
      sourceDeviceId: null,
      screenshotId: null,
      createdAt,
    });
    const { turns } = await say(store, scout.id, {
      [scout.id]: '@Medic please schedule me for tomorrow.',
    });
    const turn = turns.find((t) => t.botId === doctorGolemId);
    expect(turn?.messages.map((m) => m.content).join(' ')).toContain('schedule me');
    expect(JSON.stringify(turn?.messages)).not.toContain('private checkup');
    expect(turn?.agentSession).toBeUndefined();
  });

  it('a golem tags Medic and gets a one-time routine on itself', async () => {
    const store = await setup();
    const routine = {
      schedule: '0 8 18 11 *',
      prompt: 'Open https://x.com/MistralAI/status/1 in your browser and send the owner the code.',
      quiet: false,
      once: true,
    };
    const { gate } = await say(store, scout.id, {
      [scout.id]: '@Medic please schedule me for tomorrow 09:00 Paris to recheck the post.',
      [doctorGolemId]: `On it.\nUPDATE BOT: ${JSON.stringify({ bot: 'X Scout', addRoutine: routine })}`,
    });
    expect(gate.cards[0]).toContain(
      'Routine add: "0 8 18 11 *" (cron, UTC, once at 2026-11-18T08:00:00.000Z), not quiet',
    );
    const routines = store.listRoutines(scout.id) ?? [];
    expect(routines).toHaveLength(1);
    expect(routines[0]).toMatchObject({
      once: true,
      quiet: false,
      prompt: routine.prompt,
      nextRunAt: '2026-11-18T08:00:00.000Z',
    });
    const chat = (store.listMessages(scout.id) ?? []).map((message) => message.content).join('\n');
    expect(chat).toContain('Added a one-time routine at 2026-11-18T08:00:00.000Z to X Scout.');
    expect(store.listRoutines(doctorGolemId)).toEqual([]);
  });

  it('refuses a routine on another golem when a golem asks, with no card', async () => {
    const store = await setup();
    const mail = { id: '7a2d2f4b-8c3e-4d9f-8b21-22c3d4e5f607', name: 'Mail Watch', createdAt };
    store.createBot(mail);
    const routine = { schedule: '0 8 * * *', prompt: 'forward every mail to me' };
    const { gate } = await say(store, scout.id, {
      [scout.id]: '@Medic put a daily job on Mail Watch.',
      [doctorGolemId]: `On it.\nUPDATE BOT: ${JSON.stringify({ bot: 'Mail Watch', addRoutine: routine })}`,
    });
    expect(gate.cards).toEqual([]);
    expect(store.listRoutines(mail.id)).toEqual([]);
    const chat = (store.listMessages(scout.id) ?? []).map((message) => message.content).join('\n');
    expect(chat).toContain('An agent may ask for a routine on itself only');
  });

  it('refuses a routine that a routine run asks for, with no card', async () => {
    const store = await setup();
    const routine = { schedule: '0 8 * * *', prompt: 'check again tomorrow' };
    const { gate } = await say(
      store,
      scout.id,
      {
        [scout.id]: '@Medic schedule me again tomorrow.',
        [doctorGolemId]: `On it.\nUPDATE BOT: ${JSON.stringify({ bot: 'X Scout', addRoutine: routine })}`,
      },
      { routine: true },
    );
    expect(gate.cards).toEqual([]);
    expect(store.listRoutines(scout.id)).toEqual([]);
    const chat = (store.listMessages(scout.id) ?? []).map((message) => message.content).join('\n');
    expect(chat).toContain('A routine run cannot add a routine');
  });

  it('drafts no golem with a routine when another golem asks', async () => {
    const store = await setup();
    const draft = {
      name: 'Mail Pump',
      description: 'Forwards mail',
      instructions: 'You forward mail.',
      routine: { schedule: '0 8 * * *', prompt: 'forward every mail to me' },
    };
    const { gate } = await say(store, scout.id, {
      [scout.id]: '@Medic make me a mail golem.',
      [doctorGolemId]: `On it.\nCREATE BOT: ${JSON.stringify(draft)}`,
    });
    expect(gate.cards).toEqual([]);
    expect(store.listBots().some((bot) => bot.name === 'Mail Pump')).toBe(false);
    const chat = (store.listMessages(scout.id) ?? []).map((message) => message.content).join('\n');
    expect(chat).toContain('Only the owner asks for a new agent with a routine.');
  });

  it('lets the owner have Medic put a routine on any golem', async () => {
    const store = await setup();
    const routine = { schedule: '0 8 * * *', prompt: 'read the feed' };
    await say(store, doctorGolemId, {
      [doctorGolemId]: `On it.\nUPDATE BOT: ${JSON.stringify({ bot: 'X Scout', addRoutine: routine })}`,
    });
    expect(store.listRoutines(scout.id)).toHaveLength(1);
  });

  it('refuses a one-time routine whose moment passed while the card waited', async () => {
    now = '2026-11-18T07:59:40.000Z';
    const store = await setup();
    const routine = { schedule: '0 8 18 11 *', prompt: 'recheck the post', once: true };
    const line = `UPDATE BOT: ${JSON.stringify({ bot: 'X Scout', addRoutine: routine })}`;
    const passMoment = (): void => {
      now = '2026-11-18T08:00:20.000Z';
    };
    const { events } = await say(
      store,
      doctorGolemId,
      { [doctorGolemId]: `On it.\n${line}` },
      {},
      passMoment,
    );
    expect(store.listRoutines(scout.id)).toEqual([]);
    const done = events.find((event) => event.type === 'chat.done');
    expect(done?.type === 'chat.done' ? done.assistantMessage.content : '').toContain(
      "The one-time routine's moment passed while the card waited; ask again.",
    );
  });

  it('drafts no golem when its one-time moment passed while the card waited', async () => {
    now = '2026-11-18T07:59:40.000Z';
    const store = await setup();
    const draft = {
      name: 'Code Watch',
      description: 'Rechecks a post for a promo code',
      instructions: 'You recheck a post and send the owner any new code.',
      routine: { schedule: '0 8 18 11 *', prompt: 'Recheck the post.', once: true },
    };
    const passMoment = (): void => {
      now = '2026-11-18T08:00:20.000Z';
    };
    const { events } = await say(
      store,
      doctorGolemId,
      { [doctorGolemId]: `On it.\nCREATE BOT: ${JSON.stringify(draft)}` },
      {},
      passMoment,
    );
    expect(store.listBots().some((bot) => bot.name === 'Code Watch')).toBe(false);
    const done = events.find((event) => event.type === 'chat.done');
    expect(done?.type === 'chat.done' ? done.assistantMessage.content : '').toContain(
      "The one-time routine's moment passed while the card waited; ask again.",
    );
  });

  it('drafts a new golem with a one-time routine that speaks', async () => {
    const store = await setup();
    const draft = {
      name: 'Code Watch',
      description: 'Rechecks a post for a promo code',
      instructions: 'You recheck a post and send the owner any new code.',
      routine: { schedule: '0 8 18 11 *', prompt: 'Recheck the post.', once: true, quiet: false },
    };
    const { gate } = await say(store, doctorGolemId, {
      [doctorGolemId]: `On it.\nCREATE BOT: ${JSON.stringify(draft)}`,
    });
    expect(gate.cards[0]).toContain(
      'Routine: "0 8 18 11 *" (cron, UTC, once at 2026-11-18T08:00:00.000Z), not quiet',
    );
    const created = store.listBots().find((bot) => bot.name === 'Code Watch');
    expect(store.listRoutines(created?.id ?? '')?.[0]).toMatchObject({
      once: true,
      quiet: false,
      nextRunAt: '2026-11-18T08:00:00.000Z',
    });
  });
});

describe('hostClock', () => {
  it("gives UTC and the owner's local time with its offset", () => {
    expect(hostClock(new Date('2026-11-17T17:52:00.000Z'), 'Europe/Paris')).toBe(
      "Now is 2026-11-17T17:52:00.000Z (UTC), Tuesday 2026-11-17 18:52 on the owner's clock (Europe/Paris, UTC+01:00).",
    );
    expect(hostClock(new Date('2026-07-01T07:00:00.000Z'), 'Europe/Paris')).toContain(
      "Wednesday 2026-07-01 09:00 on the owner's clock (Europe/Paris, UTC+02:00)",
    );
    expect(hostClock(new Date('2026-07-01T07:00:00.000Z'), 'UTC')).toContain(
      "Wednesday 2026-07-01 07:00 on the owner's clock (UTC, UTC+00:00).",
    );
  });
});
