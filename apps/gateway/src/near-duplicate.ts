const minWords = 4;
const defaultOverlap = 0.6;

export function normalizedLine(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function words(text: string): Set<string> {
  return new Set(
    normalizedLine(text)
      .split(' ')
      .filter((word) => [...word].length >= 3)
      .map((word) => ([...word].length > 3 ? word.replace(/s$/u, '') : word)),
  );
}

export function sameLine(a: string, b: string): boolean {
  const left = normalizedLine(a);
  return left.length > 0 && left === normalizedLine(b);
}

export function nearDuplicate(a: string, b: string, minOverlap = defaultOverlap): boolean {
  if (sameLine(a, b)) {
    return true;
  }
  const one = words(a);
  const two = words(b);
  if (one.size < minWords || two.size < minWords) {
    return false;
  }
  let shared = 0;
  for (const word of one) {
    if (two.has(word)) {
      shared += 1;
    }
  }
  return shared / (one.size + two.size - shared) >= minOverlap;
}

export function findSameLine(line: string, stored: readonly string[]): string | null {
  return stored.find((candidate) => sameLine(line, candidate)) ?? null;
}
