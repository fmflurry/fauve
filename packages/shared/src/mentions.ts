export type MentionPart =
  { readonly text: string } | { readonly mention: string; readonly raw: string };

const wordChar = /[\p{L}\p{N}_]/u;

function nameAt(text: string, at: number, sorted: readonly string[]): string | null {
  for (const name of sorted) {
    const candidate = text.slice(at, at + name.length);
    if (
      candidate.toLowerCase() === name.toLowerCase() &&
      !wordChar.test(text.charAt(at + name.length))
    ) {
      return name;
    }
  }
  return null;
}

export function splitMentions(text: string, names: readonly string[]): MentionPart[] {
  const sorted = names
    .filter((name) => name.trim().length > 0)
    .toSorted((a, b) => b.length - a.length);
  const parts: MentionPart[] = [];
  let plain = 0;
  for (let at = text.indexOf('@'); at !== -1; at = text.indexOf('@', at + 1)) {
    if (at > 0 && wordChar.test(text.charAt(at - 1))) {
      continue;
    }
    const name = nameAt(text, at + 1, sorted);
    if (name === null) {
      continue;
    }
    if (at > plain) {
      parts.push({ text: text.slice(plain, at) });
    }
    plain = at + 1 + name.length;
    parts.push({ mention: name, raw: text.slice(at, plain) });
    at = plain - 1;
  }
  if (plain < text.length) {
    parts.push({ text: text.slice(plain) });
  }
  return parts;
}

export function mentionedNames(text: string, names: readonly string[]): string[] {
  const found = splitMentions(text, names).flatMap((part) =>
    'mention' in part ? [part.mention] : [],
  );
  return [...new Set(found)];
}
