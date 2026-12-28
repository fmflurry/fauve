export type CardMention = {
  readonly project: string;
  readonly card: string;
  readonly raw: string;
};

const tag = /^@card\/(?:"([^"\n]{1,80})"|([^|/\n]{1,80}))\/(?:"([^"\n]{1,160})"|([^|\n]{1,240}))/;

function clean(value: string): string {
  return value
    .trim()
    .replace(/\s*\|\s*$/, '')
    .trim();
}

export function cardMentions(text: string): CardMention[] {
  const found: CardMention[] = [];
  for (let at = text.indexOf('@card/'); at !== -1; at = text.indexOf('@card/', at + 1)) {
    if (at > 0 && /[\p{L}\p{N}_]/u.test(text.charAt(at - 1))) {
      continue;
    }
    const match = tag.exec(text.slice(at));
    if (match === null) {
      continue;
    }
    const project = clean(match[1] ?? match[2] ?? '');
    const card = clean(match[3] ?? match[4] ?? '');
    if (project.length === 0 || card.length === 0) {
      continue;
    }
    found.push({ project, card, raw: text.slice(at, at + match[0].length) });
  }
  return found;
}
