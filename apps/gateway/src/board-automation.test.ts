import { DatabaseSync } from 'node:sqlite';
import { it, expect, vi } from 'vitest';
import { prepareBoardSchema, createBoardStore } from './board-store.js';
import { workItemQueue, type WorkItemSource } from './board-automation.js';

const project = 'https://dev.azure.com/org/proj';
const at = '2026-12-01T10:00:00Z';
const items = [
  { id: 1, title: 'Retail', type: 'Epic', parent: null, area: 'proj' },
  { id: 2, title: 'Checkout', type: 'Feature', parent: 1, area: 'proj' },
  { id: 3, title: 'Cart', type: 'User Story', parent: 2, area: 'proj' },
  { id: 4, title: 'Storage', type: 'Enabler', parent: 1, area: 'proj' },
  { id: 5, title: '[Shop] Replication', type: 'Enabler Story', parent: 4, area: 'proj' },
  { id: 6, title: '[Shop] Payments', type: 'User Story', parent: 2, area: 'proj' },
  { id: 7, title: '[Shop] Tax', type: 'User Story', parent: 2, area: 'proj' },
  { id: 8, title: '[Shop] Tax', type: 'Enabler Story', parent: 4, area: 'proj' },
];
const proposal = {
  action: 'create',
  parent: 2,
  type: 'User Story',
  confidence: 80,
  doubt: false,
  reason: 'Checkout matches.',
};
function setup(answer: unknown, azureProjectUrl = project) {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE bots (id TEXT PRIMARY KEY); CREATE TABLE member_golems (bot_id TEXT)');
  prepareBoardSchema(db);
  const store = createBoardStore(db);
  store.createBoard(
    { id: 'b', name: 'Shop', azureProjectUrl, description: '', context: '', autoRun: false },
    at,
  );
  const create = vi.fn(async () => 9);
  const source: WorkItemSource = { list: async () => items, create };
  const notify = vi.fn();
  const queue = workItemQueue(
    store,
    source,
    async () => answer,
    notify,
    () => new Date(at),
  );
  const add = (id: string, title = 'Refunds') =>
    store.createCard(
      'b',
      { id, title, description: '', column: 'todo', priority: 'normal', dependsOn: [] },
      at,
    );
  add('c');
  return { db, store, queue, create, notify, add, card: () => store.getCard('b', 'c') };
}
it('creates one correctly parented item at 80%, including after repeated board signals', async () => {
  const { db, queue, create, notify, card, store } = setup(proposal);
  await vi.waitFor(() => expect(card()?.workItemUrl).toBe(project + '/_workitems/edit/9'));
  store.announceBoards(['b']);
  await Promise.resolve();
  expect(create).toHaveBeenCalledTimes(1);
  expect(create).toHaveBeenCalledWith(project, 'Refunds', 'User Story', items[1]);
  expect(notify).not.toHaveBeenCalled();
  queue.close();
  db.close();
});
it.each([
  { ...proposal, confidence: 79 },
  { ...proposal, doubt: true },
  { ...proposal, parent: 1 },
  { ...proposal, parent: 999 },
  { ...proposal, type: 'Feature' },
  { ...proposal, confidence: 101 },
  null,
])('asks for a decision without writing on uncertainty or invalid lineage %j', async (answer) => {
  const { db, queue, create, notify, card } = setup(answer);
  await vi.waitFor(() => expect(notify).toHaveBeenCalledOnce());
  expect(card()?.workItemReview).toContain('?');
  expect(card()?.workItemUrl).toBeNull();
  expect(create).not.toHaveBeenCalled();
  queue.close();
  db.close();
});
it('links an existing match without creating a duplicate', async () => {
  const { db, queue, create, card } = setup({ ...proposal, action: 'link', id: 3 });
  await vi.waitFor(() => expect(card()?.workItemUrl).toBe(project + '/_workitems/edit/3'));
  expect(create).not.toHaveBeenCalled();
  queue.close();
  db.close();
});
it('asks for the project when no project is known and respects a manual link', async () => {
  const { db, queue, notify, store, card, create } = setup(proposal, '');
  await vi.waitFor(() => expect(notify).toHaveBeenCalledOnce());
  store.updateCard('b', 'c', { workItemUrl: project }, at);
  expect(card()?.workItemReview).toBeNull();
  expect(create).not.toHaveBeenCalled();
  queue.close();
  db.close();
});

it('accepts an owner choice after asking and verifies the parent again', async () => {
  const { db, queue, notify, store, card, create } = setup({ ...proposal, confidence: 65 });
  await vi.waitFor(() => expect(notify).toHaveBeenCalledOnce());
  store.updateCard('b', 'c', { workItemChoice: { type: 'Enabler Story', parent: 2 } }, at);
  await vi.waitFor(() => expect(card()?.workItemUrl).toBe(project + '/_workitems/edit/9'));
  expect(create).toHaveBeenCalledWith(project, 'Refunds', 'Enabler Story', items[1]);
  queue.close();
  db.close();
});

it('does not make a second creation attempt after an uncertain result', async () => {
  const { db, queue, notify, store, card, create } = setup(proposal);
  create.mockRejectedValueOnce(new Error('lost response'));
  await vi.waitFor(() => expect(notify).toHaveBeenCalledOnce());
  store.announceBoards(['b']);
  await Promise.resolve();
  expect(card()?.workItemReview).toContain('duplicate');
  expect(create).toHaveBeenCalledTimes(1);
  queue.close();
  db.close();
});

it('resumes the pending card when the project is provided', async () => {
  const { db, queue, notify, store, create } = setup(proposal, '');
  await vi.waitFor(() => expect(notify).toHaveBeenCalledOnce());
  store.updateBoard('b', { azureProjectUrl: project }, at);
  await vi.waitFor(() => expect(create).toHaveBeenCalledOnce());
  queue.close();
  db.close();
});

it('preserves a manual link supplied while the model is deciding', async () => {
  const { db, queue, store, card, create } = setup(proposal);
  store.updateCard('b', 'c', { workItemUrl: project }, at);
  await Promise.resolve();
  expect(card()?.workItemUrl).toBe(project);
  expect(create).not.toHaveBeenCalled();
  queue.close();
  db.close();
});

it('does not requeue an explicitly cleared link when the scope changes', async () => {
  const { db, queue, store, card, create } = setup(proposal);
  store.updateCard('b', 'c', { workItemUrl: project }, at);
  store.updateCard('b', 'c', { workItemUrl: null }, at);
  store.updateBoard('b', { azureProjectUrl: project + '1' }, at);
  expect(card()?.workItemReview).toBeNull();
  expect(create).not.toHaveBeenCalled();
  queue.close();
  db.close();
});

it('links separate branches on the same board and asks on conflicting matches', async () => {
  const { db, queue, store, create, add } = setup(proposal);
  add('d', 'Replication');
  add('e', 'Payments');
  add('f', 'Tax');
  await vi.waitFor(() => expect(store.getCard('b', 'f')?.workItemReview).toContain('#7, #8'));
  expect(store.getCard('b', 'd')?.workItemUrl).toBe(project + '/_workitems/edit/5');
  expect(store.getCard('b', 'e')?.workItemUrl).toBe(project + '/_workitems/edit/6');
  expect(store.getCard('b', 'f')?.workItemUrl).toBeNull();
  expect(create).toHaveBeenCalledOnce();
  queue.close();
  db.close();
});
