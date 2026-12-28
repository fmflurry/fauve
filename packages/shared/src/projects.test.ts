import { describe, expect, it } from 'vitest';
import { parseBoardSummary, parseCreateBoardRequest, parseUpdateBoardRequest } from './boards.js';
import { parseChannelSummary } from './channels.js';
import {
  activeCardCount,
  projectChannelBearer,
  projectChannelParticipants,
  projectColor,
  projectColors,
  projectGolemIds,
  textHash,
} from './projects.js';

const counts = { backlog: 4, todo: 2, running: 1, review: 3, done: 9, failed: 1 };

describe('a board as a project', () => {
  it('reads a board from an older gateway as a personal project with no golem or channel', () => {
    const older = parseBoardSummary({
      id: 'b1',
      name: 'Shop',
      description: '',
      autoRun: false,
      createdAt: '2026-12-01T10:00:00.000Z',
      updatedAt: '2026-12-01T10:00:00.000Z',
      counts,
    });
    expect(older.success).toBe(true);
    expect(older.data).toMatchObject({
      scope: 'personal',
      color: null,
      manualGolemIds: [],
      golemIds: [],
      channelId: null,
    });
  });

  it('takes a scope, a color, and the hand-picked golems, and refuses bad ones', () => {
    expect(parseCreateBoardRequest({ name: 'Shop', scope: 'work', color: '#AA33cc' }).success).toBe(
      true,
    );
    expect(parseUpdateBoardRequest({ scope: 'team' }).success).toBe(false);
    expect(parseUpdateBoardRequest({ color: 'red' }).success).toBe(false);
    expect(parseUpdateBoardRequest({ color: null }).success).toBe(true);
    expect(parseUpdateBoardRequest({ golemIds: ['g1', 'g2'] }).success).toBe(true);
    expect(parseUpdateBoardRequest({ golemIds: ['g1', 'g1'] }).success).toBe(false);
    expect(
      parseUpdateBoardRequest({ golemIds: Array.from({ length: 21 }, (_, i) => `g${i}`) }).success,
    ).toBe(false);
  });

  it('reads a channel from an older gateway as no project channel', () => {
    const parsed = parseChannelSummary({
      id: 'c1',
      title: 'Talk',
      state: 'active',
      bearerId: 'g1',
      participants: ['g1'],
      boardId: null,
      cardId: null,
      cardTitle: null,
      running: false,
      messageCount: 0,
      createdAt: '2026-12-01T10:00:00.000Z',
      updatedAt: '2026-12-01T10:00:00.000Z',
    });
    expect(parsed.data?.project).toBe(false);
  });
});

describe('projectGolemIds', () => {
  it('lists the hand-picked golems first, then each card golem once, in the cards order', () => {
    expect(
      projectGolemIds(
        ['g3'],
        [
          { golemId: 'g1' },
          { golemId: null },
          { golemId: 'g3' },
          { golemId: 'g2' },
          { golemId: 'g1' },
        ],
      ),
    ).toEqual(['g3', 'g1', 'g2']);
  });

  it('is empty for a project with no golem anywhere', () => {
    expect(projectGolemIds([], [{ golemId: null }])).toEqual([]);
  });
});

describe('projectColor', () => {
  it('keeps the color the owner picked', () => {
    expect(projectColor({ id: 'b1', color: '#123456' })).toBe('#123456');
  });

  it('picks the same palette color for the same board every time', () => {
    const first = projectColor({ id: 'board-42', color: null });
    expect(projectColors).toContain(first);
    expect(projectColor({ id: 'board-42', color: null })).toBe(first);
    expect(textHash('board-42')).toBe(textHash('board-42'));
    expect(textHash('a')).not.toBe(textHash('b'));
  });
});

describe('activeCardCount', () => {
  it('counts the cards to do, running, and in review', () => {
    expect(activeCardCount(counts)).toBe(6);
  });
});

describe('the project channel', () => {
  it('is borne by the default golem when it is one of the project, else by the first golem', () => {
    expect(projectChannelBearer(['g1', 'g2'], 'g2')).toBe('g2');
    expect(projectChannelBearer(['g1', 'g2'], 'g9')).toBe('g1');
    expect(projectChannelBearer(['g1'], null)).toBe('g1');
    expect(projectChannelBearer([], 'g1')).toBeNull();
  });

  it('only adds golems: one that left stays, newcomers follow in order', () => {
    expect(projectChannelParticipants(['g1', 'g2'], ['g2', 'g3'])).toEqual(['g1', 'g2', 'g3']);
    expect(projectChannelParticipants(['g1'], [])).toEqual(['g1']);
  });

  it('adds no more golems than a channel holds', () => {
    expect(projectChannelParticipants(['g1', 'g2'], ['g3', 'g4', 'g5'], 3)).toEqual([
      'g1',
      'g2',
      'g3',
    ]);
  });

  it('changes nothing when the golems are already in', () => {
    const current = ['g1', 'g2'];
    expect(projectChannelParticipants(current, ['g2', 'g1'])).toEqual(current);
  });
});
