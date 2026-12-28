import { statusWithoutLabel } from '@fauve/shared';

const sessionTag = /^session\s*[:·—–-]\s*/i;
const slashCommand = /^\/[a-z][a-z0-9_-]*(?::[a-z0-9_-]+)?\s+/i;

export function workingStatusText(status: string, label: string | null = null): string {
  const full = status.trim();
  let text = full;
  for (;;) {
    const unlabelled = label === null ? text : statusWithoutLabel(text, label);
    const next = unlabelled.replace(sessionTag, '').replace(slashCommand, '').trimStart();
    if (next === text) {
      break;
    }
    text = next;
  }
  return text.length > 0 ? text : full;
}
