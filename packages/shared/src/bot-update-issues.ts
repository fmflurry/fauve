import type { z } from 'zod';

function segment(part: PropertyKey): string {
  if (typeof part === 'number') {
    return `[${String(part)}]`;
  }
  const key = String(part);
  return /^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(key) ? key : '?';
}

function pathName(path: readonly PropertyKey[]): string {
  return path
    .map(segment)
    .reduce(
      (name, part) => (part.startsWith('[') || name === '' ? name + part : `${name}.${part}`),
      '',
    );
}

function valueAt(input: unknown, path: readonly PropertyKey[]): unknown {
  let value: unknown = input;
  for (const part of path) {
    if (value === null || typeof value !== 'object') {
      return undefined;
    }
    value = (value as Record<PropertyKey, unknown>)[part];
  }
  return value;
}

const plural = (count: number, one: string): string =>
  `${String(count)} ${one}${count === 1 ? '' : 's'}`;

function sizeOf(value: unknown, origin: string): string | null {
  if (origin === 'string' && typeof value === 'string') {
    return plural(value.length, 'character');
  }
  if (origin === 'array' && Array.isArray(value)) {
    return plural(value.length, 'item');
  }
  return null;
}

function unit(origin: string, count: number): string {
  return origin === 'array'
    ? plural(count, 'item')
    : origin === 'string'
      ? plural(count, 'character')
      : String(count);
}

type Issue = z.ZodError['issues'][number];

function describeIssue(issue: Issue, input: unknown): string {
  const field = pathName(issue.path);
  const at = field === '' ? 'the line' : field;
  switch (issue.code) {
    case 'too_big': {
      const size = sizeOf(valueAt(input, issue.path), issue.origin);
      return size === null
        ? `${at}: too large, at most ${unit(issue.origin, Number(issue.maximum))}`
        : `${at}: ${size}, at most ${String(issue.maximum)}`;
    }
    case 'too_small': {
      const size = sizeOf(valueAt(input, issue.path), issue.origin);
      return size === null
        ? `${at}: too small, at least ${unit(issue.origin, Number(issue.minimum))}`
        : `${at}: ${size}, at least ${String(issue.minimum)}`;
    }
    case 'invalid_type':
      return valueAt(input, issue.path) === undefined
        ? `${at}: missing, expected ${issue.expected}`
        : `${at}: expected ${issue.expected}`;
    case 'unrecognized_keys': {
      const keys = issue.keys.slice(0, 5).map(segment).join(', ');
      return `${at}: unknown field${issue.keys.length === 1 ? '' : 's'} ${keys}`;
    }
    case 'invalid_union':
      return `${at}: matches none of its allowed shapes`;
    case 'invalid_value':
      return `${at}: not one of the allowed values`;
    case 'invalid_format':
      return `${at}: not a valid ${issue.format === 'regex' ? 'value' : issue.format}`;
    case 'custom':
      return field === ''
        ? 'the line names no field to change besides bot'
        : `${at}: has a character that cannot be sent here (an invisible or control character, or a line break in a one-line field)`;
    default:
      return `${at}: invalid`;
  }
}

export function describeBotUpdateIssues(error: z.ZodError, input: unknown): string {
  const seen = new Set<string>();
  const reasons: string[] = [];
  for (const issue of error.issues) {
    const reason = describeIssue(issue, input);
    const key = pathName(issue.path);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    reasons.push(reason);
  }
  return reasons.slice(0, 3).join('; ') || 'the line is invalid';
}
