import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  boardMergeCheck,
  checkCardPulls,
  mergeCardPulls,
  ownPulls,
  pullRequests,
  singlePullRequest,
} from './board-prs.js';
import { snapshotFromGh, type PrSource } from './pr-watch.js';
import { openBotStore, type BotStore } from './store.js';

const now = () => new Date('2026-12-18T10:00:00Z');
const at = now().toISOString();
let dir: string;
let store: BotStore;
function setup(description = '') {
  dir = mkdtempSync(path.join(tmpdir(), 'fauve-board-merge-'));
  const file = path.join(dir, 'board.sqlite');
  store = openBotStore(file);
  store.createBoard({ id: 'b', name: 'Shop', context: '', description: '', autoRun: false }, at);
  store.createCard(
    'b',
    { id: 'c', title: 'Checkout', description, priority: 'normal', dependsOn: [], column: 'todo' },
    at,
  );
  return file;
}
afterEach(() => {
  store?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

const source = (state: string): PrSource => ({
  listOpen: async () => [],
  get: async (number) => snapshotFromGh({ number, state }),
  merge: async () => undefined,
});

const mergedAt = (times: Record<number, string>): PrSource => ({
  listOpen: async () => [],
  get: async (number) =>
    snapshotFromGh({
      number,
      state: times[number] ? 'MERGED' : 'OPEN',
      mergedAt: times[number] ?? null,
    }),
  merge: async () => undefined,
});

function shippingRun(result: string, startedAt = at) {
  store.startCardRun('b', 'c', startedAt);
  store.shipCardRun('c');
  store.finishCardRun(
    'c',
    { column: 'done', result, error: null, assistantMessageId: null },
    startedAt,
  );
}

describe('board pull requests', () => {
  it('checks each qualified PR once and refuses missing or mismatched snapshots', async () => {
    const get = vi.fn(source('MERGED').get);
    const watcher = { config: { repo: 'Team/Web' }, source: { ...source('MERGED'), get } };
    const other = vi.fn(() => source('CLOSED'));
    expect(await checkCardPulls(['#4', 'team/web#4'], watcher, other)).toBe('merged');
    expect(get).toHaveBeenCalledTimes(1);
    expect(await checkCardPulls(['team/web#4', 'team/api#4'], watcher, other)).toEqual({
      unmerged: 'team/api#4',
    });
    expect(other).toHaveBeenCalledWith('team/api');
    get.mockResolvedValueOnce(snapshotFromGh({ number: 5, state: 'MERGED' }));
    expect(await checkCardPulls(['#4'], watcher)).toBe('unavailable');
    expect(await checkCardPulls(['#4'], undefined, other)).toBe('unavailable');
    expect(other).toHaveBeenCalledTimes(1);
  });

  it('asks no repository about a number that could be in two', async () => {
    const other = vi.fn(() => source('MERGED'));
    const watcher = { config: { repo: 'team/web' }, source: { ...source('MERGED'), get: vi.fn() } };
    expect(await checkCardPulls(['team/api#4', '#5'], watcher, other)).toEqual({
      refused: 'Fauve does not know which repository PR #5 is in.',
    });
    expect(watcher.source.get).not.toHaveBeenCalled();
    expect(other).not.toHaveBeenCalled();
  });

  it('distinguishes repositories and ignores bare issue numbers', () => {
    expect(
      pullRequests(
        'Fixes #7. [PR #4](https://github.com/Team/Web/pull/4/files) https://github.com/team/api/pull/4. PRs #10, #11, and #12.',
      ),
    ).toEqual(['team/web#4', 'team/api#4', '#10', '#11', '#12']);
    expect(pullRequests('Issue #123 and https://github.com/team/web/issues/25')).toEqual([]);
    const nowhere = 'https://github.com/team/../pull/4';
    expect(pullRequests(nowhere)).toEqual([]);
    expect(singlePullRequest(nowhere)).toBeNull();
  });

  const api = 'https://github.com/team/api/pull/4';

  it('reads qualified PR lists without turning issue references or repository digits into PRs', () => {
    expect(pullRequests('Fixes team/shop#91. PRs Team/API2#117, team/web#400 and #22.')).toEqual([
      'team/api2#117',
      'team/web#400',
      '#22',
    ]);
    expect(singlePullRequest('Team/API#117')).toBe('team/api#117');
    expect(pullRequests('PR #4 and PR Team/API#4')).toEqual(['team/api#4']);
    expect(pullRequests('PR: 117 tests passed. PR: 400 Bad Request.')).toEqual([]);
    expect(pullRequests('PRs: 117, #400')).toEqual(['#117', '#400']);
    expect(pullRequests('PR: 117 is ready.')).toEqual(['#117']);
    expect(pullRequests('PRs https://github.com/team/shop/pull/676, team/web#400, #117')).toEqual([
      'team/shop#676',
      'team/web#400',
      '#117',
    ]);
    expect(pullRequests('PRs team/web#400, https://github.com/team/shop/pull/676, #117')).toContain(
      '#117',
    );
    expect(singlePullRequest('https://github.com/team/shop/pull/676/files?diff=split')).toBe(
      'team/shop#676',
    );
  });

  it('keeps a PR number followed by a description of its checks', () => {
    expect(
      pullRequests('PR 117 checks are pending. https://github.com/team/shop/pull/42 is merged.'),
    ).toEqual(['team/shop#42', '#117']);
  });

  it('continues a mixed PR list after a GitHub query or fragment', () => {
    for (const suffix of ['/files?diff=split', '#issuecomment-123']) {
      expect(
        pullRequests(`PRs https://github.com/team/shop/pull/676${suffix}, team/web#400, #117`),
      ).toEqual(['team/shop#676', 'team/web#400', '#117']);
    }
  });

  it('reads a number as the short form of the link in the same text, in any repository', () => {
    for (const text of ['PR #4 and ' + api, `PR #4 (${api})`, `${api}. PR #4 is open`]) {
      expect(pullRequests(text)).toEqual(['team/api#4']);
      for (const shipping of [undefined, []]) {
        expect(pullRequests(text, ['team/web#1'], shipping, ['team/web'])).toEqual([
          'team/web#1',
          'team/api#4',
        ]);
      }
    }
  });

  it('reads a number in the repository the card works in, whatever its links name', () => {
    for (const shipping of [undefined, []]) {
      const read = (text: string, previous: string[]) =>
        pullRequests(text, previous, shipping, ['team/api']);
      expect(read('PR #5 is open', [])).toEqual(['team/api#5']);
      expect(read('PR #4 is open', ['team/web#4', 'team/api#1'])).toEqual([
        'team/web#4',
        'team/api#1',
        'team/api#4',
      ]);
      expect(read('', ['#4', 'team/web#4'])).toEqual(['team/api#4', 'team/web#4']);
    }
  });

  it('reads a bare number of a shipping card in the one repository its links name', () => {
    expect(pullRequests('PR #5 follows ' + api, [], [])).toEqual(['team/api#4', 'team/api#5']);
    expect(pullRequests('PR #5', [], ['team/api#4'])).toEqual(['team/api#5']);
    expect(pullRequests(api, ['#5'], [])).toEqual(['team/api#5', 'team/api#4']);
    expect(pullRequests('PR #5', ['team/api#4'], [], [''])).toEqual(['team/api#4', 'team/api#5']);
  });

  it('gives a number of any other card no repository that only another number names', () => {
    expect(pullRequests('PR #5 follows ' + api)).toEqual(['team/api#4', '#5']);
    expect(pullRequests(api, ['#5'])).toEqual(['#5', 'team/api#4']);
    expect(pullRequests('PR #4 is open', ['team/api#14'])).toEqual(['team/api#14', '#4']);
    expect(pullRequests('PR #5', ['team/api#4'], undefined, [''])).toEqual(['team/api#4', '#5']);
  });

  it('reads a number again as the link the card has, while its links name one repository', () => {
    expect(pullRequests('PR #4 is open', ['team/api#4', 'team/api#5'])).toEqual([
      'team/api#4',
      'team/api#5',
    ]);
    expect(pullRequests('', ['#4', 'team/api#4'])).toEqual(['team/api#4']);
  });

  it('never takes a pull request of another repository for one with the same number', () => {
    for (const shipping of [undefined, []]) {
      expect(pullRequests('PR #5 is merged', [], shipping)).toEqual(['#5']);
      expect(pullRequests('PR #5 follows ' + api, ['team/web#1'], shipping)).toEqual([
        'team/web#1',
        'team/api#4',
        '#5',
      ]);
      expect(pullRequests('PR #4', ['team/api#4', 'team/web#1'], shipping)).toEqual([
        'team/api#4',
        'team/web#1',
        '#4',
      ]);
      for (const other of ['team/web', '']) {
        const checkouts = ['team/api', other];
        expect(pullRequests('PR #4', ['team/api#4'], shipping, checkouts)).toEqual([
          'team/api#4',
          '#4',
        ]);
      }
    }
    expect(pullRequests('PR #4', [], ['team/api#4', 'team/web#4'])).toEqual(['#4']);
    const both = `${api} and https://github.com/team/web/pull/4`;
    expect(pullRequests(both)).toEqual(['team/api#4', 'team/web#4']);
  });

  it.each([
    ['number then link', ['PR #622 is open', 'https://github.com/team/api/pull/622 is ready']],
    ['link then number', ['https://github.com/team/api/pull/622 is open', 'PR #622 is ready']],
  ])('shows and waits for one pull request over two runs: %s', async (_, reports) => {
    setup();
    for (const result of reports) {
      store.startCardRun('b', 'c', at);
      store.finishCardRun(
        'c',
        { column: 'done', result, error: null, assistantMessageId: null },
        at,
      );
    }
    expect(store.getCard('b', 'c')).toMatchObject({
      column: 'review',
      pullRequests: ['team/api#622'],
    });
    const fauve = vi.fn(source('OPEN').get);
    const poll = boardMergeCheck(store, 'examples/fauve', now, vi.fn(), () => source('MERGED'));
    await poll(new Map(), { ...source('OPEN'), get: fauve });
    expect(fauve).not.toHaveBeenCalled();
    expect(store.getCard('b', 'c')?.column).toBe('done');
  });

  it('shows and waits for one pull request on a card saved with both forms', async () => {
    const file = setup();
    store.startCardRun('b', 'c', at);
    const result = 'https://github.com/team/api/pull/622 is open';
    store.finishCardRun('c', { column: 'done', result, error: null, assistantMessageId: null }, at);
    store.close();
    const db = new DatabaseSync(file);
    db.prepare('UPDATE board_cards SET pull_requests = ?').run('["team/api#622","#622"]');
    db.close();
    store = openBotStore(file);
    expect(store.getCard('b', 'c')).toMatchObject({
      column: 'review',
      pullRequests: ['team/api#622'],
    });
    const poll = boardMergeCheck(store, 'examples/fauve', now, vi.fn(), () => source('MERGED'));
    await poll(new Map(), source('OPEN'));
    expect(store.getCard('b', 'c')?.column).toBe('done');
  });

  const worksIn = (repo: string | null, root = '/project') =>
    store.bindWorktree('c', { root, directory: root + '-wt', branch: 'x', managed: true }, repo);
  const finish = (result: string) => {
    store.startCardRun('b', 'c', at);
    store.finishCardRun('c', { column: 'done', result, error: null, assistantMessageId: null }, at);
    return store.getCard('b', 'c');
  };

  it('links and waits for the pull request in the repository the card worked in', async () => {
    const file = setup();
    worksIn('team/api');
    expect(finish('PR #622 is open')).toMatchObject({
      column: 'review',
      pullRequests: ['team/api#622'],
    });
    store.close();
    store = openBotStore(file);
    expect(store.getCard('b', 'c')?.pullRequests).toEqual(['team/api#622']);
    const fauve = vi.fn(source('MERGED').get);
    const api = vi.fn(() => source('OPEN'));
    const poll = boardMergeCheck(store, 'examples/fauve', now, vi.fn(), api);
    await poll(new Map(), { ...source('MERGED'), get: fauve });
    expect(fauve).not.toHaveBeenCalled();
    expect(store.getCard('b', 'c')?.column).toBe('review');
    api.mockReturnValue(source('MERGED'));
    await poll(new Map(), { ...source('MERGED'), get: fauve });
    expect(api).toHaveBeenLastCalledWith('team/api');
    expect(store.getCard('b', 'c')?.column).toBe('done');
  });

  it('reads the numbers of the card itself and of a manual report in that repository', () => {
    setup('Rebase PR #7. Compare with https://github.com/team/web/pull/2');
    worksIn('team/api');
    expect(store.getCard('b', 'c')?.pullRequests).toEqual(['team/web#2', 'team/api#7']);
    store.moveCard('b', 'c', 'done', 0, at, { report: 'PR #8 is merged' });
    expect(store.getCard('b', 'c')?.pullRequests).toEqual([
      'team/api#8',
      'team/web#2',
      'team/api#7',
    ]);
  });

  it('keeps two pull requests with one number when the card has one in each repository', () => {
    setup();
    worksIn('team/api');
    expect(
      finish('PR #622 is open, like https://github.com/team/web/pull/9')?.pullRequests,
    ).toEqual(['team/web#9', 'team/api#622']);
    expect(finish('https://github.com/team/web/pull/622 is open')?.pullRequests).toEqual([
      'team/web#9',
      'team/api#622',
      'team/web#622',
    ]);
  });

  it.each([
    ['two repositories', ['team/api', 'team/web']],
    ['one it does not know', ['team/api', null]],
  ])('does not choose between checkouts of %s', (_, repos) => {
    setup();
    repos.forEach((repo, i) => worksIn(repo, '/project-' + i));
    expect(finish('https://github.com/team/api/pull/1 is open')?.pullRequests).toEqual([
      'team/api#1',
    ]);
    expect(finish('PR #622 is open')?.pullRequests).toEqual(['team/api#1', '#622']);
  });

  it.each([
    ['two repositories', ['team/api', 'team/web']],
    ['one repository and one it does not know', ['team/api', null]],
    ['a repository it does not know', [null]],
  ])('never takes the watched repository for a card with checkouts of %s', async (_, repos) => {
    setup();
    repos.forEach((repo, i) => worksIn(repo, '/project-' + i));
    const card = finish('PR #622 is open')!;
    expect(card).toMatchObject({ column: 'review', pullRequests: ['#622'], checkedOut: true });

    const get = vi.fn(source('MERGED').get);
    const merge = vi.fn();
    const other = vi.fn(() => ({ ...source('MERGED'), get, merge }));
    const watched = { ...source('MERGED'), get, merge };
    const poll = boardMergeCheck(store, 'examples/fauve', now, vi.fn(), other);
    await poll(new Map([[622, snapshotFromGh({ number: 622, state: 'MERGED' })]]), watched);
    expect(store.getCard('b', 'c')?.column).toBe('review');

    const refused = { refused: 'Fauve does not know which repository PR #622 is in.' };
    for (const watcher of [{ config: { repo: 'examples/fauve' }, source: watched }, undefined]) {
      for (const settle of [checkCardPulls, mergeCardPulls]) {
        expect(await settle(card.pullRequests!, watcher, other, card.checkedOut)).toEqual(refused);
      }
    }
    expect(get).not.toHaveBeenCalled();
    expect(merge).not.toHaveBeenCalled();
  });

  it('reads a number of a card without a checkout in the watched repository', async () => {
    setup();
    const card = finish('PR #622 is open')!;
    expect(card.pullRequests).toEqual(['#622']);
    expect(card).not.toHaveProperty('checkedOut');
    const poll = boardMergeCheck(store, 'examples/fauve', now, vi.fn(), () => source('OPEN'));
    await poll(new Map(), source('MERGED'));
    expect(store.getCard('b', 'c')?.column).toBe('done');
  });

  it('tells the board when a checkout teaches it the repository of a card', async () => {
    setup();
    finish('PR #622 is open');
    const told = vi.fn();
    store.onBoardChange(told);
    await Promise.resolve();
    told.mockClear();
    worksIn('team/api');
    await vi.waitFor(() => expect(told).toHaveBeenCalledExactlyOnceWith('b'));
    worksIn('team/api');
    await new Promise((resolve) => setImmediate(resolve));
    expect(told).toHaveBeenCalledTimes(1);
  });

  it('saves the repository of a pull request linked by its number', () => {
    setup();
    worksIn('team/api');
    store.updateCard('b', 'c', { linkPr: '#622' }, at);
    worksIn('team/web', '/other');
    expect(store.getCard('b', 'c')?.pullRequests).toEqual(['team/api#622']);
  });

  it('corrects a number linked to a shipping card before its repository was learned', () => {
    setup('Builds on https://github.com/team/web/pull/2');
    worksIn(null);
    shippingRun('The branch is pushed.');
    store.updateCard('b', 'c', { linkPr: '#5' }, at);
    store.saveCheckoutRepo('/project', 'team/api');
    expect(store.getCard('b', 'c')?.pullRequests).toEqual(['team/api#5', 'team/web#2']);
  });

  it('records a link once, by number or in full', () => {
    setup();
    worksIn('team/api');
    for (const linkPr of ['#622', 'team/api#622', '#622']) {
      store.updateCard('b', 'c', { linkPr }, at);
    }
    expect(store.getCard('b', 'c')?.pullRequests).toEqual(['team/api#622']);
    const linked = store.cardActivity('2026', '2027', 'b').filter((e) => e.kind === 'updated');
    expect(linked.map((e) => e.detail)).toEqual(['linked #622']);
  });

  it('does not take a pull request the card names for the own one of its checkout', () => {
    setup();
    const report =
      'https://github.com/team/api/pull/1 is merged. https://github.com/team/web/pull/3 is open';
    expect(ownPulls(report, 'Follow-up of PR #1', [], ['team/api'])).toEqual(['team/web#3']);
    expect(ownPulls('PR #5 is open', 'Compare team/web', ['team/web#1'], ['team/api'])).toEqual([
      'team/api#5',
    ]);
  });

  it('learns the repository of a card that was bound before the store kept it', () => {
    const file = setup();
    worksIn('team/api');
    store.close();
    const db = new DatabaseSync(file);
    db.exec('ALTER TABLE coder_card_worktrees DROP COLUMN repo');
    db.close();
    store = openBotStore(file);
    expect(finish('PR #622 is open')?.pullRequests).toEqual(['#622']);
    worksIn('team/api');
    expect(store.getCard('b', 'c')?.pullRequests).toEqual(['team/api#622']);
    expect(store.cardWorktrees('c')).toEqual([
      { root: '/project', directory: '/project-wt', branch: 'x', managed: true },
    ]);
  });

  it('leaves a card in Review when a number could be in two repositories', async () => {
    setup();
    finish('https://github.com/team/api/pull/5 and https://github.com/team/web/pull/2 are open');
    expect(finish('PR #5 is ready')?.pullRequests).toEqual(['team/api#5', 'team/web#2', '#5']);
    const fauve = vi.fn(source('MERGED').get);
    const poll = boardMergeCheck(store, 'examples/fauve', now, vi.fn(), () => source('MERGED'));
    await poll(new Map([[5, snapshotFromGh({ number: 5, state: 'MERGED' })]]), {
      ...source('MERGED'),
      get: fauve,
    });
    expect(fauve).not.toHaveBeenCalled();
    expect(store.getCard('b', 'c')?.column).toBe('review');
  });

  const followUp = 'Follow-up of https://github.com/team/api/pull/1';
  const during = '2026-12-18T10:20:00Z';
  const before = '2026-12-18T09:59:59Z';

  it('repairs legacy links, including a false positive in the task, without hiding new reports', () => {
    const file = setup('Compare PR #400');
    worksIn('team/web');
    worksIn('team/api', '/other');
    finish('PR #117');
    store.close();
    const db = new DatabaseSync(file);
    db.prepare('UPDATE board_cards SET pull_requests = ?').run(
      JSON.stringify([
        ' Team/API#676 ',
        '#117',
        'https://github.com/team/api/pull/676',
        'team/api#654',
      ]),
    );
    db.close();
    store = openBotStore(file);
    const card = () => store.getCard('b', 'c')!;
    expect(card().pullRequests).toEqual(['team/api#676', '#117', 'team/api#654', '#400']);
    const resolutions = { '#117': 'team/web#117', '#400': null };
    const repairPullRequests = { updatedAt: at, runCount: 1, resolutions };
    store.updateCard('b', 'c', { repairPullRequests }, at);
    const repaired = ['team/api#676', 'team/web#117', 'team/api#654'];
    expect(card().pullRequests).toEqual(repaired);
    store.close();
    store = openBotStore(file);
    expect(card()).toMatchObject({
      column: 'review',
      pullRequests: repaired,
      lastRun: { result: 'PR #117' },
    });
    expect(finish('PR #400')?.pullRequests).toEqual([...repaired, '#400']);
    expect(store.updateCard('b', 'c', { repairPullRequests }, at)).toBe('invalid');
    expect(card().pullRequests).toEqual([...repaired, '#400']);
  });

  it('corrects the shipping run evidence only for a PR actually named by the run', async () => {
    setup();
    worksIn('team/web');
    worksIn('team/api', '/other');
    shippingRun('PR #117');
    const repairPullRequests = {
      updatedAt: at,
      runCount: 1,
      resolutions: { '#117': 'team/web#117' },
    };
    store.updateCard('b', 'c', { repairPullRequests, addPullRequests: ['team/api#117'] }, at);
    const times = { 117: before };
    const poll = boardMergeCheck(store, 'team/web', now, vi.fn(), () => mergedAt({ 117: during }));
    await poll(new Map(), mergedAt(times));
    expect(store.getCard('b', 'c')).toMatchObject({
      column: 'review',
      pullRequests: ['team/web#117', 'team/api#117'],
    });
    await boardMergeCheck(store, 'team/web', now, vi.fn(), () => mergedAt({ 117: before }))(
      new Map(),
      mergedAt({ 117: during }),
    );
    expect(store.getCard('b', 'c')?.column).toBe('done');
  });

  it('recognizes an already repaired PR in the next shipping report', async () => {
    setup();
    worksIn(null);
    shippingRun('PR #117');
    const repairPullRequests = {
      updatedAt: at,
      runCount: 1,
      resolutions: { '#117': 'team/api#117' },
    };
    store.updateCard('b', 'c', { repairPullRequests }, at);
    shippingRun('PR #117');
    expect(store.getCard('b', 'c')?.pullRequests).toEqual(['team/api#117']);
    await boardMergeCheck(store, 'team/api', now, vi.fn())(new Map(), mergedAt({ 117: during }));
    expect(store.getCard('b', 'c')?.column).toBe('done');
  });

  it('keeps the other number unresolved after a partial repair of a shipping report', async () => {
    setup();
    worksIn(null);
    shippingRun('PRs #117, #400');
    const repairPullRequests = {
      updatedAt: at,
      runCount: 1,
      resolutions: { '#117': 'team/api#117' },
    };
    store.updateCard('b', 'c', { repairPullRequests }, at);
    const github = mergedAt({ 117: during, 400: during });
    await boardMergeCheck(store, 'team/api', now, vi.fn())(new Map(), github);
    expect(store.getCard('b', 'c')).toMatchObject({
      column: 'review',
      pullRequests: ['team/api#117', '#400'],
    });
  });

  it('uses the owner’s correction for a later run instead of a previous repair’s repository', async () => {
    setup();
    worksIn(null);
    const fix = (runCount: number, resolutions: Record<string, string>) =>
      store.updateCard(
        'b',
        'c',
        { repairPullRequests: { updatedAt: at, runCount, resolutions } },
        at,
      );
    shippingRun('PR #117');
    fix(1, { '#117': 'team/api#117' });
    shippingRun('PR #400');
    expect(store.getCard('b', 'c')?.pullRequests).toEqual(['team/api#117', '#400']);
    fix(2, { '#400': 'team/web#400' });
    const poll = boardMergeCheck(store, 'team/api', now, vi.fn(), () => mergedAt({ 400: during }));
    await poll(new Map(), mergedAt({ 117: before }));
    expect(store.getCard('b', 'c')?.column).toBe('done');
  });

  it('limits a dismissal to the original task and lets a later run ship the same number', async () => {
    setup('Compare PR #400');
    const repairPullRequests = { updatedAt: at, runCount: 0, resolutions: { '#400': null } };
    store.updateCard('b', 'c', { repairPullRequests }, at);
    expect(store.getCard('b', 'c')?.pullRequests).toEqual([]);
    shippingRun('Opened https://github.com/team/api/pull/400');
    await boardMergeCheck(store, 'team/api', now, vi.fn())(new Map(), mergedAt({ 400: during }));
    expect(store.getCard('b', 'c')?.column).toBe('done');
    worksIn('team/web');
    store.updateCard('b', 'c', { description: 'Merge PR #400' }, at);
    expect(store.getCard('b', 'c')).toMatchObject({
      column: 'review',
      pullRequests: ['team/api#400', 'team/web#400'],
    });
  });

  it('still saves the work item choice when added PRs are duplicates', () => {
    setup();
    const addPullRequests = ['team/shop#4'];
    const workItemChoice = { type: 'Task' as const, parent: 7 };
    store.updateCard('b', 'c', { addPullRequests }, at);
    store.updateCard('b', 'c', { addPullRequests, workItemChoice }, at);
    expect(store.getCard('b', 'c')?.workItemReview).toBe(
      'choice:' + JSON.stringify(workItemChoice),
    );
  });

  it('keeps the repository known at shipping time when a duplicate is added', () => {
    setup('PR #7');
    shippingRun('https://github.com/team/api/pull/2');
    const links = ['team/api#2', 'team/api#7'];
    expect(store.getCard('b', 'c')?.pullRequests).toEqual(links);
    store.updateCard('b', 'c', { addPullRequests: ['team/api#2'] }, at);
    expect(store.getCard('b', 'c')?.pullRequests).toEqual(links);
  });

  it('never counts a corrected reference to the task as evidence of a shipping run', async () => {
    setup(followUp);
    worksIn('team/web');
    worksIn('team/api', '/other');
    shippingRun('PR #1 was the base. Push failed.');
    const repairPullRequests = { updatedAt: at, runCount: 1, resolutions: { '#1': 'team/api#1' } };
    store.updateCard('b', 'c', { repairPullRequests }, at);
    const github = mergedAt({ 1: during });
    await boardMergeCheck(store, 'team/api', now, vi.fn())(new Map(), github);
    expect(store.getCard('b', 'c')).toMatchObject({
      column: 'review',
      pullRequests: ['team/api#1'],
    });
  });
  it.each([
    ['its own is merged', followUp, 'https://github.com/team/api/pull/5', before, 'done'],
    ['it names the merged one by number', followUp, 'PR #5 is merged', before, 'done'],
    ['its own is still open', followUp, 'PR #9 is open', during, 'review'],
    ['nothing was opened', followUp, 'The push was refused.', during, 'review'],
    ['it repeats the link of the card', followUp, followUp + '. Push refused.', during, 'review'],
    ['a number could be in two repositories', followUp, 'PR #5 and team/web', during, 'review'],
    ['it names one merged before the run', '', followUp + '. No change.', before, 'review'],
    [
      'only the card names the merged one',
      followUp,
      'https://github.com/team/api/pull/3',
      during,
      'review',
    ],
  ])('closes a shipping card on its own run: %s', async (_, description, report, first, column) => {
    setup(description + (report.includes('team/web') ? ' https://github.com/team/web/pull/2' : ''));
    shippingRun(report);
    expect(store.getCard('b', 'c')?.column).toBe('review');
    const github = mergedAt({ 1: first, 2: during, 3: before, 5: during });
    const poll = boardMergeCheck(store, 'examples/fauve', now, vi.fn(), () => github);
    await poll(new Map(), github);
    expect(store.getCard('b', 'c')?.column).toBe(column);
  });

  it('closes a rerun only when the pull request it names is the one merged since', async () => {
    const link = 'https://github.com/team/api/pull/';
    setup(`Builds on ${link}9`);
    const times: Record<number, string> = { 1: during };
    const github = mergedAt(times);
    const poll = boardMergeCheck(store, 'examples/fauve', now, vi.fn(), () => github);
    const column = async () => {
      await poll(new Map(), github);
      return store.getCard('b', 'c')?.column;
    };
    shippingRun(link + '1');
    expect(await column()).toBe('review');
    shippingRun(`${link}1 was already merged. Push refused.`, '2026-12-18T11:00:00.000Z');
    times[9] = '2026-12-18T11:30:00Z';
    expect(await column()).toBe('review');
    times[2] = '2026-12-18T11:40:00Z';
    store.updateCard('b', 'c', { linkPr: 'team/api#2' }, at);
    expect(await column()).toBe('review');
    times[4] = '2026-12-18T12:20:00Z';
    shippingRun(link + '4', '2026-12-18T12:00:00.000Z');
    expect(await column()).toBe('done');
  });

  it.each([
    ['', 'https://github.com/team/api/pull/5 and https://github.com/team/web/pull/2 are open'],
    ['Builds on https://github.com/team/web/pull/2', 'https://github.com/team/api/pull/5 is open'],
  ])('closes a rerun that names its pull request by number: %s', async (description, report) => {
    setup(description);
    worksIn('team/api');
    shippingRun(report);
    shippingRun('Pushed the fixes to PR #5.', '2026-12-18T10:10:00.000Z');
    expect(store.getCard('b', 'c')).toMatchObject({
      column: 'review',
      pullRequests: ['team/api#5', 'team/web#2'],
    });
    const github = mergedAt({ 2: before, 5: during });
    const poll = boardMergeCheck(store, 'examples/fauve', now, vi.fn(), () => github);
    await poll(new Map(), github);
    expect(store.getCard('b', 'c')?.column).toBe('done');
  });

  it('does not close a rerun that names nothing on the pull request of the run before', async () => {
    setup();
    shippingRun('https://github.com/team/api/pull/1 is open');
    shippingRun('The push was refused.', '2026-12-18T11:00:00.000Z');
    const github = mergedAt({ 1: '2026-12-18T11:30:00Z' });
    const poll = boardMergeCheck(store, 'examples/fauve', now, vi.fn(), () => github);
    await poll(new Map(), github);
    expect(store.getCard('b', 'c')?.column).toBe('review');
  });

  it('counts the pull request a run names before it waits, even by number', async () => {
    setup();
    store.startCardRun('b', 'c', at);
    store.shipCardRun('c');
    const hold = { result: 'PR #5 is open', assistantMessageId: null, waitingFor: 'the checks' };
    store.holdCardRun('c', hold, at);
    const outcome = { column: 'done' as const, error: null, assistantMessageId: null };
    const result = 'Merged. It follows https://github.com/team/api/pull/1';
    store.finishCardRun('c', { ...outcome, result }, at);
    const github = mergedAt({ 1: before, 5: during });
    const poll = boardMergeCheck(store, 'examples/fauve', now, vi.fn(), () => github);
    await poll(new Map(), github);
    expect(store.getCard('b', 'c')).toMatchObject({
      column: 'done',
      pullRequests: ['team/api#5', 'team/api#1'],
    });
  });

  it('does not close a rerun on the merge of an earlier run, nor on a link a golem added', async () => {
    setup();
    const github = mergedAt({
      1: '2026-12-18T10:20:00Z',
      2: '2026-12-18T11:30:00Z',
      3: '2026-12-18T11:30:00Z',
      4: '2026-12-18T12:20:00Z',
    });
    const poll = boardMergeCheck(store, 'examples/fauve', now, vi.fn(), () => github);
    const column = async () => {
      await poll(new Map(), github);
      return store.getCard('b', 'c')?.column;
    };
    const link = 'https://github.com/team/api/pull/';
    shippingRun(link + '1');
    expect(await column()).toBe('done');
    shippingRun('The push was refused.', '2026-12-18T11:00:00.000Z');
    expect(store.getCard('b', 'c')?.pullRequests).toEqual(['team/api#1']);
    expect(await column()).toBe('review');
    store.updateCard('b', 'c', { linkPr: 'team/api#2' }, at);
    store.moveCard('b', 'c', 'done', 0, at, { report: link + '3' });
    expect(await column()).toBe('review');
    shippingRun(`${link}1 is merged. The push was refused.`, '2026-12-18T12:00:00.000Z');
    expect(await column()).toBe('review');
    shippingRun(`${link}4 is merged.`, '2026-12-18T12:10:00.000Z');
    expect(await column()).toBe('done');
  });

  it.each([
    ['2026-12-18T10:20:00Z', 'done'],
    ['2026-12-18T09:20:00Z', 'review'],
    [null, 'review'],
  ])('reads the merge time %s the watcher already has', async (time, column) => {
    setup();
    shippingRun('https://github.com/team/api/pull/1');
    const known = snapshotFromGh({ number: 1, state: 'MERGED', mergedAt: time });
    const poll = boardMergeCheck(store, 'team/api', now, vi.fn());
    await poll(new Map([[1, known]]), source('OPEN'));
    expect(store.getCard('b', 'c')?.column).toBe(column);
  });

  it('does not close a shipping card on the same number in the watched repository', async () => {
    const file = setup();
    shippingRun('PR #4 is merged');
    store.close();
    store = openBotStore(file);
    const card = () => store.getCard('b', 'c')!;
    expect(card()).toMatchObject({ column: 'review', pullRequests: ['#4'] });
    const web = mergedAt({ 1: during, 4: during });
    const poll = boardMergeCheck(store, 'team/web', now, vi.fn(), () => web);
    await poll(new Map(), web);
    expect(card().column).toBe('review');
    store.updateCard('b', 'c', { linkPr: 'team/web#1' }, at);
    await poll(new Map(), web);
    expect(card()).toMatchObject({ column: 'review', pullRequests: ['team/web#4', 'team/web#1'] });
  });

  it('closes a shipping card whose repository was learned after its run', async () => {
    setup();
    worksIn(null);
    shippingRun('PR #5 is open');
    const github = mergedAt({ 5: during });
    const poll = boardMergeCheck(store, 'team/web', now, vi.fn(), () => github);
    await poll(new Map(), github);
    expect(store.getCard('b', 'c')).toMatchObject({ column: 'review', pullRequests: ['#5'] });
    store.saveCheckoutRepo('/project', 'team/api');
    await poll(new Map(), github);
    expect(store.getCard('b', 'c')).toMatchObject({ column: 'done', pullRequests: ['team/api#5'] });
  });

  it('does not close a shipping card on a pull request its text names, once its repository is learned', async () => {
    setup('Based on https://github.com/team/api/pull/5 and https://github.com/team/web/pull/2');
    worksIn(null);
    shippingRun('The push was refused. PR #5 is still the base.');
    store.saveCheckoutRepo('/project', 'team/api');
    const github = mergedAt({ 5: during, 2: during });
    await boardMergeCheck(store, 'team/web', now, vi.fn(), () => github)(new Map(), github);
    expect(store.getCard('b', 'c')).toMatchObject({
      column: 'review',
      pullRequests: ['team/api#5', 'team/web#2'],
    });
  });

  it.each([
    ['its text names', 5, 'review'],
    ['its run made', 1, 'done'],
  ])(
    'knows a pull request %s when the repository is learned while the run waits',
    async (_which, base, column) => {
      setup(`On https://github.com/team/api/pull/${base} and https://github.com/team/web/pull/2`);
      worksIn(null);
      store.startCardRun('b', 'c', at);
      store.shipCardRun('c');
      const hold = { result: 'See PR #5.', assistantMessageId: null, waitingFor: 'the checks' };
      store.holdCardRun('c', hold, at);
      store.saveCheckoutRepo('/project', 'team/api');
      const outcome = { column: 'done' as const, error: null, assistantMessageId: null };
      store.finishCardRun('c', { ...outcome, result: 'The checks passed.' }, at);
      const github = mergedAt({ 1: during, 2: during, 5: during });
      await boardMergeCheck(store, 'team/web', now, vi.fn(), () => github)(new Map(), github);
      expect(store.getCard('b', 'c')).toMatchObject({ column });
    },
  );

  it('does not close a shipping card on a link its text has as a number with no known repository', async () => {
    setup('Follows PR #5 and https://github.com/team/web/pull/2');
    worksIn(null);
    shippingRun('The push was refused. https://github.com/team/api/pull/5 is still the base.');
    store.saveCheckoutRepo('/project', 'team/api');
    const github = mergedAt({ 5: during, 2: during });
    await boardMergeCheck(store, 'team/web', now, vi.fn(), () => github)(new Map(), github);
    expect(store.getCard('b', 'c')).toMatchObject({ column: 'review' });
  });

  it('closes a shipping card whose text names the pull request of its run only afterwards', async () => {
    setup();
    shippingRun('https://github.com/team/api/pull/5 is open');
    const description = 'Opened https://github.com/team/api/pull/5';
    store.updateCard('b', 'c', { description }, at);
    const github = mergedAt({ 5: during });
    await boardMergeCheck(store, 'team/web', now, vi.fn(), () => github)(new Map(), github);
    expect(store.getCard('b', 'c')).toMatchObject({ column: 'done', pullRequests: ['team/api#5'] });
  });

  it('does not guess the repository of a bare number to close a shipping card', async () => {
    setup('Builds on https://github.com/team/web/pull/2');
    shippingRun('https://github.com/team/api/pull/5 is merged. PR #7 is open.');
    expect(store.getCard('b', 'c')?.pullRequests).toEqual(['team/api#5', '#7', 'team/web#2']);
    const github = mergedAt({ 2: during, 5: during, 7: during });
    const poll = boardMergeCheck(store, 'examples/fauve', now, vi.fn(), () => github);
    await poll(new Map(), github);
    expect(store.getCard('b', 'c')?.column).toBe('review');
  });

  it('asks GitHub nothing about a shipping card whose run named no pull request', async () => {
    setup(followUp);
    shippingRun('The push was refused.');
    const get = vi.fn(mergedAt({ 1: during }).get);
    const github = { ...source('OPEN'), get };
    const poll = boardMergeCheck(store, 'examples/fauve', now, vi.fn(), () => github);
    await poll(new Map(), github);
    expect(get).not.toHaveBeenCalled();
    expect(store.getCard('b', 'c')?.column).toBe('review');
  });

  it('holds a run that ships without a pull request, but not the next run that does not ship', () => {
    setup();
    const run = (ship: boolean) => {
      store.startCardRun('b', 'c', at);
      if (ship) store.shipCardRun('c');
      store.finishCardRun(
        'c',
        { column: 'done', result: 'Nothing to publish', error: null, assistantMessageId: null },
        at,
      );
      return store.getCard('b', 'c')?.column;
    };
    expect(run(true)).toBe('review');
    expect(run(false)).toBe('done');
  });

  it('saves no link of a run that cannot be held', () => {
    const file = setup();
    store.startCardRun('b', 'c', at);
    store.shipCardRun('c');
    const db = new DatabaseSync(file);
    db.exec(
      "CREATE TRIGGER fail_hold BEFORE UPDATE OF run_waiting ON board_cards BEGIN SELECT RAISE(ABORT, 'boom'); END",
    );
    db.close();
    const hold = { result: 'PR #5 is open', assistantMessageId: null, waitingFor: 'the checks' };
    expect(() => store.holdCardRun('c', hold, at)).toThrow('boom');
    expect(store.getCard('b', 'c')).toMatchObject({ column: 'running', pullRequests: [] });
  });

  it('keeps links through truncation, reruns and restarts and checks each repository separately', async () => {
    const file = setup();
    for (const repo of ['web', 'api']) {
      store.startCardRun('b', 'c', at);
      store.finishCardRun(
        'c',
        {
          column: 'done',
          result: 'x'.repeat(6100) + ' https://github.com/team/' + repo + '/pull/4',
          error: null,
          assistantMessageId: null,
        },
        at,
      );
    }
    store.close();
    store = openBotStore(file);
    const ready = vi.fn();
    const other = vi.fn(() => source('CLOSED'));
    const cleanup = vi.fn(async () => {});
    const poll = boardMergeCheck(store, 'team/web', now, ready, other, cleanup);
    await poll(new Map(), source('MERGED'));
    expect(other).toHaveBeenCalledWith('team/api');
    expect(store.getCard('b', 'c')?.column).toBe('review');
    expect(cleanup).not.toHaveBeenCalled();
    other.mockReturnValue(source('MERGED'));
    await poll(new Map(), source('MERGED'));
    expect(store.getCard('b', 'c')?.column).toBe('done');
    expect(cleanup).toHaveBeenCalledWith('c');
    expect(ready).not.toHaveBeenCalled();
    store.close();
    store = openBotStore(file);
    expect(store.getCard('b', 'c')?.column).toBe('done');
  });

  it('rechecks legacy active Done cards once and preserves their reports', async () => {
    const file = setup();
    store.startCardRun('b', 'c', at);
    store.finishCardRun(
      'c',
      { column: 'done', result: 'PR #21', error: null, assistantMessageId: null },
      at,
    );
    store.close();
    const db = new DatabaseSync(file);
    db.exec(
      "UPDATE board_cards SET column_name = 'done'; ALTER TABLE board_cards DROP COLUMN pull_requests; ALTER TABLE boards DROP COLUMN require_pr_merge;",
    );
    db.close();
    store = openBotStore(file);
    expect(store.getCard('b', 'c')).toMatchObject({
      column: 'review',
      lastRun: { result: 'PR #21' },
      pullRequests: ['#21'],
    });
    await boardMergeCheck(store, 'team/web', now, vi.fn())(new Map(), source('MERGED'));
    expect(store.getCard('b', 'c')?.column).toBe('done');
  });

  it('discards a stale confirmation when a second PR is added during the lookup', async () => {
    setup('PR #14');
    store.moveCard('b', 'c', 'done', 0, at);
    const poll = boardMergeCheck(store, 'team/web', now, vi.fn());
    const pending = poll(new Map(), source('MERGED'));
    store.updateCard('b', 'c', { description: 'PRs #14 and #15' }, at);
    await pending;
    expect(store.getCard('b', 'c')?.column).toBe('review');
    await poll(new Map(), source('OPEN'));
    expect(store.getCard('b', 'c')?.column).toBe('review');
    store.moveCard('b', 'c', 'todo', 0, at);
    await poll(new Map(), source('MERGED'));
    expect(store.getCard('b', 'c')?.column).toBe('todo');
  });
});
