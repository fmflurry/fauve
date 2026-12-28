const hiddenCharacters = /[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Cs}\p{Variation_Selector}]/gu;
const keptCharacters: ReadonlySet<string> = new Set([
  '\t',
  '\n',
  '\r',
  '\u200d',
  '\uFE0E',
  '\uFE0F',
]);
const separators = /[\u2028\u2029]/g;

const hiddenInLine = /[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Variation_Selector}\u2028\u2029]/u;

export function stripHiddenText(value: string): string {
  return value
    .replace(separators, '\n')
    .replace(hiddenCharacters, (character) => (keptCharacters.has(character) ? character : ''));
}

export function isVisibleText(value: string): boolean {
  return (
    !/[\u2028\u2029]/.test(value) &&
    Array.from(value.matchAll(hiddenCharacters)).every((match) => keptCharacters.has(match[0]))
  );
}

export function isVisibleLine(value: string): boolean {
  return !hiddenInLine.test(value);
}
