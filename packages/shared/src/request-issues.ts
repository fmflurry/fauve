import type { z } from 'zod';

const fieldNames: Readonly<Record<string, string>> = {
  text: 'The message',
  message: 'The message',
  content: 'The message',
  title: 'The title',
  name: 'The name',
  description: 'The description',
  feedback: 'The feedback',
  note: 'The note',
  context: 'The context',
};

function fieldName(path: readonly PropertyKey[]): string | null {
  const key = [...path].reverse().find((part) => typeof part === 'string');
  if (key === undefined) {
    return null;
  }
  return fieldNames[key] ?? `The field "${key}"`;
}

export function describeRequestIssue(error: z.ZodError): string | null {
  for (const issue of error.issues) {
    const field = fieldName(issue.path);
    if (field === null) {
      continue;
    }
    if (issue.code === 'too_small' && issue.origin === 'string') {
      return `${field} is empty`;
    }
    if (issue.code === 'too_big' && issue.origin === 'string') {
      return `${field} is too long: at most ${String(issue.maximum)} characters`;
    }
    if (issue.code === 'custom' && issue.message === 'hidden character') {
      return `${field} has a character that cannot be sent here, such as a line break, a tab, or an emoji selector`;
    }
  }
  return null;
}

export function refusalWithIssue<
  T extends { readonly error: { readonly code: string; readonly message: string } },
>(refusal: T, error: z.ZodError | undefined): T {
  const reason = error === undefined ? null : describeRequestIssue(error);
  return reason === null ? refusal : { ...refusal, error: { ...refusal.error, message: reason } };
}
