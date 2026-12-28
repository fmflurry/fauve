export const withoutWaitingLine = (content: string): string =>
  content.replace(/^([\s\S]*\S)\s*\n\s*card waiting:.*\s*$/i, '$1');
