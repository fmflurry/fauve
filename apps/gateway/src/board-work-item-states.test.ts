import { DatabaseSync } from 'node:sqlite';
import { afterEach, expect, it, vi } from 'vitest';
import { createBoardStore, prepareBoardSchema } from './board-store.js';
import { workItemStateQueue } from './board-work-item-states.js';
import { boardMergeCheck, checkCardPulls } from './board-prs.js';
import { snapshotFromGh } from './pr-watch.js';
import type { WorkItemStates } from './azure-work-item-states.js';

const project = 'https://dev.azure.com/org/Sample%20Board';
const url = project + '/_workitems/edit/';
const at = '2026-12-01T10:00:00Z';
const cleanup: (() => void)[] = [];

afterEach(() => {
  cleanup
    .splice(0)
    .reverse()
    .forEach((close) => close());
  vi.useRealTimers();
});

function setup(states = ['New']) {
  const db = new DatabaseSync(':memory:');
  cleanup.push(() => db.close());
  db.exec('CREATE TABLE bots (id TEXT PRIMARY KEY); CREATE TABLE member_golems (bot_id TEXT)');
  prepareBoardSchema(db);
  const store = createBoardStore(db);
  store.createBoard(
    {
      id: 'b',
      name: 'Shop',
      azureProjectUrl: project,
      description: '',
      context: '',
      autoRun: false,
    },
    at,
  );
  function add(id: string, workItemUrl?: string | null) {
    store.createCard(
      'b',
      {
        id,
        title: id,
        workItemUrl,
        description: '',
        column: 'todo',
        priority: 'normal',
        dependsOn: [],
      },
      at,
    );
  }
  states.forEach((_, index) => add(String(index + 1), url + (index + 1)));
  const read = vi.fn<WorkItemStates['read']>(
    async (_, ids) =>
      new Map(ids.map((id) => [id, { id, state: states[id - 1]!, type: 'Bug', revision: 42 }])),
  );
  const update = vi.fn<WorkItemStates['update']>(async (_, item, target) => {
    states[item.id - 1] = target;
  });
  const merged = vi.fn(async () => true);
  function start() {
    const queue = workItemStateQueue(store, { read, update }, merged);
    cleanup.push(queue.close);
    return queue;
  }
  const done = (id = '1') => store.moveCard('b', id, 'done', 0, at);
  const status = (id = '1') => store.getCard('b', id)?.workItemSync;
  return { db, store, states, read, update, merged, start, done, status, add };
}

it('catches up existing Done cards once and leaves QA decisions alone across restarts', async () => {
  const { store, read, update, start, states, done, status } = setup([
    'New',
    'Active',
    'Resolved',
    'Closed',
    'Removed',
  ]);
  states.forEach((_, i) => done(String(i + 1)));
  const queue = start();
  await vi.waitFor(() => expect(status('5')).toBe('checked'));
  expect(read).toHaveBeenCalledWith(project, expect.arrayContaining([1, 2, 3, 4, 5]));
  expect(states).toEqual(['Resolved', 'Resolved', 'Resolved', 'Closed', 'Removed']);
  expect(update).toHaveBeenCalledTimes(2);
  queue.close();
  states[0] = 'Active';
  start();
  store.updateCard('b', '1', { title: 'Rename' }, at);
  done();
  store.announceBoards(['b']);
  await Promise.resolve();
  expect(read).toHaveBeenCalledOnce();
  expect(store.getCard('b', '1')?.updatedAt).toBe(at);
});

it('tracks an actual run, Review and the merge watcher even when the report already says Done', async () => {
  const { store, states, read, update, start, status } = setup();
  store.startCardRun('b', '1', at);
  start();
  await vi.waitFor(() => expect(status()).toBe('checked'));
  expect(states).toEqual(['Active']);
  store.finishCardRun(
    '1',
    {
      column: 'done',
      result: 'PR https://github.com/team/shop/pull/42',
      error: null,
      assistantMessageId: null,
    },
    at,
  );
  expect(store.getCard('b', '1')?.column).toBe('review');
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  expect(update).toHaveBeenCalledOnce();
  const poll = boardMergeCheck(store, 'team/shop', () => new Date(at), vi.fn());
  await poll(new Map(), {
    listOpen: async () => [],
    get: async (number) => snapshotFromGh({ number, state: 'MERGED' }),
    merge: async () => undefined,
  });
  await vi.waitFor(() => expect(states[0]).toBe('Resolved'));
  expect(update.mock.calls.map((call) => call[2])).toEqual(['Active', 'Resolved']);
});

it('waits for all repaired PRs of a single work item before resolving it', async () => {
  const { store, states, read, update, status } = setup(['Active']);
  const pending = new Set(['team/api#400']);
  const source = (repo: string) => ({
    listOpen: async () => [],
    get: async (number: number) =>
      snapshotFromGh({ number, state: pending.has(repo + '#' + number) ? 'OPEN' : 'MERGED' }),
    merge: async () => undefined,
  });
  const watcher = { config: { repo: 'team/web' }, source: source('team/web') };
  store.moveCard('b', '1', 'done', 0, at, {
    report:
      'https://github.com/team/api/pull/676 PRs #117, #400 https://github.com/team/api/pull/654',
  });
  read.mockRejectedValueOnce(new Error('offline'));
  const queue = workItemStateQueue(
    store,
    { read, update },
    async (card) =>
      (await checkCardPulls(card.pullRequests!, watcher, source, card.checkedOut)) === 'merged',
  );
  cleanup.push(queue.close);
  const poll = boardMergeCheck(store, 'team/web', () => new Date(at), vi.fn(), source);
  await poll(new Map(), watcher.source);
  expect(store.getCard('b', '1')?.column).toBe('review');
  await vi.waitFor(() => expect(status()).toBe('retry'));
  const resolutions = { '#117': 'team/web#117', '#400': 'team/api#400' };
  store.updateCard(
    'b',
    '1',
    { repairPullRequests: { updatedAt: at, runCount: 0, resolutions } },
    at,
  );
  await poll(new Map(), watcher.source);
  await vi.waitFor(() => expect(status()).toBe('checked'));
  expect(states[0]).toBe('Active');
  expect(update).not.toHaveBeenCalled();
  pending.clear();
  await poll(new Map(), watcher.source);
  await vi.waitFor(() => expect(states[0]).toBe('Resolved'));
  expect(store.getCard('b', '1')).toMatchObject({ column: 'done', workItemUrl: url + '1' });
  expect(update).toHaveBeenCalledOnce();
});

it('verifies a forced Done with unmerged PRs again before handing over to QA', async () => {
  vi.useFakeTimers();
  const { store, done, status, start, merged, update } = setup();
  store.updateCard('b', '1', { linkPr: 'team/shop#42' }, at);
  done();
  store.moveCard('b', '1', 'done', 0, at, { ownerDone: store.getCard('b', '1')! });
  merged.mockResolvedValueOnce(false);
  start();
  await vi.advanceTimersByTimeAsync(1);
  expect(status()).toBe('merge');
  expect(update).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(300_000);
  expect(status()).toBe('checked');
  expect(update).toHaveBeenCalledOnce();
});

it('uses only exact links in the configured project and picks up a late link and a restore', async () => {
  const { store, done, start, read, add, update, status } = setup();
  for (const [i, link] of [
    url + '1/more',
    url + '1x',
    url + '0',
    url + '2147483648',
    url.replace('/org/', '/other/') + '1',
    url.replace('azure.com', 'azure.com.example') + '1',
    url.replace('https', 'http') + '1',
    null,
  ].entries()) {
    add('other' + i, link);
    done('other' + i);
  }
  store.archiveCard('b', '1', at);
  add('late');
  done('late');
  start();
  await vi.waitFor(() => expect(status('other0')).toBe('project'));
  expect(read).not.toHaveBeenCalled();
  const card = store.getCard('b', 'late')!;
  expect(store.resolveWorkItem(card, null, url + '1?view=full', at)).toBe(true);
  await vi.waitFor(() => expect(status('late')).toBe('checked'));
  store.archiveCard('b', 'late', at);
  store.restoreCard('b', '1', at);
  await vi.waitFor(() => expect(status()).toBe('checked'));
  expect(read).toHaveBeenCalledTimes(2);
  expect(update).toHaveBeenCalledOnce();
});

it.each(['link', 'project', 'column', 'archive', 'delete', 'opt out', 'close'])(
  'does not apply a stale read after a change to %s',
  async (change) => {
    const { store, done, read, start, update } = setup();
    done();
    const deferred = Promise.withResolvers<Awaited<ReturnType<WorkItemStates['read']>>>();
    read.mockReturnValueOnce(deferred.promise);
    const queue = start();
    if (change === 'link') store.updateCard('b', '1', { workItemUrl: null }, at);
    if (change === 'project') store.updateBoard('b', { azureProjectUrl: project + '2' }, at);
    if (change === 'column') store.moveCard('b', '1', 'backlog', 0, at);
    if (change === 'archive') store.archiveCard('b', '1', at);
    if (change === 'delete') store.deleteCard('b', '1', at);
    if (change === 'opt out') store.updateBoard('b', { syncWorkItemStates: false }, at);
    if (change === 'close') queue.close();
    deferred.resolve(new Map([[1, { id: 1, type: 'Bug', state: 'Active', revision: 4 }]]));
    await vi.waitFor(() => expect(queue.hasWork()).toBe(false));
    expect(update).not.toHaveBeenCalled();
  },
);

it('re-reads after a lost response and skips the write that already took effect', async () => {
  vi.useFakeTimers();
  const { store, states, read, update, done, start, status } = setup();
  done();
  update.mockImplementationOnce(async () => {
    states[0] = 'Resolved';
    throw new Error('lost response');
  });
  start();
  await vi.advanceTimersByTimeAsync(1);
  expect(status()).toBe('retry');
  store.announceBoards(['b']);
  await vi.advanceTimersByTimeAsync(1);
  expect(read).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(300_000);
  expect(read).toHaveBeenCalledTimes(2);
  expect(update).toHaveBeenCalledOnce();
  expect(status()).toBe('checked');
});

it('recovers after a restart without letting a missing item block the rest of the board', async () => {
  const { store, read, done, start, status, states } = setup(['New', 'Active']);
  done();
  done('2');
  store.updateBoard('b', { syncWorkItemStates: false }, at);
  read.mockResolvedValueOnce(new Map([[2, { id: 2, type: 'Bug', state: 'Active', revision: 42 }]]));
  const queue = start();
  expect(read).not.toHaveBeenCalled();
  store.updateBoard('b', { syncWorkItemStates: true }, at);
  await vi.waitFor(() => expect(status()).toBe('retry'));
  expect(states).toEqual(['New', 'Resolved']);
  queue.close();
  start();
  await vi.waitFor(() => expect(states).toEqual(['Resolved', 'Resolved']));
  expect(read).toHaveBeenLastCalledWith(project, [1]);
});

it('leaves a shared ticket unresolved while another card still needs work', async () => {
  const { done, start, states, add, status } = setup();
  add('other', url + '1');
  done();
  start();
  await vi.waitFor(() => expect(status()).toBe('shared'));
  expect(states).toEqual(['New']);
  done('other');
  await vi.waitFor(() => expect(states).toEqual(['Resolved']));
});

function missing(field: string, flags = 'required, invalidEmpty') {
  return {
    stderr:
      'ERROR: Bad Request(' +
      JSON.stringify({
        customProperties: {
          RuleValidationErrors: [{ fieldReferenceName: field, fieldStatusFlags: flags }],
        },
      }) +
      ')',
  };
}

it('asks for project-specific required fields and retries only with matching owner defaults on the same revision', async () => {
  const { store, done, start, update, status } = setup();
  const field = 'Microsoft.VSTS.Build.IntegrationBuild';
  const fallback = { type: 'Bug', field, value: 'Build 15' };
  done();
  update.mockRejectedValueOnce(missing(field)).mockRejectedValueOnce(missing(field));
  start();
  await vi.waitFor(() => expect(status()).toEqual({ type: 'Bug', fields: [field], revision: 42 }));
  expect(update).toHaveBeenCalledOnce();
  store.updateBoard(
    'b',
    {
      resolutionDefaults: [
        fallback,
        { ...fallback, type: 'Task', value: 'Other' },
        { ...fallback, field: 'Custom.Reason' },
      ],
    },
    at,
  );
  await vi.waitFor(() => expect(status()).toBe('checked'));
  expect(update).toHaveBeenCalledTimes(3);
  expect(update).toHaveBeenLastCalledWith(
    project,
    { id: 1, type: 'Bug', state: 'New', revision: 42 },
    'Resolved',
    [fallback],
  );
  store.updateBoard('b', { azureProjectUrl: project + '2' }, at);
  expect(store.getBoard('b')?.resolutionDefaults).toEqual([]);
});

it.each([
  missing('System.Title'),
  missing('Custom.Reason', 'required, invalidValue'),
  missing('Custom.Reason/other'),
])('never turns another error into permission for an extra write', async (error) => {
  const { store, done, start, update, status } = setup();
  store.updateBoard(
    'b',
    { resolutionDefaults: [{ type: 'Bug', field: 'Custom.Reason', value: 'Fixed' }] },
    at,
  );
  update.mockRejectedValueOnce(error);
  done();
  start();
  await vi.waitFor(() => expect(status()).toBe('retry'));
  expect(update).toHaveBeenCalledOnce();
});

it('does not resolve while the owner moves a card during a merge check', async () => {
  const { store, done, start, merged, update } = setup();
  store.updateCard('b', '1', { linkPr: 'team/shop#42' }, at);
  done();
  store.moveCard('b', '1', 'done', 0, at, { ownerDone: store.getCard('b', '1')! });
  merged.mockImplementationOnce(async () => {
    store.moveCard('b', '1', 'blocked', 0, at);
    return true;
  });
  const queue = start();
  await vi.waitFor(() => expect(queue.hasWork()).toBe(false));
  expect(merged).toHaveBeenCalledOnce();
  expect(update).not.toHaveBeenCalled();
});

it('matches a legacy team link only within the configured organization and project', async () => {
  const { store, read, start, done, states } = setup();
  store.updateCard(
    'b',
    '1',
    {
      workItemUrl: 'https://org.visualstudio.com/Sample%20Board/Team/_workitems/edit/1/?view=full',
    },
    at,
  );
  done();
  start();
  await vi.waitFor(() => expect(states[0]).toBe('Resolved'));
  expect(read).toHaveBeenCalledWith(project, [1]);
});

it('does not resubmit a known field error until Azure or the board changes', async () => {
  vi.useFakeTimers();
  const { update, done, start, read, status } = setup();
  done();
  update.mockRejectedValueOnce(missing('Custom.Reason'));
  start();
  await vi.advanceTimersByTimeAsync(300_001);
  expect(read).toHaveBeenCalledTimes(2);
  expect(update).toHaveBeenCalledOnce();
  read.mockResolvedValueOnce(new Map([[1, { id: 1, state: 'Active', type: 'Bug', revision: 43 }]]));
  await vi.advanceTimersByTimeAsync(300_000);
  expect(update).toHaveBeenCalledTimes(2);
  expect(status()).toBe('checked');
});
