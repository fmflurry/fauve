export function insertAtCaret(
  draft: string,
  words: string,
  start: number,
  end: number = start,
): { readonly value: string; readonly caret: number } {
  const text = words.trim();
  const from = Math.max(0, Math.min(start, draft.length));
  const to = Math.max(from, Math.min(end, draft.length));
  if (text.length === 0) {
    return { value: draft, caret: to };
  }
  const before = draft.slice(0, from);
  const after = draft.slice(to);
  const lead = before.length > 0 && !/\s$/.test(before) ? ' ' : '';
  const trail = after.length > 0 && !/^\s/.test(after) ? ' ' : '';
  const inserted = `${lead}${text}${trail}`;
  return {
    value: `${before}${inserted}${after}`,
    caret: before.length + lead.length + text.length,
  };
}
