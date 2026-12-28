import { it, expect, vi } from 'vitest';
import { azureBoard } from './azure-board.js';
const project = 'https://dev.azure.com/org/Sample%20Board';
const fields = {
  'System.Title': 'Shop',
  'System.WorkItemType': 'Feature',
  'System.TeamProject': 'Sample Board',
  'System.AreaPath': 'Sample Board',
};
it('checks the tree and submits a single create including the verified parent', async () => {
  const invoke = vi
    .fn()
    .mockResolvedValueOnce({ workItems: [] })
    .mockResolvedValueOnce({ workItems: [{ id: 13 }] })
    .mockResolvedValueOnce({
      value: [
        { id: 13, fields: { ...fields, 'System.WorkItemType': 'User Story', 'System.Parent': 12 } },
      ],
    })
    .mockResolvedValueOnce({ value: [{ id: 12, fields }] })
    .mockResolvedValueOnce({ id: 14 });
  const source = azureBoard(invoke);
  const items = await source.list(project, 'Shop', "Customer's checkout");
  expect(invoke.mock.calls[0]?.[2].query).toContain("Customer''s checkout");
  expect(items.map((x) => x.id)).toEqual([13, 12]);
  const parent = items[1];
  if (!parent) throw new Error('missing parent');
  expect(await source.create(project, 'Checkout', 'User Story', parent)).toBe(14);
  expect(invoke).toHaveBeenLastCalledWith(
    project,
    'workItems',
    expect.arrayContaining([
      {
        op: 'add',
        path: '/relations/-',
        value: {
          rel: 'System.LinkTypes.Hierarchy-Reverse',
          url: 'https://dev.azure.com/org/_apis/wit/workItems/12',
        },
      },
    ]),
    'User Story',
  );
});
it('refuses items from another project and incomplete results', async () => {
  for (const value of [[], [{ id: 12, fields: { ...fields, 'System.TeamProject': 'Other' } }]]) {
    await expect(
      azureBoard(async (_, resource) =>
        resource === 'wiql' ? { workItems: [{ id: 12 }] } : { value },
      ).list(project, 'Shop', 'Test'),
    ).rejects.toThrow();
  }
});

it('checks an owner-provided parent anywhere in the project', async () => {
  const invoke = vi
    .fn()
    .mockResolvedValueOnce({ workItems: [] })
    .mockResolvedValueOnce({ value: [{ id: 31, fields }] });
  const result = await azureBoard(invoke).list(project, 'Shop', 'Another card', 31);
  expect(result[0]?.id).toBe(31);
  expect(invoke.mock.calls[1]?.[2].ids).toEqual([31]);
});
