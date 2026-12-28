export function printable(text: string): string {
  return [
    ...text.replace(/[\r\n\u0085\u2028\u2029]+/g, ' ').replace(/[\p{Cf}\p{Co}\p{Cn}\p{Cs}]/gu, ''),
  ]
    .filter((char) => {
      const code = char.charCodeAt(0);
      return code === 9 || (code > 31 && code !== 127 && (code < 0x80 || code > 0x9f));
    })
    .join('')
    .replace(/(\p{M}{4})\p{M}+/gu, '$1')
    .trim();
}
