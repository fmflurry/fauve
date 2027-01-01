import { describe, expect, it } from 'vitest';
import {
  boardAnswer,
  boardTag,
  cardWaves,
  dependencyCycle,
  openDependencies,
  parseBoard,
  parseBoardCard,
  parseArchivedCards,
  parseBoardActivityList,
  parseBoardList,
  parseBoardSummary,
  parseCreateBoardRequest,
  parseCreateCardRequest,
  parseMoveCardRequest,
  parseUpdateBoardRequest,
  parseUpdateCardRequest,
  pullRequestLinks,
  taggedBoardNames,
} from './boards.js';
import { inferWorkItemUrl } from './work-item.js';
import { parseBotStreamEvent } from './events.js';

describe('board requests', () => {
  it('restricts resolution defaults to unique field references outside System', () => {
    const row = { type: 'Bug', field: 'Custom.Build', value: 'R1' };
    const accepts = (resolutionDefaults: unknown[]) =>
      parseUpdateBoardRequest({ resolutionDefaults }).success;
    expect(accepts([row, { ...row, type: 'Task' }])).toBe(true);
    expect(accepts([row, { ...row, value: 'R2' }])).toBe(false);
    for (const field of ['System.State', 'system.AssignedTo', 'Other/field', 'Build', 'A.B\nC.D']) {
      expect(accepts([{ ...row, field }])).toBe(false);
    }
    expect(parseUpdateCardRequest({ workItemSync: 'checked' }).success).toBe(false);
  });

  it('takes a name with optional text, cleans hidden characters, and refuses an unknown key', () => {
    expect(
      parseCreateBoardRequest({ name: 'Shop', context: 'Repo at ~/shop\nUse pnpm' }).success,
    ).toBe(true);
    expect(parseCreateBoardRequest({ name: '  ' }).success).toBe(false);
    expect(parseCreateBoardRequest({ name: 'Shop\u202e' }).data?.name).toBe('Shop');
    expect(parseCreateBoardRequest({ name: 'Shop\tFront' }).success).toBe(false);
    expect(parseCreateBoardRequest({ name: 'Shop', owner: 'x' }).success).toBe(false);
    expect(parseCreateBoardRequest({ name: 'Shop', context: 'a\u0007b' }).data?.context).toBe('ab');
    expect(parseCreateBoardRequest({ name: 'Shop', context: 'a\tb\r\nc' }).success).toBe(true);
    expect(
      parseCreateBoardRequest({ name: 'Shop', context: 'dev \u{1f468}\u200d\u{1f4bb}' }).success,
    ).toBe(true);
    expect(parseCreateBoardRequest({ name: 'Shop', context: 'a\u202eb' }).data?.context).toBe('ab');
    expect(parseCreateBoardRequest({ name: 'Shop', context: 'a\u{e0101}b' }).data?.context).toBe(
      'ab',
    );
    expect(parseCreateBoardRequest({ name: 'Shop', context: '\u2764\ufe0f' }).success).toBe(true);
    expect(parseUpdateBoardRequest({}).success).toBe(false);
    expect(parseUpdateBoardRequest({ autoRun: true }).success).toBe(true);
  });

  it('sets or clears the default golem, and reads an older board with none', () => {
    expect(parseUpdateBoardRequest({ defaultGolemId: 'g1' }).success).toBe(true);
    expect(parseUpdateBoardRequest({ defaultGolemId: null }).success).toBe(true);
    expect(parseUpdateBoardRequest({ defaultGolemId: '' }).success).toBe(false);
    expect(parseCreateBoardRequest({ name: 'Shop', defaultGolemId: 'g1' }).success).toBe(true);
    const older = parseBoardSummary({
      id: 'b1',
      name: 'Shop',
      description: '',
      autoRun: false,
      createdAt: '2026-11-28T10:00:00.000Z',
      updatedAt: '2026-11-28T10:00:00.000Z',
      counts: { backlog: 0, todo: 0, running: 0, review: 0, done: 0, failed: 0 },
    });
    expect(older.success).toBe(true);
    expect(older.data?.defaultGolemId).toBeNull();
  });

  it('opens a card only in backlog or todo and refuses a repeated dependency', () => {
    expect(parseCreateCardRequest({ title: 'Auth API', column: 'todo' }).success).toBe(true);
    expect(parseCreateCardRequest({ title: 'Auth API', column: 'running' }).success).toBe(false);
    expect(parseCreateCardRequest({ title: 'Auth API', dependsOn: ['a', 'a'] }).success).toBe(
      false,
    );
    expect(parseUpdateCardRequest({}).success).toBe(false);
    expect(parseUpdateCardRequest({ golemId: null }).success).toBe(true);
  });

  it('never lets the owner move a card into running', () => {
    expect(parseMoveCardRequest({ column: 'review', position: 0 }).success).toBe(true);
    expect(parseMoveCardRequest({ column: 'running', position: 0 }).success).toBe(false);
    expect(parseMoveCardRequest({ column: 'done', position: -1 }).success).toBe(false);
  });

  it('takes a forced move or a merge first, never both, and only towards Done', () => {
    const move = (column: string, choice: object) =>
      parseMoveCardRequest({
        column,
        position: 0,
        mergeCheck: {
          column: 'review',
          updatedAt: '2026-12-24T10:00:00.000Z',
          runCount: 1,
          pullRequests: ['#4'],
          ...choice,
        },
      }).success;
    expect(move('done', { merge: true })).toBe(true);
    expect(move('done', { force: true })).toBe(true);
    expect(move('done', { force: true, merge: true })).toBe(false);
    expect(move('todo', { merge: true })).toBe(false);
  });
});

describe('a board that ships every card', () => {
  const coderDefaults = { target: 'shop', binding: 'a'.repeat(64) };
  const summary = {
    id: 'b1',
    name: 'Shop',
    description: '',
    autoRun: false,
    createdAt: '2026-11-28T10:00:00.000Z',
    updatedAt: '2026-11-28T10:00:00.000Z',
    counts: { backlog: 0, todo: 0, running: 0, review: 0, done: 0, failed: 0 },
  };

  it('keeps the options an older app knows, and says beside them that the cards ship', () => {
    const answer = boardAnswer({ ...summary, coderDefaults: { ...coderDefaults, ship: true } });
    expect(answer).toEqual({ ...summary, coderDefaults, shipCards: true });
    for (const defaults of [{ ...coderDefaults, ship: false }, coderDefaults, null, undefined]) {
      const kept = defaults && coderDefaults;
      expect(boardAnswer({ ...summary, coderDefaults: defaults })).toEqual({
        ...summary,
        coderDefaults: kept,
      });
    }
  });

  it('reads the answer back as a coding option, alone and in a list', () => {
    const answer = boardAnswer({ ...summary, coderDefaults: { ...coderDefaults, ship: true } });
    const board = parseBoard({ ...answer, context: '', cards: [] });
    const [listed] = parseBoardList({ boards: [answer] }).data?.boards ?? [];
    for (const read of [board.data, parseBoardSummary(answer).data, listed]) {
      expect(read?.coderDefaults).toEqual({ ...coderDefaults, ship: true });
      expect(read).not.toHaveProperty('shipCards');
    }
    expect(parseBoardSummary({ ...answer, shipCards: undefined }).data?.coderDefaults).toEqual(
      coderDefaults,
    );
    expect(parseBoardSummary({ ...answer, coderDefaults: null }).data?.coderDefaults).toBeNull();
  });
});

describe('dependencies', () => {
  const cards = [
    { id: 'schema', dependsOn: [] },
    { id: 'auth', dependsOn: ['schema'] },
    { id: 'payment', dependsOn: ['auth'] },
  ];

  it('finds a loop through other cards and allows a plain chain', () => {
    expect(dependencyCycle(cards, 'schema', ['payment'])).toBe(true);
    expect(dependencyCycle(cards, 'auth', ['auth'])).toBe(true);
    expect(dependencyCycle(cards, 'tests', ['payment', 'schema'])).toBe(false);
  });

  it('lists the dependencies not done yet', () => {
    const columns = [
      { id: 'schema', column: 'done' as const },
      { id: 'auth', column: 'review' as const },
    ];
    expect(openDependencies(columns, { dependsOn: ['schema', 'auth'] })).toEqual(['auth']);
    expect(openDependencies(columns, { dependsOn: ['schema'] })).toEqual([]);
  });

  it('puts each card one wave past its deepest dependency', () => {
    const waves = cardWaves([...cards, { id: 'tests', dependsOn: ['payment', 'schema'] }]);
    expect(waves.get('schema')).toBe(0);
    expect(waves.get('auth')).toBe(1);
    expect(waves.get('tests')).toBe(3);
  });
});

describe('board.changed event', () => {
  it('parses on the live stream', () => {
    expect(parseBotStreamEvent({ type: 'board.changed', boardId: 'b1' })).toEqual({
      success: true,
      data: { type: 'board.changed', boardId: 'b1' },
    });
  });
});

describe('board tags', () => {
  const names = ['Shop', 'Shop Archive', 'Blog'];

  it('writes a tag as @board/ and the name', () => {
    expect(boardTag('Shop')).toBe('@board/Shop');
  });

  it('finds each tagged name once, the longest name first, in any case', () => {
    expect(
      taggedBoardNames(
        'Look at @board/shop archive, then @board/Blog and @board/shop again',
        names,
      ),
    ).toEqual(['Shop Archive', 'Blog', 'Shop']);
    expect(taggedBoardNames('see @board/Blog.', names)).toEqual(['Blog']);
  });

  it('leaves a name nobody has, a longer word, and an address alone', () => {
    expect(taggedBoardNames('@board/Nope and @board/Shops', names)).toEqual([]);
    expect(taggedBoardNames('mail me@board/Shop', names)).toEqual([]);
    expect(taggedBoardNames('@Shop', names)).toEqual([]);
  });

  it('reads at most five boards of one message', () => {
    const many = ['A', 'B', 'C', 'D', 'E', 'F'];
    expect(taggedBoardNames(many.map((name) => `@board/${name}`).join(' '), many)).toHaveLength(5);
  });
});

describe('pull request links', () => {
  it('accepts multiple explicit PRs, normalizes duplicates and rejects a bad batch', () => {
    const addPullRequests = [
      ' https://github.com/Team/Web/pull/42/ ',
      'team/web#42',
      'Team/API#42',
    ];
    for (const parse of [parseCreateCardRequest, parseUpdateCardRequest]) {
      expect(parse({ title: 'Ship', addPullRequests }).data?.addPullRequests).toEqual([
        'team/web#42',
        'team/api#42',
      ]);
      for (const bad of ['#42', 'https://github.com/team/web/issues/42', 'team/..#42', 'a/b#0']) {
        expect(parse({ title: 'Ship', addPullRequests: [...addPullRequests, bad] }).success).toBe(
          false,
        );
      }
    }
  });

  it('allows a correction only for the requested number or an explicit dismissal', () => {
    const repair = (resolutions: Record<string, string | null>) =>
      parseUpdateCardRequest({
        repairPullRequests: { updatedAt: '2026-12-01T10:00:00Z', runCount: 1, resolutions },
      });
    expect(
      repair({ '#117': 'https://github.com/Team/Web/pull/117', '#400': null }).data,
    ).toMatchObject({
      repairPullRequests: { resolutions: { '#117': 'team/web#117', '#400': null } },
    });
    for (const resolutions of [
      { '#117': 'team/web#11' },
      { '#117': '#117' },
      { 'team/web#117': null },
    ]) {
      expect(repair(resolutions).success).toBe(false);
    }
  });

  it('reads a number alone in the watched repository only when no other one is named', () => {
    expect(pullRequestLinks(['#4', 'team/web#4', '#5'], 'Team/Web')).toEqual([
      'team/web#4',
      'team/web#5',
    ]);
    expect(pullRequestLinks(['#4', 'bad/../path#1'], 'team/web')).toEqual([
      'team/web#4',
      'bad/../path#1',
    ]);
    expect(pullRequestLinks(['team/api#622', '#622'], 'team/web')).toEqual([
      'team/api#622',
      '#622',
    ]);
  });

  it('keeps the same number of two repositories, and a number without a watched repository', () => {
    const both = ['team/api#622', 'team/web#622'];
    expect(pullRequestLinks(both, 'team/web')).toEqual(both);
    expect(pullRequestLinks(['#4', '#4'])).toEqual(['#4']);
  });

  it('keeps a number alone on a card a coding session has a checkout for', () => {
    expect(pullRequestLinks(['#4'], 'team/web', true)).toEqual(['#4']);
    expect(pullRequestLinks(['#4', 'team/web#4'], 'team/web', true)).toEqual(['#4', 'team/web#4']);
    expect(pullRequestLinks(['#4'], 'team/web', false)).toEqual(['team/web#4']);
  });
});

describe('work item URLs', () => {
  it('accepts web trackers and rejects unsafe or incomplete targets', () => {
    expect(
      parseCreateCardRequest({ title: 'Story', workItemUrl: ' https://tracker.example/12 ' }).data
        ?.workItemUrl,
    ).toBe('https://tracker.example/12');
    for (const workItemUrl of [
      '#42',
      'file:///tmp',
      'javascript:alert(1)',
      'https://user:pw@example.org',
      'https://',
      'https://host/one two',
      'https://host/' + 'x'.repeat(2048),
    ]) {
      expect(parseUpdateCardRequest({ workItemUrl }).success).toBe(false);
    }
  });
  it('recognizes a unique Azure URL without guessing from a number or other sites', () => {
    const url = 'https://team.visualstudio.com/Project/_workitems/edit/42';
    expect(inferWorkItemUrl(url + ' ' + url + '/')).toBe(url);
    expect(inferWorkItemUrl(url + ' ' + url + '1')).toBeNull();
    expect(
      inferWorkItemUrl('AB#42 https://dev.azure.com.evil/org/project/_workitems/edit/42'),
    ).toBeNull();
  });
});

describe('board response recovery', () => {
  const at = '2026-12-25T10:00:00Z';
  const base = {
    id: 'shop',
    name: 'Shop',
    description: '',
    createdAt: at,
    updatedAt: at,
    autoRun: false,
    context: '',
  };
  const item = {
    id: 'a',
    boardId: 'shop',
    title: 'Alpha',
    description: 'Task',
    column: 'todo',
    createdAt: at,
    updatedAt: at,
    position: 1,
    golemId: null,
    tags: [],
    dependsOn: [],
    runCount: 0,
    priority: 'high',
    lastRun: null,
    archivedAt: null,
  };
  it('keeps a card addressable when any one non-identity field is absent or malformed', () => {
    const fields = {
      ...item,
      workItemUrl: null,
      workItemReview: null,
      attachments: [],
      pullRequests: [],
      checkedOut: false,
    };
    for (const key of Object.keys(fields)) {
      if (key === 'id' || key === 'boardId') continue;
      for (const value of [undefined, null, { invalid: true }]) {
        const damaged = { ...fields, [key]: value };
        const opened = parseBoard({ ...base, cards: [damaged] });
        expect(opened.data?.cards[0]?.id, key).toBe('a');
        expect(parseBoardCard(opened.data?.cards[0]).data, key).toEqual(opened.data?.cards[0]);
      }
    }
  });

  it('allows the archive to outgrow the active board', () => {
    const cards = Array.from({ length: 201 }, (_, i) => ({
      ...item,
      id: String(i),
      archivedAt: at,
    }));
    expect(parseArchivedCards({ cards }).data?.cards).toHaveLength(201);
  });

  it('recovers fields without making up identities or dropping valid neighbours', () => {
    const file = {
      id: 'eeeeeeee-eeee-4444-8888-eeeeeeeeeeee',
      name: 'a.md',
      mime: 'text/plain',
      token: 'a'.repeat(32),
      size: 12,
    };
    const damaged = {
      ...item,
      title: '',
      workItemUrl: 'javascript:bad',
      description: 'x'.repeat(4325),
      priority: '???',
      tags: ['good', '', 'GOOD', 'fine'],
      attachments: [{ ...file, token: 'oops' }, file],
      lastRun: { startedAt: at, result: 'ok', error: 'a'.repeat(700), finishedAt: 'bad' },
    };
    const board = parseBoard({
      ...base,
      cards: [
        damaged,
        null,
        { ...item, id: '' },
        { ...item, boardId: 'foreign' },
        { ...item, id: 'b' },
      ],
    });
    expect(board.data?.cards.map((card) => card.id)).toEqual(['a', 'b']);
    const first = board.data?.cards[0];
    expect(first).toMatchObject({
      title: 'Untitled card',
      workItemUrl: null,
      tags: ['good', 'fine'],
      priority: 'normal',
      attachments: [file],
      lastRun: { result: 'ok', finishedAt: null },
      originalDescription: damaged.description,
    });
    expect(first?.description).toHaveLength(4000);
    expect(first?.lastRun?.error).toHaveLength(500);
    expect(parseBoardCard(first).data).toEqual(first);
    expect(parseArchivedCards({ cards: [damaged, null] }).data?.cards).toEqual([first]);
    expect(parseBoardCard({ ...item, id: '' }).success).toBe(false);
    expect(parseBoard({ ...base, cards: 'bad' }).success).toBe(false);
    expect(parseBoard({ ...base, id: '', cards: [] }).success).toBe(false);
    expect(parseUpdateCardRequest({ description: damaged.description }).success).toBe(false);
    expect(parseCreateCardRequest({ title: 'a', originalDescription: 'a' }).success).toBe(false);
  });

  it('keeps board lists and history usable while refusing invalid inputs and shipping options', () => {
    const damaged = {
      ...base,
      color: '#12',
      coderDefaults: { binding: 'x' },
      shipCards: true,
      counts: { todo: 4, done: -1 },
    };
    const list = parseBoardList({ boards: [damaged, {}, { ...base, id: 'other' }] });
    expect(list.data?.boards.map((board) => board.id)).toEqual(['shop', 'other']);
    expect(list.data?.boards[0]).toMatchObject({
      coderDefaults: null,
      color: null,
      counts: { todo: 4, done: 0 },
    });
    expect(parseUpdateBoardRequest({ color: '#12' }).success).toBe(false);
    const event = {
      id: 'e',
      boardId: 'shop',
      boardName: 'Shop',
      cardId: 'a',
      cardTitle: '',
      kind: 'created',
      detail: 'x'.repeat(333),
      createdAt: at,
    };
    const journal = parseBoardActivityList({ events: [event, { ...event, kind: 'invalid' }] });
    expect(journal.data?.events).toHaveLength(1);
    expect(journal.data?.events[0]?.detail).toHaveLength(300);
  });
});
