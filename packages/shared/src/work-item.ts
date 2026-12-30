import { z } from 'zod';
import { isVisibleLine } from './hidden-text.js';

export const workItemUrlMaxLength = 2048;

export const workItemUrlSchema = z
  .string()
  .trim()
  .max(workItemUrlMaxLength)
  .refine((value) => {
    if (!isVisibleLine(value) || !/^https?:\/\/[^/]/i.test(value) || /[\s\\]/.test(value))
      return false;
    try {
      const url = new URL(value);
      return !url.username && !url.password;
    } catch {
      return false;
    }
  }, 'Enter an HTTP or HTTPS work item URL without credentials.');

const azureItem =
  /(?:^|[\s(<"'[])(https?:\/\/(?:dev\.azure\.com\/[^/\s?#]+|[a-z0-9-]+\.visualstudio\.com)\/(?:[^/\s?#]+\/){0,2}_workitems\/edit\/[1-9]\d*)\/?(?=$|[\s?#)\]>"',;:]|\.(?:\s|$))/gi;

export function inferWorkItemUrl(text: string): string | null {
  if (/\b(?:parent|parental|sous|child of|rattaché à)\b/i.test(text)) return null;
  let found: string | null = null;
  for (const match of text.matchAll(azureItem)) {
    const link = workItemUrlSchema.safeParse(match[1]);
    if (!link.success || (found && found !== link.data)) return null;
    found = link.data;
  }
  return found;
}

export function workItemId(url: string): string | undefined {
  return /\/_workitems\/edit\/(\d+)\/?(?:[?#]|$)/i.exec(url)?.[1];
}

export function workItemLabel(url: string): string {
  const id = workItemId(url);
  return id ? 'Work item #' + id : 'Work item';
}

export const azureProjectUrlSchema = workItemUrlSchema
  .refine(
    (value) =>
      /^https:\/\/dev\.azure\.com\/[a-z0-9-]+\/(?:[a-z0-9_.-]|%20)+\/?$/i.test(value) &&
      !!new URL(value).pathname.split('/')[2],
    'Enter an Azure DevOps project URL.',
  )
  .transform((value) => value.replace(/\/$/, ''));

export function checkingWorkItem(status: string | null | undefined): boolean {
  return status === 'pending' || status === 'creating' || status?.startsWith('choice:') === true;
}

export const workItemTypes = ['Feature', 'Enabler', 'User Story', 'Enabler Story', 'Task'] as const;
export const workItemChoiceSchema = z.strictObject({
  type: z.enum(workItemTypes),
  parent: z.number().int().positive().max(2147483647),
});
export type WorkItemChoice = z.infer<typeof workItemChoiceSchema>;

const fieldName = z
  .string()
  .max(128)
  .regex(/^(?!System\.)[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z0-9_]+)+$/i);
const typeName = z.string().trim().min(1).max(128).refine(isVisibleLine);
export const missingWorkItemFields = z.strictObject({
  type: typeName,
  fields: z.array(fieldName).min(1).max(20),
  revision: z.number().int().positive(),
});
export const resolutionDefaults = z
  .array(
    z.strictObject({
      type: typeName,
      field: fieldName,
      value: z.string().trim().min(1).max(255).refine(isVisibleLine),
    }),
  )
  .max(50)
  .refine(
    (rows) =>
      new Set(rows.map(({ type, field }) => JSON.stringify([type, field]))).size === rows.length,
  );
export type ResolutionDefault = z.infer<typeof resolutionDefaults>[number];

export const workItemSyncSchema = z.union([
  z.enum(['checked', 'retry', 'merge', 'shared', 'project', 'unsupported']),
  missingWorkItemFields,
]);
