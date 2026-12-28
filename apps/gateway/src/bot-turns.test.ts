import { afterEach, describe, expect, it, vi } from 'vitest';
import { BotTurns, statusEveryMs, turnLabel } from './bot-turns.js';

afterEach(() => {
  vi.useRealTimers();
});

describe('BotTurns', () => {
  it('says a golem works from its first turn until its last one ends', () => {
    const turns = new BotTurns();
    const heard: [string, boolean][] = [];
    turns.onWorking((botId, working) => heard.push([botId, working]));

    const first = turns.join('nimbus', new AbortController());
    const second = turns.join('nimbus', new AbortController());
    expect(turns.working()).toEqual(['nimbus']);
    first();
    expect(turns.has('nimbus')).toBe(true);
    second();

    expect(turns.has('nimbus')).toBe(false);
    expect(turns.working()).toEqual([]);
    expect(heard).toEqual([
      ['nimbus', true],
      ['nimbus', false],
    ]);
  });

  it('ignores a turn that leaves twice, so a later turn still counts', () => {
    const turns = new BotTurns();
    const heard: [string, boolean][] = [];
    turns.onWorking((botId, working) => heard.push([botId, working]));

    const first = turns.join('nimbus', new AbortController());
    first();
    const second = turns.join('nimbus', new AbortController());
    first();

    expect(turns.working()).toEqual(['nimbus']);
    second();
    expect(heard).toEqual([
      ['nimbus', true],
      ['nimbus', false],
      ['nimbus', true],
      ['nimbus', false],
    ]);
  });

  it('keeps every turn stoppable and tells the other listeners when one throws or left', () => {
    const turns = new BotTurns();
    const heard: string[] = [];
    turns.onWorking(() => {
      throw new Error('broken client');
    });
    const leave = turns.onWorking((botId) => heard.push(`gone ${botId}`));
    leave();
    turns.onWorking((botId, working) => heard.push(`${botId} ${working}`));
    const stop = new AbortController();

    turns.join('atlas', stop);

    expect([...(turns.get('atlas') ?? [])]).toEqual([stop]);
    expect(heard).toEqual(['atlas true']);
  });

  it('names each turn with what it is about, oldest first, and says the list on every change', () => {
    const turns = new BotTurns(() => new Date('2026-11-24T20:00:00.000Z'));
    const lists: string[][] = [];
    turns.onTurns((botId, list) => lists.push(list.map((turn) => `${botId}:${turn.label}`)));

    const chat = turns.join('atlas', new AbortController(), {
      kind: 'chat',
      label: '  Build the\nstop button  ',
    });
    turns.join('atlas', new AbortController(), { kind: 'routine', label: 'Morning brief' });

    const list = turns.list('atlas');
    expect(list.map((turn) => [turn.kind, turn.label, turn.startedAt])).toEqual([
      ['chat', 'Build the stop button', '2026-11-24T20:00:00.000Z'],
      ['routine', 'Morning brief', '2026-11-24T20:00:00.000Z'],
    ]);
    expect(new Set(list.map((turn) => turn.id)).size).toBe(2);
    chat();
    expect(turns.list('atlas').map((turn) => turn.label)).toEqual(['Morning brief']);
    expect(lists).toEqual([
      ['atlas:Build the stop button'],
      ['atlas:Build the stop button', 'atlas:Morning brief'],
      ['atlas:Morning brief'],
    ]);
  });

  it('stops one named turn and leaves the others running', () => {
    const turns = new BotTurns();
    const first = new AbortController();
    const second = new AbortController();
    const leaveFirst = turns.join('atlas', first, { kind: 'chat', label: 'One' });
    turns.join('atlas', second, { kind: 'chat', label: 'Two' });
    const [one, two] = turns.list('atlas');

    expect(turns.stop('atlas', 'missing')).toBe(false);
    expect(turns.stop('atlas', one?.id ?? '', 'owner-stopped')).toBe(true);
    expect(first.signal.aborted).toBe(true);
    expect(first.signal.reason).toBe('owner-stopped');
    expect(second.signal.aborted).toBe(false);

    leaveFirst();
    expect(turns.list('atlas').map((turn) => turn.id)).toEqual([two?.id]);
  });

  it('drops a stopped turn at once and says the golem stopped working', () => {
    const turns = new BotTurns();
    const heard: boolean[] = [];
    turns.onWorking((_botId, working) => heard.push(working));
    const leave = turns.join('atlas', new AbortController(), { kind: 'chat', label: 'One' });

    expect(turns.stop('atlas', turns.list('atlas')[0]?.id ?? '')).toBe(true);
    expect(turns.list('atlas')).toEqual([]);
    expect(turns.has('atlas')).toBe(false);
    expect(heard).toEqual([true, false]);

    leave();
    expect(heard).toEqual([true, false]);
    expect(turns.list('atlas')).toEqual([]);
  });

  it('falls back to a plain sentence when a call site names no turn', () => {
    const turns = new BotTurns();
    const leave = turns.join('atlas', new AbortController());
    expect(turns.list('atlas').map((turn) => [turn.kind, turn.label])).toEqual([
      ['other', 'Working'],
    ]);
    leave();
    expect(turns.list('atlas')).toEqual([]);
  });
});

describe('turnLabel', () => {
  it('folds a message onto one line and cuts it to the menu width', () => {
    expect(turnLabel('Hello\n\n  world ')).toBe('Hello world');
    expect(turnLabel('')).toBe('Working');
    const long = 'a'.repeat(100);
    expect(turnLabel(long, 10)).toBe(`${'a'.repeat(10)}…`);
    expect(turnLabel('😀😀😀', 2)).toBe('😀😀…');
  });
});

describe('what a session turn is doing', () => {
  it('names the session and its first status, and tells a new status at most once a second', () => {
    vi.useFakeTimers();
    const turns = new BotTurns();
    const heard: (string | undefined)[][] = [];
    turns.onTurns((_botId, list) => heard.push(list.map((turn) => turn.status)));
    const stop = new AbortController();
    const leave = turns.join('forge', stop, {
      kind: 'chat',
      label: 'Fix CI',
      sessionId: 'session-1',
      status: 'Starting',
    });
    expect(turns.list('forge')[0]).toMatchObject({ sessionId: 'session-1', status: 'Starting' });
    expect(heard).toEqual([['Starting']]);

    turns.setStatus('forge', stop, 'Reading  the\nlogs');
    turns.setStatus('forge', stop, 'Running the tests');
    expect(turns.list('forge')[0]?.status).toBe('Running the tests');
    expect(heard).toHaveLength(1);
    vi.advanceTimersByTime(statusEveryMs);
    expect(heard).toEqual([['Starting'], ['Running the tests']]);

    turns.setStatus('forge', stop, 'Running the tests');
    turns.setStatus('forge', stop, '   ');
    turns.setStatus('forge', new AbortController(), 'Other');
    turns.setStatus('nobody', stop, 'Other');
    vi.advanceTimersByTime(5 * statusEveryMs);
    expect(heard).toHaveLength(2);

    turns.setStatus('forge', stop, 'Writing the reply');
    leave();
    vi.advanceTimersByTime(5 * statusEveryMs);
    expect(heard).toEqual([['Starting'], ['Running the tests'], []]);
  });

  it('never puts the session title or the owner message in front of the status', () => {
    vi.useFakeTimers();
    const turns = new BotTurns();
    const stop = new AbortController();
    const title = 'https://github.com/examples/fauve This repo should be renam…';
    turns.join('forge', stop, {
      kind: 'chat',
      label: title,
      sessionId: 'session-1',
      status: `${title} · Starting`,
    });
    expect(turns.list('forge')[0]).toMatchObject({ label: title, status: 'Starting' });

    turns.setStatus('forge', stop, `${title} · Handing off a task`);
    expect(turns.list('forge')[0]?.status).toBe('Handing off a task');
    turns.setStatus(
      'forge',
      stop,
      'https://github.com/examples/fauve This repo should be renamed fauve · Reading a file',
    );
    expect(turns.list('forge')[0]?.status).toBe('Reading a file');
    turns.setStatus('forge', stop, title);
    expect(turns.list('forge')[0]?.status).toBe(title);
    vi.useRealTimers();
  });

  it('leaves a plain turn without a session or a status', () => {
    const turns = new BotTurns();
    turns.join('forge', new AbortController(), { kind: 'chat', label: 'hello', status: '  ' });
    const [turn] = turns.list('forge');
    expect(turn).not.toHaveProperty('sessionId');
    expect(turn).not.toHaveProperty('status');
  });
});
