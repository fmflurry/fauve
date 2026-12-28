import { describe, expect, it, vi } from 'vitest';
import { mergeCardPulls } from './board-prs.js';
import { snapshotFromGh, type PrSnapshot, type PrSource } from './pr-watch.js';

describe('merging the pull requests of a card', () => {
  type GhPull = Parameters<typeof snapshotFromGh>[0];
  const green = {
    headRefOid: 'abc',
    baseRefName: 'main',
    mergeable: 'MERGEABLE',
    statusCheckRollup: [{ name: 'ci', status: 'COMPLETED', conclusion: 'SUCCESS' }],
  };

  function github(pulls: Record<string, Partial<GhPull>>) {
    const states = new Map(Object.keys(pulls).map((link) => [link, pulls[link]?.state ?? 'OPEN']));
    const land = (link: string, _pr: PrSnapshot): void => void states.set(link, 'MERGED');
    const merge = vi.fn(land);
    const sourceFor = (repo: string): PrSource => ({
      listOpen: async () => [],
      get: async (number) => {
        const link = `${repo}#${number}`;
        const pull = pulls[link];
        if (!pull) throw new Error('not found');
        const headRefName = `branch-${number}`;
        return snapshotFromGh({ ...green, headRefName, ...pull, number, state: states.get(link) });
      },
      merge: async (pr) => merge(`${repo}#${pr.number}`, pr),
    });
    const watcher = { config: { repo: 'Team/Web' }, source: sourceFor('team/web') };
    return {
      land,
      merge,
      asked: () => merge.mock.calls.map(([link]) => link),
      run: (links: string[]) => mergeCardPulls(links, watcher, sourceFor),
    };
  }

  it('merges what is open at the commit it checked, and leaves a merged one alone', async () => {
    const hub = github({ 'team/web#4': { state: 'MERGED' }, 'team/web#5': {}, 'team/api#6': {} });
    expect(await hub.run(['#4', '#4', 'team/web#5', 'team/api#6'])).toEqual({
      refused: 'Fauve does not know which repository PR #4 is in.',
    });
    expect(await hub.run(['team/web#4', 'team/web#5', 'team/api#6'])).toBe('merged');
    expect(hub.asked()).toEqual(['team/web#5', 'team/api#6']);
    expect(hub.merge.mock.calls[0]?.[1].headSha).toBe('abc');
  });

  it('reads a bare number in the watched repository only when no link says otherwise', async () => {
    const alone = github({ 'team/web#4': {}, 'team/web#5': {} });
    expect(await alone.run(['#4', 'team/web#5'])).toBe('merged');
    expect(alone.asked()).toEqual(['team/web#4', 'team/web#5']);

    const both = github({ 'team/api#622': {}, 'team/web#622': {} });
    expect(await both.run(['#622', 'team/api#622'])).toEqual({
      refused: 'Fauve does not know which repository PR #622 is in.',
    });
    expect(both.asked()).toEqual([]);

    const unclear = github({ 'team/api#1622': {}, 'team/web#622': {} });
    expect(await unclear.run(['team/api#1622', '#622'])).toHaveProperty('refused');
    expect(unclear.asked()).toEqual([]);
  });

  it.each<[string, Partial<GhPull>, string]>([
    ['closed', { state: 'CLOSED' }, 'closed'],
    ['a draft', { isDraft: true }, 'draft'],
    ['in conflict', { mergeable: 'CONFLICTING' }, 'conflicts'],
    ['waiting for a review', { reviewDecision: 'REVIEW_REQUIRED' }, 'review'],
    ['sent back by a review', { reviewDecision: 'CHANGES_REQUESTED' }, 'changes'],
    ['still checking', { statusCheckRollup: [{ name: 'ci', status: 'IN_PROGRESS' }] }, 'running'],
    [
      'red',
      { statusCheckRollup: [{ name: 'backend-unit', status: 'COMPLETED', conclusion: 'FAILURE' }] },
      'backend-unit',
    ],
    ['stacked on another one of the card', { baseRefName: 'branch-4' }, 'stacked on PR team/web#4'],
  ])('merges nothing when one is %s, and says why', async (_, pull, reason) => {
    const hub = github({ 'team/web#4': {}, 'team/web#5': pull });
    expect(await hub.run(['#4', '#5'])).toEqual({
      refused: expect.stringMatching(new RegExp(`^PR team/web#5 .*${reason}`)),
    });
    expect(hub.asked()).toEqual([]);
  });

  it('merges nothing into the branch of one that has already merged', async () => {
    const hub = github({
      'team/web#4': { state: 'MERGED' },
      'team/web#5': { baseRefName: 'branch-4' },
    });
    expect(await hub.run(['#4', '#5'])).toEqual({
      refused:
        'PR team/web#5 would merge into the branch of PR team/web#4, which has already merged. Change its base on GitHub first.',
    });
    expect(hub.asked()).toEqual([]);
  });

  it('takes no branch of a fork or of another repository for the base of one', async () => {
    const hub = github({
      'team/web#4': { headRefName: 'main', isCrossRepository: true },
      'team/web#5': {},
      'team/api#6': { headRefName: 'main', baseRefName: 'release' },
    });
    expect(await hub.run(['team/web#4', 'team/web#5', 'team/api#6'])).toBe('merged');
  });

  it('takes a limited number of pull requests, and reads none beyond it', async () => {
    const hub = github({});
    const links = Array.from({ length: 21 }, (_, i) => `team/web#${i + 1}`);
    expect(await hub.run(links)).toEqual({
      refused: 'The card links 21 pull requests, and one merge takes 20 at most.',
    });
  });

  it('leaves to GitHub what it has not worked out or does not check', async () => {
    const hub = github({ 'team/web#4': { mergeable: 'UNKNOWN', statusCheckRollup: [] } });
    expect(await hub.run(['#4'])).toBe('merged');
  });

  it('merges nothing when one cannot be read', async () => {
    const hub = github({ 'team/web#4': {} });
    expect(await hub.run(['#4', '#5'])).toBe('unavailable');
    expect(hub.asked()).toEqual([]);
  });

  it('gives the first line of a refusal by GitHub and names what merged before it', async () => {
    const hub = github({ 'team/web#4': {}, 'team/web#5': {}, 'team/web#6': {} });
    hub.merge.mockImplementationOnce(hub.land).mockImplementationOnce(() => {
      throw new Error('gh pr merge: X The base branch policy prohibits the merge.\nadd --admin');
    });
    expect(await hub.run(['#4', '#5', '#6'])).toEqual({
      refused:
        'PR team/web#4 merged. GitHub refused to merge PR team/web#5: The base branch policy prohibits the merge.',
    });
    expect(hub.asked()).toEqual(['team/web#4', 'team/web#5']);
  });

  it('believes the pull request over the answer of the merge', async () => {
    const lost = github({ 'team/web#4': {} });
    lost.merge.mockImplementationOnce((link, pr) => {
      lost.land(link, pr);
      throw new Error('timed out');
    });
    expect(await lost.run(['#4'])).toBe('merged');

    const queued = github({ 'team/web#4': {} });
    queued.merge.mockImplementationOnce(() => undefined);
    expect(await queued.run(['#4'])).toEqual({
      refused: 'GitHub accepted PR team/web#4 but has not merged it yet.',
    });
  });

  it.each([
    ['accepted', () => undefined, ''],
    [
      'failed',
      () => {
        throw new Error('gh pr merge: timed out');
      },
      ' (timed out)',
    ],
  ])('claims nothing when GitHub goes away after a merge that %s', async (_, answer, detail) => {
    const pulls: Record<string, Partial<GhPull>> = { 'team/web#4': {}, 'team/web#5': {} };
    const hub = github(pulls);
    hub.merge.mockImplementationOnce(hub.land).mockImplementationOnce(() => {
      delete pulls['team/web#5'];
      answer();
    });
    expect(await hub.run(['#4', '#5'])).toEqual({
      refused: `PR team/web#4 merged. GitHub did not confirm the merge of PR team/web#5${detail}.`,
    });
  });
});
