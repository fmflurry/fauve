import { describe, it, expect, afterEach } from 'vitest';
import { openBotStore } from './store.js';
import { wallDay } from './agenda-store.js';

const botId = '11111111-2222-4333-8444-555555555555';
const now = new Date(2026, 11, 21, 10);
function setup() {
  const store = openBotStore(':memory:');
  store.createBot({ id: botId, name: 'Nimbus', createdAt: now.toISOString() });
  const follow = store.followUps;
  const change = (enabled: boolean) => follow.edit({ kind: 'enable', botId, enabled }, now);
  let i = 0;
  const say = (content: string, day = 21) => {
    const m = store.appendMessage({
      id: 'msg' + ++i,
      botId,
      role: 'user',
      content,
      createdAt: new Date(2026, 11, day, 10).toISOString(),
      sourceDeviceId: null,
      screenshotId: null,
    });
    follow.observe(m);
    return m;
  };
  const items = () => follow.view(now).items;
  const first = () => {
    const item = items()[0];
    if (!item) throw new Error('Missing follow-up');
    return item;
  };
  const key = () => ({ id: first().id, revision: first().revision });
  after.push(() => store.close());
  return { store, follow, change, say, items, first, key };
}
const after: (() => void)[] = [];
afterEach(() => {
  after.splice(0).forEach((close) => close());
});
describe('personal follow-ups', () => {
  it('links an immediate correction only while one conversation and one task are unambiguous', () => {
    const { change, say, items, first } = setup();
    change(true);
    say("I'll test search on the Mac mini by Friday.");
    say('Actually, I’ll do it tomorrow.');
    expect(first().due).toBe('2026-12-22');
    say("I'll send the contract on Friday.");
    say('Actually, I’ll do it today.');
    expect(items().map((i) => i.due)).toEqual(['2026-12-22', '2026-12-25']);
    say('The contract and Mac mini test are done.');
    expect(items().every((i) => i.status === 'open')).toBe(true);
  });
  it('keeps a later deadline after an early snooze reminder', () => {
    const { change, say, follow, key } = setup();
    change(true);
    say("I'll send the contract on Friday.");
    follow.edit({ kind: 'snooze', ...key() }, now);
    expect(follow.due(new Date(2026, 11, 22, 10))).toEqual([botId]);
    expect(follow.due(new Date(2026, 11, 23, 10))).toEqual([]);
    expect(follow.due(new Date(2026, 11, 25, 10))).toEqual([botId]);
  });
  it('suggests a repeated request only across three days and requires one explicit, valid approval', () => {
    const { change, store, say, follow, items, key, first } = setup();
    change(true);
    say('Please check my pull requests');
    say('Check my pull requests!');
    say('Check my pull requests', 22);
    expect(items()).toEqual([]);
    say('Could you check my pull requests?', 23);
    expect(first()).toMatchObject({ days: 3, status: 'suggested' });
    expect(store.listRoutines(botId)).toEqual([]);
    const approve = {
      kind: 'automate',
      ...key(),
      name: 'Check PRs',
      prompt: 'Check open pull requests',
      schedule: '0 8 * * 1-5',
      quiet: true,
    } as const;
    expect(follow.edit({ ...approve, schedule: 'bad' }, now)).toBe(false);
    expect(follow.edit(approve, now)).toBe(true);
    expect(follow.edit(approve, now)).toBe(false);
    expect(store.listRoutines(botId)).toHaveLength(1);
    expect(store.listRoutines(botId)?.[0]).toMatchObject({
      kind: 'cron',
      prompt: approve.prompt,
      schedule: approve.schedule,
    });
    expect(first().status).toBe('automated');
  });
  it('ignores a request already covered by an existing routine and keeps chats separate', () => {
    const { change, store, say, items, follow } = setup();
    change(true);
    store.insertRoutine({
      id: 'existing',
      botId,
      name: 'Inbox',
      kind: 'cron',
      schedule: '0 8 * * *',
      prompt: 'Check the inbox',
      quiet: true,
      createdAt: now.toISOString(),
      nextRunAt: null,
    });
    for (const day of [21, 22, 23]) say('Please check the inbox.', day);
    expect(items()).toEqual([]);
    const second = '11111111-2222-4333-8444-555555555556';
    store.createBot({ id: second, name: 'Echo', createdAt: now.toISOString() });
    follow.edit({ kind: 'enable', botId: second, enabled: true }, now);
    say('Vérifie mes factures', 21);
    say('Vérifie mes factures', 22);
    follow.observe(
      store.appendMessage({
        id: 'other',
        botId: second,
        role: 'user',
        content: 'Vérifie mes factures',
        createdAt: new Date(2026, 11, 23, 10).toISOString(),
        sourceDeviceId: null,
        screenshotId: null,
      }),
    );
    expect(items()).toEqual([]);
    say('Peux-tu vérifier mes factures ?', 23);
    expect(items()).toMatchObject([{ botId, days: 3, status: 'suggested' }]);
  });
  it('respects dismissed suggestions and expires old examples', () => {
    const { change, say, follow, items, key } = setup();
    change(true);
    for (const day of [1, 21, 22]) say('Check the inbox', day);
    expect(items()).toEqual([]);
    say('Check the inbox', 23);
    follow.edit({ kind: 'dismiss', ...key() }, now);
    say('Check the inbox', 24);
    expect(items().map((i) => i.status)).toEqual(['dismissed']);
  });
  it('uses the same item for a move, a handoff and completion, with evidence and versioned undo', () => {
    const { change, follow, say, items, first, key } = setup();
    say('I will send the draft by Friday.');
    expect(items()).toEqual([]);
    change(true);
    const m = say('I’ll check search performance on the Mac mini by Friday.');
    follow.observe(m);
    expect(items()).toHaveLength(1);
    expect(first().due).toBe('2026-12-25');
    const initial = key();
    say('The Mac mini test has moved to Monday.', 22);
    expect(first()).toMatchObject({
      id: initial.id,
      title: 'I’ll check search performance on the Mac mini',
      original: m.content,
      due: '2026-12-28',
      previous: m.content,
    });
    expect(follow.edit({ kind: 'done', ...initial }, now)).toBe(false);
    say('Léa is taking over the Mac mini test. I’m waiting for her numbers.', 23);
    expect(first()).toMatchObject({ status: 'waiting', due: null });
    say('Léa sent the Mac mini results. We’re done with that test.', 24);
    expect(first().status).toBe('done');
    expect(follow.edit({ kind: 'undo', ...key() }, now)).toBe(true);
    expect(first().status).toBe('waiting');
    expect(follow.edit({ kind: 'undo', ...key() }, now)).toBe(false);
  });
  it('leaves uncertain messages alone and stops tracking after deletion, opt-out or sharing', () => {
    const { change, store, say, items, first } = setup();
    change(true);
    say("I'll see if I can do that?");
    say("I won't send the report.");
    expect(items()).toEqual([]);
    const m = say('Je dois envoyer le devis demain.');
    expect(first().due).toBe('2026-12-22');
    say('Le devis est reporté à vendredi.');
    expect(first().due).toBe('2026-12-25');
    say("It's done.");
    expect(first().status).toBe('open');
    store.deleteMessage(m.id);
    expect(items()).toEqual([]);
    say("I'll check the flight tomorrow.");
    change(false);
    expect(items()).toEqual([]);
    change(true);
    say("I'll check the flight tomorrow.");
    const member = '66666666-7777-4888-8999-111111111111';
    store.createMember({ id: member, name: 'Ana', createdAt: now.toISOString() });
    store.updateMember(member, { golemIds: [botId] });
    expect(items()).toEqual([]);
    expect(change(true)).toBe(false);
  });
  it('respects snooze and groups due reminders only once', () => {
    const { follow, change, say, key, first } = setup();
    change(true);
    say("I'll check the flight today.");
    follow.edit({ kind: 'snooze', ...key() }, now);
    expect(first().snoozedUntil).toBe('2026-12-22');
    expect(follow.due(now)).toEqual([]);
    const next = new Date(2026, 11, 22, 10);
    expect(follow.due(next)).toEqual([botId]);
    expect(follow.due(next)).toEqual([]);
    follow.edit({ kind: 'date', ...key(), due: wallDay(next) }, now);
    follow.edit({ kind: 'done', ...key() }, now);
    expect(follow.due(next)).toEqual([]);
  });
});
