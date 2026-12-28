import type { Approval, Bot, BotTurn } from '@fauve/shared';
import { describe, expect, it } from 'vitest';
import {
  companionMood,
  dayLine,
  greeting,
  jobsInHand,
  readableGlow,
  type CompanionState,
} from '@/modules/bots/core/rules/companion';

const at = '2026-12-23T09:00:00.000Z';
const later = '2026-12-23T09:05:00.000Z';
const bot = (id: string, name: string): Bot => ({ id, name, appearance: null }) as Bot;
const turn = (id: string, botId: string, over: Partial<BotTurn> = {}): BotTurn =>
  ({ id, botId, label: 'fix the login', startedAt: at, ...over }) as BotTurn;
const waiting = (botId: string): Approval => ({ id: `a-${botId}`, botId }) as Approval;

const moss = bot('moss', 'Moss');
const coder = bot('coder', 'Coder');
const scout = bot('scout', 'Scout');

const calm: CompanionState = {
  offline: false,
  call: null,
  dictating: false,
  typing: false,
  asking: false,
  doing: null,
  presenting: false,
  finished: false,
  drowsy: false,
};

describe('jobsInHand', () => {
  it('names what runs, oldest first, and keeps the chat of the companion out', () => {
    const turns = new Map([
      ['moss', [turn('t0', 'moss')]],
      ['coder', [turn('t2', 'coder', { startedAt: later })]],
      ['scout', [turn('t1', 'scout', { label: '  compare\n two boats ' })]],
    ]);
    const jobs = jobsInHand('moss', [moss, coder, scout], new Set(['moss', 'coder']), turns, []);
    expect(jobs.map((job) => [job.id, job.label, job.golem])).toEqual([
      ['t1', 'Compare two boats', 'Scout'],
      ['t2', 'Fix the login', 'Coder'],
    ]);
  });

  it('counts a session of the companion as work, since it runs beside the chat', () => {
    const own = turn('t3', 'moss', { sessionId: 's1' });
    expect(jobsInHand('moss', [moss], new Set(), new Map([['moss', [own]]]), [])).toHaveLength(1);
  });

  it('names both ends of a delegation without putting the private request in the title', () => {
    const jeff = bot('jeff', 'Jeff');
    const medic = bot('medic', 'Medic');
    const turns = new Map([
      ['medic', [turn('t1', 'medic', { kind: 'ask', label: 'Jeff: Jeff. Réponse à ta question' })]],
    ]);
    const [job] = jobsInHand('jeff', [jeff, medic], new Set(), turns, []);
    expect(job).toMatchObject({ label: 'Jeff → Medic', botId: 'medic', turnId: 't1' });
  });

  it('recognises names with colons and leaves channel, routine and owner titles alone', () => {
    const bots = [moss, scout, bot('lab', 'Moss: Lab')];
    const label = 'Moss: Lab: Check the notes';
    const turns = new Map([
      [
        'scout',
        [
          turn('t1', 'scout', { kind: 'ask', label }),
          turn('t2', 'scout', { kind: 'ask', label: 'Moss in Trip: Plans' }),
          turn('t3', 'scout', { kind: 'routine', label }),
          turn('t4', 'scout', { kind: 'chat', label }),
        ],
      ],
    ]);
    expect(jobsInHand('moss', bots, new Set(), turns, []).map((job) => job.label)).toEqual([
      'Moss: Lab → Scout',
      'Moss in Trip: Plans',
      label,
      label,
    ]);
  });

  it('shows a golem that waits even when the server says nothing of its work', () => {
    const jobs = jobsInHand('moss', [moss, coder, scout], new Set(['scout']), new Map(), [
      waiting('coder'),
    ]);
    expect(jobs).toEqual([
      expect.objectContaining({ id: 'coder', waiting: true, label: 'Waiting for your OK' }),
      expect.objectContaining({ id: 'scout', waiting: false, label: 'Working', turnId: null }),
    ]);
  });

  it('blames no job for an approval when its golem does two things at once', () => {
    const one = new Map([['coder', [turn('t1', 'coder')]]]);
    const two = new Map([['coder', [turn('t1', 'coder'), turn('t2', 'coder')]]]);
    const marks = (turns: Map<string, BotTurn[]>) =>
      jobsInHand('moss', [moss, coder], new Set(['coder']), turns, [waiting('coder')]).map(
        (job) => job.waiting,
      );
    expect(marks(one)).toEqual([true]);
    expect(marks(two)).toEqual([false, false]);
  });

  it('shows what a golem writes now, without the characters that hide or turn text', () => {
    const turns = new Map([
      ['coder', [turn('t1', 'coder', { preview: 'safe\u202Etxt', status: 'Read\u200Bing' })]],
    ]);
    const [job] = jobsInHand('moss', [moss, coder], new Set(['coder']), turns, []);
    expect(job?.writing).toBe('safetxt');
    expect(job?.status).toBe('Reading');
  });
});

describe('companionMood', () => {
  it('follows the strongest thing that happens', () => {
    expect(companionMood(calm)).toBe('idle');
    expect(companionMood({ ...calm, drowsy: true })).toBe('asleep');
    expect(companionMood({ ...calm, drowsy: true, typing: true })).toBe('listening');
    expect(companionMood({ ...calm, finished: true, typing: true })).toBe('happy');
    expect(companionMood({ ...calm, doing: 'working', finished: true })).toBe('working');
    expect(companionMood({ ...calm, doing: 'working', asking: true })).toBe('asking');
    expect(companionMood({ ...calm, doing: 'thinking', presenting: true })).toBe('presenting');
    expect(companionMood({ ...calm, presenting: true, asking: true })).toBe('asking');
    expect(companionMood({ ...calm, asking: true, call: 'speaking' })).toBe('speaking');
    expect(companionMood({ ...calm, call: 'speaking', offline: true })).toBe('asleep');
  });
});

describe('what the companion says', () => {
  it('greets by the hour and by name', () => {
    expect(greeting(3, null)).toBe('Still up?');
    expect(greeting(8, 'Ada')).toBe('Good morning, Ada.');
    expect(greeting(14, ' ')).toBe('Good afternoon.');
    expect(greeting(21, 'Ada')).toBe('Good evening, Ada.');
  });

  it('tells what matters most of the day', () => {
    const day = { offline: false, approvals: 0, jobs: 0 };
    expect(dayLine(day)).toBe('What can I take off your hands?');
    expect(dayLine({ ...day, results: 1 })).toBe('I have an update from your routine.');
    expect(dayLine({ ...day, results: 2 })).toBe('I have 2 updates from your routines.');
    expect(dayLine({ ...day, results: 1, approvals: 1 })).toBe('One thing needs your OK.');
    expect(dayLine({ ...day, jobs: 1 })).toContain('one thing in hand');
    expect(dayLine({ ...day, jobs: 3 })).toContain('3 things in hand');
    expect(dayLine({ ...day, jobs: 3, approvals: 1 })).toBe('One thing needs your OK.');
    expect(dayLine({ ...day, approvals: 2 })).toBe('2 things need your OK.');
    expect(dayLine({ offline: true, approvals: 2, jobs: 1 })).toContain('lost the server');
  });
});

describe('readableGlow', () => {
  it('keeps a light colour, and lifts a dark one until words can be read on it', () => {
    expect(readableGlow('#ff9a3c')).toBe('#ff9a3c');
    expect(readableGlow('#1b2cff')).toMatch(/^color-mix\(in srgb, #fff \d+%, #1b2cff\)$/);
    expect(readableGlow('red')).toBe('red');
  });
});
