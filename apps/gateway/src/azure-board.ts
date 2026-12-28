import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { azureProjectUrlSchema } from '@fauve/shared';
import { runProcess } from './pr-watch.js';
import type { WorkItem, WorkItemSource } from './board-automation.js';

function scope(projectUrl: string) {
  const url = new URL(azureProjectUrlSchema.parse(projectUrl));
  const [, org, project] = url.pathname.split('/');
  return {
    organization: url.origin + '/' + org,
    project: decodeURIComponent(project ?? ''),
  };
}

async function invoke(
  projectUrl: string,
  resource: string,
  body: unknown,
  type?: string,
): Promise<unknown> {
  const { organization, project } = scope(projectUrl);
  const dir = await mkdtemp(join(tmpdir(), 'fauve-board-'));
  try {
    const path = join(dir, 'request.json');
    await writeFile(path, JSON.stringify(body), { mode: 0o600 });
    const result = await runProcess(
      'az',
      [
        'devops',
        'invoke',
        '--org',
        organization,
        '--detect',
        'false',
        '--area',
        'wit',
        '--resource',
        resource,
        '--route-parameters',
        'project=' + project,
        ...(type ? ['type=' + type] : []),
        ...(resource === 'wiql' ? ['--query-parameters', '$top=101'] : []),
        '--api-version',
        '7.1',
        '--http-method',
        'POST',
        '--media-type',
        type ? 'application/json-patch+json' : 'application/json',
        '--in-file',
        path,
        '--only-show-errors',
        '--output',
        'json',
      ],
      dir,
    );
    if (result.code !== 0) throw new Error('Azure DevOps request failed');
    return JSON.parse(result.stdout);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function record(value: unknown) {
  if (!value || typeof value !== 'object') throw new Error('Invalid Azure DevOps response');
  return value as Record<string, unknown>;
}

function checkedId(value: unknown) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0)
    throw new Error('Invalid Azure DevOps ID');
  return value;
}

export function azureBoard(call: typeof invoke = invoke): WorkItemSource {
  return {
    async list(projectUrl, board, title, chosenParent) {
      const { project } = scope(projectUrl);
      const literal = (text: string) => "'" + text.replaceAll("'", "''") + "'";
      const search = async (condition: string) => {
        const result = record(
          await call(projectUrl, 'wiql', {
            query:
              'SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND (' +
              condition +
              ') ORDER BY [System.ChangedDate] DESC',
          }),
        );
        const rows = result['workItems'];
        if (!Array.isArray(rows)) throw new Error('Invalid search');
        return rows.map((row) => checkedId(record(row)['id']));
      };
      // Check exact titles separately so a recent-results limit cannot hide an older duplicate.
      let ids = await search(
        '[System.Title] IN (' + literal(title) + ', ' + literal('[' + board + '] ' + title) + ')',
      );
      if (ids.length > 100) throw new Error('Ambiguous title');
      if (ids.length === 0 && !chosenParent) {
        const terms = new Set([board, ...(title.match(/[\p{L}\p{N}]{4,}/gu) ?? []).slice(0, 6)]);
        ids = await search(
          [...terms].map((word) => '[System.Title] CONTAINS ' + literal(word)).join(' OR '),
        );
        ids = ids.slice(0, 100);
      }
      if (chosenParent && !ids.includes(chosenParent)) ids.push(chosenParent);
      const items = new Map<number, WorkItem>();
      // Fetch the actual ancestors of each result, across independent project branches.
      for (let depth = 0; ids.length && depth < 5; depth++) {
        const result = record(
          await call(projectUrl, 'workItemsBatch', {
            ids,
            fields: [
              'System.TeamProject',
              'System.Title',
              'System.WorkItemType',
              'System.AreaPath',
              'System.Parent',
            ],
          }),
        );
        const rows = result['value'];
        const expected = new Set(ids);
        if (!Array.isArray(rows) || rows.length !== ids.length)
          throw new Error('Incomplete hierarchy');
        const parents = new Set<number>();
        for (const entry of rows) {
          const row = record(entry);
          const fields = record(row['fields']);
          const id = checkedId(row['id']);
          const title = fields['System.Title'];
          const type = fields['System.WorkItemType'];
          const area = fields['System.AreaPath'];
          const parent =
            fields['System.Parent'] == null ? null : checkedId(fields['System.Parent']);
          if (
            !expected.delete(id) ||
            typeof title !== 'string' ||
            typeof type !== 'string' ||
            typeof area !== 'string' ||
            String(fields['System.TeamProject']).toLowerCase() !== project.toLowerCase()
          )
            throw new Error('Unverified work item');
          items.set(id, { id, title, type, area, parent });
          if (parent) parents.add(parent);
        }
        ids = [...parents].filter((id) => !items.has(id));
      }
      if (ids.length) throw new Error('Unverified lineage');
      return [...items.values()];
    },
    async create(projectUrl, title, type, parent) {
      const { organization } = scope(projectUrl);
      const result = record(
        await call(
          projectUrl,
          'workItems',
          [
            { op: 'add', path: '/fields/System.Title', value: title },
            { op: 'add', path: '/fields/System.AreaPath', value: parent.area },
            {
              op: 'add',
              path: '/relations/-',
              value: {
                rel: 'System.LinkTypes.Hierarchy-Reverse',
                url: organization + '/_apis/wit/workItems/' + parent.id,
              },
            },
          ],
          type,
        ),
      );
      return Number(result['id']);
    },
  };
}
