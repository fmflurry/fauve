import { it, expect, vi } from 'vitest';
import { azureWorkItemStates } from './azure-work-item-states.js';

const project = 'https://dev.azure.com/org/Sample%20Board';
const item = { type: 'Bug', id: 42, revision: 3, state: 'Active' };
const fields = {
  'System.WorkItemType': 'Bug',
  'System.TeamProject': 'Sample Board',
  'System.State': 'Resolved',
};
const saved = { id: 42, rev: 4, fields };

it('reads the state and revision only for a requested item verified in the project', async () => {
  const call = vi.fn().mockResolvedValue({
    value: [
      saved,
      { ...saved, id: 43, fields: { ...fields, 'System.TeamProject': 'Other' } },
      { ...saved, id: 44, rev: 0 },
      { ...saved, id: 45 },
    ],
  });
  const result = await azureWorkItemStates(call).read(project, [42, 43, 44]);
  expect(call).toHaveBeenCalledWith(project, 'workitemsbatch', {
    ids: [42, 43, 44],
    fields: ['System.TeamProject', 'System.State', 'System.WorkItemType'],
    errorPolicy: 'Omit',
  });
  expect([...result.values()]).toEqual([{ type: 'Bug', id: 42, revision: 4, state: 'Resolved' }]);
});

it('guards the state change with a revision test and touches no other field', async () => {
  const call = vi.fn().mockResolvedValue(saved);
  await azureWorkItemStates(call).update(project, item, 'Resolved');
  expect(call).toHaveBeenCalledWith(project, 'workitems/42', [
    { op: 'test', path: '/rev', value: 3 },
    { op: 'add', path: '/fields/System.State', value: 'Resolved' },
  ]);
});

it.each([
  null,
  { ...saved, id: 43 },
  { ...saved, rev: 3 },
  { ...saved, fields: { ...fields, 'System.State': 'Closed' } },
  { ...saved, fields: { ...fields, 'System.TeamProject': 'Other' } },
])('rejects an unconfirmed update %j', async (response) => {
  const source = azureWorkItemStates(async () => response);
  await expect(source.update(project, item, 'Resolved')).rejects.toThrow('did not confirm');
});

it('refuses another origin or an invalid ID before sending a request', async () => {
  const call = vi.fn();
  const source = azureWorkItemStates(call);
  await expect(source.read('https://dev.azure.com.example/org/project', [42])).rejects.toThrow();
  await expect(source.update(project, { ...item, id: -1 }, 'Active')).rejects.toThrow();
  expect(call).not.toHaveBeenCalled();
});
