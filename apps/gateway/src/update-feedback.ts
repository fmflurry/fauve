export const misplacedMcpNotice =
  'No MCP server was added. Put each ADD MCP: line at the end of the reply, with no explanation after it.';

const maxLines = 10;
const maxLineLength = 400;

const pending = new WeakMap<object, Map<string, string[]>>();

export function keepUpdateFeedback(store: object, botId: string, lines: readonly string[]): void {
  if (lines.length === 0) {
    return;
  }
  const golems = pending.get(store) ?? new Map<string, string[]>();
  pending.set(store, golems);
  const cut = lines.map((line) =>
    line.length <= maxLineLength ? line : `${line.slice(0, maxLineLength - 1)}…`,
  );
  golems.set(botId, [...(golems.get(botId) ?? []), ...cut].slice(-maxLines));
}

export function takeUpdateFeedback(store: object, botId: string): string[] {
  const golems = pending.get(store);
  const lines = golems?.get(botId) ?? [];
  golems?.delete(botId);
  return lines;
}

export function updateFeedbackNote(lines: readonly string[]): string[] {
  if (lines.length === 0) {
    return [];
  }
  const notices = lines.includes(misplacedMcpNotice) ? [misplacedMcpNotice] : [];
  const updates = lines.filter((line) => line !== misplacedMcpNotice);
  if (!updates.length) return notices;
  return [
    ...notices,
    'Fauve did not apply UPDATE BOT lines of your last reply, so nothing changed for them:',
    ...updates.map((line) => `- ${line}`),
    "Never claim those changes were made. For a refused line, read its reason, fix the line (shorten or split it), and send it again; tell the owner if it cannot be fixed. A denied or expired card is the owner's answer: do not send it again unless they ask.",
  ];
}
