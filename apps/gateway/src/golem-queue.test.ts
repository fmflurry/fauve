import { describe, expect, it } from 'vitest';
import { BotTurns } from './bot-turns.js';
import { GolemQueue, scheduledRoutineLimit } from './golem-queue.js';

function gated(turns: BotTurns, botId: string, log: string[], name: string) {
  let finish: () => void = () => undefined;
  const ended = new Promise<void>((resolve) => {
    finish = resolve;
  });
  return {
    finish: () => finish(),
    run: async () => {
      const leave = turns.join(botId, new AbortController(), { kind: 'routine', label: name });
      log.push(`start ${name}`);
      await ended;
      log.push(`end ${name}`);
      leave();
    },
  };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

describe('GolemQueue', () => {
  it('limits small hosts by default and allows the host to override the limit', () => {
    const small = 8 * 1024 ** 3;
    expect(scheduledRoutineLimit({}, small)).toBe(2);
    expect(scheduledRoutineLimit({}, 2 * small)).toBe(Infinity);
    expect(scheduledRoutineLimit({ FAUVE_ROUTINE_CONCURRENCY: '1' }, small)).toBe(1);
    expect(scheduledRoutineLimit({ FAUVE_ROUTINE_CONCURRENCY: '0' }, small)).toBe(Infinity);
    expect(scheduledRoutineLimit({ FAUVE_ROUTINE_CONCURRENCY: '-1' }, small)).toBe(2);
  });

  it('shares routine slots across golems, skipping a busy golem without blocking other work', async () => {
    const turns = new BotTurns();
    const queue = new GolemQueue(turns, undefined, 1);
    const log: string[] = [];
    const runs = ['a', 'b', 'c', 'd'].map((id) => {
      const job = gated(turns, id, log, id);
      queue.enqueue(id, {
        kind: id === 'd' ? 'handoff' : 'routine',
        key: id,
        label: id,
        run: job.run,
      });
      return job;
    });
    expect(log).toEqual(['start a', 'start d']);
    expect(queue.holds('b', 'b')).toBe(true);
    const leave = turns.join('b', new AbortController(), { kind: 'chat', label: 'owner' });
    runs[0]!.finish();
    await tick();
    expect(log.at(-1)).toBe('start c');
    leave();
    expect(queue.pending('b')).toHaveLength(1);
    runs[2]!.finish();
    await tick();
    expect(log.at(-1)).toBe('start b');
    runs[1]!.finish();
    runs[3]!.finish();
    await queue.idle();
    expect(queue.snapshot()).toEqual([]);
  });

  it('starts a run at once on a free golem', async () => {
    const turns = new BotTurns();
    const queue = new GolemQueue(turns);
    const log: string[] = [];
    const a = gated(turns, 'g', log, 'a');
    expect(queue.enqueue('g', { kind: 'routine', label: 'a', run: a.run })).toBe(0);
    expect(log).toEqual(['start a']);
    a.finish();
    await queue.idle();
    expect(log).toEqual(['start a', 'end a']);
  });

  it('runs one at a time per golem, in arrival order, and two golems side by side', async () => {
    const turns = new BotTurns();
    const queue = new GolemQueue(turns);
    const log: string[] = [];
    const a = gated(turns, 'g', log, 'a');
    const b = gated(turns, 'g', log, 'b');
    const c = gated(turns, 'g', log, 'c');
    const other = gated(turns, 'h', log, 'other');
    queue.enqueue('g', { kind: 'routine', label: 'a', run: a.run });
    expect(queue.enqueue('g', { kind: 'watch', label: 'b', run: b.run })).toBe(1);
    expect(queue.enqueue('g', { kind: 'handoff', label: 'c', run: c.run })).toBe(2);
    queue.enqueue('h', { kind: 'routine', label: 'other', run: other.run });
    expect(log).toEqual(['start a', 'start other']);
    expect(queue.pending('g').map((run) => run.label)).toEqual(['b', 'c']);
    a.finish();
    await tick();
    expect(log).toEqual(['start a', 'start other', 'end a', 'start b']);
    b.finish();
    await tick();
    c.finish();
    other.finish();
    await queue.idle();
    expect(log.filter((line) => line.startsWith('start'))).toEqual([
      'start a',
      'start other',
      'start b',
      'start c',
    ]);
  });

  it('waits while the golem works on a turn of its own, and starts when it stops', async () => {
    const turns = new BotTurns();
    const queue = new GolemQueue(turns);
    const log: string[] = [];
    const chat = new AbortController();
    const leaveChat = turns.join('g', chat, { kind: 'chat', label: 'owner' });
    const a = gated(turns, 'g', log, 'a');
    expect(queue.enqueue('g', { kind: 'routine', label: 'a', run: a.run })).toBe(1);
    await tick();
    expect(log).toEqual([]);
    expect(chat.signal.aborted).toBe(false);
    leaveChat();
    expect(log).toEqual(['start a']);
    a.finish();
    await queue.idle();
    expect(log).toEqual(['start a', 'end a']);
  });

  it('knows a keyed run that waits or runs, so a routine is not queued twice', async () => {
    const turns = new BotTurns();
    const queue = new GolemQueue(turns);
    const log: string[] = [];
    const a = gated(turns, 'g', log, 'a');
    const b = gated(turns, 'g', log, 'b');
    queue.enqueue('g', { kind: 'routine', key: 'routine:1', label: 'a', run: a.run });
    queue.enqueue('g', { kind: 'routine', key: 'routine:2', label: 'b', run: b.run });
    expect(queue.holds('g', 'routine:1')).toBe(true);
    expect(queue.holds('g', 'routine:2')).toBe(true);
    expect(queue.holds('g', 'routine:3')).toBe(false);
    a.finish();
    await tick();
    expect(queue.holds('g', 'routine:1')).toBe(false);
    b.finish();
    await queue.idle();
    expect(queue.holds('g', 'routine:2')).toBe(false);
  });

  it('logs a run that throws and goes on with the next', async () => {
    const turns = new BotTurns();
    const lines: string[] = [];
    const queue = new GolemQueue(turns, (line) => lines.push(line));
    let ran = false;
    queue.enqueue('g', {
      kind: 'watch',
      label: 'boom',
      run: () => Promise.reject(new Error('down')),
    });
    queue.enqueue('g', {
      kind: 'watch',
      label: 'next',
      run: async () => {
        ran = true;
      },
    });
    await queue.idle();
    expect(ran).toBe(true);
    expect(lines.join('\n')).toContain('"boom" failed: down');
  });

  it('drops what waits on close and never stops what runs', async () => {
    const turns = new BotTurns();
    const queue = new GolemQueue(turns);
    const log: string[] = [];
    const a = gated(turns, 'g', log, 'a');
    const b = gated(turns, 'g', log, 'b');
    queue.enqueue('g', { kind: 'routine', label: 'a', run: a.run });
    queue.enqueue('g', { kind: 'routine', label: 'b', run: b.run });
    queue.close();
    expect(queue.enqueue('g', { kind: 'routine', label: 'c', run: async () => undefined })).toBe(
      -1,
    );
    a.finish();
    await tick();
    expect(log).toEqual(['start a', 'end a']);
  });
});
