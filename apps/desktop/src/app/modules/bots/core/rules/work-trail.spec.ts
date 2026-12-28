import type { Bot } from '@fauve/shared';
import { describe, expect, it } from 'vitest';
import type { ChatMessage } from '@/modules/bots/core/models/bot.model';
import {
  followSteps,
  lastWork,
  latelyBusy,
  sinceWords,
} from '@/modules/bots/core/rules/work-trail';

const now = Date.parse('2026-12-23T12:00:00.000Z');
const hoursAgo = (hours: number): string => new Date(now - hours * 3_600_000).toISOString();
const job = (id: string, status: string | null) => ({ id, status });

describe('followSteps', () => {
  it('keeps each step of a job once, in order', () => {
    let steps = followSteps(new Map(), [job('t1', 'Reading')], 1);
    steps = followSteps(steps, [job('t1', 'Reading')], 2);
    steps = followSteps(steps, [job('t1', null)], 3);
    steps = followSteps(steps, [job('t1', 'Testing')], 4);
    expect(steps.get('t1')).toEqual([
      { text: 'Reading', at: 1 },
      { text: 'Testing', at: 4 },
    ]);
  });

  it('gives the same trail back when nothing moved', () => {
    const before = followSteps(new Map(), [job('t1', 'Reading'), job('t2', null)], 1);
    expect(followSteps(before, [job('t1', 'Reading'), job('t2', null)], 2)).toBe(before);
  });

  it('keeps the trail of a job that a lost connection took away, but not of every old one', () => {
    let steps = followSteps(new Map(), [job('t0', 'Reading')], 1);
    steps = followSteps(steps, [], 2);
    steps = followSteps(steps, [job('t0', 'Testing')], 3);
    expect(steps.get('t0')?.map((step) => step.text)).toEqual(['Reading', 'Testing']);
    for (let old = 1; old <= 40; old += 1) steps = followSteps(steps, [job(`t${old}`, 'Go')], old);
    expect(steps.size).toBe(40);
    expect(steps.has('t0')).toBe(false);
  });

  it('stays short on a long job', () => {
    let steps = followSteps(new Map(), [], 0);
    for (let step = 0; step < 50; step += 1) {
      steps = followSteps(steps, [job('t1', `Step ${step}`)], step);
    }
    expect(steps.get('t1')).toHaveLength(30);
    expect(steps.get('t1')?.at(-1)?.text).toBe('Step 49');
  });
});

describe('latelyBusy', () => {
  const bot = (id: string, lastMessageAt: string | null): Bot => ({ id, lastMessageAt }) as Bot;

  it('names who spoke in the last day and has nothing in hand, latest first', () => {
    const bots = [
      bot('old', hoursAgo(30)),
      bot('never', null),
      bot('early', hoursAgo(5)),
      bot('late', hoursAgo(1)),
      bot('busy', hoursAgo(0)),
    ];
    expect(latelyBusy(bots, new Set(['busy']), now).map((one) => one.id)).toEqual([
      'late',
      'early',
    ]);
  });
});

describe('lastWork', () => {
  const said = (id: string, role: 'user' | 'assistant'): ChatMessage =>
    ({ id, role }) as ChatMessage;

  it('pairs the last request with its answer', () => {
    const work = lastWork([said('q1', 'user'), said('a1', 'assistant'), said('a2', 'assistant')]);
    expect(work.asked?.id).toBe('q1');
    expect(work.answer?.id).toBe('a2');
  });

  it('does not take an older answer for the answer', () => {
    const work = lastWork([said('q1', 'user'), said('a1', 'assistant'), said('q2', 'user')]);
    expect(work.asked?.id).toBe('q2');
    expect(work.answer).toBeNull();
    expect(lastWork([])).toEqual({ asked: null, answer: null });
  });
});

describe('lastWork with sessions', () => {
  const said = (id: string, role: 'user' | 'assistant', sessionId?: string): ChatMessage =>
    ({ id, role, sessionId }) as ChatMessage;
  const all = [
    said('q1', 'user', 's1'),
    said('q2', 'user', 's2'),
    said('a2', 'assistant', 's2'),
    said('q3', 'user'),
  ];

  it('tells the work of one session apart from the others and from the chat', () => {
    expect(lastWork(all, 's1')).toMatchObject({ asked: { id: 'q1' }, answer: null });
    expect(lastWork(all, 's2')).toMatchObject({ asked: { id: 'q2' }, answer: { id: 'a2' } });
    expect(lastWork(all, null)).toMatchObject({ asked: { id: 'q3' }, answer: null });
    expect(lastWork(all).asked?.id).toBe('q3');
  });
});

describe('sinceWords', () => {
  it('counts in minutes, then in hours', () => {
    expect(sinceWords(hoursAgo(0), now)).toBe('just started');
    expect(sinceWords(hoursAgo(0.2), now)).toBe('12 min');
    expect(sinceWords(hoursAgo(1.1), now)).toBe('1 h 06');
    expect(sinceWords('never', now)).toBe('just started');
  });
});
