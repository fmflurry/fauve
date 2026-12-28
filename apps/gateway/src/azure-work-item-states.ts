import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';
import {
  azureProjectUrlSchema,
  missingWorkItemFields,
  type ResolutionDefault,
} from '@fauve/shared';

const runAzure = promisify(execFile);
export type WorkItemState = { id: number; revision: number; state: string; type: string };
export type StateTarget = 'Active' | 'Resolved';
export type WorkItemStates = {
  read(project: string, ids: number[]): Promise<Map<number, WorkItemState>>;
  update(
    project: string,
    item: WorkItemState,
    target: StateTarget,
    fields?: ResolutionDefault[],
  ): Promise<void>;
};

// Keep only validated field references. CLI diagnostics can contain private
// project data, and a different validation error must never unlock a default.
export function requiredFields(error: unknown, item: WorkItemState) {
  const stderr = (error as { stderr?: unknown })?.stderr;
  if (typeof stderr !== 'string') return null;
  try {
    const body = JSON.parse(stderr.slice(stderr.indexOf('{'), stderr.lastIndexOf('}') + 1));
    const errors = body?.customProperties?.RuleValidationErrors;
    if (
      !Array.isArray(errors) ||
      !errors.every((row) => {
        const flags = row.fieldStatusFlags.split(/,\s*/);
        return flags.includes('required') && flags.includes('invalidEmpty');
      })
    )
      return null;
    const fields = [...new Set(errors.map((row) => row.fieldReferenceName))];
    return (
      missingWorkItemFields.safeParse({ type: item.type, fields, revision: item.revision }).data ??
      null
    );
  } catch {
    return null;
  }
}

// The CLI extension also calls the creation route "workItems". Address the
// revision-guarded update route directly, using the host's Azure CLI sign-in.
const devOpsResource = '499b84ac-1321-427f-aa17-267ca6975798';
async function request(project: string, route: string, body: unknown): Promise<unknown> {
  const patch = Array.isArray(body);
  const result = await runAzure(
    'az',
    [
      'rest',
      '--resource',
      devOpsResource,
      '--method',
      patch ? 'patch' : 'post',
      '--url',
      azureProjectUrlSchema.parse(project) + '/_apis/wit/' + route + '?api-version=7.1',
      '--headers',
      'Content-Type=' + (patch ? 'application/json-patch+json' : 'application/json'),
      '--body',
      JSON.stringify(body),
      '--only-show-errors',
      '--output',
      'json',
    ],
    { cwd: tmpdir(), timeout: 30_000, maxBuffer: 8 * 1024 * 1024 },
  );
  return JSON.parse(result.stdout);
}

function positive(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function readState(row: unknown, project: string): WorkItemState | null {
  if (!row || typeof row !== 'object') return null;
  const { id, rev, fields } = row as Record<string, unknown>;
  if (!positive(id) || !positive(rev) || !fields || typeof fields !== 'object') return null;
  const data = fields as Record<string, unknown>;
  const name = data['System.TeamProject'];
  const state = data['System.State'];
  const type = data['System.WorkItemType'];
  if (
    typeof name !== 'string' ||
    name.toLowerCase() !== project.toLowerCase() ||
    typeof type !== 'string' ||
    !type.trim() ||
    typeof state !== 'string' ||
    !state.trim()
  )
    return null;
  return { id, revision: rev, state, type };
}

function projectName(url: string) {
  return decodeURIComponent(azureProjectUrlSchema.parse(url).split('/').at(-1)!);
}

export function azureWorkItemStates(call = request): WorkItemStates {
  return {
    async read(project, ids) {
      const name = projectName(project);
      const response = await call(project, 'workitemsbatch', {
        ids,
        fields: ['System.TeamProject', 'System.State', 'System.WorkItemType'],
        errorPolicy: 'Omit',
      });
      const rows = (response as { value?: unknown })?.value;
      if (!Array.isArray(rows)) throw new Error('Invalid Azure DevOps response');
      const items = new Map<number, WorkItemState>();
      for (const row of rows) {
        const item = readState(row, name);
        if (!item || !ids.includes(item.id)) continue;
        if (items.has(item.id)) throw new Error('Duplicate work item');
        items.set(item.id, item);
      }
      return items;
    },
    async update(project, item, target, fields = []) {
      const name = projectName(project);
      if (!positive(item.id) || !positive(item.revision)) throw new Error('Invalid work item');
      const response = await call(project, 'workitems/' + item.id, [
        { op: 'test', path: '/rev', value: item.revision },
        ...fields.map(({ field, value }) => ({ op: 'add', path: '/fields/' + field, value })),
        { op: 'add', path: '/fields/System.State', value: target },
      ]);
      const saved = readState(response, name);
      if (
        saved?.id !== item.id ||
        saved.type !== item.type ||
        saved.state !== target ||
        saved.revision <= item.revision
      )
        throw new Error('Azure DevOps did not confirm the state change');
    },
  };
}
