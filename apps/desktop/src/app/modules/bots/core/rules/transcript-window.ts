export const transcriptPage = 30;

type Identified = { readonly id: string };

export function windowStart(
  messages: readonly Identified[],
  anchor: string | null,
  page: number = transcriptPage,
): number {
  const newest = Math.max(0, messages.length - page);
  if (anchor === null) {
    return newest;
  }
  const at = messages.findIndex((message) => message.id === anchor);
  return at === -1 ? newest : Math.min(at, newest);
}

export function earlierAnchor(
  messages: readonly Identified[],
  start: number,
  page: number = transcriptPage,
): string | null {
  if (start <= 0) {
    return null;
  }
  return messages[Math.max(0, start - page)]?.id ?? null;
}
