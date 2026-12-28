const block = 400;
const budget = 6 * block;
const scanLimit = 200_000;

function boundary(text: string, index: number): number {
  return index > 0 &&
    index < text.length &&
    /[\uD800-\uDBFF]/.test(text.charAt(index - 1)) &&
    /[\uDC00-\uDFFF]/.test(text.charAt(index))
    ? index - 1
    : index;
}

export function searchTerms(text: string, limit = 24): Set<string> {
  const words =
    text
      .slice(0, 2048)
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .replace(/world of warcraft/g, 'wow')
      .replace(/\bingenierie\b/g, 'engineering')
      .match(/[\p{L}\p{N}]+/gu) ?? [];
  return new Set(
    words
      .filter(
        (word) =>
          (word.length >= 3 || /^\d+$/.test(word)) &&
          !/^(?:les|des|une|est|sont|sur|dans|avec|pour|qui|que|quel|quelle|peux|moi|montre|trouve|trouver|situe|carte|position|dessus|passer|pnj|npc|the|and|for|you|where|can|find|show|map|above|past|from|please|this|that)$/.test(
            word,
          ),
      )
      .slice(0, limit),
  );
}

export function browserExcerpt(text: string, focus: string, offset?: number) {
  if (offset !== undefined) {
    const start = boundary(text, Math.min(offset, text.length));
    const end = boundary(text, Math.min(start + budget, text.length));
    return {
      body: text.slice(start, end),
      note: end < text.length ? `Continue with browser_read offset ${end}.\n` : '',
    };
  }
  if (text.length <= budget) return { body: text, note: '' };
  const terms = searchTerms(focus);
  const candidates = [];
  const seen = new Set<string>();
  const frequency = new Map<string, number>();
  const limit = terms.size ? Math.min(text.length, scanLimit) : budget;
  let end = 0;
  while (end < limit) {
    const start = end;
    const window = text.slice(start, start + block);
    const paragraph = /\n[ \t\u00a0]*\n/.exec(window.slice(100));
    const line = window.lastIndexOf('\n');
    const size = paragraph
      ? 100 + paragraph.index + paragraph[0].length
      : line >= 100
        ? line + 1
        : window.length;
    end = boundary(text, start + size);
    const fragment = text.slice(start, end);
    if (!fragment.trim() || seen.has(fragment)) continue;
    seen.add(fragment);
    const matches = terms.size
      ? [...searchTerms(fragment, block)].filter((word) => terms.has(word))
      : [];
    for (const word of matches) frequency.set(word, (frequency.get(word) ?? 0) + 1);
    candidates.push({ start, end, fragment, matches, score: 0 });
  }
  for (const candidate of candidates) {
    for (const word of candidate.matches) {
      candidate.score += Math.log(1 + candidates.length / (frequency.get(word) ?? 1));
    }
    if (!candidate.score && candidate.fragment.split('\n').length > 15) candidate.score = -1;
  }
  let remaining = budget;
  const picked = candidates
    .sort((a, b) => b.score - a.score)
    .filter(({ fragment }) => {
      if (fragment.length > remaining) return false;
      remaining -= fragment.length;
      return true;
    })
    .sort((a, b) => a.start - b.start);
  let body = '';
  let last = 0;
  for (const { start, end, fragment } of picked) {
    if (start > last) body += '\n…\n';
    body += fragment;
    last = end;
  }
  return {
    body: last < text.length ? body + '…' : body,
    note: `Excerpts of ${text.length} characters. Use browser_read with focus keywords or offset 0 to page through the text.\n`,
  };
}
