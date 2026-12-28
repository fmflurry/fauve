import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { maskedSecret, redactSecrets } from '@fauve/shared';
import { writeContainedFile } from './workspace.js';

export const defaultToolOutputMaxChars = 8_000;
export const transcriptToolResultMaxChars = 8_000;
export const toolHistoryOutputMaxChars = 1_500;
export const claudeBashOutputMaxChars = 8_000;
export const claudeMaxMcpOutputTokens = '4000';
export const toolOutputSpillDirName = 'tool-outputs';

const minCapChars = 200;
const defaultHeadRatio = 0.7;

function safeEnd(text: string, end: number): number {
  return end > 0 && end < text.length && /[\uD800-\uDBFF]/.test(text.charAt(end - 1))
    ? end - 1
    : end;
}

function safeStart(text: string, start: number): number {
  return start > 0 && start < text.length && /[\uDC00-\uDFFF]/.test(text.charAt(start))
    ? start + 1
    : start;
}

export function truncationMarker(omittedChars: number, place: string): string {
  return `\n\n[truncated, ${omittedChars} more chars — full output in ${place}]\n\n`;
}

export type TruncateToolOutputOptions = {
  readonly maxChars?: number;
  readonly place?: string;
  readonly headRatio?: number;
};

export type TruncatedToolOutput = {
  readonly text: string;
  readonly truncated: boolean;
  readonly omittedChars: number;
  readonly originalChars: number;
};

export function truncateToolOutput(
  text: string,
  options: TruncateToolOutputOptions = {},
): TruncatedToolOutput {
  const maxChars = Math.max(Math.floor(options.maxChars ?? defaultToolOutputMaxChars), minCapChars);
  if (text.length <= maxChars) {
    return { text, truncated: false, omittedChars: 0, originalChars: text.length };
  }
  const place = options.place ?? 'the chat record';
  const ratio = Math.min(Math.max(options.headRatio ?? defaultHeadRatio, 0.2), 0.9);
  const worstMarker = truncationMarker(text.length, place);
  const room = Math.max(maxChars - worstMarker.length, 0);
  if (room === 0) {
    const fallback = truncationMarker(text.length, place).trim();
    return {
      text: fallback.slice(0, maxChars),
      truncated: true,
      omittedChars: text.length,
      originalChars: text.length,
    };
  }
  const headEnd = safeEnd(text, Math.floor(room * ratio));
  const tailBudget = Math.max(room - headEnd, 0);
  const tailStart = safeStart(text, Math.max(headEnd, text.length - tailBudget));
  const omittedChars = Math.max(0, tailStart - headEnd);
  const marker = truncationMarker(omittedChars, place);
  return {
    text: `${text.slice(0, headEnd)}${marker}${text.slice(tailStart)}`,
    truncated: true,
    omittedChars,
    originalChars: text.length,
  };
}

export type CapToolOutputOptions = TruncateToolOutputOptions & {
  readonly workspaceDir?: string;
  readonly toolName?: string;
  readonly secrets?: ReadonlyMap<string, string>;
  readonly isCurrent?: () => boolean;
  readonly id?: () => string;
};

export type CappedToolOutput = TruncatedToolOutput & {
  readonly fullPath: string | null;
  readonly stale: boolean;
};

export function capToolOutput(text: string, options: CapToolOutputOptions = {}): CappedToolOutput {
  if (options.isCurrent !== undefined && !options.isCurrent()) {
    return {
      text: '',
      truncated: false,
      omittedChars: 0,
      originalChars: text.length,
      fullPath: null,
      stale: true,
    };
  }
  const safe =
    options.secrets !== undefined && options.secrets.size > 0
      ? redactSecrets(text, options.secrets, maskedSecret)
      : text;
  const maxChars = Math.max(Math.floor(options.maxChars ?? defaultToolOutputMaxChars), minCapChars);
  if (safe.length <= maxChars) {
    return {
      text: safe,
      truncated: false,
      omittedChars: 0,
      originalChars: safe.length,
      fullPath: null,
      stale: false,
    };
  }
  let fullPath: string | null = null;
  let place = options.place ?? 'the chat record';
  if (options.workspaceDir !== undefined) {
    const safeTool = (options.toolName ?? 'tool')
      .replace(/[^A-Za-z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 32);
    const fileId = (options.id?.() ?? randomUUID()).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 36);
    const relative = `${toolOutputSpillDirName}/${safeTool || 'tool'}-${fileId || 'out'}.txt`;
    try {
      const written = writeContainedFile({
        root: options.workspaceDir,
        relativePath: relative,
        text: safe,
        blocked: 'Tool output spill blocked',
      });
      if (written.ok) {
        fullPath = path.resolve(options.workspaceDir, relative);
        place = fullPath;
      }
    } catch {
      // A read-only or missing workspace still keeps the cap; the marker falls back to `place`.
    }
  }
  if (options.isCurrent !== undefined && !options.isCurrent()) {
    return {
      text: '',
      truncated: false,
      omittedChars: 0,
      originalChars: safe.length,
      fullPath: null,
      stale: true,
    };
  }
  const truncated = truncateToolOutput(safe, {
    maxChars,
    place,
    ...(options.headRatio === undefined ? {} : { headRatio: options.headRatio }),
  });
  return { ...truncated, fullPath, stale: false };
}

type McpContentPart = {
  readonly type?: unknown;
  readonly text?: unknown;
  readonly [key: string]: unknown;
};

export function truncateMcpToolResult(
  outcome: unknown,
  options: TruncateToolOutputOptions = {},
): unknown {
  if (typeof outcome !== 'object' || outcome === null || Array.isArray(outcome)) {
    return outcome;
  }
  const record = outcome as { readonly content?: unknown };
  if (!Array.isArray(record.content)) {
    return outcome;
  }
  let changed = false;
  const content = record.content.map((entry: unknown) => {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      return entry;
    }
    const part = entry as McpContentPart;
    if (part.type !== 'text' || typeof part.text !== 'string') {
      return entry;
    }
    const capped = truncateToolOutput(part.text, options);
    if (!capped.truncated) {
      return entry;
    }
    changed = true;
    return { ...part, text: capped.text };
  });
  return changed ? { ...record, content } : outcome;
}

export function extractToolCallOutput(
  update: Record<string, unknown>,
  maxChars: number = toolHistoryOutputMaxChars,
): string {
  const parts: string[] = [];
  const add = (value: unknown): void => {
    if (typeof value === 'string' && value.trim().length > 0) {
      parts.push(value);
    }
  };
  const content = update['content'];
  if (Array.isArray(content)) {
    for (const item of content) {
      if (typeof item !== 'object' || item === null || Array.isArray(item)) {
        continue;
      }
      const record = item as Record<string, unknown>;
      add(record['text']);
      const inner = record['content'];
      if (typeof inner === 'object' && inner !== null && !Array.isArray(inner)) {
        add((inner as Record<string, unknown>)['text']);
      } else {
        add(inner);
      }
    }
  }
  const raw = update['rawOutput'];
  if (parts.length === 0 && raw !== undefined && raw !== null) {
    if (typeof raw === 'string') {
      add(raw);
    } else {
      try {
        add(JSON.stringify(raw));
      } catch {
        // Non-serializable output is skipped.
      }
    }
  }
  const combined = parts.join('\n').trim();
  if (combined.length === 0) {
    return '';
  }
  return truncateToolOutput(combined, { maxChars, place: 'the turn record' }).text;
}
